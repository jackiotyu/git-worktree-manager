import { afterEach, beforeEach, describe, expect, it, rs } from '@rstest/core';
import path from 'node:path';
import type * as vscode from 'vscode';
import { EventEmitter } from 'node:events';
import { toSimplePath } from '@/core/util/path';
import { removeFromWorkspace } from '@/core/workspace/workspaceFolders';
import { watchWorkspaceWorktrees, scanWorkspaceWorktrees } from '@/core/workspace/workspaceWorktrees';

// The Git helpers return normalized paths, while VS Code exposes native fsPath values.
const main = toSimplePath(path.resolve('/repo'));
const root = toSimplePath(path.join(main, '.worktrees', 'feat-init'));
const sibling = toSimplePath(path.join(main, '.worktrees', 'feat-precise'));
const previous = [
    { root, main },
    { root: sibling, main },
];
let listed: string[];
let missing: boolean;

let roots: string[];
let change: () => void;
const watch = rs.fn();
rs.mock('vscode', () => ({
    workspace: {
        get workspaceFolders() {
            return roots.map((root) => ({ uri: { scheme: 'file', fsPath: path.normalize(root) } }));
        },
        onDidChangeWorkspaceFolders: (handler: () => void) => {
            change = handler;
            return { dispose: rs.fn() };
        },
    },
    window: { onDidChangeWindowState: () => ({ dispose: rs.fn() }) },
}));
rs.mock('@/core/workspace/workspaceFolders', () => ({ removeFromWorkspace: rs.fn() }));
rs.mock('@/core/log/logger', () => ({ default: { error: rs.fn() } }));
rs.mock('@/core/git/getMainFolder', () => ({
    getMainFolder: async (folder: string) => (listed.includes(folder) ? main : ''),
}));
rs.mock('@/core/git/getWorktreeList', () => ({
    getWorktreeList: async () =>
        listed.map((folder) => ({
            path: folder,
            isMain: folder === main,
            name: folder === main ? 'main' : 'feat/init',
            detached: folder === sibling,
            hash: '123456789abcdef',
        })),
}));
rs.mock('node:fs', () => ({
    watch: (...args: unknown[]) => watch(...args),
    promises: {
        lstat: async () => {
            if (missing) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
            return {};
        },
    },
}));

describe('workspace changes made outside the extension', () => {
    beforeEach(() => {
        listed = [main, sibling];
        missing = true;
    });

    it('supplies branch names and short detached commit IDs only for shared workspace repositories', async () => {
        listed.push(root);
        const result = await scanWorkspaceWorktrees([main, root, sibling], []);
        expect(result.branches.get(main)).toBe('main');
        expect(result.branches.get(root)).toBe('feat/init');
        expect(result.branches.get(sibling)).toBe('@12345678');
        expect((await scanWorkspaceWorktrees([root], [])).branches.size).toBe(0);
    });

    it('tracks only linked roots and watches their shared registration directory once', async () => {
        listed.push(root);
        const result = await scanWorkspaceWorktrees([main, root, sibling, '/missing'], []);
        expect(result.linked).toEqual(previous);
        expect([...result.directories]).toEqual([path.join(main, '.git', 'worktrees')]);
        expect(result.removed).toEqual([]);
    });

    it('removes a remembered root after CLI deletion, even when its directory cannot be queried on restart', async () => {
        const result = await scanWorkspaceWorktrees([main, root, sibling, '/missing'], previous);
        expect(result.removed).toEqual([root]);
        expect(result.linked).toEqual([{ root: sibling, main }]);
    });

    it('keeps a still registered worktree even if the directory is missing', async () => {
        listed.push(root);
        expect((await scanWorkspaceWorktrees([main, root], previous)).removed).toEqual([]);
    });

    it('retains the snapshot when Git cannot list the repository', async () => {
        listed = [];
        const result = await scanWorkspaceWorktrees([main, root, sibling], previous);
        expect(result.removed).toEqual([]);
        expect(result.linked).toEqual(previous);
    });

    it('leaves a replacement directory alone and forgets the former registration', async () => {
        missing = false;
        const result = await scanWorkspaceWorktrees([main, root], previous);
        expect(result.removed).toEqual([]);
        expect(result.linked).toEqual([]);
    });
});

describe('workspace watcher lifecycle', () => {
    let context: vscode.ExtensionContext;
    const createWatcher = () => Object.assign(new EventEmitter(), { close: rs.fn() });
    const start = async () => {
        watchWorkspaceWorktrees(context, rs.fn());
        await rs.advanceTimersByTimeAsync(0);
    };
    beforeEach(() => {
        rs.useFakeTimers();
        rs.clearAllMocks();
        roots = [main, root, sibling];
        listed = [...roots];
        missing = true;
        watch.mockReset().mockImplementation(createWatcher);
        context = {
            workspaceState: { get: () => previous, update: rs.fn() },
            subscriptions: [],
        } as unknown as vscode.ExtensionContext;
    });
    afterEach(() => {
        context.subscriptions.splice(0).forEach((item) => item.dispose());
        rs.useRealTimers();
    });

    it('shares a watcher and disposes it when its last linked workspace root is removed', async () => {
        await start();
        expect(watch).toHaveBeenCalledTimes(1);
        const watcher = watch.mock.results[0].value;
        roots = [main];
        change();
        await rs.advanceTimersByTimeAsync(0);
        expect(watcher.close).toHaveBeenCalledTimes(1);
    });

    it('reconnects after an error and reconciles a missed removal without a focus change', async () => {
        await start();
        const watcher = watch.mock.results[0].value;
        watcher.emit('error', new Error('watch failed'));
        expect(watcher.close).toHaveBeenCalledTimes(1);
        listed = [main, sibling];
        await rs.advanceTimersByTimeAsync(999);
        expect(watch).toHaveBeenCalledTimes(1);
        await rs.advanceTimersByTimeAsync(351);
        expect(watch).toHaveBeenCalledTimes(2);
        expect(removeFromWorkspace).toHaveBeenCalledWith([root]);
        context.subscriptions.splice(0).forEach((item) => item.dispose());
        expect(watch.mock.results[1].value.close).toHaveBeenCalledTimes(1);
    });

    it('backs off on repeated startup failures and cancels retries on disposal', async () => {
        watch.mockImplementation(() => {
            throw new Error('unavailable');
        });
        await start();
        await rs.advanceTimersByTimeAsync(2999);
        expect(watch).toHaveBeenCalledTimes(2);
        await rs.advanceTimersByTimeAsync(1);
        expect(watch).toHaveBeenCalledTimes(3);
        context.subscriptions.splice(0).forEach((item) => item.dispose());
        await rs.advanceTimersByTimeAsync(60000);
        expect(watch).toHaveBeenCalledTimes(3);
    });
});
