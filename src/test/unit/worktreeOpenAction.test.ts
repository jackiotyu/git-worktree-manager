import { describe, expect, it, rs } from '@rstest/core';
import { Commands } from '../../constants';
import { getWorktreeOpenCommand } from '../../core/util/worktreeOpenAction';

rs.mock('vscode', () => ({
    Uri: {
        parse: (value: string) => ({ value }),
    },
}));

const item = { name: 'feature', fsPath: '/repo/feature', uriPath: 'file:///repo/feature' };

describe('getWorktreeOpenCommand', () => {
    it('opens the worktree in a new window', () => {
        const command = getWorktreeOpenCommand(item, 'newWindow');

        expect(command.command).toBe('vscode.openFolder');
        expect(command.arguments).toEqual([{ value: item.uriPath }, { forceNewWindow: true }]);
    });

    it('opens the worktree in the current window', () => {
        const command = getWorktreeOpenCommand(item, 'currentWindow');

        expect(command.command).toBe('vscode.openFolder');
        expect(command.arguments).toEqual([{ value: item.uriPath }, { forceNewWindow: false, forceReuseWindow: true }]);
    });

    it('adds the worktree folder to the workspace', () => {
        const command = getWorktreeOpenCommand(item, 'addToWorkspace');

        expect(command.command).toBe(Commands.addToWorkspace);
        expect(command.arguments).toEqual([item]);
    });

    it('removes a worktree folder that was already added to the workspace', () => {
        const command = getWorktreeOpenCommand(item, 'addToWorkspace', { isAddedFolder: true });

        expect(command.command).toBe(Commands.removeFromWorkspace);
        expect(command.arguments).toEqual([item]);
    });

    it('opens an added worktree folder when the action is not addToWorkspace', () => {
        const command = getWorktreeOpenCommand(item, 'newWindow', { isAddedFolder: true });

        expect(command.command).toBe('vscode.openFolder');
    });
});
