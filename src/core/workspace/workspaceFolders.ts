import { withResolvers } from '@/core/util/promise';
import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { comparePath, toSimplePath } from '@/core/util/path';
import logger from '@/core/log/logger';
import { Config } from '@/core/config/setting';
import { WorkspaceState } from '@/core/state';
import { getMainFolder } from '@/core/git/getMainFolder';

const formatWorkspacePath = (folder: string): string => {
    const baseName = path.basename(folder);
    const fullPath = folder;
    const templateStr = Config.get('workspacePathFormat', '$BASE_NAME - $FULL_PATH');
    return templateStr.replace(/\$FULL_PATH/g, fullPath).replace(/\$BASE_NAME/g, baseName);
};

export async function addToWorkspace(folder: string) {
    const name = formatWorkspacePath(folder);
    const { workspaceFolders, workspaceFile } = vscode.workspace;
    if (workspaceFolders?.some((item) => comparePath(item.uri.fsPath, folder))) return false;

    // Adding a second root to a single-folder window would otherwise create an untitled workspace.
    if (!workspaceFile && workspaceFolders?.length === 1 && workspaceFolders[0].uri.scheme === 'file') {
        const mainFolder = await getMainFolder(folder);
        if (mainFolder) {
            try {
                await openRepositoryWorkspace(path.basename(mainFolder), workspaceFolders[0].uri.fsPath, folder, name);
                return true;
            } catch (error) {
                logger.error(`Failed to open named workspace: ${String(error)}`);
            }
        }
    }
    return vscode.workspace.updateWorkspaceFolders(workspaceFolders?.length || 0, 0, {
        uri: vscode.Uri.file(folder),
        name,
    });
}

async function openRepositoryWorkspace(repoName: string, root: string, folder: string, name: string) {
    // Each new workspace gets its own file so existing user customizations cannot be overwritten.
    const directory = vscode.Uri.joinPath(WorkspaceState.context.globalStorageUri, 'workspaces', randomUUID());
    const file = vscode.Uri.joinPath(directory, `${repoName}.code-workspace`);
    const workspace = { folders: [{ path: root }, { path: folder, name }] };
    await vscode.workspace.fs.createDirectory(directory);
    await vscode.workspace.fs.writeFile(file, Buffer.from(JSON.stringify(workspace, null, 4)));
    // Opening the vscode-userdata URI directly makes Git treat both roots as outside the workspace.
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(file.fsPath), { forceReuseWindow: true });
}

// Git commands and filesystem events can request the same removal concurrently.
let removalQueue = Promise.resolve();

export function removeFromWorkspace(paths: string[]): Promise<void> {
    const targets = new Set(paths.map(toSimplePath));
    removalQueue = removalQueue
        .then(() => removeRoots(targets))
        .catch((error) => {
            logger.error(`Failed to update workspace folders: ${String(error)}`);
        });
    return removalQueue;
}

async function removeRoots(targets: Set<string>) {
    const matches = (folder: vscode.WorkspaceFolder) =>
        folder.uri.scheme === 'file' && targets.has(toSimplePath(folder.uri.fsPath));
    while (targets.size) {
        // Re-read the indices after every event. Other extensions may have changed the workspace.
        const folders = vscode.workspace.workspaceFolders || [];
        let end = folders.length;
        while (end > 0 && !matches(folders[end - 1])) end--;
        if (!end) return;
        let start = end - 1;
        while (start > 0 && matches(folders[start - 1])) start--;
        const range = folders.slice(start, end).map((folder) => toSimplePath(folder.uri.fsPath));
        await removeRange(start, range);
        for (const root of range) targets.delete(root);
    }
}

async function removeRange(start: number, roots: string[]) {
    // VS Code requires onDidChangeWorkspaceFolders before the next update.
    const { promise, resolve, reject } = withResolvers<void>();
    const listener = vscode.workspace.onDidChangeWorkspaceFolders(({ removed }) => {
        if (roots.every((root) => removed.some((folder) => comparePath(folder.uri.fsPath, root)))) resolve();
    });
    const timeout = setTimeout(() => reject(new Error('Workspace folder removal timed out')), 10000);
    try {
        if (!vscode.workspace.updateWorkspaceFolders(start, roots.length)) {
            throw new Error('VS Code rejected the workspace folder update');
        }
        await promise;
    } finally {
        clearTimeout(timeout);
        listener.dispose();
    }
}
