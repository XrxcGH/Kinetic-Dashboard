// Pedro Pathing parity estimators (DRIVE-TUNING-SPEC §3.5 VMAX, DECEL, HEADING_BRAKE, HEADING_ID, BRAKE,
// TRANSLATIONAL_ID, PREDICTIVE_BRAKE; §3.6). The written value is the library's own estimator, so a number means what
// Pedro expects; each result also carries Kinetic's check (plateau, linear v(t) slope, R², spread over trials).
//   - Max velocity: mean of the last 10 abs(velocity) samples before the distance was passed (Kinetic refuses fewer than
//     10; Pedro's buffer starts filled with zeros instead).
//   - Natural deceleration: mean finite-difference acceleration from the power cut until the speed falls to the stop
//     speed (Foresight: absolute value, in/s²; Pedro 2 zero-power acceleration: signed along the travel, so negative).
//   - Braking curves: distance (or angle) = a·v + b·v² through the origin (quadOrigin.ts).
//   - Foresight kP and kV: first-order ID (firstOrder.ts) with Pedro's α: heading 12; translational primary 10.2 and
//     secondary 6.2 with the 2.5 in breakpoint; coast kV = 1/K, brake kV = 0.85 × coast kV (forward run only).  The
//     values come from shared/followerConstants.json through resolveFollowerConstants (by the team's tuner copy, §3.6);
//     the PEDRO_* exports are the current entry's.
//   - MOI (Kinetic, Phase 3): from linear kA, the FF_CHECK turn variant's angular kA, the mass, and the turn lever
//     (moiEstimate).
// Pure module, tested in node.
import { fitLine, kahanSum, rSquared } from '../characterize/fit.ts';
import { plural } from '../../lib/text.ts';
import { firstOrderId, type FirstOrderResult } from '../characterize/firstOrder.ts';
import { quadOriginFit, type QuadOriginResult } from '../characterize/quadOrigin.ts';
import followerConstantsJson from '../../../shared/followerConstants.json' with { type: 'json' };

// ------------------------------------------------------------------------------------------------ follower constants

/** The Foresight constants one Quickstart tuner version uses (shared/followerConstants.json). */
export interface FollowerConstants {
  /** α for the heading kP (HEADING_ID), 1/s. */
  headingAlpha: number;
  /** α for the primary translational kP (error at or above the breakpoint), 1/s. */
  primaryAlpha: number;
  /** α for the secondary translational kP (error below the breakpoint), 1/s. */
  secondaryAlpha: number;
  /** The piecewise translational controller switches from secondary to primary at this error, in inches. */
  breakpointIn: number;
  /** Brake kV = this × coast kV. */
  brakeKvRatio: number;
}

export interface FollowerConstantsEntry extends FollowerConstants {
  id: string;
  /** current: the Quickstart as last checked (the fallback when a copy is not identified). */
  status: 'current' | 'older';
  /** The upstream version in words. */
  upstream: string;
  /** What identifies a tuner copy of this version: its ALPHA value, or its fingerprint (rule pedro-java-v1). */
  match: { alpha?: number[]; fingerprints?: string[] };
  source: string;
  basis: string;
}

export interface FollowerConstantsFile {
  format: number;
  rule: string;
  entries: FollowerConstantsEntry[];
}

export const FOLLOWER_CONSTANTS = followerConstantsJson as FollowerConstantsFile;

/** The entry marked current (the Quickstart as last checked). */
export const CURRENT_FOLLOWER_CONSTANTS: FollowerConstantsEntry = FOLLOWER_CONSTANTS.entries.find((e) => e.status === 'current') ?? FOLLOWER_CONSTANTS.entries[0];

/**
 * Pedro's α for the heading kP (HEADING_ID), the current entry's. Pedro's Quickstart tuner uses a fixed 12 since its
 * commit b8706d7 (2026-11-29, "lower heading alpha to 12"); before that it clamped 1 / (0.8·τ) to 4 to 18.25, so 18.25
 * was only the cap.
 */
export const PEDRO_HEADING_ALPHA = CURRENT_FOLLOWER_CONSTANTS.headingAlpha;
/** Pedro's α for the primary translational kP (error at or above the breakpoint). */
export const PEDRO_PRIMARY_ALPHA = CURRENT_FOLLOWER_CONSTANTS.primaryAlpha;
/** Pedro's α for the secondary translational kP (error below the breakpoint). */
export const PEDRO_SECONDARY_ALPHA = CURRENT_FOLLOWER_CONSTANTS.secondaryAlpha;
/** Pedro 3's piecewise translational controller switches from secondary to primary at this error, in inches. */
export const PEDRO_PIECEWISE_BREAKPOINT_IN = CURRENT_FOLLOWER_CONSTANTS.breakpointIn;
/** Brake kV = this × coast kV. */
export const PEDRO_BRAKE_KV_RATIO = CURRENT_FOLLOWER_CONSTANTS.brakeKvRatio;

/**
 * What Kinetic knows of the team's Quickstart tuner copy (pedroAutoTune.ts teamTunerIdentity): the file, the ALPHA it
 * sets, and its fingerprint.  Never the Pedro library version: the α change was in the Quickstart tuner.
 */
export interface TunerIdentity {
  /** The file name, such as "ForesightTuner.java". */
  file?: string;
  /** The ALPHA constant read from the copy, when it has one. */
  alpha?: number;
  /** SHA-256 of the copy's code text (rule pedro-java-v1). */
  sha256?: string;
}

export interface ResolvedFollowerConstants extends FollowerConstants {
  /** The entry used. */
  entry: string;
  /** How it was picked: the copy's ALPHA, its fingerprint, or the current entry because neither matched. */
  by: 'alpha' | 'fingerprint' | 'unmatched';
  /** The tuner file it was read from, when known. */
  file?: string;
  /** One sentence when the copy was not identified; null otherwise. */
  note: string | null;
}

/** "12", "10.2": a constant as the tuner writes it. */
function constText(v: number): string {
  return String(Math.round(v * 1000) / 1000);
}

/**
 * The follower constants for the team's tuner copy (DRIVE-TUNING-SPEC §3.6): (1) the entry whose ALPHA values include
 * the copy's ALPHA, (2) the entry whose fingerprints include the copy's, (3) otherwise the current entry, with a note
 * that Kinetic could not identify the copy (the 1.9.x behavior).  Only the tuner copy counts: other fields of `tuner`
 * (a library version) are ignored.
 */
export function resolveFollowerConstants(tuner: TunerIdentity | null | undefined, file: FollowerConstantsFile = FOLLOWER_CONSTANTS): ResolvedFollowerConstants {
  const current = file.entries.find((e) => e.status === 'current') ?? file.entries[0];
  const pick = (e: FollowerConstantsEntry, by: ResolvedFollowerConstants['by'], note: string | null): ResolvedFollowerConstants => ({
    headingAlpha: e.headingAlpha,
    primaryAlpha: e.primaryAlpha,
    secondaryAlpha: e.secondaryAlpha,
    breakpointIn: e.breakpointIn,
    brakeKvRatio: e.brakeKvRatio,
    entry: e.id,
    by,
    file: tuner?.file,
    note,
  });
  const alpha = tuner?.alpha;
  if (typeof alpha === 'number' && Number.isFinite(alpha)) {
    const hit = file.entries.find((e) => (e.match.alpha ?? []).some((a) => Math.abs(a - alpha) < 1e-9));
    if (hit) return pick(hit, 'alpha', null);
  }
  const sha = tuner?.sha256?.toLowerCase();
  if (sha) {
    const hit = file.entries.find((e) => (e.match.fingerprints ?? []).some((f) => f.toLowerCase() === sha));
    if (hit) return pick(hit, 'fingerprint', null);
  }
  return pick(current, 'unmatched', `Kinetic could not identify your Pedro tuner copy, so it used the current Quickstart heading α of ${constText(current.headingAlpha)}.`);
}

/**
 * The α line of a heading result, in words (§3.6): α sets how fast the heading error shrinks, and with the measured
 * τ the damping is ζ = 1/(2ατ) (the heading loop of a first-order turn rate under kP = τα²/K: ωn = α, 2ζωn = 1/τ).
 */
export function headingAlphaText(alpha: number, tau: number, from?: string): string {
  const src = from ? `, from your ${from} copy` : '';
  if (!(alpha > 0) || !(tau > 0)) return `Heading α ${constText(alpha)}${src}: how fast the tuner wants the heading error to shrink, per second.`;
  const zeta = 1 / (2 * alpha * tau);
  const z = zeta < 0.1 ? zeta.toPrecision(2) : (Math.round(zeta * 100) / 100).toString();
  const words =
    zeta < 0.8
      ? 'under 1, so the heading overshoots before it settles'
      : zeta <= 1.2
        ? 'near 1, so the heading settles with little or no overshoot'
        : 'over 1, so the heading settles slowly without overshoot';
  return `Heading α ${constText(alpha)}${src}: how fast the tuner wants the heading error to shrink, per second. With τ ${tau.toPrecision(3)} s the damping ζ = 1/(2ατ) is ${z}, ${words}.`;
}

/**
 * The α line of a Pedro AutoTune Foresight result (§5.3 item 8), which reports no τ: the resolved heading α and the τ
 * above which the damping ζ = 1/(2ατ) is under 1.  When the copy was not identified it says so, since Pedro's own tuner
 * then used an α Kinetic does not know.
 */
export function bridgeAlphaText(fc: ResolvedFollowerConstants): string {
  const a = constText(fc.headingAlpha);
  const tau = (1 / (2 * fc.headingAlpha)).toPrecision(2);
  if (fc.by === 'unmatched') {
    return `Kinetic could not identify your Pedro tuner copy; the current Quickstart tuner uses heading α ${a}, and the damping ζ = 1/(2ατ) is under 1 when the robot's τ is above ${tau} s.`;
  }
  const from = fc.file ? `, from your ${fc.file.replace(/\.java$/i, '')} copy` : '';
  return `Heading α ${a}${from}: the damping ζ = 1/(2ατ) is under 1, so the heading overshoots, when the robot's τ is above ${tau} s.`;
}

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

/** HEADING_ID: first-order ID of the angular speed at a 0.4 turn power, heading kP = τ·α² / K (α 12 unless given). */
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

/** TRANSLATIONAL_ID: primary and secondary kP (α 10.2 and 6.2 unless given), coast and brake kV from the forward run. */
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

// ------------------------------------------------------------------------------------------------ MOI (Phase 3)

/**
 * The turn lever of a drive (in): wheel surface speed = ω × this.  Mecanum: (trackWidth + wheelbase) / 2, as
 * KineticMecanum turns and DrivePlant.Truth.turnRadiusIn; tank: trackWidth / 2.  NaN when a needed length is missing.
 */
export function turnLeverIn(trackWidthIn: number, wheelbaseIn: number | undefined, tank: boolean): number {
  if (!(trackWidthIn > 0)) return NaN;
  if (tank) return trackWidthIn / 2;
  return typeof wheelbaseIn === 'number' && wheelbaseIn > 0 ? (trackWidthIn + wheelbaseIn) / 2 : NaN;
}

export interface MoiInput {
  /** Linear kA from FF_CHECK, V per in/s² (or power per in/s²: only the ratio counts, so both kA in the same units). */
  kALinear: number;
  /** Angular kA from the FF_CHECK turn variant, at the wheel surface: V per in/s² (same units as kALinear). */
  kAAngular: number;
  massLb: number;
  trackWidthIn: number;
  wheelbaseIn?: number;
  tank: boolean;
  /** The lever the robot turned with (the library's result leverIn); absent: from the track width and wheelbase. */
  leverIn?: number;
}

export interface MoiResult {
  ok: boolean;
  reason: string | null;
  /** Moment of inertia about the turn axis, lb·in² (NaN when refused). */
  moiLbIn2: number;
  /** The lever r used, in. */
  leverIn: number;
  /** The radius of gyration √(I/m), in (a check: a box robot's is about its diagonal / √12 to its diagonal / 2). */
  gyrationIn: number;
}

/**
 * MOI from the two kA values (DRIVE-TUNING-SPEC §3.6, §3.12): I = m·r²·(kA angular / kA linear), lb·in².
 *
 * Derivation.  Each wheel's motor gives a force F_i along the wheel's rolling surface, conjugate to its surface speed s_i,
 * and the motor law is the same for every wheel and both tests: V = kS·sgn(s) + kV·s + F_i/c, with c a motor-and-wheel
 * constant.  Power balance (Σ F_i·s_i = Fx·vx + Fy·vy + τ·ω, ideal rollers) makes the body force the transpose of the
 * wheel kinematics s = J·[vx, vy, ω]:
 *   - straight ahead, every wheel s_i = vx, so Fx = Σ F_i = 4·c·(V − kS − kV·s) = m·a, and kA linear = m / (4c);
 *   - in place, s_i = ±r·ω with r the lever (mecanum, 45° rollers: s = vx ∓ vy ∓ ω·(T/2 + W/2), so r = (T + W) / 2; tank:
 *     r = T/2), so τ = Σ ±r·F_i = 4·r·c·(V − kS − kV·s) = I·α, and with the surface acceleration a_s = r·α,
 *     V − kS − kV·s = I·a_s / (4·r²·c), so kA angular = I / (4·r²·c).
 * The ratio is I / (m·r²), so I = m·r²·kA angular / kA linear, whatever c, the gearing, or the units of kA (power or
 * volts, as long as both match).  DrivePlant checks out: its forward axis is V = kS·sgn(v) + kV·v + kA·a and its turn axis
 * the same law in surface units (ω × turnRadiusIn) with kAAngular, so its implied MOI is massLb·r²·kAAngular/kA.  Not
 * modeled: the wheels' and motors' own rotating inertia, which adds to both kA values in proportion and so shows up in
 * the estimate, and mecanum roller scrub in a turn.
 */
export function moiEstimate(input: MoiInput): MoiResult {
  const refuse = (reason: string, leverIn = NaN): MoiResult => ({ ok: false, reason, moiLbIn2: NaN, leverIn, gyrationIn: NaN });
  if (!(input.massLb > 0)) return refuse("Set the robot's mass in the Auto Builder's Project settings (Robot tab) first.");
  if (!(input.kALinear > 0)) return refuse('Needs kA from the linear feedforward check first.');
  const given = typeof input.leverIn === 'number' && input.leverIn > 0 ? input.leverIn : NaN;
  if (!(given > 0) && !(input.trackWidthIn > 0)) return refuse('Needs the track width first.');
  const r = given > 0 ? given : turnLeverIn(input.trackWidthIn, input.wheelbaseIn, input.tank);
  if (!(r > 0)) return refuse("Set the Wheelbase in the Auto Builder's Project settings (Robot tab) first: a mecanum robot turns with (track width + wheelbase) / 2.");
  if (!(input.kAAngular > 0)) return refuse('The angular kA is not above 0, so there is no moment of inertia to estimate.', r);
  const moi = input.massLb * r * r * (input.kAAngular / input.kALinear);
  if (!Number.isFinite(moi) || !(moi > 0)) return refuse('The moment of inertia is not a positive number.', r);
  return { ok: true, reason: null, moiLbIn2: moi, leverIn: r, gyrationIn: Math.sqrt(moi / input.massLb) };
}
