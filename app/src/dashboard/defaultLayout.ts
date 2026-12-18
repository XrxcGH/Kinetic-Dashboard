// The generated default layout (Setup, Autonomous, TeleOp, Testing, Tuning) drawn for the grid on screen, the robot
// features that add cards to it, keeping it fitted to the view while it is untouched, and adding cards when the robot
// sends more.  widgetFactory re-exports everything here.
//
// Generation 2 (DEFAULT-TABS-SPEC): Setup, Autonomous, TeleOp, and Testing are data (defaultTabDefs.ts) packed for the
// canvas by packTab() (layoutPack.ts); their cards find their data by role, so they are the same for every robot.
// Only Tuning is still feature-driven.  Which layouts may be redrawn is decided by layoutRevAction() (layoutRev.ts):
// only the untouched current default, never a layout the user changed or one an older generation drew.
//
// Item 7a A2b (MECHANISM-TOOLS-SPEC §4.6.1): the Testing tab also gets a graph (the mechanismResponse preset,
// graphPresets.ts) for each mechanism group after the first, under the slot cards: the "Target vs. actual" card shows
// the first group.  The groups are recorded with the robot features ('mechanism:<group>', MechanismFeature), so the
// layout is the same for the same record, and adaptLayoutToRobot() adds a group's graph when the robot sends it.
import { roleGroups, type TopicInfo } from '@shared/protocol';
import { useRobot, type RobotStore } from '../robot/store';
import { widgetDef } from './registry';
import type { DashboardLayout, DashboardTab, TabMode, WidgetInstance } from './types';
import {
  GAP,
  SIDE_PANEL_DEFAULT,
  SIDE_PANEL_VISIBLE_KEY,
  SIDE_PANEL_WIDTH_KEY,
  clampPanelWidth,
  closeSidePanelForLoadedLayout,
  commit,
  findFreeSpot,
  fitToMinSizes,
  getGridSize,
  getVisibleCols,
  getVisibleSize,
  isFree,
  minCellsOf,
  patchLayoutAutoRecord,
  readLayoutAutoRecord,
  sidePanelStartsOpen,
  uid,
  useLayout,
} from './layoutStore';
import { makeInstance, topicInfoFor, widgetTopics } from './widgetFactory';
import { leafName } from '../lib/format';
import { NAV_COLLAPSED_KEY, readLS } from '../lib/storage';
import { listText } from '../lib/text';
import { cssZoomFactor } from '../lib/uiScale';
import { notify } from '../components/toast';
import { shortcutLabel } from '../lib/platform';
import { findShotTable, hasFlywheelGains } from '../robot/discover';
import { resolveRoles, type RoleBind } from './roleBind';
import { packTab, type TabDef } from './layoutPack';
import { CARD_MIN, DEFAULT_TAB_DEFS } from './defaultTabDefs';
import { presetCard, presetKeyLine, responseGroups } from '../widgets/basic/graphPresets';
import { DEFAULT_LAYOUT_GEN, layoutRevAction, loadedUntouched, type LayoutOrigin } from './layoutRev';
import { ALL_FEATURES, knownFeatures, topicFeatures, type RobotFeature } from './robotFeatures';

export { DEFAULT_LAYOUT_GEN, layoutRevAction } from './layoutRev';
export type { LayoutRevAction } from './layoutRev';
export { topicFeatures, type RobotFeature } from './robotFeatures';

/**
 * A mechanism group with its own graph in the Testing tab ('mechanism:Lift').  It is saved in the layout's generation
 * record next to the robot features (an older app version ignores it), so it is offered once and drawn the same way
 * every time.
 */
export type MechanismFeature = `mechanism:${string}`;
/** What the default layout is drawn for: robot features and mechanism groups. */
export type LayoutFeature = RobotFeature | MechanismFeature;

const MECH_PREFIX = 'mechanism:';

export function isMechanismFeature(x: unknown): x is MechanismFeature {
  return typeof x === 'string' && x.startsWith(MECH_PREFIX) && x.slice(MECH_PREFIX.length).trim() !== '';
}

function mechanismFeature(group: string): MechanismFeature {
  return `${MECH_PREFIX}${group}`;
}

/** The saved names this app version can draw: known robot features and mechanism groups (others are dropped). */
export function layoutFeatures(names: Iterable<unknown>): Set<LayoutFeature> {
  const list = Array.from(names);
  const out = new Set<LayoutFeature>(knownFeatures(list));
  for (const n of list) if (isMechanismFeature(n)) out.add(n);
  return out;
}

/** The mechanism groups among `features`, sorted (case ignored), each once. */
function featureGroups(features: Iterable<LayoutFeature>): string[] {
  const seen = new Map<string, string>();
  for (const f of features) {
    if (!isMechanismFeature(f)) continue;
    const g = f.slice(MECH_PREFIX.length).trim();
    if (!seen.has(g.toLowerCase())) seen.set(g.toLowerCase(), g);
  }
  return [...seen.values()].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0));
}

/**
 * The response groups (a setpoint and a measured topic, graphPresets.responseGroups) that need their own Testing
 * graph: all but the group the Testing tab's "Target vs. actual" card shows (its measured line binds the first group
 * with a measured topic, roleBind '$first').
 */
export function extraMechanismGroups(topics: Record<string, TopicInfo>): string[] {
  const first = roleGroups(topics, ['measured'])[0]?.toLowerCase();
  return responseGroups(topics).filter((g) => g.toLowerCase() !== first);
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
  /** The robot feature or mechanism group this card is for (absent for the generic cards every layout has). */
  feature?: LayoutFeature;
  /** Topics the card shows: a layout that already shows all of them does not need the card again. */
  covers?: string[];
  /** The slot of a packed default tab (saved as `config.slot`, for "Use automatic" and coverage). */
  slot?: string;
  /** Role binds (saved as `config.roles`): the bound keys stay empty and the card finds its data by role. */
  roles?: RoleBind[];
  /**
   * Placed after the tab's other cards, under all of them (the Testing tab's mechanism graphs): the other cards are
   * arranged exactly as without it, at every grid size.
   */
  after?: boolean;
}

function build(spec: Spec): WidgetInstance {
  const def = widgetDef(spec.type);
  const topic = spec.topic ? topicInfoFor(spec.topic.name, spec.topic) : undefined;
  if (!def) {
    // Widget type not registered (yet): keep the slot; the frame shows a friendly placeholder.
    const inst: WidgetInstance = {
      id: uid(),
      type: spec.type,
      title: spec.title ?? (topic ? leafName(topic.name) : spec.type),
      x: spec.x,
      y: spec.y,
      w: spec.w,
      h: spec.h,
      config: { ...(topic ? { topic: topic.name } : {}), ...(spec.config ?? {}) },
    };
    withSlot(inst, spec);
    return inst;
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
  withSlot(inst, spec);
  return inst;
}

/** Writes a spec's slot and role binds into the card's config (its own binds replace any the widget made itself). */
function withSlot(inst: WidgetInstance, spec: Spec) {
  if (spec.slot) inst.config = { ...inst.config, slot: spec.slot };
  if (spec.roles?.length) inst.config = { ...inst.config, roles: spec.roles.map((r) => ({ ...r })) };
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

/**
 * The app chrome above and below the Dashboard grid, in CSS px: what canvasFor() takes from the window height before
 * the grid has been on screen.  Each value names the CSS that sets it; change them together.  Item 5's golden layout
 * generator imports these, so a chrome change moves the goldens with it.
 */
export const DASH_CHROME = {
  /** The app's title bar: --titlebar-h (brand.css; the title bar writes the measured height, 42.2 px at 90 %). */
  titlebar: 40,
  /** The rule under the title bar: .app-body border-top (theme.css). */
  divider: 1,
  /** The connection bar: --bar-h. */
  connbar: 48,
  /** The status bar: --status-h. */
  statusbar: 28,
  /** The Dashboard's tab strip: .dash-strip min-height (dashboard.css), 40 in windows up to 700 px tall. */
  tabstrip: 44,
  tabstripShort: 40,
  /** .dash-body padding, top plus bottom: 8 + 10, or 6 + 8 in windows up to 700 px tall. */
  pad: 18,
  padShort: 14,
  /** .dash-canvas border, top plus bottom. */
  border: 2,
  /** The height (CSS px) at and below which the short values apply: dashboard.css @media (max-height: 700px). */
  shortMaxHeight: 700,
} as const;

/**
 * The title bar's height on this page (CSS px): the measured --titlebar-offset the title bar writes on <html> (its
 * height, or 0 while it is hidden in full screen), else --titlebar-h, else DASH_CHROME.titlebar.
 */
function titlebarHeight(): number {
  try {
    const cs = getComputedStyle(document.documentElement);
    for (const name of ['--titlebar-offset', '--titlebar-h']) {
      const v = parseFloat(cs.getPropertyValue(name));
      if (Number.isFinite(v) && v >= 0) return v;
    }
  } catch {
    /* no document (tests): the default */
  }
  return DASH_CHROME.titlebar;
}

/**
 * The height (CSS px) of everything in the window that is not the Dashboard grid: the title bar and its rule, the
 * connection bar, and the status bar, and the Dashboard's tab strip, padding, and border.  `short` is the
 * max-height 700 px media query.
 */
export function dashChromeHeight(short: boolean, titlebar: number = DASH_CHROME.titlebar): number {
  return (
    titlebar +
    DASH_CHROME.divider +
    DASH_CHROME.connbar +
    DASH_CHROME.statusbar +
    (short ? DASH_CHROME.tabstripShort : DASH_CHROME.tabstrip) +
    (short ? DASH_CHROME.padShort : DASH_CHROME.pad) +
    DASH_CHROME.border
  );
}

function readNumber(key: string, fallback: number): number {
  const v = parseFloat(readLS(key) ?? '');
  return Number.isFinite(v) ? v : fallback;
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
    const navCollapsed = vw < 1200 || readLS(NAV_COLLAPSED_KEY) === '1';
    // The same answer the Dashboard page uses for the panel (on the first start it opens only in a wide window).
    const panelOpen = sidePanelStartsOpen();
    const panelW = clampPanelWidth(readNumber(SIDE_PANEL_WIDTH_KEY, SIDE_PANEL_DEFAULT));
    // At 860 px and below the panel sits under the grid (44% of the height) instead of beside it.
    const stacked = vw <= 860;
    const panelSide = panelOpen && !stacked ? panelW + 10 : 0;
    // Left navigation, the dashboard body's side padding (20), the canvas border (2), the grid's scrollbar gutter (12).
    cols = Math.floor((vw - (navCollapsed ? 64 : 224) - panelSide - 20 - 2 - 12 - GAP) / cell);
    // The title bar, connection bar, and status bar, and the Dashboard's tab strip, padding, and border (DASH_CHROME;
    // the strip and padding are shorter in windows up to 700 px tall).
    // The media query sees the window's own height (in a browser, before the CSS zoom).
    let h = vh - dashChromeHeight(window.innerHeight <= DASH_CHROME.shortMaxHeight, titlebarHeight()) - GAP;
    if (panelOpen && stacked) h *= 0.56;
    rows = Math.floor(h / cell);
  }
  const units = (n: number) => Math.floor((n * cell) / 64);
  // The tabs fill W x H whole units, so a strip of grid can stay empty by design (W5 E1 L8): what is left of the last
  // cell (the Grid counts whole cells the same way, floor((size - GAP) / cell)), and on a tall screen every row past
  // H = 11 (DEFAULT-TABS-SPEC §3.1 clamps H to 7-11; its 20 x 11 reference canvas is 1920 x 1080).  At 1600 x 1000
  // with the side panel open the grid is 15 x 12 cells of 64 px and the tabs fill 15 x 11: 58 px of a 16th column is
  // left (80 px with the gap and the scrollbar gutter), and the 12th row is unused (115 px with the 41 px remainder and
  // the gap).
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

function tab(name: string, mode: TabMode, allSpecs: Spec[], cv: Canvas): DashboardTab {
  const specs = allSpecs.filter((s) => !s.after);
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
  placeAfter(widgets, allSpecs.filter((s) => s.after), cv);
  const t: DashboardTab = { id: uid('tab'), name, widgets };
  if (mode !== 'none') t.mode = mode;
  return t;
}

/**
 * Adds the `after` cards under every card of the tab, in their own arrangement when it fits the grid's columns, else
 * one per row across the grid (never narrower than the card's minimum).
 */
function placeAfter(widgets: WidgetInstance[], specs: Spec[], cv: Canvas) {
  if (!specs.length) return;
  const extra = specs.map((spec) => placeSpec(spec, cv));
  const bottom = widgets.reduce((m, w) => Math.max(m, w.y + w.h), 0);
  const top = extra.reduce((m, w) => Math.min(m, w.y), Infinity);
  if (extra.every((w) => w.x + w.w <= cv.cols)) {
    for (const w of extra) widgets.push({ ...w, y: w.y - top + bottom });
    return;
  }
  let y = bottom;
  for (const w of extra) {
    const width = Math.max(minCellsOf(w.type).w, Math.min(cv.cols, Math.max(w.w, Math.round(MECH_GRAPH_MIN_W * cv.f))));
    widgets.push({ ...w, x: 0, y, w: width });
    y += w.h;
  }
}

// ------------------------------------------------------------------------------------------------ robot features

type FeatureSet = ReadonlySet<LayoutFeature>;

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

/**
 * The features the robot sends now: its topics, by role (topicFeatures in robotFeatures.ts), its cameras (hello), and
 * its tunables (a flywheel's gains, a shot table); and each mechanism group after the first (extraMechanismGroups),
 * as 'mechanism:<group>'.
 */
export function detectRobotFeatures(s: Pick<RobotStore, 'topics' | 'hello' | 'tunableById'> = useRobot.getState()): Set<LayoutFeature> {
  const out: Set<LayoutFeature> = topicFeatures(s.topics, s.hello?.cameras?.length ?? 0);
  if (hasFlywheelGains(s.tunableById)) out.add('flywheel');
  if (findShotTable(s.tunableById)) out.add('shotTable');
  for (const g of extraMechanismGroups(s.topics)) out.add(mechanismFeature(g));
  return out;
}

/** Chooser topic names the robot announced (sorted). */
function chooserTopics(): string[] {
  const t = useRobot.getState().topics;
  return Object.keys(t)
    .filter((n) => t[n]?.kind === 'chooser')
    .sort();
}

function featureNouns(features: Iterable<LayoutFeature>): string[] {
  const set = new Set(features);
  const out: string[] = [];
  for (const f of ALL_FEATURES) if (set.has(f) && !out.includes(FEATURE_NOUN[f])) out.push(FEATURE_NOUN[f]);
  // A mechanism group is named as the team named it ("this robot's shooter and Lift").
  // A group named like a feature noun ("Shooter" beside "shooter") is named once.
  for (const g of featureGroups(set)) if (!out.some((n) => n.toLowerCase() === g.toLowerCase())) out.push(g);
  return out;
}

// ------------------------------------------------------------------------------------------------ default layout

interface DefaultTab {
  name: string;
  mode: TabMode;
  specs: Spec[];
}

/** The At speed card's bind: the first mechanism group with an at-target topic (DEFAULT-TABS-SPEC §4.5). */
const AT_SPEED_ROLES: readonly RoleBind[] = [{ key: 'topic', bind: 'mechanism', role: 'atTarget', group: '$first' }];

/** A mechanism group's Testing graph: at least 6 units wide (a right-axis graph narrower than that drops its axis
 *  labels), 4 tall. */
const MECH_GRAPH_MIN_W = 6;
const MECH_GRAPH_H = 4;

/**
 * The Testing tab's graph per mechanism group after the first (MECHANISM-TOOLS-SPEC §4.6.1), under the slot cards
 * (from row `top`): two side by side when the canvas is at least 12 units wide, else one per row across it.  Each is
 * the mechanismResponse preset bound by role to its group (graphPresets.presetCard), so it finds the group's setpoint,
 * goal, measured, and applied volts on any robot; it counts as shown when the layout already shows the group's
 * measured topic.
 */
function mechanismGraphSpecs(f: FeatureSet, top: number, W: number): Spec[] {
  const perRow = W >= 2 * MECH_GRAPH_MIN_W ? 2 : 1;
  const colW = Math.floor(W / perRow);
  const topics = useRobot.getState().topics;
  return featureGroups(f).map((group, i) => {
    const col = i % perRow;
    const x = col * colW;
    const w = col === perRow - 1 ? W - x : colW;
    const { config, roles } = presetCard('mechanismResponse', group);
    const shown = resolveRoles({ topics }, roles).get(presetKeyLine('mechanismResponse'))?.value;
    return {
      type: 'graph',
      title: `${group}: target vs. actual`,
      x,
      y: top + Math.floor(i / perRow) * MECH_GRAPH_H,
      w,
      h: MECH_GRAPH_H,
      config: config as unknown as Record<string, unknown>,
      roles,
      feature: mechanismFeature(group),
      covers: typeof shown === 'string' && shown ? [shown] : [],
      after: true,
    };
  });
}

/** A packed default tab (defaultTabDefs.ts) as specs in 64 px units: every card keeps its slot and role binds. */
function packedSpecs(def: TabDef, W: number, H: number): Spec[] {
  return packTab(def, W, H).map((p) => ({
    type: p.type,
    title: p.title,
    x: p.x,
    y: p.y,
    w: p.w,
    h: p.h,
    slot: p.slot,
    ...(p.config ? { config: p.config } : {}),
    ...(p.roles ? { roles: p.roles } : {}),
  }));
}

/**
 * The tabs of the default layout, in 64 px units.  Setup, Autonomous, TeleOp, and Testing are the packed slot tabs
 * (DEFAULT-TABS-SPEC §4): the same for every robot, since each card finds its data by role and says what it needs
 * when the robot does not send it.  Tuning is feature-driven (§4.5): with no features it is the PID tuner, telemetry,
 * and a graph; a flywheel, a shooter's at-speed topic, a Limelight, and a shot table add their cards.
 */
function defaultTabs(f: FeatureSet, cv: Canvas): DefaultTab[] {
  const { W } = cv;
  const has = (k: RobotFeature) => f.has(k);

  // A card factory: (x, y, w, h) in 64 px units makes a spec of this type and title, with `extra` (settings, role
  // binds, and the robot feature it is for).
  const card =
    (type: string, title: string, extra: Partial<Spec> = {}) =>
    (x: number, y: number, w: number, h: number): Spec => ({ type, x, y, w, h, title, ...extra });

  // ---- Tuning cards
  // At speed finds its topic by role; it counts as shown when the layout already shows the topic it resolves to.
  const atName = resolveRoles({ topics: useRobot.getState().topics }, AT_SPEED_ROLES).get('topic')?.value;
  const atSpeed = card('boolean-box', 'At speed', {
    config: { topic: '', trueText: 'AT SPEED', falseText: 'NOT READY' },
    roles: AT_SPEED_ROLES.map((r) => ({ ...r })),
    feature: 'atSpeed',
    covers: typeof atName === 'string' && atName ? [atName] : [],
  });
  const flywheelTuner = card('flywheelTuner', 'Flywheel tuner', { feature: 'flywheel' });
  const limelight = card('limelight', 'Limelight', { feature: 'limelight' });
  const shotTable = card('shotTable', 'Shot table', { feature: 'shotTable' });
  const telemetry = card('telemetry', 'Telemetry');
  // No topic yet: the card asks for one ("Choose topic"), and topics dropped on it become lines.
  const graph = card('graph', 'Graph');
  // Unbound: the tuner asks for a setpoint and a measurement topic (an arm, a lift, a drive, or a flywheel).
  const pidTuner = card('pidTuner', 'PID tuner');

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
    ...DEFAULT_TAB_DEFS.map((def): DefaultTab => {
      const specs = packedSpecs(def, cv.W, cv.H);
      if (def.mode !== 'testing') return { name: def.name, mode: def.mode, specs };
      // Item 5's Testing cards stay as they are; the mechanism graphs go under them.
      const top = specs.reduce((m, s) => Math.max(m, s.y + s.h), 0);
      return { name: def.name, mode: def.mode, specs: [...specs, ...mechanismGraphSpecs(f, top, W)] };
    }),
    { name: 'Tuning', mode: 'none', specs: tuning },
  ];
}

let cardMinChecked = false;

/**
 * Development builds only: warns once when CARD_MIN (defaultTabDefs.ts, which cannot import the widget registry) no
 * longer matches a widget's minSize.  fitToMinSizes() still enforces the real minimum.
 */
function checkCardMin() {
  if (cardMinChecked || !import.meta.env.DEV) return;
  cardMinChecked = true;
  for (const [type, min] of Object.entries(CARD_MIN)) {
    const real = widgetDef(type)?.minSize;
    if (!real) console.warn(`CARD_MIN drift: ${type} is not a registered widget type`);
    else if (real.w !== min.w || real.h !== min.h) console.warn(`CARD_MIN drift: ${type} is ${min.w}x${min.h} in CARD_MIN, ${real.w}x${real.h} in its minSize`);
  }
}

function buildDefaultLayout(f: FeatureSet, cv: Canvas): DashboardLayout {
  checkCardMin();
  return { version: 1, tabs: defaultTabs(f, cv).map((t) => tab(t.name, t.mode, t.specs, cv)) };
}

/**
 * The layout used on first start (and by "Reset to the default layout" and "Open the default tabs as a new layout"):
 * Setup, Autonomous, TeleOp, Testing, and Tuning.  Its cards fit any robot: each finds its data by what the data means
 * (its role), and a card with nothing to show says how to send it.  `features` (by default what the connected robot
 * sends now) adds the Tuning cards for a flywheel, a shooter's at-speed topic, a Limelight, and a shot table; cards for
 * features the robot sends later are added by adaptLayoutToRobot().
 *
 * It is drawn for the grid the user can see: on the first start the side panel opens only in a window at least
 * 1600 px wide, so a 1024 x 640 window gets about 14 x 7 cells (11 x 7 at 125 % UI scale), a 1366 x 768 laptop
 * 17 x 8, and a 1920 x 1080 screen 20 x 11 (beside the panel).  Every tab fits that grid without sideways scrolling
 * (cards that do not fit go below the fold, never a required one; Tuning is taller on purpose), and
 * fitDefaultLayoutToView() draws it again while it is untouched if the grid on screen gets narrower or wider.
 *
 * The result is remembered as the generated layout (generation DEFAULT_LAYOUT_GEN) of `opts.name`, by default the
 * current layout name, so it counts as untouched until the user changes it.  The rest of that record (the offer it
 * was shown) is kept.
 */
export function makeDefaultLayout(features?: Iterable<LayoutFeature>, opts: { name?: string } = {}): DashboardLayout {
  const r = useRobot.getState();
  const f = new Set<LayoutFeature>(features ?? (r.source === 'live' ? detectRobotFeatures(r) : []));
  const layout = buildDefaultLayout(f, canvasFor());
  // The defaults are not from the robot or a file (Reset to the default layout on a downloaded layout clears that).
  patchLayoutAutoRecord(opts.name ?? useLayout.getState().name, {
    sig: layoutSignature(layout),
    features: Array.from(f),
    gen: DEFAULT_LAYOUT_GEN,
    origin: undefined,
    originSig: undefined,
  });
  return layout;
}

/**
 * The layout on screen just came from the robot or a file (call it right after the layout is applied): the record
 * remembers the origin and the layout as loaded, so the setup prompts wait until the user edits it
 * (layoutRev.loadedUntouched), and the side panel closes, so the cards get the whole width.  `stored` marks a layout
 * that was only stored (`layout` as it will show once opened) and leaves the side panel alone.
 */
export function noteLayoutFrom(origin: LayoutOrigin, stored?: { name: string; layout: DashboardLayout }) {
  const l = useLayout.getState();
  patchLayoutAutoRecord(stored?.name ?? l.name, { origin, originSig: layoutSignature(stored?.layout ?? l.layout) });
  if (!stored) closeSidePanelForLoadedLayout();
}

/** true while the layout on screen is exactly as it came from the robot or a file (layoutRev.loadedUntouched). */
export function currentLayoutLoadedUntouched(): boolean {
  const l = useLayout.getState();
  return loadedUntouched(readLayoutAutoRecord(l.name), layoutSignature(l.layout));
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
 * window draws it again wider.  Opening the side panel does not count (see sidePanelOpen).  Only the untouched
 * current default follows (layoutRevAction 'follow'): a layout the user changed or locked, or one an older generation
 * of the generator drew, is never touched.  Not an undo step: the user did not change it.
 */
export function fitDefaultLayoutToView() {
  const l = useLayout.getState();
  if (!l.loaded || !l.layout.tabs.length || l.locked) return;
  const seen = getVisibleSize();
  if (!seen.measured || sidePanelOpen()) return;
  const rec = readLayoutAutoRecord(l.name);
  if (!rec || layoutRevAction(rec, layoutSignature(l.layout)) !== 'follow') return;
  const drawn = buildDefaultLayout(layoutFeatures(rec.features), canvasFor());
  if (layoutShape(drawn) === layoutShape(l.layout)) return;
  const width = layoutCols(l.layout);
  // Only the width counts: a tab may be taller than the grid, never wider.  A change of height alone (a window made
  // taller, the replay bar or a horizontal scrollbar coming and going) leaves the cards where they are.
  if (layoutCols(drawn) === width && width <= seen.cols) return;
  // Never trade a layout that fits for one that does not.
  if (layoutCols(drawn) > seen.cols && layoutCols(drawn) >= width) return;
  const next = keepIdentities(l.layout, drawn);
  commit(() => next, { undo: false });
  patchLayoutAutoRecord(l.name, { sig: layoutSignature(next) });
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

/**
 * Topics a layout shows anywhere, and the widget types it has (a chooser group with no list shows every chooser).  A
 * role-bound card counts as showing the topic it finds on this robot (widgetTopics with the robot's topics), so the
 * `covers` check of the Tuning cards sees it.  layoutSignature() and widgetSig() keep the raw form.
 */
function layoutContents(layout: DashboardLayout): { topics: Set<string>; types: Set<string> } {
  const robotTopics = useRobot.getState().topics;
  const topics = new Set<string>();
  const types = new Set<string>();
  const visit = (w: WidgetInstance) => {
    types.add(w.type);
    for (const n of widgetTopics(w, robotTopics)) topics.add(n);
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
  /** The robot feature or mechanism group the card is for. */
  feature?: LayoutFeature;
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
      out.push({ tabIndex, tabName: dt.name, mode: dt.mode, widget, feature: spec.feature });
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
 *   - the layout is the untouched current default (layoutRevAction 'follow', and unlocked): it is drawn again with the
 *     new feature, which only adds Tuning cards (nothing the user made is lost; Ctrl+Z undoes it).  When that changes
 *     nothing on screen (most features own no card in generation 2: the slot tabs find their data by role), the
 *     feature is only recorded, with no note;
 *   - otherwise (the user's layout, or one an older generation drew) a note offers to add the missing cards to free
 *     cells of the matching tabs, or the feature is recorded silently when it has no missing card.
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
  const known = layoutFeatures(rec?.features ?? []);
  const fresh = new Set<LayoutFeature>(Array.from(found).filter((x) => !known.has(x)));
  if (!fresh.size) return;
  const all = new Set<LayoutFeature>([...known, ...found]);
  // Feature names this app version does not know (a newer version wrote them) stay in the record.
  const features = Array.from(new Set<string>([...(rec?.features ?? []), ...all]));

  if (!l.locked && layoutRevAction(rec, layoutSignature(l.layout)) === 'follow') {
    const cv = canvasFor();
    const drawn = buildDefaultLayout(all, cv);
    // No card to add (the same layout with and without the new features, or exactly the one on screen): remember the
    // features, so they are not checked again, and say nothing.
    if (layoutShape(drawn) === layoutShape(l.layout) || layoutShape(drawn) === layoutShape(buildDefaultLayout(known, cv))) {
      patchLayoutAutoRecord(l.name, { features });
      return;
    }
    // The open tab stays open, and the cards that stay glide to their new cells.
    const next = keepIdentities(l.layout, drawn);
    commit(() => next);
    patchLayoutAutoRecord(l.name, { sig: layoutSignature(next), features });
    // Named by the features that brought cards (a camera or choosers alone add none: the slot tabs show them already).
    const owning = new Set(defaultTabs(all, cv).flatMap((t) => t.specs.map((sp) => sp.feature)));
    const nouns = listText(featureNouns(Array.from(fresh).filter((x) => owning.has(x))));
    notify(shortcutLabel(`The dashboard now has cards for this robot's ${nouns}. Ctrl+Z undoes it.`), 'ok', { title: 'Cards added', timeoutMs: 8000 });
    return;
  }

  // A layout exactly as it came from the robot or a file is the team's own: no offer until the user edits it.  The
  // features are not recorded either, so the offer comes once the layout is edited (or from Edit > Cards for this
  // robot… at any time).
  if (loadedUntouched(rec, layoutSignature(l.layout))) return;

  // The user's own layout: offer the cards once, and change nothing until they accept.
  patchLayoutAutoRecord(l.name, { features });
  offerCards(l.layout, fresh, all);
}

/**
 * The "Cards for this robot" note: the cards for `fresh` features that the layout lacks, with an Add button.  Returns
 * false when there is no card to add (no note).
 */
function offerCards(layout: DashboardLayout, fresh: FeatureSet, all: FeatureSet): boolean {
  const missing = missingCards(layout, fresh, all);
  const count = missing.length;
  const nouns = listText(featureNouns(missing.flatMap((a) => (a.feature ? [a.feature] : []))));
  if (!count) return false;
  notify(`This robot sends data for its ${nouns}. Add ${count === 1 ? 'a card' : `${count} cards`} for ${count === 1 ? 'it' : 'them'} to free space on your tabs?`, 'info', {
    title: 'Cards for this robot',
    action: {
      label: count === 1 ? 'Add card' : 'Add cards',
      // An explicit yes: it adds the cards even when the layout is locked (the lock only stops accidental changes).
      onClick: () => {
        const now = useLayout.getState().layout;
        const additions = missingCards(now, fresh, new Set<LayoutFeature>([...all, ...detectRobotFeatures()]));
        if (!additions.length) {
          notify('Your tabs already show these values.', 'info', { timeoutMs: 3000 });
          return;
        }
        addCards(additions);
        notify(shortcutLabel(`Added ${additions.length === 1 ? 'a card' : `${additions.length} cards`}. Ctrl+Z undoes it.`), 'ok', { timeoutMs: 4000 });
      },
    },
  });
  return true;
}

/**
 * Edit > Cards for this robot…: the same note as above for everything the connected robot sends that the layout has
 * no card for, asked for by the user (so also for a layout from the robot or a file, and for features already
 * offered once).
 */
export function offerCardsForRobot() {
  const r = useRobot.getState();
  const l = useLayout.getState();
  if (!l.loaded) return;
  if (r.source !== 'live' || r.status !== 'connected' || !r.topicsListed) {
    notify('Connect to the robot first. Kinetic then looks for data your tabs have no card for.', 'info', { timeoutMs: 4000 });
    return;
  }
  const found = detectRobotFeatures(r);
  const rec = readLayoutAutoRecord(l.name);
  const all = new Set<LayoutFeature>([...layoutFeatures(rec?.features ?? []), ...found]);
  if (!found.size || !offerCards(l.layout, found, all)) notify('Your tabs already have cards for what this robot sends.', 'info', { timeoutMs: 3000 });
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
