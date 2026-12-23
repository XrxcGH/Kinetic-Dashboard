// Elastic layout import (item 12 plan S9; FRC-SPEC §3.6): an Elastic dashboard layout (`elastic-layout.json`, Elastic
// JSON 1.0) becomes a Kinetic layout.  Each Elastic widget becomes the Kinetic widget that shows the same thing, on
// the same NetworkTables topic; a type Kinetic has no widget for yet becomes a placeholder card (IMPORTED_WIDGET_TYPE)
// that names the Elastic type and keeps its topic and settings.  Elastic positions are pixels, so they are converted to
// Kinetic's 64-pixel cells (an Elastic 128-pixel cell is two Kinetic cells), and each tab follows the robot mode its
// name says (Setup, Autonomous, Teleop, Test).
//
// The Field widget's `coordinate_system` names the frame of its poses, as Elastic's `CoordinateSystem` enum writes it
// (elastic_dashboard lib/services/field_images.dart, checked 2026-12-21): `wall_blue` ("Blue Wall (WPILib Pre-2027)")
// is the WPILib blue-corner frame, `center` ("Center (WPILib 2027+)", +x toward the blue wall) the WPILib 2027 center
// frame, and `center_rotated` ("Center Rotated (FTC Pre-2028)") the FTC center frame.  `default`, or no key, is
// Elastic's "use the field image's own frame"; Kinetic leaves it to the robot's own frame: its /Kinetic/FieldFrame
// marker, else its WPILib year (shared/frame.ts robotFieldFrame).
//
// Pure (no React, no store, no DOM), so tests/frc/elasticLayout2027.test.mjs runs it in node: keep the imports
// relative, with the .ts suffix, and type-only.
import type { FrameId } from '../../shared/frame.ts';
import type { DashboardLayout, DashboardTab, TabMode, WidgetInstance } from './types.ts';

/** The placeholder card for an Elastic widget Kinetic has no widget for yet. */
export const IMPORTED_WIDGET_TYPE = 'imported-widget';

/** Kinetic's grid cell in pixels (layoutStore CELL); Elastic saves pixels, so this converts them to cells. */
const KINETIC_CELL_PX = 64;

/** The Kinetic list container (layoutStore LIST_LAYOUT_TYPE). */
const LIST_LAYOUT_TYPE = 'list-layout';

/** Elastic's `coordinate_system` values and the frame each names (`default` and absent are left to the robot). */
export const ELASTIC_COORDINATE_SYSTEMS: Readonly<Record<string, FrameId>> = Object.freeze({
  wall_blue: 'wpilib-blue',
  center: 'wpilib-center',
  center_rotated: 'ftc',
});

/** The config of a placeholder card (IMPORTED_WIDGET_TYPE). */
export interface ImportedWidgetConfig {
  /** The widget's NetworkTables topic (or table), as Elastic had it. */
  topic: string;
  /** The program the card came from, in words ("Elastic"). */
  sourceApp: string;
  /** The widget type in that program, for example "DSInfo". */
  sourceType: string;
  /** The widget's settings in that program, kept as they were. */
  properties: Record<string, unknown>;
}

type Props = Record<string, unknown>;

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function numOr(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

function topicOf(p: Props): string {
  return typeof p.topic === 'string' ? p.topic : '';
}

const topicOnly = (p: Props) => ({ topic: topicOf(p) });
const bound = (p: Props) => ({ binding: { kind: 'topic', name: topicOf(p) } });

/** One mapping: the Kinetic widget type and its config, from the Elastic widget's properties. */
interface Mapping {
  type: string;
  config(p: Props): Record<string, unknown>;
}

const TEXT: Mapping = { type: 'value', config: (p) => ({ topic: topicOf(p), units: '' }) };
const GAUGE: Mapping = { type: 'gauge', config: (p) => ({ topic: topicOf(p), min: numOr(p.min_value, 0), max: numOr(p.max_value, 100), units: '' }) };
const CHOOSER: Mapping = { type: 'chooser', config: topicOnly };
const FIELD: Mapping = {
  type: 'field',
  config: (p) => {
    const topic = topicOf(p);
    // A Field2d table: the robot pose is its Robot entry; `topic` keeps the table for its other objects.
    const out: Record<string, unknown> = { topic, poseTopics: topic ? [`${topic}/Robot`] : [] };
    const cs = typeof p.coordinate_system === 'string' ? p.coordinate_system : '';
    if (Object.prototype.hasOwnProperty.call(ELASTIC_COORDINATE_SYSTEMS, cs)) out.fieldFrame = ELASTIC_COORDINATE_SYSTEMS[cs];
    const rot = numOr(p.field_rotation, 0);
    const turn = (((Math.round(rot / 90) * 90) % 360) + 360) % 360;
    if (turn !== 0) Object.assign(out, { rotation: turn, mirror: false, view: 'fixed' });
    return out;
  },
};

/**
 * Elastic widget types (and the aliases Elastic still reads) that Kinetic has a widget for.  Every other type becomes
 * a placeholder card: DSInfo, Scheduler, SwerveDrive, Command, Subsystem, PowerDistribution, PIDController, Camera
 * Stream, and so on, until Kinetic's FRC widgets (plan S8) land.
 */
export const ELASTIC_WIDGET_MAP: Readonly<Record<string, Mapping>> = Object.freeze({
  'Text Display': TEXT,
  'Text View': TEXT,
  'Large Text Display': { type: 'large-text', config: (p) => ({ topic: topicOf(p), units: '' }) },
  'Boolean Box': { type: 'boolean-box', config: topicOnly },
  'Toggle Switch': { type: 'toggle-switch', config: bound },
  'Toggle Button': { type: 'toggle-button', config: bound },
  'Number Bar': { type: 'number-bar', config: (p) => ({ topic: topicOf(p), min: numOr(p.min_value, 0), max: numOr(p.max_value, 100), units: '' }) },
  'Voltage View': { type: 'voltage', config: (p) => ({ topic: topicOf(p), min: numOr(p.min_value, 4), max: numOr(p.max_value, 13), units: 'V' }) },
  'Number Slider': { type: 'number-slider', config: (p) => ({ ...bound(p), min: numOr(p.min_value, -1), max: numOr(p.max_value, 1) }) },
  'Radial Gauge': GAUGE,
  'Simple Dial': GAUGE,
  Graph: { type: 'graph', config: (p) => ({ series: topicOf(p) ? [{ topic: topicOf(p) }] : [], windowSec: numOr(p.time_displayed, 10) }) },
  'Match Time': { type: 'match-timer', config: (p) => ({ mode: 'robot', topic: topicOf(p) }) },
  'Single Color View': { type: 'color-view', config: topicOnly },
  'Multi Color View': { type: 'multi-color-view', config: topicOnly },
  'Dropdown Chooser': CHOOSER,
  'ComboBox Chooser': CHOOSER,
  'String Chooser': CHOOSER,
  Selectable: CHOOSER,
  'Split Button Chooser': { type: 'split-chooser', config: topicOnly },
  Field: FIELD,
  Field2d: FIELD,
  Alerts: { type: 'alerts', config: topicOnly },
  Gyro: {
    type: 'gyro',
    // WPILib's Gyro sendable publishes Value in degrees, clockwise positive unless Elastic was told otherwise.
    config: (p) => ({ topic: topicOf(p) ? `${topicOf(p)}/Value` : '', units: 'deg', ccwPositive: p.counter_clockwise_positive === true, fromPose: false }),
  },
});

/** The robot mode a tab follows, from its name; 'none' when the name says none. */
export function tabModeFromName(name: string): TabMode {
  const n = name.trim().toLowerCase();
  if (/^(setup|disabled|pre-?match)$/.test(n)) return 'disabled';
  if (/^(auto|autonomous)$/.test(n)) return 'auto';
  if (/^(teleop|tele-op|teleoperated|driver|driving)$/.test(n)) return 'teleop';
  if (/^(test|testing|tuning|utility)$/.test(n)) return 'testing';
  return 'none';
}

/**
 * True when `data` is an Elastic layout: a tab carries a `grid_layout`, which Kinetic layouts never have.  One tab is
 * enough, so a damaged Elastic file gets elasticToKinetic's error instead of opening as an empty Kinetic layout.
 */
export function isElasticLayout(data: unknown): boolean {
  return isObj(data) && Array.isArray(data.tabs) && data.tabs.some((t) => isObj(t) && 'grid_layout' in t);
}

// Limits far above any real layout, so a damaged or hostile file is refused instead of freezing the dashboard.
const MAX_TABS = 100;
const MAX_WIDGETS = 2000;
const MAX_PX = 100_000;
const MAX_NAME = 200;
const MAX_SETTING_DEPTH = 20;
const MAX_SETTING_VALUES = 5000;

/** Refuses the whole file, in words: an import never opens part of a layout. */
function refuse(why: string): never {
  throw new Error(`This Elastic layout can't be opened: ${why}.`);
}

/** `text` in quotes, shortened, for an error message. */
function quoted(text: string): string {
  return `"${text.length > 40 ? `${text.slice(0, 40)}…` : text}"`;
}

/** An optional list: absent is empty, and anything else that is not a list refuses the file. */
function listOf(v: unknown, what: string): unknown[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : refuse(`${what} is not a list`);
}

/** An optional name: absent is empty. */
function nameOf(v: unknown, what: string): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') return refuse(`${what} is not text`);
  return v.length > MAX_NAME ? refuse(`${what} is longer than ${MAX_NAME} characters`) : v;
}

/** Whether settings are too deep or too many to keep (walked without recursion, so depth can't overflow the stack). */
function settingsTooBig(p: Props): boolean {
  let count = 0;
  const todo: { v: unknown; depth: number }[] = [{ v: p, depth: 0 }];
  for (let at = todo.pop(); at; at = todo.pop()) {
    if (typeof at.v !== 'object' || at.v === null) continue;
    if (at.depth >= MAX_SETTING_DEPTH) return true;
    for (const v of Object.values(at.v)) {
      if (++count > MAX_SETTING_VALUES) return true;
      todo.push({ v, depth: at.depth + 1 });
    }
  }
  return false;
}

/** A placeholder card, as the import report lists it. */
export interface ElasticPlaceholder {
  tab: string;
  title: string;
  type: string;
}

export interface ElasticImport {
  layout: DashboardLayout;
  /** Cards that became Kinetic widgets (list containers not counted). */
  mapped: number;
  /** Cards that became placeholders, in tab order. */
  placeholders: ElasticPlaceholder[];
}

export interface ElasticImportOptions {
  /** Makes ids (layoutStore uid in the app; a counter in tests). */
  makeId?(prefix: string): string;
  /**
   * A widget type's default config, put under the imported keys (widgetDef(type).defaultConfig() in the app); its role
   * binds are left out.
   */
  defaults?(type: string): Record<string, unknown> | undefined;
}

/** A saved position or size in pixels, as Kinetic cells. */
function cells(px: unknown, min: number, what: string): number {
  if (typeof px !== 'number' || !Number.isFinite(px) || px < 0 || px > MAX_PX) return refuse(`${what} has a position or size that can't be used`);
  return Math.max(min, Math.round(px / KINETIC_CELL_PX));
}

/**
 * The Kinetic layout for an Elastic layout.  Throws with a readable message when `data` is not one or any part of it
 * can't be read (all or nothing, so no widget goes missing without a word).  The layout is
 * tagged FRC with meters (shared/fileTag.ts) and is not yet fitted (replaceLayout applies today's minimum sizes).
 */
export function elasticToKinetic(data: unknown, opts: ElasticImportOptions = {}): ElasticImport {
  if (!isElasticLayout(data)) throw new Error('This file is not an Elastic layout (its tabs have no grid_layout).');
  let n = 0;
  const makeId = opts.makeId ?? ((prefix: string) => `${prefix}-elastic-${++n}`);
  const placeholders: ElasticPlaceholder[] = [];
  let mapped = 0;
  let total = 0;

  /** The title, place, and size every widget and list has. */
  const frame = (raw: Record<string, unknown>, tabName: string) => {
    if (++total > MAX_WIDGETS) refuse(`it has more than ${MAX_WIDGETS} widgets`);
    const title = nameOf(raw.title, `a widget title on tab ${quoted(tabName)}`);
    const what = `widget ${quoted(title)} on tab ${quoted(tabName)}`;
    return { what, base: { id: makeId('w'), title, x: cells(raw.x, 0, what), y: cells(raw.y, 0, what), w: cells(raw.width, 1, what), h: cells(raw.height, 1, what) } };
  };

  const card = (raw: unknown, tabName: string): WidgetInstance => {
    if (!isObj(raw)) return refuse(`tab ${quoted(tabName)} has an entry that is not a widget`);
    const { what, base } = frame(raw, tabName);
    const type = nameOf(raw.type, `the type of ${what}`);
    if (!type) return refuse(`${what} has no type`);
    const p = raw.properties ?? {};
    if (!isObj(p)) return refuse(`the settings of ${what} can't be read`);
    if (settingsTooBig(p)) return refuse(`${what} has too many settings`);
    const m = Object.prototype.hasOwnProperty.call(ELASTIC_WIDGET_MAP, type) ? ELASTIC_WIDGET_MAP[type] : undefined;
    if (m) {
      mapped++;
      // Role binds in a default config would look the data up by role; an imported card names its topics instead.
      const { roles: _roles, ...defaults } = opts.defaults?.(m.type) ?? {};
      return { ...base, type: m.type, config: { ...defaults, ...m.config(p) } };
    }
    placeholders.push({ tab: tabName, title: base.title, type });
    const config: ImportedWidgetConfig = { topic: topicOf(p), sourceApp: 'Elastic', sourceType: type, properties: structuredClone(p) };
    return { ...base, type: IMPORTED_WIDGET_TYPE, config: config as unknown as Record<string, unknown> };
  };

  const list = (raw: unknown, tabName: string): WidgetInstance => {
    if (!isObj(raw)) return refuse(`tab ${quoted(tabName)} has an entry that is not a widget`);
    const { what, base } = frame(raw, tabName);
    const children = listOf(raw.children, `the contents of ${what}`).map((c) => card(c, tabName));
    return { ...base, type: LIST_LAYOUT_TYPE, config: {}, children };
  };

  const rawTabs = (data as { tabs: unknown[] }).tabs;
  if (rawTabs.length > MAX_TABS) refuse(`it has more than ${MAX_TABS} tabs`);
  const modes = new Set<TabMode>();
  const tabs: DashboardTab[] = rawTabs.map((t, i) => {
    if (!isObj(t) || !isObj(t.grid_layout)) return refuse(`tab ${i + 1} has no grid_layout`);
    const name = nameOf(t.name, `the name of tab ${i + 1}`).trim() || `Tab ${i + 1}`;
    const widgets = [
      ...listOf(t.grid_layout.containers, `the widget list of tab ${quoted(name)}`).map((c) => card(c, name)),
      ...listOf(t.grid_layout.layouts, `the layout list of tab ${quoted(name)}`).map((l) => list(l, name)),
    ];
    const tab: DashboardTab = { id: makeId('tab'), name, widgets };
    // A mode opens one tab, so the first tab named for it keeps it.
    const mode = tabModeFromName(name);
    if (mode !== 'none' && !modes.has(mode)) {
      modes.add(mode);
      tab.mode = mode;
    }
    return tab;
  });

  return { layout: { version: 1, tabs, program: 'frc', units: 'm' }, mapped, placeholders };
}
