import * as vscode from 'vscode';
import logger from '@/core/log/logger';

const renameCommand = 'workbench.action.terminal.renameWithArg';
const shellName = /^(?:ba|da|z|fi|pw|k)?sh(?:\.exe)?$|^(?:powershell|cmd|nu)(?:\.exe)?$/i;

type Title = { base: string; applied: string };

// Only the explicitly opted-in "both" mode may claim a default shell title.
// A later user/shell rename relinquishes ownership for the rest of the session.
export class TerminalTitles implements vscode.Disposable {
    private readonly owned = new Map<vscode.Terminal, Title>();
    private readonly custom = new WeakSet<vscode.Terminal>();
    private unavailable = false;
    private restoreListener?: vscode.Disposable;

    async update(terminal: vscode.Terminal, branch?: string) {
        if (terminal !== vscode.window.activeTerminal || this.unavailable || this.custom.has(terminal)) return;
        const previous = this.owned.get(terminal);
        if (previous && terminal.name !== previous.applied) {
            this.owned.delete(terminal);
            this.custom.add(terminal);
            return;
        }
        if (!previous && (!branch || !shellName.test(terminal.name))) return;
        const base = previous?.base ?? terminal.name;
        const applied = branch ? `${branch} · ${base}` : base;
        if (applied === terminal.name) return;

        // VS Code has no public setter for Terminal.name. Keep the status bar working
        // if this optional command disappears or its behavior changes.
        try {
            await vscode.commands.executeCommand(renameCommand, { name: applied });
            if (branch) this.owned.set(terminal, { base, applied });
            else this.owned.delete(terminal);
        } catch (error) {
            this.unavailable = true;
            this.owned.clear();
            logger.error(`Terminal title update unavailable: ${String(error)}`);
        }
    }

    forget(terminal: vscode.Terminal) {
        this.owned.delete(terminal);
    }

    restore() {
        // The command only operates on the active terminal. Never switch tabs to rename them.
        const restoreActive = async () => {
            for (const terminal of this.owned.keys()) {
                if (!vscode.window.terminals.includes(terminal)) this.forget(terminal);
            }
            const active = vscode.window.activeTerminal;
            if (active && this.owned.has(active)) await this.update(active);
            if (!this.owned.size) this.cancelRestore();
        };
        if (!this.owned.size || this.restoreListener) return;
        this.restoreListener = vscode.Disposable.from(
            vscode.window.onDidChangeActiveTerminal(restoreActive),
            vscode.window.onDidCloseTerminal(restoreActive),
        );
        void restoreActive();
    }

    cancelRestore() {
        this.restoreListener?.dispose();
        this.restoreListener = undefined;
    }

    dispose() {
        this.cancelRestore();
        this.owned.clear();
    }
}
