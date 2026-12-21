import { afterEach, beforeEach, describe, expect, it, rs } from '@rstest/core';
import path from 'node:path';
import * as vscode from 'vscode';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
    applyPendingWorkspaceAdd,
    openWorkspaceStorage,
    openRepositoryWorkspace,
} from '@/core/workspace/generatedWorkspace';
import { WorkspaceState } from '@/core/state';
import { getMainFolder } from '@/core/git/getMainFolder';
import { revealFolderInOS } from '@/core/util/external';
import { addToWorkspace, removeFromWorkspace } from '@/core/workspace/workspaceFolders';
import { removeMergedWorktreesCmd, removeWorktreesCmd } from '@/core/command/removeMergedWorktreesCmd';

const root = path.resolve('/project');
const first = path.resolve('/feature');
const second = path.resolve('/another');
let storage: string;
let folders: string[];
const listeners = new Set<(event: { removed: { uri: { fsPath: string } }[] }) => void>();
function confirmRemoval(start: number, count: number) {
    const removed = folders.splice(start, count).map((fsPath) => ({ uri: { fsPath } }));
    listeners.forEach((listener) => listener({ removed }));
}

let workspaceFile: string | undefined;
const state = new Map<string, unknown>();

rs.mock('vscode', () => ({
    Uri: {
        file: (fsPath: string) => ({ scheme: 'file', fsPath }),
        joinPath: (uri: vscode.Uri, ...parts: string[]) => ({ ...uri, fsPath: path.join(uri.fsPath, ...parts) }),
    },
    workspace: {
        get workspaceFile() {
            return workspaceFile && { scheme: 'file', fsPath: workspaceFile };
        },
        get workspaceFolders() {
            return folders.map((fsPath, index) => ({
                uri: { fsPath, scheme: 'file' },
                index,
                name: `custom-${index}`,
            }));
        },

        onDidChangeWorkspaceFolders: (listener: Parameters<typeof listeners.add>[0]) => {
            listeners.add(listener);
            return { dispose: () => listeners.delete(listener) };
        },
        updateWorkspaceFolders: rs.fn((start: number, count: number) => {
            if (count) queueMicrotask(() => confirmRemoval(start, count));
            return true;
        }),
    },
    commands: { executeCommand: rs.fn() },
    l10n: { t: (text: string) => text },
}));
rs.mock('@/core/util/external', () => ({ revealFolderInOS: rs.fn() }));
rs.mock('@/core/log/logger', () => ({ default: { error: rs.fn() } }));
rs.mock('@/core/config/setting', () => ({ Config: { get: () => '$BASE_NAME' } }));
rs.mock('@/core/state', () => ({
    WorkspaceState: {
        context: {
            globalState: {
                get: (key: string) => state.get(key),
                update: async (key: string, value: unknown) => {
                    if (value === undefined) state.delete(key);
                    else state.set(key, value);
                },
            },
            globalStorageUri: {
                scheme: 'vscode-userdata',
                get fsPath() {
                    return storage;
                },
            },
        },
    },
}));
rs.mock('@/core/git/getMainFolder', () => ({ getMainFolder: rs.fn(async () => root) }));
rs.mock('@/core/ui/pickGitFolder', () => ({ pickGitFolder: rs.fn() }));
rs.mock('@/core/quickPick/pickMergedWorktree', () => ({
    pickMergedWorktree: async () => [{ fsPath: first }, { fsPath: second }],
}));
rs.mock('@/core/git/removeWorktrees', () => ({
    removeWorktrees: async () => ({ success: [first], failed: [{ path: second, error: 'dirty' }] }),
}));

afterEach(async () => {
    await rm(storage, { recursive: true, force: true });
});
beforeEach(async () => {
    storage = await mkdtemp(path.join(tmpdir(), 'gwm-workspace-'));
    rs.clearAllMocks();
    state.clear();
    folders = [root];
    workspaceFile = undefined;
});

describe('adding a worktree', () => {
    it('opens a repository-named file URI in the same window so Git can see both roots', async () => {
        await addToWorkspace(first);
        const file = rs.mocked(vscode.commands.executeCommand).mock.calls[0][1] as vscode.Uri;
        const contents = await readFile(file.fsPath, 'utf8');
        expect(path.basename(file.fsPath)).toBe('project.code-workspace');
        expect(JSON.parse(contents)).toEqual({
            folders: [{ path: root }, { path: first, name: 'feature' }],
        });
        expect(vscode.commands.executeCommand).toHaveBeenCalledWith('vscode.openFolder', vscode.Uri.file(file.fsPath), {
            forceReuseWindow: true,
        });
        expect(vscode.workspace.updateWorkspaceFolders).not.toHaveBeenCalled();
    });

    it('uses the worktree repository when the original window has a non-Git folder', async () => {
        folders = [path.resolve('/notes')];
        rs.mocked(getMainFolder).mockResolvedValueOnce('');
        await addToWorkspace(first);
        const file = rs.mocked(vscode.commands.executeCommand).mock.calls[0][1] as vscode.Uri;
        expect(path.basename(file.fsPath)).toBe('project.code-workspace');
        expect(JSON.parse(await readFile(file.fsPath, 'utf8')).folders[0].path).toBe(folders[0]);
    });

    it('preserves existing workspaces even when only one folder is left', async () => {
        workspaceFile = 'mine.code-workspace';
        await addToWorkspace(first);
        expect(await readdir(storage)).toEqual([]);
        expect(vscode.workspace.updateWorkspaceFolders).toHaveBeenCalledWith(1, 0, {
            uri: vscode.Uri.file(first),
            name: 'feature',
        });
    });

    it('does not duplicate the current root', async () => {
        await addToWorkspace(root);
        expect(await readdir(storage)).toEqual([]);
        expect(vscode.workspace.updateWorkspaceFolders).not.toHaveBeenCalled();
    });

    it('still adds the folder if workspace storage is unavailable', async () => {
        await writeFile(path.join(storage, 'workspaces'), 'occupied');
        await addToWorkspace(first);
        expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
        expect(vscode.workspace.updateWorkspaceFolders).toHaveBeenCalledTimes(1);
    });
});

describe('removing worktrees', () => {
    it('waits for confirmation and removes only the matching non-adjacent roots', async () => {
        folders = [root, first, `${first}-keep`, second, '/unrelated'];
        const update = rs.mocked(vscode.workspace.updateWorkspaceFolders);
        update.mockReturnValueOnce(true);
        const pending = removeFromWorkspace([second, first + path.sep]);
        await Promise.resolve();
        expect(update.mock.calls).toEqual([[3, 1]]);
        confirmRemoval(3, 1);
        folders.unshift('/added');
        await pending;
        expect(update.mock.calls).toEqual([
            [3, 1],
            [2, 1],
        ]);
        expect(folders).toEqual(['/added', root, `${first}-keep`, '/unrelated']);
        expect(listeners.size).toBe(0);
    });

    it('coalesces adjacent roots and serializes duplicate requests', async () => {
        folders = [root, first, second];
        await Promise.all([removeFromWorkspace([first, second]), removeFromWorkspace([second])]);
        expect(rs.mocked(vscode.workspace.updateWorkspaceFolders).mock.calls).toEqual([[1, 2]]);
        expect(folders).toEqual([root]);
    });

    it('stops on rejection and releases the listener', async () => {
        folders = [root, first, '/keep', second];
        rs.mocked(vscode.workspace.updateWorkspaceFolders).mockReturnValueOnce(false);
        await removeFromWorkspace([first, second]);
        expect(vscode.workspace.updateWorkspaceFolders).toHaveBeenCalledTimes(1);
        expect(listeners.size).toBe(0);
    });

    it('leaves a parent folder alone when a nested worktree is not a workspace root', async () => {
        await removeFromWorkspace([path.join(root, '.worktrees', 'branch')]);
        expect(vscode.workspace.updateWorkspaceFolders).not.toHaveBeenCalled();
    });

    for (const command of [removeWorktreesCmd, removeMergedWorktreesCmd]) {
        it(`${command.name} only removes roots that Git successfully deleted`, async () => {
            folders = [root, first, second];
            await command({ fsPath: root, uriPath: root, name: 'project' });
            expect(vscode.workspace.updateWorkspaceFolders).toHaveBeenCalledWith(1, 1);
        });
    }
});

describe('default workspace files', () => {
    const open = async (folder = first, main = root, current = root) => {
        await openRepositoryWorkspace(WorkspaceState.context, main, current, {
            path: folder,
            name: path.basename(folder),
        });
        const calls = rs.mocked(vscode.commands.executeCommand).mock.calls;
        return (calls[calls.length - 1][1] as vscode.Uri).fsPath;
    };
    const resume = () => applyPendingWorkspaceAdd(WorkspaceState.context);

    it('uses one file for different worktrees and starting roots, even after removing the last linked folder', async () => {
        const file = await open();
        await writeFile(file, JSON.stringify({ folders: [{ path: root }] }));
        expect(await open(second, root, first)).toBe(file);
        expect(await readdir(path.join(storage, 'workspaces'))).toHaveLength(1);
        workspaceFile = file;
        await resume();
        expect(vscode.workspace.updateWorkspaceFolders).toHaveBeenCalledWith(
            1,
            0,
            { uri: vscode.Uri.file(first) },
            { uri: vscode.Uri.file(second), name: 'another' },
        );
        expect(state.size).toBe(0);
    });

    it('adds only missing folders through VS Code and leaves custom JSONC untouched on disk', async () => {
        const file = await open();
        const custom =
            '{ // custom\n "settings": {"editor.fontSize":18}, "folders": [{"path":"../project", "name":"Custom"}] }';
        await writeFile(file, custom);
        await addToWorkspace(second);
        workspaceFile = file;
        folders = [root, first, '/other'];
        await resume();
        await resume();
        expect(vscode.workspace.updateWorkspaceFolders).toHaveBeenCalledOnce();
        expect(vscode.workspace.updateWorkspaceFolders).toHaveBeenCalledWith(3, 0, {
            uri: vscode.Uri.file(second),
            name: 'another',
        });
        expect(await readFile(file, 'utf8')).toBe(custom);
    });

    it('does not apply a request to another window or add a folder twice', async () => {
        const file = await open();
        await open();
        workspaceFile = 'unrelated.code-workspace';
        await resume();
        expect(state.size).toBe(1);
        workspaceFile = file;
        folders = [root, first];
        await resume();
        expect(state.size).toBe(0);
        expect(vscode.workspace.updateWorkspaceFolders).not.toHaveBeenCalled();
    });

    it('does not accumulate files as worktree paths change', async () => {
        const file = await open();
        workspaceFile = file;
        for (let index = 0; index < 50; index++) {
            expect(await open(path.resolve('/worktrees', String(index)))).toBe(file);
            await resume();
        }
        expect(await readdir(path.join(storage, 'workspaces'))).toHaveLength(1);
        expect(await readdir(path.dirname(file))).toEqual(['project.code-workspace']);
        expect(state.size).toBe(0);
    });

    it('keeps different repositories with the same name separate', async () => {
        const file = await open();
        const other = path.resolve('/other/project');
        const otherFile = await open(second, other, other);
        expect(otherFile).not.toBe(file);
        expect(path.basename(otherFile)).toBe(path.basename(file));
    });

    it('discards an expired request after a cancelled workspace switch', async () => {
        const file = await open();
        await open(second);
        workspaceFile = file;
        rs.useFakeTimers();
        try {
            rs.advanceTimersByTime(61000);
            await resume();
        } finally {
            rs.useRealTimers();
        }
        expect(state.size).toBe(0);
        expect(vscode.workspace.updateWorkspaceFolders).not.toHaveBeenCalled();
    });

    it('clears a pending addition when opening the workspace fails', async () => {
        await open();
        rs.mocked(vscode.commands.executeCommand).mockRejectedValueOnce(new Error('failed to open'));
        await expect(open(second)).rejects.toThrow('failed to open');
        expect(state.size).toBe(0);
    });

    it('only opens the storage directory and leaves current and legacy files in place', async () => {
        const file = await open();
        const base = path.join(storage, 'workspaces');
        const legacy = path.join(base, 'legacy.code-workspace');
        await writeFile(legacy, 'legacy');
        const original = await readFile(file, 'utf8');
        await openWorkspaceStorage(storage);
        expect(revealFolderInOS).toHaveBeenCalledWith(base);
        expect(await readFile(file, 'utf8')).toBe(original);
        expect(await readFile(legacy, 'utf8')).toBe('legacy');
    });
});
