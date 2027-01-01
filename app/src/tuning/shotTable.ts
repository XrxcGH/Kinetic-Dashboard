// Shot table math (same as the robot's ShotTable.java: straight-line interpolation between rows, clamped to the
// first / last row outside the table) plus a shared draft store and the useShotTable hook, so the shot table widget
// and the shot session panel edit the same rows.
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { findTopicByRole } from '../../shared/protocol.ts';
import type { TopicInfo, TunableField } from '../../shared/protocol.ts';
import { TARGET_SEEN_NAMES, topicGroup } from '../robot/roles.ts';
import { useRobot } from '../robot/store';
import { findShotTable } from '../robot/discover';
import { notify } from '../components/toast';
import { num, plainText } from '../lib/num';
import { readJSON, writeJSON } from '../lib/storage';
import { errorText, plural } from '../lib/text';
import { useShooterTopic } from './shooterTopics';
import { DEFAULT_SPEED_UNITS, roundSpeed, speedScale, unitsSent } from './speedUnits.ts';
import { outputCount, outputsAt, parseTableValue } from './shotFit.ts';

export interface ShotRow {
  d: number; // distance (in)
  v: number; // flywheel speed (the robot's units, ticks/s by default)
  /** The table's other columns (such as a hood angle), kept as they are. */
  out?: number[];
  /** A new row, not on the robot yet: its other columns follow its distance. */
  added?: boolean;
}

/** double[][] tunable value -> rows (bad rows are kept as NaN so the editor can flag them). */
export function parseRows(value: unknown): ShotRow[] {
  return parseTableValue(value);
}

export function rowsToValue(rows: ShotRow[]): number[][] {
  return rows.map((r) => [r.d, r.v, ...(r.out ?? [])]);
}

/** Gives rows without the table's other columns (a new row, a draft from an older version) the values between their
 *  neighbors in `from`; the same distance takes that row's values, and past the ends the nearest row's. */
export function fillOutputs(rows: ShotRow[], from: ShotRow[]): ShotRow[] {
  const known = sortRows(from.filter((r) => r.out && !r.added && Number.isFinite(r.d)));
  if (!outputCount(known)) return rows;
  return rows.map((r) => ((r.out && !r.added) || !Number.isFinite(r.d) ? r : { ...r, out: outputsAt(known, r.d).out, added: true }));
}

/** A draft's rows with the other columns of its new rows at their distances now. A draft with none of the table's own
 *  rows left takes them from the robot's rows. */
export function draftRows(rows: ShotRow[], robotValue: unknown): ShotRow[] {
  if (!outputCount(rows.filter((r) => !r.added))) return fillOutputs(rows, parseRows(robotValue));
  return rows.some((r) => r.added) ? rows.map((r) => (r.added ? fillOutputs([r], rows)[0] : r)) : rows;
}

export function sortRows(rows: ShotRow[]): ShotRow[] {
  return [...rows].sort((a, b) => a.d - b.d);
}

export function isSorted(rows: ShotRow[]): boolean {
  for (let i = 1; i < rows.length; i++) if (!(rows[i].d > rows[i - 1].d)) return false;
  return true;
}

/** Interpolated speed at a distance, exactly like ShotTable.velocityAt (rows must be sorted). NaN for an empty table. */
export function velocityAt(rows: ShotRow[], d: number): number {
  if (!rows.length) return NaN;
  if (d <= rows[0].d) return rows[0].v;
  const last = rows.length - 1;
  if (d >= rows[last].d) return rows[last].v;
  let i = 1;
  while (rows[i].d < d) i++;
  const t = (d - rows[i - 1].d) / (rows[i].d - rows[i - 1].d);
  return rows[i - 1].v + t * (rows[i].v - rows[i - 1].v);
}

/** A distance above this (in) is no reading: a glitch must not stretch a chart until its table is a dot. */
export const MAX_GOAL_DISTANCE_IN = 10000;

/**
 * The live goal distance, or undefined when there is none.  Robot code sends 0 while its camera has no target; a robot is
 * never 0 in from its goal, so 0 is no distance: not shown, not marked on the chart, and not recorded.
 */
export function goalDistance(v: unknown): number | undefined {
  const d = num(v);
  return d != null && d > 0 && d <= MAX_GOAL_DISTANCE_IN ? d : undefined;
}

const targetTopics = new WeakMap<Record<string, TopicInfo>, Map<string, string>>();

/** The topic that says whether the camera of this distance has a target ("" for a distance that is not a camera's). */
export function distanceTargetTopic(topics: Record<string, TopicInfo>, rangeTopic: string): string {
  let known = targetTopics.get(topics); // the topic list changes far less often than the values
  if (!known) targetTopics.set(topics, (known = new Map()));
  let name = known.get(rangeTopic);
  if (name === undefined) {
    const group = topicGroup(topics, rangeTopic);
    const prefix = rangeTopic.slice(0, rangeTopic.lastIndexOf('/') + 1);
    const byName = prefix && TARGET_SEEN_NAMES.map((n) => prefix + n).find((n) => topics[n]);
    name = (group && findTopicByRole(topics, 'visionValid', group)) || byName || '';
    known.set(rangeTopic, name);
  }
  return name;
}

/** The live goal distance of the robot now: none while its camera has no target, since the topic then keeps the last one. */
export function liveGoalDistance(s: { topics: Record<string, TopicInfo>; values: Record<string, unknown> }, rangeTopic: string): number | undefined {
  const valid = s.values[distanceTargetTopic(s.topics, rangeTopic)];
  return valid === false || valid === 0 ? undefined : goalDistance(s.values[rangeTopic]);
}

/** True between the first and last rows (inclusive), shrunk by margin. */
export function inRange(rows: ShotRow[], d: number, margin = 0): boolean {
  return rows.length > 0 && d >= rows[0].d + margin && d <= rows[rows.length - 1].d - margin;
}

export interface RowProblem {
  row: number; // -1 = whole table
  level: 'err' | 'warn';
  text: string;
}

/** Problems the robot would refuse at INIT (errors) and suspicious values (warnings). */
export function checkRows(rows: ShotRow[], minV: number, maxV: number, units = DEFAULT_SPEED_UNITS): RowProblem[] {
  const out: RowProblem[] = [];
  const outputs = outputCount(rows);
  if (!rows.length) out.push({ row: -1, level: 'err', text: 'The table needs at least one row.' });
  rows.forEach((r, i) => {
    if (![r.d, r.v, ...(r.out ?? [])].every(Number.isFinite)) out.push({ row: i, level: 'err', text: `Row ${i + 1}: not a number.` });
    else if ((r.out?.length ?? 0) < outputs) out.push({ row: i, level: 'err', text: `Row ${i + 1}: has fewer columns than the other rows. Fix it in your code.` });
    else {
      if (!(r.d > 0) || !(r.v > 0)) out.push({ row: i, level: 'err', text: `Row ${i + 1}: distance and speed must be positive.` });
      if (r.v < minV || r.v > maxV) out.push({ row: i, level: 'warn', text: `Row ${i + 1}: speed ${plainText(r.v)} is outside ${minV} to ${maxV} ${units}.` });
    }
  });
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].d === rows[i - 1].d) out.push({ row: i, level: 'err', text: `Rows ${i} and ${i + 1} have the same distance.` });
    else if (rows[i].d < rows[i - 1].d) {
      out.push({ row: -1, level: 'err', text: 'Rows are not sorted by distance (the robot refuses an unsorted table). Press Sort.' });
      break;
    }
  }
  if (isSorted(rows)) {
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].v < rows[i - 1].v) {
        out.push({ row: i, level: 'warn', text: `Row ${i + 1}: speed goes down as the distance goes up. A farther shot usually needs more speed.` });
      }
    }
  }
  return out;
}

/**
 * Inserts {d, v}: replaces the nearest row when it is within `replaceWithin` inches, otherwise adds a row.
 * `digits`: the decimals of the speed (speedUnits.ts).  Returns the sorted rows and the index of the new/replaced row.
 */
export function recordRow(rows: ShotRow[], d: number, v: number, replaceWithin: number, digits = 0): { rows: ShotRow[]; index: number; replaced: boolean } {
  let near = -1;
  let best = Infinity;
  rows.forEach((r, i) => {
    const dist = Math.abs(r.d - d);
    if (dist < best) {
      best = dist;
      near = i;
    }
  });
  const row: ShotRow = { d: Math.round(d * 10) / 10, v: roundSpeed(v, digits) };
  let next: ShotRow[];
  let replaced = false;
  if (near >= 0 && best <= replaceWithin) {
    if (rows[near].out) row.out = rows[near].out;
    if (rows[near].added) row.added = true;
    next = rows.map((r, i) => (i === near ? row : r));
    replaced = true;
  } else {
    Object.assign(row, fillOutputs([row], rows)[0]);
    next = [...rows, row];
  }
  next = sortRows(next);
  return { rows: next, index: next.indexOf(row), replaced };
}

/**
 * Gives the row a shot was recorded at (its robot range, and its speed when two rows match) the taped distance and keeps
 * its other values, or adds a row at the taped distance. Returns the sorted rows and the index of that row.
 */
export function tapeRow(rows: ShotRow[], shot: { tapedIn: number; rangeIn: number; targetTps: number }): { rows: ShotRow[]; index: number } {
  const near = (r: ShotRow) => Math.abs(r.d - shot.rangeIn) < 0.06;
  let idx = rows.findIndex((r) => near(r) && Math.abs(r.v - shot.targetTps) < 0.6);
  if (idx < 0) idx = rows.findIndex(near);
  const row = idx >= 0 ? { ...rows[idx], d: shot.tapedIn } : fillOutputs([{ d: shot.tapedIn, v: shot.targetTps }], rows)[0];
  const next = sortRows(idx >= 0 ? rows.map((r, i) => (i === idx ? row : r)) : [...rows, row]);
  return { rows: next, index: next.indexOf(row) };
}

/** Rows as Java source: {24.0, 1000.0}, ... */
export function rowsToJava(rows: ShotRow[]): string {
  return rows.map((r) => `{${[r.d.toFixed(1), r.v.toFixed(1), ...(r.out ?? [])].join(', ')}}`).join(',\n');
}

// The shot table model: extra output columns interpolated like
// velocityAt, per-row battery volts and evidence, setup tags and stale rows, the advisory linear and quadratic fits, the
// battery-spread warning, and the InterpLUT export. Pure, so it lives in shotFit.ts, where node tests import it directly.
export * from './shotFit.ts';

// ------------------------------------------------------------------------------------------------ shared drafts

interface Draft {
  rows: ShotRow[];
  /** Robot value the draft started from (JSON) - when it changes and the draft is clean, the draft follows it. */
  base: string;
  dirty: boolean;
  /** Index of the last recorded row (highlight). */
  flash: number;
  flashKey: number;
}

interface DraftStore {
  drafts: Record<string, Draft>;
  /** Syncs a draft with the robot's value (keeps local edits). */
  sync(id: string, value: unknown): void;
  setRows(id: string, rows: ShotRow[], flash?: number): void;
  reset(id: string, value: unknown): void;
  markClean(id: string, value: unknown): void;
}

const LS_KEY = 'kinetic.shotDrafts';
function loadSaved(): Record<string, { rows: ShotRow[]; base: string }> {
  return readJSON<Record<string, { rows: ShotRow[]; base: string }> | null>(LS_KEY, {}) ?? {};
}
function persist(drafts: Record<string, Draft>) {
  const out: Record<string, { rows: ShotRow[]; base: string }> = {};
  for (const id in drafts) if (drafts[id].dirty) out[id] = { rows: drafts[id].rows, base: drafts[id].base };
  writeJSON(LS_KEY, out);
}

export const useShotDrafts = create<DraftStore>((set, get) => ({
  drafts: {},
  sync(id, value) {
    const base = JSON.stringify(value ?? null);
    const d = get().drafts[id];
    if (d && (d.base === base || d.dirty)) return;
    // an unsent draft from before a reload, made from the same robot value, comes back
    const saved = !d ? loadSaved()[id] : undefined;
    if (saved && saved.base === base) {
      set((s) => ({ drafts: { ...s.drafts, [id]: { rows: fillOutputs(saved.rows, parseRows(value)), base, dirty: true, flash: -1, flashKey: 0 } } }));
      return;
    }
    set((s) => ({ drafts: { ...s.drafts, [id]: { rows: parseRows(value), base, dirty: false, flash: -1, flashKey: d?.flashKey ?? 0 } } }));
  },
  setRows(id, rows, flash = -1) {
    set((s) => {
      const d = s.drafts[id];
      return {
        drafts: {
          ...s.drafts,
          [id]: { rows, base: d?.base ?? 'null', dirty: true, flash, flashKey: (d?.flashKey ?? 0) + (flash >= 0 ? 1 : 0) },
        },
      };
    });
  },
  reset(id, value) {
    set((s) => ({ drafts: { ...s.drafts, [id]: { rows: parseRows(value), base: JSON.stringify(value ?? null), dirty: false, flash: -1, flashKey: 0 } } }));
  },
  markClean(id, value) {
    set((s) => {
      const d = s.drafts[id];
      if (!d) return s;
      return { drafts: { ...s.drafts, [id]: { ...d, base: JSON.stringify(value ?? null), dirty: false } } };
    });
  },
}));

useShotDrafts.subscribe((s, p) => {
  if (s.drafts !== p.drafts) persist(s.drafts);
});

// ------------------------------------------------------------------------------------------------ bound shot table

export interface ShotTableConfig {
  /** null = automatic: the first tunable named SHOT_TABLE. */
  tunableId: string | null;
  rangeTopic: string;
  targetTopic: string;
  actualTopic: string;
  /** Robot button pressed together with "Record row" (so the robot logs it too) when pressRobotButton is on. */
  recordButtonTopic: string;
  pressRobotButton: boolean;
  minSpeed: number;
  maxSpeed: number;
  /** "Record row" replaces the nearest row when it is closer than this (in); otherwise it adds a row. */
  replaceWithin: number;
  showChart: boolean;
}

export const SHOT_TABLE_DEFAULTS: ShotTableConfig = {
  tunableId: null,
  rangeTopic: 'Shooter/RangeIn',
  targetTopic: 'Shooter/TargetTps',
  actualTopic: 'Shooter/VelocityTps',
  recordButtonTopic: 'Shooter/Record row',
  pressRobotButton: false,
  minSpeed: 200,
  maxSpeed: 2800,
  replaceWithin: 1.0,
  showChart: true,
};

/** Everything about the bound shot table: robot value, shared draft, and the actions. */
export function useShotTable(raw: ShotTableConfig) {
  const merged = { ...SHOT_TABLE_DEFAULTS, ...raw };
  // Still on the built-in Shooter/ names and this robot has none of them: read its own range and speed topics.
  const range = useShooterTopic(merged.rangeTopic, SHOT_TABLE_DEFAULTS.rangeTopic, 'range');
  const target = useShooterTopic(merged.targetTopic, SHOT_TABLE_DEFAULTS.targetTopic, 'target');
  const actual = useShooterTopic(merged.actualTopic, SHOT_TABLE_DEFAULTS.actualTopic, 'actual');
  const config = { ...merged, rangeTopic: range.name, targetTopic: target.name, actualTopic: actual.name };
  // The table's speeds are in the unit of the target speed, which Record row copies.
  const units = useRobot((s) => unitsSent(s.topics, [target.name, actual.name]));
  const scale = speedScale(units);
  // The built-in limits are in ticks/s; in another unit only limits the user typed count.
  const own = units === DEFAULT_SPEED_UNITS;
  const minSpeed = own || config.minSpeed !== SHOT_TABLE_DEFAULTS.minSpeed ? config.minSpeed : -Infinity;
  const maxSpeed = own || config.maxSpeed !== SHOT_TABLE_DEFAULTS.maxSpeed ? config.maxSpeed : Infinity;
  const byId = useRobot((s) => s.tunableById);
  const field: TunableField | undefined = config.tunableId ? byId[config.tunableId] : findShotTable(byId);
  const id = field?.id ?? config.tunableId ?? '';
  const draft = useShotDrafts((s) => (id ? s.drafts[id] : undefined));
  const robotValue = field?.value;
  useEffect(() => {
    if (id && field) useShotDrafts.getState().sync(id, robotValue);
  }, [id, field, robotValue]);
  const rows = useMemo(() => draftRows(draft?.rows ?? [], robotValue), [draft?.rows, robotValue]);
  const sorted = useMemo(() => (isSorted(rows) ? rows : sortRows(rows.filter((r) => Number.isFinite(r.d) && Number.isFinite(r.v)))), [rows]);
  const problems = useMemo(() => checkRows(rows, minSpeed, maxSpeed, units), [rows, minSpeed, maxSpeed, units]);
  const hasErrors = problems.some((p) => p.level === 'err');

  function setRows(next: ShotRow[], flash = -1) {
    if (id) useShotDrafts.getState().setRows(id, next, flash);
  }

  async function send(): Promise<boolean> {
    if (!field) return false;
    if (field.readOnly) {
      notify(`${field.name} is read-only on the robot: ${field.readOnlyReason ?? 'it cannot be changed live.'}`, 'err');
      return false;
    }
    if (hasErrors) {
      notify('Fix the red problems in the table first (the robot would refuse it).', 'err');
      return false;
    }
    const value = rowsToValue(sortRows(rows));
    try {
      const r = await useRobot.getState().tune(field.id, value);
      if (!r.ok) throw new Error(r.error || 'refused');
      useShotDrafts.getState().reset(field.id, value);
      notify(`Sent ${plural(rows.length, 'row')} to the robot (live, not kept on the robot yet).`, 'ok');
      return true;
    } catch (e) {
      notify(`Send failed: ${errorText(e)}`, 'err');
      return false;
    }
  }

  async function save() {
    if (!field) return;
    if (draft?.dirty && !(await send())) return;
    try {
      const r = await useRobot.getState().tuneSave([field.id]);
      if (!r.ok) throw new Error(r.error || 'refused');
      notify("Kept on the robot. It is used at every robot start until you restore the code's rows.", 'ok');
    } catch (e) {
      notify(`Keep failed: ${errorText(e)}`, 'err');
    }
  }

  /** Records {current range, current target speed}; returns what was recorded or null. */
  function record(): { d: number; v: number; actual?: number; index: number; replaced: boolean } | null {
    const st = useRobot.getState();
    const d = liveGoalDistance(st, config.rangeTopic);
    const v = num(st.values[config.targetTopic]);
    if (d == null && goalDistance(st.values[config.rangeTopic]) != null) {
      notify('The camera has no target, so there is no live distance to record. Aim at the goal, then record.', 'warn');
      return null;
    }
    if (d == null || v == null) {
      notify(`Need live values for ${config.rangeTopic} (more than 0) and ${config.targetTopic} to record a row.`, 'warn');
      return null;
    }
    if (!id) {
      notify('No shot table tunable found. Pick one in the card settings.', 'warn');
      return null;
    }
    if (!(v > 0)) {
      notify('The target speed is 0. Spin the flywheel up to the speed that scores, then record.', 'warn');
      return null;
    }
    const res = recordRow(rows, d, v, config.replaceWithin, scale.digits);
    setRows(res.rows, res.index);
    if (config.pressRobotButton && config.recordButtonTopic && st.topics[config.recordButtonTopic]?.writable) {
      st.setTopic(config.recordButtonTopic, true)
        .then((r) => {
          if (!r.ok) throw new Error(r.error || 'refused');
        })
        .catch((e) => notify(`The row is in the table, but the robot did not confirm its record button: ${errorText(e)}`, 'err'));
    }
    return { d: res.rows[res.index].d, v: res.rows[res.index].v, actual: num(st.values[config.actualTopic]), index: res.index, replaced: res.replaced };
  }

  return { config, units, scale, field, id, draft, rows, sorted, problems, hasErrors, setRows, send, save, record };
}
