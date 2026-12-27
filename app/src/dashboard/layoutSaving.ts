// Saving the open layout (autosave, retries, and changes in another browser window), opening another one, and the one way
// to change it: commit(), with undo and redo.
import type { DashboardLayout } from './types';
import { ipcErrorText, isElectron, native } from '../lib/ipc';
import { dismissToast, notify } from '../components/toast';
import { shortcutLabel } from '../lib/platform';
import { errorText, plural } from '../lib/text';
import { writeLS } from '../lib/storage';
import { fitLayout } from './layoutGeometry';
import {
  hasPending,
  LayoutChangedError,
  onOtherWindowSave,
  patchLayoutAutoRecord,
  readBrowserCopy,
  readLayout,
  readLayoutAutoRecord,
  removedInOtherWindow,
  writeBrowserCopy,
  writeLayout,
  writeLayoutAutoRecord,
  writePending,
} from './layoutPersistence';
import { get, type LayoutState, LS_CURRENT, set, UNDO_LIMIT } from './layoutState';

/** The note after widgets were enlarged; `canUndo` adds an Undo button (one Ctrl+Z restores the saved sizes). */
export function noteGrown(grown: number, moved: number, canUndo: boolean) {
  if (grown <= 0) return;
  const what = `${plural(grown, 'card')} ${grown === 1 ? 'was' : 'were'} enlarged to the smallest size that shows ${grown === 1 ? 'its' : 'their'} content`;
  const rest = moved ? `, and ${plural(moved, 'nearby card')} moved to make room.` : '.';
  notify(`${what}${rest}${canUndo ? shortcutLabel(' Undo (Ctrl+Z) restores the saved sizes.') : ''}`, 'info', {
    timeoutMs: 9000,
    action: canUndo ? { label: 'Undo', onClick: () => undo() } : undefined,
  });
}

let saveTimer: number | null = null;
let saveErrorShown = false;
/** The warning that closing Kinetic loses the changes: it stays until a save works. */
let lossWarning: number | null = null;
const AUTOSAVE_MS = 800;
/** After a failed save: the first new try, and the longest wait between tries. */
const RETRY_MS = 5000;
const RETRY_MAX_MS = 60_000;
let retryMs = RETRY_MS;
/** The layout whose file could not be read at the start, until a save has kept that file under another name. */
let unreadName: string | null = null;

export function stopSaveTimer() {
  if (saveTimer != null) clearTimeout(saveTimer);
  saveTimer = null;
}

/** Saves the open layout.  `over`: also over what another browser window wrote under its name. */
export async function saveNow(silent = true, over = false): Promise<boolean> {
  stopSaveTimer();
  const { name, layout } = get();
  try {
    await writeLayout(name, layout, !over);
    if (name === unreadName) unreadName = null;
    // A change made while the write runs keeps the layout dirty (its own timer saves it, and closing flushes it).
    set({ dirty: get().layout !== layout || get().name !== name, saveFailed: false, changedElsewhere: false, lastSavedAt: Date.now() });
    saveErrorShown = false;
    if (lossWarning != null) dismissToast(lossWarning);
    lossWarning = null;
    retryMs = RETRY_MS;
    if (!silent) notify(`Layout "${name}" saved.`, 'ok');
    return true;
  } catch (e) {
    if (e instanceof LayoutChangedError) {
      noteOtherVersion(name, silent);
      return false;
    }
    const current = get().name === name;
    const kept = keepUnsaved(name, current ? get().layout : layout);
    if (current) {
      set({ dirty: true, saveFailed: true, notKept: !kept });
      // A change made meanwhile has its own, sooner timer.
      if (saveTimer == null) scheduleSave(retryMs);
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
    }
    if (!saveErrorShown || !silent) {
      saveErrorShown = true;
      const shown = notify(
        `Could not save the layout${isElectron ? ' to disk' : ''}: ${ipcErrorText(e).replace(/\.$/, '')}. ${kept ? 'Kinetic keeps your changes on this laptop and tries again.' : `Kinetic tries again. Until that works, closing it loses your changes.${name === unreadName ? ' To keep them, save the layout under another name in Settings > Layouts.' : ''}`}`,
        'warn',
        { keep: !kept },
      );
      if (lossWarning != null && lossWarning !== shown) dismissToast(lossWarning);
      lossWarning = kept ? null : shown;
    }
    return false;
  }
}

/** Two browser windows changed the layout: neither replaces the other, and the person chooses. */
function noteOtherVersion(name: string, silent: boolean) {
  const { changedElsewhere } = get();
  set({ dirty: true, saveFailed: true, notKept: true, changedElsewhere: true });
  if (changedElsewhere && silent) return;
  const gone = removedInOtherWindow(name);
  const shown = gone
    ? notify(`Another window renamed or deleted the layout "${name}", so your changes here are not saved. Save them under another name in Settings > Layouts.`, 'warn', {
        title: 'Layout renamed or deleted in another window',
        keep: true,
      })
    : notify(`Another window changed the layout "${name}", so your changes here are not saved. Load the other version, or save yours under another name in Settings > Layouts.`, 'warn', {
        title: 'Layout changed in another window',
        keep: true,
        action: { label: 'Load the other version', onClick: loadOtherVersion },
      });
  if (lossWarning != null && lossWarning !== shown) dismissToast(lossWarning);
  lossWarning = shown;
}

/** Shows the version of the open layout that another browser window saved.  Undo has this window's own one. */
export function loadOtherVersion() {
  const undoStack = [...get().undoStack.slice(-(UNDO_LIMIT - 1)), get().layout];
  const raw = readBrowserCopy(get().name);
  if (!raw?.tabs.length) return;
  const { layout } = fitLayout(raw);
  stopSaveTimer();
  if (lossWarning != null) dismissToast(lossWarning);
  lossWarning = null;
  const active = layout.tabs.some((t) => t.id === get().activeTabId) ? get().activeTabId : layout.tabs[0].id;
  set({ layout, activeTabId: active, selection: [], undoStack, redoStack: [], dirty: false, saveFailed: false, notKept: false, changedElsewhere: false });
}

// A browser window without changes of its own follows the others.  With changes, saveNow finds the other version.
onOtherWindowSave((name) => {
  const s = get();
  if (s.loaded && !s.dirty && name === s.name) loadOtherVersion();
});

/**
 * Keeps a layout that is not on disk in the app's own storage, for the next start or the next time it is opened.  False
 * when it could not (that storage is full, or in a browser, where it is the one that failed).
 */
export function keepUnsaved(name: string, layout: DashboardLayout): boolean {
  writeBrowserCopy(name, layout);
  // The pending copy is later written straight to disk: never over a file that could not be read.
  return isElectron && name !== unreadName && writePending(name, layout);
}

export function scheduleSave(ms = AUTOSAVE_MS) {
  stopSaveTimer();
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    void saveNow(true);
  }, ms);
}

window.addEventListener('beforeunload', (e) => {
  if (get().dirty) {
    const { name, layout } = get();
    if (isElectron) {
      keepUnsaved(name, layout);
      void native.layouts.save(name, layout).catch(() => {});
    } else if (!writeBrowserCopy(name, layout)) {
      // Another window has its own version, or the storage is full: leaving would lose the changes, so the browser asks.
      e.preventDefault();
      e.returnValue = '';
    }
  }
});

/**
 * The layout file exists but could not be read: shows the copy in the app's storage or the default tabs, says so, and
 * saves nothing until the layout changes (the main process then keeps the file under another name first).
 */
export function showWithoutFile(makeDefault: () => DashboardLayout, e: unknown) {
  const { name } = get();
  unreadName = name;
  const copy = readBrowserCopy(name);
  const useCopy = !!copy?.tabs.length;
  const rec = readLayoutAutoRecord(name);
  const layout = useCopy ? fitLayout(copy).layout : makeDefault();
  // The record still describes the file.  Without a signature, no card is added (and saved) by itself for the robot.
  if (rec) writeLayoutAutoRecord(name, rec);
  patchLayoutAutoRecord(name, { sig: null });
  const active = layout.tabs.some((t) => t.id === get().activeTabId) ? get().activeTabId : layout.tabs[0]?.id ?? '';
  set({ layout, loaded: true, activeTabId: active });
  notify(`${errorText(e)} For now, the dashboard shows ${useCopy ? 'an earlier copy of the layout' : 'the default tabs'}.`, 'warn', {
    title: 'Your layout could not be read',
    keep: true,
  });
}

/** Opens the layout `name` (saving the current one first), with a fresh undo history.  `note`: the toast it shows. */
export async function switchLayout(name: string, note = `Loaded layout "${name}".`): Promise<boolean> {
  const from = get().name;
  if (get().dirty && !(await saveNow(true)) && !hasPending(from)) {
    // Its changes have no pending copy (keepUnsaved), so leaving would lose them.
    const why = removedInOtherWindow(from) ? `Another window renamed or deleted "${from}". Press Save this layout as… to keep your changes, then try again.` : '';
    notify(why ? `Layout "${name}" was not opened. ${why}` : `Layout "${name}" was not opened, because the changes to "${from}" could not be saved. ${from === unreadName ? 'Use Settings > Layouts to save them under another name first.' : 'Export the layout in Settings > Layouts, or free some space, then try again.'}`, 'err');
    return false;
  }
  let raw: DashboardLayout | null = null;
  let why = '';
  const unsaved = hasPending(name);
  try {
    raw = await readLayout(name);
  } catch (e) {
    why = ` ${errorText(e)}`;
  }
  if (!raw) {
    notify(`Layout "${name}" could not be read.${why}`, 'err');
    return false;
  }
  const fit = fitLayout(raw);
  const layout = fit.layout;
  writeLS(LS_CURRENT, name);
  set({ name, layout, activeTabId: layout.tabs[0]?.id ?? '', undoStack: fit.grown ? [raw] : [], redoStack: [], selection: [], dirty: fit.grown > 0 || unsaved, saveFailed: false, changedElsewhere: false });
  retryMs = RETRY_MS;
  if (fit.grown || unsaved) scheduleSave();
  else stopSaveTimer();
  notify(note, 'ok');
  noteGrown(fit.grown, fit.moved, true);
  return true;
}

/** Applies a change to the layout: undoable, autosaved. */
export function commit(fn: (l: DashboardLayout) => DashboardLayout, opts: { undo?: boolean } = {}) {
  const prev = get().layout;
  const next = fn(prev);
  // Nothing changed (also when fn rebuilt the arrays with the same tabs): no undo step, no save.
  if (next === prev || (next.version === prev.version && next.tabs.length === prev.tabs.length && next.tabs.every((t, i) => t === prev.tabs[i]))) return;
  const undo = opts.undo !== false;
  set((s) => ({
    layout: next,
    dirty: true,
    undoStack: undo ? [...s.undoStack.slice(-(UNDO_LIMIT - 1)), prev] : s.undoStack,
    redoStack: undo ? [] : s.redoStack,
  }));
  scheduleSave();
}

/**
 * One undo or redo step: the last layout of the `from` stack is shown, and the current layout goes onto the `to`
 * stack.  Returns false when `from` is empty.
 */
function step(from: 'undoStack' | 'redoStack', to: 'undoStack' | 'redoStack'): boolean {
  const { layout } = get();
  const stack = get()[from];
  if (!stack.length) return false;
  const next = stack[stack.length - 1];
  set((s) => {
    const patch: Partial<LayoutState> = {
      layout: next,
      dirty: true,
      activeTabId: next.tabs.some((t) => t.id === s.activeTabId) ? s.activeTabId : next.tabs[0]?.id ?? '',
    };
    patch[from] = s[from].slice(0, -1);
    patch[to] = [...s[to], layout];
    return patch;
  });
  scheduleSave();
  return true;
}

export function undo() {
  if (!step('undoStack', 'redoStack')) notify('Nothing to undo.', 'info', { timeoutMs: 1500 });
}

export function redo() {
  step('redoStack', 'undoStack');
}
