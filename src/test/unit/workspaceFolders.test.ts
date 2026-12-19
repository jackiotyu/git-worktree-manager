import { beforeEach, describe, expect, it, rs } from '@rstest/core';
import path from 'node:path';
import * as vscode from 'vscode';
import { addToWorkspace, removeFromWorkspace } from '@/core/workspace/workspaceFolders';
import { removeMergedWorktreesCmd, removeWorktreesCmd } from '@/core/command/removeMergedWorktreesCmd';

const root = path.resolve('/project');
const first = path.resolve('/feature');
const second = path.resolve('/another');
let folders: string[];
const listeners = new Set<(event: { removed: { uri: { fsPath: string } }[] }) => void>();
function confirmRemoval(start: number, count: number) {
    const removed = folders.splice(start, count).map((fsPath) => ({ uri: { fsPath } }));
    listeners.forEach((listener) => listener({ removed }));
}

let workspaceFile: string | undefined;

rs.mock('vscode', () => ({
    Uri: {
        file: (fsPath: string) => ({ scheme: 'file', fsPath }),
        joinPath: (uri: vscode.Uri, ...parts: string[]) => ({ ...uri, fsPath: path.join(uri.fsPath, ...parts) }),
    },
    workspace: {
        get workspaceFile() {
            return workspaceFile;
        },
        get workspaceFolders() {
            return folders.map((fsPath, index) => ({
                uri: { fsPath, scheme: 'file' },
                index,
                name: `custom-${index}`,
            }));
        },
        fs: { createDirectory: rs.fn(), writeFile: rs.fn() },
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
}));
rs.mock('@/core/log/logger', () => ({ default: { error: rs.fn() } }));
rs.mock('@/core/config/setting', () => ({ Config: { get: () => '$BASE_NAME' } }));
rs.mock('@/core/state', () => ({
    WorkspaceState: { context: { globalStorageUri: { scheme: 'vscode-userdata', fsPath: '/storage' } } },
}));
rs.mock('@/core/git/getMainFolder', () => ({ getMainFolder: async () => root }));
rs.mock('@/core/ui/pickGitFolder', () => ({ pickGitFolder: rs.fn() }));
rs.mock('@/core/quickPick/pickMergedWorktree', () => ({
    pickMergedWorktree: async () => [{ fsPath: first }, { fsPath: second }],
}));
rs.mock('@/core/git/removeWorktrees', () => ({
    removeWorktrees: async () => ({ success: [first], failed: [{ path: second, error: 'dirty' }] }),
}));

beforeEach(() => {
    rs.clearAllMocks();
    folders = [root];
    workspaceFile = undefined;
});

describe('adding a worktree', () => {
    it('opens a repository-named file URI in the same window so Git can see both roots', async () => {
        await addToWorkspace(first);
        const [file, contents] = rs.mocked(vscode.workspace.fs.writeFile).mock.calls[0];
        expect(path.basename(file.fsPath)).toBe('project.code-workspace');
        expect(JSON.parse(Buffer.from(contents).toString())).toEqual({
            folders: [{ path: root }, { path: first, name: 'feature' }],
        });
        expect(vscode.commands.executeCommand).toHaveBeenCalledWith('vscode.openFolder', vscode.Uri.file(file.fsPath), {
            forceReuseWindow: true,
        });
        expect(vscode.workspace.updateWorkspaceFolders).not.toHaveBeenCalled();
    });

    it('preserves existing workspaces even when only one folder is left', async () => {
        workspaceFile = 'mine.code-workspace';
        await addToWorkspace(first);
        expect(vscode.workspace.fs.writeFile).not.toHaveBeenCalled();
        expect(vscode.workspace.updateWorkspaceFolders).toHaveBeenCalledWith(1, 0, {
            uri: vscode.Uri.file(first),
            name: 'feature',
        });
    });

    it('does not duplicate the current root', async () => {
        await addToWorkspace(root);
        expect(vscode.workspace.fs.writeFile).not.toHaveBeenCalled();
        expect(vscode.workspace.updateWorkspaceFolders).not.toHaveBeenCalled();
    });

    it('still adds the folder if workspace storage is unavailable', async () => {
        rs.mocked(vscode.workspace.fs.writeFile).mockRejectedValueOnce(new Error('read only'));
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
