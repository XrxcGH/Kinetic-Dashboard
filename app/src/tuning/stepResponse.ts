// Step-response statistics from topic history (setpoint vs measurement): rise time, overshoot, settling time,
// steady-state error, and dips (a flywheel slowing down when a ball is fed).
// MECHANISM-TOOLS-SPEC §4.6.2 adds optional fields that keep the existing ones as they were: the
// 10-to-90% rise time, dead time, peak time, settling time to 2% and 5%, ITAE, and a per-cycle table for repeated steps
// (`stepMetrics`, `findSteps`, `stepCycles`). Node-importable (the imports have the .ts extension).
import { HOLD_GAP_S, endAfter, type Series } from '../robot/history.ts';
import { lowerBound } from '../lib/num.ts';

export interface StepStats {
  stepAt: number | null; // robot s of the last setpoint step
  from: number;
  to: number;
  riseTime: number | null; // s, from the step to 90 % of the change
  overshootPct: number | null; // % of the step size
  settlingTime: number | null; // s, until it stays inside the band for 0.3 s
  steadyErr: number | null; // mean(measurement - setpoint) once settled
  steadyErrPct: number | null;
  dipPct: number | null; // last dip below the band, % of the setpoint
  dipRecovery: number | null; // s, from leaving the band to coming back
  dips: number;
  band: number;
  // ---- optional: filled when a step was found; null when the response never got there
  /** s, from 10% to 90% of the change. */
  rise1090?: number | null;
  /** s, from the step until the measurement first moves `DEAD_TIME_FRAC` of the change toward the new setpoint. */
  deadTime?: number | null;
  /** s, from the step to the overshoot's peak (null without overshoot). */
  peakTime?: number | null;
  /** s, from the step until it stays within 2% (or 5%) of the change around the setpoint to the end of the window. */
  settling2?: number | null;
  settling5?: number | null;
  /** ∫ (t − step) · |measurement − setpoint| dt over the window, in units·s². */
  itae?: number | null;
  /** One row per step when the lookback holds two or more steps (oldest first). */
  cycles?: StepCycle[];
}

/** The §4.6.2 metrics of one step. */
export interface StepMetrics {
  stepAt: number;
  from: number;
  to: number;
  /** s, from the step to 90% of the change (the same rule as `StepStats.riseTime`). */
  riseTime: number | null;
  rise1090: number | null;
  deadTime: number | null;
  /** % of the step size. */
  overshootPct: number | null;
  peakTime: number | null;
  settling2: number | null;
  settling5: number | null;
  itae: number | null;
  /** Mean of measurement − setpoint over the last 20% of the window (at least the last sample). */
  steadyErr: number | null;
  /** The window's end (s): the next step or the end of the data. */
  endAt: number;
}

/** One row of the per-cycle table. */
export type StepCycle = StepMetrics;

/** Fraction of the change the measurement must move before the dead time ends (Kinetic design value: above encoder
 *  noise on a typical step, small enough to read the delay rather than the rise). */
export const DEAD_TIME_FRAC = 0.02;

/** Value of a step-held series at time x (last sample at or before x), NaN before the first sample. */
export function heldAt(s: Series | undefined, x: number): number {
  if (!s || !s.t.length) return NaN;
  const i = lowerBound(s.t, x + 1e-9) - 1;
  return i >= 0 ? s.v[i] : NaN;
}

/** heldAt for a graph: NaN also after a lost link, until the next sample. */
export function knownAt(s: Series | undefined, x: number): number {
  const i = s ? lowerBound(s.t, x + 1e-9) - 1 : -1;
  if (!s || i < 0) return NaN;
  const end = endAfter(s, i);
  return end != null && x > end ? NaN : s.v[i];
}

/** The most samples a response graph draws. */
const MAX_POINTS = 1500;

/**
 * The times a response graph draws: the samples from t0 on (thinned to MAX_POINTS), now, and, where the value stood
 * still, a point just before the next sample (or at a lost link, and just after it), so a change is drawn as a step.
 */
export function plotTimes(s: Series, t0: number, now: number): number[] {
  const xs: number[] = [];
  const i0 = Math.max(0, lowerBound(s.t, t0) - 1);
  const stride = Math.max(1, Math.ceil((s.t.length - i0) / MAX_POINTS));
  for (let i = i0; i < s.t.length; i++) {
    const gap = i > i0 && s.t[i] - s.t[i - 1] > HOLD_GAP_S;
    if (gap) {
      const end = endAfter(s, i - 1);
      if (end != null) xs.push(end);
      xs.push(end != null && end + 0.001 < s.t[i] ? end + 0.001 : s.t[i] - 0.001);
    }
    if (gap || (i - i0) % stride === 0) xs.push(s.t[i]);
  }
  xs.push(Math.max(now, s.t[s.t.length - 1]));
  return xs;
}

export function computeStepStats(
  setpoint: Series | undefined,
  meas: Series | undefined,
  opts: { bandFrac: number; bandFloor: number; minStep: number; lookbackS: number; now: number },
): StepStats {
  const empty: StepStats = {
    stepAt: null, from: NaN, to: NaN, riseTime: null, overshootPct: null, settlingTime: null, steadyErr: null, steadyErrPct: null,
    dipPct: null, dipRecovery: null, dips: 0, band: NaN,
  };
  if (!setpoint || !setpoint.t.length || !meas || !meas.t.length) return empty;
  const t0w = opts.now - opts.lookbackS;
  // last step inside the lookback window
  let k = -1;
  for (let i = setpoint.t.length - 1; i > 0; i--) {
    if (setpoint.t[i] < t0w) break;
    const d = Math.abs(setpoint.v[i] - setpoint.v[i - 1]);
    if (d >= Math.max(opts.minStep, Math.abs(setpoint.v[i]) * 0.05)) {
      k = i;
      break;
    }
  }
  const to = setpoint.v[setpoint.t.length - 1];
  const band = Math.max(Math.abs(to) * opts.bandFrac, opts.bandFloor);
  const stats: StepStats = { ...empty, to, band };
  const tStep = k >= 0 ? setpoint.t[k] : Math.max(setpoint.t[setpoint.t.length - 1], t0w);
  // if the setpoint changed after the step without being a "step" (tiny changes), use the last sample time
  const from = k >= 0 ? setpoint.v[k - 1] : NaN;
  stats.from = from;
  stats.stepAt = k >= 0 ? tStep : null;
  const start = lowerBound(meas.t, tStep);
  let rise: number | null = null;
  let peak = -Infinity;
  let trough = Infinity;
  let settledAt: number | null = null;
  let runStart: number | null = null;
  const up = !(from > to);
  for (let i = start; i < meas.t.length; i++) {
    const t = meas.t[i];
    const a = meas.v[i];
    if (k >= 0 && rise == null && Number.isFinite(from) && to !== from && (a - from) / (to - from) >= 0.9) rise = t - tStep;
    if (settledAt == null) {
      if (a > peak) peak = a;
      if (a < trough) trough = a;
      if (Math.abs(a - to) <= band) {
        if (runStart == null) runStart = t;
        if (t - runStart >= 0.3) settledAt = runStart;
      } else runStart = null;
    }
  }
  stats.riseTime = rise;
  if (k >= 0 && Number.isFinite(from) && to !== from) {
    const over = up ? peak - to : to - trough;
    stats.overshootPct = Math.max(0, (over / Math.abs(to - from)) * 100);
  }
  if (settledAt != null) {
    if (k >= 0) stats.settlingTime = settledAt - tStep;
    // steady-state error and dips after settling
    const s0 = lowerBound(meas.t, settledAt);
    let sum = 0;
    let n = 0;
    let inDip = false;
    let dipStart = 0;
    let dipMin = Infinity;
    const sign = to < 0 ? -1 : 1; // running in reverse, a dip is a rise toward 0
    for (let i = s0; i < meas.t.length; i++) {
      const a = meas.v[i];
      const e = a - to;
      if (Math.abs(e) <= band) {
        sum += e;
        n++;
      }
      if (!inDip && e * sign < -band) {
        inDip = true;
        dipStart = meas.t[i];
        dipMin = a * sign;
      } else if (inDip) {
        if (a * sign < dipMin) dipMin = a * sign;
        if (e * sign >= -band) {
          inDip = false;
          stats.dips++;
          stats.dipPct = to !== 0 ? ((to * sign - dipMin) / Math.abs(to)) * 100 : null;
          stats.dipRecovery = meas.t[i] - dipStart;
        }
      }
    }
    if (inDip) {
      stats.dips++;
      stats.dipPct = to !== 0 ? ((to * sign - dipMin) / Math.abs(to)) * 100 : null;
      stats.dipRecovery = null;
    }
    if (n) {
      stats.steadyErr = sum / n;
      stats.steadyErrPct = to !== 0 ? (stats.steadyErr / Math.abs(to)) * 100 : null;
    }
  }
  if (k >= 0 && Number.isFinite(from) && to !== from) {
    const m = stepMetrics(meas, tStep, from, to, Math.max(opts.now, meas.t[meas.t.length - 1]));
    stats.rise1090 = m.rise1090;
    stats.deadTime = m.deadTime;
    stats.peakTime = m.peakTime;
    stats.settling2 = m.settling2;
    stats.settling5 = m.settling5;
    stats.itae = m.itae;
  }
  const cycles = stepCycles(setpoint, meas, { minStep: opts.minStep, from: t0w, to: opts.now });
  if (cycles.length >= 2) stats.cycles = cycles;
  return stats;
}

/** Linear-interpolated time where the series first crosses `level` going toward it from `start` (index ≥ i0). */
function crossing(meas: Series, i0: number, i1: number, up: boolean, level: number): number | null {
  for (let i = i0; i < i1; i++) {
    const a = meas.v[i];
    if (!Number.isFinite(a)) continue;
    if (up ? a >= level : a <= level) {
      if (i === i0) return meas.t[i];
      const b = meas.v[i - 1];
      if (!Number.isFinite(b) || a === b) return meas.t[i];
      return meas.t[i - 1] + ((level - b) / (a - b)) * (meas.t[i] - meas.t[i - 1]);
    }
  }
  return null;
}

/** Settling: the time after which every sample stays within `frac` of |to − from| around `to` (null when the last
 *  sample is outside). Measured from the step. */
function settling(meas: Series, i0: number, i1: number, tStep: number, to: number, size: number, frac: number): number | null {
  const band = frac * size;
  let last = -1;
  for (let i = i0; i < i1; i++) if (Number.isFinite(meas.v[i]) && Math.abs(meas.v[i] - to) > band) last = i;
  if (last === i1 - 1) return null;
  if (last < 0) return i0 < i1 ? Math.max(0, meas.t[i0] - tStep) : null;
  // between the last sample outside and the first inside: where the line enters the band
  const a = meas.v[last];
  const b = meas.v[last + 1];
  const edge = a > to ? to + band : to - band;
  const f = a !== b ? (edge - a) / (b - a) : 1;
  return meas.t[last] + Math.min(1, Math.max(0, f)) * (meas.t[last + 1] - meas.t[last]) - tStep;
}

/**
 * The §4.6.2 metrics of one step from `from` to `to` at `tStep`, over the measurement up to `tEnd` (the next step or the
 * end of the data). Times are seconds from the step; a metric the response never reached is null.
 */
export function stepMetrics(meas: Series, tStep: number, from: number, to: number, tEnd: number): StepMetrics {
  const out: StepMetrics = {
    stepAt: tStep, from, to, riseTime: null, rise1090: null, deadTime: null, overshootPct: null, peakTime: null,
    settling2: null, settling5: null, itae: null, steadyErr: null, endAt: tEnd,
  };
  const size = Math.abs(to - from);
  if (!(size > 0) || !Number.isFinite(from) || !Number.isFinite(to)) return out;
  const up = to > from;
  const i0 = lowerBound(meas.t, tStep);
  const i1 = lowerBound(meas.t, tEnd + 1e-9);
  if (i1 - i0 < 2) return out;
  const at = (frac: number) => from + frac * (to - from);
  const t10 = crossing(meas, i0, i1, up, at(0.1));
  const t90 = crossing(meas, i0, i1, up, at(0.9));
  const tDead = crossing(meas, i0, i1, up, at(DEAD_TIME_FRAC));
  if (t90 !== null) out.riseTime = t90 - tStep;
  if (t10 !== null && t90 !== null) out.rise1090 = t90 - t10;
  if (tDead !== null) out.deadTime = tDead - tStep;
  // overshoot and its peak
  let peak = -Infinity;
  let peakT = NaN;
  for (let i = i0; i < i1; i++) {
    const a = meas.v[i];
    if (!Number.isFinite(a)) continue;
    const over = up ? a - to : to - a;
    if (over > peak) {
      peak = over;
      peakT = meas.t[i];
    }
  }
  out.overshootPct = Math.max(0, (peak / size) * 100);
  out.peakTime = peak > 0 ? peakT - tStep : null;
  out.settling2 = settling(meas, i0, i1, tStep, to, size, 0.02);
  out.settling5 = settling(meas, i0, i1, tStep, to, size, 0.05);
  // ITAE by the trapezoid rule
  let itae = 0;
  for (let i = i0 + 1; i < i1; i++) {
    const a = meas.v[i - 1];
    const b = meas.v[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const ta = meas.t[i - 1] - tStep;
    const tb = meas.t[i] - tStep;
    itae += ((ta * Math.abs(a - to) + tb * Math.abs(b - to)) / 2) * (tb - ta);
  }
  out.itae = itae;
  // steady error over the last 20% of the window
  const tTail = meas.t[i0] + 0.8 * (meas.t[i1 - 1] - meas.t[i0]);
  let sum = 0;
  let n = 0;
  for (let i = lowerBound(meas.t, tTail); i < i1; i++) {
    if (Number.isFinite(meas.v[i])) {
      sum += meas.v[i] - to;
      n++;
    }
  }
  out.steadyErr = n ? sum / n : null;
  return out;
}

/** Indices of the setpoint steps between `from` and `to` (s): a change of at least max(minStep, 5% of the new value),
 *  the same rule `computeStepStats` uses. */
export function findSteps(setpoint: Series, opts: { minStep: number; from?: number; to?: number }): number[] {
  const out: number[] = [];
  const lo = opts.from ?? -Infinity;
  const hi = opts.to ?? Infinity;
  for (let i = 1; i < setpoint.t.length; i++) {
    if (setpoint.t[i] < lo || setpoint.t[i] > hi) continue;
    const d = Math.abs(setpoint.v[i] - setpoint.v[i - 1]);
    if (d >= Math.max(opts.minStep, Math.abs(setpoint.v[i]) * 0.05)) out.push(i);
  }
  return out;
}

/** The per-cycle table: `stepMetrics` for every step between `from` and `to`, each window ending at the next step. */
export function stepCycles(
  setpoint: Series | undefined,
  meas: Series | undefined,
  opts: { minStep: number; from?: number; to?: number },
): StepCycle[] {
  if (!setpoint || !meas || !setpoint.t.length || !meas.t.length) return [];
  const steps = findSteps(setpoint, opts);
  const end = Math.min(opts.to ?? Infinity, meas.t[meas.t.length - 1]);
  return steps.map((k, j) => {
    const tEnd = j + 1 < steps.length ? setpoint.t[steps[j + 1]] : end;
    return stepMetrics(meas, setpoint.t[k], setpoint.v[k - 1], setpoint.v[k], tEnd);
  });
}
