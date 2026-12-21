import * as vscode from 'vscode';
import { TerminalTitles } from './terminalTitles';
import { debounce } from 'lodash-es';
import { findPrefixPath, toSimplePath } from '@/core/util/path';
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

export function terminalCwd(terminal: IntegratedTerminal) {
    const cwd = terminal.shellIntegration?.cwd;
    return cwd?.scheme === 'file' ? cwd.fsPath : undefined;
}

const focusCommand = `${APP_NAME}.focusWorktreeTerminal`;
const setting = 'terminalBranchIndicator';
const integrationSetting = 'terminal.integrated.shellIntegration.enabled';
type Mode = 'off' | 'statusBar' | 'both';

export function registerTerminalBranches(context: vscode.ExtensionContext) {
    const titles = new TerminalTitles();
    let branches = new Map<string, string>();
    let session: ReturnType<typeof createSession> | undefined;

    function configure() {
        const mode = vscode.workspace.getConfiguration().get(integrationSetting, true)
            ? vscode.workspace.getConfiguration(APP_NAME).get<Mode>(setting, 'off')
            : 'off';
        session?.dispose();
        session = undefined;
        if (mode === 'both') titles.cancelRestore();
        else titles.restore();
        if (mode === 'both' || mode === 'statusBar') {
            session = createSession(mode === 'both' ? titles : undefined);
            session.setBranches(branches);
        }
    }
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (
                event.affectsConfiguration(`${APP_NAME}.${setting}`) ||
                event.affectsConfiguration(integrationSetting)
            ) {
                configure();
            }
        }),
        {
            dispose() {
                session?.dispose();
                titles.dispose();
            },
        },
    );
    configure();
    return (next: Map<string, string>) => {
        branches = next;
        session?.setBranches(next);
    };
}

function createSession(titles?: TerminalTitles) {
    const subscriptions: vscode.Disposable[] = [];
    const items = new Map<vscode.Terminal, vscode.StatusBarItem>();
    const listeners = new Map<Repository, vscode.Disposable>();
    let branches = new Map<string, string>();
    let disposed = false;

    function removeItem(terminal: vscode.Terminal) {
        items.get(terminal)?.dispose();
        items.delete(terminal);
    }

    async function updateTerminal(terminal: vscode.Terminal, index: number) {
        const cwd = branches.size ? terminalCwd(terminal) : undefined;
        // On Windows the shell may expand an 8.3 workspace path that VS Code cannot match directly.
        const root =
            cwd &&
            (vscode.workspace.getWorkspaceFolder(vscode.Uri.file(cwd))?.uri.fsPath ??
                (process.platform === 'win32' ? findPrefixPath(cwd, [...branches.keys()]) : undefined));
        const branch = root ? branches.get(toSimplePath(root)) : undefined;
        const active = terminal === vscode.window.activeTerminal;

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
            item.tooltip = `${branch}\n${cwd}`;
            item.command = { command: focusCommand, title: branch, arguments: [terminal] };
            item.show();
        } else {
            removeItem(terminal);
        }

        if (active) await titles?.update(terminal, branch);
    }

    const schedule = debounce(() => {
        vscode.window.terminals.forEach((terminal, index) => {
            if (branches.size || titles || items.has(terminal)) {
                void updateTerminal(terminal, index).catch((error) => logger.error(error));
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
        if (event) subscriptions.push(event(schedule));
    }
    subscriptions.push(
        vscode.commands.registerCommand(focusCommand, (terminal: vscode.Terminal) => {
            if (vscode.window.terminals.includes(terminal)) terminal.show();
        }),
        vscode.window.onDidChangeActiveTerminal(schedule),
        vscode.window.onDidOpenTerminal(schedule),
        vscode.window.onDidCloseTerminal((terminal) => {
            titles?.forget(terminal);
            removeItem(terminal);
            schedule();
        }),
        {
            dispose() {
                disposed = true;
                schedule.cancel();
                listeners.forEach((listener) => listener.dispose());
                items.forEach((item) => item.dispose());
                listeners.clear();
                items.clear();
            },
        },
    );
    let subscribed = false;
    function setBranches(next: Map<string, string>) {
        branches = next;
        for (const repo of listeners.keys()) {
            if (!branches.has(toSimplePath(repo.rootUri.fsPath))) unsubscribe(repo);
        }
        schedule();
        if (!branches.size) return;
        void gitApi.getAPI().then((api) => {
            if (!api || disposed || !branches.size) return;
            if (!subscribed) {
                subscriptions.push(api.onDidOpenRepository(subscribe), api.onDidCloseRepository(unsubscribe));
                subscribed = true;
            }
            api.repositories.forEach(subscribe);
        });
    }
    return {
        setBranches,
        dispose() {
            subscriptions.splice(0).forEach((item) => item.dispose());
        },
    };
}
