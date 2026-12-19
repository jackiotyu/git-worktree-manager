import { beforeEach, describe, expect, it, rs } from '@rstest/core';
import path from 'node:path';
import { scanWorkspaceWorktrees } from '@/core/workspace/workspaceWorktrees';

const main = path.resolve('/repo');
const root = path.join(main, '.worktrees', 'feat-init');
const sibling = path.join(main, '.worktrees', 'feat-precise');
const previous = [
    { root, main },
    { root: sibling, main },
];
let listed: string[];
let missing: boolean;

rs.mock('vscode', () => ({}));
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
