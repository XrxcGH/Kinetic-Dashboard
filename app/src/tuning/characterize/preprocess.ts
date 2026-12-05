// SysId-style preprocessing for "Measure automatically" (MECHANISM-TOOLS-SPEC §4.4.2), with Kinetic's FTC changes.
//
// What SysId does (FilteringUtils.cpp, in our own words): an automatic velocity noise floor (the RMS deviation of the
// velocity from its 9-sample moving average), quasistatic rows with zero volts or a velocity under the floor dropped, an
// optional median filter, and dynamic tests trimmed from the peak of sgn(v)·a to where |v| first passes 90% of the top
// speed (plus a minimum step time).
//
// What Kinetic changes for FTC: velocity comes from the timestamped encoder position by a nonuniform difference over at
// least 50 ms (the hub's velocity is kept only as a cross-check, because it can wrap and it lags), and acceleration from a
// nonuniform difference that uses each sample's real dt (FTC loops jitter between 5 and 50 ms). Both come from
// `derivative.ts`. Velocity, acceleration, and volts all describe the same stretch of time: by default each is averaged
// over the sample's difference window twice (a triangle over two windows), which keeps encoder ticks from swamping the
// acceleration; `accel: 'central'` uses the three-point nonuniform central difference of the window velocity instead
// (one window, noisier). A row's volts act from its time to the next row's (the robot sends the power after it reads).
//
// Kinetic also fits the coasts (0 V, still moving) that follow each part of the RAMP and STEP tests. SysId drops
// zero-volt rows because a mechanism at rest says nothing, but a mechanism coasting above the noise floor follows the same
// model (a = α·v + γ·sgn v + gravity), and those rows pin kA: in an FTC mechanism's short dynamic test a 50 ms window sees
// only a few rows between the acceleration peak and 90% of the top speed (the lift and arm fixtures keep one or two).
// Samples near a change of part or of the volts' sign are dropped, because their windows straddle the change.
//
// Every sample keeps a stable id (`<recording>:<index>`), so an exclusion set made by box select survives a rerun, and
// every dropped sample says why. Pure module (no React, no store), node-importable, tested in node.
import { centralDifference, differenceWindow, MIN_VELOCITY_WINDOW_S, velocityFromPosition } from './derivative.ts';
import { updateExclusion, type SelectBox } from './fit.ts';

/** The parts of a characterization run: the four tests, named like the SysId test-state strings (§4.4.5), and the
 *  coasts after them (exported to SysId as `none`). */
export type CharPart =
  | 'quasistatic-forward'
  | 'quasistatic-reverse'
  | 'dynamic-forward'
  | 'dynamic-reverse'
  | 'coast-forward'
  | 'coast-reverse';

export const CHAR_PARTS: readonly CharPart[] = [
  'quasistatic-forward',
  'quasistatic-reverse',
  'dynamic-forward',
  'dynamic-reverse',
  'coast-forward',
  'coast-reverse',
];

export const isQuasistatic = (p: CharPart): boolean => p.startsWith('quasistatic');
export const isDynamic = (p: CharPart): boolean => p.startsWith('dynamic');
export const isCoast = (p: CharPart): boolean => p.startsWith('coast');
export const isForward = (p: CharPart): boolean => p.endsWith('forward');

/** One contiguous recording (one test command): every sample, with the part of the test it belongs to. */
export interface CharRecording {
  /** Stable id, unique within a session (sample ids are `<id>:<index>`). */
  id: string;
  /** Seconds, never decreasing. */
  t: ArrayLike<number>;
  /** Mechanism units (in, deg, rev, ...), already zeroed and sign-corrected by the calibration. */
  position: ArrayLike<number>;
  /** Applied volts; row i's volts act from t[i] to t[i + 1]. */
  volts: ArrayLike<number>;
  /** Part of the test per sample (null: not part of a test, such as a coast between parts). */
  part: ArrayLike<CharPart | null>;
  /** The hub's velocity in mechanism units per second: a cross-check only, never fitted. */
  hubVelocity?: ArrayLike<number>;
  /** Arm only: the angle from horizontal in radians, per sample. */
  angleRad?: ArrayLike<number>;
  /** Soft limits in mechanism units: samples outside them (with `limitMargin`) are dropped. */
  limits?: { min: number; max: number } | null;
}

export interface PreprocessOptions {
  /** Shortest velocity window in seconds (default 0.05, the spec's 50 ms). */
  minWindowS?: number;
  /** Samples in the noise-floor moving average (default 9, as SysId). */
  noiseWindow?: number;
  /** Median filter on velocity before anything else (odd number of samples; default 1 = off). */
  medianWindow?: number;
  /** The smallest position step the encoder reports, in mechanism units (1 / ticks per unit). A velocity under one step
   *  per window is not trusted as motion. Default 0 (noise floor only). */
  positionStep?: number;
  /** Dynamic parts keep at least this long after the acceleration peak, in seconds (default 0). */
  minStepTimeS?: number;
  /** Acceleration method (see the header): 'window' (default) or 'central'. */
  accel?: 'window' | 'central';
  /** Samples this close (s) to a change of part or of the volts' sign are dropped; their windows straddle it. Default
   *  max(0.1, the median window). */
  edgeGuardS?: number;
  /** Margin outside the soft limits that still counts as inside (mechanism units, default 0.5). */
  limitMargin?: number;
}

export type DropReason =
  | 'no-part'
  | 'not-finite'
  | 'no-window'
  | 'edge'
  | 'outside-limits'
  | 'zero-volts'
  | 'below-noise-floor'
  | 'before-peak-acceleration'
  | 'past-90-percent-speed';

/** Plain words for each drop reason (for the plot's legend and the CSV). */
export const DROP_TEXT: Record<DropReason, string> = {
  'no-part': 'Not part of a test (coasting between parts).',
  'not-finite': 'A reading is missing.',
  'no-window': 'Too close to the start or end for a 50 ms velocity window.',
  edge: 'Too close to a change of test or direction.',
  'outside-limits': 'Outside the soft limits.',
  'zero-volts': 'No volts applied.',
  'below-noise-floor': 'Slower than the velocity noise floor.',
  'before-peak-acceleration': 'Before the peak acceleration of the dynamic test.',
  'past-90-percent-speed': 'Past 90% of the top speed of the dynamic test.',
};

export interface CharSample {
  /** `<recording>:<index>`. */
  id: string;
  recording: string;
  index: number;
  part: CharPart | null;
  t: number;
  position: number;
  /** Velocity the fit uses (units/s), aligned with `acceleration` and `volts`. */
  velocity: number;
  /** Velocity from position over one window (units/s), before the alignment average. */
  windowVelocity: number;
  /** Units/s². */
  acceleration: number;
  /** Volts that acted over the same stretch of time as `velocity` and `acceleration`. */
  volts: number;
  /** The row's own applied volts (acting from `t` to the next row's time). */
  appliedVolts: number;
  hubVelocity: number;
  angleRad: number;
  /** Why the sample is left out, or null when the fit may use it. */
  drop: DropReason | null;
}

export interface PartSummary {
  part: CharPart;
  /** Samples labeled with this part. */
  samples: number;
  /** Samples kept (drop is null). */
  kept: number;
  /** Velocity noise floor (units/s) used for this part: max(SysId's floor, one position step per window). */
  velocityFloor: number;
  /** SysId's automatic floor alone. */
  noiseFloor: number;
  /** Dynamic parts: the kept time span [start, end] in seconds, or null. */
  trim: { start: number; end: number } | null;
  /** Largest |velocity| of the part (units/s). */
  topSpeed: number;
  /** Position covered by the kept samples (units). */
  travel: number;
}

export interface PreparedRecording {
  id: string;
  samples: CharSample[];
  parts: PartSummary[];
  /** Median difference-window length in seconds. */
  windowS: number;
}

// ---------------------------------------------------------------------------------------------------------- helpers

/** Centered moving average over `window` samples; near the ends the window shrinks evenly on both sides, so it stays
 *  centered (a straight line averages to itself everywhere). Non-finite samples are skipped. */
export function movingAverage(x: ArrayLike<number>, window: number): number[] {
  const n = x.length;
  const h = Math.max(0, Math.floor(window / 2));
  const out: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    let m = 0;
    const r = Math.min(h, i, n - 1 - i);
    for (let k = i - r; k <= i + r; k++) {
      if (Number.isFinite(x[k])) {
        s += x[k];
        m++;
      }
    }
    out[i] = m ? s / m : NaN;
  }
  return out;
}

/** SysId's automatic noise floor: the RMS deviation of x from its centered `window`-sample moving average (default 9).
 *  NaN with fewer than `window` finite samples. */
export function noiseFloor(x: ArrayLike<number>, window = 9): number {
  const avg = movingAverage(x, window);
  let s = 0;
  let m = 0;
  for (let i = 0; i < x.length; i++) {
    if (Number.isFinite(x[i]) && Number.isFinite(avg[i])) {
      s += (x[i] - avg[i]) ** 2;
      m++;
    }
  }
  return m >= window ? Math.sqrt(s / m) : NaN;
}

/** Centered median filter over `window` samples (odd; 1 or less returns a copy). Non-finite samples are skipped. */
export function medianFilter(x: ArrayLike<number>, window: number): number[] {
  const n = x.length;
  const out: number[] = Array.from(x as ArrayLike<number>);
  if (!(window > 1)) return out;
  const h = Math.floor(window / 2);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(x[i])) continue;
    const w: number[] = [];
    for (let k = Math.max(0, i - h); k <= Math.min(n - 1, i + h); k++) if (Number.isFinite(x[k])) w.push(x[k]);
    w.sort((a, b) => a - b);
    out[i] = w.length % 2 ? w[(w.length - 1) / 2] : (w[w.length / 2 - 1] + w[w.length / 2]) / 2;
  }
  return out;
}

/** The time average of x over each sample's difference window, by the trapezoid rule (NaN where no window fits). */
export function windowAverage(t: ArrayLike<number>, x: ArrayLike<number>, minWindowS = MIN_VELOCITY_WINDOW_S): number[] {
  const out: number[] = new Array(t.length);
  for (let i = 0; i < t.length; i++) {
    const w = differenceWindow(t, i, minWindowS);
    if (!w) {
      out[i] = NaN;
      continue;
    }
    let s = 0;
    for (let m = w[0]; m < w[1]; m++) s += ((x[m] + x[m + 1]) / 2) * (t[m + 1] - t[m]);
    out[i] = s / (t[w[1]] - t[w[0]]);
  }
  return out;
}

/** The volts that acted over each sample's difference window: row m's volts hold from t[m] to t[m + 1]. */
export function heldVolts(t: ArrayLike<number>, volts: ArrayLike<number>, minWindowS = MIN_VELOCITY_WINDOW_S): number[] {
  const out: number[] = new Array(t.length);
  for (let i = 0; i < t.length; i++) {
    const w = differenceWindow(t, i, minWindowS);
    if (!w) {
      out[i] = NaN;
      continue;
    }
    let s = 0;
    for (let m = w[0]; m < w[1]; m++) s += volts[m] * (t[m + 1] - t[m]);
    out[i] = s / (t[w[1]] - t[w[0]]);
  }
  return out;
}

function median(xs: number[]): number {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

// ------------------------------------------------------------------------------------------------------- preprocess

/** Preprocesses one recording: derivatives over the whole of it (so windows near a part's ends see real data), then
 *  the drops (edges, limits, SysId's quasistatic floor, and the dynamic trim) per part. */
export function preprocessRecording(rec: CharRecording, opts: PreprocessOptions = {}): PreparedRecording {
  const n = rec.t.length;
  for (const [name, arr] of [
    ['position', rec.position],
    ['volts', rec.volts],
    ['part', rec.part],
  ] as const) {
    if (arr.length !== n) throw new RangeError(`preprocessRecording: ${name} must have the same length as t`);
  }
  const minWindowS = opts.minWindowS ?? MIN_VELOCITY_WINDOW_S;
  const t = Array.from(rec.t);
  const pos = Array.from(rec.position);
  const volts = Array.from(rec.volts);

  const raw = velocityFromPosition(t, pos, minWindowS);
  const v1 = medianFilter(raw, opts.medianWindow ?? 1);
  let vFit: number[];
  let aFit: number[];
  let VFit: number[];
  if (opts.accel === 'central') {
    vFit = v1;
    aFit = centralDifference(t, v1);
    VFit = heldVolts(t, volts, minWindowS);
  } else {
    vFit = windowAverage(t, v1, minWindowS);
    aFit = velocityFromPosition(t, v1, minWindowS);
    VFit = windowAverage(t, heldVolts(t, volts, minWindowS), minWindowS);
  }
  const spans: number[] = [];
  for (let i = 0; i < n; i++) {
    const w = differenceWindow(t, i, minWindowS);
    spans.push(w ? t[w[1]] - t[w[0]] : NaN);
  }
  const windowS = median(spans);
  const guardS = opts.edgeGuardS ?? Math.max(0.1, Number.isFinite(windowS) ? windowS : minWindowS);
  const margin = opts.limitMargin ?? 0.5;

  // changes of part or of the volts' sign inside the recording (the recording's own start is not a change)
  const changes: number[] = [];
  for (let i = 1; i < n; i++) {
    if (rec.part[i] !== rec.part[i - 1] || volts[i] * volts[i - 1] < 0) changes.push(t[i]);
  }

  const samples: CharSample[] = [];
  for (let i = 0; i < n; i++) {
    const s: CharSample = {
      id: `${rec.id}:${i}`,
      recording: rec.id,
      index: i,
      part: rec.part[i] ?? null,
      t: t[i],
      position: pos[i],
      velocity: vFit[i],
      windowVelocity: v1[i],
      acceleration: aFit[i],
      volts: VFit[i],
      appliedVolts: volts[i],
      hubVelocity: rec.hubVelocity ? rec.hubVelocity[i] : NaN,
      angleRad: rec.angleRad ? rec.angleRad[i] : NaN,
      drop: null,
    };
    if (!s.part) s.drop = 'no-part';
    else if (!Number.isFinite(t[i]) || !Number.isFinite(pos[i]) || !Number.isFinite(volts[i])) s.drop = 'not-finite';
    else if (![s.velocity, s.acceleration, s.volts].every(Number.isFinite)) s.drop = 'no-window';
    else if (rec.angleRad && !Number.isFinite(s.angleRad)) s.drop = 'not-finite';
    else if (i === 0 || i === n - 1) s.drop = 'no-window';
    else if (changes.some((c) => Math.abs(t[i] - c) < guardS)) s.drop = 'edge';
    else if (rec.limits && (pos[i] < rec.limits.min - margin || pos[i] > rec.limits.max + margin)) s.drop = 'outside-limits';
    samples.push(s);
  }

  const parts: PartSummary[] = [];
  for (const part of CHAR_PARTS) {
    const mine = samples.filter((s) => s.part === part);
    if (!mine.length) continue;
    const floorBase = noiseFloor(
      mine.map((s) => s.windowVelocity),
      opts.noiseWindow ?? 9,
    );
    const stepFloor = opts.positionStep && windowS > 0 ? opts.positionStep / windowS : 0;
    const velocityFloor = Math.max(Number.isFinite(floorBase) ? floorBase : 0, stepFloor);
    let topSpeed = 0;
    for (const s of mine) if (Number.isFinite(s.velocity)) topSpeed = Math.max(topSpeed, Math.abs(s.velocity));
    for (const s of mine) {
      if (s.drop) continue;
      if (isQuasistatic(part) && s.volts === 0) s.drop = 'zero-volts';
      else if (!(Math.abs(s.velocity) > velocityFloor)) s.drop = 'below-noise-floor';
    }
    let trim: PartSummary['trim'] = null;
    if (isDynamic(part)) {
      // SysId's dynamic trim: from the peak of sgn(v)·a to where |v| first passes 90% of the top speed
      let peak = -1;
      for (let k = 0; k < mine.length; k++) {
        const s = mine[k];
        if (s.drop) continue;
        const sa = Math.sign(s.velocity) * s.acceleration;
        if (peak < 0 || sa > Math.sign(mine[peak].velocity) * mine[peak].acceleration) peak = k;
      }
      if (peak >= 0) {
        const tPeak = mine[peak].t;
        const minEnd = tPeak + (opts.minStepTimeS ?? 0);
        let end = mine.length - 1;
        for (let k = peak; k < mine.length; k++) {
          if (Math.abs(mine[k].velocity) > 0.9 * topSpeed && mine[k].t >= minEnd) {
            end = k - 1;
            break;
          }
        }
        end = Math.max(end, peak);
        for (let k = 0; k < mine.length; k++) {
          if (mine[k].drop) continue;
          if (k < peak) mine[k].drop = 'before-peak-acceleration';
          else if (k > end) mine[k].drop = 'past-90-percent-speed';
        }
        trim = { start: tPeak, end: mine[end].t };
      }
    }
    const kept = mine.filter((s) => !s.drop);
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of kept) {
      lo = Math.min(lo, s.position);
      hi = Math.max(hi, s.position);
    }
    parts.push({
      part,
      samples: mine.length,
      kept: kept.length,
      velocityFloor,
      noiseFloor: floorBase,
      trim,
      topSpeed,
      travel: kept.length ? hi - lo : 0,
    });
  }
  return { id: rec.id, samples, parts, windowS };
}

/** Preprocesses several recordings with the same options. */
export function preprocess(recs: readonly CharRecording[], opts: PreprocessOptions = {}): PreparedRecording[] {
  return recs.map((r) => preprocessRecording(r, opts));
}

/** Every sample of the prepared recordings, in order. */
export function allSamples(prepared: readonly PreparedRecording[]): CharSample[] {
  return prepared.flatMap((p) => p.samples);
}

// ------------------------------------------------------------------------------------------------------- exclusion

/** The user's box-select exclusions: sample ids (stable across reruns of the preprocessing). */
export type ExclusionSet = ReadonlySet<string>;

/** A new exclusion set after a box select over the samples drawn at (x(s), y(s)): 'exclude' (key E) adds the samples
 *  inside, 'include' (key I) takes them out. Dropped samples are never drawn, so they never change. */
export function boxSelect(
  current: ExclusionSet,
  samples: readonly CharSample[],
  x: (s: CharSample) => number,
  y: (s: CharSample) => number,
  box: SelectBox,
  mode: 'exclude' | 'include',
): Set<string> {
  const drawn = samples.filter((s) => !s.drop);
  const before = drawn.map((s) => current.has(s.id));
  const after = updateExclusion(
    before,
    drawn.map(x),
    drawn.map(y),
    box,
    mode,
  );
  const next = new Set(current);
  drawn.forEach((s, i) => {
    if (after[i]) next.add(s.id);
    else next.delete(s.id);
  });
  return next;
}

// ---------------------------------------------------------------------------------------------- test-sample tables

/** Units per radian for the angle of an arm in mechanism units. */
export function unitsPerRadian(units: string): number {
  const u = units.trim().toLowerCase();
  if (u === 'rad' || u === 'radian' || u === 'radians') return 1;
  if (u === 'rev' || u === 'rot' || u === 'revolution' || u === 'revolutions') return 1 / (2 * Math.PI);
  return 180 / Math.PI; // deg
}

/** The mechanism test parameters this module needs (as the app sends them with RAMP and STEP). */
export interface SampleTableParams {
  type?: string;
  units: string;
  ticksPerUnit: number;
  calibration?: { zeroTicks?: number; encoderSign?: number; horizontalTicks?: number | null } | null;
  limits?: { min: number; max: number } | null;
}

/**
 * A `testSamples` table (columns `tNanos`, `appliedVolts`, `position` in ticks, `velocity` in ticks/s, and `aux1`, the
 * test's phase) as one recording: RAMP phases 1 and 3 are the quasistatic parts and STEP phase 1 the dynamic part, each
 * named forward or reverse by the sign of its volts; the later phases (the 0 V coasts) are coast parts named after the
 * part before them (`coasts: false` leaves them out of the fit; they still feed the derivatives).
 * Position is zeroed and sign-corrected by the calibration; an arm with a horizontal calibration gets its angle.
 */
export function recordingFromTestSamples(
  id: string,
  test: 'RAMP' | 'STEP',
  table: { columns: readonly string[]; rows: ReadonlyArray<ReadonlyArray<number | null>> },
  params: SampleTableParams,
  opts: { coasts?: boolean } = {},
): CharRecording {
  const coasts = opts.coasts ?? true;
  const at = new Map(table.columns.map((c, i) => [c, i]));
  const col = (name: string, required = true): number[] => {
    const i = at.get(name);
    if (i === undefined) {
      if (required) throw new RangeError(`recordingFromTestSamples: no ${name} column`);
      return [];
    }
    return table.rows.map((r) => (r[i] === null || r[i] === undefined ? NaN : Number(r[i])));
  };
  const tpu = params.ticksPerUnit;
  const zero = params.calibration?.zeroTicks ?? 0;
  const sign = params.calibration?.encoderSign ?? 1;
  const t = col('tNanos').map((x) => x / 1e9);
  const ticks = col('position');
  const volts = col('appliedVolts');
  const phase = col('aux1');
  const hubTicks = col('velocity', false);
  const position = ticks.map((p) => ((p - zero) * sign) / tpu);
  const parts: (CharPart | null)[] = new Array(t.length).fill(null);
  const fitted = test === 'RAMP' ? [1, 3] : [1];
  let dir = 'forward';
  const phases = [...new Set(phase)].sort((a, b) => a - b);
  for (const ph of phases) {
    let kind: string | null = null;
    if (fitted.includes(ph)) {
      let sum = 0;
      for (let i = 0; i < t.length; i++) if (phase[i] === ph && Number.isFinite(volts[i])) sum += volts[i];
      dir = sum >= 0 ? 'forward' : 'reverse';
      kind = test === 'RAMP' ? 'quasistatic' : 'dynamic';
    } else if (coasts && ph > 1) kind = 'coast';
    if (!kind) continue;
    const part = `${kind}-${dir}` as CharPart;
    for (let i = 0; i < t.length; i++) if (phase[i] === ph) parts[i] = part;
  }
  const rec: CharRecording = { id, t, position, volts, part: parts, limits: params.calibration ? params.limits ?? null : null };
  if (hubTicks.length) rec.hubVelocity = hubTicks.map((v) => (v * sign) / tpu);
  const horizontal = params.calibration?.horizontalTicks;
  if ((params.type ?? '') === 'arm' && typeof horizontal === 'number' && Number.isFinite(horizontal)) {
    const ticksPerRad = tpu * unitsPerRadian(params.units);
    rec.angleRad = ticks.map((p) => ((p - horizontal) * sign) / ticksPerRad);
  }
  return rec;
}
