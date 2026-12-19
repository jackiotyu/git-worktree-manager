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

export function removeFromWorkspace(paths: string[]) {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || !paths.length) return;
    const removed = new Set(paths.map(toSimplePath));
    const matches = (folder: vscode.WorkspaceFolder) => removed.has(toSimplePath(folder.uri.fsPath));
    const start = folders.findIndex(matches);
    if (start === -1) return;

    // VS Code requires a workspace change event between updates. Remove the whole batch in one splice.
    let end = folders.length - 1;
    while (!matches(folders[end])) end--;
    const kept = folders.slice(start, end + 1).filter((folder) => !matches(folder));
    try {
        if (!vscode.workspace.updateWorkspaceFolders(start, end - start + 1, ...kept)) {
            logger.error('VS Code rejected the workspace folder update');
        }
    } catch (error) {
        logger.error(`Failed to update workspace folders: ${String(error)}`);
    }
}
