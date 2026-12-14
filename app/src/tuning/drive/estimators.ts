// Pedro Pathing parity estimators (DRIVE-TUNING-SPEC §3.5 VMAX, DECEL, HEADING_BRAKE, HEADING_ID, BRAKE,
// TRANSLATIONAL_ID, PREDICTIVE_BRAKE; §3.6). The written value is the library's own estimator, so a number means what
// Pedro expects; each result also carries Kinetic's check (plateau, linear v(t) slope, R², spread over trials).
//   - Max velocity: mean of the last 10 abs(velocity) samples before the distance was passed (Kinetic refuses fewer than
//     10; Pedro's buffer starts filled with zeros instead).
//   - Natural deceleration: mean finite-difference acceleration from the power cut until the speed falls to the stop
//     speed (Foresight: absolute value, in/s²; Pedro 2 zero-power acceleration: signed along the travel, so negative).
//   - Braking curves: distance (or angle) = a·v + b·v² through the origin (quadOrigin.ts).
//   - Foresight kP and kV: first-order ID (firstOrder.ts) with Pedro's α: heading 12; translational primary 10.2 and
//     secondary 6.2 with the 2.5 in breakpoint; coast kV = 1/K, brake kV = 0.85 × coast kV (forward run only).
// Pure module, tested in node.
import { fitLine, kahanSum, rSquared } from '../characterize/fit.ts';
import { plural } from '../../lib/text.ts';
import { firstOrderId, type FirstOrderResult } from '../characterize/firstOrder.ts';
import { quadOriginFit, type QuadOriginResult } from '../characterize/quadOrigin.ts';

/**
 * Pedro's α for the heading kP (HEADING_ID). Pedro's Quickstart HeadingTuner uses a fixed 12 since its commit b8706d7
 * (2026-11-29, "lower heading alpha to 12"); before that it clamped 1 / (0.8·τ) to 4 to 18.25, so 18.25 was only the cap.
 */
export const PEDRO_HEADING_ALPHA = 12;
/** Pedro's α for the primary translational kP (error at or above the breakpoint). */
export const PEDRO_PRIMARY_ALPHA = 10.2;
/** Pedro's α for the secondary translational kP (error below the breakpoint). */
export const PEDRO_SECONDARY_ALPHA = 6.2;
/** Pedro 3's piecewise translational controller switches from secondary to primary at this error, in inches. */
export const PEDRO_PIECEWISE_BREAKPOINT_IN = 2.5;
/** Brake kV = this × coast kV. */
export const PEDRO_BRAKE_KV_RATIO = 0.85;
/** Samples averaged for the max velocity. */
export const PEDRO_VMAX_SAMPLES = 10;
/** Samples averaged for K in the first-order ID. */
export const PEDRO_ID_TAIL = 15;
/** Test power of HEADING_ID and TRANSLATIONAL_ID. */
export const PEDRO_ID_POWER = 0.4;

/** Spread of repeated trials. */
export interface TrialStats {
  n: number;
  mean: number;
  /** Sample standard deviation (NaN for one trial). */
  sd: number;
  min: number;
  max: number;
  /** (max − min) / abs(mean), as a fraction (NaN when the mean is 0). */
  spread: number;
}

/** Mean, standard deviation, and spread of the finite values (NaN fields when none are finite). */
export function trialStats(values: ArrayLike<number>): TrialStats {
  const v: number[] = [];
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) v.push(values[i]);
  const n = v.length;
  if (n === 0) return { n: 0, mean: NaN, sd: NaN, min: NaN, max: NaN, spread: NaN };
  const mean = kahanSum(v) / n;
  const sd = n > 1 ? Math.sqrt(kahanSum(v.map((x) => (x - mean) ** 2)) / (n - 1)) : NaN;
  const min = Math.min(...v);
  const max = Math.max(...v);
  return { n, mean, sd, min, max, spread: mean !== 0 ? (max - min) / Math.abs(mean) : NaN };
}

/** Field-frame velocity → robot frame (forward, left), heading counter-clockwise positive in radians. */
export function toRobotFrame(vx: number, vy: number, heading: number): { forward: number; lateral: number } {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { forward: vx * c + vy * s, lateral: -vx * s + vy * c };
}

export interface MaxVelocityInput {
  /** Seconds. */
  t: ArrayLike<number>;
  /** Robot-frame velocity along the test axis (in/s). */
  v: ArrayLike<number>;
  /** Displacement along the test axis from the start (in). */
  pos: ArrayLike<number>;
  /** The test distance (in, default 48). Samples from the first one at or past it are left out. */
  distance?: number;
  /** Window at the end for the plateau check, in seconds (default 0.25). */
  plateauWindowS?: number;
  /** Largest relative change over the plateau window still called a plateau (default 0.03). */
  plateauTolerance?: number;
}

export interface MaxVelocityResult {
  ok: boolean;
  reason: string | null;
  /** Pedro's value: mean of the last 10 abs(v) samples before the distance (in/s). */
  value: number;
  /** Raw sample indices averaged. */
  window: number[];
  /** Kinetic check: the speed stopped rising (relative change over the plateau window below the tolerance). */
  plateau: boolean;
  /** Relative change of the speed over the plateau window (slope × window / value). */
  plateauChange: number;
  /** First-order model fit over the run (K as plateau speed) and its R², as a second check. */
  model: FirstOrderResult;
  warnings: string[];
}

/** VMAX (Pedro 2 and 3): the max achievable velocity along one axis. */
export function maxVelocity(input: MaxVelocityInput): MaxVelocityResult {
  const { t, v, pos } = input;
  if (t.length !== v.length || t.length !== pos.length) {
    throw new RangeError('maxVelocity: t, v, and pos must have the same length');
  }
  const distance = input.distance ?? 48;
  const plateauWindowS = input.plateauWindowS ?? 0.25;
  const tol = input.plateauTolerance ?? 0.03;
  let end = t.length;
  for (let i = 0; i < t.length; i++) {
    if (Math.abs(pos[i]) >= distance) {
      end = i;
      break;
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < end; i++) if (Number.isFinite(v[i]) && Number.isFinite(t[i])) idx.push(i);
  const warnings: string[] = [];
  const model = firstOrderId(
    idx.map((i) => t[i]),
    idx.map((i) => v[i]),
    { input: 1, tail: PEDRO_VMAX_SAMPLES },
  );
  if (idx.length < PEDRO_VMAX_SAMPLES) {
    return {
      ok: false,
      reason: `Only ${plural(idx.length, 'velocity sample')} before the distance was passed; at least ${PEDRO_VMAX_SAMPLES} are needed. Use a longer lane or a faster loop.`,
      value: NaN,
      window: [],
      plateau: false,
      plateauChange: NaN,
      model,
      warnings,
    };
  }
  const window = idx.slice(-PEDRO_VMAX_SAMPLES);
  const value = kahanSum(window.map((i) => Math.abs(v[i]))) / window.length;
  const tEnd = t[idx[idx.length - 1]];
  const tail = idx.filter((i) => t[i] >= tEnd - plateauWindowS);
  let plateauChange = NaN;
  if (tail.length >= 3 && value > 0) {
    const line = fitLine(
      tail.map((i) => t[i]),
      tail.map((i) => Math.abs(v[i])),
    );
    if (line.ok) plateauChange = (line.slope * (t[tail[tail.length - 1]] - t[tail[0]])) / value;
  }
  const plateau = Number.isFinite(plateauChange) && plateauChange < tol;
  if (!plateau) warnings.push('No plateau within the lane: the robot was still speeding up. Use a longer lane.');
  if (!(value > 0)) {
    return { ok: false, reason: 'The robot did not move. Check the localizer and the drive.', value, window, plateau, plateauChange, model, warnings };
  }
  return { ok: true, reason: null, value, window, plateau, plateauChange, model, warnings };
}

export type DecelMode = 'foresight' | 'pedro2';

export interface DecelerationInput {
  t: ArrayLike<number>;
  /** Velocity along the direction of travel (in/s; positive while moving that way). */
  v: ArrayLike<number>;
  /** Index of the first sample after power was cut (default 0). */
  cutIndex?: number;
  /** The coast ends at the first sample with abs(v) at or below this (default 1 in/s). */
  stopSpeed?: number;
  /** 'foresight' (default): absolute value; 'pedro2': signed along the travel (negative). */
  mode?: DecelMode;
}

export interface DecelerationResult {
  ok: boolean;
  reason: string | null;
  /** The written value (Foresight positive in/s²; Pedro 2 negative). */
  value: number;
  /** Raw indices of the coast samples used. */
  window: number[];
  /** Kinetic check: slope of a line fit of v(t) over the window, and its R². */
  lineSlope: number;
  lineR2: number;
}

/** DECEL (Foresight natural deceleration, Pedro 2 zero-power acceleration): mean finite-difference acceleration. */
export function naturalDeceleration(input: DecelerationInput): DecelerationResult {
  const { t, v } = input;
  if (t.length !== v.length) throw new RangeError('naturalDeceleration: t and v must have the same length');
  const start = Math.max(0, Math.floor(input.cutIndex ?? 0));
  const stop = input.stopSpeed ?? 1;
  const mode = input.mode ?? 'foresight';
  const window: number[] = [];
  for (let i = start; i < t.length; i++) {
    if (!Number.isFinite(t[i]) || !Number.isFinite(v[i])) continue;
    window.push(i);
    if (Math.abs(v[i]) <= stop) break;
  }
  const diffs: number[] = [];
  for (let k = 1; k < window.length; k++) {
    const dt = t[window[k]] - t[window[k - 1]];
    if (dt > 0) diffs.push((v[window[k]] - v[window[k - 1]]) / dt);
  }
  const fail = (reason: string): DecelerationResult => ({ ok: false, reason, value: NaN, window, lineSlope: NaN, lineR2: NaN });
  if (diffs.length < 2) return fail('Not enough coast samples after the power cut. Run the test again.');
  const mean = kahanSum(diffs) / diffs.length;
  if (!(mean < 0)) return fail('The robot did not slow down after the power cut. Check the localizer and run again.');
  const line = fitLine(
    window.map((i) => t[i]),
    window.map((i) => v[i]),
  );
  return {
    ok: true,
    reason: null,
    value: mode === 'foresight' ? Math.abs(mean) : mean,
    window,
    lineSlope: line.slope,
    lineR2: line.r2,
  };
}

/** One braking trial: the speed when braking started and the distance (or angle) covered while braking. */
export interface BrakeTrial {
  speed: number;
  distance: number;
}

/** Braking distance as the start-to-end vector length (BRAKE). */
export function brakingDistance(start: { x: number; y: number }, end: { x: number; y: number }): number {
  return Math.hypot(end.x - start.x, end.y - start.y);
}

export interface BrakingCurveResult extends QuadOriginResult {
  /** Pedro's linear and quadratic coefficients (a, b), NaN when refused. */
  linear: number;
  quadratic: number;
}

/**
 * Braking curve through the origin, distance = a·speed + b·speed² (BRAKE per axis, HEADING_BRAKE with angle and ω,
 * PREDICTIVE_BRAKE kLinear and kQuadratic). Speeds and distances are taken as absolute values.
 */
export function brakingCurve(trials: ReadonlyArray<BrakeTrial>, exclude?: ArrayLike<boolean>): BrakingCurveResult {
  const x = trials.map((tr) => Math.abs(tr.speed));
  const y = trials.map((tr) => Math.abs(tr.distance));
  const fit = quadOriginFit(x, y, { exclude });
  if (fit.ok && !(fit.a >= 0 || fit.b >= 0)) {
    return {
      ...fit,
      ok: false,
      reason: 'The braking fit gave a curve that never grows with speed. Run more trials.',
      linear: NaN,
      quadratic: NaN,
    };
  }
  return { ...fit, linear: fit.ok ? fit.a : NaN, quadratic: fit.ok ? fit.b : NaN };
}

export interface HeadingIdResult extends FirstOrderResult {
  /** Pedro 3 `headingFeedback` kP (NaN when refused). */
  headingKp: number;
  alpha: number;
}

/** HEADING_ID: first-order ID of the angular speed at a 0.4 turn power, heading kP = τ·α² / K with α = 12. */
export function foresightHeadingId(
  t: ArrayLike<number>,
  omega: ArrayLike<number>,
  opts: { power?: number; alpha?: number } = {},
): HeadingIdResult {
  const alpha = opts.alpha ?? PEDRO_HEADING_ALPHA;
  const r = firstOrderId(t, omega, { input: opts.power ?? PEDRO_ID_POWER, alpha, tail: PEDRO_ID_TAIL });
  return { ...r, headingKp: r.ok ? r.kP : NaN, alpha };
}

export interface TranslationalIdResult {
  ok: boolean;
  reason: string | null;
  axis: 'forward' | 'strafe';
  /** First-order ID with the primary α (kP = primary kP). */
  primary: FirstOrderResult;
  primaryKp: number;
  secondaryKp: number;
  /** Forward run only (NaN for strafe): coast kV = 1/K, brake kV = 0.85 × coast kV. */
  coastKv: number;
  brakeKv: number;
  breakpointIn: number;
}

/** TRANSLATIONAL_ID: primary and secondary kP (α 10.2 and 6.2), coast and brake kV from the forward run. */
export function foresightTranslationalId(
  t: ArrayLike<number>,
  v: ArrayLike<number>,
  opts: {
    axis: 'forward' | 'strafe';
    power?: number;
    primaryAlpha?: number;
    secondaryAlpha?: number;
    breakpointIn?: number;
    brakeRatio?: number;
  },
): TranslationalIdResult {
  const primaryAlpha = opts.primaryAlpha ?? PEDRO_PRIMARY_ALPHA;
  const secondaryAlpha = opts.secondaryAlpha ?? PEDRO_SECONDARY_ALPHA;
  const brakeRatio = opts.brakeRatio ?? PEDRO_BRAKE_KV_RATIO;
  const primary = firstOrderId(t, v, { input: opts.power ?? PEDRO_ID_POWER, alpha: primaryAlpha, tail: PEDRO_ID_TAIL });
  const breakpointIn = opts.breakpointIn ?? PEDRO_PIECEWISE_BREAKPOINT_IN;
  if (!primary.ok) {
    return {
      ok: false,
      reason: primary.reason,
      axis: opts.axis,
      primary,
      primaryKp: NaN,
      secondaryKp: NaN,
      coastKv: NaN,
      brakeKv: NaN,
      breakpointIn,
    };
  }
  const secondaryKp = (primary.tau * secondaryAlpha * secondaryAlpha) / primary.K;
  const coastKv = opts.axis === 'forward' ? 1 / primary.K : NaN;
  const ok = Number.isFinite(secondaryKp) && secondaryKp > 0;
  return {
    ok,
    reason: ok ? null : 'The computed secondary kP is not a positive number. Check the aggressiveness setting.',
    axis: opts.axis,
    primary,
    primaryKp: primary.kP,
    secondaryKp: ok ? secondaryKp : NaN,
    coastKv,
    brakeKv: coastKv * brakeRatio,
    breakpointIn,
  };
}

/** The kP Pedro 3's piecewise controller uses at an error (in): secondary below the breakpoint, primary from it up. */
export function piecewiseKp(
  errorIn: number,
  primaryKp: number,
  secondaryKp: number,
  breakpointIn: number = PEDRO_PIECEWISE_BREAKPOINT_IN,
): number {
  return Math.abs(errorIn) < breakpointIn ? secondaryKp : primaryKp;
}

/** R² of a braking curve against its trials (the check shown beside the written coefficients). */
export function brakingCurveR2(trials: ReadonlyArray<BrakeTrial>, a: number, b: number): number {
  const y = trials.map((tr) => Math.abs(tr.distance));
  const yhat = trials.map((tr) => a * Math.abs(tr.speed) + b * tr.speed * tr.speed);
  return rSquared(y, yhat);
}
