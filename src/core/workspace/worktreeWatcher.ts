import { watch, type FSWatcher } from 'node:fs';
import logger from '@/core/log/logger';

// A registration directory can disappear and be recreated while the window stays open.
export function watchRegistrations(directory: string, refresh: () => void) {
    let watcher: FSWatcher | undefined;
    let retry: NodeJS.Timeout | undefined;
    let delay = 1000;
    let disposed = false;

    function recover(error: unknown) {
        if (disposed || retry) return;
        logger.error(error);
        watcher?.close();
        watcher = undefined;
        retry = setTimeout(() => {
            retry = undefined;
            connect();
            // Reconcile missed changes, including deletion of the last worktree.
            refresh();
        }, delay);
        delay = Math.min(delay * 2, 30000);
    }

    function connect() {
        try {
            const current = watch(directory, () => {
                if (disposed || watcher !== current) return;
                delay = 1000;
                refresh();
            });
            watcher = current;
            current.on('error', (error) => {
                if (watcher === current) recover(error);
            });
        } catch (error) {
            recover(error);
        }
    }

    connect();
    return {
        dispose() {
            disposed = true;
            clearTimeout(retry);
            watcher?.close();
            watcher = undefined;
        },
    };
}
