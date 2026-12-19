import { describe, expect, it, rs } from '@rstest/core';
import { terminalLabel } from '@/core/terminal/terminalBranches';

rs.mock('vscode', () => ({}));
rs.mock('@/core/git/scmGit', () => ({ gitApi: {} }));
rs.mock('@/core/log/logger', () => ({ default: { error: rs.fn() } }));

describe('terminal branch labels', () => {
    it('preserves a custom terminal title after the branch', () => {
        expect(terminalLabel('codex', 'feat/precise').title).toBe('feat/precise · codex');
    });
    it('replaces the previous branch after cd or checkout and restores the title outside the workspace', () => {
        const first = terminalLabel('bash', 'feat/init');
        const next = terminalLabel(first.title, 'feat/precise', first);
        expect(next.title).toBe('feat/precise · bash');
        expect(terminalLabel(next.title, undefined, next).title).toBe('bash');
    });
    it('keeps manual renames when a terminal already has a branch label', () => {
        const first = terminalLabel('bash', 'feat/init');
        expect(terminalLabel('my tasks', 'feat/init', first).title).toBe('feat/init · my tasks');
    });
    it('does not repeat a restored prefix or an extension-created worktree title', () => {
        expect(terminalLabel('feat/init · codex', 'feat/init').title).toBe('feat/init · codex');
        expect(terminalLabel('feat/init ⇄ /tmp/project', 'feat/init').title).toBe('feat/init · /tmp/project');
    });
    it('avoids empty separators and leaves unrelated terminals alone', () => {
        expect(terminalLabel('', 'feat/init').title).toBe('feat/init');
        expect(terminalLabel('bash', undefined).title).toBe('bash');
    });
});
