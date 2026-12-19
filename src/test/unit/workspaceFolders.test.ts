import { afterEach, beforeEach, describe, expect, it, rs } from '@rstest/core';
import path from 'node:path';
import * as vscode from 'vscode';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { generatedWorkspace, cleanGeneratedWorkspaces } from '@/core/workspace/generatedWorkspace';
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
const confirmDelete = rs.fn(async (): Promise<string | undefined> => 'Delete');

rs.mock('vscode', () => ({
    Uri: {
        file: (fsPath: string) => ({ scheme: 'file', fsPath }),
        joinPath: (uri: vscode.Uri, ...parts: string[]) => ({ ...uri, fsPath: path.join(uri.fsPath, ...parts) }),
    },
    workspace: {
        get workspaceFile() {
            return workspaceFile && { fsPath: workspaceFile };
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
    window: {
        showQuickPick: rs.fn(async (entries: unknown[]) => entries),
        get showWarningMessage() {
            return confirmDelete;
        },
        showInformationMessage: rs.fn(),
    },
}));
rs.mock('@/core/log/logger', () => ({ default: { error: rs.fn() } }));
rs.mock('@/core/config/setting', () => ({ Config: { get: () => '$BASE_NAME' } }));
rs.mock('@/core/state', () => ({
    WorkspaceState: {
        context: {
            globalStorageUri: {
                scheme: 'vscode-userdata',
                get fsPath() {
                    return storage;
                },
            },
        },
    },
}));
rs.mock('@/core/git/getMainFolder', () => ({ getMainFolder: async () => root }));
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

describe('generated workspace files', () => {
    const generate = (folder = first) => generatedWorkspace(storage, 'project', root, folder, 'feature');
    it('reuses identical documents without overwriting user edits', async () => {
        const original = await generate();
        expect(await generate()).toBe(original);
        const custom = '{"settings":{"editor.fontSize":18}}';
        await writeFile(original, custom);
        const next = await generate();
        expect(next).not.toBe(original);
        expect(await generate()).toBe(next);
        expect(await readFile(original, 'utf8')).toBe(custom);
    });

    it('still reuses an identical workspace after cleaning up an earlier slot', async () => {
        const original = await generate();
        await writeFile(original, JSON.stringify({ folders: [{ path: root }] }, null, 4));
        workspaceFile = await generate();
        await cleanGeneratedWorkspaces(storage);
        await expect(readFile(original)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(await generate()).toBe(workspaceFile);
    });

    it('only offers unchanged, inactive generated files and never touches the repository', async () => {
        const edited = await generate();
        await writeFile(edited, `${await readFile(edited, 'utf8')}\n// customized`);
        const inactive = await generate();
        workspaceFile = await generate(second);
        await cleanGeneratedWorkspaces(storage);
        expect(vscode.window.showQuickPick).toHaveBeenCalledWith(
            [expect.objectContaining({ file: inactive })],
            expect.anything(),
        );
        await expect(readFile(inactive)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(await readFile(edited, 'utf8')).toContain('customized');
        expect(await readFile(workspaceFile, 'utf8')).toContain('folders');
    });

    it('recognizes a generated root-only workspace after worktree removal and respects cancellation', async () => {
        const file = await generate();
        const contents = JSON.stringify({ folders: [{ path: root }] }, null, 4);
        await writeFile(file, contents);
        confirmDelete.mockResolvedValueOnce(undefined);
        await cleanGeneratedWorkspaces(storage);
        expect(vscode.window.showWarningMessage).toHaveBeenCalledOnce();
        expect(await readFile(file, 'utf8')).toEqual(contents);
    });

    it('rechecks before deleting a file edited while the confirmation was open', async () => {
        const file = await generate();
        confirmDelete.mockImplementationOnce(async () => {
            await writeFile(file, '{}');
            return 'Delete';
        });
        await cleanGeneratedWorkspaces(storage);
        expect(await readFile(file, 'utf8')).toEqual('{}');
    });
});
