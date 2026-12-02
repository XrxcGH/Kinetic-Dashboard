// Creating widget instances: best-fit widgets for a topic, new instances with default sizes, and auto-populate a tab
// from a topic folder.  The generated default layout, and adding cards to it when the robot sends more, are in
// defaultLayout.ts (re-exported here).
import type { TopicInfo, TopicType } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { allWidgets, widgetDef } from './registry';
import type { WidgetDefinition, WidgetInstance } from './types';
import { LIST_LAYOUT_TYPE, findFreeSpot, getGridSize, getVisibleCols, minCellsOf, setMinSizeResolver, uid } from './layoutStore';
import { leafName } from '../lib/format';

// The generated default layout and adding cards when the robot sends more (re-exported, so importers use this file).
export * from './defaultLayout';

/** The pitch (px) that widget definitions' defaultSize and minSize are written for. */
const DESIGN_CELL = 64;

/**
 * Converts a size written in 64 px cells (a definition's defaultSize / minSize) into cells of the current grid, so a
 * widget covers at least the same pixels at every grid size (a 3 x 2 value card is 2 x 1 at 128 px, 4 x 3 at 48 px).
 */
export function cellsFor(size: { w: number; h: number }, cell: number = getGridSize()): { w: number; h: number } {
  return { w: Math.max(1, Math.ceil((size.w * DESIGN_CELL) / cell)), h: Math.max(1, Math.ceil((size.h * DESIGN_CELL) / cell)) };
}

// Minimum sizes everywhere (loaded layouts, resizing, the settings dialog, keyboard resizing) are in current cells.
setMinSizeResolver((type) => {
  if (type === LIST_LAYOUT_TYPE) return cellsFor(LIST_LAYOUT_MIN);
  const m = widgetDef(type)?.minSize;
  return m && cellsFor(m);
});

/** TopicInfo for a name: the robot's announcement when known, otherwise a guess from the current value. */
export function topicInfoFor(name: string, guess: Partial<TopicInfo> = {}): TopicInfo {
  const s = useRobot.getState();
  const known = s.topics[name];
  if (known) return known;
  const v = s.values[name];
  let type: TopicType = guess.type ?? 'double';
  if (!guess.type && v !== undefined) {
    if (typeof v === 'boolean') type = 'boolean';
    else if (typeof v === 'string') type = 'string';
    else if (Array.isArray(v)) type = typeof v[0] === 'string' ? 'string[]' : typeof v[0] === 'boolean' ? 'boolean[]' : 'double[]';
    else if (typeof v === 'object' && v) type = 'json';
  }
  return { name, type, writable: guess.writable ?? false, kind: guess.kind, meta: guess.meta };
}

export interface FitCandidate {
  def: WidgetDefinition;
  score: number;
}

/**
 * Topic kinds that belong to one widget no matter what the fit() scores say: a planned route (kind 'route') is drawn
 * by the Field widget, so dropping one on the grid (or double-clicking it in the topic tree) always makes a Field.
 */
const KIND_WIDGET: Partial<Record<NonNullable<TopicInfo['kind']>, { type: string; score: number }>> = {
  route: { type: 'field', score: 10 },
};

/** Widgets that can show the topic, best first. */
export function fittingWidgets(topic: TopicInfo): FitCandidate[] {
  const out: FitCandidate[] = [];
  for (const def of allWidgets) {
    if (!def.fit) continue;
    let score = 0;
    try {
      score = def.fit(topic);
    } catch {
      score = 0;
    }
    if (score > 0) out.push({ def, score });
  }
  const pref = topic.kind ? KIND_WIDGET[topic.kind] : undefined;
  if (pref) {
    const def = widgetDef(pref.type);
    if (def) {
      const top = out.reduce((m, c) => (c.def.type === pref.type ? m : Math.max(m, c.score)), 0);
      const score = Math.max(pref.score, top + 1);
      const i = out.findIndex((c) => c.def.type === pref.type);
      if (i >= 0) out[i] = { def, score: Math.max(out[i].score, score) };
      else out.push({ def, score });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

export function bestWidget(topic: TopicInfo): WidgetDefinition | undefined {
  return fittingWidgets(topic)[0]?.def;
}

/**
 * Size of a new widget in cells of the current grid: the definition's default size (written for 64 px cells), or
 * the given w / h (already real cells), never below the minimum.
 */
export function sizeOf(def: WidgetDefinition | undefined, w?: number, h?: number): { w: number; h: number } {
  const ds = cellsFor(def?.defaultSize ?? { w: 3, h: 2 });
  const min = def ? minCellsOf(def.type) : { w: 1, h: 1 };
  return { w: Math.max(min.w, w ?? ds.w), h: Math.max(min.h, h ?? ds.h) };
}

/** A new widget instance (position 0,0 unless given). */
export function makeInstance(def: WidgetDefinition, topic?: TopicInfo, pos: Partial<WidgetInstance> = {}): WidgetInstance {
  let config: Record<string, unknown> = {};
  try {
    config = (def.defaultConfig(topic) ?? {}) as Record<string, unknown>;
  } catch {
    config = {};
  }
  const size = sizeOf(def, pos.w, pos.h);
  return {
    id: uid(),
    type: def.type,
    title: pos.title ?? (topic ? leafName(topic.name) : def.name),
    x: pos.x ?? 0,
    y: pos.y ?? 0,
    w: size.w,
    h: size.h,
    config,
  };
}

/**
 * "Show as" another widget type: that type's default settings for the topic, and the widget's size grown to the
 * type's minimum (the context menu and the settings dialog).
 */
export function showAsConfig(def: WidgetDefinition, topic: TopicInfo, inst: { w: number; h: number }): { config: Record<string, unknown>; w: number; h: number } {
  const fresh = makeInstance(def, topic);
  const min = minCellsOf(def.type);
  return { config: fresh.config, w: Math.max(inst.w, min.w), h: Math.max(inst.h, min.h) };
}

/** Default and minimum size of a list layout, in 64 px cells (use listLayoutSize() / minCellsOf() for real cells). */
export const LIST_LAYOUT_SIZE = { w: 4, h: 5 };
export const LIST_LAYOUT_MIN = { w: 2, h: 2 };

/** Default size of a new list layout in cells of the current grid. */
export function listLayoutSize(): { w: number; h: number } {
  return cellsFor(LIST_LAYOUT_SIZE);
}

export function makeListLayout(pos: Partial<WidgetInstance> = {}): WidgetInstance {
  const size = listLayoutSize();
  return {
    id: uid(),
    type: LIST_LAYOUT_TYPE,
    title: pos.title ?? 'List',
    x: pos.x ?? 0,
    y: pos.y ?? 0,
    w: pos.w ?? size.w,
    h: pos.h ?? size.h,
    config: {},
    children: [],
  };
}

/** Topic names a widget shows (definition's topicsOf, or common config keys). */
export function widgetTopics(w: WidgetInstance): string[] {
  const def = widgetDef(w.type);
  if (def?.topicsOf) {
    try {
      return def.topicsOf(w.config) ?? [];
    } catch {
      return [];
    }
  }
  const out: string[] = [];
  const c = w.config as Record<string, unknown>;
  for (const k of ['topic', 'name']) if (typeof c[k] === 'string' && c[k]) out.push(c[k] as string);
  for (const k of ['topics', 'series']) {
    const v = c[k];
    if (Array.isArray(v))
      for (const e of v) {
        if (typeof e === 'string') out.push(e);
        else if (e && typeof e === 'object' && typeof (e as { topic?: unknown }).topic === 'string') out.push((e as { topic: string }).topic);
        else if (e && typeof e === 'object' && typeof (e as { name?: unknown }).name === 'string') out.push((e as { name: string }).name);
      }
  }
  const b = c.binding as { kind?: string; name?: string } | undefined;
  if (b && b.kind === 'topic' && typeof b.name === 'string') out.push(b.name);
  return out;
}

/** Builds a tab with one suitable widget per topic under `folder` (automatic layout). */
export function autoPopulateWidgets(topicNames: string[], cols = getVisibleCols()): WidgetInstance[] {
  const widgets: WidgetInstance[] = [];
  const sorted = topicNames.slice().sort((a, b) => a.localeCompare(b));
  for (const name of sorted) {
    const info = topicInfoFor(name);
    const def = bestWidget(info);
    if (!def) continue;
    const inst = makeInstance(def, info);
    const spot = findFreeSpot(widgets, inst.w, inst.h, cols);
    widgets.push({ ...inst, ...spot });
  }
  return widgets;
}
