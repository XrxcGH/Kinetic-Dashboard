// Dashboard layout state: tabs of widgets, the layout lock, selection, clipboard, undo, autosave, named layouts,
// and the grid size (cell pitch) setting.
// Persistence: native.layouts.* in the desktop app, localStorage in a plain browser.
import { useEffect } from 'react';
import { create } from 'zustand';
import type { DashboardLayout, DashboardTab, TabMode, WidgetInstance } from './types';
import { isElectron, native } from '../lib/ipc';
import { notify } from '../components/toast';
import { getAppSetting, setAppSetting, useAppSetting } from '../components/appSettings';

/** Default grid pitch in px (cell + gap).  The live value is a setting: see useGridSize(). */
export const CELL = 64;
/** Gap between widgets in px. */
export const GAP = 10;
export const LIST_LAYOUT_TYPE = 'list-layout';

// ------------------------------------------------------------------------------------------------ app settings
// Keys shared with the Settings page (read and written with useAppSetting / setAppSetting from components/appSettings).

/** number: grid pitch in px, one of GRID_SIZES (default 64). */
export const GRID_SIZE_KEY = 'gridSize';
/** boolean: draw the faint grid on the canvas (default true). */
export const SHOW_GRID_KEY = 'showGrid';
/** boolean: lock the layout, so widgets cannot be moved or resized (default false). */
export const LAYOUT_LOCKED_KEY = 'layoutLocked';

/** The copy of the app settings that appSettings.ts keeps in localStorage (readable before the settings have loaded). */
function readStoredSetting(key: string): unknown {
  try {
    const all = JSON.parse(localStorage.getItem('kinetic.appSettings') || '{}');
    return all && typeof all === 'object' ? (all as Record<string, unknown>)[key] : undefined;
  } catch {
    return undefined;
  }
}

/** Allowed grid pitches in px (app setting 'gridSize'). */
export const GRID_SIZES = [48, 56, 64, 80, 96, 128] as const;
export type GridSize = (typeof GRID_SIZES)[number];
export const DEFAULT_GRID_SIZE: GridSize = 64;
export const GRID_SIZE_LABELS: Record<GridSize, string> = {
  48: 'Compact',
  56: 'Cozy',
  64: 'Standard',
  80: 'Large',
  96: 'Extra large',
  128: 'Giant',
};

export function normalizeGridSize(v: unknown): GridSize {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return (GRID_SIZES as readonly number[]).includes(n as number) ? (n as GridSize) : DEFAULT_GRID_SIZE;
}

/** Last grid size seen (for code outside React, such as the default layout generator). */
let gridSizeCache: GridSize = normalizeGridSize(readStoredSetting(GRID_SIZE_KEY));
export function getGridSize(): GridSize {
  return gridSizeCache;
}

/** Saves the grid size with the app settings (a value outside GRID_SIZES becomes the default). */
export function setGridSize(px: number) {
  gridSizeCache = normalizeGridSize(px);
  void setAppSetting(GRID_SIZE_KEY, gridSizeCache);
}

/** React hook: the grid pitch in px (cell + gap), one of GRID_SIZES. */
export function useGridSize(): GridSize {
  const [raw] = useAppSetting<number>(GRID_SIZE_KEY, DEFAULT_GRID_SIZE);
  const px = normalizeGridSize(raw);
  gridSizeCache = px;
  return px;
}

/** React hook: [gridSize, setGridSize] for a settings control. */
export function useGridSizeSetting(): [GridSize, (px: number) => void] {
  return [useGridSize(), setGridSize];
}

/** React hook: [showGrid, setShowGrid] (the faint grid on the dashboard canvas). */
export function useShowGrid(): [boolean, (on: boolean) => void] {
  const [raw, setRaw] = useAppSetting<boolean>(SHOW_GRID_KEY, true);
  return [raw !== false, setRaw];
}

const LS_PREFIX = 'kinetic.layout.';
const LS_INDEX = 'kinetic.layouts';
const LS_CURRENT = 'kinetic.layoutName';
const LS_ACTIVE_TAB = 'kinetic.activeTab';
const LS_AUTOSWITCH = 'kinetic.autoSwitch';
/** '0' when the side panel (Topics and Widgets) is hidden.  The key predates the Widgets tab, hence its name. */
export const SIDE_PANEL_VISIBLE_KEY = 'kinetic.topicTreeVisible';
/** 'topics' or 'widgets': the tab the side panel shows. */
export const SIDE_PANEL_TAB_KEY = 'kinetic.sidePanelTab';
/** Width of the side panel in px (SIDE_PANEL_MIN to SIDE_PANEL_MAX). */
export const SIDE_PANEL_WIDTH_KEY = 'kinetic.sidePanelWidth';
export const SIDE_PANEL_MIN = 260;
export const SIDE_PANEL_MAX = 480;
export const SIDE_PANEL_DEFAULT = 304;
const UNDO_LIMIT = 60;
/** How long a removed widget fades out before it leaves the layout (matches .wf.removing in dashboard.css). */
const REMOVE_ANIM_MS = 170;

/**
 * Robot states a tab can follow.  The ids are saved in layouts ('disabled' = no OpMode running); never rename them.
 * The user-facing name of 'disabled' is "Setup" everywhere (the tab tag, this menu, Settings, and the guide).
 */
export const TAB_MODES: { mode: TabMode; label: string; hint: string }[] = [
  { mode: 'none', label: 'Never', hint: 'This tab is only opened by hand' },
  { mode: 'auto', label: 'Autonomous', hint: 'Opens when an Autonomous OpMode is in INIT or running' },
  { mode: 'teleop', label: 'TeleOp', hint: 'Opens when a TeleOp OpMode is in INIT or running' },
  { mode: 'testing', label: 'Testing', hint: 'Opens when a test, tuner, or diagnostic OpMode is in INIT or running' },
  { mode: 'disabled', label: 'Setup (no OpMode)', hint: 'Opens when no OpMode is running (before a match, between runs)' },
];

export function tabModeLabel(m: TabMode | undefined): string {
  return TAB_MODES.find((t) => t.mode === (m ?? 'none'))?.label ?? 'Never';
}

export function uid(prefix = 'w'): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}${(Date.now() % 1e6).toString(36)}`;
}

// ------------------------------------------------------------------------------------------------ validation

function num(v: unknown, d: number, min = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.round(v)) : d;
}

function cleanWidget(w: unknown): WidgetInstance | null {
  if (!w || typeof w !== 'object') return null;
  const o = w as Record<string, unknown>;
  if (typeof o.type !== 'string') return null;
  const out: WidgetInstance = {
    id: typeof o.id === 'string' && o.id ? o.id : uid(),
    type: o.type,
    title: typeof o.title === 'string' ? o.title : '',
    x: num(o.x, 0),
    y: num(o.y, 0),
    w: num(o.w, 3, 1),
    h: num(o.h, 2, 1),
    config: o.config && typeof o.config === 'object' ? (o.config as Record<string, unknown>) : {},
  };
  if (typeof o.updatePeriodMs === 'number') out.updatePeriodMs = o.updatePeriodMs;
  if (Array.isArray(o.children)) out.children = o.children.map(cleanWidget).filter((c): c is WidgetInstance => !!c);
  return out;
}

/**
 * JSON.parse for a layout or tab file, with a message a student can act on instead of the parser's own text
 * ("Unexpected token < in JSON at position 0").
 */
export function parseLayoutJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(
      'This file is not a Kinetic tab or layout file (it is not valid JSON). Choose a .json file saved from Kinetic with Layout > Save a copy as a file (Ctrl+Shift+S).',
    );
  }
}

/**
 * Parses and sanitizes a layout object; throws with a readable message when it is not a dashboard layout.
 * It keeps every widget's saved position and size: fitLayout() applies today's minimum sizes separately, so the
 * callers that load or apply a layout can offer to undo that step.
 */
export function validateLayout(data: unknown): DashboardLayout {
  if (!data || typeof data !== 'object') throw new Error('This file is not a Kinetic layout (it is not a JSON object).');
  const o = data as Record<string, unknown>;
  if (!Array.isArray(o.tabs)) throw new Error('This file is not a Kinetic layout (it has no tabs list).');
  const tabs: DashboardTab[] = o.tabs.map((t, i) => {
    const to = (t ?? {}) as Record<string, unknown>;
    const tab: DashboardTab = {
      id: typeof to.id === 'string' && to.id ? to.id : uid('tab'),
      name: typeof to.name === 'string' && to.name.trim() ? to.name : `Tab ${i + 1}`,
      widgets: Array.isArray(to.widgets) ? to.widgets.map(cleanWidget).filter((w): w is WidgetInstance => !!w) : [],
    };
    if (typeof to.mode === 'string' && TAB_MODES.some((m) => m.mode === to.mode)) tab.mode = to.mode as TabMode;
    return tab;
  });
  // Ids must be unique (imported tabs may collide).
  const seen = new Set<string>();
  for (const tab of tabs) {
    if (seen.has(tab.id)) tab.id = uid('tab');
    seen.add(tab.id);
  }
  return { version: 1, tabs };
}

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

// ------------------------------------------------------------------------------------------------ geometry

function overlaps(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function isFree(widgets: WidgetInstance[], r: { x: number; y: number; w: number; h: number }, ignoreId?: string) {
  if (r.x < 0 || r.y < 0) return false;
  return !widgets.some((w) => w.id !== ignoreId && overlaps(w, r));
}

/** First free spot (row by row) for a w x h widget within `cols` columns. */
export function findFreeSpot(widgets: WidgetInstance[], w: number, h: number, cols: number): { x: number; y: number } {
  const width = Math.max(cols, w);
  for (let y = 0; y < 500; y++) {
    for (let x = 0; x + w <= width; x++) {
      if (isFree(widgets, { x, y, w, h })) return { x, y };
    }
  }
  return { x: 0, y: widgets.reduce((m, o) => Math.max(m, o.y + o.h), 0) };
}

// ------------------------------------------------------------------------------------------------ minimum sizes

type MinSizeOf = (type: string) => { w: number; h: number } | undefined;
let minSizeOf: MinSizeOf = () => undefined;

/**
 * Registered by widgetFactory, which knows the widget definitions (this file does not import them).  The resolver
 * answers in cells of the current grid size, also for the list layout type.
 */
export function setMinSizeResolver(fn: MinSizeOf) {
  minSizeOf = fn;
}

/** The smallest size (cells of the current grid) a widget of this type should have; 1 x 1 when it has none. */
export function minCellsOf(type: string): { w: number; h: number } {
  return minSizeOf(type) ?? { w: 1, h: 1 };
}

type Box = { x: number; y: number; w: number; h: number };

/**
 * After `mover` took new cells, pushes every widget it now overlaps out of the way (down, or right when `axis` is
 * 'x'), and so on for anything those widgets then overlap.  Only widgets that are actually in the way move, so the
 * rest of the arrangement stays as it was.  `moved` collects the ids of the widgets that moved.
 */
function pushAway(all: WidgetInstance[], mover: WidgetInstance, axis: 'x' | 'y', moved: Set<string>) {
  const queue: WidgetInstance[] = [mover];
  let guard = 0;
  while (queue.length && guard++ < 5000) {
    const a = queue.shift()!;
    for (const o of all) {
      if (o === a || !overlaps(a, o)) continue;
      if (axis === 'y') o.y = a.y + a.h;
      else o.x = a.x + a.w;
      moved.add(o.id);
      queue.push(o);
    }
  }
}

/**
 * Makes every widget at least as large as its definition's minimum size, without overlaps.  Layouts saved before
 * cards had a title bar and padding contain 1-row widgets that would have no usable body now.  A widget grows into
 * free cells below (or above) it, and right (or left) of it, when it can; otherwise it grows in place and only the
 * widgets in the way move down (or right), which keeps the rest of the arrangement.  A list layout whose children
 * grew gets taller by the same amount, so it does not start to scroll.  The input is not changed.
 */
export function fitToMinSizes(widgets: WidgetInstance[]): { widgets: WidgetInstance[]; grown: number; moved: number } {
  let grown = 0;
  const extraH = new Map<string, number>();
  const out = widgets.map((w) => {
    if (!w.children?.length) return { ...w };
    // Inside a list layout only the height of a child counts.
    let extra = 0;
    const children = w.children.map((c) => {
      const min = minSizeOf(c.type);
      if (!min || c.h >= min.h) return c;
      grown++;
      extra += min.h - c.h;
      return { ...c, h: min.h };
    });
    if (extra) extraH.set(w.id, extra);
    return { ...w, children };
  });
  const moved = new Set<string>();
  const order = out.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  for (const w of order) {
    const min = minSizeOf(w.type) ?? { w: 1, h: 1 };
    const wantH = Math.max(min.h, w.h + (extraH.get(w.id) ?? 0));
    const dw = min.w - w.w;
    const dh = wantH - w.h;
    if (dw <= 0 && dh <= 0) continue;
    if (!extraH.has(w.id)) grown++;
    if (dh > 0) {
      const below: Box = { x: w.x, y: w.y + w.h, w: w.w, h: dh };
      const above: Box = { x: w.x, y: w.y - dh, w: w.w, h: dh };
      if (!isFree(out, below, w.id) && isFree(out, above, w.id)) w.y -= dh;
      w.h += dh;
      pushAway(out, w, 'y', moved);
    }
    if (dw > 0) {
      const right: Box = { x: w.x + w.w, y: w.y, w: dw, h: w.h };
      const left: Box = { x: w.x - dw, y: w.y, w: dw, h: w.h };
      if (!isFree(out, right, w.id) && isFree(out, left, w.id)) w.x -= dw;
      w.w += dw;
      pushAway(out, w, 'x', moved);
    }
  }
  return { widgets: grown ? out : widgets, grown, moved: moved.size };
}

/** fitToMinSizes() for every tab of a layout.  Returns the same layout object when nothing had to grow. */
export function fitLayout(layout: DashboardLayout): { layout: DashboardLayout; grown: number; moved: number } {
  let grown = 0;
  let moved = 0;
  const tabs = layout.tabs.map((t) => {
    const r = fitToMinSizes(t.widgets);
    if (!r.grown) return t;
    grown += r.grown;
    moved += r.moved;
    return { ...t, widgets: r.widgets };
  });
  return { layout: grown ? { ...layout, tabs } : layout, grown, moved };
}

/** The note after widgets were enlarged; `canUndo` adds an Undo button (one Ctrl+Z restores the saved sizes). */
function noteGrown(grown: number, moved: number, canUndo: boolean) {
  if (grown <= 0) return;
  const what = `${grown} widget${grown === 1 ? ' was' : 's were'} enlarged to the smallest size that shows ${grown === 1 ? 'its' : 'their'} content`;
  const rest = moved ? `, and ${moved} nearby widget${moved === 1 ? '' : 's'} moved to make room.` : '.';
  notify(`${what}${rest}${canUndo ? ' Undo (Ctrl+Z) restores the saved sizes.' : ''}`, 'info', {
    timeoutMs: 9000,
    action: canUndo ? { label: 'Undo', onClick: () => undo() } : undefined,
  });
}

/** Columns and rows currently visible in the grid (set by the Grid; used to place new widgets). */
let visibleCols = 14;
let visibleRows = 9;
let visibleMeasured = false;
export function setVisibleCols(n: number) {
  visibleCols = Math.max(4, n);
}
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

/** On the first start the side panel opens only in a window at least this wide (CSS px), so the grid has room. */
const PANEL_FIRST_RUN_MIN_WIDTH = 1600;

/**
 * Whether the side panel is open when the Dashboard opens.  The user's own choice is kept.  On the very first start
 * the panel opens only in a wide window, so the default layout (which is drawn for the grid beside the panel) fits
 * without sideways scrolling; the answer is saved, so the page and the default layout generator agree.  Someone who
 * used an earlier version (who never toggled the panel) keeps the old default: open.
 */
export function sidePanelStartsOpen(): boolean {
  const stored = readLS(SIDE_PANEL_VISIBLE_KEY);
  if (stored === '0') return false;
  if (stored != null) return true;
  if (readLS(LS_ACTIVE_TAB) != null || readLS('kinetic.topicTreeOpen') != null) return true;
  let open = true;
  try {
    const zoom = parseFloat(localStorage.getItem('kinetic.uiScale') ?? '') || 1;
    open = window.innerWidth / zoom >= PANEL_FIRST_RUN_MIN_WIDTH;
  } catch {
    /* keep it open */
  }
  writeLS(SIDE_PANEL_VISIBLE_KEY, open ? '1' : '0');
  return open;
}

// ------------------------------------------------------------------------------------------------ store

export interface LayoutState {
  layout: DashboardLayout;
  /** Name of the layout file being edited ('default' unless the user loaded another one). */
  name: string;
  loaded: boolean;
  activeTabId: string;
  /** true = widgets cannot be moved, resized, selected, or removed with Delete (they stay interactive).  Persisted. */
  locked: boolean;
  /** Mirror of !locked, kept for code written for the old "edit mode". */
  editing: boolean;
  /** Selected widget ids (click a title bar; Shift+click adds). */
  selection: string[];
  clipboard: WidgetInstance[] | null;
  undoStack: DashboardLayout[];
  redoStack: DashboardLayout[];
  dirty: boolean;
  lastSavedAt: number | null;
  autoSwitch: boolean;
  /** Set when the user picks a tab by hand while an OpMode runs: auto-switching waits for the next OpMode change. */
  autoSwitchPausedKey: string | null;
  /** Ids of widgets added in the last second (pop-in animation). */
  fresh: string[];
  /** Ids of widgets that are fading out before removeWidgets() takes them away. */
  removing: string[];
}

function readLS(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeLS(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* quota or private mode */
  }
}

// The layout is unlocked unless the user locked it (app setting 'layoutLocked').  The old "edit mode" was never saved
// (it was off after every start), so there is no earlier choice to carry over: everyone starts unlocked.
const initialLocked = readStoredSetting(LAYOUT_LOCKED_KEY) === true;

export const useLayout = create<LayoutState>(() => ({
  layout: { version: 1, tabs: [] },
  name: readLS(LS_CURRENT) || 'default',
  loaded: false,
  activeTabId: readLS(LS_ACTIVE_TAB) || '',
  locked: initialLocked,
  editing: !initialLocked,
  selection: [],
  clipboard: null,
  undoStack: [],
  redoStack: [],
  dirty: false,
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

async function writeLayout(name: string, layout: DashboardLayout): Promise<void> {
  if (isElectron) {
    await native.layouts.save(name, layout);
    return;
  }
  writeLS(LS_PREFIX + name, JSON.stringify(layout));
  const index = readIndex().filter((e) => e.name !== name);
  index.push({ name, modified: Date.now() });
  writeLS(LS_INDEX, JSON.stringify(index));
}

function readIndex(): { name: string; modified: number }[] {
  try {
    const v = JSON.parse(readLS(LS_INDEX) || '[]');
    return Array.isArray(v) ? v.filter((e) => e && typeof e.name === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The copy written while the window closes (key per layout name).  The native save started at that moment may not
 * finish before the app quits, so the next start prefers this copy and writes it to disk properly.
 */
const LS_PENDING = 'kinetic.layoutPending.';

function clearPending(name: string) {
  try {
    localStorage.removeItem(LS_PENDING + name);
  } catch {
    /* ignore */
  }
}

function readPending(name: string): DashboardLayout | null {
  const raw = readLS(LS_PENDING + name);
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { layout?: unknown };
    return validateLayout(o.layout);
  } catch {
    clearPending(name);
    return null;
  }
}

/** Reads a stored layout as it was saved (sanitized, not yet fitted to today's minimum sizes). */
async function readLayout(name: string): Promise<DashboardLayout | null> {
  if (isElectron) {
    const pending = readPending(name);
    if (pending) {
      // The last change before the window closed: put it on disk now.
      void native.layouts.save(name, pending).then(
        () => clearPending(name),
        () => {},
      );
      return pending;
    }
    try {
      const data = await native.layouts.load(name);
      if (data) return validateLayout(data);
    } catch {
      /* fall back to localStorage */
    }
  }
  const raw = readLS(LS_PREFIX + name);
  if (!raw) return null;
  try {
    return validateLayout(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function saveNow(silent = true): Promise<boolean> {
  if (saveTimer != null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const { name, layout } = get();
  // A change made while the write runs keeps the layout dirty (its own timer saves it, and closing flushes it).
  const settle = () => set({ dirty: get().layout !== layout || get().name !== name, lastSavedAt: Date.now() });
  try {
    await writeLayout(name, layout);
    if (isElectron) clearPending(name);
    settle();
    saveErrorShown = false;
    if (!silent) notify(`Layout "${name}" saved.`, 'ok');
    return true;
  } catch (e) {
    // The main process may not implement layouts yet: keep a browser copy so nothing is lost.
    writeLS(LS_PREFIX + name, JSON.stringify(layout));
    if (!saveErrorShown || !silent) {
      saveErrorShown = true;
      notify(`Could not save the layout to disk (${e instanceof Error ? e.message : String(e)}). A copy was kept in the app's local storage.`, 'warn');
    }
    settle();
    return false;
  }
}

function scheduleSave() {
  if (saveTimer != null) clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    void saveNow(true);
  }, 800);
}

window.addEventListener('beforeunload', () => {
  if (get().dirty) {
    const { name, layout } = get();
    writeLS(LS_PREFIX + name, JSON.stringify(layout));
    if (isElectron) {
      writeLS(LS_PENDING + name, JSON.stringify({ savedAt: Date.now(), layout }));
      void native.layouts.save(name, layout).catch(() => {});
    }
  }
});

// ------------------------------------------------------------------------------------------------ generated default

/** Per layout name: what the default layout generator made (see widgetFactory.adaptLayoutToRobot). */
const LS_AUTO = 'kinetic.layoutAuto.';

export interface LayoutAutoRecord {
  /**
   * Signature of the layout as the generator made it (widgetFactory.layoutSignature), or null when the layout was not
   * generated.  The layout counts as untouched while its signature still matches.
   */
  sig: string | null;
  /** Robot features the layout already has cards for, or that the user was already offered (never offered twice). */
  features: string[];
}

export function readLayoutAutoRecord(name: string): LayoutAutoRecord | null {
  const raw = readLS(LS_AUTO + name);
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Partial<LayoutAutoRecord> | null;
    if (!o || typeof o !== 'object') return null;
    return {
      sig: typeof o.sig === 'string' ? o.sig : null,
      features: Array.isArray(o.features) ? o.features.filter((f): f is string => typeof f === 'string') : [],
    };
  } catch {
    return null;
  }
}

export function writeLayoutAutoRecord(name: string, rec: LayoutAutoRecord) {
  writeLS(LS_AUTO + name, JSON.stringify(rec));
}

/** Loads the current layout (or generates the default one).  Called once by the dashboard / App. */
let loadPromise: Promise<void> | null = null;
export function ensureLayoutLoaded(makeDefault: () => DashboardLayout): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const name = get().name;
    const raw = await readLayout(name);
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
    if (fit.grown) {
      set({ dirty: true });
      scheduleSave();
      noteGrown(fit.grown, fit.moved, true);
    }
  })();
  return loadPromise;
}

export async function listLayouts(): Promise<{ name: string; modified: number }[]> {
  if (isElectron) {
    try {
      const list = await native.layouts.list();
      return list.map((l) => ({ name: l.name, modified: l.modified }));
    } catch {
      /* fall back */
    }
  }
  return readIndex().sort((a, b) => a.name.localeCompare(b.name));
}

export async function switchLayout(name: string): Promise<boolean> {
  if (get().dirty) await saveNow(true);
  const raw = await readLayout(name);
  if (!raw) {
    notify(`Layout "${name}" could not be read.`, 'err');
    return false;
  }
  const fit = fitLayout(raw);
  const layout = fit.layout;
  writeLS(LS_CURRENT, name);
  set({ name, layout, activeTabId: layout.tabs[0]?.id ?? '', undoStack: fit.grown ? [raw] : [], redoStack: [], selection: [], dirty: fit.grown > 0 });
  if (fit.grown) scheduleSave();
  notify(`Loaded layout "${name}".`, 'ok');
  noteGrown(fit.grown, fit.moved, true);
  return true;
}

export async function saveLayoutAs(name: string): Promise<void> {
  writeLS(LS_CURRENT, name);
  set({ name });
  await saveNow(false);
}

export async function deleteLayout(name: string): Promise<void> {
  if (isElectron) {
    try {
      await native.layouts.remove(name);
    } catch {
      /* fall through to localStorage cleanup */
    }
  }
  try {
    localStorage.removeItem(LS_PREFIX + name);
  } catch {
    /* ignore */
  }
  clearPending(name);
  try {
    localStorage.removeItem(LS_AUTO + name);
  } catch {
    /* ignore */
  }
  writeLS(LS_INDEX, JSON.stringify(readIndex().filter((e) => e.name !== name)));
}

export async function renameLayout(oldName: string, newName: string): Promise<void> {
  const layout = oldName === get().name ? get().layout : await readLayout(oldName);
  if (!layout) throw new Error(`Layout "${oldName}" could not be read.`);
  await writeLayout(newName, layout);
  // The generated-layout record follows the layout (deleteLayout removes the old one).
  const auto = readLayoutAutoRecord(oldName);
  if (auto) writeLayoutAutoRecord(newName, auto);
  await deleteLayout(oldName);
  if (get().name === oldName) {
    writeLS(LS_CURRENT, newName);
    set({ name: newName });
  }
}

/** Writes a layout under a name without switching to it (import into the library). */
export async function storeLayout(name: string, layout: DashboardLayout): Promise<void> {
  await writeLayout(name, validateLayout(layout));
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

export function undo() {
  const { undoStack, layout } = get();
  if (!undoStack.length) {
    notify('Nothing to undo.', 'info', { timeoutMs: 1500 });
    return;
  }
  const prev = undoStack[undoStack.length - 1];
  set((s) => ({
    layout: prev,
    undoStack: s.undoStack.slice(0, -1),
    redoStack: [...s.redoStack, layout],
    dirty: true,
    activeTabId: prev.tabs.some((t) => t.id === s.activeTabId) ? s.activeTabId : prev.tabs[0]?.id ?? '',
  }));
  scheduleSave();
}

export function redo() {
  const { redoStack, layout } = get();
  if (!redoStack.length) return;
  const next = redoStack[redoStack.length - 1];
  set((s) => ({
    layout: next,
    redoStack: s.redoStack.slice(0, -1),
    undoStack: [...s.undoStack, layout],
    dirty: true,
    activeTabId: next.tabs.some((t) => t.id === s.activeTabId) ? s.activeTabId : next.tabs[0]?.id ?? '',
  }));
  scheduleSave();
}

/** Replaces every tab (undoable).  Widgets below today's minimum size are enlarged, with a note. */
export function replaceLayout(layout: DashboardLayout) {
  const fit = fitLayout(validateLayout(layout));
  commit(() => fit.layout);
  const tabs = get().layout.tabs;
  if (!tabs.some((t) => t.id === get().activeTabId)) selectTab(tabs[0]?.id ?? '', false);
  noteGrown(fit.grown, fit.moved, false);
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
  writeLS(LS_ACTIVE_TAB, id);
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
  set({ locked: on, editing: !on, selection: on ? [] : get().selection });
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

void getAppSetting<boolean>(LAYOUT_LOCKED_KEY).then(
  (v) => syncLocked(v === true),
  () => {},
);

/** Old name: "editing" is the unlocked state. */
export function setEditing(on: boolean) {
  setLocked(!on);
}

/**
 * Guard for actions that change the arrangement (add, remove, paste, drop).  Returns true when the layout is unlocked;
 * otherwise it shows a toast with an Unlock button and returns false.  `what` completes "Unlock it to ...".
 */
export function ensureUnlocked(what = 'change the layout'): boolean {
  if (!get().locked) return true;
  notify(`The layout is locked. Unlock it to ${what}.`, 'warn', {
    timeoutMs: 4500,
    action: { label: 'Unlock layout', onClick: () => setLocked(false) },
  });
  return false;
}

export function addTab(name: string, widgets: WidgetInstance[] = [], mode?: TabMode): string {
  const tab: DashboardTab = { id: uid('tab'), name, widgets };
  if (mode && mode !== 'none') tab.mode = mode;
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
  const tab = get().layout.tabs.find((t) => t.id === id);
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
  const tab = get().layout.tabs.find((t) => t.id === tabId);
  const spot = findFreeSpot(tab?.widgets ?? [], w.w, w.h, getVisibleCols());
  const inst = { ...w, ...spot } as WidgetInstance;
  addWidget(tabId, inst);
  return inst;
}

/** Adds several widgets at free spots in one step (a single Ctrl+Z removes them all). */
export function addWidgetsAuto(tabId: string, ws: Omit<WidgetInstance, 'x' | 'y'>[]): WidgetInstance[] {
  const tab = get().layout.tabs.find((t) => t.id === tabId);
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

export function updateWidget(tabId: string, id: string, patch: Partial<WidgetInstance>, opts: { undo?: boolean } = {}) {
  commit(
    (l) => ({
      ...l,
      tabs: l.tabs.map((t) => (t.id === tabId ? { ...t, widgets: mapWidgetIn(t.widgets, id, (w) => ({ ...w, ...patch })) } : t)),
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
        t.id === tabId ? { ...t, widgets: mapWidgetIn(t.widgets, id, (w) => ({ ...w, config: { ...w.config, ...patch } })) } : t,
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

/** Like removeWidgets, after a short fade-out of the cards. */
export function removeWidgetsAnimated(tabId: string, ids: string[]) {
  if (!ids.length) return;
  set((s) => ({ removing: Array.from(new Set([...s.removing, ...ids])), selection: s.selection.filter((x) => !ids.includes(x)) }));
  window.setTimeout(() => removeWidgets(tabId, ids), REMOVE_ANIM_MS);
}

/** Positions from the grid after a drag / resize (only top-level widgets). */
export function applyPositions(tabId: string, items: { i: string; x: number; y: number; w: number; h: number }[]) {
  const tab = get().layout.tabs.find((t) => t.id === tabId);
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
): NudgeResult {
  const tab = get().layout.tabs.find((t) => t.id === tabId);
  const w = tab?.widgets.find((x) => x.id === id);
  if (!tab || !w) return { ok: false, reason: 'edge' };
  const next = {
    x: w.x + (delta.dx ?? 0),
    y: w.y + (delta.dy ?? 0),
    w: Math.max(min.w, w.w + (delta.dw ?? 0)),
    h: Math.max(min.h, w.h + (delta.dh ?? 0)),
  };
  if (next.x === w.x && next.y === w.y && next.w === w.w && next.h === w.h) return { ok: false, reason: 'min' };
  if (next.x < 0 || next.y < 0) return { ok: false, reason: 'edge' };
  if (next.w > 60 || next.h > 60) return { ok: false, reason: 'max' };
  if (!isFree(tab.widgets, next, id)) return { ok: false, reason: 'occupied' };
  mapTab(tabId, (t) => ({ ...t, widgets: t.widgets.map((x) => (x.id === id ? { ...x, ...next } : x)) }));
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
  const tab = get().layout.tabs.find((t) => t.id === tabId);
  const inst = findWidget(tab, id);
  if (!tab || !inst) return false;
  const type = opts.type ?? inst.type;
  const min = minCellsOf(type);
  const nested = !!parentOf(tab, id);
  const next = nested ? { w: inst.w, h: Math.max(min.h, Math.round(h)) } : { w: Math.min(40, Math.max(min.w, Math.round(w))), h: Math.min(40, Math.max(min.h, Math.round(h))) };
  const sizeChanged = next.w !== inst.w || next.h !== inst.h;
  if (sizeChanged && !ensureUnlocked('resize widgets')) return false;
  if (sizeChanged && !nested && !isFree(tab.widgets, { x: inst.x, y: inst.y, ...next }, id)) {
    notify('There is no room to make this widget that size here. Make room or move it first.', 'warn', { timeoutMs: 4000 });
    return false;
  }
  const patch: Partial<WidgetInstance> = { ...opts.patch, ...next };
  if (opts.type) patch.type = opts.type;
  if (opts.config) patch.config = opts.config;
  updateWidget(tabId, id, patch);
  return true;
}

export function duplicateWidgets(tabId: string, ids: string[]) {
  const tab = get().layout.tabs.find((t) => t.id === tabId);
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
  const tab = get().layout.tabs.find((t) => t.id === tabId);
  const ws = ids.map((id) => findWidget(tab, id)).filter((w): w is WidgetInstance => !!w);
  if (!ws.length) return;
  set({ clipboard: JSON.parse(JSON.stringify(ws)) });
  try {
    void navigator.clipboard?.writeText(JSON.stringify({ kind: 'kinetic-widgets', widgets: ws }, null, 2)).catch(() => {});
  } catch {
    /* clipboard permission */
  }
  notify(`Copied ${ws.length} widget${ws.length === 1 ? '' : 's'}. Press Ctrl+V on any tab to paste.`, 'info', { timeoutMs: 2500 });
}

export function pasteWidgets(tabId: string) {
  const clip = get().clipboard;
  if (!clip?.length) {
    notify('The widget clipboard is empty. Select widgets and press Ctrl+C first.', 'info', { timeoutMs: 2500 });
    return;
  }
  const tab = get().layout.tabs.find((t) => t.id === tabId);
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

/** Moves a top-level widget into a list layout (as its last child, or at index). */
export function moveIntoContainer(tabId: string, widgetId: string, containerId: string, index?: number) {
  if (widgetId === containerId) return;
  mapTab(tabId, (t) => {
    let moving: WidgetInstance | undefined;
    // Take it out of wherever it is.
    let widgets = t.widgets.filter((w) => {
      if (w.id === widgetId) {
        moving = w;
        return false;
      }
      return true;
    });
    widgets = widgets.map((w) => {
      if (!w.children) return w;
      const found = w.children.find((c) => c.id === widgetId);
      if (!found) return w;
      moving = found;
      return { ...w, children: w.children.filter((c) => c.id !== widgetId) };
    });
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
    let moving: WidgetInstance | undefined;
    const widgets = t.widgets.map((w) => {
      if (!w.children) return w;
      const found = w.children.find((c) => c.id === widgetId);
      if (!found) return w;
      moving = found;
      return { ...w, children: w.children.filter((c) => c.id !== widgetId) };
    });
    if (!moving) return t;
    const m: WidgetInstance = moving;
    const min = minCellsOf(m.type);
    return { ...t, widgets: [...widgets, { ...m, x, y, w: w ?? Math.max(2, min.w, m.w), h: h ?? Math.max(min.h, m.h) }] };
  });
}

export function moveWidgetsToTab(fromTabId: string, ids: string[], toTabId: string) {
  const from = get().layout.tabs.find((t) => t.id === fromTabId);
  const to = get().layout.tabs.find((t) => t.id === toTabId);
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
  const tab = get().layout.tabs.find((t) => t.id === tabId);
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
