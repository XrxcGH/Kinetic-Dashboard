// The mechanism fit of "Measure automatically" (MECHANISM-TOOLS-SPEC §4.4.3): ordinary least squares of acceleration on
// [v, V, sgn(v)], plus a constant 1 for a lift (elevator) or [cos θ, sin θ] for an arm, through the shared fitter
// (`fit.ts`: centered and scaled columns, compensated sums, and the eigenvalue data-sufficiency check), then SysId's
// mapping from the fitted coefficients a = α·v + β·V + γ·sgn(v) + δ (+ ε·sin θ) to the feedforward gains:
//
//   kA = 1/β, kV = −α/β, kS = −γ/β, and kG = −δ/β (lift) or hypot(δ, ε)/β with offset atan2(ε, −δ) (arm, so the
//   gravity volts are kG·cos(θ + offset), θ from horizontal).
//
// A simple mechanism (flywheel, roller, turret) has no gravity term and, as in SysId, no intercept; a lift's gravity term
// is an explicit column of ones (so the fitter reports its standard error); an arm's cos and sin columns carry the
// constant. Every fit therefore runs without the fitter's own intercept. Per-gain validity (the sign physics needs and the
// standard error) is reported here; the plain-language verdicts are in `diagnostics.ts`.
// Pure module (no React, no store), node-importable, tested in node.
import { olsFit, type FitOptions, type FitResult } from './fit.ts';
import { allSamples, type CharSample, type ExclusionSet, type PreparedRecording } from './preprocess.ts';

/** SysId's three mechanism models. */
export type MechModel = 'simple' | 'elevator' | 'arm';

/** The model for a Kinetic mechanism type: lift is an elevator, arm is an arm, and everything else (flywheel, roller,
 *  turret, and drive-like mechanisms) is simple. */
export function modelFor(type: string): MechModel {
  if (type === 'lift' || type === 'elevator') return 'elevator';
  if (type === 'arm') return 'arm';
  return 'simple';
}

export type GainName = 'kS' | 'kV' | 'kA' | 'kG';

export interface GainEstimate {
  /** Volts per unit (kV: V/(unit/s), kA: V/(unit/s²), kS and kG: V). NaN when the fit failed. */
  value: number;
  /** Approximate standard error from the coefficient errors (covariance between coefficients ignored). */
  stdErr: number;
  /** stdErr / |value| (NaN when the value is 0 or not finite). */
  relErr: number;
  /** True when the value has the sign physics needs and is finite. */
  valid: boolean;
  /** Short plain reason when not valid (one or two sentences about the gain, for example "It came out below zero."),
   *  else null. */
  problem: string | null;
}

export type MechFitRefusal = FitResult['code'] | 'no-samples';

export interface MechanismFit {
  ok: boolean;
  model: MechModel;
  code: MechFitRefusal | null;
  /** Plain-language reason when `ok` is false. */
  reason: string | null;
  kS: GainEstimate;
  kV: GainEstimate;
  kA: GainEstimate;
  /** kG for an elevator or an arm; value 0 and valid for a simple mechanism. */
  kG: GainEstimate;
  /** Arm only: the offset in radians in kG·cos(θ + offset) (0 when the horizontal calibration is right). */
  offsetRad: number;
  /** The fitted acceleration coefficients: α (v), β (V), γ (sgn v), δ (1 or cos θ), ε (sin θ). */
  coef: { alpha: number; beta: number; gamma: number; delta: number; epsilon: number };
  /** The shared fitter's result (R², adjusted R², RMSE, residuals, the eigenvalue check). Rows are `rows`. */
  fit: FitResult;
  /** The samples the fit's rows are, in order (kept by the preprocessing; excluded ones included with `excluded`). */
  rows: CharSample[];
  /** Per row: excluded by the user's box select. */
  excluded: boolean[];
}

const NAN_GAIN: GainEstimate = { value: NaN, stdErr: NaN, relErr: NaN, valid: false, problem: 'The fit failed.' };

function gain(value: number, stdErr: number, valid: boolean, problem: string | null): GainEstimate {
  const relErr = value !== 0 && Number.isFinite(value) ? Math.abs(stdErr / value) : NaN;
  const ok = valid && Number.isFinite(value);
  return { value, stdErr, relErr, valid: ok, problem: ok ? null : Number.isFinite(value) ? problem : 'It could not be computed.' };
}

/** The fit rows: every kept sample of the prepared recordings (excluded ones included, flagged). */
export function fitRows(prepared: readonly PreparedRecording[], exclude?: ExclusionSet): { rows: CharSample[]; excluded: boolean[] } {
  const rows = allSamples(prepared).filter((s) => !s.drop);
  return { rows, excluded: rows.map((s) => !!exclude && exclude.has(s.id)) };
}

/** The regressor columns for a model over `rows`: [v, V, sgn v], plus [1] for an elevator or [cos θ, sin θ] for an arm. */
export function fitColumns(model: MechModel, rows: readonly CharSample[]): number[][] {
  const cols = [rows.map((s) => s.velocity), rows.map((s) => s.volts), rows.map((s) => Math.sign(s.velocity))];
  if (model === 'elevator') cols.push(rows.map(() => 1));
  else if (model === 'arm') cols.push(rows.map((s) => Math.cos(s.angleRad)), rows.map((s) => Math.sin(s.angleRad)));
  return cols;
}

/** Ratio's standard error by the first-order (delta) rule, ignoring the covariance: se(p/q) ≈ |p/q|·√((sp/p)² + (sq/q)²). */
function ratioErr(p: number, sp: number, q: number, sq: number): number {
  if (p === 0) return Math.abs(sp / q);
  return Math.abs(p / q) * Math.sqrt((sp / p) ** 2 + (sq / q) ** 2);
}

/**
 * Fits a mechanism from prepared recordings. `exclude` holds the sample ids the user box-selected out. `fitOptions`
 * passes through to `olsFit` (for example `minEigenRatio`); the fitter's own intercept is never used (see the header).
 */
export function fitMechanism(
  prepared: readonly PreparedRecording[],
  model: MechModel,
  opts: { exclude?: ExclusionSet; fitOptions?: Omit<FitOptions, 'intercept' | 'exclude'> } = {},
): MechanismFit {
  const { rows, excluded } = fitRows(prepared, opts.exclude);
  const cols = fitColumns(model, rows);
  const y = rows.map((s) => s.acceleration);
  const blank = {
    model,
    kS: NAN_GAIN,
    kV: NAN_GAIN,
    kA: NAN_GAIN,
    kG: NAN_GAIN,
    offsetRad: NaN,
    coef: { alpha: NaN, beta: NaN, gamma: NaN, delta: NaN, epsilon: NaN },
    rows,
    excluded,
  };
  const fit = olsFit(cols, y, { ...opts.fitOptions, intercept: false, exclude: excluded });
  if (!rows.length) return { ...blank, ok: false, code: 'no-samples', reason: 'No usable samples: run the tests first.', fit };
  if (!fit.ok) return { ...blank, ok: false, code: fit.code, reason: fit.reason, fit };

  const [alpha, beta, gamma] = fit.coef;
  const [sAlpha, sBeta, sGamma] = fit.stdErr;
  let delta = 0;
  let epsilon = 0;
  let sDelta = 0;
  let sEps = 0;
  if (model === 'elevator') {
    delta = fit.coef[3];
    sDelta = fit.stdErr[3];
  } else if (model === 'arm') {
    delta = fit.coef[3];
    epsilon = fit.coef[4];
    sDelta = fit.stdErr[3];
    sEps = fit.stdErr[4];
  }

  const kAv = 1 / beta;
  const kVv = -alpha / beta;
  const kSv = -gamma / beta;
  const kA = gain(kAv, Math.abs(sBeta / (beta * beta)), beta > 0, 'More volts gave less acceleration. Check the encoder direction.');
  const kV = gain(kVv, ratioErr(alpha, sAlpha, beta, sBeta), kVv > 0, 'It came out at or below zero. Check the encoder direction.');
  // kS may be a hair below zero when friction is too small to measure: valid within two standard errors of zero
  const kSErr = ratioErr(gamma, sGamma, beta, sBeta);
  const kS = gain(kSv, kSErr, kSv >= 0 || kSv >= -2 * kSErr, 'It came out below zero.');
  let kG: GainEstimate = gain(0, 0, true, null);
  let offsetRad = 0;
  if (model === 'elevator') {
    const v = -delta / beta;
    kG = gain(v, ratioErr(delta, sDelta, beta, sBeta), v > 0, 'It came out at or below zero. Check that positive power moves up.');
  } else if (model === 'arm') {
    const h = Math.hypot(delta, epsilon);
    const v = h / beta;
    const sH = h > 0 ? Math.hypot((delta / h) * sDelta, (epsilon / h) * sEps) : NaN;
    kG = gain(v, ratioErr(h, sH, beta, sBeta), v > 0, 'It came out at or below zero.');
    offsetRad = Math.atan2(epsilon, -delta);
  }
  return {
    ...blank,
    ok: true,
    code: null,
    reason: null,
    kS,
    kV,
    kA,
    kG,
    offsetRad,
    coef: { alpha, beta, gamma, delta, epsilon },
    fit,
  };
}

/** The model's acceleration at one state (units/s²), from the fitted coefficients. */
export function modelAcceleration(f: MechanismFit, v: number, volts: number, angleRad = 0): number {
  const c = f.coef;
  let a = c.alpha * v + c.beta * volts + c.gamma * Math.sign(v);
  if (f.model === 'elevator') a += c.delta;
  else if (f.model === 'arm') a += c.delta * Math.cos(angleRad) + c.epsilon * Math.sin(angleRad);
  return a;
}

/** Feedforward volts from the fitted gains: kS·sgn(v) + kV·v + kA·a + gravity. */
export function feedforwardVolts(f: MechanismFit, v: number, a: number, angleRad = 0): number {
  let V = f.kS.value * Math.sign(v) + f.kV.value * v + f.kA.value * a;
  if (f.model === 'elevator') V += f.kG.value;
  else if (f.model === 'arm') V += f.kG.value * Math.cos(angleRad + f.offsetRad);
  return V;
}
