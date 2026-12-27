// Loads the current layout at the start, or makes the default one.
import type { DashboardLayout } from './types';
import { isElectron, native } from '../lib/ipc';
import { writeLS } from '../lib/storage';
import { fitLayout } from './layoutGeometry';
import { DEFAULT_LAYOUT_NAME, OLD_DEFAULT_LAYOUT_NAME } from './layoutRev';
import { hasPending, LayoutReadError, listLayouts, loadLayoutFile, readLayout, writeLayout } from './layoutPersistence';
import { get, LS_CURRENT, set } from './layoutState';
import { keepUnsaved, noteGrown, saveNow, scheduleSave, showWithoutFile } from './layoutSaving';
import { renameLayout } from './namedLayouts';

/** Loads the current layout (or generates the default one).  Called once by the dashboard / App. */
let loadPromise: Promise<void> | null = null;
export function ensureLayoutLoaded(makeDefault: () => DashboardLayout): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    let raw: DashboardLayout | null = null;
    let unsaved = false;
    try {
      if (get().name === OLD_DEFAULT_LAYOUT_NAME) await renameOldDefault();
      if (get().name === DEFAULT_LAYOUT_NAME) await fixDefaultFileCase();
      unsaved = hasPending(get().name);
      raw = await readLayout(get().name);
    } catch (e) {
      showWithoutFile(makeDefault, e);
      return;
    }
    if (!raw || !raw.tabs.length) {
      const layout = makeDefault();
      set({ layout, loaded: true, activeTabId: layout.tabs[0]?.id ?? '' });
      void saveNow(true);
      return;
    }
    const fit = fitLayout(raw);
    const layout = fit.layout;
    const active = layout.tabs.some((t) => t.id === get().activeTabId) ? get().activeTabId : layout.tabs[0]?.id ?? '';
    // Widgets below today's minimum size were enlarged: one Ctrl+Z restores the layout exactly as it was saved.
    set({ layout, loaded: true, activeTabId: active, undoStack: fit.grown ? [raw] : [], redoStack: [] });
    if (fit.grown || unsaved) {
      set({ dirty: true });
      scheduleSave();
    }
    noteGrown(fit.grown, fit.moved, true);
  })();
  return loadPromise;
}

/**
 * Earlier versions named the first-start layout "default".  It becomes DEFAULT_LAYOUT_NAME once, before it loads,
 * unless a separate layout already has that name (then nothing changes).
 */
async function renameOldDefault(): Promise<void> {
  try {
    const names = (await listLayouts()).map((e) => e.name);
    if (names.includes(DEFAULT_LAYOUT_NAME) && names.includes(OLD_DEFAULT_LAYOUT_NAME)) return;
    if (names.includes(OLD_DEFAULT_LAYOUT_NAME) || (await readLayout(OLD_DEFAULT_LAYOUT_NAME))) {
      await renameLayout(OLD_DEFAULT_LAYOUT_NAME, DEFAULT_LAYOUT_NAME);
    } else {
      writeLS(LS_CURRENT, DEFAULT_LAYOUT_NAME);
      set({ name: DEFAULT_LAYOUT_NAME });
    }
  } catch (e) {
    if (e instanceof LayoutReadError) throw e;
    /* keep the old name; the layout still loads */
  }
}

/**
 * The first-start layout's file can still be default.json while the app calls it DEFAULT_LAYOUT_NAME: on Windows and
 * macOS a save keeps an existing file's own case, so Settings > Layouts then listed "default" and marked no layout as the
 * current one.  The file is written again under the right case.  Only when the disk itself answers to the new name
 * with that one file: two separate layouts are never touched.
 */
async function fixDefaultFileCase(): Promise<void> {
  if (!isElectron) return;
  try {
    const names = (await listLayouts()).map((e) => e.name);
    if (names.includes(DEFAULT_LAYOUT_NAME) || !names.includes(OLD_DEFAULT_LAYOUT_NAME)) return;
    if (!(await loadLayoutFile(DEFAULT_LAYOUT_NAME))) return;
    const layout = await readLayout(DEFAULT_LAYOUT_NAME);
    if (!layout) return;
    // What readLayout uses if the app closes between the delete and the write, or the write fails.
    keepUnsaved(DEFAULT_LAYOUT_NAME, layout);
    await native.layouts.remove(OLD_DEFAULT_LAYOUT_NAME);
    await writeLayout(DEFAULT_LAYOUT_NAME, layout);
  } catch (e) {
    if (e instanceof LayoutReadError) throw e;
    /* keep the file as it is; the layout still loads */
  }
}
