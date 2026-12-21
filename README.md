
# Git Worktree Manager

[![Visual Studio Marketplace Installs](https://img.shields.io/visual-studio-marketplace/i/jackiotyu.git-worktree-manager)](https://marketplace.visualstudio.com/items?itemName=jackiotyu.git-worktree-manager)
[![Open VSX Downloads](https://shields.io/open-vsx/dt/jackiotyu/git-worktree-manager)](https://open-vsx.org/extension/jackiotyu/git-worktree-manager)
[![GitHub release](https://img.shields.io/github/v/release/jackiotyu/git-worktree-manager)](https://github.com/jackiotyu/git-worktree-manager/releases)
[![GitHub Open Issues](https://img.shields.io/github/issues/jackiotyu/git-worktree-manager)](https://github.com/jackiotyu/git-worktree-manager/issues)
[![License](https://img.shields.io/github/license/jackiotyu/git-worktree-manager)](https://github.com/jackiotyu/git-worktree-manager/blob/main/LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/jackiotyu/git-worktree-manager)](https://github.com/jackiotyu/git-worktree-manager)

English | [简体中文](./README.zh-CN.md)

**Manage Git worktrees safely and efficiently inside Visual Studio Code.**  
Create, switch, and clean up worktrees without losing track of your branches.

<img src="./images/overview.png" width="800" />

## Support 💖

If you enjoy this extension, consider giving it a [star ⭐](https://github.com/jackiotyu/git-worktree-manager) and sharing it on social platforms like [X.com](https://x.com/intent/post?text=Check%20out%20this%20awesome%20VSCode%20extension%20for%20managing%20Git%20worktrees!!%20https%3A%2F%2Fgithub.com%2Fjackiotyu%2Fgit-worktree-manager)—it really helps!
<table>
  <tr>
    <td align="center">
      <img src="./images/donate/paypal.png" width="200" alt="PayPal Donate"/><br/>
      <b>PayPal</b>
    </td>
    <td align="center">
      <img src="./images/donate/wechat.png" width="200" alt="WeChat Donate"/><br/>
      <b>微信</b>
    </td>
  </tr>
</table>


## Why Git Worktree Manager? 🌟

Git worktrees make parallel development cleaner by isolating branches into separate directories,  
but managing them manually can be tedious and error-prone.

Git Worktree Manager brings worktree management into VS Code,  
helping you create, switch, and clean up worktrees safely while keeping your repository organized.

<video src="./images/manage-multiple-repositories.mp4" controls="controls" width="800" height="450"></video>
> [Manage multiple repositories effortlessly within VSCode.](./images/manage-multiple-repositories.mp4)


### Key Features 🎯
- **Quick Worktree Switching**: Switch between worktrees using `Ctrl+Shift+R` or the Source Control view. 
  <video src="https://cdn.jsdelivr.net/gh/jackiotyu/git-worktree-manager@0.4.6/images/switch-branch.mp4" controls="controls" width="800" height="450"></video> 
  > [Switch branches seamlessly with a single command.](https://cdn.jsdelivr.net/gh/jackiotyu/git-worktree-manager@0.4.6/images/switch-branch.mp4) 
- **Effortless Worktree Creation**: Create new worktrees without touching the command line. 
  <video src="https://cdn.jsdelivr.net/gh/jackiotyu/git-worktree-manager@0.4.6/images/create-worktree.mp4" controls="controls" width="800" height="450"></video> 
  > [Create a new worktree in seconds.](https://cdn.jsdelivr.net/gh/jackiotyu/git-worktree-manager@0.4.6/images/create-worktree.mp4) 
- **Workspace Integration**: Adding a worktree to a local single-folder window opens `<repo>.code-workspace` in the same window. The extension stores the file outside the repository in its global storage. Existing workspaces keep their names. The extension also detects `git worktree remove` in a terminal. It removes a previously recognized worktree from Explorer only when both the Git registration and directory are gone.
  - Each main repository path gets one default workspace. Reopening it adds missing folders without replacing existing names or settings. Removing the last linked worktree keeps the file for reuse. **Worktree: Open Workspace Storage Folder** opens the storage directory for manual management. The extension never deletes workspace files, including those created by older versions.
  <video src="./images/add-worktrees-to-workspace.mp4" controls="controls" width="800" height="450"></video> 
  > [Add worktrees to your workspace with a click.](https://cdn.jsdelivr.net/gh/jackiotyu/git-worktree-manager@0.4.6/images/add-worktrees-to-workspace.mp4) 
- **Terminal branches (opt-in)**: With multiple worktrees of the same repository in the workspace, set `git-worktree-manager.terminalBranchIndicator` in User Settings to `statusBar` for clickable branch labels. The default is `off`.
  - Click the terminal icon next to the Git controls in the status bar to choose a mode. The check mark shows the current user setting.
  - `both` also tries to prefix the active terminal's existing title (for example, `feat/init · Codex`) using an optional VS Code command. Once you or the shell change that title, the extension stops renaming that terminal for the session.
  - All platforms require shell integration to report the current directory. Indicators are hidden when integration is disabled or the directory is unavailable.
  - If VS Code cannot rename a terminal, the status bar remains available. Switching away from `both` restores managed titles when each terminal becomes active.
- **Favorites Management**: Save frequently used worktrees for quick access. 
  <video src="./images/drop-to-favorites.mp4" controls="controls" width="800" height="450"></video> 
  > [Drop worktrees to favorites for instant access.](https://cdn.jsdelivr.net/gh/jackiotyu/git-worktree-manager@0.4.6/images/drop-to-favorites.mp4) 
- **Nested Git Repositories**: Run **Select Nested Git Repositories** to scan your workspace folders for nested Git repositories, then multi-select which to show. Remove repositories you no longer need.
- **Worktree Groups**: Organize worktrees into local, collapsible groups without changing Git metadata or repository files.
- **Worktree Sorting**: Use the **Sort Worktrees** dropdown beside the search icon in the Worktree List header to keep Git's default order (the main worktree stays first among ungrouped worktrees) or opt in to sorting by name (A to Z / Z to A) or creation time (newest / oldest first). The current order is greyed out in the menu. Your choice is remembered across sessions and also applies within groups.
- **Copy Untracked Files**: Automatically include untracked files when creating a new worktree.
- **Multi-Language Support**: Available in English, Simplified Chinese, Traditional Chinese and Japanese.
- **Customizable Terminal**: Use your preferred terminal (e.g., iTerm on macOS, Git Bash on Windows).

## Getting Started 🚀

1. **Requirements**
   - git version >= 2.40

1. **Install the Extension**:
   - Download from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=jackiotyu.git-worktree-manager) or [Open VSX Registry](https://open-vsx.org/extension/jackiotyu/git-worktree-manager).
   - Or search for "Git Worktree Manager" in VSCode’s Extensions view and install.

1. **Quick Start**:
   - Open VSCode in a Git repository.
   - Press `Ctrl+Shift+R` to launch the worktree manager.
   - Create, switch, or delete worktrees using the intuitive interface.

1. **Example Workflow**:
   - Create a new worktree: Select “Create Worktree” and specify a branch.
   - Switch to it instantly via the Source Control view or command palette.
   - Add it to your VSCode workspace to work on multiple branches side by side.
   - Save it to favorites for quick access in the future.

## Multi-Repository Worktrees

Create `gwm.json` in the main repository root or `.vscode/gwm.json` for project-level configuration. If both exist, `.vscode/gwm.json` takes precedence:

```json
{
  "version": 1,
  "repo": {
    "packages/api": {
      "name": "api",
      "remote": "https://github.com/your-org/api.git"
    }
  }
}
```

Each `repo` key is a safe relative path for a child repository inside the multi-repository worktree. The `name` is shown in the picker. The optional `remote` is used to clone the child source repository when it is missing and to validate its configured remote when present.

The optional `parent` property sets the base repository root used to locate child repository source folders. It accepts an absolute path or a path relative to the directory containing the selected `gwm.json` file. When omitted, the extension uses the main worktree root inferred from Git metadata, or the current worktree in a bare-repository layout. `parent` does not change which Git repository owns the multi-repository worktrees.

To open the manager, open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run **Worktree: Manage Multi-Repository Worktrees**.

## Configuration ⚙️

Customize Git Worktree Manager to fit your workflow:

- **`git-worktree-manager.treeView.toSCM`**  
  Display worktrees in the Source Control view.

- **`git-worktree-manager.treeView.worktreeDescriptionTemplate`**  
  Customize the description next to each worktree in the tree view. Handy for spotting stale worktrees at a glance.  
  Available variables:
  - `$REF_NAME`: The ref name displayed for this worktree: branch or tag name, or abbreviated commit hash for a detached HEAD.
  - `$BASE_NAME`: The folder name of the current worktree.
  - `$BASE_ROOT`: The full path of the parent directory of the main repository root.
  - `$BASE_ROOT_NAME`: The name of that parent directory.
  - `$FULL_PATH`: The full path of the current worktree.
  - `$RELATIVE_PATH`: The path relative to the main repository root; for the main worktree, this is its folder name.
  - `$LAST_COMMIT`: The relative time since the last commit (e.g. "3 weeks ago"); empty if unavailable. Hover a worktree to see the absolute timestamp.  
  **Example:** `"$RELATIVE_PATH · $LAST_COMMIT"`

- **`git-worktree-manager.treeView.worktreeLabelTemplate`**  
  Customize the label (the bold text) of each worktree in the tree view. Leave empty to keep the default label (the branch or tag name).  
  It supports the same variables as `git-worktree-manager.treeView.worktreeDescriptionTemplate`.  
  **Example:** `"$BASE_NAME ⇄ $REF_NAME"` shows the worktree folder name first, then the branch.

- **`git-worktree-manager.treeView.worktreeSortOrder`**

  Sort the Worktree List: `default`, `nameAsc`, `nameDesc`, `createdDesc`, or `createdAsc`. Applies to the sidebar and Source Control view; groups keep their own order.

- **`git-worktree-manager.worktreeCopyPatterns`**  
  Specify files or directories to be copied into a newly created worktree  
  (for example, local config files or environment-specific assets).  
  **Example:** `[".env.local", "config/*.json"]`

- **`git-worktree-manager.nestedRepoScanIgnores`**  
  Glob patterns for directories and files to skip when scanning workspace folders for nested Git repositories. Built-in exclusions for `node_modules` and `.git` metadata always apply.  
  **Example:** `["**/vendor/**", "**/generated/**"]`

- **`git-worktree-manager.worktreeCopyIgnores`**  
  Exclude specific files or paths from being copied when creating a worktree,  
  even if they match `worktreeCopyPatterns`.  
  **Example:** `["node_modules/**", "dist/**"]`

- **`git-worktree-manager.postCreateCmd`**  
  Run a command automatically after a worktree is created  
  (for example, installing dependencies or running setup scripts).  
  **Example:** `"pnpm install"` or `"echo 'Worktree ready'"`

- **`git-worktree-manager.preRemoveCmd`**  
  Run a command automatically before a worktree is removed  
  (for example, tearing down side effects such as a per-worktree database  
  schema or stopping services).  
  Runs inside the worktree directory. If the command fails or is cancelled,  
  the removal is aborted.  
  **Example:** `"pnpm run worktree:teardown-db"`

- **`terminal.external.windowsExec`**  
  Set the external terminal on Windows  
  (e.g. `"C:\\Program Files\\Git\\bin\\bash.exe"` for Git Bash).

- **`terminal.external.osxExec`**  
  Set the external terminal on macOS  
  (e.g. `"iTerm.app"`).

## Contributing 🤝

We love contributions! Here’s how to get involved:
1. Fork the repository.
2. Create a feature branch (`git checkout -b feature/awesome-idea`).
3. Commit your changes (`git commit -m "Add awesome idea"`).
4. Push to the branch (`git push origin feature/awesome-idea`).
5. Open a Pull Request.

Have ideas? Open an issue with the "enhancement" tag or explore [open issues](https://github.com/jackiotyu/git-worktree-manager/issues).

## License 📜

Distributed under the [MIT License](LICENSE). Use, modify, and share freely!
