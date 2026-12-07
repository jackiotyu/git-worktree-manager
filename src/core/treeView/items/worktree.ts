import * as vscode from 'vscode';
import { TreeItemKind, WORK_TREE_SCHEME } from '@/constants';
import { judgeIncludeFolder, judgeAddedFolder, getFolderIcon } from '@/core/util/folder';
import { getWorktreeStatus } from '@/core/util/worktree';
import { getAheadBehindCommitCount } from '@/core/git/getAheadBehindCommitCount';
import { getUpstream } from '@/core/git/getUpstream';
import { IWorktreeDetail, IWorktreeLess } from '@/types';
import type { WorkspaceMainGitFolderItem } from './folder';
import type { GitFolderItem } from './gitFolder';
import type { WorktreeGroupItem } from './worktreeGroup';
import { TreeViewManager } from '@/core/treeView/treeViewManager';
import { parseUpstream } from '@/core/util/ref';
import { formatTime, formatTimeDetail } from '@/core/util/parse';
import logger from '@/core/log/logger';
import { Config } from '@/core/config/setting';
import { formatTemplate, TemplateVars } from '@/core/util/template';
import { getWorktreeOpenCommand } from '@/core/util/worktreeOpenAction';
import path from 'path';

export class WorktreeItem extends vscode.TreeItem implements IWorktreeLess {
    iconPath: vscode.ThemeIcon = new vscode.ThemeIcon('folder');
    fsPath: string = '';
    uriPath: string = '';
    name: string = '';
    readonly type = TreeItemKind.worktree;
    upstream: string = '';
    remote?: string;
    remoteRef?: string;
    isBranch?: boolean;
    mainFolder: string = '';
    private ahead?: number;
    private behind?: number;
    private isCurrent: boolean = false;
    private updatingAheadBehind: boolean = false;

    constructor(
        private viewItem: IWorktreeDetail,
        collapsible: vscode.TreeItemCollapsibleState,
        public parent?: GitFolderItem | WorkspaceMainGitFolderItem | WorktreeGroupItem,
        // Worktrees of nested repositories under the current workspace folder are marked with the check icon
        private inWorkspace: boolean = false,
    ) {
        super(WorktreeItem.generateLabel(viewItem), collapsible);
        this.isCurrent = judgeIncludeFolder(viewItem.path);

        this.setProperties();
        if (viewItem.upstream !== undefined || viewItem.ahead !== undefined || viewItem.behind !== undefined) {
            this.upstream = viewItem.upstream || '';
            this.remote = viewItem.remote;
            this.remoteRef = viewItem.remoteRef;
            this.ahead = viewItem.ahead;
            this.behind = viewItem.behind;
        } else {
            this.initUpstreamInfo();
        }
        this.init();
    }

    reload() {
        this.initUpstreamInfo();
    }

    init() {
        this.setDescription();
        this.setTooltip();
        this.setCommand();
        this.setIcon();
        this.setContextValue();
        this.setResourceUri();
    }

    private static generateLabel(item: IWorktreeDetail): string {
        const labelTemplate = Config.get('treeView.worktreeLabelTemplate', '');
        if (labelTemplate) return formatTemplate(labelTemplate, WorktreeItem.getTemplateVars(item));
        return item.folderName ? `${item.name} ⇄ ${item.folderName}` : item.name;
    }

    private static getTemplateVars(item: IWorktreeDetail): TemplateVars {
        const worktreePath = item.path;
        const relativePath = item.isMain
            ? path.posix.basename(worktreePath)
            : path.posix.relative(item.mainFolder, worktreePath);
        /* eslint-disable @typescript-eslint/naming-convention */
        return {
            FULL_PATH: worktreePath,
            BASE_NAME: path.posix.basename(worktreePath),
            BASE_ROOT_NAME: path.basename(path.dirname(item.mainFolder)),
            BASE_ROOT: path.dirname(item.mainFolder),
            RELATIVE_PATH: relativePath,
            LAST_COMMIT: item.lastCommitDate ? formatTime(item.lastCommitDate) : '',
            REF_NAME: item.name,
        };
        /* eslint-enable @typescript-eslint/naming-convention */
    }

    private setProperties() {
        const item = this.viewItem;
        this.id = item.path;
        const uri = vscode.Uri.file(item.path);
        this.uriPath = uri.toString();
        this.fsPath = uri.fsPath;
        this.name = item.name;
        this.isBranch = item.isBranch;
        this.mainFolder = item.mainFolder;
    }

    private setDescription() {
        const descriptionList = [];
        if (this.viewItem.isMain) descriptionList.push('✨ ');
        if (this.ahead) descriptionList.push(`${this.ahead}↑ `);
        if (this.behind) descriptionList.push(`${this.behind}↓ `);

        const descriptionTemplate = Config.get('treeView.worktreeDescriptionTemplate', '$FULL_PATH');
        descriptionList.push(formatTemplate(descriptionTemplate, WorktreeItem.getTemplateVars(this.viewItem)));
        this.description = descriptionList.join('');
    }

    private setCommand() {
        this.command = getWorktreeOpenCommand(
            { name: this.name, fsPath: this.fsPath, uriPath: this.uriPath },
            Config.get('worktreeOpenAction', 'newWindow'),
            { isAddedFolder: judgeAddedFolder(this.viewItem.path) },
        );
    }

    private setIcon() {
        const item = this.viewItem;
        const themeColor = this.isCurrent || this.inWorkspace ? new vscode.ThemeColor('terminal.ansiBlue') : void 0;
        switch (true) {
            case this.updatingAheadBehind:
                this.iconPath = new vscode.ThemeIcon('loading~spin', themeColor);
                break;
            case item.prunable:
                this.iconPath = new vscode.ThemeIcon('error', themeColor);
                break;
            case item.locked:
                this.iconPath = new vscode.ThemeIcon('lock', themeColor);
                break;
            case this.inWorkspace:
                this.iconPath = new vscode.ThemeIcon('check', themeColor);
                break;
            default:
                this.iconPath = getFolderIcon(item.path, themeColor);
                break;
        }
    }

    private setContextValue() {
        const item = this.viewItem;
        const lockPost = (!item.isMain && (item.locked ? '.lock' : '.unlock')) || '';
        const mainPost = item.isMain ? '.main' : '';
        const currentPost = judgeIncludeFolder(item.path) ? '.current' : '';
        const aheadPost = this.ahead ? '.ahead' : '';
        const behindPost = this.behind ? '.behind' : '';
        const fetchPost = this.upstream ? '.fetch' : '';
        const notBare = item.isBare ? '' : '.notBare';
        this.contextValue = `git-worktree-manager.worktreeItem${notBare}${mainPost}${lockPost}${currentPost}${aheadPost}${behindPost}${fetchPost}`;
    }

    private setTooltip() {
        const item = this.viewItem;
        const isCurrent = this.isCurrent;
        const tooltip = new vscode.MarkdownString('', true);
        tooltip.appendMarkdown(vscode.l10n.t('$(folder) folder {0}\n\n', item.path));

        let sourceIcon = 'git-commit';
        let sourceName = vscode.l10n.t('commit');
        if (item.isBare) {
            sourceIcon = 'repo';
            sourceName = 'BARE';
        } else if (item.isBranch) {
            sourceIcon = 'source-control';
            sourceName = vscode.l10n.t('branch');
        } else if (item.isTag) {
            sourceIcon = 'tag';
            sourceName = vscode.l10n.t('tag');
        }
        tooltip.appendMarkdown(`$(${sourceIcon}) ${sourceName}  ${item.name}\n\n`);
        if (sourceIcon !== 'git-commit' && !item.isBare) {
            tooltip.appendMarkdown(`$(git-commit) ${vscode.l10n.t('commit')}  ${item.hash.slice(0, 8)}\n\n`);
        }
        item.prunable && tooltip.appendMarkdown(vscode.l10n.t('$(error) Detached from Git version\n\n'));
        item.locked &&
            tooltip.appendMarkdown(vscode.l10n.t('$(lock) The worktree is locked to prevent accidental purging\n\n'));
        item.isMain &&
            tooltip.appendMarkdown(vscode.l10n.t('✨ Main worktree folder, cannot be cleared or locked\n\n'));
        this.ahead && tooltip.appendMarkdown(vscode.l10n.t('$(arrow-up) Ahead commits {0}\n\n', `${this.ahead}`));
        this.behind && tooltip.appendMarkdown(vscode.l10n.t('$(arrow-down) Behind commits {0}\n\n', `${this.behind}`));
        if (item.lastCommitDate) {
            tooltip.appendMarkdown(
                vscode.l10n.t(
                    '$(history) Last commit {0} _({1})_\n\n',
                    formatTime(item.lastCommitDate),
                    formatTimeDetail(item.lastCommitDate),
                ),
            );
        }
        !isCurrent && tooltip.appendMarkdown(vscode.l10n.t('*Click to open this worktree in a new window*\n\n'));

        this.tooltip = tooltip;
    }

    // Manually obtain ahead/behind
    private async initUpstreamInfo() {
        const needFetch = Config.get('treeView.showFetchInTreeItem', true);
        if (!needFetch) return;

        try {
            const item = this.viewItem;

            if (item.isBare) return;
            if (!item.isBranch) return;

            if (this.updatingAheadBehind) return;
            this.updatingAheadBehind = true;

            this.upstream = await getUpstream(item.path);

            const { branch, remote } = parseUpstream(this.upstream);
            this.remote = remote;
            this.remoteRef = branch;

            const aheadBehind = await getAheadBehindCommitCount(item.name, `refs/remotes/${this.upstream}`, item.path);

            this.ahead = aheadBehind?.ahead;
            this.behind = aheadBehind?.behind;
        } catch (error) {
            logger.error(String(error));
        } finally {
            this.updatingAheadBehind = false;
            this.updateView();
        }
    }

    private updateView() {
        this.init();
        TreeViewManager.updateWorktreeView(this);
        TreeViewManager.updateGitFolderView(this);
    }

    private setResourceUri() {
        if (this.viewItem.isBranch) {
            this.resourceUri = vscode.Uri.parse(
                `${WORK_TREE_SCHEME}://status/worktree/${getWorktreeStatus({ ahead: this.ahead, behind: this.behind })}`,
            );
        }
    }
}
