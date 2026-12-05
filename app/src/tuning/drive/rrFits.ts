// Road Runner 1.0 fits (DRIVE-TUNING-SPEC §3.5 RAMP_FORWARD, RAMP_LATERAL, RAMP_ANGULAR, FF_CHECK; §3.6). These compute
// the values RR's own tuning pages compute (except the dead-wheel track width, which follows RR's kinematics; below),
// so a written number means what RR expects, with Kinetic's checks (R², residuals, 3-sigma flags, box exclusion) from
// the shared fitter. Written for Kinetic from the math described in Run C and the road-runner-ftc v0.1.25 tuning page
// behavior; no RR code or data is copied.
//   - Trimming: the first sample and the last two are dropped (RR's trimming), after the velocities are computed on the
//     whole log.
//   - Velocities: hub encoders get the 16-bit overflow repair (lynx.ts); devices without a velocity get the
//     position-derived velocity over at least 50 ms.
//   - Forward ramp: x = forward encoder velocity (ticks/s, every forward encoder pooled), y = applied voltage
//     = max(0, largest motor power) × battery voltage; OLS with intercept → kV (slope), kS (intercept).
//   - Lateral ramp: x = (V − kS) / kV with V = max(−frontLeft, backLeft, frontRight, −backRight, 0) × battery voltage;
//     y = perpendicular velocity × inPerTick; no-intercept slope → lateralInPerTick.
//   - Angular ramp (drive encoders): feedforward with the left side negated; track width from
//     (mean right − mean left velocity) × 0.5 (mecanum) or × 1 (tank) against the IMU z rate, aligned by index.
//   - Angular ramp (dead wheels): each wheel's velocity against the z rate through the origin (parallel → y position,
//     perpendicular → x position, in RR's own sign convention: the slope as RR's page reports it); track width from
//     (V − kS) / kV × 1 (mecanum) or × 2 (tank) against the z rate. This follows RR 1.0's kinematics, not its tuning
//     page (which uses × 2 and × 1; see `deadWheelTrackFactor`).
//   - FF_CHECK automatic kA (a Kinetic addition): residual voltage V − kS·sgn(v) − kV·v against reference acceleration.
// Pure module, tested in node.
import { fitLine, fitThroughOrigin, type LineFit } from '../characterize/fit.ts';
import { encoderVelocity, type EncoderSeries, type VelocitySource } from './lynx.ts';

export type DriveKind = 'mecanum' | 'tank';

/** Half-open sample range [start, end) RR keeps from a log of n samples: the first sample and the last two dropped. */
export function rrTrimRange(n: number): [number, number] {
  return n > 3 ? [1, n - 2] : [0, 0];
}

/** The samples RR keeps (see `rrTrimRange`). */
export function rrTrim<T>(a: ArrayLike<T>): T[] {
  const [s, e] = rrTrimRange(a.length);
  return Array.from(a).slice(s, e);
}

/** A ramp log: one timestamp, one battery voltage, and every motor's power per row. */
export interface RampLog {
  t: ArrayLike<number>;
  volts: ArrayLike<number>;
}

/** Mecanum motor powers per row (robot convention: forward positive on every wheel). */
export interface MecanumPowers {
  frontLeft: ArrayLike<number>;
  backLeft: ArrayLike<number>;
  frontRight: ArrayLike<number>;
  backRight: ArrayLike<number>;
}

/** One pooled point's origin: which encoder and which raw log row. */
export interface PointSource {
  enc: number;
  sample: number;
}

/** A fit over pooled points, with the points themselves for the scatter plot and box exclusion. */
export interface PooledFit extends LineFit {
  x: number[];
  y: number[];
  source: PointSource[];
  velocitySources: VelocitySource[];
  /** Warnings in plain language (the value is still shown). */
  warnings: string[];
}

export interface RampFitOptions {
  /** Pooled-point exclusion mask (true = left out), the length of the pooled points. */
  exclude?: ArrayLike<boolean>;
  /** Minimum window for position-derived velocities in seconds (default 0.05). */
  minWindowS?: number;
}

function checkLog(log: RampLog, label: string): number {
  const n = log.t.length;
  if (log.volts.length !== n) throw new RangeError(`${label}: volts must have the same length as t`);
  return n;
}

function checkSeries(n: number, a: ArrayLike<number>, label: string): void {
  if (a.length !== n) throw new RangeError(`${label} must have the same length as t`);
}

/** Largest motor power per row, floored at 0 (RR's applied-voltage rule), times the battery voltage. */
export function appliedVoltage(volts: ArrayLike<number>, powers: ReadonlyArray<ArrayLike<number>>): number[] {
  const out: number[] = new Array(volts.length);
  for (let i = 0; i < volts.length; i++) {
    let p = 0;
    for (const series of powers) if (series[i] > p) p = series[i];
    out[i] = p * volts[i];
  }
  return out;
}

/** RR's lateral applied voltage: max(−frontLeft, backLeft, frontRight, −backRight, 0) × battery voltage. */
export function lateralAppliedVoltage(volts: ArrayLike<number>, p: MecanumPowers): number[] {
  const out: number[] = new Array(volts.length);
  for (let i = 0; i < volts.length; i++) {
    out[i] = Math.max(-p.frontLeft[i], p.backLeft[i], p.frontRight[i], -p.backRight[i], 0) * volts[i];
  }
  return out;
}

function withPoints(
  fit: LineFit,
  x: number[],
  y: number[],
  source: PointSource[],
  velocitySources: VelocitySource[],
  warnings: string[],
): PooledFit {
  return { ...fit, x, y, source, velocitySources, warnings };
}

export interface ForwardRampResult extends PooledFit {
  kS: number;
  kV: number;
}

/**
 * RAMP_FORWARD (RR dead wheels, Pinpoint, or OTOS; Kinetic follower): kS and kV in volts and encoder units.
 * `powers` holds every drive motor's power series; `encoders` the forward (parallel) encoders.
 */
export function forwardRampFit(
  log: RampLog,
  powers: ReadonlyArray<ArrayLike<number>>,
  encoders: ReadonlyArray<EncoderSeries>,
  opts: RampFitOptions = {},
): ForwardRampResult {
  const n = checkLog(log, 'forwardRampFit');
  powers.forEach((p, i) => checkSeries(n, p, `forwardRampFit: powers[${i}]`));
  if (encoders.length === 0) throw new RangeError('forwardRampFit needs at least one forward encoder');
  const volts = appliedVoltage(log.volts, powers);
  const [s, e] = rrTrimRange(n);
  const x: number[] = [];
  const y: number[] = [];
  const source: PointSource[] = [];
  const velocitySources: VelocitySource[] = [];
  encoders.forEach((enc, k) => {
    const v = encoderVelocity(log.t, enc, opts.minWindowS);
    velocitySources.push(v.source);
    for (let i = s; i < e; i++) {
      x.push(v.vel[i]);
      y.push(volts[i]);
      source.push({ enc: k, sample: i });
    }
  });
  const fit = fitLine(x, y, { exclude: opts.exclude });
  const warnings: string[] = [];
  let res = withPoints(fit, x, y, source, velocitySources, warnings);
  if (fit.ok && !(fit.slope > 0)) {
    res = {
      ...res,
      ok: false,
      reason: 'The encoder velocity did not rise with power (kV is not positive). Check the encoder directions and run the ramp again.',
    };
  } else if (fit.ok && fit.intercept < 0) {
    warnings.push('kS came out negative. Exclude the points before the robot started moving and check again.');
  }
  return { ...res, kS: res.ok ? fit.intercept : NaN, kV: res.ok ? fit.slope : NaN };
}

export interface LateralRampInputs {
  kS: number;
  kV: number;
  inPerTick: number;
}

export interface LateralRampResult extends PooledFit {
  lateralInPerTick: number;
  /** Points before the robot started to strafe (commanded speed ≤ 0): RR's docs suggest excluding this plateau. */
  suggestExclude: boolean[];
}

/** RAMP_LATERAL (RR mecanum with dead wheels, Pinpoint, or OTOS): lateralInPerTick. kS and kV come from RAMP_FORWARD. */
export function lateralRampFit(
  log: RampLog,
  powers: MecanumPowers,
  perpEncoders: ReadonlyArray<EncoderSeries>,
  inputs: LateralRampInputs,
  opts: RampFitOptions = {},
): LateralRampResult {
  const n = checkLog(log, 'lateralRampFit');
  for (const k of ['frontLeft', 'backLeft', 'frontRight', 'backRight'] as const) {
    checkSeries(n, powers[k], `lateralRampFit: powers.${k}`);
  }
  const empty = (reason: string): LateralRampResult => ({
    ...fitThroughOrigin([], []),
    ok: false,
    code: 'too-few',
    reason,
    x: [],
    y: [],
    source: [],
    velocitySources: [],
    warnings: [],
    lateralInPerTick: NaN,
    suggestExclude: [],
  });
  if (perpEncoders.length === 0) {
    return empty('No perpendicular (strafe) encoder was found. The lateral ramp needs dead wheels, a Pinpoint, or an OTOS.');
  }
  if (!(Number.isFinite(inputs.kV) && inputs.kV > 0) || !Number.isFinite(inputs.kS)) {
    return empty('The lateral ramp needs kS and kV from the forward ramp first.');
  }
  if (!(Number.isFinite(inputs.inPerTick) && inputs.inPerTick !== 0)) {
    return empty('The lateral ramp needs inches per tick from the forward push first.');
  }
  const volts = lateralAppliedVoltage(log.volts, powers);
  const [s, e] = rrTrimRange(n);
  const x: number[] = [];
  const y: number[] = [];
  const source: PointSource[] = [];
  const velocitySources: VelocitySource[] = [];
  const suggestExclude: boolean[] = [];
  let mostNegative = 0;
  let largest = 0;
  perpEncoders.forEach((enc, k) => {
    const v = encoderVelocity(log.t, enc, opts.minWindowS);
    velocitySources.push(v.source);
    let started = false;
    for (let i = s; i < e; i++) {
      const xi = (volts[i] - inputs.kS) / inputs.kV;
      x.push(xi);
      y.push(v.vel[i] * inputs.inPerTick);
      source.push({ enc: k, sample: i });
      if (xi > 0) started = true;
      suggestExclude.push(!started);
      if (Number.isFinite(v.vel[i])) {
        mostNegative = Math.min(mostNegative, v.vel[i]);
        largest = Math.max(largest, Math.abs(v.vel[i]));
      }
    }
  });
  const fit = fitThroughOrigin(x, y, { exclude: opts.exclude });
  const warnings: string[] = [];
  if (largest > 0 && -mostNegative > 0.2 * largest) {
    warnings.push(
      'A perpendicular encoder read a large negative speed while strafing left. Check the strafe encoder direction.',
    );
  }
  let res: LateralRampResult = {
    ...withPoints(fit, x, y, source, velocitySources, warnings),
    lateralInPerTick: NaN,
    suggestExclude,
  };
  if (fit.ok && !(fit.slope > 0)) {
    res = {
      ...res,
      ok: false,
      reason: 'lateralInPerTick came out zero or negative. Check that the robot strafed left, and check the strafe encoder direction.',
    };
  }
  return { ...res, lateralInPerTick: res.ok ? fit.slope : NaN };
}

/** One drive motor and its encoder (drive-encoder robots). */
export interface MotorEncoder extends EncoderSeries {
  power: ArrayLike<number>;
}

export interface AngularDriveEncoderInputs {
  left: ReadonlyArray<MotorEncoder>;
  right: ReadonlyArray<MotorEncoder>;
  /** IMU angular velocity about z, rad/s, counter-clockwise positive. */
  zRate: ArrayLike<number>;
  drive: DriveKind;
}

export interface AngularDriveEncoderResult {
  ok: boolean;
  reason: string | null;
  /** Feedforward fit: applied voltage (left negated) against wheel velocity (left negated). */
  feedforward: ForwardRampResult;
  /** Track-width fit: (mean right − mean left velocity) × factor against the z rate, through the origin. */
  trackWidth: PooledFit;
  kS: number;
  kV: number;
  trackWidthTicks: number;
}

/**
 * Track-width factor on the measured side (drive encoders): 0.5 for mecanum, 1 for tank. The same as RR's tuning page,
 * and consistent with RR 1.0's kinematics: mecanum (mean right − mean left) / 2 = ω × trackWidth, tank
 * (right − left) = ω × trackWidth.
 */
export function driveEncoderTrackFactor(drive: DriveKind): number {
  return drive === 'mecanum' ? 0.5 : 1;
}

/**
 * Track-width factor on the feedforward side (dead wheels): 1 for mecanum, 2 for tank. (V − kS) / kV is one wheel's
 * surface speed, and RR 1.0's kinematics turn a wheel at ω × trackWidth on mecanum (`MecanumKinematics.inverse`, whose
 * two-argument constructor sets trackWidth = (track + wheelbase) / 2) and at ω × 0.5 × trackWidth on tank
 * (`TankKinematics.inverse`); the quickstart builds both from inPerTick × trackWidthTicks. So these factors give the
 * value RR's drive turns with, and the same value the drive-encoder fit gives. RR's own tuning page uses 2 (mecanum)
 * and 1 (tank) here, which shows twice this on mecanum and half on tank.
 */
export function deadWheelTrackFactor(drive: DriveKind): number {
  return drive === 'mecanum' ? 1 : 2;
}

/** RAMP_ANGULAR on drive encoders: kS, kV, and trackWidthTicks (samples aligned by index). */
export function angularRampDriveEncoders(
  log: RampLog,
  inputs: AngularDriveEncoderInputs,
  opts: { exclude?: ArrayLike<boolean>; trackExclude?: ArrayLike<boolean>; minWindowS?: number } = {},
): AngularDriveEncoderResult {
  const n = checkLog(log, 'angularRampDriveEncoders');
  checkSeries(n, inputs.zRate, 'angularRampDriveEncoders: zRate');
  if (inputs.left.length === 0 || inputs.right.length === 0) {
    throw new RangeError('angularRampDriveEncoders needs at least one left and one right motor encoder');
  }
  const [s, e] = rrTrimRange(n);
  const leftVel = inputs.left.map((m) => encoderVelocity(log.t, m, opts.minWindowS));
  const rightVel = inputs.right.map((m) => encoderVelocity(log.t, m, opts.minWindowS));

  // Feedforward: every wheel pooled, the left side negated (left motors run at −power while spinning CCW).
  const x: number[] = [];
  const y: number[] = [];
  const source: PointSource[] = [];
  const sides: Array<[ReadonlyArray<MotorEncoder>, typeof leftVel, number, number]> = [
    [inputs.left, leftVel, -1, 0],
    [inputs.right, rightVel, 1, inputs.left.length],
  ];
  for (const [motors, vels, sign, offset] of sides) {
    motors.forEach((m, k) => {
      checkSeries(n, m.power, 'angularRampDriveEncoders: power');
      for (let i = s; i < e; i++) {
        x.push(sign * vels[k].vel[i]);
        y.push(sign * m.power[i] * log.volts[i]);
        source.push({ enc: offset + k, sample: i });
      }
    });
  }
  const velocitySources = [...leftVel, ...rightVel].map((v) => v.source);
  const ffFit = fitLine(x, y, { exclude: opts.exclude });
  const ffWarnings: string[] = [];
  let feedforward: ForwardRampResult = {
    ...withPoints(ffFit, x, y, source, velocitySources, ffWarnings),
    kS: NaN,
    kV: NaN,
  };
  if (ffFit.ok && !(ffFit.slope > 0)) {
    feedforward = {
      ...feedforward,
      ok: false,
      reason: 'The wheel velocity did not rise with power (kV is not positive). Check the motor and encoder directions.',
    };
  } else if (ffFit.ok && ffFit.intercept < 0) {
    ffWarnings.push('kS came out negative. Exclude the points before the robot started turning and check again.');
  }
  if (feedforward.ok) feedforward = { ...feedforward, kS: ffFit.intercept, kV: ffFit.slope };

  // Track width: index-aligned (RR's page appears to offset this series by one sample; Kinetic does not).
  const factor = driveEncoderTrackFactor(inputs.drive);
  const tx: number[] = [];
  const ty: number[] = [];
  const tsrc: PointSource[] = [];
  for (let i = s; i < e; i++) {
    let l = 0;
    for (const v of leftVel) l += v.vel[i];
    let r = 0;
    for (const v of rightVel) r += v.vel[i];
    tx.push(inputs.zRate[i]);
    ty.push((r / rightVel.length - l / leftVel.length) * factor);
    tsrc.push({ enc: -1, sample: i });
  }
  const twFit = fitThroughOrigin(tx, ty, { exclude: opts.trackExclude });
  let trackWidth = withPoints(twFit, tx, ty, tsrc, velocitySources, []);
  if (twFit.ok && !(twFit.slope > 0)) {
    trackWidth = {
      ...trackWidth,
      ok: false,
      reason: 'The track width came out zero or negative. Check the IMU orientation (z must read counter-clockwise positive).',
    };
  }
  const ok = feedforward.ok && trackWidth.ok;
  return {
    ok,
    reason: ok ? null : (feedforward.reason ?? trackWidth.reason),
    feedforward,
    trackWidth,
    kS: feedforward.kS,
    kV: feedforward.kV,
    trackWidthTicks: trackWidth.ok ? twFit.slope : NaN,
  };
}

export interface AngularDeadWheelInputs {
  /** Every drive motor's power series (the applied voltage uses the largest). */
  powers: ReadonlyArray<ArrayLike<number>>;
  /** Parallel (forward) wheels, in the localizer's order (two-wheel: [par]; three-wheel: [par0, par1]). */
  par: ReadonlyArray<EncoderSeries>;
  /** Perpendicular (strafe) wheels. */
  perp: ReadonlyArray<EncoderSeries>;
  zRate: ArrayLike<number>;
  kS: number;
  kV: number;
  drive: DriveKind;
}

export interface WheelPositionFit extends PooledFit {
  /** The slope: y position for a parallel wheel, x position for a perpendicular wheel, in ticks (RR's convention). */
  ticks: number;
}

export interface AngularDeadWheelResult {
  ok: boolean;
  reason: string | null;
  par: WheelPositionFit[];
  perp: WheelPositionFit[];
  trackWidth: PooledFit;
  trackWidthTicks: number;
}

/** RAMP_ANGULAR on dead wheels, Pinpoint, or OTOS: wheel positions and trackWidthTicks (needs kS and kV). */
export function angularRampDeadWheels(
  log: RampLog,
  inputs: AngularDeadWheelInputs,
  opts: { exclude?: ReadonlyArray<ArrayLike<boolean> | undefined>; trackExclude?: ArrayLike<boolean>; minWindowS?: number } = {},
): AngularDeadWheelResult {
  const n = checkLog(log, 'angularRampDeadWheels');
  checkSeries(n, inputs.zRate, 'angularRampDeadWheels: zRate');
  inputs.powers.forEach((p, i) => checkSeries(n, p, `angularRampDeadWheels: powers[${i}]`));
  const [s, e] = rrTrimRange(n);
  const z = rrTrim(inputs.zRate);
  const wheels = [...inputs.par, ...inputs.perp];
  const fits: WheelPositionFit[] = wheels.map((enc, k) => {
    const v = encoderVelocity(log.t, enc, opts.minWindowS);
    const y = v.vel.slice(s, e);
    const src: PointSource[] = y.map((_, j) => ({ enc: k, sample: s + j }));
    const f = fitThroughOrigin(z, y, { exclude: opts.exclude?.[k] });
    return { ...withPoints(f, z.slice(), y, src, [v.source], []), ticks: f.ok ? f.slope : NaN };
  });
  const par = fits.slice(0, inputs.par.length);
  const perp = fits.slice(inputs.par.length);

  let trackWidth: PooledFit;
  if (!(Number.isFinite(inputs.kV) && inputs.kV > 0) || !Number.isFinite(inputs.kS)) {
    trackWidth = {
      ...fitThroughOrigin([], []),
      ok: false,
      code: 'too-few',
      reason: 'The track width needs kS and kV from the forward ramp first.',
      x: [],
      y: [],
      source: [],
      velocitySources: [],
      warnings: [],
    };
  } else {
    const volts = appliedVoltage(log.volts, inputs.powers);
    const factor = deadWheelTrackFactor(inputs.drive);
    const ty: number[] = [];
    const src: PointSource[] = [];
    for (let i = s; i < e; i++) {
      ty.push(((volts[i] - inputs.kS) / inputs.kV) * factor);
      src.push({ enc: -1, sample: i });
    }
    const f = fitThroughOrigin(z, ty, { exclude: opts.trackExclude });
    trackWidth = withPoints(f, z.slice(), ty, src, [], []);
    if (f.ok && !(f.slope > 0)) {
      trackWidth = {
        ...trackWidth,
        ok: false,
        reason: 'The track width came out zero or negative. Check the IMU orientation (z must read counter-clockwise positive).',
      };
    }
  }
  const bad = [...fits, trackWidth].find((f) => !f.ok);
  return {
    ok: !bad,
    reason: bad ? bad.reason : null,
    par,
    perp,
    trackWidth,
    trackWidthTicks: trackWidth.ok ? trackWidth.slope : NaN,
  };
}

export type RrDeadWheelLocalizer = 'twoDeadWheel' | 'threeDeadWheel' | 'pinpoint';

/**
 * Map wheel-position fits to RR's Params fields (§3.8): TwoDeadWheelLocalizer and PinpointLocalizer → parYTicks and
 * perpXTicks; ThreeDeadWheelLocalizer → par0YTicks, par1YTicks, and perpXTicks. Missing wheels are left out.
 * Each field is the fit's slope (RR's dead-wheel localizers read a parallel pod as vx + parYTicks·ω), except the
 * Pinpoint's parYTicks: PinpointLocalizer passes it to GoBildaPinpointDriver.setOffsets as the X pod offset, which goBILDA
 * documents as left of center positive, so it is −slope (the same rule as analyze.ts analyzeRampAngular).
 */
export function rrWheelPositionFields(
  localizer: RrDeadWheelLocalizer,
  result: Pick<AngularDeadWheelResult, 'par' | 'perp'>,
): Record<string, number> {
  const out: Record<string, number> = {};
  const perp = result.perp[0]?.ticks;
  if (localizer === 'threeDeadWheel') {
    if (result.par[0]) out.par0YTicks = result.par[0].ticks;
    if (result.par[1]) out.par1YTicks = result.par[1].ticks;
  } else if (result.par[0]) out.parYTicks = localizer === 'pinpoint' ? -result.par[0].ticks : result.par[0].ticks;
  if (perp !== undefined) out.perpXTicks = perp;
  return out;
}

export interface SpinAxisCheck {
  ok: boolean;
  /** The axis with the largest peak rate. */
  axis: 'x' | 'y' | 'z';
  /** True when the dominant axis read mostly negative during a counter-clockwise spin. */
  reversed: boolean;
  message: string | null;
}

/**
 * IMU orientation check on a counter-clockwise spin (§3.2): the dominant axis must be +z. Unlike RR's page (whose
 * negative-rotation branch never runs), a negative z is reported as "reversed z" in words.
 */
export function checkSpinAxis(rates: { x: ArrayLike<number>; y: ArrayLike<number>; z: ArrayLike<number> }): SpinAxisCheck {
  let best: 'x' | 'y' | 'z' = 'z';
  let bestPeak = -1;
  let bestSigned = 0;
  for (const axis of ['x', 'y', 'z'] as const) {
    let maxV = 0;
    let minV = 0;
    for (let i = 0; i < rates[axis].length; i++) {
      const v = rates[axis][i];
      if (!Number.isFinite(v)) continue;
      maxV = Math.max(maxV, v);
      minV = Math.min(minV, v);
    }
    const peak = Math.max(maxV, -minV);
    if (peak > bestPeak) {
      bestPeak = peak;
      best = axis;
      bestSigned = maxV >= -minV ? maxV : minV;
    }
  }
  if (!(bestPeak > 0)) {
    return { ok: false, axis: best, reversed: false, message: 'The IMU read no rotation. Check the IMU name and that the robot turned.' };
  }
  const reversed = bestSigned < 0;
  if (best === 'z' && !reversed) return { ok: true, axis: 'z', reversed: false, message: null };
  const message =
    best === 'z'
      ? 'Reversed z: the IMU read clockwise while the robot turned counter-clockwise. Fix the IMU orientation (logo and USB directions).'
      : `More rotation about the ${reversed ? '−' : '+'}${best} axis than about +z. Fix the IMU orientation (logo and USB directions).`;
  return { ok: false, axis: best, reversed, message };
}

export interface KaFitInputs {
  /** Reference (profile) velocity and acceleration per sample. */
  vRef: ArrayLike<number>;
  aRef: ArrayLike<number>;
  /** Applied feedforward voltage (or power, in power units) per sample. */
  applied: ArrayLike<number>;
  kS: number;
  kV: number;
  /** Samples with abs(aRef) at or below this are cruise or rest and left out (default 1e-6). */
  minAccel?: number;
  exclude?: ArrayLike<boolean>;
}

export interface KaFitResult extends LineFit {
  kA: number;
  /** Residual voltage V − kS·sgn(vRef) − kV·vRef per sample (the fit's y). */
  residual: number[];
}

/** FF_CHECK automatic kA (Kinetic addition, §3.5): residual voltage against reference acceleration, through the origin. */
export function feedforwardKaFit(inputs: KaFitInputs): KaFitResult {
  const n = inputs.vRef.length;
  if (inputs.aRef.length !== n || inputs.applied.length !== n) {
    throw new RangeError('feedforwardKaFit: vRef, aRef, and applied must have the same length');
  }
  const minAccel = inputs.minAccel ?? 1e-6;
  const residual: number[] = new Array(n);
  const exclude: boolean[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const v = inputs.vRef[i];
    residual[i] = inputs.applied[i] - inputs.kS * Math.sign(v) - inputs.kV * v;
    exclude[i] = !(Math.abs(inputs.aRef[i]) > minAccel) || !!(inputs.exclude && inputs.exclude[i]);
  }
  const fit = fitThroughOrigin(inputs.aRef, residual, { exclude });
  return { ...fit, kA: fit.ok ? fit.slope : NaN, residual };
}
