// The Vision accuracy test's math: the marks to place the robot
// on (default 24, 48, 72, and 96 in from a tag, at 0 and 30 degrees off the way it faces), per-mark stats from the
// recorded frames of the robot's vision pose (bias in x, y, and heading against the mark, std dev, and dropout), the
// expected error from the pinhole estimates (estimates, not measurements), suggested estimator std devs, and the
// CSV text.  Pure: no imports, so node tests load this file; pages/vision/AccuracyTest.tsx reads the robot and draws.
//
// Frame: everything is in Kinetic's FTC frame (inches from the field center, heading in radians counterclockwise from
// +X), the frame field/tagLayouts.ts layoutInKineticFrame gives.  A mark is the robot center, facing the tag.
//
// The suggestion matches KineticPoseEstimator: an accepted single-tag frame gets std devs visionStdDevs(xIn, yIn,
// headingRad) times the distance factor 1 + d^2 / kd (d = the tag range in inches, kd = distanceScaleIn2, default
// 46,500 in^2).  So each mark's measured error, divided by the factor at its distance, is an estimate of the base std
// devs; the suggestion is their root mean square over the marks with enough samples, rounded up.
//
// The distance-scale fit: with marks at two or more distances, each mark's position error
// is fitted against d^2 as a straight line, error = base + slope * d^2, which is base * (1 + d^2 / kd) with
// kd = base / slope.  It fits the error itself (root mean square of x and y), not squared residuals.  When the fit
// holds, the std dev suggestion divides by the fitted factor, so its line and distanceScaleIn2's line go together.

/** The default mark distances (in, from the tag) and angles (degrees off the way the tag faces, counterclockwise). */
export const DEFAULT_DISTANCES_IN: readonly number[] = [24, 48, 72, 96];
export const DEFAULT_ANGLES_DEG: readonly number[] = [0, 30];
/** Samples recorded per mark by default, and the fewest that give a result. */
export const DEFAULT_SAMPLES = 30;
export const MIN_SAMPLES = 5;
/** Samples allowed per mark (the input's range). */
export const SAMPLES_RANGE = { min: MIN_SAMPLES, max: 500 } as const;
/** Distances and angles the mark inputs accept. */
export const DISTANCE_RANGE_IN = { min: 6, max: 200 } as const;
export const ANGLE_RANGE_DEG = { min: -80, max: 80 } as const;
/** The most marks one test holds. */
export const MAX_MARKS = 24;
/** How often a frame is read while a mark records (ms). */
export const SAMPLE_PERIOD_MS = 100;
/** A mark stops recording after this many frames for each sample asked for (dropouts included). */
export const FRAMES_PER_SAMPLE_LIMIT = 4;

/** KineticPoseEstimator's defaults: kd (distanceScaleIn2) and visionStdDevs(8, 8, 0.5). */
export const ESTIMATOR_KD_IN2 = 46500;
export const ESTIMATOR_DEFAULT_STD: Readonly<StdDevs> = { xIn: 8, yIn: 8, headingRad: 0.5 };
/** The smallest suggestion (a zero std dev would make the estimator trust vision completely). */
export const STD_FLOOR: Readonly<StdDevs> = { xIn: 0.25, yIn: 0.25, headingRad: 0.01 };

/** Error model (estimates, verified=false): range error per inch of range, and the bearing error it assumes. */
export const RANGE_ERROR_PER_IN = 1 / 2000; // 1 px of tag size: about 3% at 60 in and 5% at 100 in
export const BEARING_ERROR_DEG = 1; // 1 degree: about 1.75 in lateral at 100 in

const RAD = Math.PI / 180;

export interface StdDevs {
  xIn: number;
  yIn: number;
  headingRad: number;
}

/** A tag on the field (Kinetic's FTC frame): position in inches, `yawDeg` the way it faces, from +X counterclockwise. */
export interface TagSpot {
  id: number;
  x: number;
  y: number;
  yawDeg: number;
}

/** One place to put the robot: its center `distanceIn` from the tag, `angleDeg` off the tag's facing, facing the tag. */
export interface Mark {
  id: string;
  distanceIn: number;
  angleDeg: number;
  x: number;
  y: number;
  headingRad: number;
}

/** An angle wrapped to (-pi, pi]. */
export function wrapRad(a: number): number {
  let r = a % (2 * Math.PI);
  if (r <= -Math.PI) r += 2 * Math.PI;
  else if (r > Math.PI) r -= 2 * Math.PI;
  return r + 0;
}

/** The mark `distanceIn` from the tag at `angleDeg` off the way it faces, with the robot facing the tag. */
export function markPose(tag: TagSpot, distanceIn: number, angleDeg: number): Mark {
  const dir = (tag.yawDeg + angleDeg) * RAD;
  return {
    id: `${distanceIn}@${angleDeg}`,
    distanceIn,
    angleDeg,
    x: tag.x + distanceIn * Math.cos(dir),
    y: tag.y + distanceIn * Math.sin(dir),
    headingRad: wrapRad(dir + Math.PI),
  };
}

/** Every mark, one angle at a time (each angle is one line out from the tag), distances in the order given. */
export function buildMarks(tag: TagSpot, distancesIn: readonly number[], anglesDeg: readonly number[]): Mark[] {
  const out: Mark[] = [];
  for (const a of anglesDeg) for (const d of distancesIn) out.push(markPose(tag, d, a));
  return out.slice(0, MAX_MARKS);
}

/** Whether a mark leaves room for the robot inside the field (half = half the field side, in; margin = half a robot). */
export function markOnField(mark: Pick<Mark, 'x' | 'y'>, halfIn: number, marginIn = 9): boolean {
  return Math.abs(mark.x) <= halfIn - marginIn && Math.abs(mark.y) <= halfIn - marginIn;
}

/** A list of numbers typed with commas or spaces, kept in range and without repeats; `problems` are plain sentences. */
export function parseNumberList(text: string, range: { min: number; max: number }, what: string): { values: number[]; problems: string[] } {
  const parts = text.split(/[\s,;]+/).filter((s) => s !== '');
  const values: number[] = [];
  const problems: string[] = [];
  for (const p of parts) {
    const n = Number(p);
    if (!Number.isFinite(n)) problems.push(`"${p}" is not a number.`);
    else if (n < range.min || n > range.max) problems.push(`${what} must be from ${range.min} to ${range.max}; ${p} is not.`);
    else if (!values.includes(n)) values.push(n);
  }
  if (!parts.length) problems.push(`Enter at least one ${what.toLowerCase()}.`);
  return { values, problems };
}

// ------------------------------------------------------------------------------------------------ frames

/** One frame read while a mark records: the vision pose [x, y, heading] in the FTC frame, or null (no valid pose). */
export type FrameSample = readonly [number, number, number] | null;

/** What a tick adds: a sample (a new valid pose), nothing (the same pose again), or a dropout (no valid pose). */
export type FrameKind = 'sample' | 'skip' | 'drop';

/** A tick's kind: `valid` = the pose is there, fresh, and not all zero; `ts` = its value time, `lastTs` = the last sample's. */
export function classifyFrame(valid: boolean, ts: number | undefined, lastTs: number | undefined): FrameKind {
  if (!valid) return 'drop';
  return ts != null && ts === lastTs ? 'skip' : 'sample';
}

// ------------------------------------------------------------------------------------------------ stats

export interface MarkStats {
  /** Valid poses recorded. */
  samples: number;
  /** Frames over the window: samples plus dropouts. */
  frames: number;
  /** Frames with no valid pose, 0 to 1. */
  dropout: number;
  /** Mean of (vision pose - mark): inches, inches, radians.  NaN with no sample. */
  bias: StdDevs;
  /** Sample std dev of the vision pose about its mean: inches, inches, radians.  NaN with fewer than 2 samples. */
  sd: StdDevs;
  /** Distance from the mark to the mean vision position (in). */
  meanErrorIn: number;
  /** At least the fewest samples for a result. */
  enough: boolean;
}

function sampleSd(values: readonly number[], mean: number): number {
  if (values.length < 2) return NaN;
  let s = 0;
  for (const v of values) s += (v - mean) * (v - mean);
  return Math.sqrt(s / (values.length - 1));
}

/** The stats of one mark from its frames (null frames are dropouts). */
export function markStats(mark: Pick<Mark, 'x' | 'y' | 'headingRad'>, frames: readonly FrameSample[], minSamples = MIN_SAMPLES): MarkStats {
  const poses = frames.filter((f): f is readonly [number, number, number] => f != null);
  const n = poses.length;
  const dx = poses.map((p) => p[0] - mark.x);
  const dy = poses.map((p) => p[1] - mark.y);
  const dh = poses.map((p) => wrapRad(p[2] - mark.headingRad));
  const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);
  const bx = mean(dx);
  const by = mean(dy);
  // Heading: the circular mean, then the spread of the wrapped differences about it.
  const bh = n ? Math.atan2(mean(dh.map(Math.sin)), mean(dh.map(Math.cos))) : NaN;
  const hAbout = dh.map((v) => wrapRad(v - bh));
  return {
    samples: n,
    frames: frames.length,
    dropout: frames.length ? (frames.length - n) / frames.length : 0,
    bias: { xIn: bx, yIn: by, headingRad: bh },
    sd: { xIn: sampleSd(dx, bx), yIn: sampleSd(dy, by), headingRad: sampleSd(hAbout, 0) },
    meanErrorIn: n ? Math.hypot(bx, by) : NaN,
    enough: n >= Math.max(2, minSamples),
  };
}

// ------------------------------------------------------------------------------------------------ error model

/** The estimator's distance factor at a tag range (in): 1 + d^2 / kd (KineticPoseEstimator.distanceFactor). */
export function distanceFactor(rangeIn: number, kd = ESTIMATOR_KD_IN2): number {
  return 1 + (rangeIn * rangeIn) / kd;
}

export interface ExpectedError {
  /** Along the line to the tag, from 1 px of tag size error (in). */
  rangeIn: number;
  /** Across it, from a 1 degree bearing error (in). */
  lateralIn: number;
  /** Both together (in). */
  totalIn: number;
}

/** The pinhole estimate of the position error at a distance from the tag (an estimate, not a measurement). */
export function expectedError(distanceIn: number): ExpectedError {
  const rangeIn = distanceIn * distanceIn * RANGE_ERROR_PER_IN;
  const lateralIn = distanceIn * Math.tan(BEARING_ERROR_DEG * RAD);
  return { rangeIn, lateralIn, totalIn: Math.hypot(rangeIn, lateralIn) };
}

// ------------------------------------------------------------------------------------------------ suggestion

export interface MarkResult {
  mark: Mark;
  stats: MarkStats;
}

export interface StdDevSuggestion extends StdDevs {
  /** Marks the suggestion used (those with enough samples). */
  marks: number;
}

const roundUp = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;
const clean = (v: number, digits: number) => Number(v.toFixed(digits)) + 0;

/**
 * Suggested inputs of KineticPoseEstimator.visionStdDevs(xIn, yIn, headingRad): per mark with enough samples and each
 * axis, sqrt(bias^2 + sd^2) / distanceFactor(distance); the root mean square over the marks, rounded up (0.01 in,
 * 0.001 rad) and at least STD_FLOOR.  Null when no mark has enough samples.
 */
export function suggestStdDevs(results: readonly MarkResult[], kd = ESTIMATOR_KD_IN2): StdDevSuggestion | null {
  const used = results.filter((r) => r.stats.enough);
  if (!used.length) return null;
  const axis = (pick: (s: StdDevs) => number) => {
    let sum = 0;
    for (const r of used) {
      const b = pick(r.stats.bias);
      const s = pick(r.stats.sd);
      const e = Math.hypot(Number.isFinite(b) ? b : 0, Number.isFinite(s) ? s : 0) / distanceFactor(r.mark.distanceIn, kd);
      sum += e * e;
    }
    return Math.sqrt(sum / used.length);
  };
  return {
    xIn: clean(Math.max(STD_FLOOR.xIn, roundUp(axis((s) => s.xIn), 0.01)), 2),
    yIn: clean(Math.max(STD_FLOOR.yIn, roundUp(axis((s) => s.yIn), 0.01)), 2),
    headingRad: clean(Math.max(STD_FLOOR.headingRad, roundUp(axis((s) => s.headingRad), 0.001)), 3),
    marks: used.length,
  };
}

/** The heading std dev for MegaTag 2: so large that the estimator does not use its heading. */
export const MEGATAG2_HEADING_STD = 999;

/**
 * The suggestion for a MegaTag 2 pose: its heading is the one that the robot sent, so it looks perfect on a robot that
 * stands still, and is late in a turn.
 */
export function forMegaTag2(s: StdDevSuggestion): StdDevSuggestion {
  return { ...s, headingRad: MEGATAG2_HEADING_STD };
}

/** The Java line that applies a suggestion. */
export function stdDevSnippet(s: StdDevs, variable = 'estimator'): string {
  return `${variable}.visionStdDevs(${s.xIn}, ${s.yIn}, ${s.headingRad});`;
}

// ------------------------------------------------------------------------------------------------ distance-scale fit

/** The fit needs marks with enough samples at distances at least this far apart (in). */
export const FIT_MIN_SPAN_IN = 12;
/** A fitted kd outside this range (in^2) is not suggested: about 4.6x and 1.004x at 60 in. */
export const KD_FIT_RANGE_IN2 = { min: 1000, max: 1_000_000 } as const;
/** A fitted kd is rounded to this step (in^2), like the default 46,500. */
export const KD_FIT_STEP_IN2 = 100;

/** Why there is no fit: too few distances, the error does not grow with distance, or it grows too fast for the model. */
export type DistanceScaleFitProblem = 'distances' | 'flat' | 'steep';

export type DistanceScaleFit =
  | {
      ok: true;
      /** The fitted distanceScaleIn2 (in^2), rounded to KD_FIT_STEP_IN2, inside KD_FIT_RANGE_IN2. */
      kdIn2: number;
      /** The fitted position error at zero range (in), the line's base. */
      baseIn: number;
      /** Marks and distinct distances used. */
      marks: number;
      distances: number;
    }
  | { ok: false; problem: DistanceScaleFitProblem; marks: number; distances: number };

/** A mark's position error: the root mean square of x and y, each sqrt(bias^2 + sd^2) (in). */
export function positionErrorIn(s: Pick<MarkStats, 'bias' | 'sd'>): number {
  const axis = (b: number, sd: number) => Math.hypot(Number.isFinite(b) ? b : 0, Number.isFinite(sd) ? sd : 0);
  const ex = axis(s.bias.xIn, s.sd.xIn);
  const ey = axis(s.bias.yIn, s.sd.yIn);
  return Math.sqrt((ex * ex + ey * ey) / 2);
}

/**
 * Fits KineticPoseEstimator.distanceScaleIn2 from the marks with enough samples: an ordinary least-squares line of
 * positionErrorIn against d^2 (one point per mark), kd = intercept / slope.  No fit with fewer than two distances
 * FIT_MIN_SPAN_IN apart, with a slope that is not positive or a kd above the range ('flat'), or with an intercept that
 * is not positive or a kd below the range ('steep').
 */
export function fitDistanceScale(results: readonly MarkResult[]): DistanceScaleFit {
  const used = results.filter((r) => r.stats.enough);
  const ds = used.map((r) => r.mark.distanceIn);
  const distances = new Set(ds).size;
  const base = { marks: used.length, distances };
  if (!used.length || Math.max(...ds) - Math.min(...ds) < FIT_MIN_SPAN_IN) return { ok: false, problem: 'distances', ...base };
  const u = ds.map((d) => d * d);
  const e = used.map((r) => positionErrorIn(r.stats));
  const n = used.length;
  const uMean = u.reduce((s, v) => s + v, 0) / n;
  const eMean = e.reduce((s, v) => s + v, 0) / n;
  let suu = 0;
  let sue = 0;
  for (let i = 0; i < n; i++) {
    suu += (u[i] - uMean) * (u[i] - uMean);
    sue += (u[i] - uMean) * (e[i] - eMean);
  }
  const slope = sue / suu;
  const intercept = eMean - slope * uMean;
  if (!(slope > 0)) return { ok: false, problem: 'flat', ...base };
  if (!(intercept > 0)) return { ok: false, problem: 'steep', ...base };
  const kd = Math.round(intercept / slope / KD_FIT_STEP_IN2) * KD_FIT_STEP_IN2;
  if (kd > KD_FIT_RANGE_IN2.max) return { ok: false, problem: 'flat', ...base };
  if (kd < KD_FIT_RANGE_IN2.min) return { ok: false, problem: 'steep', ...base };
  return { ok: true, kdIn2: kd, baseIn: intercept, ...base };
}

/** The kd the suggestion uses: the fitted one when there is a fit, else the estimator's default. */
export function suggestionKd(fit: DistanceScaleFit | null): number {
  return fit?.ok ? fit.kdIn2 : ESTIMATOR_KD_IN2;
}

/** The Java line that applies a fitted distance scale. */
export function distanceScaleSnippet(kdIn2: number, variable = 'estimator'): string {
  return `${variable}.distanceScaleIn2(${kdIn2});`;
}

// ------------------------------------------------------------------------------------------------ CSV

/** The mark table's CSV columns, units in the names. */
export const CSV_COLUMNS = [
  'layout',
  'tag',
  'distance_in',
  'angle_deg',
  'mark_x_in',
  'mark_y_in',
  'mark_heading_deg',
  'samples',
  'frames',
  'dropout_pct',
  'bias_x_in',
  'bias_y_in',
  'bias_heading_deg',
  'std_x_in',
  'std_y_in',
  'std_heading_deg',
  'mean_error_in',
  'expected_error_in_estimate',
  'distance_factor',
] as const;

/** The suggestion block's CSV columns. */
export const CSV_SUGGESTION_COLUMNS = ['suggested_std_x_in', 'suggested_std_y_in', 'suggested_std_heading_rad', 'marks_used', 'kd_in2', 'kd_source'] as const;

const num = (v: number, digits: number) => (Number.isFinite(v) ? String(clean(v, digits)) : '');
const csvCell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/**
 * The CSV text: one row per mark (CSV_COLUMNS; a mark not recorded has empty stats), then a blank line and the
 * suggestion block (CSV_SUGGESTION_COLUMNS; empty values when there is no suggestion; kd_source is "fit" when kd is the
 * distance-scale fit, else "default").  LF line endings.
 */
export function accuracyCsv(
  layoutName: string,
  tagId: number,
  marks: readonly Mark[],
  stats: Readonly<Record<string, MarkStats | undefined>>,
  suggestion: StdDevSuggestion | null,
  kd = ESTIMATOR_KD_IN2,
  kdFitted = false,
): string {
  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (const m of marks) {
    const s = stats[m.id];
    const deg = (r: number) => r / RAD;
    lines.push(
      [
        csvCell(layoutName),
        String(tagId),
        num(m.distanceIn, 2),
        num(m.angleDeg, 2),
        num(m.x, 2),
        num(m.y, 2),
        num(deg(m.headingRad), 2),
        s ? String(s.samples) : '',
        s ? String(s.frames) : '',
        s ? num(s.dropout * 100, 1) : '',
        s ? num(s.bias.xIn, 3) : '',
        s ? num(s.bias.yIn, 3) : '',
        s ? num(deg(s.bias.headingRad), 3) : '',
        s ? num(s.sd.xIn, 3) : '',
        s ? num(s.sd.yIn, 3) : '',
        s ? num(deg(s.sd.headingRad), 3) : '',
        s ? num(s.meanErrorIn, 3) : '',
        num(expectedError(m.distanceIn).totalIn, 3),
        num(distanceFactor(m.distanceIn, kd), 4),
      ].join(','),
    );
  }
  lines.push('', CSV_SUGGESTION_COLUMNS.join(','));
  const source = kdFitted ? 'fit' : 'default';
  lines.push(
    suggestion
      ? [String(suggestion.xIn), String(suggestion.yIn), String(suggestion.headingRad), String(suggestion.marks), String(kd), source].join(',')
      : ['', '', '', '0', String(kd), source].join(','),
  );
  return `${lines.join('\n')}\n`;
}

// ------------------------------------------------------------------------------------------------ synthetic frames

/**
 * Made-up frames for a mark (tests and the UI audit's seed only): a fixed bias plus noise that grows with distance
 * like the pinhole estimate, and every `dropEvery`-th frame dropped.  Deterministic (a small linear congruential generator).
 */
export function syntheticFrames(mark: Mark, count: number, seed = 1, dropEvery = 0): FrameSample[] {
  let state = (seed * 2654435761) >>> 0 || 1;
  const rnd = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296 - 0.5;
  };
  const e = expectedError(mark.distanceIn);
  const out: FrameSample[] = [];
  for (let i = 0; i < count; i++) {
    if (dropEvery > 0 && i % dropEvery === dropEvery - 1) {
      out.push(null);
      continue;
    }
    out.push([
      mark.x + 0.02 * mark.distanceIn + rnd() * 2 * e.totalIn,
      mark.y - 0.01 * mark.distanceIn + rnd() * 2 * e.totalIn,
      wrapRad(mark.headingRad + 0.5 * RAD + rnd() * 2 * RAD),
    ]);
  }
  return out;
}
