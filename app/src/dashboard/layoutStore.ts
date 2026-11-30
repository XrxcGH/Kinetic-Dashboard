// Dashboard layout state: tabs of widgets, edit mode, selection, clipboard, undo, autosave, and named layouts.
// Persistence: native.layouts.* in the desktop app, localStorage in a plain browser.
import { create } from 'zustand';
import type { DashboardLayout, DashboardTab, TabMode, WidgetInstance } from './types';
import { isElectron, native } from '../lib/ipc';
import { notify } from '../components/toast';

export const CELL = 64; // grid pitch in px (cell + gap)
export const GAP = 6; // gap between widgets in px
export const LIST_LAYOUT_TYPE = 'list-layout';

const LS_PREFIX = 'kinetic.layout.';
const LS_INDEX = 'kinetic.layouts';
const LS_CURRENT = 'kinetic.layoutName';
const LS_ACTIVE_TAB = 'kinetic.activeTab';
const LS_AUTOSWITCH = 'kinetic.autoSwitch';
const UNDO_LIMIT = 60;

export const TAB_MODES: { mode: TabMode; label: string; hint: string }[] = [
  { mode: 'none', label: 'None', hint: 'Never selected automatically' },
  { mode: 'auto', label: 'Autonomous', hint: 'Selected when an Autonomous OpMode is INIT or RUNNING' },
  { mode: 'teleop', label: 'TeleOp', hint: 'Selected when a TeleOp OpMode is INIT or RUNNING' },
  { mode: 'testing', label: 'Testing', hint: 'Selected when a test, tuner, or diagnostic OpMode is INIT or RUNNING' },
  { mode: 'disabled', label: 'Disabled', hint: 'Selected when no OpMode is running' },
];

export function tabModeLabel(m: TabMode | undefined): string {
  return TAB_MODES.find((t) => t.mode === (m ?? 'none'))?.label ?? 'None';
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

/** Parses and sanitizes a layout object; throws with a readable message when it is not a dashboard layout. */
export function validateLayout(data: unknown): DashboardLayout {
  if (!data || typeof data !== 'object') throw new Error('Not a dashboard layout (expected a JSON object).');
  const o = data as Record<string, unknown>;
  if (!Array.isArray(o.tabs)) throw new Error('Not a dashboard layout (no "tabs" list).');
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

/** Columns currently visible in the grid (set by the Grid; used to place new widgets). */
let visibleCols = 14;
export function setVisibleCols(n: number) {
  visibleCols = Math.max(4, n);
}
export function getVisibleCols() {
  return visibleCols;
}

// ------------------------------------------------------------------------------------------------ store

export interface LayoutState {
  layout: DashboardLayout;
  /** Name of the layout file being edited ('default' unless the user loaded another one). */
  name: string;
  loaded: boolean;
  activeTabId: string;
  editing: boolean;
  /** Selected widget ids (edit mode, shift-click). */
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

export const useLayout = create<LayoutState>(() => ({
  layout: { version: 1, tabs: [] },
  name: readLS(LS_CURRENT) || 'default',
  loaded: false,
  activeTabId: readLS(LS_ACTIVE_TAB) || '',
  editing: false,
  selection: [],
  clipboard: null,
  undoStack: [],
  redoStack: [],
  dirty: false,
  lastSavedAt: null,
  autoSwitch: readLS(LS_AUTOSWITCH) !== '0',
  autoSwitchPausedKey: null,
  fresh: [],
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

async function readLayout(name: string): Promise<DashboardLayout | null> {
  if (isElectron) {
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
  try {
    await writeLayout(name, layout);
    set({ dirty: false, lastSavedAt: Date.now() });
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
    set({ dirty: false, lastSavedAt: Date.now() });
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
    if (isElectron) void native.layouts.save(name, layout).catch(() => {});
  }
});

/** Loads the current layout (or generates the default one).  Called once by the dashboard / App. */
let loadPromise: Promise<void> | null = null;
export function ensureLayoutLoaded(makeDefault: () => DashboardLayout): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const name = get().name;
    let layout = await readLayout(name);
    if (!layout || !layout.tabs.length) {
      layout = makeDefault();
      set({ layout, loaded: true, activeTabId: layout.tabs[0]?.id ?? '' });
      void saveNow(true);
      return;
    }
    const active = layout.tabs.some((t) => t.id === get().activeTabId) ? get().activeTabId : layout.tabs[0]?.id ?? '';
    set({ layout, loaded: true, activeTabId: active });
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
  const layout = await readLayout(name);
  if (!layout) {
    notify(`Layout "${name}" could not be read.`, 'err');
    return false;
  }
  writeLS(LS_CURRENT, name);
  set({ name, layout, activeTabId: layout.tabs[0]?.id ?? '', undoStack: [], redoStack: [], selection: [], dirty: false });
  notify(`Loaded layout "${name}".`, 'ok');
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
  writeLS(LS_INDEX, JSON.stringify(readIndex().filter((e) => e.name !== name)));
}

export async function renameLayout(oldName: string, newName: string): Promise<void> {
  const layout = oldName === get().name ? get().layout : await readLayout(oldName);
  if (!layout) throw new Error(`Layout "${oldName}" could not be read.`);
  await writeLayout(newName, layout);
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
  if (next === prev) return;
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

export function replaceLayout(layout: DashboardLayout) {
  commit(() => validateLayout(layout));
  const tabs = get().layout.tabs;
  if (!tabs.some((t) => t.id === get().activeTabId)) selectTab(tabs[0]?.id ?? '', false);
}

function mapTab(tabId: string, fn: (t: DashboardTab) => DashboardTab) {
  commit((l) => ({ ...l, tabs: l.tabs.map((t) => (t.id === tabId ? fn(t) : t)) }));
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

export function setEditing(on: boolean) {
  set({ editing: on, selection: on ? get().selection : [] });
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
  commit((l) => ({
    ...l,
    // A mode selects one tab: clear it from any other tab.
    tabs: l.tabs.map((t) => {
      if (t.id === id) return { ...t, mode: mode === 'none' ? undefined : mode };
      if (mode !== 'none' && t.mode === mode) return { ...t, mode: undefined };
      return t;
    }),
  }));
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
    const tabs = l.tabs.slice();
    const from = tabs.findIndex((t) => t.id === id);
    if (from < 0) return l;
    const [t] = tabs.splice(from, 1);
    tabs.splice(Math.max(0, Math.min(tabs.length, toIndex)), 0, t);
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
  mapTab(tabId, (t) => ({
    ...t,
    widgets: t.widgets
      .filter((w) => !idSet.has(w.id))
      .map((w) => (w.children ? { ...w, children: w.children.filter((c) => !idSet.has(c.id)) } : w)),
  }));
  set((s) => ({ selection: s.selection.filter((x) => !idSet.has(x)) }));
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

export function duplicateWidgets(tabId: string, ids: string[]) {
  const tab = get().layout.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  let widgets = tab.widgets.slice();
  const added: string[] = [];
  for (const id of ids) {
    const w = tab.widgets.find((x) => x.id === id);
    if (!w) continue;
    const copy = cloneWidget(w);
    const spot = isFree(widgets, { x: w.x + w.w, y: w.y, w: w.w, h: w.h }) ? { x: w.x + w.w, y: w.y } : findFreeSpot(widgets, w.w, w.h, getVisibleCols());
    copy.x = spot.x;
    copy.y = spot.y;
    widgets = [...widgets, copy];
    added.push(copy.id);
  }
  mapTab(tabId, (t) => ({ ...t, widgets }));
  markFresh(added);
  set({ selection: added });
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
  set({ selection: added, editing: true });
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

/** Moves a child out of its list layout onto the grid at x, y. */
export function moveOutOfContainer(tabId: string, widgetId: string, x: number, y: number) {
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
    return { ...t, widgets: [...widgets, { ...moving, x, y, w: Math.max(2, moving.w), h: Math.max(1, moving.h) }] };
  });
}

export function moveWidgetsToTab(fromTabId: string, ids: string[], toTabId: string) {
  const from = get().layout.tabs.find((t) => t.id === fromTabId);
  const to = get().layout.tabs.find((t) => t.id === toTabId);
  if (!from || !to || fromTabId === toTabId) return;
  const moving = from.widgets.filter((w) => ids.includes(w.id));
  let target = to.widgets.slice();
  for (const w of moving) {
    const spot = isFree(target, w) ? { x: w.x, y: w.y } : findFreeSpot(target, w.w, w.h, getVisibleCols());
    target = [...target, { ...w, ...spot }];
  }
  commit((l) => ({
    ...l,
    tabs: l.tabs.map((t) =>
      t.id === fromTabId ? { ...t, widgets: t.widgets.filter((w) => !ids.includes(w.id)) } : t.id === toTabId ? { ...t, widgets: target } : t,
    ),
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
  const data = JSON.parse(text);
  let tabs: DashboardTab[];
  if (data && data.kind === 'kinetic-tab' && data.tab) tabs = validateLayout({ tabs: [data.tab] }).tabs;
  else tabs = validateLayout(data).tabs;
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
  const inc = validateLayout(incoming);
  if (mode === 'full') {
    replaceLayout(inc);
    return;
  }
  commit((l) => {
    const tabs = l.tabs.slice();
    for (const t of inc.tabs) {
      const idx = tabs.findIndex((x) => x.name.toLowerCase() === t.name.toLowerCase());
      if (idx < 0) {
        const c = cloneTab(t);
        if (c.mode && tabs.some((x) => x.mode === c.mode)) delete c.mode;
        tabs.push(c);
      } else if (mode === 'overwrite') {
        tabs[idx] = { ...cloneTab(t), id: tabs[idx].id, mode: t.mode ?? tabs[idx].mode };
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
