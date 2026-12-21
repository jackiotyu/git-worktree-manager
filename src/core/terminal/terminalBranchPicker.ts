import * as vscode from 'vscode';
import { APP_NAME } from '@/constants';

export const terminalBranchSetting = `${APP_NAME}.terminalBranchIndicator`;
type Mode = 'off' | 'statusBar' | 'both';

export function terminalBranchMode() {
    return vscode.workspace.getConfiguration().get<Mode>(terminalBranchSetting, 'off');
}

export function registerTerminalBranchPicker(context: vscode.ExtensionContext) {
    const command = `${APP_NAME}.selectTerminalBranchMode`;
    const title = vscode.l10n.t('Terminal branch indicators');
    const labels: Record<Mode, string> = {
        off: vscode.l10n.t('Hide branch indicators'),
        statusBar: vscode.l10n.t('Status bar only'),
        both: vscode.l10n.t('Status bar and terminal title'),
    };

    // Place the picker just after the built-in source control group (priority 10000).
    const item = vscode.window.createStatusBarItem('terminalBranchMode', vscode.StatusBarAlignment.Left, 9999);
    item.name = title;
    item.command = command;
    item.text = '$(terminal)';
    const refresh = () => {
        item.tooltip = `${title} · ${labels[terminalBranchMode()]}`;
        item.accessibilityInformation = { label: item.tooltip };
    };
    context.subscriptions.push(
        item,
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration(terminalBranchSetting)) refresh();
        }),
        vscode.commands.registerCommand(command, async () => {
            const current = terminalBranchMode();
            const options = (Object.keys(labels) as Mode[]).map((mode) => ({
                mode,
                label: mode === current ? `$(check) ${labels[mode]}` : labels[mode],
                description: mode,
            }));
            const selected = await vscode.window.showQuickPick(options, { title });
            if (selected && selected.mode !== terminalBranchMode()) {
                await vscode.workspace
                    .getConfiguration()
                    .update(terminalBranchSetting, selected.mode, vscode.ConfigurationTarget.Global);
            }
        }),
    );
    refresh();
    item.show();
}
