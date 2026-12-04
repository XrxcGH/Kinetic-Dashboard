// Localizer push, spin, and OTOS math (DRIVE-TUNING-SPEC §3.5 PUSH_FORWARD, PUSH_LATERAL, SPIN_OFFSETS, OTOS, OCTOQUAD).
// Convention everywhere: x forward, y left, heading counter-clockwise positive (§3.3). Each library's own formula is kept
// so the written value means what that library expects:
//   - RR: inPerTick = distance / mean forward ticks; lateralInPerTick = distance / (0.25 × (−lf + lb − rb + rf)).
//   - Pedro 3: Pinpoint custom ticksPerUnit = abs(x with ticksPerUnit 1) / distance; three-wheel forward ticks per inch =
//     harmonic mean of left and right, forwardTicksToInches its inverse; strafeTicksToInches = 1 / strafe ticks per inch.
//   - Pedro 2: new multiplier = distance / (measured / current multiplier).
//   - 180° spin offsets, measured with zero offsets configured. Pinpoint, two-wheel, and OctoQuad swap the axes:
//     xPodOffset = −y/2, yPodOffset = −x/2 of the apparent displacement. OTOS (no swap): (−x/2, −y/2). Sign convention:
//     positive xPodOffset = forward pod left of center; positive yPodOffset = strafe pod forward of center. Derivation: the
//     tracked point p (robot frame) turns 180° about the center, so it moves by −2p in the field frame. Exception: Pedro's
//     own TwoWheelLocalizer (3.0.1 `deltaX = forward − xPodOffset·Δθ`; 2.x `forwardPodY` the same) reads the forward
//     pod's offset as minus its lateral position, so Pedro two-wheel gets −forwardPodLateral (`pedroPodOffsets`).
//   - Pedro 2 corner method from (72, 72): strafeX = (72 − x)/2, forwardY = (72 − y)/2. Naming trap: the 2.x automatic
//     offsets page maps forwardY to `xPodOffset`; Kinetic names results by meaning (forward pod lateral position, strafe
//     pod forward position) and the target map decides the field name.
//   - OTOS: angular scalar = N × 2π / abs(unwrapped heading); linear scalar = actual / measured (SparkFun and Pedro 3;
//     the RR docs state the inverse ratio); heading offset = atan2(y, x); RR's position-offset tuner shows (x/2, y/2)
//     without a minus sign, so `rrOtosPositionOffset` keeps RR's sign and `otosSpinOffset` keeps Pedro's.
// Pure module, tested in node.
import { trialStats, type TrialStats } from './estimators.ts';

/** goBILDA odometry pod presets in ticks per inch (the OctoQuad tuner's values; ticks per mm × 25.4). */
export const GOBILDA_POD_TICKS_PER_IN = {
  fourBar: 505.316944406,
  swingArm: 336.877962768,
} as const;

/** Spread above this fraction across push trials is flagged (1%). */
export const PUSH_SPREAD_LIMIT = 0.01;
/** Disagreement with the theoretical value above this fraction is flagged (5%, Kinetic threshold). */
export const THEORY_TOLERANCE = 0.05;
/** A 180° spin is accepted only past this heading change (RR OTOS tuner's rule), in degrees. */
export const SPIN_MIN_DEG = 175;
/** OTOS scalar warning range (SparkFun's Arduino example for firmware 1.0). */
export const OTOS_SCALAR_RANGE = [0.872, 1.127] as const;

export interface PushResult {
  ok: boolean;
  reason: string | null;
  value: number;
  warnings: string[];
}

function mean(a: ReadonlyArray<number>): number {
  let s = 0;
  for (const x of a) s += x;
  return s / a.length;
}

/**
 * RR PUSH_FORWARD for one trial: inPerTick = distance / mean forward ticks (left and right drive encoders or the
 * parallel dead wheels). Encoders that cancel out ("ticks near zero") are refused with RR's hint.
 */
export function rrInPerTick(distanceIn: number, forwardTicks: ReadonlyArray<number>): PushResult {
  const warnings: string[] = [];
  if (!(Number.isFinite(distanceIn) && distanceIn > 0)) {
    return { ok: false, reason: 'Enter the distance the robot was pushed, in inches.', value: NaN, warnings };
  }
  const ticks = forwardTicks.filter(Number.isFinite);
  if (ticks.length === 0) return { ok: false, reason: 'No forward encoder reading was recorded.', value: NaN, warnings };
  const m = mean(ticks);
  const mag = mean(ticks.map(Math.abs));
  if (!(mag > 0) || Math.abs(m) < 0.25 * mag) {
    return {
      ok: false,
      reason: 'The forward ticks are near zero: the encoders on one side are probably reversed.',
      value: NaN,
      warnings,
    };
  }
  if (m < 0) {
    return {
      ok: false,
      reason: 'The forward ticks went down while pushing forward. Fix the encoder directions first.',
      value: NaN,
      warnings,
    };
  }
  return { ok: true, reason: null, value: distanceIn / m, warnings };
}

/** RR mecanum lateral ticks: 0.25 × (−leftFront + leftBack − rightBack + rightFront). */
export function rrLateralTicks(t: { leftFront: number; leftBack: number; rightBack: number; rightFront: number }): number {
  return 0.25 * (-t.leftFront + t.leftBack - t.rightBack + t.rightFront);
}

/**
 * RR PUSH_LATERAL for one trial (pushed LEFT; mecanum with drive encoders only): lateralInPerTick = distance / lateral
 * ticks. Sanity (Kinetic heuristic): positive and 0.6 to 1.0 × inPerTick when inPerTick is known.
 */
export function rrLateralInPerTick(distanceIn: number, lateralTicks: number, inPerTick?: number): PushResult {
  const warnings: string[] = [];
  if (!(Number.isFinite(distanceIn) && distanceIn > 0)) {
    return { ok: false, reason: 'Enter the distance the robot was pushed, in inches.', value: NaN, warnings };
  }
  if (!(Number.isFinite(lateralTicks) && lateralTicks > 0)) {
    return {
      ok: false,
      reason: 'The lateral ticks are zero or negative. Push the robot to the left, and check the motor encoder directions.',
      value: NaN,
      warnings,
    };
  }
  const value = distanceIn / lateralTicks;
  if (inPerTick !== undefined && Number.isFinite(inPerTick) && inPerTick > 0) {
    const ratio = value / inPerTick;
    if (ratio < 0.6 || ratio > 1.0) {
      warnings.push(
        `lateralInPerTick is ${ratio.toFixed(2)} × inPerTick; 0.6 to 1.0 is typical (strafing slips). Push again and check.`,
      );
    }
  }
  return { ok: true, reason: null, value, warnings };
}

export interface PushTrialsResult extends TrialStats {
  /** The value written: the mean of the accepted trials. */
  value: number;
  values: number[];
  /** Spread over the limit (default 1%). */
  spreadFlag: boolean;
}

/** Combine repeated push trials: mean, spread, and the 1% spread flag. */
export function combineTrials(values: ReadonlyArray<number>, spreadLimit: number = PUSH_SPREAD_LIMIT): PushTrialsResult {
  const st = trialStats(values);
  return { ...st, value: st.mean, values: values.slice(), spreadFlag: st.n > 1 && st.spread > spreadLimit };
}

/** Theoretical inches per tick from the wheel: π × diameter / (ticks per revolution × gear ratio). */
export function theoreticalInPerTick(wheelDiameterIn: number, ticksPerRev: number, gearRatio: number = 1): number {
  const d = ticksPerRev * gearRatio;
  return wheelDiameterIn > 0 && d > 0 ? (Math.PI * wheelDiameterIn) / d : NaN;
}

/** Relative disagreement of a measured value with a theoretical one, and whether it exceeds the tolerance (5%). */
export function theoryCheck(
  measured: number,
  theoretical: number,
  tolerance: number = THEORY_TOLERANCE,
): { diff: number; flag: boolean } {
  if (!Number.isFinite(measured) || !(Number.isFinite(theoretical) && theoretical !== 0)) return { diff: NaN, flag: false };
  const diff = Math.abs(measured - theoretical) / Math.abs(theoretical);
  return { diff, flag: diff > tolerance };
}

/** Pedro 3 Pinpoint custom pods: ticksPerUnit = abs(x reading with ticksPerUnit 1) / distance. */
export function pinpointTicksPerUnit(xReading: number, distanceIn: number): number {
  return distanceIn > 0 && Number.isFinite(xReading) ? Math.abs(xReading) / distanceIn : NaN;
}

/** Ticks per inch of one pod push; the sign of the movement gives the pod direction (negative → REVERSE). */
export function podPush(movement: number, distanceIn: number): { ticksPerInch: number; reversed: boolean } {
  return {
    ticksPerInch: distanceIn > 0 && Number.isFinite(movement) ? Math.abs(movement) / distanceIn : NaN,
    reversed: movement < 0,
  };
}

/** Harmonic mean 2 / (1/a + 1/b) (Pedro 3 three-wheel forward ticks per inch). */
export function harmonicMean(a: number, b: number): number {
  return a > 0 && b > 0 ? 2 / (1 / a + 1 / b) : NaN;
}

/** Pedro 3 three-wheel forwardTicksToInches = 1 / harmonic mean of the left and right ticks per inch. */
export function threeWheelForwardTicksToInches(leftTicksPerInch: number, rightTicksPerInch: number): number {
  const h = harmonicMean(leftTicksPerInch, rightTicksPerInch);
  return h > 0 ? 1 / h : NaN;
}

/** Pedro strafeTicksToInches (also forwardTicksToInches for one pod) = 1 / ticks per inch. */
export function ticksToInchesScale(ticksPerInch: number): number {
  return ticksPerInch > 0 ? 1 / ticksPerInch : NaN;
}

/** Pedro 2 multiplier update: distance / (measured / current multiplier). */
export function pedro2Multiplier(distanceIn: number, measuredIn: number, currentMultiplier: number): number {
  if (!(distanceIn > 0) || !Number.isFinite(measuredIn) || measuredIn === 0) return NaN;
  if (!(Number.isFinite(currentMultiplier) && currentMultiplier !== 0)) return NaN;
  return distanceIn / (measuredIn / currentMultiplier);
}

/** A spin's result as the localizer reported it (zero offsets configured): displacement in inches, heading change. */
export interface SpinReading {
  x: number;
  y: number;
  /** Unwrapped heading change in radians (counter-clockwise positive). */
  headingChange: number;
}

/** True when the spin turned more than 175° (either way). */
export function spinAccepted(s: SpinReading, minDeg: number = SPIN_MIN_DEG): boolean {
  return Math.abs(s.headingChange) > (minDeg * Math.PI) / 180;
}

/**
 * Pod offsets by meaning, inches: `forwardPodLateral` is the forward (x) pod's lateral position (positive = left of
 * center; Pedro 3 Pinpoint `xPodOffset`, which goBILDA's setOffsets takes as is), `strafePodForward` is the strafe (y)
 * pod's forward position (positive = forward of center; Pedro 3 `yPodOffset`). Pedro's two-wheel `xPodOffset` is
 * minus `forwardPodLateral` (`pedroPodOffsets`).
 */
export interface PodOffsets {
  forwardPodLateral: number;
  strafePodForward: number;
}

/**
 * The values Pedro writes to `xPodOffset` and `yPodOffset` for this localizer, from the offsets by meaning.
 *
 * Pedro 3.0.1 TwoWheelLocalizer.update: `deltaX = forwardTicksToInches·forward − xPodOffset·Δθ` and
 * `deltaY = strafeTicksToInches·strafe − yPodOffset·Δθ` (Pedro 2.1 TwoWheelLocalizer: the same with `forwardPodY` and
 * `strafePodX`). A forward pod at lateral position y (left positive) reads `−y·Δθ` in a spin in place, so deltaX is zero
 * only when xPodOffset = −y; a strafe pod at forward position x reads `x·Δθ`, so yPodOffset = x. Pedro's Pinpoint path
 * hands both straight to goBILDA's setOffsets (X pod left of center positive), and its three-wheel localizer reads
 * `leftPodY` and `rightPodY` as left positive, so only the two-wheel forward pod takes the minus sign (Pedro 2.1.2,
 * 3.0.1, 3.0.2, and main as of 2026-11 all read it this way).
 *
 * Pedro's own two-wheel tuner (Quickstart `TwoWheelTuner`, `TwoWheelOffsets`) returns (−y/2, −x/2) of the apparent
 * displacement, the Pinpoint formula, so it shows +forwardPodLateral: the opposite of what its two-wheel localizer
 * needs. Kinetic writes what the localizer needs and says so on the card (analyze.ts SPIN_OFFSETS).
 */
export function pedroPodOffsets(o: PodOffsets, localizer: string | null | undefined): { xPodOffset: number; yPodOffset: number } {
  return { xPodOffset: pedroForwardPodSign(localizer) * o.forwardPodLateral, yPodOffset: o.strafePodForward };
}

/** −1 when Pedro's localizer reads the forward pod offset as minus its lateral position (two-wheel), else 1. */
export function pedroForwardPodSign(localizer: string | null | undefined): 1 | -1 {
  return localizer === 'deadWheels2' ? -1 : 1;
}

export interface SpinOffsetsResult {
  ok: boolean;
  reason: string | null;
  /** The written offsets: each accepted spin solved for its measured heading change (trackedPointFromSpin), averaged. */
  offsets: PodOffsets;
  /** Per accepted spin (measured-turn solve), for the spread. */
  perSpin: PodOffsets[];
  forwardSpread: TrialStats;
  strafeSpread: TrialStats;
  /**
   * Pedro's half-displacement formula (−y/2, −x/2), which assumes exactly 180°: the value Pedro's own tuner shows, as a
   * check. A powered spin stops past 180° (about 186° on the simulator), so it misses by 0.1 to 0.2 in there.
   */
  halfTurn: PodOffsets;
}

/** Axis-swapped offsets from one 180° spin: xPodOffset = −y/2, yPodOffset = −x/2 (Pinpoint, two-wheel, OctoQuad). */
export function podOffsetsFromSpin(s: SpinReading): PodOffsets {
  return { forwardPodLateral: -s.y / 2, strafePodForward: -s.x / 2 };
}

/**
 * Exact tracked-point position p from the displacement d after a turn θ about the center: d = (R(θ) − I)·p, so
 * p = (R(θ) − I)⁻¹·d. Returns {px (forward), py (left)}; NaN when θ is a whole turn.
 */
export function trackedPointFromSpin(s: SpinReading): { px: number; py: number } {
  const c = Math.cos(s.headingChange) - 1;
  const sn = Math.sin(s.headingChange);
  const det = c * c + sn * sn;
  if (!(det > 1e-9)) return { px: NaN, py: NaN };
  // (R − I) = [[c, −sn], [sn, c]]; its inverse is [[c, sn], [−sn, c]] / det.
  return { px: (c * s.x + sn * s.y) / det, py: (-sn * s.x + c * s.y) / det };
}

/** Axis-swapped pod offsets from one spin, solved for its measured heading change (equals podOffsetsFromSpin at 180°). */
export function podOffsetsFromMeasuredSpin(s: SpinReading): PodOffsets {
  const p = trackedPointFromSpin(s);
  return { forwardPodLateral: p.py, strafePodForward: p.px };
}

/**
 * True when a spin is far enough from a whole turn to solve: R(θ) − I scales by √(2 − 2 cos θ), at least 1 here, so θ is
 * at least 60° from a whole turn and the solve does not magnify the displacement's error (at 350° it would by about 6).
 */
export function spinSolvable(s: SpinReading): boolean {
  return 2 - 2 * Math.cos(s.headingChange) >= 1;
}

/**
 * SPIN_OFFSETS for Pinpoint, two-wheel, and OctoQuad: N spins averaged, each accepted only past 175°, each solved for
 * the heading change the localizer measured (a powered spin stops past 180°, a hand spin short of it).
 */
export function spinPodOffsets(spins: ReadonlyArray<SpinReading>): SpinOffsetsResult {
  const ok = spins.filter((s) => spinAccepted(s));
  const perSpin = ok.map(podOffsetsFromMeasuredSpin);
  const fs = trialStats(perSpin.map((p) => p.forwardPodLateral));
  const ss = trialStats(perSpin.map((p) => p.strafePodForward));
  const half = ok.map(podOffsetsFromSpin);
  const halfTurn: PodOffsets = {
    forwardPodLateral: trialStats(half.map((p) => p.forwardPodLateral)).mean,
    strafePodForward: trialStats(half.map((p) => p.strafePodForward)).mean,
  };
  if (ok.length === 0) {
    return {
      ok: false,
      reason: `No spin turned more than ${SPIN_MIN_DEG}°. Turn the robot a half turn counter-clockwise and try again.`,
      offsets: { forwardPodLateral: NaN, strafePodForward: NaN },
      perSpin,
      forwardSpread: fs,
      strafeSpread: ss,
      halfTurn,
    };
  }
  if (!ok.every(spinSolvable) || !perSpin.every((p) => Number.isFinite(p.forwardPodLateral) && Number.isFinite(p.strafePodForward))) {
    return {
      ok: false,
      reason: 'A spin turned close to a whole turn, so the offsets cannot be solved. Turn the robot a half turn and try again.',
      offsets: { forwardPodLateral: NaN, strafePodForward: NaN },
      perSpin,
      forwardSpread: fs,
      strafeSpread: ss,
      halfTurn,
    };
  }
  return {
    ok: true,
    reason: null,
    offsets: { forwardPodLateral: fs.mean, strafePodForward: ss.mean },
    perSpin,
    forwardSpread: fs,
    strafeSpread: ss,
    halfTurn,
  };
}

/** OTOS sensor offset from a 180° spin (Pedro, no axis swap): (−x/2, −y/2), inches, robot frame. */
export function otosSpinOffset(s: SpinReading): { x: number; y: number } {
  return { x: -s.x / 2, y: -s.y / 2 };
}

/** RR OTOS position-offset tuner value: (x/2, y/2) as RR shows it (no minus sign; RR's own convention). */
export function rrOtosPositionOffset(x: number, y: number): { x: number; y: number } {
  return { x: x / 2, y: y / 2 };
}

/**
 * Pedro 3 three-wheel 180° spins (left stage → leftPodY, right stage → rightPodY): pod Y = −x/π per stage, and
 * strafePodX = mean(y/π of both stages) × turnTicksToRadians / strafeTicksToInches.
 */
export function threeWheelSpinOffsets(
  leftStage: { x: number; y: number },
  rightStage: { x: number; y: number },
  turnTicksToRadians: number,
  strafeTicksToInches: number,
): { leftPodY: number; rightPodY: number; strafePodX: number } {
  const scale = Number.isFinite(turnTicksToRadians) && strafeTicksToInches ? turnTicksToRadians / strafeTicksToInches : NaN;
  return {
    leftPodY: -leftStage.x / Math.PI,
    rightPodY: -rightStage.x / Math.PI,
    strafePodX: ((leftStage.y / Math.PI + rightStage.y / Math.PI) / 2) * scale,
  };
}

/** Pedro 3 three-wheel turnTicksToRadians = provisional (forward scale) × 2π / measured heading change over a full turn. */
export function threeWheelTurnTicksToRadians(provisional: number, headingChange: number): number {
  return Number.isFinite(provisional) && Number.isFinite(headingChange) && headingChange !== 0
    ? (provisional * 2 * Math.PI) / headingChange
    : NaN;
}

/** Pedro 2 corner method from the start (72, 72) by meaning: strafe pod X = (72 − x)/2, forward pod Y = (72 − y)/2. */
export function pedro2CornerOffsets(
  x: number,
  y: number,
  start: number = 72,
): { strafePodX: number; forwardPodY: number } {
  return { strafePodX: (start - x) / 2, forwardPodY: (start - y) / 2 };
}

/** Angular scalar (OTOS, OctoQuad heading scalar): N × 2π / abs(accumulated unwrapped heading). */
export function angularScalar(turns: number, accumulatedHeading: number): number {
  return turns > 0 && Number.isFinite(accumulatedHeading) && accumulatedHeading !== 0
    ? (turns * 2 * Math.PI) / Math.abs(accumulatedHeading)
    : NaN;
}

/** Accumulate wrapped heading readings into one unwrapped change (each step taken the short way). */
export function unwrapHeadingChange(headings: ArrayLike<number>): number {
  let total = 0;
  for (let i = 1; i < headings.length; i++) {
    let d = headings[i] - headings[i - 1];
    if (!Number.isFinite(d)) continue;
    d = ((((d + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
    total += d;
  }
  return total;
}

/** OTOS linear scalar = actual / measured (SparkFun Example3_Calibration and Pedro 3; the RR docs show the inverse). */
export function otosLinearScalar(actualIn: number, measuredIn: number): number {
  return Number.isFinite(actualIn) && Number.isFinite(measuredIn) && measuredIn !== 0 ? actualIn / Math.abs(measuredIn) : NaN;
}

/** OTOS heading offset = atan2(y, x) of the displacement pushed along a wall (radians). */
export function otosHeadingOffset(x: number, y: number): number {
  return x === 0 && y === 0 ? NaN : Math.atan2(y, x);
}

/** True when an OTOS scalar is outside 0.872 to 1.127 (warn). */
export function otosScalarOutOfRange(scalar: number): boolean {
  return !(scalar >= OTOS_SCALAR_RANGE[0] && scalar <= OTOS_SCALAR_RANGE[1]);
}
