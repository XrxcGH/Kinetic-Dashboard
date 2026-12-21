// Error statistics of one recorded topic against another (PS3-AMENDMENT R25, K12-27; AdvantageScope's Statistics tab
// is the reference behavior), for the Recording viewer's Statistics view (pages/logs/StatisticsView.tsx).
//   Alignment: the Model check's (plant.ts alignSeries). Each measured sample is compared with the newest reference
//     sample at or before it (the reference is held, as the robot holds a setpoint); measured samples before the first
//     reference sample are left out.
//   Gaps: measured samples inside a Wi-Fi gap (plant.ts linkGaps, cut to the series) are left out, as in the Model check;
//     stretches with no measured samples (plant.ts sampleGaps) are reported with them (nothing is compared there).
//   Error = measured − reference (the sign of ffOverlay.ts velocityError), or |Error|. The angle-wrap option wraps the
//     difference into (−180, 180] degrees or (−π, π] radians before the sign is dropped.
//   Statistics: n, mean, RMS and peak |error| (drive/metrics.ts errorStats over characterize/fit.ts kahanSum), the
//     population standard deviation, and the 50th and 95th percentiles (linear interpolation between the closest ranks,
//     as a spreadsheet's PERCENTILE.INC).
//   Histogram: Sturges' rule, ⌈log2 n⌉ + 1 equal-width bins from the smallest to the largest error, at most MAX_BINS.
//     A bin holds the values at or above its left edge and below its right edge; the last bin also holds the largest.
// Pure module (no React, no store), node-importable, tested in node (tests/diag/errorStats.test.mjs).
import { kahanSum } from './characterize/fit.ts';
import { errorStats as peakAndRms } from './drive/metrics.ts';
import { wrapAngle } from './drive/units.ts';
import { alignSeries, inGap, MAX_SAMPLE_GAP_S, mergeGaps, sampleGaps, type TimeGap } from './plant.ts';

export type ErrorMode = 'error' | 'abs';
export type AngleUnit = 'deg' | 'rad';

/** Most histogram bins (Sturges' rule passes it at about 550 billion samples; this keeps bars readable). */
export const MAX_BINS = 40;

/** The bin rule in words, for the view's note. */
export const HISTOGRAM_RULE = `Sturges’ rule, with 1 + log2 n bins (rounded up, at most ${MAX_BINS}) of equal width from the smallest to the largest error`;

/** Roles whose value is an angle (protocol TOPIC_ROLES): the robot's heading, and a camera's bearing, tag yaw, tx, and ty. */
export const ANGLE_ROLES: readonly string[] = ['heading', 'bearing', 'tagYaw', 'tx', 'ty'];

/** What a topic's role and units say about it being an angle: `unit` is null when only the role says so. */
export function angleOf(topic: { units?: string | null; role?: string | null }): { angle: boolean; unit: AngleUnit | null } {
  const u = (topic.units ?? '').trim().toLowerCase();
  if (/^(deg|degs|degree|degrees|°)$/.test(u)) return { angle: true, unit: 'deg' };
  if (/^(rad|rads|radian|radians)$/.test(u)) return { angle: true, unit: 'rad' };
  if (u) return { angle: false, unit: null };
  return { angle: !!topic.role && ANGLE_ROLES.includes(topic.role), unit: null };
}

/** A difference wrapped into (−180, 180] degrees or (−π, π] radians. */
export function wrapDifference(d: number, unit: AngleUnit): number {
  if (unit === 'rad') return wrapAngle(d);
  if (!Number.isFinite(d)) return NaN;
  let a = d % 360;
  if (a <= -180) a += 360;
  else if (a > 180) a -= 360;
  return a;
}

/** The p-th percentile (0 to 100) of ascending `sorted`, interpolating between the closest ranks; NaN when empty. */
export function percentile(sorted: ArrayLike<number>, p: number): number {
  const n = sorted.length;
  if (!n) return NaN;
  const r = (Math.min(100, Math.max(0, p)) / 100) * (n - 1);
  const lo = Math.floor(r);
  const hi = Math.min(n - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (r - lo);
}

export interface ErrorSummary {
  /** Values summarized. */
  n: number;
  mean: number;
  /** √(mean value²). */
  rms: number;
  /** Population standard deviation (about the mean). */
  std: number;
  /** Largest |value|. */
  peak: number;
  /** Median. */
  p50: number;
  p95: number;
}

/** The statistics of finite `values` (every field NaN, n 0, when there are none). */
export function summarizeErrors(values: ArrayLike<number>): ErrorSummary {
  const v: number[] = [];
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) v.push(values[i]);
  const n = v.length;
  if (!n) return { n: 0, mean: NaN, rms: NaN, std: NaN, peak: NaN, p50: NaN, p95: NaN };
  const { peak, rms } = peakAndRms(v);
  const mean = kahanSum(v) / n;
  const std = Math.sqrt(kahanSum(v.map((x) => (x - mean) * (x - mean))) / n);
  const sorted = v.slice().sort((a, b) => a - b);
  return { n, mean, rms, std, peak, p50: percentile(sorted, 50), p95: percentile(sorted, 95) };
}

export interface Histogram {
  /** Bin edges, one more than the bins (empty with no values; two equal edges when every value is the same). */
  edges: number[];
  counts: number[];
  /** Bin width (0 when every value is the same). */
  width: number;
}

/** The histogram of finite `values` by HISTOGRAM_RULE. */
export function histogram(values: ArrayLike<number>, maxBins: number = MAX_BINS): Histogram {
  let min = Infinity;
  let max = -Infinity;
  let n = 0;
  for (let i = 0; i < values.length; i++) {
    const x = values[i];
    if (!Number.isFinite(x)) continue;
    n++;
    if (x < min) min = x;
    if (x > max) max = x;
  }
  if (!n) return { edges: [], counts: [], width: 0 };
  if (max === min) return { edges: [min, max], counts: [n], width: 0 };
  const k = Math.max(1, Math.min(Math.max(1, Math.floor(maxBins)), Math.ceil(Math.log2(n)) + 1));
  const width = (max - min) / k;
  const edges = Array.from({ length: k + 1 }, (_, i) => (i === k ? max : min + i * width));
  const counts = new Array<number>(k).fill(0);
  for (let i = 0; i < values.length; i++) {
    const x = values[i];
    if (!Number.isFinite(x)) continue;
    counts[Math.min(k - 1, Math.max(0, Math.floor((x - min) / width)))]++;
  }
  return { edges, counts, width };
}

export interface ErrorStatsOptions {
  /** Default 'error' (measured − reference). */
  mode?: ErrorMode;
  /** Wrap the difference as an angle in these units; null or absent = no wrap. */
  wrap?: AngleUnit | null;
  /** Wi-Fi gaps of the recording (plant.ts linkGaps). */
  gaps?: readonly TimeGap[];
  /** A longer stretch with no measured samples is reported as a gap (default MAX_SAMPLE_GAP_S). */
  maxGapS?: number;
  /** Default MAX_BINS. */
  maxBins?: number;
}

export interface ErrorStatsResult extends ErrorSummary {
  mode: ErrorMode;
  wrap: AngleUnit | null;
  /** Measured samples with a reference value at or before them (before the Wi-Fi gaps are left out). */
  aligned: number;
  /** Of those, the samples inside a Wi-Fi gap, left out. */
  gapSamples: number;
  /** Wi-Fi gaps inside the aligned series and stretches with no measured samples (plant.ts TimeGap), in time order. */
  gaps: TimeGap[];
  /** Per compared sample: its time (s) and its error (in the mode). */
  t: number[];
  error: number[];
  histogram: Histogram;
}

/**
 * The error of a measured topic against a reference topic from a recording's aligned columns (shared times in seconds;
 * null = no sample there), as `extractSeries` returns them.
 */
export function errorStatistics(
  times: ArrayLike<number>,
  measured: ArrayLike<number | null>,
  reference: ArrayLike<number | null>,
  opts: ErrorStatsOptions = {},
): ErrorStatsResult {
  const mode = opts.mode ?? 'error';
  const wrap = opts.wrap ?? null;
  const s = alignSeries(times, measured, reference);
  const n = s.t.length;
  const linkG = mergeGaps(
    (opts.gaps ?? [])
      .filter((g) => n > 0 && g.end > s.t[0] && g.start < s.t[n - 1])
      .map((g) => ({ ...g, start: Math.max(g.start, s.t[0]), end: Math.min(g.end, s.t[n - 1]) })),
  );
  const gaps = mergeGaps([...linkG, ...sampleGaps(s.t, opts.maxGapS ?? MAX_SAMPLE_GAP_S)]);
  const t: number[] = [];
  const error: number[] = [];
  let gapSamples = 0;
  for (let i = 0; i < n; i++) {
    if (inGap(linkG, s.t[i])) {
      gapSamples++;
      continue;
    }
    let e = s.measured[i] - s.volts[i];
    if (wrap) e = wrapDifference(e, wrap);
    if (mode === 'abs') e = Math.abs(e);
    if (!Number.isFinite(e)) continue;
    t.push(s.t[i]);
    error.push(e);
  }
  return { ...summarizeErrors(error), mode, wrap, aligned: n, gapSamples, gaps, t, error, histogram: histogram(error, opts.maxBins) };
}

/** The pair a view opens with: a mechanism's measured topic and its setpoint (or goal) when the recording has one, else
 *  the first two topics; null with fewer than two. */
export function defaultPair(topics: readonly { name: string; role?: string; group?: string }[]): [string, string] | null {
  for (const m of topics) {
    if (m.role !== 'measured' || !m.group) continue;
    const ref = topics.find((r) => r.group === m.group && r.role === 'setpoint') ?? topics.find((r) => r.group === m.group && r.role === 'goal');
    if (ref) return [m.name, ref.name];
  }
  return topics.length >= 2 ? [topics[0].name, topics[1].name] : null;
}
