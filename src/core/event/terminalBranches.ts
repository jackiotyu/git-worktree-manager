import * as vscode from 'vscode';
import { readlink } from 'node:fs/promises';
import path from 'node:path';
import { debounce } from 'lodash-es';
import { toSimplePath } from '@/core/util/path';
import { gitApi } from '@/core/git/scmGit';
import type { Repository } from '@/@types/vscode.git';
import { APP_NAME } from '@/constants';
import logger from '@/core/log/logger';

// Shell integration is optional on the oldest VS Code versions we support.
type IntegratedTerminal = vscode.Terminal & { shellIntegration?: { cwd?: vscode.Uri } };
type ShellEvents = {
    onDidChangeTerminalShellIntegration?: vscode.Event<{ terminal: vscode.Terminal }>;
    onDidEndTerminalShellExecution?: vscode.Event<{ terminal: vscode.Terminal }>;
};

async function terminalCwd(terminal: IntegratedTerminal) {
    const shell = terminal.shellIntegration?.cwd;
    if (shell) return shell.fsPath;
    if (process.platform === 'linux') {
        const pid = await terminal.processId;
        if (pid) {
            try {
                return await readlink(`/proc/${pid}/cwd`);
            } catch {
                // The shell may have exited or be running on a different host.
            }
        }
    }
    const options = terminal.creationOptions;
    if ('cwd' in options) return typeof options.cwd === 'string' ? options.cwd : options.cwd?.fsPath;
}

const focusCommand = `${APP_NAME}.focusWorktreeTerminal`;
const separator = ' · ';

type TerminalLabel = { base: string; title: string };

export function terminalLabel(name: string, branch: string | undefined, previous?: TerminalLabel): TerminalLabel {
    let base = previous && previous.title === name ? previous.base : name;
    if (!branch) return { base, title: base };
    // VS Code can persist the previous title across window reloads.
    if (base.startsWith(branch + separator)) base = base.slice(branch.length + separator.length);
    if (base.startsWith(`${branch} ⇄ `)) base = base.slice(branch.length + ' ⇄ '.length);
    if (!base || base === branch) return { base, title: branch };
    return { base, title: branch + separator + base };
}

export function registerTerminalBranches(context: vscode.ExtensionContext) {
    const titles = new Map<vscode.Terminal, TerminalLabel>();
    const items = new Map<vscode.Terminal, vscode.StatusBarItem>();
    const listeners = new Map<Repository, vscode.Disposable>();
    let branches = new Map<string, string>();
    let disposed = false;
    let generation = 0;

    function removeItem(terminal: vscode.Terminal) {
        items.get(terminal)?.dispose();
        items.delete(terminal);
    }

    async function updateTerminal(terminal: vscode.Terminal, index: number, request: number) {
        const cwd = branches.size ? await terminalCwd(terminal) : undefined;
        if (disposed || generation !== request || !vscode.window.terminals.includes(terminal)) return;
        const root = cwd && vscode.workspace.getWorkspaceFolder(vscode.Uri.file(cwd))?.uri.fsPath;
        const branch = root ? branches.get(toSimplePath(root)) : undefined;
        const active = terminal === vscode.window.activeTerminal;
        const previous = titles.get(terminal);
        const name = terminal.name || path.basename(process.env.SHELL || '');
        const { base, title } = terminalLabel(name, branch, previous);
        if (branch) {
            let item = items.get(terminal);
            if (item?.priority !== 99 - index) {
                item?.dispose();
                item = vscode.window.createStatusBarItem(
                    `worktreeTerminal.${index}`,
                    vscode.StatusBarAlignment.Left,
                    99 - index,
                );
                items.set(terminal, item);
            }
            item.name = `Git Worktree Manager · ${branch}`;
            item.text = `$(terminal) ${index + 1} ${branch.replace(/\$\(/g, '\\$(')}${active ? ' $(check)' : ''}`;
            item.tooltip = `${title}\n${cwd}`;
            item.command = { command: focusCommand, title: branch, arguments: [terminal] };
            item.show();
        } else {
            removeItem(terminal);
        }

        // This command targets the active terminal only. Never steal focus from another session.
        if (!active || (!branch && !previous)) return;
        if (branch) titles.set(terminal, { base, title });
        else titles.delete(terminal);
        if (!title || title === terminal.name) return;
        await vscode.commands.executeCommand('workbench.action.terminal.renameWithArg', { name: title });
    }

    const schedule = debounce(() => {
        const request = ++generation;
        vscode.window.terminals.forEach((terminal, index) => {
            if (branches.size || titles.has(terminal) || items.has(terminal)) {
                void updateTerminal(terminal, index, request).catch((error) => logger.error(error));
            }
        });
    }, 120);
    const subscribe = (repo: Repository) => {
        const root = toSimplePath(repo.rootUri.fsPath);
        if (!branches.has(root) || listeners.has(repo)) return;
        const update = () => {
            const head = repo.state.HEAD;
            const branch = head?.name || (head?.commit && `@${head.commit.slice(0, 8)}`);
            if (branch && branches.get(root) !== branch) {
                branches.set(root, branch);
                schedule();
            }
        };
        listeners.set(repo, repo.state.onDidChange(update));
        update();
    };
    const unsubscribe = (repo: Repository) => {
        listeners.get(repo)?.dispose();
        listeners.delete(repo);
    };
    const events = vscode.window as ShellEvents;
    for (const event of [events.onDidChangeTerminalShellIntegration, events.onDidEndTerminalShellExecution]) {
        if (event) context.subscriptions.push(event(schedule));
    }
    context.subscriptions.push(
        vscode.commands.registerCommand(focusCommand, (terminal: vscode.Terminal) => {
            if (vscode.window.terminals.includes(terminal)) terminal.show();
        }),
        vscode.window.onDidChangeActiveTerminal(schedule),
        vscode.window.onDidOpenTerminal(schedule),
        vscode.window.onDidCloseTerminal((terminal) => {
            titles.delete(terminal);
            removeItem(terminal);
            schedule();
        }),
        {
            dispose() {
                disposed = true;
                schedule.cancel();
                listeners.forEach((listener) => listener.dispose());
                items.forEach((item) => item.dispose());
                titles.clear();
            },
        },
    );
    let subscribed = false;
    return (next: Map<string, string>) => {
        branches = next;
        for (const repo of listeners.keys()) {
            if (!branches.has(toSimplePath(repo.rootUri.fsPath))) unsubscribe(repo);
        }
        schedule();
        if (!branches.size) return;
        void gitApi.getAPI().then((api) => {
            if (!api || disposed) return;
            if (!subscribed) {
                context.subscriptions.push(api.onDidOpenRepository(subscribe), api.onDidCloseRepository(unsubscribe));
                subscribed = true;
            }
            api.repositories.forEach(subscribe);
        });
    };
}
