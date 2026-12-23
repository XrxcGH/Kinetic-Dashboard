// Graph presets (MECHANISM-TOOLS-SPEC §4.6.1, D17; item 7a plan A2b): one graph setup per kind of plot, for any team's
// mechanism.  A preset is a function of the robot's topic list and a mechanism group that returns a Graph card config
// (GraphCfg, graphs.tsx).  Every line is found by ROLE (resolveRoleTopic, roleGroups), never by a name the app guesses:
// a team's Kinetic.mechanism("Lift") and Kinetic.mechanism("Launcher") get the same graphs.  The older built-in names
// (ROLE_FALLBACK_NAMES, such as Shooter/TargetTps) count only for the group they belong to, as resolveRoleTopic's last
// fallback.
//
// The setpoint line is always dashed (the non-color cue) and stepped (it jumps); the window is 5 s by default, and the
// Graph card's pause button and settings adjust it.  A line whose role the robot does not send is left out.
//
// Callers:
//   - dashboard/defaultLayout.ts: the Testing tab's card per mechanism group (presetCard: the same lines as role binds,
//     so the card finds its topics on any robot and keeps finding them);
//   - pages/mechanisms/TuneStep.tsx: the live graph of a setpoint run (mechanismResponse, flywheelResponse with its
//     at-speed band through TimeChart's `bands` prop, atSpeedBands);
//   - pages/mechanisms/TestCard.tsx: a test's samples drawn with a preset's lines (presetSampleLines);
//   - widgets/special/TunerWidgets.tsx: the feedforward overlay of the Flywheel tuner (presetOverlay: the lines a
//     preset flags as the overlay's target, measured speed, and applied volts; MECHANISM-TOOLS-SPEC §4.6.3).
//
// Pure (no React, no store, no DOM), so tests/graphPresets.test.mjs runs it in node: the runtime import is relative,
// with the .ts suffix; the type-only imports are erased at run time.
import { resolveRoleTopic, roleGroups, type RoleName, type TopicInfo } from '../../../shared/protocol.ts';
import { topicGroup } from '../../robot/roles.ts';
import type { RoleBind } from '../../dashboard/roleBind';
import type { GraphCfg } from './graphs';
import type { ChartSeries } from './TimeChart';

type TopicMap = Record<string, TopicInfo>;

/** The window a preset shows, in seconds (FTC Dashboard's habit; the card's settings change it). */
export const PRESET_WINDOW_SEC = 5;

export type PresetId = 'mechanismResponse' | 'errorAndOutput' | 'flywheelResponse' | 'velocityAndCurrent' | 'characterization';

/** One line of a preset: the role it reads, its legend name, and how it is drawn. */
export interface PresetLine {
  role: RoleName;
  label: string;
  /** Dashed: the setpoint (the non-color cue). */
  dashed?: boolean;
  /** Stepped: the setpoint holds each value until the next one. */
  stepped?: boolean;
  /** 'right': its own scale on the right axis (volts, power, current). */
  axis?: 'right';
  /** The preset's key line: without it the graph has nothing to show (a card says so). */
  key?: boolean;
  /** The line's part in the feedforward overlay (MECHANISM-TOOLS-SPEC §4.6.3): the target speed, the measured speed
   *  compared with it (the RMS velocity error), or the applied volts that "Suggest kV and kA" fits from. Only presets
   *  whose measured line is a speed flag lines. */
  overlay?: OverlayRole;
}

/** What a line is to the feedforward overlay. */
export type OverlayRole = 'target' | 'measured' | 'volts';

const SETPOINT: PresetLine = { role: 'setpoint', label: 'Setpoint', dashed: true, stepped: true };

/** Each preset's lines, in legend order (MECHANISM-TOOLS-SPEC §4.6.1). */
export const PRESET_LINES: Readonly<Record<PresetId, readonly PresetLine[]>> = {
  /** Lift, arm, turret: setpoint, goal, and measured; applied volts on the right axis. */
  mechanismResponse: [
    SETPOINT,
    { role: 'goal', label: 'Goal' },
    { role: 'measured', label: 'Measured', key: true },
    { role: 'appliedVolts', label: 'Applied volts', axis: 'right' },
  ],
  /** The error with a zero line; the output power on the right axis. */
  errorAndOutput: [
    { role: 'error', label: 'Error', key: true },
    { role: 'output', label: 'Output power', axis: 'right' },
  ],
  /** Flywheel: target and actual speed (with the at-speed band, atSpeedBands); applied volts on the right axis. */
  flywheelResponse: [
    { ...SETPOINT, label: 'Target', overlay: 'target' },
    { role: 'measured', label: 'Actual', key: true, overlay: 'measured' },
    { role: 'appliedVolts', label: 'Applied volts', axis: 'right', overlay: 'volts' },
  ],
  /** Velocity; current on the right axis. */
  velocityAndCurrent: [
    { role: 'velocity', label: 'Velocity', key: true },
    { role: 'current', label: 'Current', axis: 'right' },
  ],
  /** Characterization: velocity, with the volts that drove it on the right axis. */
  characterization: [
    { role: 'velocity', label: 'Velocity', key: true },
    { role: 'appliedVolts', label: 'Applied volts', axis: 'right' },
  ],
};

/** The right axis's title per preset (shown when a line is on it). */
const RIGHT_LABEL: Readonly<Record<PresetId, string>> = {
  mechanismResponse: 'Volts',
  errorAndOutput: 'Power',
  flywheelResponse: 'Volts',
  velocityAndCurrent: 'Amps',
  characterization: 'Volts',
};

/** Presets drawn with a solid line at zero (the error crosses it). */
const ZERO_LINE: ReadonlySet<PresetId> = new Set<PresetId>(['errorAndOutput']);

const lower = (s: string | undefined) => (typeof s === 'string' ? s.trim().toLowerCase() : undefined);

/**
 * The response groups: the mechanism groups a robot sends (the meta.group of its role topics) that have both a
 * 'setpoint' and a 'measured' topic, sorted (roleGroups order), so a target-vs-actual graph can draw them.  The Testing
 * tab has one graph per group.  Not robot/roles.ts mechanismGroups, which counts a group with either topic.
 */
export function responseGroups(topics: TopicMap): string[] {
  const withSetpoint = new Set(roleGroups(topics, ['setpoint']).map((g) => g.toLowerCase()));
  return roleGroups(topics, ['measured']).filter((g) => withSetpoint.has(g.toLowerCase()));
}

/**
 * The mechanism a PID tuner with nothing chosen (no mechanism, topics, or gains) reads: the robot's only response group.
 * '' with a choice, with none, or with several, where picking one would be a guess.
 */
export function pidAutoGroup(topics: TopicMap, config: { group?: string; setpointTopic?: string; measTopic?: string; outputTopic?: string; gainIds?: readonly string[] | null }): string {
  // Gains picked by hand may belong to another mechanism.
  if (config.gainIds?.length) return '';
  if ([config.group, config.setpointTopic, config.measTopic, config.outputTopic].some((v) => (v ?? '').trim())) return '';
  const groups = responseGroups(topics);
  return groups.length === 1 ? groups[0] : '';
}

/**
 * The group a preset reads when none is given: the first mechanism group with a setpoint and a measured topic, else the
 * first group with a measured topic, else the folder of a published older measured name ("Shooter"), else undefined.
 */
export function defaultMechanismGroup(topics: TopicMap): string | undefined {
  const g = responseGroups(topics)[0] ?? roleGroups(topics, ['measured'])[0];
  if (g) return g;
  const name = resolveRoleTopic(topics, 'measured');
  return name ? topicGroup(topics, name) : undefined;
}

/**
 * The topic with this role in `group` (resolveRoleTopic): by role in the group, else an older built-in name of the role
 * that is in the same group.  A topic of another group is never returned.  '' when there is none.
 */
export function presetTopic(topics: TopicMap, role: RoleName, group: string): string {
  const name = resolveRoleTopic(topics, role, group);
  if (!name) return '';
  return lower(topicGroup(topics, name)) === lower(group) ? name : '';
}

/** One preset line as a Graph line (topic '' when the robot does not send it). */
function chartLine(line: PresetLine, topic: string): ChartSeries {
  const s: ChartSeries = { topic, label: line.label };
  if (line.dashed) s.dashed = true;
  if (line.stepped) s.stepped = true;
  if (line.axis === 'right') s.axis = 'right';
  return s;
}

/** The Graph config of a preset's lines (only the fields the preset needs, so a saved card stays small). */
function presetConfig(id: PresetId, series: ChartSeries[]): GraphCfg {
  const cfg: GraphCfg = { series, windowSec: PRESET_WINDOW_SEC };
  if (ZERO_LINE.has(id)) cfg.zeroLine = true;
  if (series.some((s) => s.axis === 'right')) cfg.rightLabel = RIGHT_LABEL[id];
  return cfg;
}

/**
 * A preset for one mechanism group (by default defaultMechanismGroup), resolved on this robot: the lines whose role it
 * sends, in legend order.  `series` is empty when the group's key line (measured, error, or velocity) is not sent.
 */
export function graphPreset(id: PresetId, topics: TopicMap, group?: string): GraphCfg {
  const g = group?.trim() || defaultMechanismGroup(topics);
  const lines = PRESET_LINES[id];
  if (!g) return presetConfig(id, []);
  const found = lines.map((line) => ({ line, topic: presetTopic(topics, line.role, g) }));
  if (!found.some((f) => f.line.key && f.topic)) return presetConfig(id, []);
  return presetConfig(
    id,
    found.filter((f) => f.topic).map((f) => chartLine(f.line, f.topic)),
  );
}

/** Lift, arm, or turret: setpoint (dashed, stepped), goal, measured; applied volts on the right axis. */
export function mechanismResponse(topics: TopicMap, group?: string): GraphCfg {
  return graphPreset('mechanismResponse', topics, group);
}

/** Error with a zero line; output power on the right axis. */
export function errorAndOutput(topics: TopicMap, group?: string): GraphCfg {
  return graphPreset('errorAndOutput', topics, group);
}

/** The at-speed band of a flywheel graph: within `frac` of the target, and never narrower than `floor` (speed units). */
export interface AtSpeedBand {
  frac: number;
  floor: number;
}

/** The Mechanisms wizard's band: 5% of the target (the Flywheel tuner card keeps its own setting, 6% by default). */
export const DEFAULT_AT_SPEED_BAND: AtSpeedBand = { frac: 0.05, floor: 0 };

/** A flywheel preset: the Graph config, and the at-speed band around its target line (`band.topic`, '' when none). */
export interface FlywheelGraphCfg extends GraphCfg {
  band: AtSpeedBand & { topic: string };
}

/**
 * Flywheel: target (dashed, stepped) and actual; applied volts on the right axis; and the at-speed band around the
 * target, which a chart draws through TimeChart's `bands` prop (atSpeedBands with the target's live value).
 */
export function flywheelResponse(topics: TopicMap, group?: string, band: AtSpeedBand = DEFAULT_AT_SPEED_BAND): FlywheelGraphCfg {
  const cfg = graphPreset('flywheelResponse', topics, group);
  const target = cfg.series.find((s) => s.dashed)?.topic ?? '';
  return { ...cfg, band: { topic: target, frac: band.frac, floor: band.floor } };
}

/** Velocity; current on the right axis. */
export function velocityAndCurrent(topics: TopicMap, group?: string): GraphCfg {
  return graphPreset('velocityAndCurrent', topics, group);
}

/** Velocity, with the applied volts on the right axis (a characterization run). */
export function characterization(topics: TopicMap, group?: string): GraphCfg {
  return graphPreset('characterization', topics, group);
}

/**
 * TimeChart `bands` for an at-speed band around `target` (none while the target is not a finite number other than 0:
 * a flywheel at rest has no band).  The color may be a CSS variable.
 */
export function atSpeedBands(target: unknown, band: AtSpeedBand, color = 'var(--go-soft)'): { from: number; to: number; color: string }[] {
  const t = typeof target === 'number' ? target : typeof target === 'string' && target.trim() ? Number(target) : NaN;
  if (!Number.isFinite(t) || t === 0) return [];
  const half = Math.max(Math.abs(t) * Math.max(0, band.frac), Math.max(0, band.floor));
  if (!(half > 0)) return [];
  return [{ from: t - half, to: t + half, color }];
}

// ------------------------------------------------------------------------------------------------ feedforward overlay

/** The topics of a preset's overlay lines on this robot ('' for a line the robot does not send). */
export interface PresetOverlay {
  target: string;
  measured: string;
  volts: string;
}

/** Whether a preset has an overlay (a measured line flagged as a speed). */
export function hasOverlay(id: PresetId): boolean {
  return PRESET_LINES[id].some((l) => l.overlay === 'measured');
}

/**
 * The overlay lines of a preset for one mechanism group (by default defaultMechanismGroup), found by role like the
 * graph's own lines; null when the preset has no overlay or the group is unknown. The RMS error needs `target` and
 * `measured`; "Suggest kV and kA" also needs `volts`.
 */
export function presetOverlay(id: PresetId, topics: TopicMap, group?: string): PresetOverlay | null {
  if (!hasOverlay(id)) return null;
  const g = group?.trim() || defaultMechanismGroup(topics);
  if (!g) return null;
  const out: PresetOverlay = { target: '', measured: '', volts: '' };
  for (const line of PRESET_LINES[id]) if (line.overlay) out[line.overlay] = presetTopic(topics, line.role, g);
  return out;
}

// ------------------------------------------------------------------------------------------------ dashboard cards

/**
 * A Graph card for one mechanism group that finds its lines by role on any robot (the role-binding host fills each
 * empty line, DEFAULT-TABS-SPEC §2.1): the preset's lines with empty topics, and one bind per line in `group`.  The key
 * line is required (the card says what is missing without it); the others are optional and are left out when the
 * robot does not send them.
 */
export function presetCard(id: PresetId, group: string): { config: GraphCfg; roles: RoleBind[] } {
  const lines = PRESET_LINES[id];
  const config = presetConfig(
    id,
    lines.map((line) => chartLine(line, '')),
  );
  const roles: RoleBind[] = lines.map((line, i) => ({
    key: `series.${i}.topic`,
    bind: 'mechanism',
    role: line.role,
    group,
    ...(line.key ? {} : { optional: true }),
  }));
  return { config, roles };
}

/** The config key of a preset card's key line ('series.2.topic' for mechanismResponse). */
export function presetKeyLine(id: PresetId): `series.${number}.topic` {
  const i = PRESET_LINES[id].findIndex((l) => l.key);
  return `series.${Math.max(0, i)}.topic`;
}

// ------------------------------------------------------------------------------------------------ test samples

/**
 * Which column of a mechanism test's samples (MechanismTests.COLUMNS: tNanos, power, batteryVolts, appliedVolts,
 * position, velocity, aux1, aux2) holds a role.  'measured' is the position for a lift, arm, or turret and the velocity
 * for a flywheel or roller (`spins`).  The setpoint and goal have no column (aux2 means something else per test).
 */
export function sampleColumnFor(role: RoleName, spins: boolean): string | undefined {
  switch (role) {
    case 'measured':
      return spins ? 'velocity' : 'position';
    case 'position':
      return 'position';
    case 'velocity':
      return 'velocity';
    case 'appliedVolts':
      return 'appliedVolts';
    case 'output':
      return 'power';
    default:
      return undefined;
  }
}

/** A preset's lines that a test's samples have, with their column index, in legend order. */
export function presetSampleLines(id: PresetId, columns: readonly string[] | null, spins: boolean): { line: PresetLine; column: number }[] {
  if (!columns) return [];
  const out: { line: PresetLine; column: number }[] = [];
  for (const line of PRESET_LINES[id]) {
    const name = sampleColumnFor(line.role, spins);
    const column = name ? columns.indexOf(name) : -1;
    if (column >= 0) out.push({ line, column });
  }
  return out;
}
