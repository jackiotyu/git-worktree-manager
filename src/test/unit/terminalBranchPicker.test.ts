import { afterEach, beforeEach, describe, expect, it, rs } from '@rstest/core';
import type * as vscode from 'vscode';
import { registerTerminalBranchPicker, terminalBranchSetting } from '@/core/terminal/terminalBranchPicker';

let mode: string;
let select: () => Promise<void>;
let change: (event: { affectsConfiguration: (key: string) => boolean }) => void;
const context = { subscriptions: [] } as unknown as vscode.ExtensionContext;
const item = { command: '', text: '', tooltip: '', show: rs.fn(), dispose: rs.fn() };
const update = rs.fn();
const pick = rs.fn(async (_options: vscode.QuickPickItem[]) => undefined as vscode.QuickPickItem | undefined);
const disposeCommand = rs.fn();
const disposeListener = rs.fn();

rs.mock('vscode', () => ({
    StatusBarAlignment: { Left: 1 },
    ConfigurationTarget: { Global: 1 },
    l10n: { t: (text: string) => text },
    workspace: {
        getConfiguration: () => ({ get: () => mode, update }),
        onDidChangeConfiguration: (callback: typeof change) => {
            change = callback;
            return { dispose: disposeListener };
        },
    },
    window: {
        createStatusBarItem: () => item,
        showQuickPick: (options: vscode.QuickPickItem[]) => pick(options),
    },
    commands: {
        registerCommand: (name: string, callback: typeof select) => {
            expect(name).toBe(item.command);
            select = callback;
            return { dispose: disposeCommand };
        },
    },
}));

describe('terminal branch mode picker', () => {
    beforeEach(() => {
        rs.clearAllMocks();
        mode = 'off';
        registerTerminalBranchPicker(context);
    });
    afterEach(() => {
        context.subscriptions.splice(0).forEach((subscription) => subscription.dispose());
        expect(item.dispose).toHaveBeenCalledOnce();
        expect(disposeListener).toHaveBeenCalledOnce();
        expect(disposeCommand).toHaveBeenCalledOnce();
    });

    it('shows just the terminal icon even without worktrees and leaves settings untouched on cancel', async () => {
        expect(item.text).toBe('$(terminal)');
        expect(item.show).toHaveBeenCalledOnce();
        await select();
        const options = pick.mock.calls[0][0];
        expect(options.map((option) => option.description)).toEqual(['off', 'statusBar', 'both']);
        expect(options[0].label).toContain('$(check)');
        expect(update).not.toHaveBeenCalled();
    });

    it('saves a new mode globally and follows external setting changes without rewriting the current mode', async () => {
        pick.mockImplementationOnce(async (options) => options[2]);
        await select();
        expect(update).toHaveBeenCalledWith(terminalBranchSetting, 'both', 1);
        mode = 'statusBar';
        change({ affectsConfiguration: (key) => key === terminalBranchSetting });
        expect(item.tooltip).toContain('Status bar only');
        pick.mockImplementationOnce(async (options) => options[1]);
        await select();
        expect(pick.mock.calls[1][0].map((option) => option.label.includes('$(check)'))).toEqual([false, true, false]);
        expect(update).toHaveBeenCalledOnce();
    });
});
