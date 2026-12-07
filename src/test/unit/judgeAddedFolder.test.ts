import { describe, expect, it, rs } from '@rstest/core';
import { judgeAddedFolder } from '../../core/util/folder';

rs.mock('vscode', () => ({}));

rs.mock('@/core/folderRoot', () => ({
    default: {
        uri: { fsPath: '/repo/main' },
        folderPathSet: new Set(['/repo/main', '/repo/feature']),
    },
}));

describe('judgeAddedFolder', () => {
    it('recognizes a folder added to the workspace', () => {
        expect(judgeAddedFolder('/repo/feature')).toBe(true);
    });

    it('excludes the first workspace folder, which is the window folder', () => {
        expect(judgeAddedFolder('/repo/main')).toBe(false);
    });

    it('excludes a folder outside the workspace', () => {
        expect(judgeAddedFolder('/repo/other')).toBe(false);
    });
});
