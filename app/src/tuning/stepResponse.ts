// Step-response statistics from topic history (setpoint vs measurement): rise time, overshoot, settling time,
// steady-state error, and dips (a flywheel slowing down when a ball is fed).
import type { Series } from '../robot/history';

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
}

export function lowerIndex(t: number[], x: number): number {
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Value of a step-held series at time x (last sample at or before x), NaN before the first sample. */
export function heldAt(s: Series | undefined, x: number): number {
  if (!s || !s.t.length) return NaN;
  const i = lowerIndex(s.t, x + 1e-9) - 1;
  return i >= 0 ? s.v[i] : NaN;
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
  const start = lowerIndex(meas.t, tStep);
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
    const s0 = lowerIndex(meas.t, settledAt);
    let sum = 0;
    let n = 0;
    let inDip = false;
    let dipStart = 0;
    let dipMin = Infinity;
    for (let i = s0; i < meas.t.length; i++) {
      const a = meas.v[i];
      const e = a - to;
      if (Math.abs(e) <= band) {
        sum += e;
        n++;
      }
      if (!inDip && e < -band) {
        inDip = true;
        dipStart = meas.t[i];
        dipMin = a;
      } else if (inDip) {
        if (a < dipMin) dipMin = a;
        if (e >= -band) {
          inDip = false;
          stats.dips++;
          stats.dipPct = to !== 0 ? ((to - dipMin) / Math.abs(to)) * 100 : null;
          stats.dipRecovery = meas.t[i] - dipStart;
        }
      }
    }
    if (inDip) {
      stats.dips++;
      stats.dipPct = to !== 0 ? ((to - dipMin) / Math.abs(to)) * 100 : null;
      stats.dipRecovery = null;
    }
    if (n) {
      stats.steadyErr = sum / n;
      stats.steadyErrPct = to !== 0 ? (stats.steadyErr / Math.abs(to)) * 100 : null;
    }
  }
  return stats;
}
