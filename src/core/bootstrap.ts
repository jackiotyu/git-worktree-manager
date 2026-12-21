import * as vscode from 'vscode';
import {
    treeDataEvent,
    updateTreeDataEvent,
    collectEvent,
    globalStateEvent,
    refreshWorktreeCacheEvent,
    updateWorktreeCacheEvent,
    worktreeChangeEvent,
    updateRecentEvent,
} from '@/core/event/events';
import folderRoot from '@/core/folderRoot';
import { updateWorkspaceMainFolders, checkRecentFolderCache } from '@/core/util/cache';
import { getGitFolderByUri } from '@/core/util/folder';
import { checkRoots, updateAddDirsContext } from '@/core/util/workspace';
import { registerCommands } from '@/core/command';
import { GlobalState, WorkspaceState } from '@/core/state';
import { Alert } from '@/core/ui/message';
import { TreeViewManager } from '@/core/treeView/treeViewManager';
import { throttle, debounce } from 'lodash-es';
import logger from '@/core/log/logger';
import { WorktreeDecorator } from '@/core/util/worktree';
import { worktreeEventRegister } from '@/core/event/git';
import { registerTerminalBranchPicker } from '@/core/terminal/terminalBranchPicker';
import { registerTerminalBranches } from '@/core/terminal/terminalBranches';
import { applyPendingWorkspaceAdd } from '@/core/workspace/generatedWorkspace';
import { watchWorkspaceWorktrees } from '@/core/workspace/workspaceWorktrees';
import { Config } from '@/core/config/setting';
import { Commands, RefreshCacheType } from '@/constants';
import { updateWorkspaceListCache, updateWorktreeCache, updateRecentItems } from '@/core/util/cache';
import { gitApi } from '@/core/git/scmGit';
import { clearMainFolderCache } from '@/core/git/getMainFolder';

const setupCacheEvents = (context: vscode.ExtensionContext) => {
    const updateWorktreeCacheHandler = updateWorktreeCacheEvent.event((repoPath) => {
        clearMainFolderCache(repoPath);
        updateWorktreeCache(repoPath);
        updateWorkspaceListCache(repoPath);
    });
    const updateCacheHandler = refreshWorktreeCacheEvent.event(
        debounce(
            (e) => {
                clearMainFolderCache();
                if (e === RefreshCacheType.all) {
                    updateWorktreeCache();
                } else if (e === RefreshCacheType.workspace) {
                    updateWorkspaceListCache();
                }
            },
            1000,
            { leading: true },
        ),
    );
    const updateRecentCacheEvent = updateRecentEvent.event(debounce(updateRecentItems, 1000, { leading: true }));
    context.subscriptions.push(updateWorktreeCacheHandler, updateCacheHandler, updateRecentCacheEvent);
};

const setupWorkspaceEvent = (context: vscode.ExtensionContext) => {
    const worktreeChangeHandler = worktreeChangeEvent.event((uri) => {
        // Navigate to specific repository
        const repoPath = getGitFolderByUri(uri);
        clearMainFolderCache(repoPath);
        updateWorktreeCacheEvent.fire(repoPath);
    });
    const updateHandler = updateTreeDataEvent.event(
        throttle(
            async () => {
                clearMainFolderCache();
                await updateWorkspaceMainFolders();
                treeDataEvent.fire();
            },
            1000,
            { trailing: true, leading: true },
        ),
    );
    const workspaceFoldersHandler = vscode.workspace.onDidChangeWorkspaceFolders(() => {
        clearMainFolderCache();
        checkRoots();
    });
    const stateChangeHandler = globalStateEvent.event((key) => {
        if (key === 'gitFolders') {
            clearMainFolderCache();
            updateAddDirsContext();
            checkRoots();
        }
    });
    // A generated workspace may be newly opened or already running in another window.
    const applyPendingAdd = () => void applyPendingWorkspaceAdd(context).catch((error) => logger.error(error));
    applyPendingAdd();
    const windowStateHandler = vscode.window.onDidChangeWindowState((e) => {
        if (e.focused) applyPendingAdd();
        vscode.commands.executeCommand(e.focused ? Commands.watchWorktreeEvent : Commands.unwatchWorktreeEvent);
    });
    context.subscriptions.push(
        worktreeChangeHandler,
        updateHandler,
        workspaceFoldersHandler,
        stateChangeHandler,
        windowStateHandler,
    );
};

const setupEvent = (context: vscode.ExtensionContext) => {
    collectEvent(context);
    setupCacheEvents(context);
    setupWorkspaceEvent(context);
};

const setupState = (context: vscode.ExtensionContext) => {
    GlobalState.init(context);
    WorkspaceState.init(context);
    Alert.init(context);
};

const registerAllSubscriptions = (context: vscode.ExtensionContext) => {
    context.subscriptions.push(
        gitApi,
        vscode.window.registerFileDecorationProvider(new WorktreeDecorator()),
        folderRoot,
        logger,
        worktreeEventRegister,
        Config,
    );
};

const initializeWorkspace = () => {
    queueMicrotask(() => {
        checkRoots();
        checkRecentFolderCache();
        vscode.commands.executeCommand(Commands.watchWorktreeEvent);
    });
};

export function bootstrap(context: vscode.ExtensionContext) {
    registerAllSubscriptions(context);
    setupState(context);
    setupEvent(context);
    registerTerminalBranchPicker(context);
    watchWorkspaceWorktrees(context, registerTerminalBranches(context));
    registerCommands(context);
    TreeViewManager.register(context);
    initializeWorkspace();
}
