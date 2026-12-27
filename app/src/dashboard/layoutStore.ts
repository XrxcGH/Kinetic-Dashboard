// Dashboard layout state: tabs of widgets, the layout lock, selection, clipboard, undo, and autosave.
// The geometry (layoutGeometry.ts), the grid and side panel settings (layoutSettings.ts), and reading and writing
// layouts (layoutPersistence.ts) live in their own files; this file re-exports them, so importers use layoutStore.
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { DashboardLayout, DashboardTab, TabMode, WidgetInstance } from './types';
import { ipcErrorText, isElectron, native } from '../lib/ipc';
import { dismissToast, notify } from '../components/toast';
import { shortcutLabel } from '../lib/platform';
import { errorText, plural } from '../lib/text';
import { getAppSetting, peekAppSetting, setAppSetting, useAppSetting } from '../lib/appSettings';
import { readLS, writeLS } from '../lib/storage';
import { findFreeSpot, fitLayout, isFree, minCellsOf, type Box } from './layoutGeometry';
import { ACTIVE_TAB_KEY, LAYOUT_LOCKED_KEY, useShowGridChoice } from './layoutSettings';
import { blankLayout, DEFAULT_LAYOUT_NAME, gridShown, layoutNameProblem, newLayoutRecord, OLD_DEFAULT_LAYOUT_NAME } from './layoutRev';
import { pruneRoles } from './roleBind';
import {
  changedInOtherWindow,
  deleteLayout,
  hasPending,
  LayoutChangedError,
  LayoutReadError,
  listLayouts,
  loadLayoutFile,
  onOtherWindowSave,
  parseLayoutJson,
  patchLayoutAutoRecord,
  readBrowserCopy,
  readLayout,
  readLayoutAutoRecord,
  removedInOtherWindow,
  uid,
  validateLayout,
  writeBrowserCopy,
  writeLayout,
  writeLayoutAutoRecord,
  writePending,
} from './layoutPersistence';

export * from './layoutGeometry';
export * from './layoutSettings';
export * from './layoutPersistence';

/** Default grid pitch in px (cell + gap).  The live value is a setting: see useGridSize(). */
export const CELL = 64;
/** Gap between widgets in px. */
export const GAP = 10;
export const LIST_LAYOUT_TYPE = 'list-layout';

const LS_CURRENT = 'kinetic.layoutName';
const LS_AUTOSWITCH = 'kinetic.autoSwitch';
const UNDO_LIMIT = 60;
/** How long a removed widget fades out before it leaves the layout (matches .wf.removing in dashboard.css). */
const REMOVE_ANIM_MS = 170;

/** Deep copy with fresh ids (paste, duplicate, import). */
export function cloneWidget(w: WidgetInstance): WidgetInstance {
  return {
    ...w,
    id: uid(),
    config: JSON.parse(JSON.stringify(w.config ?? {})),
    children: w.children?.map(cloneWidget),
  };
}

export function cloneTab(t: DashboardTab, name?: string): DashboardTab {
  return { ...t, id: uid('tab'), name: name ?? t.name, widgets: t.widgets.map(cloneWidget) };
}

/** The note after widgets were enlarged; `canUndo` adds an Undo button (one Ctrl+Z restores the saved sizes). */
function noteGrown(grown: number, moved: number, canUndo: boolean) {
  if (grown <= 0) return;
  const what = `${plural(grown, 'card')} ${grown === 1 ? 'was' : 'were'} enlarged to the smallest size that shows ${grown === 1 ? 'its' : 'their'} content`;
  const rest = moved ? `, and ${plural(moved, 'nearby card')} moved to make room.` : '.';
  notify(`${what}${rest}${canUndo ? shortcutLabel(' Undo (Ctrl+Z) restores the saved sizes.') : ''}`, 'info', {
    timeoutMs: 9000,
    action: canUndo ? { label: 'Undo', onClick: () => undo() } : undefined,
  });
}

/** Columns and rows currently visible in the grid (set by the Grid; used to place new widgets). */
let visibleCols = 14;
let visibleRows = 9;
let visibleMeasured = false;
export function getVisibleCols() {
  return visibleCols;
}
/** Called by the Grid whenever its viewport changes. */
export function setVisibleSize(cols: number, rows: number) {
  visibleCols = Math.max(4, cols);
  visibleRows = Math.max(2, rows);
  visibleMeasured = true;
}
/** The grid viewport in cells; `measured` is false until a Grid has been on screen. */
export function getVisibleSize(): { cols: number; rows: number; measured: boolean } {
  return { cols: visibleCols, rows: visibleRows, measured: visibleMeasured };
}

// ------------------------------------------------------------------------------------------------ store

export interface LayoutState {
  layout: DashboardLayout;
  /** Name of the layout file being edited (DEFAULT_LAYOUT_NAME unless the user loaded another one). */
  name: string;
  loaded: boolean;
  activeTabId: string;
  /** true = widgets cannot be moved, resized, selected, or removed with Delete (they stay interactive).  Persisted. */
  locked: boolean;
  /** Selected widget ids (click a title bar; Shift+click adds). */
  selection: string[];
  clipboard: WidgetInstance[] | null;
  undoStack: DashboardLayout[];
  redoStack: DashboardLayout[];
  dirty: boolean;
  /** The last save failed: the layout stays dirty until a later one works. */
  saveFailed: boolean;
  /** With saveFailed: Kinetic could not keep a copy of the changes either, so closing it loses them. */
  notKept: boolean;
  /** With saveFailed, in a browser: another window changed the layout, so saving this one would undo its changes. */
  changedElsewhere: boolean;
  lastSavedAt: number | null;
  autoSwitch: boolean;
  /** Set when the user picks a tab by hand while an OpMode runs: auto-switching waits for the next OpMode change. */
  autoSwitchPausedKey: string | null;
  /** Ids of widgets added in the last second (pop-in animation). */
  fresh: string[];
  /** Ids of widgets that are fading out before removeWidgets() takes them away. */
  removing: string[];
}

// The layout is unlocked unless the user locked it (app setting 'layoutLocked').  The old "edit mode" was never saved
// (it was off after every start), so there is no earlier choice to carry over: everyone starts unlocked.
const initialLocked = peekAppSetting(LAYOUT_LOCKED_KEY) === true;

export const useLayout = create<LayoutState>(() => ({
  layout: { version: 1, tabs: [] },
  name: readLS(LS_CURRENT) || DEFAULT_LAYOUT_NAME,
  loaded: false,
  activeTabId: readLS(ACTIVE_TAB_KEY) || '',
  locked: initialLocked,
  selection: [],
  clipboard: null,
  undoStack: [],
  redoStack: [],
  dirty: false,
  saveFailed: false,
  notKept: false,
  changedElsewhere: false,
  lastSavedAt: null,
  autoSwitch: readLS(LS_AUTOSWITCH) !== '0',
  autoSwitchPausedKey: null,
  fresh: [],
  removing: [],
}));

const get = useLayout.getState;
const set = useLayout.setState;

// ------------------------------------------------------------------------------------------------ persistence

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

function stopSaveTimer() {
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
function keepUnsaved(name: string, layout: DashboardLayout): boolean {
  writeBrowserCopy(name, layout);
  // The pending copy is later written straight to disk: never over a file that could not be read.
  return isElectron && name !== unreadName && writePending(name, layout);
}

function scheduleSave(ms = AUTOSAVE_MS) {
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

// ------------------------------------------------------------------------------------------------ loading and named layouts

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
 * The layout file exists but could not be read: shows the copy in the app's storage or the default tabs, says so, and
 * saves nothing until the layout changes (the main process then keeps the file under another name first).
 */
function showWithoutFile(makeDefault: () => DashboardLayout, e: unknown) {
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
    notify(`Layout "${name}" was not opened, because the changes to "${from}" could not be saved. ${from === unreadName ? 'Use Settings > Layouts to save them under another name first.' : 'Export the layout in Settings > Layouts, or free some space, then try again.'}`, 'err');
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

/**
 * File > New layout…: stores a blank layout named `name` (one empty tab, FIRST_TAB_NAME) and opens it unlocked, set up
 * from blank, so with Show grid on Automatic the faint grid shows until its first lock (layoutRev.newLayoutRecord).
 * Like every layout switch, the current layout is saved first and stays in Settings > Layouts, and the new one starts
 * a fresh undo history.  Its record keeps the robot features the current layout knows, as Clear layout… does, so no
 * "Cards for this robot" note comes for them.  `name` must be free (layoutRev.layoutNameProblem).
 */
export async function newLayout(name: string): Promise<boolean> {
  if (get().dirty) await saveNow(true);
  await writeLayout(name, blankLayout(uid('tab')));
  writeLayoutAutoRecord(name, newLayoutRecord(readLayoutAutoRecord(get().name)?.features));
  if (!(await switchLayout(name, `Started the new layout "${name}".`))) return false;
  setLocked(false);
  return true;
}

/** The names a new or renamed layout cannot have without replacing one; `except`: the layout that is renamed. */
export async function takenLayoutNames(except?: string): Promise<string[]> {
  const names = (await listLayouts()).map((e) => e.name);
  const { name } = get();
  // The open layout may not be stored yet.
  if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
  return names.filter((n) => n !== except);
}

/** Saves the open layout as `name` and goes on with that one.  A layout that has the name is replaced: ask first. */
export async function saveLayoutAs(name: string): Promise<void> {
  const over = name !== get().name;
  writeLS(LS_CURRENT, name);
  set({ name });
  await saveNow(false, over);
}

/** Why a rename failed.  The messages about a file that is in use speak of reading or deleting it, not of a rename. */
export function renameFailedText(name: string, e: unknown): string {
  const why = ipcErrorText(e);
  if (!/another program is using it/.test(why)) return why;
  return `"${name}" keeps its name, because another program is using its file, or access is denied. Close any program that has ${name}.json open, then rename the layout again.`;
}

/** Renames a layout.  Throws, with nothing changed, when another layout has the name (also in other capitals). */
export async function renameLayout(oldName: string, newName: string): Promise<void> {
  const problem = layoutNameProblem(newName, await takenLayoutNames(oldName));
  if (problem) throw new Error(problem);
  // Before the first load the store's layout is still the empty one (renameOldDefault runs then), so it is read.
  const shown = oldName === get().name && get().loaded;
  const layout = shown ? get().layout : await readLayout(oldName);
  if (!layout) throw new Error(`Layout "${oldName}" could not be read.`);
  // A rename deletes the old one, and with it what the other window saved.
  if (shown && changedInOtherWindow(oldName)) throw new Error(`Another window changed the layout "${oldName}". Save yours under another name instead, or reload this page.`);
  // A save that waits would write the old file again.
  if (shown) stopSaveTimer();
  // The generated-layout record follows the layout (deleteLayout removes the old one).
  const auto = readLayoutAutoRecord(oldName);
  try {
    if (oldName.toLowerCase() === newName.toLowerCase()) {
      // A change of case only: on Windows and macOS both names are the same file, so writing first and then deleting
      // the old name would delete the layout.  Delete first; the layout is in memory.
      await deleteLayout(oldName);
      try {
        await writeLayout(newName, layout);
      } catch (e) {
        // The old file is gone.
        const kept = keepUnsaved(oldName, layout);
        if (auto) writeLayoutAutoRecord(oldName, auto);
        if (shown) set({ dirty: true, saveFailed: true, notKept: !kept });
        throw e;
      }
    } else {
      await writeLayout(newName, layout);
      try {
        await deleteLayout(oldName);
      } catch (e) {
        // The old file stays, so the new one goes: never two copies of one layout.
        await deleteLayout(newName).catch(() => {});
        throw e;
      }
    }
  } catch (e) {
    if (shown && get().dirty) scheduleSave();
    throw e;
  }
  if (auto) writeLayoutAutoRecord(newName, auto);
  if (get().name === oldName) {
    writeLS(LS_CURRENT, newName);
    set({ name: newName });
    if (shown && get().dirty) scheduleSave();
  }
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

export async function readNamedLayout(name: string): Promise<DashboardLayout | null> {
  return name === get().name ? get().layout : readLayout(name);
}

// ------------------------------------------------------------------------------------------------ mutations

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

/** Replaces every tab (undoable).  Widgets below today's minimum size are enlarged, with a note. */
export function replaceLayout(layout: DashboardLayout) {
  const fit = fitLayout(validateLayout(layout));
  commit(() => fit.layout);
  const tabs = get().layout.tabs;
  if (!tabs.some((t) => t.id === get().activeTabId)) selectTab(tabs[0]?.id ?? '', false);
  noteGrown(fit.grown, fit.moved, false);
}

/** The tab with this id in the current layout. */
function tabById(id: string): DashboardTab | undefined {
  return get().layout.tabs.find((t) => t.id === id);
}

/** Applies fn to one tab; no undo step when fn returns the tab unchanged. */
function mapTab(tabId: string, fn: (t: DashboardTab) => DashboardTab) {
  commit((l) => {
    let changed = false;
    const tabs = l.tabs.map((t) => {
      if (t.id !== tabId) return t;
      const n = fn(t);
      if (n !== t) changed = true;
      return n;
    });
    return changed ? { ...l, tabs } : l;
  });
}

/** The list layout that holds widget `id`, if it is a list child. */
function parentOf(tab: DashboardTab | undefined, id: string): WidgetInstance | undefined {
  return tab?.widgets.find((w) => w.children?.some((c) => c.id === id));
}

/** Applies fn to the widget with `id` wherever it is (top level or inside a list layout). */
function mapWidgetIn(widgets: WidgetInstance[], id: string, fn: (w: WidgetInstance) => WidgetInstance | null): WidgetInstance[] {
  const out: WidgetInstance[] = [];
  for (const w of widgets) {
    if (w.id === id) {
      const r = fn(w);
      if (r) out.push(r);
    } else if (w.children?.length) {
      out.push({ ...w, children: mapWidgetIn(w.children, id, fn) });
    } else out.push(w);
  }
  return out;
}

export function findWidget(tab: DashboardTab | undefined, id: string): WidgetInstance | undefined {
  if (!tab) return undefined;
  for (const w of tab.widgets) {
    if (w.id === id) return w;
    const c = w.children?.find((x) => x.id === id);
    if (c) return c;
  }
  return undefined;
}

export function activeTab(): DashboardTab | undefined {
  const { layout, activeTabId } = get();
  return layout.tabs.find((t) => t.id === activeTabId) ?? layout.tabs[0];
}

export function selectTab(id: string, manual = true, opModeKey: string | null = null) {
  writeLS(ACTIVE_TAB_KEY, id);
  set((s) => ({
    activeTabId: id,
    selection: [],
    // A manual pick while an OpMode is active pauses auto switching until the OpMode changes.
    autoSwitchPausedKey: manual ? opModeKey : s.autoSwitchPausedKey,
  }));
}

export function setAutoSwitch(on: boolean) {
  writeLS(LS_AUTOSWITCH, on ? '1' : '0');
  set({ autoSwitch: on, autoSwitchPausedKey: null });
}

/** Brings the store in step with the 'layoutLocked' app setting (which the Settings page can also change). */
export function syncLocked(on: boolean) {
  if (get().locked === on) return;
  set({ locked: on, selection: on ? [] : get().selection });
}

/** Locks or unlocks the layout (moving, resizing, selecting).  Saved with the app settings. */
export function setLocked(on: boolean) {
  syncLocked(on);
  void setAppSetting(LAYOUT_LOCKED_KEY, on);
}

export function toggleLocked(): boolean {
  const next = !get().locked;
  setLocked(next);
  return next;
}

/** React hook: true while the layout is locked.  Follows the app setting, so a change on the Settings page applies. */
export function useLayoutLocked(): boolean {
  const [raw] = useAppSetting<boolean>(LAYOUT_LOCKED_KEY, false);
  const locked = raw === true;
  // The store copy serves code outside React (shortcuts, paste).
  useEffect(() => syncLocked(locked), [locked]);
  return locked;
}

// ------------------------------------------------------------------------------------------------ the faint grid

/** The layout on screen is being set up from blank (layoutRev LayoutAutoRecord.settingUp), until it is first locked. */
function markSettingUp() {
  patchLayoutAutoRecord(get().name, { settingUp: true });
}

/**
 * React hook: [shown, setShowGrid] for the faint grid (View > Show grid, Settings > Appearance; user 2026-12-18).
 * The user's own choice always wins and is kept; with none it shows only while the layout on screen is being set up
 * from blank and is unlocked (layoutRev.gridShown).  Locking such a layout ends that for good, wherever it is locked
 * (the menu, L, or Settings), as this hook runs on the Dashboard and in Settings.
 */
export function useShowGrid(): [boolean, (on: boolean) => void] {
  const [choice, setChoice] = useShowGridChoice();
  const [lockedRaw] = useAppSetting<boolean>(LAYOUT_LOCKED_KEY, false);
  const locked = lockedRaw === true;
  const name = useLayout((s) => s.name);
  // Read again on every layout change: clearing the layout or adding its first tab writes the record first.
  const layout = useLayout((s) => s.layout);
  const rec = useMemo(() => readLayoutAutoRecord(name), [name, layout, locked]);
  useEffect(() => {
    if (locked && rec?.settingUp) patchLayoutAutoRecord(name, { settingUp: undefined });
  }, [locked, rec, name]);
  return [gridShown(choice, rec, locked), setChoice];
}

void getAppSetting<boolean>(LAYOUT_LOCKED_KEY).then(
  (v) => syncLocked(v === true),
  () => {},
);

/**
 * Guard for actions that change the arrangement (add, remove, paste, drop).  Returns true when the layout is unlocked;
 * otherwise it shows a toast with an Unlock button and returns false.  `what` completes "Unlock it to ...".
 */
export function ensureUnlocked(what = 'change the layout'): boolean {
  if (!get().locked) return true;
  notify(`The layout is locked. Unlock it to ${what}.`, 'info', {
    timeoutMs: 4500,
    once: true,
    action: { label: 'Unlock layout', onClick: () => setLocked(false) },
  });
  return false;
}

export function addTab(name: string, widgets: WidgetInstance[] = [], mode?: TabMode): string {
  const tab: DashboardTab = { id: uid('tab'), name, widgets };
  if (mode && mode !== 'none') tab.mode = mode;
  // The first tab of a layout with no tabs starts a layout from blank (the faint grid helps until it is locked).
  if (!get().layout.tabs.length) markSettingUp();
  commit((l) => ({ ...l, tabs: [...l.tabs, tab] }));
  selectTab(tab.id, false);
  markFresh(widgets.map((w) => w.id));
  return tab.id;
}

export function renameTab(id: string, name: string) {
  mapTab(id, (t) => ({ ...t, name }));
}

export function setTabMode(id: string, mode: TabMode) {
  commit((l) => {
    const cur = l.tabs.find((t) => t.id === id);
    // Modes are unique per tab, so when this tab already has the mode no other tab needs clearing.
    if (!cur || (cur.mode ?? 'none') === mode) return l;
    return {
      ...l,
      // A mode selects one tab: clear it from any other tab.
      tabs: l.tabs.map((t) => {
        if (t.id === id) return { ...t, mode: mode === 'none' ? undefined : mode };
        if (mode !== 'none' && t.mode === mode) return { ...t, mode: undefined };
        return t;
      }),
    };
  });
}

export function deleteTab(id: string) {
  const tabs = get().layout.tabs;
  const idx = tabs.findIndex((t) => t.id === id);
  commit((l) => ({ ...l, tabs: l.tabs.filter((t) => t.id !== id) }));
  if (get().activeTabId === id) {
    const remaining = get().layout.tabs;
    selectTab(remaining[Math.max(0, idx - 1)]?.id ?? '', false);
  }
}

export function moveTab(id: string, toIndex: number) {
  commit((l) => {
    const from = l.tabs.findIndex((t) => t.id === id);
    const to = Math.max(0, Math.min(l.tabs.length - 1, toIndex));
    if (from < 0 || from === to) return l;
    const tabs = l.tabs.slice();
    const [t] = tabs.splice(from, 1);
    tabs.splice(to, 0, t);
    return { ...l, tabs };
  });
}

export function duplicateTab(id: string) {
  const tab = tabById(id);
  if (!tab) return;
  const copy = cloneTab(tab, `${tab.name} copy`);
  delete copy.mode;
  commit((l) => ({ ...l, tabs: [...l.tabs, copy] }));
  selectTab(copy.id, false);
}

function markFresh(ids: string[]) {
  if (!ids.length) return;
  set((s) => ({ fresh: [...s.fresh, ...ids] }));
  window.setTimeout(() => set((s) => ({ fresh: s.fresh.filter((f) => !ids.includes(f)) })), 900);
}

export function addWidget(tabId: string, w: WidgetInstance) {
  mapTab(tabId, (t) => ({ ...t, widgets: [...t.widgets, w] }));
  markFresh([w.id]);
}

/** Adds a widget at the first free spot of the tab. */
export function addWidgetAuto(tabId: string, w: Omit<WidgetInstance, 'x' | 'y'>): WidgetInstance {
  const tab = tabById(tabId);
  const spot = findFreeSpot(tab?.widgets ?? [], w.w, w.h, getVisibleCols());
  const inst = { ...w, ...spot } as WidgetInstance;
  addWidget(tabId, inst);
  return inst;
}

/** Adds several widgets at free spots in one step (a single Ctrl+Z removes them all). */
export function addWidgetsAuto(tabId: string, ws: Omit<WidgetInstance, 'x' | 'y'>[]): WidgetInstance[] {
  const tab = tabById(tabId);
  if (!tab || !ws.length) return [];
  let widgets = tab.widgets.slice();
  const added: WidgetInstance[] = [];
  for (const w of ws) {
    const inst = { ...w, ...findFreeSpot(widgets, w.w, w.h, getVisibleCols()) } as WidgetInstance;
    widgets = [...widgets, inst];
    added.push(inst);
  }
  mapTab(tabId, (t) => ({ ...t, widgets: [...t.widgets, ...added] }));
  markFresh(added.map((w) => w.id));
  return added;
}

/**
 * A widget after an edit, with the role binds of the config keys the edit changed dropped (pruneRoles: the user took
 * those keys over, DEFAULT-TABS-SPEC §2.3).  Only binds the widget already had can be dropped: a bind the edit adds
 * ("Use automatic" in the settings dialog, which also empties its key) stays.  A type change (Show as) is left alone:
 * its config already went through carryRoles, which moved the binds to the new type's keys.
 */
function withPrunedRoles(prev: WidgetInstance, next: WidgetInstance): WidgetInstance {
  if (next.type !== prev.type || next.config === prev.config || !next.config) return next;
  const nextRoles = next.config.roles;
  if (!Array.isArray(nextRoles)) return next;
  const before = new Set((Array.isArray(prev.config?.roles) ? prev.config.roles : []).map((b) => JSON.stringify(b)));
  const added = nextRoles.filter((b) => !before.has(JSON.stringify(b)));
  if (!added.length) {
    const config = pruneRoles(prev.config ?? {}, next.config);
    return config === next.config ? next : { ...next, config };
  }
  const kept = pruneRoles(prev.config ?? {}, { ...next.config, roles: nextRoles.filter((b) => before.has(JSON.stringify(b))) });
  return { ...next, config: { ...kept, roles: [...(Array.isArray(kept.roles) ? kept.roles : []), ...added] } };
}

export function updateWidget(tabId: string, id: string, patch: Partial<WidgetInstance>, opts: { undo?: boolean } = {}) {
  commit(
    (l) => ({
      ...l,
      tabs: l.tabs.map((t) => (t.id === tabId ? { ...t, widgets: mapWidgetIn(t.widgets, id, (w) => withPrunedRoles(w, { ...w, ...patch })) } : t)),
    }),
    opts,
  );
}

export function setWidgetConfig(tabId: string, id: string, patch: Record<string, unknown>) {
  // Config edits from inside widgets (e.g. pause, series toggles) are frequent: not individually undoable.
  commit(
    (l) => ({
      ...l,
      tabs: l.tabs.map((t) =>
        t.id === tabId ? { ...t, widgets: mapWidgetIn(t.widgets, id, (w) => withPrunedRoles(w, { ...w, config: { ...w.config, ...patch } })) } : t,
      ),
    }),
    { undo: false },
  );
}

export function removeWidgets(tabId: string, ids: string[]) {
  if (!ids.length) return;
  const idSet = new Set(ids);
  mapTab(tabId, (t) => {
    const hit = t.widgets.some((w) => idSet.has(w.id) || w.children?.some((c) => idSet.has(c.id)));
    if (!hit) return t;
    return {
      ...t,
      widgets: t.widgets
        .filter((w) => !idSet.has(w.id))
        .map((w) => (w.children?.some((c) => idSet.has(c.id)) ? { ...w, children: w.children.filter((c) => !idSet.has(c.id)) } : w)),
    };
  });
  set((s) => ({ selection: s.selection.filter((x) => !idSet.has(x)), removing: s.removing.filter((x) => !idSet.has(x)) }));
}

/** Removes every widget of a tab (undoable). */
export function clearTab(tabId: string) {
  mapTab(tabId, (t) => (t.widgets.length ? { ...t, widgets: [] } : t));
  set({ selection: [] });
}

/**
 * Removes every widget of every tab in one undo step (one Ctrl+Z restores them all).  The tabs stay, with their ids,
 * names, and modes.  Nothing happens (no undo step) when the layout is already empty.
 */
export function clearLayout() {
  // A layout made blank is set up again from the start (the faint grid helps until it is locked).
  if (get().layout.tabs.some((t) => t.widgets.length)) markSettingUp();
  commit((l) => ({ ...l, tabs: l.tabs.map((t) => (t.widgets.length ? { ...t, widgets: [] } : t)) }));
  set({ selection: [] });
}

/** Like removeWidgets, after a short fade-out of the cards. */
export function removeWidgetsAnimated(tabId: string, ids: string[]) {
  if (!ids.length) return;
  set((s) => ({ removing: Array.from(new Set([...s.removing, ...ids])), selection: s.selection.filter((x) => !ids.includes(x)) }));
  window.setTimeout(() => removeWidgets(tabId, ids), REMOVE_ANIM_MS);
}

/** Positions from the grid after a drag / resize (only top-level widgets). */
export function applyPositions(tabId: string, items: { i: string; x: number; y: number; w: number; h: number }[]) {
  const tab = tabById(tabId);
  if (!tab) return;
  const byId = new Map(items.map((i) => [i.i, i]));
  let changed = false;
  const widgets = tab.widgets.map((w) => {
    const p = byId.get(w.id);
    if (!p || (p.x === w.x && p.y === w.y && p.w === w.w && p.h === w.h)) return w;
    changed = true;
    return { ...w, x: p.x, y: p.y, w: p.w, h: p.h };
  });
  if (changed) mapTab(tabId, (t) => ({ ...t, widgets }));
}

/** Why a keyboard move or resize did not happen. */
export type NudgeRefusal = 'edge' | 'occupied' | 'min' | 'max';
export type NudgeResult = { ok: true; rect: Box } | { ok: false; reason: NudgeRefusal };

/** What the grid shows, when that is not just the saved layout: keyboard moves then work on the cards as shown. */
export interface NudgeView {
  /** The cards where they are shown. */
  widgets: WidgetInstance[];
  /** The columns of the grid: a card does not go past them. */
  cols: number;
  /** The positions to save for other cards once `rect` is taken (Grid.tsx settleOver). */
  settle(rect: Box): ({ i: string } & Box)[];
}

/**
 * Keyboard move / resize of one top-level widget by whole cells (dx, dy move it; dw, dh grow or shrink it from its
 * right and bottom edges).  Nothing happens when the new rectangle would leave the grid ('edge'), overlap another
 * widget ('occupied'), go below `min` ('min'), or exceed the largest size ('max').
 */
export function nudgeWidget(
  tabId: string,
  id: string,
  delta: { dx?: number; dy?: number; dw?: number; dh?: number },
  min: { w: number; h: number } = { w: 1, h: 1 },
  view?: NudgeView,
): NudgeResult {
  const widgets = view?.widgets ?? tabById(tabId)?.widgets;
  const w = widgets?.find((x) => x.id === id);
  if (!widgets || !w) return { ok: false, reason: 'edge' };
  const next = {
    x: w.x + (delta.dx ?? 0),
    y: w.y + (delta.dy ?? 0),
    w: Math.max(min.w, w.w + (delta.dw ?? 0)),
    h: Math.max(min.h, w.h + (delta.dh ?? 0)),
  };
  if (next.x === w.x && next.y === w.y && next.w === w.w && next.h === w.h) return { ok: false, reason: 'min' };
  if (next.x < 0 || next.y < 0 || (view && next.x + next.w > view.cols)) return { ok: false, reason: 'edge' };
  if (next.w > 60 || next.h > 60) return { ok: false, reason: 'max' };
  if (!isFree(widgets, next, id)) return { ok: false, reason: 'occupied' };
  applyPositions(tabId, [{ i: id, ...next }, ...(view?.settle(next) ?? [])]);
  return { ok: true, rect: next };
}

/**
 * Changes a widget's size (and optionally its type and config) from the settings dialog or "Show as", in one undo
 * step.  The size is raised to the type's minimum.  A top-level widget keeps its place: when the larger rectangle
 * would overlap another widget, nothing changes and a note says so.  Resizing respects the layout lock.  A list child
 * only has a height (it stacks inside its list).  Returns false when nothing was applied.
 */
export function resizeWidget(
  tabId: string,
  id: string,
  w: number,
  h: number,
  opts: { type?: string; config?: Record<string, unknown>; patch?: Partial<WidgetInstance> } = {},
): boolean {
  const tab = tabById(tabId);
  const inst = findWidget(tab, id);
  if (!tab || !inst) return false;
  const type = opts.type ?? inst.type;
  const min = minCellsOf(type);
  const nested = !!parentOf(tab, id);
  const next = nested ? { w: inst.w, h: Math.max(min.h, Math.round(h)) } : { w: Math.min(40, Math.max(min.w, Math.round(w))), h: Math.min(40, Math.max(min.h, Math.round(h))) };
  const sizeChanged = next.w !== inst.w || next.h !== inst.h;
  if (sizeChanged && !ensureUnlocked('resize cards')) return false;
  if (sizeChanged && !nested && !isFree(tab.widgets, { x: inst.x, y: inst.y, ...next }, id)) {
    notify('There is no room to make this card that size here. Make room or move it first.', 'warn', { timeoutMs: 4000 });
    return false;
  }
  const patch: Partial<WidgetInstance> = { ...opts.patch, ...next };
  if (opts.type) patch.type = opts.type;
  if (opts.config) patch.config = opts.config;
  updateWidget(tabId, id, patch);
  return true;
}

export function duplicateWidgets(tabId: string, ids: string[]) {
  const tab = tabById(tabId);
  if (!tab) return;
  let widgets = tab.widgets.slice();
  const added: string[] = [];
  for (const id of ids) {
    const w = tab.widgets.find((x) => x.id === id);
    if (w) {
      const copy = cloneWidget(w);
      const spot = isFree(widgets, { x: w.x + w.w, y: w.y, w: w.w, h: w.h }) ? { x: w.x + w.w, y: w.y } : findFreeSpot(widgets, w.w, w.h, getVisibleCols());
      copy.x = spot.x;
      copy.y = spot.y;
      widgets = [...widgets, copy];
      added.push(copy.id);
      continue;
    }
    // A widget inside a list layout: the copy goes right after it in the same list.
    widgets = widgets.map((p) => {
      const i = p.children?.findIndex((c) => c.id === id) ?? -1;
      if (i < 0) return p;
      const copy = { ...cloneWidget(p.children![i]), x: 0, y: 0 };
      added.push(copy.id);
      const children = p.children!.slice();
      children.splice(i + 1, 0, copy);
      return { ...p, children };
    });
  }
  if (!added.length) return;
  mapTab(tabId, (t) => ({ ...t, widgets }));
  markFresh(added);
  if (!get().locked) set({ selection: added });
}

export function copyWidgets(tabId: string, ids: string[]) {
  const tab = tabById(tabId);
  const ws = ids.map((id) => findWidget(tab, id)).filter((w): w is WidgetInstance => !!w);
  if (!ws.length) return;
  set({ clipboard: JSON.parse(JSON.stringify(ws)) });
  try {
    void navigator.clipboard?.writeText(JSON.stringify({ kind: 'kinetic-widgets', widgets: ws }, null, 2)).catch(() => {});
  } catch {
    /* clipboard permission */
  }
  notify(shortcutLabel(`Copied ${plural(ws.length, 'card')}. Press Ctrl+V on any tab to paste.`), 'info', { timeoutMs: 2500 });
}

export function pasteWidgets(tabId: string) {
  const clip = get().clipboard;
  if (!clip?.length) {
    notify(shortcutLabel('The card clipboard is empty. Select cards and press Ctrl+C first.'), 'info', { timeoutMs: 2500 });
    return;
  }
  const tab = tabById(tabId);
  if (!tab) return;
  let widgets = tab.widgets.slice();
  const added: string[] = [];
  // Keep the copied group's relative arrangement when it fits at the same place; otherwise find free spots.
  const fitsInPlace = clip.every((w) => isFree(widgets, w));
  for (const w of clip) {
    const copy = cloneWidget(w);
    if (!fitsInPlace) {
      const spot = findFreeSpot(widgets, w.w, w.h, getVisibleCols());
      copy.x = spot.x;
      copy.y = spot.y;
    }
    widgets = [...widgets, copy];
    added.push(copy.id);
  }
  mapTab(tabId, (t) => ({ ...t, widgets }));
  markFresh(added);
  if (!get().locked) set({ selection: added });
}

/** List child `id` taken out of its list layout: the widgets without it, and the child (undefined when no list has it). */
function takeChild(widgets: WidgetInstance[], id: string): { widgets: WidgetInstance[]; child: WidgetInstance | undefined } {
  let child: WidgetInstance | undefined;
  const out = widgets.map((w) => {
    if (!w.children) return w;
    const found = w.children.find((c) => c.id === id);
    if (!found) return w;
    child = found;
    return { ...w, children: w.children.filter((c) => c.id !== id) };
  });
  return { widgets: out, child };
}

/** Moves a top-level widget into a list layout (as its last child, or at index). */
export function moveIntoContainer(tabId: string, widgetId: string, containerId: string, index?: number) {
  if (widgetId === containerId) return;
  mapTab(tabId, (t) => {
    let moving: WidgetInstance | undefined;
    // Take it out of wherever it is.
    const rest = t.widgets.filter((w) => {
      if (w.id === widgetId) {
        moving = w;
        return false;
      }
      return true;
    });
    const taken = takeChild(rest, widgetId);
    const widgets = taken.widgets;
    moving = taken.child ?? moving;
    if (!moving || moving.type === LIST_LAYOUT_TYPE) return t;
    const child: WidgetInstance = { ...moving, x: 0, y: 0 };
    return {
      ...t,
      widgets: widgets.map((w) => {
        if (w.id !== containerId) return w;
        const children = (w.children ?? []).slice();
        children.splice(index == null ? children.length : index, 0, child);
        return { ...w, children };
      }),
    };
  });
}

/** Moves a child out of its list layout onto the grid at x, y (at w x h when given, as the drop outline showed). */
export function moveOutOfContainer(tabId: string, widgetId: string, x: number, y: number, w?: number, h?: number) {
  mapTab(tabId, (t) => {
    const { widgets, child: m } = takeChild(t.widgets, widgetId);
    if (!m) return t;
    const min = minCellsOf(m.type);
    return { ...t, widgets: [...widgets, { ...m, x, y, w: w ?? Math.max(2, min.w, m.w), h: h ?? Math.max(min.h, m.h) }] };
  });
}

export function moveWidgetsToTab(fromTabId: string, ids: string[], toTabId: string) {
  const from = tabById(fromTabId);
  const to = tabById(toTabId);
  if (!from || !to || fromTabId === toTabId) return;
  const idSet = new Set(ids);
  // Top-level widgets, plus list children whose list is not moving too (a moving list carries its children).
  const moving: WidgetInstance[] = [];
  for (const w of from.widgets) {
    if (idSet.has(w.id)) moving.push(w);
    else for (const c of w.children ?? []) if (idSet.has(c.id)) moving.push({ ...c, w: Math.max(2, minCellsOf(c.type).w, c.w), h: Math.max(minCellsOf(c.type).h, c.h) });
  }
  if (!moving.length) return;
  const movingIds = new Set(moving.map((w) => w.id));
  let target = to.widgets.slice();
  for (const w of moving) {
    const spot = isFree(target, w) ? { x: w.x, y: w.y } : findFreeSpot(target, w.w, w.h, getVisibleCols());
    target = [...target, { ...w, ...spot }];
  }
  const rest = from.widgets
    .filter((w) => !movingIds.has(w.id))
    .map((w) => (w.children?.some((c) => movingIds.has(c.id)) ? { ...w, children: w.children.filter((c) => !movingIds.has(c.id)) } : w));
  commit((l) => ({
    ...l,
    tabs: l.tabs.map((t) => (t.id === fromTabId ? { ...t, widgets: rest } : t.id === toTabId ? { ...t, widgets: target } : t)),
  }));
  set({ selection: [] });
}

export function setSelection(ids: string[]) {
  set({ selection: ids });
}

export function toggleSelected(id: string) {
  set((s) => ({ selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id] }));
}

// ------------------------------------------------------------------------------------------------ import / export

export function exportLayoutJson(): string {
  return JSON.stringify(get().layout, null, 2);
}

export function exportTabJson(tabId: string): string | null {
  const tab = tabById(tabId);
  if (!tab) return null;
  return JSON.stringify({ kind: 'kinetic-tab', version: 1, tab }, null, 2);
}

/** Imports a tab JSON (or a full layout: every tab is added). Returns the number of tabs added. */
export function importTabsJson(text: string): number {
  const data = parseLayoutJson(text) as { kind?: unknown; tab?: unknown } | null;
  const parsed = data && data.kind === 'kinetic-tab' && data.tab ? validateLayout({ tabs: [data.tab] }) : validateLayout(data);
  const fit = fitLayout(parsed);
  const tabs: DashboardTab[] = fit.layout.tabs;
  noteGrown(fit.grown, fit.moved, false);
  const names = new Set(get().layout.tabs.map((t) => t.name));
  const added = tabs.map((t) => {
    let name = t.name;
    for (let i = 2; names.has(name); i++) name = `${t.name} (${i})`;
    names.add(name);
    const c = cloneTab(t, name);
    // Keep the imported mode only when no tab has it yet.
    if (c.mode && get().layout.tabs.some((x) => x.mode === c.mode)) delete c.mode;
    return c;
  });
  commit((l) => ({ ...l, tabs: [...l.tabs, ...added] }));
  if (added[0]) selectTab(added[0].id, false);
  return added.length;
}

export type MergeMode = 'overwrite' | 'merge' | 'full';

/**
 * Applies a layout from elsewhere (robot, file):
 *   overwrite = tabs with the same name are replaced, others added;  merge = widgets go into free spots of the
 *   same-named tab;  full = the whole layout is replaced.
 */
export function mergeLayout(incoming: DashboardLayout, mode: MergeMode) {
  if (mode === 'full') {
    replaceLayout(incoming);
    return;
  }
  const fit = fitLayout(validateLayout(incoming));
  const inc = fit.layout;
  noteGrown(fit.grown, fit.moved, false);
  commit((l) => {
    const tabs = l.tabs.slice();
    for (const t of inc.tabs) {
      const idx = tabs.findIndex((x) => x.name.toLowerCase() === t.name.toLowerCase());
      if (idx < 0) {
        const c = cloneTab(t);
        if (c.mode && tabs.some((x) => x.mode === c.mode)) delete c.mode;
        tabs.push(c);
      } else if (mode === 'overwrite') {
        // The replaced tab owns its mode (a mode selects one tab), so clear it from the other tabs.
        const m = t.mode ?? tabs[idx].mode;
        tabs[idx] = { ...cloneTab(t), id: tabs[idx].id, mode: m };
        if (m) for (let j = 0; j < tabs.length; j++) if (j !== idx && tabs[j].mode === m) tabs[j] = { ...tabs[j], mode: undefined };
      } else {
        let widgets = tabs[idx].widgets.slice();
        for (const w of t.widgets) {
          const c = cloneWidget(w);
          const spot = isFree(widgets, c) ? { x: c.x, y: c.y } : findFreeSpot(widgets, c.w, c.h, getVisibleCols());
          widgets = [...widgets, { ...c, ...spot }];
        }
        tabs[idx] = { ...tabs[idx], widgets };
      }
    }
    return { ...l, tabs };
  });
}
