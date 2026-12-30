// pageStorage.* channels: the copy of the page's localStorage (electron/lib/pageStorage.ts).
import { app, dialog, ipcMain } from 'electron';
import type { PageStorageChange } from '../../shared/ipc';
import { compareVersions } from '../../shared/semver';
import { logLine } from '../lib/pageRecovery';
import { broadcast } from './events';
import { pageStorage } from '../lib/pageStorage';
import { startGuard } from '../lib/startGuard';
import { isSmokeRun } from '../smoke';
import { getMainWindow } from '../windowRef';
import { getSettings } from './settings';
import type { Handler } from './util';

let usedBefore = false;
let olderRan = false;
const FIRST_WITH_COPY = '1.9.36';
/** Chromium reads more of its files soon after the page did. */
const UP_MS = 3000;
let kept: ReturnType<typeof pageStorage> | null = null;
let failing = false;
/** Not in a development build, whose page has another storage in the same data folder, nor in the smoke check. */
const keepsCopy = () => !isSmokeRun() && app.isPackaged;

let guard: ReturnType<typeof startGuard> | null = null;
/** Before anything opens the user data folder. */
export function beginStart(): void {
  const last = getSettings().lastRunVersion; // before the updater sets it
  usedBefore = typeof last === 'string';
  olderRan = typeof last === 'string' && compareVersions(last, FIRST_WITH_COPY) < 0;
  if (keepsCopy()) guard = startGuard(app.getPath('userData'), { olderRan, log: (line) => logLine(app.getPath('userData'), line) });
}
/** The page is up, or Kinetic closes. */
export const startDone = () => guard?.up();

function copy() {
  if (!keepsCopy()) return null;
  return (kept ??= pageStorage({
    dir: app.getPath('userData'),
    usedBefore,
    olderRan,
    moved: guard?.moved,
    log: (line) => logLine(app.getPath('userData'), line),
    failing: (on) => broadcast('pageStorage.saveProblem', (failing = on)),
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
          'Another program, such as antivirus or a backup, is using page-storage.json in the Kinetic data folder. Close it, then click Try again.\n\nIf you start without it, Kinetic starts with no layouts, Test Day results, or measured tags. It does not write over the file.',
      }) === 0,
  }));
}

/** The page asks with sendSync, before it reads its storage. */
export function registerPageStorage(): void {
  ipcMain.on('pageStorage.load', (e, mark, items) => {
    e.returnValue = e.sender === getMainWindow()?.webContents ? (copy()?.load(mark, items) ?? null) : null;
    setTimeout(startDone, UP_MS).unref();
  });
}

export const flushPageStorage = (): Promise<void> => kept?.flush() ?? Promise.resolve();

export const pageStorageHandlers = {
  'pageStorage.save': (change) => copy()?.save(change as PageStorageChange),
  'pageStorage.saveProblem': () => failing,
} satisfies Record<string, Handler>;
