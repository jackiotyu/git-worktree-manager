import * as vscode from 'vscode';
import { Commands } from '@/constants';
import type { IWorktreeLess, WorktreeOpenAction } from '@/types';

export const getWorktreeOpenCommand = (
    item: IWorktreeLess,
    action: WorktreeOpenAction,
    { isAddedFolder = false }: { isAddedFolder?: boolean } = {},
): vscode.Command => {
    if (action === 'addToWorkspace' && isAddedFolder) {
        return { title: 'remove worktree from workspace', command: Commands.removeFromWorkspace, arguments: [item] };
    }
    if (action === 'addToWorkspace') {
        return { title: 'add worktree to workspace', command: Commands.addToWorkspace, arguments: [item] };
    }
    const options =
        action === 'currentWindow' ? { forceNewWindow: false, forceReuseWindow: true } : { forceNewWindow: true };
    return {
        title: 'open worktree',
        command: 'vscode.openFolder',
        arguments: [vscode.Uri.parse(item.uriPath), options],
    };
};
