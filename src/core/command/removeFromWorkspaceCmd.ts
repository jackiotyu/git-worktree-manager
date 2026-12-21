import { removeFromWorkspace } from '@/core/workspace/workspaceFolders';
import { WorktreeItem } from '@/core/treeView/items';

export const removeFromWorkspaceCmd = async (item: WorktreeItem) => {
    return removeFromWorkspace([item.fsPath]);
};
