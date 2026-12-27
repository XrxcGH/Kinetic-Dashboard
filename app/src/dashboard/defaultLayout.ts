// The generated default layout (Setup, Autonomous, TeleOp, Testing, Tuning), the robot features that add cards to it,
// and adding cards when the robot sends more.  widgetFactory re-exports everything here.
//
// Default tabs 2 (user 2026-12-18; plans/default-tabs-2): every tab is a fixed arrangement on one 24 x 13 grid of
// 64 px cells (defaultTabDefs.ts DEFAULT_GRID), designed for the dashboard area of a 1920 x 1080 window.  Fit to window
// scales the whole layout to any window (Grid.tsx, layoutGeometry.cardScale), so the tabs are never redrawn for the
// window.  Setup, Autonomous, TeleOp, and Testing are data (defaultTabDefs.ts); their cards find their data by role,
// so they are the same for every robot.  Only Tuning is feature-driven, in one fixed arrangement.  Which layouts may be
// redrawn for the robot is decided by layoutRevAction() (layoutRev.ts): only the untouched current default, never a
// layout the user changed or one an older generation drew.
//
// Item 7a A2b: when the robot has a second mechanism group, the Testing tab's graph area
// holds two graphs: "Target vs. actual" (the first group) on top, and that group's graph (the mechanismResponse
// preset, graphPresets.ts) under it.  More groups get no graph on the tab (the Mechanisms page shows every group).  The
// groups are recorded with the robot features ('mechanism:<group>', MechanismFeature), so the layout is the same for
// the same record, and adaptLayoutToRobot() adds the graph when the robot sends the group.
import { roleGroups, type TopicInfo } from '@shared/protocol';
import type { RobotStore } from '../robot/storeTypes';
import { useRobot } from '../robot/store';
import { widgetDef } from './registry';
import type { DashboardLayout, DashboardTab, TabMode, WidgetInstance } from './types';
import {
  closeSidePanelForLoadedLayout,
  commit,
  findFreeSpot,
  fitToMinSizes,
  getGridSize,
  getVisibleCols,
  layoutExtents,
  minCellsOf,
  patchLayoutAutoRecord,
  readLayoutAutoRecord,
  selectTab,
  uid,
  useLayout,
} from './layoutStore';
import { makeInstance, topicInfoFor, widgetTopics } from './widgetFactory';
import { leafName } from '../lib/format';
import { listText } from '../lib/text';
import { notify } from '../components/toast';
import { shortcutLabel } from '../lib/platform';
import { navigate, useNav } from '../lib/nav';
import { findShotTable, hasFlywheelGains } from '../robot/discover';
import { resolveRoles, type RoleBind } from './roleBind';
import { placeTab, type TabDef } from './layoutPack';
import { CARD_MIN, DEFAULT_GRID, DEFAULT_TAB_DEFS, TESTING_GRAPH_AREA } from './defaultTabDefs';
import { presetCard, presetKeyLine, responseGroups } from '../widgets/basic/graphPresets';
import { DEFAULT_LAYOUT_GEN, layoutRevAction, loadedUntouched, type LayoutOrigin } from './layoutRev';
import { AT_SPEED_TEXT, AT_SPEED_TITLE } from './atTargetCard';
import { ALL_FEATURES, knownFeatures, mechanismNoun, topicFeatures, type RobotFeature } from './robotFeatures';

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

/** The factor from the 64 px design grid to the real grid. */
interface Canvas {
  /** 64 / grid size: cells of the real grid per 64 px unit. */
  f: number;
}

/**
 * The app chrome above and below the Dashboard grid, in CSS px: what the default tabs' design area leaves out of a
 * 1920 x 1080 window (1080 - dashChromeHeight(false) = 899 px tall; plans/default-tabs-2).  Each value names the CSS
 * that sets it; change them together (tests/dashChrome.test.mjs).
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

/** The design grid (64 px units) mapped onto the grid size the user chose. */
function canvasFor(): Canvas {
  return { f: 64 / getGridSize() };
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
  // Every card keeps its cells: Fit to window scales the tab to the window, so nothing moves for a small grid.  Only a
  // grid size whose cells round a card below its widget's minimum grows it in place (the widgets in its way move).
  const widgets = fitToMinSizes(specs.map((spec) => placeSpec(spec, cv))).widgets;
  const t: DashboardTab = { id: uid('tab'), name, widgets };
  if (mode !== 'none') t.mode = mode;
  return t;
}

// ------------------------------------------------------------------------------------------------ robot features

type FeatureSet = ReadonlySet<LayoutFeature>;

/**
 * What the notes say a feature is ("this robot's camera"); features with the same word are named once.  At speed and
 * the flywheel are named after their mechanism instead (mechanismNoun).
 */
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

export function featureNouns(features: Iterable<LayoutFeature>): string[] {
  const set = new Set(features);
  const topics = useRobot.getState().topics;
  const out: string[] = [];
  // Each name once, whatever its case ("Shooter" beside "shooter").
  const add = (noun: string) => {
    if (!out.some((n) => n.toLowerCase() === noun.toLowerCase())) out.push(noun);
  };
  for (const f of ALL_FEATURES) if (set.has(f)) add(f === 'atSpeed' || f === 'flywheel' ? mechanismNoun(topics, f) : FEATURE_NOUN[f]);
  // A mechanism group is named as the team named it ("this robot's Launcher and Lift").
  for (const g of featureGroups(set)) add(g);
  return out;
}

// ------------------------------------------------------------------------------------------------ default layout

interface DefaultTab {
  name: string;
  mode: TabMode;
  specs: Spec[];
}

/** The At speed card's bind: the shooter's group, else the first mechanism group with an at-target topic.  The card
 *  shows that mechanism's name and its words (atTargetCard.ts). */
const AT_SPEED_ROLES: readonly RoleBind[] = [{ key: 'topic', bind: 'mechanism', role: 'atTarget', group: '$first' }];

/**
 * The Testing tab's graph area with mechanism groups after the first: with none,
 * "Target vs. actual" fills it; with one or more, "Target vs. actual" takes its top half and the first of those groups
 * (sorted) its bottom half, as the mechanismResponse preset bound by role to the group (graphPresets.presetCard), so it
 * finds the group's setpoint, goal, measured, and applied volts on any robot.  The tab holds at most these two graphs
 * (user 2026-12-18): the Mechanisms page shows every group.  The graph counts as shown when the layout already shows
 * the group's measured topic.
 */
function testingSpecs(specs: Spec[], f: FeatureSet): Spec[] {
  const group = featureGroups(f)[0];
  if (group === undefined) return specs;
  const A = TESTING_GRAPH_AREA;
  const top = Math.floor(A.h / 2);
  const topics = useRobot.getState().topics;
  const { config, roles } = presetCard('mechanismResponse', group);
  const shown = resolveRoles({ topics }, roles).get(presetKeyLine('mechanismResponse'))?.value;
  const extra: Spec = {
    type: 'graph',
    title: `${group}: target vs. actual`,
    x: A.x,
    y: A.y + top,
    w: A.w,
    h: A.h - top,
    config: config as unknown as Record<string, unknown>,
    roles,
    feature: mechanismFeature(group),
    covers: typeof shown === 'string' && shown ? [shown] : [],
  };
  return [...specs.map((s) => (s.slot === 'testing.graph' ? { ...s, h: top } : s)), extra];
}

/** A default tab (defaultTabDefs.ts) as specs in 64 px units: every card keeps its slot and role binds. */
function slotSpecs(def: TabDef): Spec[] {
  return placeTab(def).map((p) => ({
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
 * The tabs of the default layout, in 64 px units on the 24 x 13 design grid.  Setup, Autonomous, TeleOp, and Testing
 * are the fixed slot tabs (defaultTabDefs.ts): the same for every robot, since each card finds its data by role and
 * says what it needs when the robot does not send it.  Tuning is feature-driven: with no features it is the PID
 * tuner, a graph, and telemetry; a flywheel, a shooter's at-speed topic, a Limelight, and a shot table add their cards.
 */
function defaultTabs(f: FeatureSet): DefaultTab[] {
  const has = (k: RobotFeature) => f.has(k);

  // A card factory: (x, y, w, h) in 64 px units makes a spec of this type and title, with `extra` (settings, role
  // binds, and the robot feature it is for).
  const card =
    (type: string, title: string, extra: Partial<Spec> = {}) =>
    (x: number, y: number, w: number, h: number): Spec => ({ type, x, y, w, h, title, ...extra });

  // ---- Tuning cards
  // At speed finds its topic by role; it counts as shown when the layout already shows the topic it resolves to.
  const atName = resolveRoles({ topics: useRobot.getState().topics }, AT_SPEED_ROLES).get('topic')?.value;
  const atSpeed = card('boolean-box', AT_SPEED_TITLE, {
    config: { topic: '', trueText: AT_SPEED_TEXT, falseText: 'NOT READY' },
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
  // Unbound: the tuner follows the robot's only mechanism, or asks for a setpoint and a measurement topic (an arm, a
  // lift, a drive, or a flywheel) when there are more.
  const pidTuner = card('pidTuner', 'PID tuner');

  // ---- Tuning: one fixed arrangement on the design grid for every feature combination (a taller tab would shrink
  // every tab, since Fit to window uses one scale per layout).  The tuner down the whole left side (10 x 13, so its
  // graph, numbers, and gains all show), the shot table or a graph beside it, and under that the Limelight, At speed,
  // and telemetry.  The generic tab is the PID tuner (any setpoint and measurement), a graph, and telemetry; a robot
  // with a flywheel gets the flywheel tuner instead of the PID tuner.
  const COLS = DEFAULT_GRID.cols;
  const ROWS = DEFAULT_GRID.rows;
  const left = 10;
  const top = 6;
  const tuning: Spec[] = [
    (has('flywheel') ? flywheelTuner : pidTuner)(0, 0, left, ROWS),
    (has('shotTable') ? shotTable : graph)(left, 0, COLS - left, top),
  ];
  let x = left;
  if (has('limelight')) {
    tuning.push(limelight(x, top, 7, ROWS - top));
    x += 7;
  }
  let y = top;
  if (has('atSpeed')) {
    tuning.push(atSpeed(x, y, COLS - x, 2));
    y += 2;
  }
  tuning.push(telemetry(x, y, COLS - x, ROWS - y));

  return [
    ...DEFAULT_TAB_DEFS.map((def): DefaultTab => {
      const specs = slotSpecs(def);
      return { name: def.name, mode: def.mode, specs: def.mode === 'testing' ? testingSpecs(specs, f) : specs };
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
  return { version: 1, tabs: defaultTabs(f).map((t) => tab(t.name, t.mode, t.specs, cv)) };
}

/**
 * The layout used on first start (and by "Reset to the default layout" and "Open the default tabs as a new layout"):
 * Setup, Autonomous, TeleOp, Testing, and Tuning.  Its cards fit any robot: each finds its data by what the data means
 * (its role), and a card with nothing to show says how to send it.  `features` (by default what the connected robot
 * sends now) adds the Tuning cards for a flywheel, a shooter's at-speed topic, a Limelight, and a shot table; cards for
 * features the robot sends later are added by adaptLayoutToRobot().
 *
 * Every tab fills the 24 x 13 design grid (DEFAULT_GRID, 64 px cells) exactly, the same for every window: Fit to window
 * scales the whole layout to the dashboard area (1.07 at 1920 x 1080; a 1366 x 768 laptop scrolls), so nothing is
 * redrawn when the window or the side panel changes size.  Another grid size maps the cells (a 48 px grid draws each
 * 64 px cell as 1.33 cells).
 *
 * The result is remembered as the generated layout (generation DEFAULT_LAYOUT_GEN) of `opts.name`, by default the
 * current layout name, so it counts as untouched until the user changes it.  The rest of that record (the offer it
 * was shown) is kept.
 */
export function makeDefaultLayout(features?: Iterable<LayoutFeature>, opts: { name?: string } = {}): DashboardLayout {
  const r = useRobot.getState();
  const f = new Set<LayoutFeature>(features ?? (r.source === 'live' ? detectRobotFeatures(r) : []));
  const layout = buildDefaultLayout(f, canvasFor());
  // The defaults are not from the robot or a file (Reset to the default layout on a downloaded layout clears that), and
  // not a layout set up from blank.
  patchLayoutAutoRecord(opts.name ?? useLayout.getState().name, {
    sig: layoutSignature(layout),
    features: Array.from(f),
    gen: DEFAULT_LAYOUT_GEN,
    origin: undefined,
    originSig: undefined,
    settingUp: undefined,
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
  patchLayoutAutoRecord(stored?.name ?? l.name, { origin, originSig: layoutSignature(stored?.layout ?? l.layout), settingUp: undefined });
  if (!stored) closeSidePanelForLoadedLayout();
}

/** true while the layout on screen is exactly as it came from the robot or a file (layoutRev.loadedUntouched). */
export function currentLayoutLoadedUntouched(): boolean {
  const l = useLayout.getState();
  return loadedUntouched(readLayoutAutoRecord(l.name), layoutSignature(l.layout));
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
  // New cards go in free cells within the layout's own width (it is scaled to the window), else below it.
  const cols = Math.max(getVisibleCols(), layoutExtents(layout).cols);
  for (const dt of defaultTabs(all)) {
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
      const spot = findFreeSpot(others, inst.w, inst.h, cols);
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
 *   - the layout is the untouched current default (layoutRevAction 'follow', unlocked, and with today's card sizes): it
 *     is drawn again with the new feature, which only adds Tuning cards (nothing the user made is lost; Ctrl+Z undoes
 *     it).  When that changes
 *     nothing on screen (most features own no card in generation 2: the slot tabs find their data by role), the
 *     feature is only recorded, with no note;
 *   - otherwise (the user's layout, or one an older version drew) a note offers to add the missing cards to free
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

  const cv = canvasFor();
  // A default layout an earlier version drew with other card sizes is not redrawn: its cards would move.
  const asDrawnToday = layoutShape(l.layout) === layoutShape(buildDefaultLayout(known, cv));
  if (!l.locked && asDrawnToday && layoutRevAction(rec, layoutSignature(l.layout)) === 'follow') {
    const drawn = buildDefaultLayout(all, cv);
    // No card to add (the same layout with and without the new features, or exactly the one on screen): remember the
    // features, so they are not checked again, and say nothing.
    if (layoutShape(drawn) === layoutShape(l.layout)) {
      patchLayoutAutoRecord(l.name, { features });
      return;
    }
    // The open tab stays open, and the cards that stay glide to their new cells.
    const next = keepIdentities(l.layout, drawn);
    commit(() => next);
    patchLayoutAutoRecord(l.name, { sig: layoutSignature(next), features });
    // Named by the features that brought cards (a camera or choosers alone add none: the slot tabs show them already).
    const owning = new Set(defaultTabs(all).flatMap((t) => t.specs.map((sp) => sp.feature)));
    const nouns = listText(featureNouns(Array.from(fresh).filter((x) => owning.has(x))));
    // The note names the tabs that got the cards, and offers Show when the user is not looking at the (first) one.
    const before = new Set(l.layout.tabs.flatMap((t) => t.widgets.map((w) => w.id)));
    const gained = next.tabs.filter((t) => t.widgets.some((w) => !before.has(w.id)));
    const where = gained.length ? ` on the ${listText(gained.map((t) => t.name))} ${gained.length === 1 ? 'tab' : 'tabs'}` : '';
    const target = gained[0];
    const elsewhere = !!target && (useNav.getState().page !== 'dashboard' || useLayout.getState().activeTabId !== target.id);
    notify(shortcutLabel(`The dashboard now has cards for this robot's ${nouns}${where}. Ctrl+Z undoes it.`), 'ok', {
      title: 'Cards added',
      timeoutMs: 8000,
      page: useNav.getState().page === 'dashboard' ? 'dashboard' : undefined,
      action: elsewhere
        ? {
            label: 'Show',
            onClick: () => {
              navigate('dashboard');
              if (useLayout.getState().layout.tabs.some((t) => t.id === target.id)) selectTab(target.id, false);
            },
          }
        : undefined,
    });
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
    page: useNav.getState().page === 'dashboard' ? 'dashboard' : undefined,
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
