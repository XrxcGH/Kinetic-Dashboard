// Where the cards are: positions and sizes, into and out of a list layout, and to another tab.
import type { WidgetInstance } from './types';
import { notify } from '../components/toast';
import { findFreeSpot, isFree, minCellsOf, type Box } from './layoutGeometry';
import { getVisibleCols, LIST_LAYOUT_TYPE, set } from './layoutState';
import { commit } from './layoutSaving';
import { findWidget, mapTab, parentOf, tabById } from './layoutParts';
import { ensureUnlocked } from './layoutLock';
import { updateWidget } from './layoutWidgets';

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
