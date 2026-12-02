// Creating widget instances: best-fit widgets for a topic, new instances with default sizes, auto-populate a tab
// from a topic folder, the generated default layout, and adding cards to it when the robot sends more.
import type { TopicInfo, TopicType, TunableField } from '@shared/protocol';
import { useRobot, type RobotStore } from '../robot/store';
import { allWidgets, widgetDef } from './registry';
import type { DashboardLayout, DashboardTab, TabMode, WidgetDefinition, WidgetInstance } from './types';
import {
  GAP,
  LIST_LAYOUT_TYPE,
  SIDE_PANEL_DEFAULT,
  SIDE_PANEL_MAX,
  SIDE_PANEL_MIN,
  SIDE_PANEL_VISIBLE_KEY,
  SIDE_PANEL_WIDTH_KEY,
  commit,
  findFreeSpot,
  fitToMinSizes,
  getGridSize,
  getVisibleCols,
  getVisibleSize,
  isFree,
  minCellsOf,
  readLayoutAutoRecord,
  setMinSizeResolver,
  sidePanelStartsOpen,
  uid,
  useLayout,
  writeLayoutAutoRecord,
} from './layoutStore';
import { leafName } from '../components/format';
import { cssZoomFactor } from '../components/uiScale';
import { notify } from '../components/toast';
import { findShotTable, hasFlywheelGains } from '../special/discover';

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
  /** The robot feature this card is for (absent for the generic cards every layout has). */
  feature?: RobotFeature;
  /** Topics the card shows: a layout that already shows all of them does not need the card again. */
  covers?: string[];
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

/** The space the default layout is drawn for, in 64 px units, and the factor to the real grid. */
interface Canvas {
  /** Columns in 64 px units (11 to 20; 11 is a 1024 x 640 window at 125 % UI scale). */
  W: number;
  /** Rows in 64 px units (7 to 11). */
  H: number;
  /** 64 / grid size: cells of the real grid per 64 px unit. */
  f: number;
  /** Real columns available (for widgets that had to move to a free spot). */
  cols: number;
}

function readNumber(key: string, fallback: number): number {
  try {
    const v = parseFloat(localStorage.getItem(key) ?? '');
    return Number.isFinite(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

/**
 * How much grid the user can see.  Once a Grid has been on screen its measured size is used; on the very first
 * start (the layout is generated before the Dashboard page exists) the window size gives a close estimate.
 */
function canvasFor(): Canvas {
  const cell = getGridSize();
  const seen = getVisibleSize();
  let cols = seen.cols;
  let rows = seen.rows;
  if (!seen.measured) {
    // With page zoom (desktop app) innerWidth is already in zoomed CSS px; a plain browser uses CSS zoom instead.
    const zoom = cssZoomFactor();
    const vw = window.innerWidth / zoom;
    const vh = window.innerHeight / zoom;
    let navCollapsed = vw < 1200;
    try {
      navCollapsed = navCollapsed || localStorage.getItem('kinetic.navCollapsed') === '1';
    } catch {
      /* keep the default */
    }
    // The same answer the Dashboard page uses for the panel (on the first start it opens only in a wide window).
    const panelOpen = sidePanelStartsOpen();
    const panelW = Math.min(SIDE_PANEL_MAX, Math.max(SIDE_PANEL_MIN, readNumber(SIDE_PANEL_WIDTH_KEY, SIDE_PANEL_DEFAULT)));
    // At 860 px and below the panel sits under the grid (44% of the height) instead of beside it.
    const stacked = vw <= 860;
    const panelSide = panelOpen && !stacked ? panelW + 10 : 0;
    // Left navigation, the dashboard body's side padding (20), the canvas border (2), the grid's scrollbar gutter (12).
    cols = Math.floor((vw - (navCollapsed ? 64 : 224) - panelSide - 20 - 2 - 12 - GAP) / cell);
    // Connection bar, status bar, and the dashboard's menu bar, tab strip, padding, and border (shorter below 700 px).
    let h = vh - 56 - 28 - (vh <= 700 ? 96 : 108) - GAP;
    if (panelOpen && stacked) h *= 0.56;
    rows = Math.floor(h / cell);
  }
  const units = (n: number) => Math.floor((n * cell) / 64);
  return {
    W: Math.min(20, Math.max(11, units(cols))),
    H: Math.min(11, Math.max(7, units(rows))),
    f: 64 / cell,
    cols: Math.max(cols, 4),
  };
}

/** A spec (written in 64 px units) as a widget on the real grid; edges are mapped so neighbors still share edges. */
function placeSpec(spec: Spec, cv: Canvas): WidgetInstance {
  const x = Math.round(spec.x * cv.f);
  const y = Math.round(spec.y * cv.f);
  const w = Math.max(1, Math.round((spec.x + spec.w) * cv.f) - x);
  const h = Math.max(1, Math.round((spec.y + spec.h) * cv.f) - y);
  // Keep the mapped slot exactly (makeInstance would raise it to the minimum and cause overlaps).
  return { ...build({ ...spec, x, y, w, h }), x, y, w, h };
}

function tab(name: string, mode: TabMode, specs: Spec[], cv: Canvas): DashboardTab {
  const placed = specs.map((spec) => placeSpec(spec, cv));
  // A slot smaller than its widget's minimum grows in place; only the widgets in its way move, so the arrangement
  // (and the order of the cards) is the same at every grid size.
  const grownToMin = fitToMinSizes(placed).widgets;
  // A tab may be taller than the grid on screen, never wider.  The narrowest arrangement is 11 columns (a 1024 x 640
  // window at 125 % UI scale); a smaller grid (the 1000 px minimum window at 125 %, or 150 % UI scale) keeps it: a
  // card that reaches past the last column gets narrower when it can (down to 3 columns, or its minimum width when that
  // is larger: the narrowest card whose title shows in full), and the others move to the first free cells that fit, in
  // reading order.  The same safety net catches anything that still overlaps.
  const cols = cv.cols;
  const widgets: WidgetInstance[] = [];
  const spill: WidgetInstance[] = [];
  for (const inst of grownToMin) {
    const room = cols - inst.x;
    const narrowest = Math.max(Math.round(3 * cv.f), minCellsOf(inst.type).w);
    const fitted = inst.x + inst.w > cols && room >= narrowest ? { ...inst, w: room } : inst;
    (fitted.x + fitted.w <= cols && isFree(widgets, fitted) ? widgets : spill).push(fitted);
  }
  spill.sort((a, b) => a.y - b.y || a.x - b.x);
  for (const inst of spill) {
    const w = Math.max(minCellsOf(inst.type).w, Math.min(inst.w, cols));
    widgets.push({ ...inst, w, ...findFreeSpot(widgets, w, inst.h, cols) });
  }
  const t: DashboardTab = { id: uid('tab'), name, widgets };
  if (mode !== 'none') t.mode = mode;
  return t;
}

const D = (name: string, extra: Partial<TopicInfo> = {}) => ({ name, type: 'double' as const, writable: false, ...extra });
const B = (name: string) => ({ name, type: 'boolean' as const, writable: false });
const S = (name: string, extra: Partial<TopicInfo> = {}) => ({ name, type: 'string' as const, writable: false, ...extra });

// ------------------------------------------------------------------------------------------------ robot features

/**
 * Things a robot can send that have their own cards in the default layout.  Every robot gets the generic cards
 * (battery, alerts, OpMode control, robot log, telemetry, the field, the match timer, a graph, and the PID tuner); a
 * feature adds the cards that only make sense when the robot sends it.  The names are saved (layoutStore), so never
 * rename them.
 */
export type RobotFeature =
  | 'choosers'
  | 'camera'
  | 'shooterSpeed'
  | 'atSpeed'
  | 'range'
  | 'flywheel'
  | 'shotTable'
  | 'llValid'
  | 'llStatus'
  | 'llAngles'
  | 'limelight';

const ALL_FEATURES: readonly RobotFeature[] = [
  'choosers',
  'camera',
  'shooterSpeed',
  'atSpeed',
  'range',
  'flywheel',
  'shotTable',
  'llValid',
  'llStatus',
  'llAngles',
  'limelight',
];

type FeatureSet = ReadonlySet<RobotFeature>;

/** What the notes say a feature is ("this robot's shooter"); features with the same word are named once. */
const FEATURE_NOUN: Record<RobotFeature, string> = {
  choosers: 'auto choosers',
  camera: 'camera',
  shooterSpeed: 'shooter',
  atSpeed: 'shooter',
  range: 'shooter',
  flywheel: 'shooter',
  shotTable: 'shot table',
  llValid: 'Limelight',
  llStatus: 'Limelight',
  llAngles: 'Limelight',
  limelight: 'Limelight',
};

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);


/**
 * The features the robot sends now: its topics, its cameras (hello), and its tunables.  The topic names are the ones
 * the built-in shooter and Limelight widgets read by default, so a feature appears exactly when its cards would show
 * data.
 */
export function detectRobotFeatures(s: Pick<RobotStore, 'topics' | 'hello' | 'tunableById'> = useRobot.getState()): Set<RobotFeature> {
  const out = new Set<RobotFeature>();
  const t = s.topics;
  if (hasOwn(t, 'Shooter/VelocityTps')) out.add('shooterSpeed');
  if (hasOwn(t, 'Shooter/AtSpeed')) out.add('atSpeed');
  if (hasOwn(t, 'Shooter/RangeIn')) out.add('range');
  if (hasOwn(t, 'Limelight/valid')) out.add('llValid');
  if (hasOwn(t, 'Limelight/status')) out.add('llStatus');
  if (hasOwn(t, 'Limelight/tx')) out.add('llAngles');
  for (const name in t) {
    if (name.startsWith('Limelight/')) out.add('limelight');
    if (t[name]?.kind === 'chooser') out.add('choosers');
  }
  if ((s.hello?.cameras?.length ?? 0) > 0 || out.has('limelight')) out.add('camera');
  if (out.has('shooterSpeed') || hasFlywheelGains(s.tunableById)) out.add('flywheel');
  if (findShotTable(s.tunableById)) out.add('shotTable');
  return out;
}

/** Chooser topic names the robot announced (sorted). */
function chooserTopics(): string[] {
  const t = useRobot.getState().topics;
  return Object.keys(t)
    .filter((n) => t[n]?.kind === 'chooser')
    .sort();
}

/** "a", "a and b", "a, b, and c". */
function listWords(words: string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  if (words.length === 2) return `${words[0]} and ${words[1]}`;
  return `${words.slice(0, -1).join(', ')}, and ${words[words.length - 1]}`;
}

function featureNouns(features: Iterable<RobotFeature>): string[] {
  const set = new Set(features);
  const out: string[] = [];
  for (const f of ALL_FEATURES) if (set.has(f) && !out.includes(FEATURE_NOUN[f])) out.push(FEATURE_NOUN[f]);
  return out;
}

// ------------------------------------------------------------------------------------------------ default layout

interface DefaultTab {
  name: string;
  mode: TabMode;
  specs: Spec[];
}

/**
 * The tabs of the default layout for a set of robot features, in 64 px units.  With no features this is the generic
 * layout that fits any robot; each feature adds its cards and gives them the slots the generic cards had.  With
 * every feature (team 38063's robot) it is the shooter and Limelight layout the app had before it became generic.
 */
function defaultTabs(f: FeatureSet, cv: Canvas): DefaultTab[] {
  const { W, H } = cv;
  const half = (n: number) => Math.ceil(n / 2);
  const has = (k: RobotFeature) => f.has(k);

  // ---- cards that need a robot feature
  const choosers = (x: number, y: number, w: number, h: number): Spec => ({
    type: 'chooserGroup',
    x,
    y,
    w,
    h,
    title: 'Auto choices',
    // Every chooser the robot publishes (route, alliance, start side, and so on), whatever its name.
    config: { topics: null },
    feature: 'choosers',
    covers: chooserTopics(),
  });
  const shooterGraph = (x: number, y: number, w: number, h: number): Spec => ({
    type: 'graph',
    x,
    y,
    w,
    h,
    // The legend names the target and actual series.
    title: 'Shooter speed',
    topic: D('Shooter/VelocityTps', { meta: { units: 'ticks/s' } }),
    more: [D('Shooter/TargetTps', { meta: { units: 'ticks/s' } })],
    feature: 'shooterSpeed',
    covers: ['Shooter/VelocityTps', 'Shooter/TargetTps'],
  });
  const hasTarget = (x: number, y: number, w: number, h: number): Spec => ({
    type: 'boolean-box',
    x,
    y,
    w,
    h,
    title: 'Has target',
    topic: B('Limelight/valid'),
    config: { trueText: 'TARGET', falseText: 'NO TARGET' },
    feature: 'llValid',
    covers: ['Limelight/valid'],
  });
  const atSpeed = (x: number, y: number, w: number, h: number): Spec => ({
    type: 'boolean-box',
    x,
    y,
    w,
    h,
    title: 'At speed',
    topic: B('Shooter/AtSpeed'),
    config: { trueText: 'AT SPEED', falseText: 'NOT READY' },
    feature: 'atSpeed',
    covers: ['Shooter/AtSpeed'],
  });
  const llStatus = (x: number, y: number, w: number, h: number): Spec => ({
    type: 'value',
    x,
    y,
    w,
    h,
    title: 'Limelight',
    topic: S('Limelight/status'),
    feature: 'llStatus',
    covers: ['Limelight/status'],
  });
  const range = (x: number, y: number, w: number, h: number): Spec => ({
    type: 'value',
    x,
    y,
    w,
    h,
    title: 'Range (in)',
    topic: D('Shooter/RangeIn', { meta: { units: 'in' } }),
    feature: 'range',
    covers: ['Shooter/RangeIn'],
  });
  const llAngles = (x: number, y: number, w: number, h: number): Spec => ({
    type: 'graph',
    x,
    y,
    w,
    h,
    title: 'Limelight tx / ty',
    topic: D('Limelight/tx'),
    more: [D('Limelight/ty')],
    feature: 'llAngles',
    covers: ['Limelight/tx', 'Limelight/ty'],
  });
  const camera = (x: number, y: number, w: number, h: number): Spec => ({ type: 'camera', x, y, w, h, title: 'Camera', feature: 'camera' });
  const flywheelTuner = (x: number, y: number, w: number, h: number): Spec => ({ type: 'flywheelTuner', x, y, w, h, title: 'Flywheel tuner', feature: 'flywheel' });
  const limelight = (x: number, y: number, w: number, h: number): Spec => ({ type: 'limelight', x, y, w, h, title: 'Limelight', feature: 'limelight' });
  const shotTable = (x: number, y: number, w: number, h: number): Spec => ({ type: 'shotTable', x, y, w, h, title: 'Shot table', feature: 'shotTable' });

  // ---- generic cards
  const card =
    (type: string, title: string) =>
    (x: number, y: number, w: number, h: number): Spec => ({ type, x, y, w, h, title });
  const battery = card('battery', 'Battery');
  const alerts = card('alerts', 'Alerts');
  const opMode = card('opmode-control', 'OpMode');
  const log = card('log', 'Robot log');
  const telemetry = card('telemetry', 'Telemetry');
  const field = card('field', 'Field');
  const timer = card('match-timer', 'Match time');
  // No topic yet: the card asks for one ("Choose topic"), and topics dropped on it become lines.
  const graph = card('graph', 'Graph');
  // Unbound: the tuner asks for a setpoint and a measurement topic (an arm, a lift, a drive, or a flywheel).
  const pidTuner = card('pidTuner', 'PID tuner');

  // ---- Setup (shown while no OpMode runs: before a match and between tests)
  // Three columns: status (battery, the target, alerts), choices and the OpMode card, and the field.
  const sA = W >= 17 ? 4 : 3;
  const sField = Math.min(W - sA - (W >= 17 ? 5 : 4), H + 1); // the field is square: no wider than it is tall
  const sB = W - sA - sField;
  const sFieldH = Math.min(H, sField + 1);
  const sTop = has('choosers') ? 4 : 0; // rows above the OpMode card
  // The OpMode card needs 3 rows (select, INIT / START / STOP, state); the rest of its column shows the robot log.
  const sOp = has('choosers') && H - 7 < 2 ? H - 4 : 3;
  const sStatus = has('llValid') ? 4 : 2;
  const setup: Spec[] = [
    battery(0, 0, sA, 2),
    ...(has('llValid') ? [hasTarget(0, 2, sA, 2)] : []),
    alerts(0, sStatus, sA, H - sStatus),
    ...(has('choosers') ? [choosers(sA, 0, sB, 4)] : []),
    opMode(sA, sTop, sB, sOp),
    ...(H - sTop - sOp >= 2 ? [log(sA, sTop + sOp, sB, H - sTop - sOp)] : []),
    field(sA + sB, 0, sField, H - sFieldH >= 2 ? sFieldH : H),
    ...(H - sFieldH >= 2 ? [telemetry(sA + sB, sFieldH, sField, H - sFieldH)] : []),
  ];

  // ---- Autonomous
  // Three columns: the field over the battery, the choices over the OpMode card, and the match timer over the camera
  // and telemetry.  Without a camera, telemetry fills the right column.
  const aMid = 4;
  const aField = W >= 17 ? Math.min(9, Math.max(6, H - 2)) : W >= 15 ? 6 : W >= 13 ? 5 : 4;
  const aRight = W - aField - aMid;
  const aTall = H >= 10;
  const aFieldH = Math.min(H - 2, aField + 1);
  const aUnder = H - 2 - aFieldH; // rows between the field and the battery
  const aCam = has('camera');
  // Telemetry sits in the right column when there is room; otherwise under the field, or below the window.
  const aTeleRight = !aCam || aTall;
  const aUnderCard = aUnder >= 2 ? (aTeleRight ? log : telemetry) : null;
  const aTop = has('choosers') ? 4 : 0;
  const aOp = has('choosers') && H - 7 < 2 ? H - 4 : 3; // the OpMode card is sized to its content; alerts fill the rest
  const auto: Spec[] = [
    field(0, 0, aField, aUnderCard || aTall ? aFieldH : H - 2),
    ...(aUnderCard ? [aUnderCard(0, aFieldH, aField, aUnder)] : []),
    battery(0, aTall && aUnder < 2 ? aFieldH : H - 2, aField, aTall && aUnder < 2 ? H - aFieldH : 2),
    ...(has('choosers') ? [choosers(aField, 0, aMid, 4)] : []),
    opMode(aField, aTop, aMid, aOp),
    ...(H - aTop - aOp >= 2 ? [alerts(aField, aTop + aOp, aMid, H - aTop - aOp)] : []),
    timer(aField + aMid, 0, aRight, 3),
    ...(aCam ? [camera(aField + aMid, 3, aRight, aTall ? 4 : H - 3)] : []),
    !aCam
      ? telemetry(aField + aMid, 3, aRight, H - 3)
      : aTall
        ? telemetry(aField + aMid, 7, aRight, H - 7)
        : aUnderCard
          ? null
          : telemetry(0, H, W, 4),
  ].filter((s): s is Spec => !!s);

  // ---- TeleOp
  // Left: the match timer over the robot's ready lights (or alerts).  Middle: the shooter graph, or telemetry, with
  // the Limelight status and the range under it.  Right: the camera, telemetry (or the robot log), and the battery.
  const tLeft = W >= 16 ? 4 : 3;
  const tRight = W >= 19 ? 6 : W >= 16 ? 5 : 4;
  const tMid = W - tLeft - tRight;
  const t1 = Math.ceil(H / 3); // the left column splits the height in three
  const t2 = Math.ceil((H - t1) / 2);
  const t3 = H - t1 - t2;
  const tCam = Math.min(5, Math.max(3, Math.round(H * 0.4)));
  const lights = [has('atSpeed') ? atSpeed : null, has('llValid') ? hasTarget : null].filter((c): c is NonNullable<typeof c> => !!c);
  const tGraph = has('shooterSpeed');
  const tValues = [has('llStatus') ? llStatus : null, has('range') ? range : null].filter((c): c is NonNullable<typeof c> => !!c);
  const tMainH = tValues.length ? H - 2 : H;
  const tRightTop = has('camera') ? tCam : 0;
  const teleop: Spec[] = [
    timer(0, 0, tLeft, t1),
    ...(lights.length === 0
      ? [alerts(0, t1, tLeft, H - t1)]
      : lights.length === 1
        ? [lights[0](0, t1, tLeft, t2), alerts(0, t1 + t2, tLeft, t3)]
        : [lights[0](0, t1, tLeft, t2), lights[1](0, t1 + t2, tLeft, t3)]),
    tGraph ? shooterGraph(tLeft, 0, tMid, tMainH) : telemetry(tLeft, 0, tMid, tMainH),
    ...(tValues.length === 2
      ? [tValues[0](tLeft, H - 2, half(tMid), 2), tValues[1](tLeft + half(tMid), H - 2, tMid - half(tMid), 2)]
      : tValues.length === 1
        ? [tValues[0](tLeft, H - 2, tMid, 2)]
        : []),
    ...(has('camera') ? [camera(tLeft + tMid, 0, tRight, tCam)] : []),
    (tGraph ? telemetry : log)(tLeft + tMid, tRightTop, tRight, H - tRightTop - 2),
    battery(tLeft + tMid, H - 2, tRight, 2),
  ];

  // ---- Testing
  // OpMode control, the battery, and the log; telemetry; and graphs (the shooter and Limelight ones when the robot sends
  // them, otherwise one graph that asks for its topics).
  const xLeft = W >= 17 ? 5 : 4;
  const xTele = W >= 17 ? 6 : 4;
  const xGraph = W - xLeft - xTele;
  const xGraphs = [has('shooterSpeed') ? shooterGraph : null, has('llAngles') ? llAngles : null].filter((c): c is NonNullable<typeof c> => !!c);
  if (!xGraphs.length) xGraphs.push(graph);
  const testing: Spec[] = [
    opMode(0, 0, xLeft, 3),
    battery(0, 3, xLeft, 2),
    log(0, 5, xLeft, H - 5),
    telemetry(xLeft, 0, xTele, H),
    ...(xGraphs.length === 2
      ? [xGraphs[0](xLeft + xTele, 0, xGraph, half(H)), xGraphs[1](xLeft + xTele, half(H), xGraph, H - half(H))]
      : [xGraphs[0](xLeft + xTele, 0, xGraph, H)]),
  ];

  // ---- Tuning
  // The tuners and the shot table each need about 9 columns to show their two halves side by side, so this tab is
  // taller than the window on a small laptop.  The generic tab is the PID tuner (any setpoint and measurement),
  // telemetry, and a graph; a robot with a flywheel gets the flywheel tuner instead of the PID tuner.
  const uSide = W - 9;
  let tuning: Spec[];
  if (uSide < 3) {
    // Too narrow for a 3-column side column (11 columns: a small window at 125 % UI scale): the same cards go under
    // the tuner, one per row, across the grid.
    const full = has('flywheel') && has('shotTable') && has('limelight') && has('atSpeed');
    const graphToo = !full && (!(has('atSpeed') && has('limelight')) || !has('shotTable'));
    const rows: [(x: number, y: number, w: number, h: number) => Spec, number][] = [[has('flywheel') ? flywheelTuner : pidTuner, 7]];
    if (has('atSpeed')) rows.push([atSpeed, 2]);
    if (has('limelight')) rows.push([limelight, 5]);
    if (has('shotTable')) rows.push([shotTable, 7]);
    rows.push([telemetry, 5]);
    if (graphToo) rows.push([graph, 4]);
    let y = 0;
    tuning = rows.map(([make, h]) => {
      const spec = make(0, y, W, h);
      y += h;
      return spec;
    });
  } else if (has('flywheel') && has('shotTable') && has('limelight') && has('atSpeed')) {
    tuning =
      W >= 18
        ? [
            flywheelTuner(0, 0, 9, 6),
            limelight(0, 6, 5, 5),
            atSpeed(5, 6, 4, 2),
            telemetry(5, 8, 4, 3),
            shotTable(9, 0, uSide, 11),
          ]
        : [flywheelTuner(0, 0, 9, 7), atSpeed(9, 0, uSide, 2), limelight(9, 2, uSide, 5), shotTable(0, 7, 9, 7), telemetry(9, 7, uSide, 7)];
  } else {
    tuning = [(has('flywheel') ? flywheelTuner : pidTuner)(0, 0, 9, 7)];
    // Beside the tuner: at speed, the Limelight, and telemetry in what is left of its 7 rows.
    let y = 0;
    if (has('atSpeed')) {
      tuning.push(atSpeed(9, y, uSide, 2));
      y += 2;
    }
    if (has('limelight')) {
      tuning.push(limelight(9, y, uSide, 5));
      y += 5;
    }
    const teleBeside = 7 - y >= 2;
    if (teleBeside) tuning.push(telemetry(9, y, uSide, 7 - y));
    if (has('shotTable')) tuning.push(shotTable(0, 7, 9, 7), (teleBeside ? graph : telemetry)(9, 7, uSide, 7));
    else if (teleBeside) tuning.push(graph(0, 7, W, 4));
    else tuning.push(graph(0, 7, 9, 4), telemetry(9, 7, uSide, 4));
  }

  return [
    { name: 'Setup', mode: 'disabled', specs: setup },
    { name: 'Autonomous', mode: 'auto', specs: auto },
    { name: 'TeleOp', mode: 'teleop', specs: teleop },
    { name: 'Testing', mode: 'testing', specs: testing },
    { name: 'Tuning', mode: 'none', specs: tuning },
  ];
}

function buildDefaultLayout(f: FeatureSet, cv: Canvas): DashboardLayout {
  return { version: 1, tabs: defaultTabs(f, cv).map((t) => tab(t.name, t.mode, t.specs, cv)) };
}

/**
 * The layout used on first start (and by "Reset to the default layout"): Setup, Autonomous, TeleOp, Testing, Tuning.
 * Its cards fit any robot; `features` (by default what the connected robot sends now) adds the cards for a shooter,
 * a Limelight, a camera, auto choosers, and a shot table.  Cards for features the robot sends later are added by
 * adaptLayoutToRobot().
 *
 * It is drawn for the grid the user can see: on the first start the side panel opens only in a window at least
 * 1600 px wide, so a 1024 x 640 window gets about 14 x 7 cells (11 x 7 at 125 % UI scale), a 1366 x 768 laptop
 * 17 x 8, and a 1920 x 1080 screen 20 x 11 (beside the panel).  Every tab fits that grid without sideways scrolling
 * (Tuning is taller on purpose; on a grid narrower than 11 columns the cards that do not fit move below the others),
 * and fitDefaultLayoutToView() draws it again while it is untouched if the grid on screen gets narrower or wider.
 * Cards have a 36 px title bar and 12 px of padding, so nothing is shorter than 2 rows and single values are at least
 * 3 x 2; titles are short enough to show in full on their cards.
 *
 * The result is remembered as the generated layout of the current layout name, so it counts as untouched until the
 * user changes it.
 */
export function makeDefaultLayout(features?: Iterable<RobotFeature>): DashboardLayout {
  const r = useRobot.getState();
  const f = new Set<RobotFeature>(features ?? (r.source === 'live' ? detectRobotFeatures(r) : []));
  const layout = buildDefaultLayout(f, canvasFor());
  writeLayoutAutoRecord(useLayout.getState().name, { sig: layoutSignature(layout), features: Array.from(f) });
  return layout;
}

/**
 * The side panel is open.  It is opened for a moment (to drag a topic in, or add a widget), so opening and closing it
 * does not draw the default again (the cards would shuffle back and forth); while it is open beside the grid the grid
 * scrolls if the window is too small for both.
 */
function sidePanelOpen(): boolean {
  try {
    return localStorage.getItem(SIDE_PANEL_VISIBLE_KEY) === '1';
  } catch {
    return false; // storage blocked: the panel state is unknown, so the grid on screen counts
  }
}

/** Columns a layout spans: the widest tab (a tab can be taller than the window, never wider). */
function layoutCols(layout: DashboardLayout): number {
  return layout.tabs.reduce((m, t) => t.widgets.reduce((n, w) => Math.max(n, w.x + w.w), m), 0);
}

/** Where the cards are: type, title, and cell rectangle per tab (ids and settings left out). */
function layoutShape(layout: DashboardLayout): string {
  return JSON.stringify(layout.tabs.map((t) => [t.name, t.widgets.map((w) => [w.type, w.title, w.x, w.y, w.w, w.h])]));
}

/**
 * `next` with the tab ids and widget instances of `prev` where they match (same tab name; same type and title, in
 * order), so the open tab stays open and the cards glide to their new cells instead of being made again (a graph
 * keeps its history, a widget its own settings).
 */
function keepIdentities(prev: DashboardLayout, next: DashboardLayout): DashboardLayout {
  return {
    ...next,
    tabs: next.tabs.map((t) => {
      const old = prev.tabs.find((o) => o.name === t.name);
      if (!old) return t;
      const unused = old.widgets.slice();
      const widgets = t.widgets.map((w) => {
        const i = unused.findIndex((o) => o.type === w.type && o.title === w.title);
        if (i < 0) return w;
        const [o] = unused.splice(i, 1);
        return { ...o, x: w.x, y: w.y, w: w.w, h: w.h };
      });
      return { ...t, id: old.id, widgets };
    }),
  };
}

/**
 * Keeps the generated default layout drawn for the grid on screen.  The default is drawn for the grid the user can
 * see when it is made; while it is untouched it follows that grid: a smaller window or a larger UI scale (or a
 * first-start estimate that was a little off) draws it again narrower, so it never scrolls sideways, and a larger
 * window draws it again wider.  Opening the side panel does not count (see sidePanelOpen), and a
 * layout the user changed, or locked, is never touched.  Not an undo step: the user did not change it.
 */
export function fitDefaultLayoutToView() {
  const l = useLayout.getState();
  if (!l.loaded || !l.layout.tabs.length || l.locked) return;
  const seen = getVisibleSize();
  if (!seen.measured || sidePanelOpen()) return;
  const rec = readLayoutAutoRecord(l.name);
  if (!rec?.sig || rec.sig !== layoutSignature(l.layout)) return;
  const features = new Set<RobotFeature>(rec.features.filter((x): x is RobotFeature => (ALL_FEATURES as readonly string[]).includes(x)));
  const drawn = buildDefaultLayout(features, canvasFor());
  if (layoutShape(drawn) === layoutShape(l.layout)) return;
  const width = layoutCols(l.layout);
  // Only the width counts: a tab may be taller than the grid, never wider.  A change of height alone (a window made
  // taller, the replay bar or a horizontal scrollbar coming and going) leaves the cards where they are.
  if (layoutCols(drawn) === width && width <= seen.cols) return;
  // Never trade a layout that fits for one that does not.
  if (layoutCols(drawn) > seen.cols && layoutCols(drawn) >= width) return;
  const next = keepIdentities(l.layout, drawn);
  commit(() => next, { undo: false });
  writeLayoutAutoRecord(l.name, { sig: layoutSignature(next), features: rec.features });
}

let fitTimer: number | null = null;

/** Runs fitDefaultLayoutToView() once the grid's size settles (a window resize reports many sizes). */
export function scheduleDefaultLayoutFit(delayMs = 250) {
  if (fitTimer != null) window.clearTimeout(fitTimer);
  fitTimer = window.setTimeout(() => {
    fitTimer = null;
    try {
      fitDefaultLayoutToView();
    } catch {
      /* fitting the default is a convenience; never let it break the grid */
    }
  }, delayMs);
}

// ------------------------------------------------------------------------------------------------ adapting to the robot

function widgetSig(w: WidgetInstance): unknown[] {
  return [w.id, w.type, w.title, w.x, w.y, w.w, w.h, widgetTopics(w), (w.children ?? []).map(widgetSig)];
}

/**
 * What the user can change about a layout: tabs, their modes, and each widget's type, title, place, size, and topics.
 * Settings a widget keeps for itself (a paused graph, a hidden series) do not count.
 */
export function layoutSignature(layout: DashboardLayout): string {
  return JSON.stringify(layout.tabs.map((t) => [t.name, t.mode ?? '', t.widgets.map(widgetSig)]));
}

/** Topics a layout shows anywhere, and the widget types it has (a chooser group with no list shows every chooser). */
function layoutContents(layout: DashboardLayout): { topics: Set<string>; types: Set<string> } {
  const topics = new Set<string>();
  const types = new Set<string>();
  const visit = (w: WidgetInstance) => {
    types.add(w.type);
    for (const n of widgetTopics(w)) topics.add(n);
    if (w.type === 'chooserGroup') {
      const list = (w.config as { topics?: unknown }).topics;
      if (!Array.isArray(list) || !list.length) for (const n of chooserTopics()) topics.add(n);
      else for (const n of list) if (typeof n === 'string') topics.add(n);
    }
    w.children?.forEach(visit);
  };
  for (const t of layout.tabs) t.widgets.forEach(visit);
  return { topics, types };
}

interface Addition {
  /** Index of the tab to add to, or -1 for a new tab named `tabName`. */
  tabIndex: number;
  tabName: string;
  mode: TabMode;
  widget: WidgetInstance;
}

/**
 * The cards of `fresh` features that the layout does not show yet, placed in free cells of the matching tabs (the tab
 * that follows the same robot mode, or the tab with the same name; a new tab when there is none).
 */
function missingCards(layout: DashboardLayout, fresh: FeatureSet, all: FeatureSet): Addition[] {
  const cv = canvasFor();
  const { topics, types } = layoutContents(layout);
  const out: Addition[] = [];
  const placed = new Map<string, WidgetInstance[]>();
  for (const dt of defaultTabs(all, cv)) {
    let tabIndex = dt.mode !== 'none' ? layout.tabs.findIndex((t) => t.mode === dt.mode) : -1;
    if (tabIndex < 0) tabIndex = layout.tabs.findIndex((t) => t.name.trim().toLowerCase() === dt.name.toLowerCase());
    const key = tabIndex >= 0 ? `#${tabIndex}` : dt.name;
    for (const spec of dt.specs) {
      if (!spec.feature || !fresh.has(spec.feature)) continue;
      const shown = spec.covers?.length ? spec.covers.every((n) => topics.has(n)) : types.has(spec.type);
      if (shown) continue;
      const others = placed.get(key) ?? (tabIndex >= 0 ? layout.tabs[tabIndex].widgets.slice() : []);
      const inst = placeSpec(spec, cv);
      // Alone in free space, a card gets at least its smallest useful size.
      const min = minCellsOf(inst.type);
      inst.w = Math.max(inst.w, min.w);
      inst.h = Math.max(inst.h, min.h);
      const spot = findFreeSpot(others, inst.w, inst.h, getVisibleCols());
      const widget = { ...inst, ...spot };
      placed.set(key, [...others, widget]);
      out.push({ tabIndex, tabName: dt.name, mode: dt.mode, widget });
    }
  }
  return out;
}

/** Adds the cards in one undo step. */
function addCards(additions: Addition[]) {
  commit((l) => {
    const tabs = l.tabs.slice();
    const created = new Map<string, number>();
    for (const a of additions) {
      let i = a.tabIndex;
      if (i < 0) {
        i = created.get(a.tabName) ?? -1;
        if (i < 0) {
          const t: DashboardTab = { id: uid('tab'), name: a.tabName, widgets: [] };
          // A new tab follows the robot only when no other tab does already.
          if (a.mode !== 'none' && !tabs.some((x) => x.mode === a.mode)) t.mode = a.mode;
          tabs.push(t);
          i = tabs.length - 1;
          created.set(a.tabName, i);
        }
      }
      tabs[i] = { ...tabs[i], widgets: [...tabs[i].widgets, a.widget] };
    }
    return { ...l, tabs };
  });
}

/**
 * Called (debounced) when the robot's topics, cameras, or tunables change.  When the robot sends a feature the
 * layout has no cards for yet:
 *   - the layout is still exactly as the generator made it (and unlocked): it is made again with the new feature,
 *     which only adds cards (they take over slots of generic cards; nothing the user made is lost; Ctrl+Z undoes it);
 *   - otherwise a note offers to add the missing cards to free cells of the matching tabs.
 * Each feature is handled once per layout, so the note never comes back for it.  Cards are never removed because a
 * robot does not send something: many robots publish their mechanism topics only while an OpMode runs.
 */
export function adaptLayoutToRobot() {
  const r = useRobot.getState();
  const l = useLayout.getState();
  // Wait for the robot's full topic list, so one connect makes one change (not one per announcement).
  if (!l.loaded || !l.layout.tabs.length || r.source !== 'live' || r.status !== 'connected' || !r.topicsListed) return;
  const found = detectRobotFeatures(r);
  if (!found.size) return;
  const rec = readLayoutAutoRecord(l.name);
  const known = new Set<RobotFeature>((rec?.features ?? []).filter((x): x is RobotFeature => (ALL_FEATURES as readonly string[]).includes(x)));
  const fresh = new Set<RobotFeature>(Array.from(found).filter((x) => !known.has(x)));
  if (!fresh.size) return;
  const all = new Set<RobotFeature>([...known, ...found]);
  const nouns = listWords(featureNouns(fresh));

  if (rec?.sig && !l.locked && rec.sig === layoutSignature(l.layout)) {
    const next = buildDefaultLayout(all, canvasFor());
    // Keep the tab ids, so the open tab stays open.
    next.tabs = next.tabs.map((t) => {
      const old = l.layout.tabs.find((o) => o.name === t.name);
      return old ? { ...t, id: old.id } : t;
    });
    commit(() => next);
    writeLayoutAutoRecord(l.name, { sig: layoutSignature(next), features: Array.from(all) });
    notify(`The dashboard now has cards for this robot's ${nouns}. Ctrl+Z undoes it.`, 'ok', { title: 'Cards added', timeoutMs: 8000 });
    return;
  }

  // The user's own layout: offer the cards once, and change nothing until they accept.
  writeLayoutAutoRecord(l.name, { sig: rec?.sig ?? null, features: Array.from(all) });
  const count = missingCards(l.layout, fresh, all).length;
  if (!count) return;
  notify(`This robot sends data for its ${nouns}. Add ${count === 1 ? 'a card' : `${count} cards`} for ${count === 1 ? 'it' : 'them'} to free space on your tabs?`, 'info', {
    title: 'Cards for this robot',
    action: {
      label: count === 1 ? 'Add card' : 'Add cards',
      // An explicit yes: it adds the cards even when the layout is locked (the lock only stops accidental changes).
      onClick: () => {
        const now = useLayout.getState().layout;
        const additions = missingCards(now, fresh, new Set<RobotFeature>([...all, ...detectRobotFeatures()]));
        if (!additions.length) {
          notify('Your tabs already show these values.', 'info', { timeoutMs: 3000 });
          return;
        }
        addCards(additions);
        notify(`Added ${additions.length === 1 ? 'a card' : `${additions.length} cards`}. Ctrl+Z undoes it.`, 'ok', { timeoutMs: 4000 });
      },
    },
  });
}

let adaptTimer: number | null = null;

/** Runs adaptLayoutToRobot() once things settle (topics arrive in bursts when an OpMode starts). */
export function scheduleLayoutAdaptation(delayMs = 800) {
  if (adaptTimer != null) window.clearTimeout(adaptTimer);
  adaptTimer = window.setTimeout(() => {
    adaptTimer = null;
    try {
      adaptLayoutToRobot();
    } catch {
      /* never let a layout suggestion break the robot event handling */
    }
  }, delayMs);
}
