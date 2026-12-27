// The cards of a tab: adding, changing, removing, copying, and selecting them.
import type { WidgetInstance } from './types';
import { notify } from '../components/toast';
import { shortcutLabel } from '../lib/platform';
import { plural } from '../lib/text';
import { findFreeSpot, isFree } from './layoutGeometry';
import { pruneRoles } from './roleBind';
import { get, getVisibleCols, set } from './layoutState';
import { commit } from './layoutSaving';
import { cloneWidget, findWidget, mapTab, mapWidgetIn, markFresh, tabById } from './layoutParts';
import { markSettingUp } from './layoutLock';

/** How long a removed widget fades out before it leaves the layout (matches .wf.removing in dashboard.css). */
const REMOVE_ANIM_MS = 170;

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

export function setSelection(ids: string[]) {
  set({ selection: ids });
}

export function toggleSelected(id: string) {
  set((s) => ({ selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id] }));
}
