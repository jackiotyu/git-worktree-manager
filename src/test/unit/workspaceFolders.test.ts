import { beforeEach, describe, expect, it, rs } from '@rstest/core';
import path from 'node:path';
import * as vscode from 'vscode';
import { addToWorkspace, removeFromWorkspace } from '@/core/util/workspaceFolders';
import { removeMergedWorktreesCmd, removeWorktreesCmd } from '@/core/command/removeMergedWorktreesCmd';

const root = path.resolve('/project');
const first = path.resolve('/feature');
const second = path.resolve('/another');
let folders: string[];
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
        updateWorkspaceFolders: rs.fn(() => true),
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
    it('uses one update for nonadjacent roots and preserves custom names', () => {
        folders = [root, first, `${first}-keep`, second, '/unrelated'];
        removeFromWorkspace([second, first + path.sep]);
        expect(vscode.workspace.updateWorkspaceFolders).toHaveBeenCalledTimes(1);
        expect(vscode.workspace.updateWorkspaceFolders).toHaveBeenCalledWith(
            1,
            3,
            vscode.workspace.workspaceFolders![2],
        );
    });

    it('leaves a parent folder alone when a nested worktree is not a workspace root', () => {
        removeFromWorkspace([path.join(root, '.worktrees', 'branch')]);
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
