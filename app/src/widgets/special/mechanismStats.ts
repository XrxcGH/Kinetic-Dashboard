// Mechanism view: error statistics over a time window, and the OpMode runs the AUTO and TELEOP windows cover.
import type { StatsWindow } from './mechanismView.ts';

export interface Series {
  t: number[];
  v: number[];
}

/**
 * Error = target - measured at every sample time of either series, each held from its last sample at or before (times
 * before both have a sample are skipped).  Same sign as the robot's Error topic.  The robot sends a value only when it
 * changes, so holding is what the robot had.
 */
export function errorSeries(target: Series | undefined, measured: Series | undefined): Series {
  const out: Series = { t: [], v: [] };
  if (!target || !measured || !target.t.length || !measured.t.length) return out;
  let i = 0;
  let j = 0;
  let tv: number | null = null;
  let mv: number | null = null;
  while (i < target.t.length || j < measured.t.length) {
    const ti = i < target.t.length ? target.t[i] : Infinity;
    const tj = j < measured.t.length ? measured.t[j] : Infinity;
    const t = Math.min(ti, tj);
    while (i < target.t.length && target.t[i] === t) tv = target.v[i++];
    while (j < measured.t.length && measured.t[j] === t) mv = measured.v[j++];
    if (tv == null || mv == null) continue;
    out.t.push(t);
    out.v.push(tv - mv);
  }
  return out;
}

export interface ErrorStats {
  /** Points used: the error held every `dt` seconds through the window. */
  n: number;
  /** Seconds of the window that had an error to hold. */
  seconds: number;
  mean: number;
  rms: number;
  /** Largest |error|. */
  max: number;
  /** Histogram counts over [-edge, edge] in equal bins. */
  bins: number[];
  edge: number;
}

/** Resampling step of errorStats (s): 20 points a second, so the statistics weigh time, not how often values changed. */
export const STATS_DT = 0.05;

/**
 * Mean, RMS, max |error|, and a symmetric histogram over t0..t1, time weighted: the error is held from each sample
 * (the robot sends a value when it changes) and read every `dt` seconds, starting at the first sample at or before
 * t0 (or the first one inside the window).  Null when the window has no error to hold.
 */
export function errorStats(s: Series | undefined, t0: number, t1: number, nBins = 9, dt = STATS_DT): ErrorStats | null {
  if (!s || !s.t.length || !(t1 >= t0)) return null;
  // the last sample at or before t0, else the first after it
  let k = 0;
  while (k + 1 < s.t.length && s.t[k + 1] <= t0) k++;
  if (s.t[k] > t1) return null;
  const start = Math.max(t0, s.t[k]);
  const steps = Math.min(200000, Math.floor((t1 - start) / dt + 1e-9));
  let n = 0;
  let sum = 0;
  let sq = 0;
  let max = 0;
  const vals: number[] = [];
  for (let q = 0; q <= steps; q++) {
    const t = start + q * dt;
    while (k + 1 < s.t.length && s.t[k + 1] <= t) k++;
    const v = s.v[k];
    if (!Number.isFinite(v)) continue;
    n++;
    sum += v;
    sq += v * v;
    max = Math.max(max, Math.abs(v));
    vals.push(v);
  }
  if (!n) return null;
  const edge = max > 0 ? max : 1;
  const bins = new Array<number>(nBins).fill(0);
  for (const v of vals) bins[Math.min(nBins - 1, Math.max(0, Math.floor(((v + edge) / (2 * edge)) * nBins)))]++;
  return { n, seconds: steps * dt, mean: sum / n, rms: Math.sqrt(sq / n), max, bins, edge };
}

/** An OpMode run seen while the app was open (robot seconds; t1 null while it runs). */
export interface Phase {
  kind: 'auto' | 'teleop';
  t0: number;
  t1: number | null;
}

/** The phase list after the running OpMode's kind is `kind` (null = none) at robot time `now`; at most 20 kept. */
export function trackPhase(phases: readonly Phase[], kind: 'auto' | 'teleop' | null, now: number): Phase[] {
  const last = phases[phases.length - 1];
  if (last && last.t1 == null && last.kind === kind) return phases as Phase[];
  const out = phases.map((p) => (p.t1 == null ? { ...p, t1: now } : p));
  if (kind) out.push({ kind, t0: now, t1: null });
  return out.slice(-20);
}

/** The time range [t0, t1] (robot seconds) a window covers, or null when it has no data yet (no AUTO run seen). */
export function windowRange(win: StatsWindow, now: number, visibleSince: number, phases: readonly Phase[]): [number, number] | null {
  if (win === 'last10') return [now - 10, now];
  if (win === 'last30') return [now - 30, now];
  if (win === 'visible') return [Math.min(visibleSince, now), now];
  for (let i = phases.length - 1; i >= 0; i--) {
    const p = phases[i];
    if (p.kind === win) return [p.t0, p.t1 ?? now];
  }
  return null;
}
