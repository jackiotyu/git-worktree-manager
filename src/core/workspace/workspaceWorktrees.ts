import * as vscode from 'vscode';
import { promises as fs, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { debounce, isEqual } from 'lodash-es';
import { getWorktreeList } from '@/core/git/getWorktreeList';
import { getMainFolder } from '@/core/git/getMainFolder';
import { toSimplePath } from '@/core/util/path';
import { removeFromWorkspace } from '@/core/workspace/workspaceFolders';
import logger from '@/core/log/logger';

const stateKey = 'workspaceLinkedWorktrees';
type LinkedRoot = { root: string; main: string };

async function isMissing(root: string) {
    try {
        await fs.lstat(root);
        return false;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT';
    }
}

export async function scanWorkspaceWorktrees(roots: string[], previous: LinkedRoot[]) {
    const branches = new Map<string, string>();
    const known = new Map(previous.map(({ root, main }) => [root, main]));
    const linked: LinkedRoot[] = [];
    const removed: string[] = [];
    const directories = new Set<string>();
    const repositories = new Map<string, string[]>();
    for (const root of roots) {
        const main = (await getMainFolder(root)) || known.get(root);
        if (!main) continue;
        if (!repositories.has(main)) repositories.set(main, []);
        repositories.get(main)!.push(root);
    }
    for (const [main, folders] of repositories) {
        if (folders.every((root) => root === main)) continue;
        const entries = await getWorktreeList(main, false, false);
        const primary = entries.find((entry) => entry.isMain && entry.path === main);
        const members = entries.filter((entry) => !entry.prunable && folders.includes(entry.path));
        if (members.length > 1) {
            for (const entry of members) {
                branches.set(entry.path, entry.detached ? `@${entry.hash.slice(0, 8)}` : entry.name);
            }
        }
        for (const root of folders) {
            if (root === main) continue;
            const registered = entries.some((entry) => entry.path === root);
            if (!registered) {
                if (known.get(root) !== main) continue;
                // Only a successful listing can prove that Git no longer knows this root.
                if (primary) {
                    if (await isMissing(root)) removed.push(root);
                    continue;
                }
            }
            linked.push({ root, main });
            directories.add(path.join(main, primary?.isBare ? '' : '.git', 'worktrees'));
        }
    }
    return { linked, removed, directories, branches };
}

export function watchWorkspaceWorktrees(
    context: vscode.ExtensionContext,
    updateBranches: (branches: Map<string, string>) => void,
) {
    const watchers = new Map<string, FSWatcher>();
    let generation = 0;
    let disposed = false;
    const refresh = async () => {
        const request = ++generation;
        const roots = (vscode.workspace.workspaceFolders || [])
            .filter((folder) => folder.uri.scheme === 'file')
            .map((folder) => toSimplePath(folder.uri.fsPath));
        const previous = context.workspaceState.get<LinkedRoot[]>(stateKey, []);
        if (roots.length < 2 && !previous.length) return updateBranches(new Map());
        const { linked, removed, directories, branches } = await scanWorkspaceWorktrees(roots, previous);
        if (disposed || request !== generation) return;
        updateBranches(branches);
        for (const [directory, watcher] of watchers) {
            if (directories.has(directory)) continue;
            watcher.close();
            watchers.delete(directory);
        }
        for (const directory of directories) {
            if (watchers.has(directory)) continue;
            try {
                // Git removes the registration directory even when other worktrees remain.
                const watcher = watch(directory, schedule);
                watcher.on('error', (error) => {
                    logger.error(error);
                    watcher.close();
                    watchers.delete(directory);
                });
                watchers.set(directory, watcher);
            } catch (error) {
                logger.error(error);
            }
        }
        // Retain the old snapshot until VS Code confirms the workspace change.
        if (removed.length) {
            await removeFromWorkspace(removed);
        } else if (!isEqual(linked, previous)) {
            await context.workspaceState.update(stateKey, linked);
        }
    };
    const sync = () => void refresh().catch((error) => logger.error(error));
    const schedule = debounce(sync, 350);
    context.subscriptions.push(
        vscode.workspace.onDidChangeWorkspaceFolders(sync),
        vscode.window.onDidChangeWindowState(({ focused }) => {
            if (focused) schedule();
        }),
        {
            dispose() {
                disposed = true;
                schedule.cancel();
                for (const watcher of watchers.values()) watcher.close();
            },
        },
    );
    sync();
}
