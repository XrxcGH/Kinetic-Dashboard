// Creating widget instances: best-fit widgets for a topic, new instances with default sizes, auto-populate a tab
// from a topic folder, and the generated default layout.
import type { TopicInfo, TopicType } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { allWidgets, widgetDef } from './registry';
import type { DashboardLayout, DashboardTab, TabMode, WidgetDefinition, WidgetInstance } from './types';
import { LIST_LAYOUT_TYPE, findFreeSpot, getVisibleCols, uid } from './layoutStore';
import { leafName } from '../components/format';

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
  return out.sort((a, b) => b.score - a.score);
}

export function bestWidget(topic: TopicInfo): WidgetDefinition | undefined {
  return fittingWidgets(topic)[0]?.def;
}

export function sizeOf(def: WidgetDefinition | undefined, w?: number, h?: number): { w: number; h: number } {
  const ds = def?.defaultSize ?? { w: 3, h: 2 };
  const min = def?.minSize ?? { w: 1, h: 1 };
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

export function makeListLayout(pos: Partial<WidgetInstance> = {}): WidgetInstance {
  return {
    id: uid(),
    type: LIST_LAYOUT_TYPE,
    title: pos.title ?? 'List',
    x: pos.x ?? 0,
    y: pos.y ?? 0,
    w: pos.w ?? 4,
    h: pos.h ?? 5,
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

/** Builds a tab with one suitable widget per topic under `folder` (like Elastic's auto layout). */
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

// ------------------------------------------------------------------------------------------------ default layout

interface Spec {
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title?: string;
  topic?: Partial<TopicInfo> & { name: string };
  /** Extra topics absorbed with acceptTopic (e.g. a second graph series). */
  more?: (Partial<TopicInfo> & { name: string })[];
  config?: Record<string, unknown>;
}

function build(spec: Spec): WidgetInstance {
  const def = widgetDef(spec.type);
  const topic = spec.topic ? topicInfoFor(spec.topic.name, spec.topic) : undefined;
  if (!def) {
    // Widget type not registered (yet): keep the slot; the frame shows a friendly placeholder.
    return {
      id: uid(),
      type: spec.type,
      title: spec.title ?? (topic ? leafName(topic.name) : spec.type),
      x: spec.x,
      y: spec.y,
      w: spec.w,
      h: spec.h,
      config: { ...(topic ? { topic: topic.name } : {}), ...(spec.config ?? {}) },
    };
  }
  const inst = makeInstance(def, topic, { x: spec.x, y: spec.y, w: spec.w, h: spec.h, title: spec.title });
  for (const m of spec.more ?? []) {
    const info = topicInfoFor(m.name, m);
    try {
      const next = def.acceptTopic?.(inst.config, info);
      if (next) inst.config = next as Record<string, unknown>;
    } catch {
      /* ignore */
    }
  }
  if (spec.config) inst.config = { ...inst.config, ...spec.config };
  return inst;
}

function tab(name: string, mode: TabMode, specs: Spec[]): DashboardTab {
  const t: DashboardTab = { id: uid('tab'), name, widgets: specs.map(build) };
  if (mode !== 'none') t.mode = mode;
  return t;
}

const D = (name: string, extra: Partial<TopicInfo> = {}) => ({ name, type: 'double' as const, writable: false, ...extra });
const B = (name: string) => ({ name, type: 'boolean' as const, writable: false });
const S = (name: string, extra: Partial<TopicInfo> = {}) => ({ name, type: 'string' as const, writable: false, ...extra });

/** The layout used on first start (and by "Reset to default layout"). */
export function makeDefaultLayout(): DashboardLayout {
  const shooterGraph = (x: number, y: number, w: number, h: number): Spec => ({
    type: 'graph',
    x,
    y,
    w,
    h,
    title: 'Shooter speed: target vs. actual',
    topic: D('Shooter/VelocityTps', { meta: { units: 'ticks/s' } }),
    more: [D('Shooter/TargetTps', { meta: { units: 'ticks/s' } })],
  });
  return {
    version: 1,
    tabs: [
      // Shown while no OpMode runs (pre-match, between tests), like a real FRC robot's Elastic "Setup" tab.
      tab('Setup', 'disabled', [
        { type: 'battery', x: 0, y: 0, w: 3, h: 2, title: 'Battery' },
        { type: 'alerts', x: 0, y: 2, w: 3, h: 4, title: 'Alerts' },
        { type: 'chooser', x: 3, y: 0, w: 4, h: 1, title: 'Auto route', topic: S('Auto/Route', { writable: true, kind: 'chooser' }) },
        { type: 'chooser', x: 3, y: 1, w: 4, h: 1, title: 'Alliance', topic: S('Auto/Alliance', { writable: true, kind: 'chooser' }) },
        { type: 'opmode-control', x: 3, y: 2, w: 4, h: 3, title: 'OpMode' },
        { type: 'boolean-box', x: 3, y: 5, w: 4, h: 2, title: 'Limelight target', topic: B('Limelight/valid'), config: { trueText: 'TARGET', falseText: 'NO TARGET' } },
        { type: 'field', x: 7, y: 0, w: 7, h: 6, title: 'Field' },
      ]),
      tab('Autonomous', 'auto', [
        { type: 'field', x: 0, y: 0, w: 6, h: 6, title: 'Field' },
        { type: 'match-timer', x: 6, y: 0, w: 3, h: 2, title: 'Match timer' },
        { type: 'chooser', x: 6, y: 2, w: 3, h: 1, title: 'Auto route', topic: S('Auto/Route', { writable: true, kind: 'chooser' }) },
        { type: 'chooser', x: 6, y: 3, w: 3, h: 1, title: 'Alliance', topic: S('Auto/Alliance', { writable: true, kind: 'chooser' }) },
        { type: 'opmode-control', x: 6, y: 4, w: 3, h: 3, title: 'OpMode' },
        { type: 'camera', x: 9, y: 0, w: 5, h: 4, title: 'Camera' },
        { type: 'telemetry', x: 9, y: 4, w: 5, h: 4, title: 'Telemetry' },
        { type: 'battery', x: 0, y: 6, w: 3, h: 2, title: 'Battery' },
      ]),
      tab('TeleOp', 'teleop', [
        { type: 'match-timer', x: 0, y: 0, w: 3, h: 2, title: 'Match timer' },
        shooterGraph(3, 0, 6, 4),
        { type: 'camera', x: 9, y: 0, w: 5, h: 4, title: 'Camera' },
        { type: 'boolean-box', x: 0, y: 2, w: 3, h: 2, title: 'Shooter at speed', topic: B('Shooter/AtSpeed'), config: { trueText: 'AT SPEED', falseText: 'NOT READY' } },
        { type: 'boolean-box', x: 0, y: 4, w: 3, h: 2, title: 'Limelight target', topic: B('Limelight/valid'), config: { trueText: 'TARGET', falseText: 'NO TARGET' } },
        { type: 'value', x: 3, y: 4, w: 3, h: 2, title: 'Limelight status', topic: S('Limelight/status') },
        { type: 'value', x: 6, y: 4, w: 3, h: 2, title: 'Range (in)', topic: D('Shooter/RangeIn', { meta: { units: 'in' } }) },
        { type: 'battery', x: 0, y: 6, w: 3, h: 2, title: 'Battery' },
        { type: 'telemetry', x: 9, y: 4, w: 5, h: 4, title: 'Telemetry' },
      ]),
      tab('Testing', 'testing', [
        { type: 'opmode-control', x: 0, y: 0, w: 4, h: 3, title: 'OpMode' },
        { type: 'telemetry', x: 4, y: 0, w: 5, h: 6, title: 'Telemetry' },
        shooterGraph(9, 0, 5, 3),
        { type: 'graph', x: 9, y: 3, w: 5, h: 3, title: 'Limelight tx / ty', topic: D('Limelight/tx'), more: [D('Limelight/ty')] },
        { type: 'battery', x: 0, y: 3, w: 4, h: 2, title: 'Battery' },
        { type: 'log', x: 0, y: 5, w: 4, h: 4, title: 'Robot log' },
      ]),
      tab('Tuning', 'none', [
        { type: 'flywheelTuner', x: 0, y: 0, w: 7, h: 6, title: 'Flywheel tuner' },
        { type: 'shotTable', x: 7, y: 0, w: 7, h: 6, title: 'Shot table' },
        { type: 'boolean-box', x: 0, y: 6, w: 3, h: 2, title: 'Shooter at speed', topic: B('Shooter/AtSpeed'), config: { trueText: 'AT SPEED', falseText: 'NOT READY' } },
        { type: 'telemetry', x: 3, y: 6, w: 6, h: 4, title: 'Telemetry' },
        { type: 'limelight', x: 9, y: 6, w: 5, h: 4, title: 'Limelight' },
      ]),
    ],
  };
}
