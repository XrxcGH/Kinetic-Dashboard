// Through-origin quadratic y = a·x + b·x² and coast-down (DRIVE-TUNING-SPEC §3.5 HEADING_BRAKE, BRAKE, and
// PREDICTIVE_BRAKE: braking distance against speed; MECHANISM-TOOLS-SPEC §4.4.4 COAST: deceleration d = a·v + b·v² for
// spin-down time and braking). The fit is `olsFit` without an intercept on the columns [x, x²], so it carries the same
// R², residual flags, exclusion mask, and data-sufficiency check. Pure module, tested in node.
import { centralDifference } from './derivative.ts';
import { olsFit, type FitOptions, type FitResult } from './fit.ts';

export interface QuadOriginResult extends FitResult {
  /** Linear coefficient (NaN when `ok` is false). */
  a: number;
  /** Quadratic coefficient (NaN when `ok` is false). */
  b: number;
}

/** a·x + b·x². */
export function quadOriginPredict(a: number, b: number, x: number): number {
  return a * x + b * x * x;
}

/** Least-squares fit of y = a·x + b·x² through the origin. */
export function quadOriginFit(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  opts: Omit<FitOptions, 'intercept'> = {},
): QuadOriginResult {
  const x2: number[] = new Array(x.length);
  for (let i = 0; i < x.length; i++) x2[i] = x[i] * x[i];
  const r = olsFit([x, x2], y, { ...opts, intercept: false });
  return { ...r, a: r.coef[0], b: r.coef[1] };
}

export interface CoastDownOptions extends Omit<FitOptions, 'intercept'> {
  /** Samples at or below this speed are left out (default 0): near a stop the derivative is mostly noise. */
  minSpeed?: number;
}

export interface CoastDownResult extends QuadOriginResult {
  /** abs(v) per sample. */
  speed: number[];
  /** −d(speed)/dt per sample, from the nonuniform central difference (positive while slowing down). */
  decel: number[];
}

/**
 * Coast-down fit from a power-off run: deceleration d = a·speed + b·speed² through the origin. The first and last samples
 * (one-sided derivatives) and samples at or below `minSpeed` are left out, on top of any user exclusion.
 */
export function coastDownFit(t: ArrayLike<number>, v: ArrayLike<number>, opts: CoastDownOptions = {}): CoastDownResult {
  if (t.length !== v.length) throw new RangeError('coastDownFit: t and v must have the same length');
  if (opts.exclude && opts.exclude.length !== t.length) {
    throw new RangeError('coastDownFit: exclude must have the same length as t');
  }
  const n = t.length;
  const minSpeed = opts.minSpeed ?? 0;
  const speed: number[] = new Array(n);
  for (let i = 0; i < n; i++) speed[i] = Math.abs(v[i]);
  const decel = centralDifference(t, speed).map((d) => -d);
  const exclude: boolean[] = new Array(n);
  for (let i = 0; i < n; i++) {
    exclude[i] = i === 0 || i === n - 1 || !(speed[i] > minSpeed) || !!(opts.exclude && opts.exclude[i]);
  }
  const r = quadOriginFit(speed, decel, { minEigenRatio: opts.minEigenRatio, outlierSigma: opts.outlierSigma, exclude });
  return { ...r, speed, decel };
}

/**
 * How the modeled relative deceleration a + b·v behaves on (v1, v0] (it is linear in v, so the ends decide):
 * 'slows' when positive at both ends, 'asymptote' when it is positive at v0 and exactly 0 at v1 (the speed only creeps
 * toward v1, so time and distance are infinite), and 'bad' otherwise (the model speeds up or the inputs are not finite).
 */
function coastKind(a: number, b: number, v0: number, v1: number): 'slows' | 'asymptote' | 'bad' {
  if (!(a + b * v0 > 0)) return 'bad';
  const low = a + b * v1;
  if (low > 0) return 'slows';
  return low === 0 ? 'asymptote' : 'bad';
}

/**
 * Time to coast from speed v0 down to v1 (0 ≤ v1 ≤ v0) under dv/dt = −(a·v + b·v²).
 * Infinity for v1 = 0 (this model never quite stops) and when the deceleration vanishes at v1; NaN for invalid speeds or
 * when the model does not slow down.
 */
export function coastTime(a: number, b: number, v0: number, v1: number): number {
  if (!(v0 >= v1) || !(v1 >= 0) || !Number.isFinite(v0)) return NaN;
  if (v0 === v1) return 0;
  const kind = coastKind(a, b, v0, v1);
  if (kind === 'bad') return NaN;
  if (kind === 'asymptote' || v1 === 0) return Infinity;
  if (Math.abs(a) <= 1e-9 * Math.abs(b) * v0) return (1 / v1 - 1 / v0) / b;
  return (Math.log(v0 / v1) - Math.log1p((b * (v0 - v1)) / (a + b * v1))) / a;
}

/**
 * Distance (or angle) covered while coasting from v0 down to v1 (0 ≤ v1 ≤ v0) under dv/dt = −(a·v + b·v²):
 * ∫ dv / (a + b·v) = ln((a + b·v0) / (a + b·v1)) / b, or (v0 − v1) / a when b is 0. Infinity when the deceleration
 * vanishes at v1 (for example a = 0 coasting to 0); NaN when the model does not slow down.
 */
export function coastDistance(a: number, b: number, v0: number, v1: number): number {
  if (!(v0 >= v1) || !(v1 >= 0) || !Number.isFinite(v0)) return NaN;
  if (v0 === v1) return 0;
  const kind = coastKind(a, b, v0, v1);
  if (kind === 'bad') return NaN;
  if (kind === 'asymptote') return Infinity;
  if (Math.abs(b) * v0 <= 1e-9 * Math.abs(a)) return (v0 - v1) / a;
  return Math.log1p((b * (v0 - v1)) / (a + b * v1)) / b;
}
