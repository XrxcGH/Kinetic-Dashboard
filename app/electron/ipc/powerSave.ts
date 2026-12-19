// powerSaveBlocker.* channels (SOLO-TESTING-SPEC §2.8, Phase B; PS3-AMENDMENT R08): keep the display awake while a
// test run view is open, next to the renderer's navigator.wakeLock.  The bookkeeping and the argument checks are in
// ../lib/powerSave.ts.  Every blocker is released when the app page reloads, its renderer is gone, or the window
// closes, so a page that never called stop cannot keep the laptop awake.
import { powerSaveBlocker } from 'electron';
import { createPowerSaveBlocks, releaseOnPageEnd, type PowerSavePage } from '../lib/powerSave';
import { getMainWindow } from '../windowRef';
import type { Handler } from './util';

const blocks = createPowerSaveBlocks(powerSaveBlocker);
const watched = new WeakSet<object>();

/** Releases every blocker when this page ends (hooked once per webContents). */
function watch(page: PowerSavePage) {
  if (watched.has(page)) return;
  watched.add(page);
  releaseOnPageEnd(page, () => blocks.stopAll());
}

export const powerSaveHandlers = {
  'powerSaveBlocker.start': () => {
    const win = getMainWindow();
    if (!win) throw new Error('No app window is open');
    watch(win.webContents);
    return blocks.start();
  },
  'powerSaveBlocker.stop': (id) => blocks.stop(id),
  'powerSaveBlocker.isStarted': (id) => blocks.isStarted(id),
} satisfies Record<string, Handler>;
