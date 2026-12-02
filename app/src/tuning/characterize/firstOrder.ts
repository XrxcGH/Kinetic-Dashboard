// First-order system identification from a step (DRIVE-TUNING-SPEC §3.5 HEADING_ID and TRANSLATIONAL_ID, with Pedro
// Pathing 3's guards; MECHANISM-TOOLS-SPEC §4.4.4 flywheel STEP and MAX SPEED runs).
// Model: speed / input = K·(1 − e^(−t/τ)). K is the mean of the last samples (default 15) divided by the input; τ is
// −1 / slope of a line fit of ln(K − speed/input) against t over the samples between 10% and 80% of K; kP = τ·α² / K for
// a chosen closed-loop speed-up α. Guards (as upstream Pedro): at least two window samples, a finite negative slope, and a
// finite positive kP; otherwise the result is refused with a message. Pure module, tested in node.
import { fitLine, rSquared } from './fit.ts';

export interface FirstOrderOptions {
  /** The step's input: motor power (Pedro tests) or volts (flywheel). Must be finite and nonzero. */
  input: number;
  /** Samples at the end averaged for K (default 15). */
  tail?: number;
  /** Window for the log-linear fit, as fractions of K (defaults 0.1 and 0.8). */
  lo?: number;
  hi?: number;
  /** Closed-loop speed-up for the kP heuristic (Pedro: heading 18.25, translational 10.2 and 6.2). kP is NaN without it. */
  alpha?: number;
  /** Use absolute speed and input (default true, as Pedro's tuners do). */
  abs?: boolean;
}

export type FirstOrderRefusal = 'bad-input' | 'too-few-samples' | 'no-motion' | 'window' | 'slope' | 'kp';

export interface FirstOrderResult {
  ok: boolean;
  code: FirstOrderRefusal | null;
  /** Plain-language reason when `ok` is false, else null. */
  reason: string | null;
  /** Steady speed per unit input. */
  K: number;
  /** Time constant in seconds. */
  tau: number;
  /** Feedforward from the model: kV = 1/K (input per unit speed), kA = τ/K (input per unit acceleration). */
  kV: number;
  kA: number;
  /** τ·α² / K, NaN when no α was given. A starting heuristic, not a measured value. */
  kP: number;
  /** The log-linear fit ln(K − speed/input) = intercept + slope·t. */
  slope: number;
  intercept: number;
  /** R² of the log-linear fit over the window. */
  logR2: number;
  /** R² of the fitted exponential against every finite sample (Kinetic's check shown beside Pedro's value). */
  modelR2: number;
  /** Sample indices used by the log-linear fit. */
  window: number[];
}

/** kP starting heuristic τ·α² / K. */
export function firstOrderKp(tau: number, K: number, alpha: number): number {
  return (tau * alpha * alpha) / K;
}

/** Speed the identified model predicts at time t (same time base as the fit), never past zero. */
export function firstOrderPredict(
  fit: Pick<FirstOrderResult, 'K' | 'slope' | 'intercept'>,
  input: number,
  t: number,
): number {
  const norm = Math.max(0, fit.K - Math.exp(fit.intercept + fit.slope * t));
  return norm * input;
}

function refused(partial: Partial<FirstOrderResult>, code: FirstOrderRefusal, reason: string): FirstOrderResult {
  return {
    K: NaN,
    tau: NaN,
    kV: NaN,
    kA: NaN,
    kP: NaN,
    slope: NaN,
    intercept: NaN,
    logR2: NaN,
    modelR2: NaN,
    window: [],
    ...partial,
    ok: false,
    code,
    reason,
  };
}

const pct = (f: number): string => `${Math.round(f * 100)}%`;

/** First-order identification from a step response: `t` in seconds, `v` the measured speed in any unit. */
export function firstOrderId(t: ArrayLike<number>, v: ArrayLike<number>, opts: FirstOrderOptions): FirstOrderResult {
  if (t.length !== v.length) throw new RangeError('firstOrderId: t and v must have the same length');
  const tail = Math.max(1, Math.floor(opts.tail ?? 15));
  const lo = opts.lo ?? 0.1;
  const hi = opts.hi ?? 0.8;
  const useAbs = opts.abs ?? true;
  const input = useAbs ? Math.abs(opts.input) : opts.input;
  if (!Number.isFinite(input) || input === 0) {
    return refused({}, 'bad-input', 'The test input must be a nonzero number.');
  }

  const n = t.length;
  if (n < tail) {
    return refused({}, 'too-few-samples', `Not enough samples: ${n} recorded, at least ${tail} needed.`);
  }
  const norm: number[] = new Array(n);
  for (let i = 0; i < n; i++) norm[i] = (useAbs ? Math.abs(v[i]) : v[i]) / input;

  let sum = 0;
  for (let i = n - tail; i < n; i++) sum += norm[i];
  const K = sum / tail;
  if (!Number.isFinite(K) || K <= 0) {
    return refused(
      { K },
      'no-motion',
      'No steady speed was measured. Check that it moved and that the encoder or sensor reads.',
    );
  }

  const window: number[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(t[i]) || !Number.isFinite(norm[i])) continue;
    if (norm[i] >= lo * K && norm[i] <= hi * K) {
      window.push(i);
      xs.push(t[i]);
      ys.push(Math.log(K - norm[i]));
    }
  }
  if (window.length < 2) {
    return refused(
      { K, window },
      'window',
      `Fewer than 2 samples between ${pct(lo)} and ${pct(hi)} of the steady speed. Log samples faster (a shorter loop time) and run the test again.`,
    );
  }

  const line = fitLine(xs, ys);
  const slope = line.slope;
  const intercept = line.intercept;
  if (!line.ok || !Number.isFinite(slope) || slope >= 0) {
    return refused(
      { K, window, slope, intercept },
      'slope',
      'The speed did not rise like a first-order system (the fitted slope is not negative). Run the test again.',
    );
  }
  const tau = -1 / slope;
  const kP = opts.alpha === undefined ? NaN : firstOrderKp(tau, K, opts.alpha);
  if (opts.alpha !== undefined && !(Number.isFinite(kP) && kP > 0)) {
    return refused(
      { K, tau, kV: 1 / K, kA: tau / K, slope, intercept, window, logR2: line.r2 },
      'kp',
      'The computed kP is not a positive number. Check the aggressiveness setting.',
    );
  }

  const fitted = { K, slope, intercept };
  const meas: number[] = new Array(n);
  const pred: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    meas[i] = norm[i];
    pred[i] = firstOrderPredict(fitted, 1, t[i]);
  }

  return {
    ok: true,
    code: null,
    reason: null,
    K,
    tau,
    kV: 1 / K,
    kA: tau / K,
    kP,
    slope,
    intercept,
    logR2: line.r2,
    modelR2: rSquared(meas, pred),
    window,
  };
}
