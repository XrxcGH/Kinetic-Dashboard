// pageStorage.* channels: the copy of the page's localStorage (electron/lib/pageStorage.ts).
import { app, dialog, ipcMain } from 'electron';
import type { PageStorageChange } from '../../shared/ipc';
import { logLine } from '../lib/pageRecovery';
import { pageStorage } from '../lib/pageStorage';
import { isSmokeRun } from '../smoke';
import { getMainWindow } from '../windowRef';
import { getSettings } from './settings';
import type { Handler } from './util';

let usedBefore = false;
let kept: ReturnType<typeof pageStorage> | null = null;
/** Null in a development build, whose page has another storage in the same data folder, and in the smoke check. */
function copy() {
  if (isSmokeRun() || !app.isPackaged) return null;
  return (kept ??= pageStorage({
    dir: app.getPath('userData'),
    usedBefore,
    log: (line) => logLine(app.getPath('userData'), line),
    ask: () =>
      dialog.showMessageBoxSync({
        type: 'warning',
        buttons: ['Try again', 'Start without it'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: 'Kinetic',
        message: 'Kinetic cannot read its saved data.',
        detail:
          'Another program, such as antivirus or a backup, is using page-storage.json in the Kinetic data folder. Close it, then click Try again.\n\nIf you start without it, Kinetic starts with no layouts, Test Day results, or measured tags. The file is kept under another name.',
      }) === 0,
  }));
}

/** The page asks with sendSync, before it reads its storage. */
export function registerPageStorage(): void {
  usedBefore = typeof getSettings().lastRunVersion === 'string'; // before the updater sets it
  ipcMain.on('pageStorage.load', (e, mark, items) => {
    e.returnValue = e.sender === getMainWindow()?.webContents ? (copy()?.load(mark, items) ?? null) : null;
  });
}

export const flushPageStorage = (): Promise<void> => kept?.flush() ?? Promise.resolve();

export const pageStorageHandlers = {
  'pageStorage.save': (change) => copy()?.save(change as PageStorageChange),
} satisfies Record<string, Handler>;
