import * as vscode from 'vscode';
import { promises as fs } from 'node:fs';
import { watchRegistrations } from './worktreeWatcher';
import path from 'node:path';
import { debounce, isEqual } from 'lodash-es';
import { getWorktreeList } from '@/core/git/getWorktreeList';
import { getMainFolder } from '@/core/git/getMainFolder';
import { toSimplePath } from '@/core/util/path';
import { removeFromWorkspace } from '@/core/workspace/workspaceFolders';
import logger from '@/core/log/logger';

const stateKey = 'workspaceLinkedWorktrees';
type LinkedRoot = { root: string; main: string };

// PowerShell can report long paths even when VS Code opened a Windows 8.3 alias.
async function expandShortPath(root: string) {
    if (process.platform !== 'win32' || !/~\d+(?:[./]|$)/.test(root)) return root;
    try {
        return toSimplePath(await fs.realpath(root));
    } catch {
        // A removed worktree must still be matched by its original workspace path.
        return root;
    }
}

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
    const repositories = new Map<string, Map<string, string>>();
    for (const root of roots) {
        const resolved = await expandShortPath(root);
        const main = await expandShortPath((await getMainFolder(resolved)) || known.get(root) || '');
        if (!main) continue;
        if (!repositories.has(main)) repositories.set(main, new Map());
        repositories.get(main)!.set(root, resolved);
    }
    for (const [main, folders] of repositories) {
        if (folders.size === 1 && folders.has(main)) continue;
        const entries = await getWorktreeList(main, false, false);
        const byPath = new Map<string, (typeof entries)[number]>();
        for (const entry of entries) byPath.set(await expandShortPath(entry.path), entry);
        const primary = byPath.get(main);
        const members = new Map<string, string>();
        for (const [root, resolved] of folders) {
            const entry = byPath.get(resolved);
            if (entry && !entry.prunable) {
                members.set(resolved, entry.detached ? `@${entry.hash.slice(0, 8)}` : entry.name);
            }
            if (resolved === main) continue;
            if (!entry) {
                if (known.get(root) !== main) continue;
                // Only a successful listing can prove that Git no longer knows this root.
                if (primary?.isMain) {
                    if (await isMissing(root)) removed.push(root);
                    continue;
                }
            }
            linked.push({ root, main });
            directories.add(path.join(main, primary?.isBare ? '' : '.git', 'worktrees'));
        }
        if (members.size > 1) {
            for (const [root, resolved] of folders) {
                const branch = members.get(resolved);
                if (!branch) continue;
                branches.set(root, branch);
                if (root !== resolved) branches.set(resolved, branch);
            }
        }
    }
    return { linked, removed, directories, branches };
}

export function watchWorkspaceWorktrees(
    context: vscode.ExtensionContext,
    updateBranches: (branches: Map<string, string>) => void,
) {
    const watchers = new Map<string, vscode.Disposable>();
    let generation = 0;
    let disposed = false;
    const refresh = async () => {
        const request = ++generation;
        const roots = (vscode.workspace.workspaceFolders || [])
            .filter((folder) => folder.uri.scheme === 'file')
            .map((folder) => toSimplePath(folder.uri.fsPath));
        const previous = context.workspaceState.get<LinkedRoot[]>(stateKey, []);
        if (roots.length < 2 && !previous.length && !watchers.size) return updateBranches(new Map());
        const { linked, removed, directories, branches } = await scanWorkspaceWorktrees(roots, previous);
        if (disposed || request !== generation) return;
        updateBranches(branches);
        for (const [directory, watcher] of watchers) {
            if (directories.has(directory)) continue;
            watcher.dispose();
            watchers.delete(directory);
        }
        for (const directory of directories) {
            if (watchers.has(directory)) continue;
            watchers.set(directory, watchRegistrations(directory, schedule));
        }
        // Retain the old snapshot until VS Code confirms the workspace change.
        if (removed.length) {
            await removeFromWorkspace(removed);
        } else if (!isEqual(linked, previous)) {
            await context.workspaceState.update(stateKey, linked);
        }
    };
    const sync = () => void refresh().catch((error) => logger.error(error));
    // Windows can keep reporting changes until the deleted registration directory's watcher closes.
    // Bound the wait so a continuous event stream cannot starve the scan that disposes it.
    const schedule = debounce(sync, 350, { maxWait: 1000 });
    context.subscriptions.push(
        vscode.workspace.onDidChangeWorkspaceFolders(sync),
        vscode.window.onDidChangeWindowState(({ focused }) => {
            if (focused) schedule();
        }),
        {
            dispose() {
                disposed = true;
                schedule.cancel();
                for (const watcher of watchers.values()) watcher.dispose();
            },
        },
    );
    sync();
}
