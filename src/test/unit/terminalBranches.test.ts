import { afterEach, beforeEach, describe, expect, it, rs } from '@rstest/core';
import type * as vscode from 'vscode';
import path from 'node:path';
import { registerTerminalBranches, terminalCwd } from '@/core/terminal/terminalBranches';
import { toSimplePath } from '@/core/util/path';

function signal<T = void>() {
    const listeners = new Set<(value: T) => void>();
    return {
        event(handler: (value: T) => void) {
            listeners.add(handler);
            return { dispose: () => listeners.delete(handler) };
        },
        fire(value: T) {
            listeners.forEach((handler) => handler(value));
        },
        count: () => listeners.size,
    };
}
const root = toSimplePath(path.resolve('/project'));
const other = toSimplePath(path.resolve('/project/.worktrees/ui'));
const uri = (fsPath: string) => ({ scheme: 'file', fsPath });
const makeTerminal = (cwd: string, name = 'bash') => ({
    name,
    shellIntegration: { cwd: uri(cwd) },
    show: rs.fn(),
});
type TestTerminal = ReturnType<typeof makeTerminal>;
const config = signal<{ affectsConfiguration: (key: string) => boolean }>();
const open = signal<TestTerminal>();
const activate = signal<TestTerminal>();
const close = signal<TestTerminal>();
const shell = signal();
const changed = signal();
const repo = { rootUri: uri(root), state: { HEAD: { name: 'main' }, onDidChange: changed.event } };
const repoOpen = signal<typeof repo>();
const repoClose = signal<typeof repo>();
const api = { repositories: [repo], onDidOpenRepository: repoOpen.event, onDidCloseRepository: repoClose.event };
const getAPI = rs.fn(async () => api);
let terminals: TestTerminal[];
let active: TestTerminal;
let mode: string;
let integrationEnabled: boolean;
const register = rs.fn(() => ({ dispose: rs.fn() }));
const rename = rs.fn(async (_command: string, { name }: { name: string }) => {
    active.name = name;
});
const createItem = rs.fn((_id: string, _alignment: number, priority: number) => ({
    priority,
    text: '',
    tooltip: '',
    show: rs.fn(),
    dispose: rs.fn(),
    command: undefined as vscode.Command | undefined,
}));
rs.mock('@/core/git/scmGit', () => ({ gitApi: { getAPI: () => getAPI() } }));
rs.mock('@/core/log/logger', () => ({ default: { error: rs.fn() } }));
rs.mock('vscode', () => ({
    StatusBarAlignment: { Left: 1 },
    Uri: { file: (value: string) => uri(value) },
    Disposable: { from: (...items: vscode.Disposable[]) => ({ dispose: () => items.forEach((i) => i.dispose()) }) },
    workspace: {
        getConfiguration: () => ({
            get: (key: string) => (key === 'terminal.integrated.shellIntegration.enabled' ? integrationEnabled : mode),
        }),
        onDidChangeConfiguration: (fn: Parameters<typeof config.event>[0]) => config.event(fn),
        getWorkspaceFolder: (value: vscode.Uri) => ({ uri: value }),
    },
    window: {
        get terminals() {
            return terminals;
        },
        get activeTerminal() {
            return active;
        },
        get onDidOpenTerminal() {
            return open.event;
        },
        get onDidCloseTerminal() {
            return close.event;
        },
        get onDidChangeActiveTerminal() {
            return activate.event;
        },
        get onDidChangeTerminalShellIntegration() {
            return shell.event;
        },
        get createStatusBarItem() {
            return createItem;
        },
    },
    commands: {
        get registerCommand() {
            return register;
        },
        get executeCommand() {
            return rename;
        },
    },
}));

let context: vscode.ExtensionContext;
const tick = () => rs.advanceTimersByTimeAsync(150);
async function start(value: string) {
    mode = value;
    const update = registerTerminalBranches(context);
    update(
        new Map([
            [root, 'main'],
            [other, 'feat/ui'],
        ]),
    );
    await tick();
    return update;
}
function setMode(next: string) {
    mode = next;
    config.fire({ affectsConfiguration: () => true });
}
beforeEach(() => {
    rs.useFakeTimers();
    rs.clearAllMocks();
    integrationEnabled = true;
    active = makeTerminal(root);
    terminals = [active];
    repo.state.HEAD.name = 'main';
    context = { subscriptions: [] } as unknown as vscode.ExtensionContext;
});
afterEach(() => {
    context.subscriptions.splice(0).forEach((item) => item.dispose());
    rs.useRealTimers();
    expect(config.count() + open.count() + activate.count() + close.count() + shell.count()).toBe(0);
    expect(repoOpen.count() + repoClose.count() + changed.count()).toBe(0);
});

describe('terminal branch indicators', () => {
    it('does no terminal work when disabled and disposes subscriptions on a live setting change', async () => {
        await start('off');
        expect(getAPI).not.toHaveBeenCalled();
        expect(register).not.toHaveBeenCalled();
        expect(open.count()).toBe(0);
        setMode('statusBar');
        await tick();
        expect(open.count()).toBe(1);
        expect(changed.count()).toBe(1);
        setMode('off');
        expect(createItem.mock.results[0].value.dispose).toHaveBeenCalledOnce();
        expect(register.mock.results[0].value.dispose).toHaveBeenCalledOnce();
        expect(open.count() + changed.count()).toBe(0);
    });

    it('creates clickable items, follows focus and cwd, and removes closed terminals', async () => {
        await start('statusBar');
        const second = makeTerminal(other);
        terminals.push(second);
        open.fire(second);
        await tick();
        const [first, next] = createItem.mock.results.map((r) => r.value);
        expect(first.text).toContain('main $(check)');
        expect(next.text).toContain('feat/ui');
        const focus = (register.mock.calls[0] as unknown as [string, (t: TestTerminal) => void])[1];
        focus(next.command?.arguments?.[0]);
        expect(second.show).toHaveBeenCalledOnce();
        active = second;
        activate.fire(second);
        second.shellIntegration.cwd = uri(root);
        shell.fire();
        await tick();
        expect(next.text).toContain('main $(check)');
        expect(first.text).not.toContain('$(check)');
        terminals.pop();
        active = terminals[0];
        close.fire(second);
        expect(next.dispose).toHaveBeenCalledOnce();
        expect(rename).not.toHaveBeenCalled();
    });

    it('subscribes once per repo and detaches on close or workspace removal', async () => {
        const update = await start('statusBar');
        repoOpen.fire(repo);
        expect(changed.count()).toBe(1);
        repo.state.HEAD.name = 'new-branch';
        changed.fire();
        await tick();
        const item = createItem.mock.results[0].value;
        expect(item.text).toContain('new-branch');
        repoClose.fire(repo);
        expect(changed.count()).toBe(0);
        repoOpen.fire(repo);
        update(new Map());
        await tick();
        expect(changed.count()).toBe(0);
        expect(item.dispose).toHaveBeenCalledOnce();
    });

    it('leaves subsequent user or shell renames alone even after re-enabling titles', async () => {
        await start('both');
        expect(active.name).toBe('main · bash');
        active.name = 'coding agent';
        repo.state.HEAD.name = 'next';
        changed.fire();
        await tick();
        setMode('off');
        setMode('both');
        await tick();
        expect(active.name).toBe('coding agent');
        expect(rename).toHaveBeenCalledOnce();
    });

    it('restores the original active title on disable', async () => {
        await start('both');
        setMode('off');
        await tick();
        expect(active.name).toBe('bash');
    });

    it('prefixes existing titles on activation and keeps the original name across branch changes', async () => {
        active.name = 'Backend Server';
        const second = makeTerminal(other, 'Codex');
        terminals.push(second);
        await start('both');
        expect(active.name).toBe('main · Backend Server');
        expect(second.name).toBe('Codex');
        repo.state.HEAD.name = 'feat/init';
        changed.fire();
        await tick();
        expect(active.name).toBe('feat/init · Backend Server');
        active = second;
        activate.fire(second);
        await tick();
        expect(second.name).toBe('feat/ui · Codex');
        setMode('statusBar');
        await tick();
        expect(second.name).toBe('Codex');
        active = terminals[0];
        activate.fire(active);
        await tick();
        expect(active.name).toBe('Backend Server');
    });

    it('skips an existing matching prefix', async () => {
        active.name = 'main · Codex';
        await start('both');
        expect(rename).not.toHaveBeenCalled();
    });

    it('hides both indicators when integration is disabled even if the terminal still reports a cwd', async () => {
        integrationEnabled = false;
        await start('both');
        expect(createItem).not.toHaveBeenCalled();
        expect(rename).not.toHaveBeenCalled();
        const toggle = (enabled: boolean) => {
            integrationEnabled = enabled;
            config.fire({ affectsConfiguration: (key) => key === 'terminal.integrated.shellIntegration.enabled' });
        };
        toggle(true);
        await tick();
        expect(active.name).toBe('main · bash');
        toggle(false);
        await tick();
        expect(active.name).toBe('bash');
        expect(createItem.mock.results[0].value.dispose).toHaveBeenCalledOnce();
    });

    it('hides both indicators when the shell stops providing its cwd', async () => {
        await start('both');
        Object.assign(active, { shellIntegration: undefined, processId: Promise.resolve(process.pid) });
        shell.fire();
        await tick();
        expect(createItem.mock.results[0].value.dispose).toHaveBeenCalledOnce();
        expect(active.name).toBe('bash');
    });

    it('continues with status items if the optional command fails', async () => {
        rename.mockRejectedValueOnce(new Error('unknown command'));
        await start('both');
        shell.fire();
        await tick();
        expect(rename).toHaveBeenCalledOnce();
        expect(createItem.mock.results[0].value.text).toContain('main');
    });

    it('ignores the launch directory and live process ID without shell integration', () => {
        const terminal = {
            creationOptions: { cwd: root },
            processId: Promise.resolve(process.pid),
        } as unknown as vscode.Terminal;
        expect(terminalCwd(terminal)).toBeUndefined();
    });
});
