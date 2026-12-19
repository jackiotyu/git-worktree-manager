import * as vscode from 'vscode';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { comparePath } from '@/core/util/path';

const fingerprint = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32);
const generatedDirectory = /^gwm-([a-f0-9]{32})-([a-f0-9]{32})(?:-\d+)?$/;

export async function generatedWorkspace(storage: string, repo: string, root: string, folder: string, name: string) {
    const contents = JSON.stringify({ folders: [{ path: root }, { path: folder, name }] }, null, 4);
    const key = `gwm-${fingerprint(root)}-${fingerprint(contents)}`;
    const base = path.join(storage, 'workspaces');
    await mkdir(base, { recursive: true });
    // Cleanup can leave gaps between slots. Look for a match before allocating a new one.
    const entries = await readdir(base, { withFileTypes: true });
    for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.startsWith(key) || !generatedDirectory.test(entry.name)) continue;
        const file = path.join(base, entry.name, `${repo}.code-workspace`);
        if ((await readFile(file, 'utf8').catch(() => undefined)) === contents) return file;
    }

    // Reserve a fresh directory without overwriting customized files or following symlinks.
    for (let slot = 0; ; slot++) {
        const directory = path.join(base, slot ? `${key}-${slot}` : key);
        try {
            await mkdir(directory);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
            throw error;
        }
        const file = path.join(directory, `${repo}.code-workspace`);
        await writeFile(file, contents, { flag: 'wx' });
        return file;
    }
}

// Only offer pristine generated files, including the root-only document left by a removal.
// Unknown formats, legacy UUIDs, comments and custom settings are deliberately excluded.
async function cleanupCandidate(base: string, directory: string) {
    const match = generatedDirectory.exec(directory);
    if (!match) return;
    const parent = path.join(base, directory);
    const files = await readdir(parent, { withFileTypes: true });
    if (files.length !== 1 || !files[0].isFile() || !files[0].name.endsWith('.code-workspace')) return;
    const file = path.join(parent, files[0].name);
    if (comparePath(file, vscode.workspace.workspaceFile?.fsPath)) return;
    const contents = await readFile(file, 'utf8');
    const { folders } = JSON.parse(contents);
    const root = folders?.[0]?.path;
    if (typeof root !== 'string' || fingerprint(root) !== match[1]) return;
    const rootOnly = JSON.stringify({ folders: [{ path: root }] }, null, 4);
    if (fingerprint(contents) !== match[2] && contents !== rootOnly) return;
    return {
        label: files[0].name,
        description: folders.map((entry: { path: string }) => entry.path).join(' · '),
        detail: file,
        file,
        directory,
        contents,
    };
}

export async function cleanGeneratedWorkspaces(storage: string) {
    const base = path.join(storage, 'workspaces');
    const directories = await readdir(base, { withFileTypes: true }).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
        return [];
    });
    const candidates = [];
    for (const entry of directories) {
        if (!entry.isDirectory()) continue;
        const item = await cleanupCandidate(base, entry.name).catch(() => undefined);
        if (item) candidates.push(item);
    }
    if (!candidates.length) {
        void vscode.window.showInformationMessage(vscode.l10n.t('No unmodified generated workspaces to clean up.'));
        return;
    }
    const selected = await vscode.window.showQuickPick(candidates, {
        canPickMany: true,
        placeHolder: vscode.l10n.t('Select generated workspace files that are closed in all windows'),
    });
    if (!selected?.length) return;
    const confirm = vscode.l10n.t('Delete');
    const reply = await vscode.window.showWarningMessage(
        vscode.l10n.t('Delete {0} selected workspace files? Project folders will be kept.', selected.length),
        { modal: true },
        confirm,
    );
    if (reply !== confirm) return;
    for (const item of selected) {
        // Recheck the file after the prompts in case the user edited or opened it.
        const current = await cleanupCandidate(base, item.directory).catch(() => undefined);
        if (current?.file !== item.file || current.contents !== item.contents) continue;
        await unlink(item.file);
        await rmdir(path.dirname(item.file)).catch(() => undefined); // Never remove a non-empty directory.
    }
}
