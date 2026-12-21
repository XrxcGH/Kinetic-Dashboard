// The Model check of the Recording viewer (MECHANISM-TOOLS-SPEC §4.4.6; plan item 10 S27): does a mechanism's measured
// model (the kS, kV, kA, and kG that "Measure automatically" wrote) still describe how it moved in a recording?
//
//   Velocity plants (flywheel, roller): the recorded applied volts are replayed through the model from the first
//     measured speed of each stretch, and the replayed speed is compared with the measured speed. The model is stable
//     (kV > 0), so a long replay does not drift: a model that is wrong shows as a replay that does not follow.
//   Position plants (lift, arm, turret, with or without gravity): a replay of a position mechanism drifts with any
//     small error, so each prediction starts again from the measured state: from every sample, the model runs the
//     recorded volts for one prediction step (PREDICT_STEP_S, two 50 ms velocity windows, so the start speed and the
//     end speed come from windows that do not overlap) and the predicted speed is compared with the measured speed
//     there. Speed comes from the timestamped position (`characterize/derivative.ts`, the same 50 ms window as the fit).
//
// R² (`characterize/fit.ts` rSquared) is taken over the samples where the mechanism was doing something (volts applied,
// or moving faster than the speed noise floor), so a robot that sat still for most of a recording does not make any
// model look good. Wi-Fi gaps are left out and never bridged: the laptop link lost and back (the `diag` marks of
// `robot/diagWatch.ts`), a laptop link round trip of MISSED_PONG_MS or more (`robot/linkStats.ts`, the recording's
// "Laptop link (ms)" series), and any stretch longer than MAX_SAMPLE_GAP_S with no samples. Each stretch between gaps
// is replayed on its own, and speed windows never straddle a gap.
//
// Across sessions: each recording's R² is kept with the gains it was checked against (`gainsKey`); when R² falls by
// R2_DROP or more from earlier sessions with the same gains, the verdict is "Something changed: re-run Measure
// automatically" (a belt, a bent shaft, a new motor, or a loose encoder changes the mechanism, not the gains).
//
// The model math is the characterization's (`characterize/mechanismFit.ts`: a = (V − kS·sgn v − kV·v − gravity) / kA,
// the linear part stepped exactly as `characterize/diagnostics.ts` simulateVelocity does), used unchanged. Thresholds
// are Kinetic design values (stated at each constant). Pure module (no React, no store), node-importable, tested in node.
import { rSquared } from './characterize/fit.ts';
import { MIN_VELOCITY_WINDOW_S, velocityFromPosition } from './characterize/derivative.ts';
import { noiseFloor } from './characterize/preprocess.ts';
import { GOOD_R2, KA_MIN_R2, MIN_FIT_ROWS } from './characterize/diagnostics.ts';
import { modelFor, type MechModel } from './characterize/mechanismFit.ts';
import { MISSED_PONG_MS } from '../robot/linkStats.ts';
import { isMechanismUnits, radiansPerUnit } from '../mechanisms/types.ts';

// ------------------------------------------------------------------------------------------------- constants

/** One prediction step of a position plant, in seconds: two 50 ms velocity windows (Kinetic design value). */
export const PREDICT_STEP_S = 2 * MIN_VELOCITY_WINDOW_S;
/** A stretch this long (s) with no samples is a gap: the laptop missed the robot's values (Kinetic design value; FTC
 *  loops run every 5 to 50 ms, and the robot batches values about every 50 ms). */
export const MAX_SAMPLE_GAP_S = 0.25;
/** Volts at or over this count as driving the mechanism (Kinetic design value). */
export const ACTIVE_VOLTS = 0.1;
/** Speeds over this many speed noise floors count as moving (Kinetic design value). */
export const ACTIVE_FLOOR_MULT = 2;
/** R² falling by this much from earlier sessions with the same gains means the mechanism changed (Kinetic design value). */
export const R2_DROP = 0.1;
/** How many earlier sessions the drop is measured against (their median; Kinetic design value). */
export const DRIFT_SESSIONS = 3;
/** Sessions kept per mechanism (Kinetic design value). */
export const MAX_SESSIONS = 20;
/** The verdict that asks for a new measurement: the spec's words, with the feature's name in quotes (as the house style
 *  quotes a control's name). */
export const SOMETHING_CHANGED = 'Something changed: re-run “Measure automatically”';

// ------------------------------------------------------------------------------------------------- the model

/** Velocity plants replay; position plants predict one step ahead. */
export type PlantKind = 'velocity' | 'position';

/** The plant kind of a Kinetic mechanism type ("lift", "arm", "turret", "flywheel", "roller"); for a type this version
 *  does not know, speed units ("ticks/s", "rpm") mean a velocity plant. Null for a servo (no volts model). */
export function plantKind(type: string | null | undefined, units?: string | null): PlantKind | null {
  const t = (type ?? '').trim().toLowerCase();
  if (t === 'servo') return null;
  if (t === 'flywheel' || t === 'roller') return 'velocity';
  if (t === 'lift' || t === 'elevator' || t === 'arm' || t === 'turret') return 'position';
  const u = (units ?? '').trim().toLowerCase();
  return /\/\s*s(ec)?$|rpm$/.test(u) ? 'velocity' : 'position';
}

export interface PlantModel {
  /** The characterization's model: no gravity (simple), constant gravity (elevator), or cosine gravity (arm). */
  model: MechModel;
  /** V. */
  kS: number;
  /** V per (unit/s). */
  kV: number;
  /** V per (unit/s²). */
  kA: number;
  /** V (elevator: constant; arm: times the cosine of the angle). */
  kG: number;
  /** Arm only: the position reading with the arm horizontal, and position units per radian. Without both, the gravity
   *  volts are kG at every angle, as the robot's KineticGains does before cosineZero. */
  horizontal?: number | null;
  unitsPerRadian?: number | null;
}

export type GravityName = 'NONE' | 'STATIC' | 'COSINE';

/**
 * A plant model from feedforward gains: the gravity kind picks the model (NONE simple, STATIC elevator, COSINE arm);
 * without one, the type does (`modelFor`: lift elevator, arm arm, others simple). Missing gains are 0.
 */
export function plantFromGains(
  type: string | null | undefined,
  gains: { kS?: number | null; kV?: number | null; kA?: number | null; kG?: number | null },
  gravity?: GravityName | null,
  arm?: { horizontal?: number | null; unitsPerRadian?: number | null } | null,
): PlantModel {
  const model: MechModel = gravity === 'NONE' ? 'simple' : gravity === 'STATIC' ? 'elevator' : gravity === 'COSINE' ? 'arm' : modelFor(type ?? '');
  const num = (x: number | null | undefined) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  const m: PlantModel = { model, kS: num(gains.kS), kV: num(gains.kV), kA: num(gains.kA), kG: model === 'simple' ? 0 : num(gains.kG) };
  if (model === 'arm' && arm) {
    m.horizontal = arm.horizontal ?? null;
    m.unitsPerRadian = arm.unitsPerRadian ?? null;
  }
  return m;
}

/** The parts of a Mechanisms project entry (`kinetic` object) the model needs. */
export interface ProjectMechanismLike {
  type: string;
  units: string;
  ticksPerUnit: number | null;
  calibration: { zeroTicks?: number; encoderSign?: number; horizontalTicks?: number | null } | null;
  gains: { kS: number; kV: number; kA: number; kG: number; gravity: GravityName; source?: string };
}

/** A project entry's `kinetic` object as the parts the model needs, or null when it has no readable gains (not set up,
 *  or written by a Kinetic this version cannot read). */
export function asProjectMechanism(x: unknown): ProjectMechanismLike | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const g = o.gains as Record<string, unknown> | null | undefined;
  if (typeof o.type !== 'string' || !g || typeof g !== 'object') return null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const gravity: GravityName = g.gravity === 'STATIC' || g.gravity === 'COSINE' ? g.gravity : 'NONE';
  const cal = o.calibration && typeof o.calibration === 'object' ? (o.calibration as ProjectMechanismLike['calibration']) : null;
  return {
    type: o.type,
    units: typeof o.units === 'string' ? o.units : '',
    ticksPerUnit: typeof o.ticksPerUnit === 'number' && Number.isFinite(o.ticksPerUnit) ? o.ticksPerUnit : null,
    calibration: cal,
    gains: { kS: n(g.kS), kV: n(g.kV), kA: n(g.kA), kG: n(g.kG), gravity, source: typeof g.source === 'string' ? g.source : undefined },
  };
}

/** The plant model of a Mechanisms project entry; an arm in an angle unit (degrees or revolutions) with a Horizontal mark
 *  gets its angle (positions are zeroed and sign-corrected the way the robot reports them). An arm in ticks or inches has
 *  no angle (as codegen writes no horizontal for it), so its gravity volts are kG at every angle. */
export function plantFromProject(k: ProjectMechanismLike): PlantModel {
  let arm: { horizontal: number; unitsPerRadian: number } | null = null;
  const h = k.calibration?.horizontalTicks;
  const tpu = k.ticksPerUnit;
  const radPerUnit = isMechanismUnits(k.units) ? radiansPerUnit(k.units) : null;
  if (typeof h === 'number' && Number.isFinite(h) && typeof tpu === 'number' && tpu > 0 && radPerUnit != null && radPerUnit > 0) {
    const sign = k.calibration?.encoderSign ?? 1;
    arm = { horizontal: ((h - (k.calibration?.zeroTicks ?? 0)) * sign) / tpu, unitsPerRadian: 1 / radPerUnit };
  }
  return plantFromGains(k.type, k.gains, k.gains.gravity, arm);
}

/** Why the model cannot be replayed (plain words), or null when it can: it needs kV and kA above zero. */
export function plantProblem(m: PlantModel): string | null {
  const bad = (x: number) => !Number.isFinite(x);
  if (bad(m.kS) || bad(m.kV) || bad(m.kA) || bad(m.kG)) return 'A gain is not a number.';
  if (!(m.kV > 0) && !(m.kA > 0)) return 'The model needs kV and kA above zero: run Measure automatically on the Mechanisms page.';
  if (!(m.kV > 0)) return 'The model needs kV above zero: run Measure automatically on the Mechanisms page.';
  if (!(m.kA > 0)) return 'The model needs kA above zero: run Measure automatically on the Mechanisms page.';
  return null;
}

/** Gravity volts at a position: 0 (simple), kG (elevator, or an arm without its angle), kG·cos θ (arm). */
export function gravityVolts(m: PlantModel, position: number): number {
  if (m.model === 'simple') return 0;
  if (m.model === 'elevator') return m.kG;
  const h = m.horizontal;
  const u = m.unitsPerRadian;
  if (typeof h !== 'number' || typeof u !== 'number' || !Number.isFinite(h) || !(u > 0) || !Number.isFinite(position)) return m.kG;
  return m.kG * Math.cos((position - h) / u);
}

/** The model's acceleration (units/s²): (V − kS·sgn v − kV·v − gravity) / kA. */
export function plantAcceleration(m: PlantModel, v: number, volts: number, position: number): number {
  return (volts - m.kS * Math.sign(v) - m.kV * v - gravityVolts(m, position)) / m.kA;
}

/**
 * The speed after `dt` seconds of `volts`: the linear part stepped exactly (v ← e^(α·dt)·v + (e^(α·dt) − 1)/α · u with
 * α = −kV/kA, as simulateVelocity does), and static friction kept: a mechanism at rest stays at rest while the volts
 * past gravity are within kS, and a mechanism slowing to a stop does not reverse in the same step.
 */
export function stepSpeed(m: PlantModel, v: number, volts: number, position: number, dt: number): number {
  if (!(dt > 0)) return v;
  const g = gravityVolts(m, position);
  const alpha = -m.kV / m.kA;
  const e = Math.exp(alpha * dt);
  const run = (sgn: number) => {
    const u = (volts - m.kS * sgn - g) / m.kA;
    return Math.abs(alpha * dt) > 1e-9 ? e * v + ((e - 1) / alpha) * u : v + dt * (alpha * v + u);
  };
  if (v === 0) {
    const net = volts - g;
    if (Math.abs(net) <= m.kS) return 0;
    const next = run(Math.sign(net));
    return Math.sign(next) === Math.sign(net) ? next : 0;
  }
  const next = run(Math.sign(v));
  return Math.sign(next) !== Math.sign(v) && next !== 0 ? 0 : next;
}

// ------------------------------------------------------------------------------------------------- series and gaps

/** One mechanism's recording: time (s), the measured value (speed for a velocity plant, position for a position plant),
 *  and the applied volts in effect at each time (row i's volts act from t[i] to t[i + 1]). */
export interface PlantSeries {
  t: number[];
  measured: number[];
  volts: number[];
}

/**
 * The series from a recording's aligned columns (shared times; null = no sample there): one row per measured sample,
 * with the newest volts at or before it (rows before the first volts are left out).
 */
export function alignSeries(
  times: ArrayLike<number>,
  measured: ArrayLike<number | null>,
  volts: ArrayLike<number | null>,
): PlantSeries {
  const out: PlantSeries = { t: [], measured: [], volts: [] };
  let last = NaN;
  for (let i = 0; i < times.length; i++) {
    const v = volts[i];
    if (v != null && Number.isFinite(v)) last = v;
    const y = measured[i];
    if (y == null || !Number.isFinite(y) || !Number.isFinite(last) || !Number.isFinite(times[i])) continue;
    const n = out.t.length;
    if (n && times[i] <= out.t[n - 1]) continue;
    out.t.push(times[i]);
    out.measured.push(y);
    out.volts.push(last);
  }
  return out;
}

export type GapWhy = 'link' | 'latency' | 'samples';

/** A stretch of the recording (seconds from its start) the check leaves out. */
export interface TimeGap {
  start: number;
  end: number;
  why: GapWhy;
}

/** What `linkGaps` reads from a recording: its marks (seconds and data), the laptop link round trips, and its length. */
export interface LinkGapInput {
  marks?: readonly { t: number; data?: Record<string, unknown> | null }[];
  /** "Laptop link (ms)": when each pong arrived (s) and its round trip (ms). */
  latency?: { t: ArrayLike<number>; ms: ArrayLike<number> } | null;
  /** Recording length (s): a link lost and never back is a gap to the end. */
  endS: number;
}

/**
 * The Wi-Fi gaps of a recording: each link lost to its link back (or the end), and each round trip of MISSED_PONG_MS or
 * more (the stretch it covered, ending when its pong arrived). Merged and in time order.
 */
export function linkGaps(input: LinkGapInput): TimeGap[] {
  const gaps: TimeGap[] = [];
  let lost: number | null = null;
  for (const m of input.marks ?? []) {
    const ev = m.data?.event;
    if (ev === 'linkLost') {
      if (lost == null) lost = m.t;
    } else if (ev === 'linkBack') {
      const downMs = typeof m.data?.downMs === 'number' ? m.data.downMs : NaN;
      const start = lost ?? (Number.isFinite(downMs) ? m.t - downMs / 1000 : m.t);
      gaps.push({ start, end: m.t, why: 'link' });
      lost = null;
    }
  }
  if (lost != null) gaps.push({ start: lost, end: Math.max(lost, input.endS), why: 'link' });
  const lat = input.latency;
  if (lat) {
    for (let i = 0; i < lat.t.length; i++) {
      const ms = lat.ms[i];
      if (Number.isFinite(ms) && ms >= MISSED_PONG_MS) gaps.push({ start: lat.t[i] - ms / 1000, end: lat.t[i], why: 'latency' });
    }
  }
  return mergeGaps(gaps);
}

/** Stretches longer than `maxGapS` with no samples (between two samples' times). */
export function sampleGaps(t: ArrayLike<number>, maxGapS: number = MAX_SAMPLE_GAP_S): TimeGap[] {
  const out: TimeGap[] = [];
  for (let i = 1; i < t.length; i++) if (t[i] - t[i - 1] > maxGapS) out.push({ start: t[i - 1], end: t[i], why: 'samples' });
  return out;
}

/** Overlapping or touching gaps merged (the first one's reason kept), in time order. */
export function mergeGaps(gaps: readonly TimeGap[]): TimeGap[] {
  const s = gaps.filter((g) => Number.isFinite(g.start) && Number.isFinite(g.end) && g.end >= g.start).sort((a, b) => a.start - b.start);
  const out: TimeGap[] = [];
  for (const g of s) {
    const last = out[out.length - 1];
    if (last && g.start <= last.end) last.end = Math.max(last.end, g.end);
    else out.push({ ...g });
  }
  return out;
}

/** Whether time `t` is inside a gap (gaps in time order, from mergeGaps). */
export function inGap(gaps: readonly TimeGap[], t: number): boolean {
  for (const g of gaps) {
    if (g.start > t) return false;
    if (t <= g.end) return true;
  }
  return false;
}

/**
 * The stretches the check replays: index ranges [from, to] (inclusive) of samples outside every gap, split where two
 * samples are more than `maxGapS` apart or a gap lies between them.
 */
export function segments(t: ArrayLike<number>, gaps: readonly TimeGap[], maxGapS: number = MAX_SAMPLE_GAP_S): [number, number][] {
  const out: [number, number][] = [];
  let from = -1;
  for (let i = 0; i < t.length; i++) {
    if (inGap(gaps, t[i])) {
      if (from >= 0) out.push([from, i - 1]);
      from = -1;
      continue;
    }
    if (from >= 0) {
      const prev = t[i - 1];
      const split = t[i] - prev > maxGapS || gaps.some((g) => g.start > prev && g.end < t[i]);
      if (split) {
        out.push([from, i - 1]);
        from = i;
      }
    } else from = i;
  }
  if (from >= 0) out.push([from, t.length - 1]);
  return out;
}

// ------------------------------------------------------------------------------------------------- the check

export interface ModelCheckOptions {
  /** Wi-Fi gaps (linkGaps); stretches with no samples are found here too. */
  gaps?: readonly TimeGap[];
  /** Default MAX_SAMPLE_GAP_S. */
  maxGapS?: number;
  /** Position plants: the prediction step (default PREDICT_STEP_S). */
  stepS?: number;
  /** Position plants: the speed window (default MIN_VELOCITY_WINDOW_S). */
  minWindowS?: number;
  /** Default ACTIVE_VOLTS. */
  activeVolts?: number;
  /** Fewest compared samples for an R² (default MIN_FIT_ROWS). */
  minRows?: number;
}

export type ModelCheckRefusal = 'no-model' | 'no-samples' | 'too-few' | 'no-motion';

export interface ModelCheckResult {
  ok: boolean;
  code: ModelCheckRefusal | null;
  /** Plain words when not ok. */
  reason: string | null;
  kind: PlantKind;
  /** R² of the model's speed against the measured speed over the compared samples (NaN when not ok). */
  r2: number;
  /** Samples compared. */
  n: number;
  /** Per sample of the series: time, measured speed (units/s), and the model's speed (NaN where none). */
  t: number[];
  speed: number[];
  model: number[];
  /** Per sample: compared in the R². */
  used: boolean[];
  /** Wi-Fi gaps and stretches with no samples inside the series, and how long they were (s). */
  gaps: TimeGap[];
  gapSeconds: number;
  /** Samples inside a gap, left out. */
  gapSamples: number;
  /** Stretches replayed. */
  segments: number;
}

/** Replays a velocity plant or predicts a position plant one step ahead over `series` (see the header). */
export function checkModel(series: PlantSeries, kind: PlantKind, m: PlantModel, opts: ModelCheckOptions = {}): ModelCheckResult {
  const n = series.t.length;
  const maxGap = opts.maxGapS ?? MAX_SAMPLE_GAP_S;
  const minRows = opts.minRows ?? MIN_FIT_ROWS;
  const activeVolts = opts.activeVolts ?? ACTIVE_VOLTS;
  const t = series.t.slice();
  const model: number[] = new Array(n).fill(NaN);
  const speed: number[] = new Array(n).fill(NaN);
  const used: boolean[] = new Array(n).fill(false);
  // Wi-Fi gaps that touch the series, cut to it (a link lost before the first sample or never back counts only the
  // seconds inside the series).
  const linkG = mergeGaps(
    (opts.gaps ?? [])
      .filter((g) => n > 0 && g.end > t[0] && g.start < t[n - 1])
      .map((g) => ({ ...g, start: Math.max(g.start, t[0]), end: Math.min(g.end, t[n - 1]) })),
  );
  const allGaps = mergeGaps([...linkG, ...sampleGaps(t, maxGap)]);
  const gapSeconds = allGaps.reduce((s, g) => s + (g.end - g.start), 0);
  let gapSamples = 0;
  for (let i = 0; i < n; i++) if (inGap(linkG, t[i])) gapSamples++;
  const base = { kind, t, speed, model, used, gaps: allGaps, gapSeconds, gapSamples };
  const fail = (code: ModelCheckRefusal, reason: string, segs = 0): ModelCheckResult => ({ ...base, ok: false, code, reason, r2: NaN, n: 0, segments: segs });
  const problem = plantProblem(m);
  if (problem) return fail('no-model', problem);
  if (n < 2) return fail('no-samples', 'This recording has no samples of the mechanism with its applied volts.');

  const segs = segments(t, linkG, maxGap);
  const position = kind === 'position' ? series.measured : null;
  for (const [a, b] of segs) {
    if (kind === 'velocity') {
      for (let i = a; i <= b; i++) speed[i] = series.measured[i];
    } else {
      const v = velocityFromPosition(t.slice(a, b + 1), series.measured.slice(a, b + 1), opts.minWindowS ?? MIN_VELOCITY_WINDOW_S);
      for (let i = a; i <= b; i++) speed[i] = v[i - a];
    }
  }
  const floor = noiseFloor(speed.filter(Number.isFinite));
  const moving = Number.isFinite(floor) ? ACTIVE_FLOOR_MULT * floor : 0;
  const active = (i: number) => Math.abs(series.volts[i]) >= activeVolts || Math.abs(speed[i]) > moving;

  const meas: number[] = [];
  const pred: number[] = [];
  const stepS = opts.stepS ?? PREDICT_STEP_S;
  for (const [a, b] of segs) {
    if (kind === 'velocity') {
      let v = speed[a];
      if (!Number.isFinite(v)) continue;
      model[a] = v;
      for (let k = a; k < b; k++) {
        v = stepSpeed(m, v, series.volts[k], NaN, t[k + 1] - t[k]);
        if (!Number.isFinite(v)) break;
        model[k + 1] = v;
        if (active(k + 1) && Number.isFinite(speed[k + 1])) {
          used[k + 1] = true;
          meas.push(speed[k + 1]);
          pred.push(v);
        }
      }
    } else {
      let j = a;
      for (let i = a; i < b; i++) {
        if (!Number.isFinite(speed[i])) continue;
        if (j <= i) j = i + 1;
        while (j <= b && t[j] - t[i] < stepS) j++;
        if (j > b) break;
        let v = speed[i];
        let p = position![i];
        for (let k = i; k < j; k++) {
          const dt = t[k + 1] - t[k];
          const next = stepSpeed(m, v, series.volts[k], p, dt);
          p += ((v + next) / 2) * dt;
          v = next;
        }
        if (!Number.isFinite(v) || !Number.isFinite(speed[j])) continue;
        model[j] = v;
        if (active(j) || active(i)) {
          used[j] = true;
          meas.push(speed[j]);
          pred.push(v);
        }
      }
    }
  }
  if (meas.length < minRows) {
    return fail('too-few', `Too few samples while the mechanism moved: ${meas.length.toLocaleString('en-US')} of the ${minRows} the check needs.`, segs.length);
  }
  const r2 = rSquared(meas, pred);
  if (!Number.isFinite(r2)) return fail('no-motion', 'The mechanism did not change speed in this recording, so there is nothing to compare.', segs.length);
  return { ...base, ok: true, code: null, reason: null, r2, n: meas.length, segments: segs.length };
}

// ------------------------------------------------------------------------------------------------- sessions

/** One checked recording of one mechanism, kept across sessions. */
export interface SessionR2 {
  /** The recording (stable when the same file is opened again). */
  id: string;
  /** When the recording started (ms since 1970). */
  startedAt: number;
  r2: number;
  /** The gains it was checked against (gainsKey). */
  gains: string;
}

/** The gains a session was checked against, rounded to 4 significant digits (a re-measured mechanism starts over). */
export function gainsKey(m: PlantModel): string {
  const r = (x: number) => (Number.isFinite(x) ? Number(x.toPrecision(4)).toString() : 'NaN');
  return `${m.model}|kS=${r(m.kS)}|kV=${r(m.kV)}|kA=${r(m.kA)}|kG=${r(m.kG)}`;
}

/** The history with `entry` added (an entry with the same id is replaced), oldest first, the newest `cap` kept. */
export function addSession(history: readonly SessionR2[], entry: SessionR2, cap: number = MAX_SESSIONS): SessionR2[] {
  const next = history.filter((s) => s.id !== entry.id).concat([entry]);
  next.sort((a, b) => a.startedAt - b.startedAt);
  return next.slice(Math.max(0, next.length - cap));
}

/** The sessions before `current` checked against the same gains, newest first. */
export function earlierSessions(history: readonly SessionR2[], current: Pick<SessionR2, 'id' | 'startedAt' | 'gains'>): SessionR2[] {
  return history
    .filter((s) => s.id !== current.id && s.gains === current.gains && s.startedAt < current.startedAt && Number.isFinite(s.r2))
    .sort((a, b) => b.startedAt - a.startedAt);
}

function median(xs: readonly number[]): number {
  const s = xs.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!s.length) return NaN;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

export type ModelVerdictLevel = 'ok' | 'warn' | 'fail';

export interface ModelVerdict {
  level: ModelVerdictLevel;
  /** The verdict in a few words (shown with its icon). */
  title: string;
  /** One sentence: what it means or what to do. */
  detail: string;
  /** R² fell from earlier sessions with the same gains: re-run Measure automatically. */
  changed: boolean;
  /** The earlier sessions' median R² it was compared with (NaN without earlier sessions). */
  reference: number;
}

/** Two decimals for an R² ("0.97"); a model worse than the mean is "below 0". */
export function r2Text(r2: number): string {
  if (!Number.isFinite(r2)) return 'not available';
  return r2 < 0 ? 'below 0' : r2.toFixed(2);
}

/** The verdict says how well the model matches, not which gain is off: "Show why" under it does that, from an offline
 *  bias fit that names only the gains the recording can identify (`plantBias.ts`). Its tooltip. */
export const SHOW_WHY_HINT = 'Show which gain looks off, when this recording can tell';

/**
 * The verdict for this session's R², given the earlier sessions with the same gains (earlierSessions, newest first):
 * a fall of R2_DROP or more from their median (the newest DRIFT_SESSIONS) is SOMETHING_CHANGED; otherwise R² of GOOD_R2
 * or more matches, KA_MIN_R2 or more fits loosely, and less does not match. Which gain is off is "Show why"
 * (SHOW_WHY_HINT).
 */
export function modelVerdict(r2: number, earlier: readonly SessionR2[] = []): ModelVerdict {
  const reference = median(earlier.slice(0, DRIFT_SESSIONS).map((s) => s.r2));
  if (Number.isFinite(reference) && reference - r2 >= R2_DROP) {
    return {
      level: 'warn',
      title: SOMETHING_CHANGED,
      detail: `R² fell from ${r2Text(reference)} in earlier sessions with these gains to ${r2Text(r2)}. Check for a loose belt, encoder, or gear, then measure again.`,
      changed: true,
      reference,
    };
  }
  if (r2 >= GOOD_R2) {
    return { level: 'ok', title: 'The model matches', detail: 'The measured gains still describe how the mechanism moved.', changed: false, reference };
  }
  if (r2 >= KA_MIN_R2) {
    return {
      level: 'warn',
      title: 'The model fits loosely',
      detail: 'Hard hits, game pieces, or a hand on the mechanism lower the match. If it moved freely, run Measure automatically again.',
      changed: false,
      reference,
    };
  }
  return {
    level: 'fail',
    title: 'The model does not match',
    detail: 'The measured gains do not describe how the mechanism moved. Run Measure automatically again.',
    changed: false,
    reference,
  };
}

// ------------------------------------------------------------------------------------------------- recordings

/** A recorded topic as the Model check reads it (a `TopicInfo`). */
export interface TopicLike {
  name: string;
  meta?: { role?: unknown; group?: unknown; units?: unknown; gain?: unknown; mech?: unknown; [k: string]: unknown } | null;
}

export type ModelGainName = 'kS' | 'kV' | 'kA' | 'kG';
const MODEL_GAINS: readonly ModelGainName[] = ['kS', 'kV', 'kA', 'kG'];

/** One mechanism a recording can be checked for: its measured and applied-volts topics, and its gain topics. */
export interface RecordedMechanism {
  /** The mechanism's name (the topics' meta.group, as `Kinetic.mechanism(name)` and KineticMechanismControl set it). */
  name: string;
  measured: string;
  volts: string;
  /** The measured topic's units ("in", "ticks/s"). */
  units: string;
  /** meta.mech.type on its Setpoint topic, when the robot code described it. */
  type: string | null;
  kind: PlantKind;
  gainTopics: Partial<Record<ModelGainName, string>>;
}

/**
 * The mechanisms in a recording's topics: every group with a `measured` topic and an `appliedVolts` topic (servos and
 * groups without volts are left out), sorted by name.
 */
export function recordedMechanisms(topics: readonly TopicLike[]): RecordedMechanism[] {
  const groups = new Map<string, { measured?: TopicLike; volts?: string; type?: string; gains: Partial<Record<ModelGainName, string>> }>();
  const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
  for (const t of topics) {
    const meta = t.meta ?? {};
    const group = str(meta.group);
    if (!group) continue;
    let g = groups.get(group);
    if (!g) groups.set(group, (g = { gains: {} }));
    const role = str(meta.role);
    if (role === 'measured') g.measured = t;
    else if (role === 'appliedVolts') g.volts = t.name;
    else if (role === 'gain') {
      const gain = str(meta.gain) as ModelGainName;
      if (MODEL_GAINS.includes(gain)) g.gains[gain] = t.name;
    }
    const mech = meta.mech as { type?: unknown } | null | undefined;
    if (mech && typeof mech === 'object' && str(mech.type)) g.type = str(mech.type).toLowerCase();
  }
  const out: RecordedMechanism[] = [];
  for (const [name, g] of groups) {
    if (!g.measured || !g.volts) continue;
    const units = str(g.measured.meta?.units);
    const kind = plantKind(g.type ?? null, units);
    if (!kind) continue;
    out.push({ name, measured: g.measured.name, volts: g.volts, units, type: g.type ?? null, kind, gainTopics: g.gains });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The speed units of a mechanism's measured topic: "in" becomes "in/s"; a speed unit stays as it is. */
export function speedUnits(units: string, kind: PlantKind): string {
  const u = units.trim();
  if (!u) return 'units/s';
  return kind === 'velocity' ? u : `${u}/s`;
}
