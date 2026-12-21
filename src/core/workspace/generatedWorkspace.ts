import * as vscode from 'vscode';
import { createHash } from 'node:crypto';
import { lstat, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { revealFolderInOS } from '@/core/util/external';
import { comparePath, toSimplePath } from '@/core/util/path';

const workspaceDirectory = (storage: string) => path.join(storage, 'workspaces');

export async function openWorkspaceStorage(storage: string) {
    const directory = workspaceDirectory(storage);
    await mkdir(directory, { recursive: true });
    await revealFolderInOS(directory);
}

type Folder = { path: string; name?: string };
type PendingAdd = { folders: Folder[]; expires: number };
const pendingKey = (file: string) => `pendingWorkspaceAdd:${toSimplePath(file)}`;

export async function openRepositoryWorkspace(
    context: vscode.ExtensionContext,
    mainFolder: string,
    root: string,
    worktree: Folder,
) {
    const key = createHash('sha256').update(toSimplePath(mainFolder)).digest('hex').slice(0, 32);
    const directory = path.join(workspaceDirectory(context.globalStorageUri.fsPath), `gwm-${key}`);
    const file = path.join(directory, `${path.basename(mainFolder)}.code-workspace`);
    const folders = [{ path: root }, worktree];
    await mkdir(directory, { recursive: true });
    if (!(await lstat(directory)).isDirectory()) throw new Error('Invalid workspace directory');

    // Only initialize a new file. VS Code owns all subsequent edits, including JSONC and relative paths.
    try {
        await writeFile(file, JSON.stringify({ folders }, null, 4), { flag: 'wx' });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await lstat(file)).isFile()) throw error;
        // Opening a workspace restarts the extension host. Hand the request to the destination window.
        await context.globalState.update(pendingKey(file), { folders, expires: Date.now() + 60_000 });
    }

    try {
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(file), { forceReuseWindow: true });
    } catch (error) {
        await context.globalState.update(pendingKey(file), undefined);
        throw error;
    }
}

export async function applyPendingWorkspaceAdd(context: vscode.ExtensionContext) {
    const file = vscode.workspace.workspaceFile;
    if (file?.scheme !== 'file') return;
    const key = pendingKey(file.fsPath);
    const pending = context.globalState.get<PendingAdd>(key);
    if (!pending) return;
    await context.globalState.update(key, undefined);
    if (pending.expires < Date.now()) return;

    const current = vscode.workspace.workspaceFolders ?? [];
    const missing = pending.folders
        .filter((folder) => !current.some(({ uri }) => uri.scheme === 'file' && comparePath(uri.fsPath, folder.path)))
        .map(({ path, name }) => ({ uri: vscode.Uri.file(path), name }));
    if (missing.length && !vscode.workspace.updateWorkspaceFolders(current.length, 0, ...missing)) {
        throw new Error('VS Code rejected the workspace folder update');
    }
}
