// Reading and writing dashboard layouts: validation of layout files, the stored layouts (native.layouts.* in the
// desktop app, localStorage in a plain browser), the copy written while the window closes, the index of named
// layouts, and the record of what the default layout generator made.  layoutStore re-exports everything here.
import type { DashboardLayout, DashboardTab, TabMode, WidgetInstance } from './types';
import { ipcErrorText, isElectron, native } from '../lib/ipc';
import { readLS, removeLS, writeLS } from '../lib/storage';
import { shortcutLabel } from '../lib/platform';
import { mergeLayoutAutoRecord, parseLayoutAutoRecord, type LayoutAutoRecord } from './layoutRev';

/**
 * Robot states a tab can follow.  The ids are saved in layouts ('disabled' = no OpMode running); never rename them.
 * The user-facing name of 'disabled' is "Setup" everywhere (the tab tag, this menu, Settings, and the guide).
 */
export const TAB_MODES: { mode: TabMode; label: string; hint: string }[] = [
  { mode: 'none', label: 'Never', hint: 'This tab is only opened by hand' },
  { mode: 'auto', label: 'Autonomous', hint: 'Opens when an Autonomous OpMode starts' },
  { mode: 'teleop', label: 'TeleOp', hint: 'Opens when a TeleOp OpMode starts' },
  { mode: 'testing', label: 'Testing', hint: 'Opens when a test, tuner, or diagnostic OpMode starts' },
  { mode: 'disabled', label: 'Setup (no OpMode)', hint: 'Opens when no OpMode is running (before a match, between runs)' },
];

export function uid(prefix = 'w'): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}${(Date.now() % 1e6).toString(36)}`;
}

// ------------------------------------------------------------------------------------------------ validation

/** The farthest cell and the largest card a file can ask for: the grid is walked cell by cell, and a card at 1e9 would freeze it. */
const MAX_CELL = 2000;
const MAX_SPAN = 200;

function num(v: unknown, d: number, min: number, max: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d;
}

function cleanWidget(w: unknown): WidgetInstance | null {
  if (!w || typeof w !== 'object') return null;
  const o = w as Record<string, unknown>;
  if (typeof o.type !== 'string') return null;
  const out: WidgetInstance = {
    id: typeof o.id === 'string' && o.id ? o.id : uid(),
    type: o.type,
    title: typeof o.title === 'string' ? o.title : '',
    x: num(o.x, 0, 0, MAX_CELL),
    y: num(o.y, 0, 0, MAX_CELL),
    w: num(o.w, 3, 1, MAX_SPAN),
    h: num(o.h, 2, 1, MAX_SPAN),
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
      shortcutLabel(
        'This file is not a Kinetic tab or layout file (it is not valid JSON). Choose a .json file saved from Kinetic with File > Save a copy as a file (Ctrl+Shift+S).',
      ),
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

// ------------------------------------------------------------------------------------------------ stored layouts

const LS_PREFIX = 'kinetic.layout.';
const LS_INDEX = 'kinetic.layouts';
/**
 * The copy written while the window closes (key per layout name).  The native save started at that moment may not
 * finish before the app quits, so the next start prefers this copy and writes it to disk properly.
 */
const LS_PENDING = 'kinetic.layoutPending.';
/** Per layout name: what the default layout generator made (LayoutAutoRecord; see defaultLayout.adaptLayoutToRobot). */
const LS_AUTO = 'kinetic.layoutAuto.';

const STORAGE_FULL = "this browser's storage is full or blocked";

/** In a browser: per layout name, the stored text this window read or wrote last ('' when there was none). */
const seenText = new Map<string, string>();

/** Another browser window changed, renamed, or deleted this layout since this window read or wrote it. */
export function changedInOtherWindow(name: string): boolean {
  if (isElectron) return false; // one window only
  return seenText.has(name) && seenText.get(name) !== (readLS(LS_PREFIX + name) ?? '');
}

/** That change took the layout away: another browser window renamed or deleted it. */
export function removedInOtherWindow(name: string): boolean {
  return changedInOtherWindow(name) && !readLS(LS_PREFIX + name);
}

/** Calls `fn` with the name of each layout that another browser window writes. */
export function onOtherWindowSave(fn: (name: string) => void) {
  if (isElectron) return;
  window.addEventListener('storage', (e) => {
    if (e.key?.startsWith(LS_PREFIX) && e.newValue) fn(e.key.slice(LS_PREFIX.length));
  });
}

/** Another window changed the layout, so it was not written. */
export class LayoutChangedError extends Error {}

/** Stores a layout.  `keepOther`: throws LayoutChangedError instead of replacing what another browser window wrote. */
export async function writeLayout(name: string, layout: DashboardLayout, keepOther = false): Promise<void> {
  if (isElectron) {
    await native.layouts.save(name, layout);
    clearPending(name);
    return;
  }
  if (keepOther && changedInOtherWindow(name)) throw new LayoutChangedError(`The layout "${name}" was changed in another window`);
  const text = JSON.stringify(layout);
  if (!writeLS(LS_PREFIX + name, text)) throw new Error(STORAGE_FULL);
  seenText.set(name, text);
  const index = readIndex().filter((e) => e.name !== name);
  index.push({ name, modified: Date.now() });
  if (!writeLS(LS_INDEX, JSON.stringify(index))) throw new Error(STORAGE_FULL);
}

/** The browser copy of a layout (also kept in the desktop app, as a fallback when the native save fails).  False when it was not written. */
export function writeBrowserCopy(name: string, layout: DashboardLayout): boolean {
  if (changedInOtherWindow(name)) return false;
  const text = JSON.stringify(layout);
  if (!writeLS(LS_PREFIX + name, text)) return false;
  seenText.set(name, text);
  return true;
}

function readIndex(): { name: string; modified: number }[] {
  try {
    const v = JSON.parse(readLS(LS_INDEX) || '[]');
    return Array.isArray(v) ? v.filter((e) => e && typeof e.name === 'string') : [];
  } catch {
    return [];
  }
}

/** Writes the copy that the next start prefers (see LS_PENDING). */
export function writePending(name: string, layout: DashboardLayout): boolean {
  const text = JSON.stringify(layout);
  // A new try to save the same layout changes nothing.
  if (pendingText.get(name) === text && readLS(LS_PENDING + name)) return true;
  if (!writeLS(LS_PENDING + name, JSON.stringify({ savedAt: Date.now(), layout }))) return false;
  pendingText.set(name, text);
  flushPending();
  return true;
}

export function clearPending(name: string) {
  pendingText.delete(name);
  if (!readLS(LS_PENDING + name)) return;
  removeLS(LS_PENDING + name);
  // Else a crash could bring the old copy back, and the next start would save it over the newer file.
  flushPending();
}

/** Per layout name: the layout in the waiting copy written last. */
const pendingText = new Map<string, string>();

/** A waiting copy changed: on disk now, so it survives a crash.  When that fails, Chromium writes it later as usual. */
function flushPending() {
  if (isElectron) void native.layouts.flushKept().catch(() => {});
}

/** A copy of `name` waits that is not on disk yet. */
export function hasPending(name: string): boolean {
  return isElectron && readPending(name) != null;
}

/** The layouts with a waiting copy. */
function pendingNames(): string[] {
  try {
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(LS_PENDING))
      .map((k) => k.slice(LS_PENDING.length));
  } catch {
    return [];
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

/** A layout file exists but could not be read.  The message names the file and says what happens to it. */
export class LayoutReadError extends Error {}

/** native.layouts.load: null only when there is no such file; a file that cannot be read throws LayoutReadError. */
export async function loadLayoutFile(name: string): Promise<unknown | null> {
  try {
    return await native.layouts.load(name);
  } catch (e) {
    throw new LayoutReadError(ipcErrorText(e));
  }
}

/**
 * Reads a stored layout as it was saved (sanitized, not yet fitted to today's minimum sizes).  Null when there is none;
 * throws LayoutReadError when its file cannot be read, so nobody takes that for "no layout yet" and saves over it.
 */
export async function readLayout(name: string): Promise<DashboardLayout | null> {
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
    const data = await loadLayoutFile(name);
    if (data) return validateLayout(data);
  }
  return readBrowserCopy(name);
}

/** The browser copy of a layout (writeBrowserCopy), or null. */
export function readBrowserCopy(name: string): DashboardLayout | null {
  const raw = readLS(LS_PREFIX + name);
  seenText.set(name, raw ?? '');
  if (!raw) return null;
  try {
    return validateLayout(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function listLayouts(): Promise<{ name: string; modified: number }[]> {
  if (isElectron) {
    try {
      const list = await native.layouts.list();
      const out = list.map((l) => ({ name: l.name, modified: l.modified }));
      // A layout whose first save failed is not on disk yet, and must still be found.
      const onDisk = new Set(out.map((l) => l.name.toLowerCase()));
      for (const name of pendingNames()) if (!onDisk.has(name.toLowerCase())) out.push({ name, modified: Date.now() });
      return out;
    } catch {
      /* fall back */
    }
  }
  return readIndex().sort((a, b) => a.name.localeCompare(b.name));
}

/** Deletes a layout and what the app keeps about it.  Throws, with nothing changed, when its file cannot be deleted.  Returns the name of the copy of a file that could never be read, else null. */
export async function deleteLayout(name: string): Promise<string | null> {
  const kept = isElectron ? await native.layouts.remove(name) : null;
  removeLS(LS_PREFIX + name);
  seenText.delete(name);
  clearPending(name);
  removeLS(LS_AUTO + name);
  writeLS(LS_INDEX, JSON.stringify(readIndex().filter((e) => e.name !== name)));
  return kept ?? null;
}

/** Writes a layout under a name without switching to it (import into the library). */
export async function storeLayout(name: string, layout: DashboardLayout): Promise<void> {
  await writeLayout(name, validateLayout(layout));
}

// ------------------------------------------------------------------------------------------------ generated default

// The record and its parsing are pure (layoutRev.ts, tested in node); they are re-exported here with the store helpers.
export { DEFAULT_LAYOUT_GEN, parseLayoutAutoRecord, type LayoutAutoRecord } from './layoutRev';

export function readLayoutAutoRecord(name: string): LayoutAutoRecord | null {
  return parseLayoutAutoRecord(readLS(LS_AUTO + name));
}

/** Writes a whole record (renaming a layout copies its record this way). */
export function writeLayoutAutoRecord(name: string, rec: LayoutAutoRecord) {
  writeLS(LS_AUTO + name, JSON.stringify(rec));
}

/**
 * Changes some fields of a layout's record and keeps the others (its generation and the offer it was shown), so
 * writing the features never loses them.  A layout with no record gets one: { sig: null, features: [] } plus `patch`.
 */
export function patchLayoutAutoRecord(name: string, patch: Partial<LayoutAutoRecord>): LayoutAutoRecord {
  const rec = mergeLayoutAutoRecord(readLayoutAutoRecord(name), patch);
  writeLayoutAutoRecord(name, rec);
  return rec;
}
