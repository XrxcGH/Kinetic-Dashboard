// Drive Tuning analysis of the voltage ramps: RAMP_FORWARD (kS and kV), RAMP_LATERAL (strafe efficiency), and
// RAMP_ANGULAR (track width and pod positions).
import type { DriveTestKind } from '@shared/protocol';
import { holonomicDrive } from '../../tuning/drive/targetMap.ts';
import type { ResultKey } from '../../tuning/drive/order.ts';
import { fitLine, fitThroughOrigin, type LineFit } from '../../tuning/characterize/fit.ts';
import { deadWheelTrackFactor } from '../../tuning/drive/rrFits.ts';
import { plural } from '../../lib/text.ts';
import type { AnalyzeContext, MeasuredValue, ScatterSpec, TestAnalysis, TestRun } from './analysisTypes.ts';
import {
  analysis,
  appliedVolts,
  column,
  finite,
  fmtPct,
  fmtValue,
  KINETIC,
  kineticFf,
  kineticFfUnits,
  maxPower,
  meanAbs,
  mergeMask,
  num,
  plotted,
  poweredEnd,
  refused,
  RR,
  trimMask,
} from './analysisHelpers.ts';

/** The power, velocity, and volts series of a ramp, with the trim and the student's exclusion applied. */
function rampSeries(run: TestRun, axis: 'forward' | 'lateral' | 'angular') {
  const n = run.rows.length;
  const end = poweredEnd(run);
  const v = column(run, axis === 'forward' ? 'vx' : axis === 'lateral' ? 'vy' : 'w')?.map((x, i) => (i < end ? x : NaN));
  const volts = appliedVolts(run, n, axis === 'angular' ? meanAbs : axis === 'lateral' ? meanAbs : maxPower);
  return { n, end, v, volts };
}

/** A ramp point slower than this (in/s) counts as not moving: STANDSTILL_MIN_IN_S or this fraction of the top speed. */
export const STANDSTILL_MIN_IN_S = 0.5;
export const STANDSTILL_FRACTION = 0.02;

/**
 * Ramp points where the robot was not moving yet: a forward speed at or below
 * max(0.5 in/s, 2% of the run's top speed), or not a number. Before the power passes kS the robot stands still at any
 * voltage up to kS, so those points sit on the voltage axis below the line and tilt the fit (kV about 6% high on the
 * simulator).
 */
export function standstillMask(v: ArrayLike<number>): boolean[] {
  const limit = standstillLimit(v);
  return Array.from(v, (x) => !(x > limit));
}

/** The speed (in/s) at or below which standstillMask calls a point not moving. */
export function standstillLimit(v: ArrayLike<number>): number {
  let top = 0;
  for (let i = 0; i < v.length; i++) if (finite(v[i]) && v[i] > top) top = v[i];
  return Math.max(STANDSTILL_MIN_IN_S, STANDSTILL_FRACTION * top);
}

export function analyzeRampForward(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const { n, end, v, volts } = rampSeries(run, 'forward');
  if (!v || !volts || end < 5) return refused('RAMP_FORWARD', 'Too few samples were recorded. Run the ramp again on a longer lane.');
  const trim = trimMask(n, end);
  const still = standstillMask(v);
  const stillKept = still.filter((s, i) => s && !trim[i] && !(exclude && exclude[i])).length;
  // Road Runner's page fits every point unless the student excludes some (parity); the others leave out the points
  // before the robot moved, automatically.
  const rr = ctx.profile === 'rr1';
  const kept = mergeMask(trim, exclude);
  const mask = rr ? kept : kept.map((m, i) => m || still[i]);
  const fit = fitLine(v, volts, { exclude: mask });
  const scatter: ScatterSpec = { x: plotted(v, rr ? trim : trim.map((m, i) => m || still[i])), y: volts, xLabel: 'Velocity (in/s)', yLabel: 'Applied voltage (V)', model: 'line', slopeLabel: 'kV', interceptLabel: 'kS' };
  // Every kept point standing still (or driving backward): say so, not that the fit had too few points.
  if (!rr && !still.some((s, i) => !s && !kept[i])) return refused('RAMP_FORWARD', 'The robot did not drive forward. Check the directions and run the ramp again.', { scatter: { ...scatter, x: v } });
  if (!fit.ok) return refused('RAMP_FORWARD', fit.reason ?? 'The fit failed.', { scatter });
  if (!(fit.slope > 0)) return refused('RAMP_FORWARD', 'The velocity did not rise with power (kV is not positive). Check the directions and run the ramp again.', { scatter });
  const a = rampValues('RAMP_FORWARD', fit, ctx, scatter, ['kS', 'kV']);
  if (stillKept > 0) {
    a.notes.push(
      rr
        ? `${stillKept} ${stillKept === 1 ? 'point was' : 'points were'} recorded before the robot started moving. Road Runner's tuning page keeps them, and they raise kV and lower kS: drag a box around them on the scatter and press E to leave them out.`
        : `Left out ${plural(stillKept, 'point')} from before the robot started moving (${fmtValue(standstillLimit(v), 2)} in/s or slower).`,
    );
  }
  return a;
}

/** kS and kV from a volts-vs-in/s line, in the profile's units. */
function rampValues(test: DriveTestKind, fit: LineFit, ctx: AnalyzeContext, scatter: ScatterSpec, produces: ResultKey[]): TestAnalysis {
  const kS = fit.intercept;
  const kV = fit.slope;
  const warnings: string[] = [];
  // Only Road Runner keeps the standstill points (analyzeRampForward); the others already leave them out.
  if (kS < 0)
    warnings.push(
      ctx.profile === 'rr1'
        ? 'kS came out negative. Exclude the points before the robot started moving and check again.'
        : 'kS came out negative. Look for points off the line on the scatter, exclude them, and check again.',
    );
  const values: MeasuredValue[] = [];
  const canon: Record<string, number> = { 'kS.V': kS, 'kV.Vin': kV };
  const inches = `${fmtValue(kS, 3)} V + ${fmtValue(kV, 4)} V per in/s`;
  if (ctx.profile === 'rr1') {
    const ipt = num(ctx.known?.inPerTick);
    if (!(ipt > 0)) return refused(test, 'Road Runner needs inches per tick first (Forward push, or the value in your code).', { scatter });
    values.push({ key: 'kS', label: 'kS (static)', value: kS, units: 'V', estimator: RR, r2: fit.r2, n: fit.n, inches });
    values.push({ key: 'kV', label: 'kV (velocity)', value: kV * ipt, units: 'V per tick/s', estimator: RR, r2: fit.r2, n: fit.n, inches });
  } else if (ctx.profile === 'kinetic' || ctx.profile === 'measure') {
    values.push({ key: 'kS', label: 'kStatic', value: kineticFf(kS, ctx.ffUnits), units: kineticFfUnits('', ctx.ffUnits), estimator: KINETIC, r2: fit.r2, n: fit.n, inches });
    values.push({ key: 'kV', label: 'kV (velocity)', value: kineticFf(kV, ctx.ffUnits), units: kineticFfUnits('per in/s', ctx.ffUnits), estimator: KINETIC, r2: fit.r2, n: fit.n, inches });
  } else if (ctx.profile === 'rr05') {
    // Road Runner 0.5.x keeps the feedforward in power units: withRr05Values adds kStatic and kV from the canonical volts.
  } else {
    values.push({ key: 'kS', label: 'kS (static)', value: kS, units: 'V', estimator: KINETIC, r2: fit.r2, n: fit.n });
    values.push({ key: 'kV', label: 'kV (velocity)', value: kV, units: 'V per in/s', estimator: KINETIC, r2: fit.r2, n: fit.n });
  }
  return analysis(test, { values, produces, notes: [`R² ${fmtValue(fit.r2, 4)} over ${fit.n} points.`], warnings, scatter, canon });
}

export function analyzeRampLateral(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const kS = num(ctx.known?.['kS.V']);
  const kV = num(ctx.known?.['kV.Vin']);
  if (!(kV > 0) || !finite(kS)) return refused('RAMP_LATERAL', 'Needs kS and kV from the forward ramp first.');
  const { n, end, v, volts } = rampSeries(run, 'lateral');
  if (!v || !volts || end < 5) return refused('RAMP_LATERAL', 'Too few samples were recorded. Run the ramp again.');
  // x: the forward speed the same voltage would give; y: the measured lateral speed.  Slope = lateral efficiency.
  const x = volts.map((V) => Math.max(0, (V - kS) / kV));
  const left = trimMask(n, end).map((m, i) => m || !(x[i] > 0));
  const fit = fitThroughOrigin(x, v, { exclude: mergeMask(left, exclude) });
  const scatter: ScatterSpec = { x: plotted(x, left), y: v, xLabel: 'Forward-equivalent speed (in/s)', yLabel: 'Lateral speed (in/s)', model: 'origin', slopeLabel: 'Efficiency' };
  if (!fit.ok || !(fit.slope > 0)) return refused('RAMP_LATERAL', fit.reason ?? 'The robot did not strafe left. Check the directions.', { scatter });
  const eff = fit.slope;
  const values: MeasuredValue[] = [];
  const canon: Record<string, number> = { strafeEfficiency: eff, strafeMultiplier: 1 / eff };
  const ipt = num(ctx.known?.inPerTick);
  if (ctx.profile === 'rr1') {
    if (!(ipt > 0)) return refused('RAMP_LATERAL', 'Road Runner needs inches per tick first.', { scatter });
    values.push({ key: 'lateralInPerTick', label: 'Lateral inches per tick', value: eff * ipt, units: 'in per tick', estimator: RR, r2: fit.r2, n: fit.n });
    canon.lateralInPerTick = eff * ipt;
  } else {
    values.push({ key: 'strafeMultiplier', label: 'Strafe multiplier', value: 1 / eff, units: '', estimator: KINETIC, r2: fit.r2, n: fit.n, inches: `Strafing reaches ${fmtPct(eff)} of the forward speed` });
  }
  const negs = v.filter((x) => x < 0);
  const big = Math.max(...v.map((x) => Math.abs(x)).filter(finite));
  const warnings = negs.length && Math.abs(Math.min(...negs)) > 0.2 * big ? ['The lateral speed went negative for part of the run: check the strafe pod direction.'] : [];
  return analysis('RAMP_LATERAL', { values, produces: ['lateralInPerTick'], notes: [`Strafing reaches ${fmtPct(eff)} of the forward speed.`], warnings, scatter, canon });
}

export function analyzeRampAngular(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const n = run.rows.length;
  const end = poweredEnd(run);
  const w = column(run, 'gz') ?? column(run, 'w');
  const volts = appliedVolts(run, n, meanAbs);
  if (!w || !volts || end < 5) return refused('RAMP_ANGULAR', 'Too few samples were recorded. Run the ramp again.');
  const values: MeasuredValue[] = [];
  const canon: Record<string, number> = {};
  const notes: string[] = [];
  const produces: ResultKey[] = [];
  let kS = num(ctx.known?.['kS.V']);
  let kV = num(ctx.known?.['kV.Vin']);
  const ipt = num(ctx.known?.inPerTick);
  const tank = ctx.drive === 'tank';
  const rr = ctx.profile === 'rr1';
  // Road Runner: the track width its kinematics turn with (×1 mecanum, ×2 tank; rrFits deadWheelTrackFactor), from RR
  // core's Kinematics.kt: MecanumKinematics wheels at ω × trackWidth, TankKinematics sides at ω × 0.5 × trackWidth.
  // RR's own dead-wheel page (road-runner-ftc web/tuning/common.ts loadDeadWheelAngularRampRegression) multiplies by
  // ×2 mecanum and ×1 tank instead, so it shows twice this value on mecanum and half on tank (the rrPage note). Others fit
  // the turn radius r (×1: one wheel's surface speed against the turn rate) and turn it into the track width Kinetic's
  // own drive turns with: tank wheels at ω × trackWidth / 2 (KineticDrivetrains.tank), so 2r; mecanum wheels at
  // ω × (trackWidth + wheelbase) / 2 (KineticMecanum), so 2r − wheelbase.
  const factor = rr ? deadWheelTrackFactor(holonomicDrive(ctx.drive) ? 'mecanum' : 'tank') : 1;
  const base = trimMask(n, end);
  // Road Runner with drive encoders: kS and kV come from this ramp (wheel speed against volts).
  const vels = [0, 1, 2, 3].map((i) => column(run, `vel${i}`));
  if (ctx.profile === 'rr1' && (ctx.localizer ?? 'driveEncoders') === 'driveEncoders' && vels.every(Boolean)) {
    if (!(ipt > 0)) return refused('RAMP_ANGULAR', 'Road Runner needs inches per tick first (Forward push).');
    // Wheel order fl, fr, bl, br: the left side runs backward in a counter-clockwise spin.
    const wheelIn = run.rows.map((_, r) => ((Math.abs(vels[0]![r]) + Math.abs(vels[1]![r]) + Math.abs(vels[2]![r]) + Math.abs(vels[3]![r])) / 4) * ipt);
    const fit = fitLine(wheelIn, volts, { exclude: mergeMask(base, exclude) });
    if (fit.ok && fit.slope > 0) {
      kS = fit.intercept;
      kV = fit.slope;
      values.push({ key: 'kS', label: 'kS (static)', value: kS, units: 'V', estimator: RR, r2: fit.r2, n: fit.n });
      values.push({ key: 'kV', label: 'kV (velocity)', value: kV * ipt, units: 'V per tick/s', estimator: RR, r2: fit.r2, n: fit.n });
      canon['kS.V'] = kS;
      canon['kV.Vin'] = kV;
      produces.push('kS', 'kV');
    }
  }
  if (!(kV > 0) || !finite(kS)) return refused('RAMP_ANGULAR', 'Needs kS and kV from the forward ramp first.');
  // Track width: the wheel surface speed the voltage gives, × factor, against the turn rate.
  const y = volts.map((V) => (Math.max(0, V - kS) / kV) * factor);
  const x = w.map((v) => Math.abs(v));
  const left = base.map((m, i) => m || !(x[i] > 0.05));
  const fit = fitThroughOrigin(x, y, { exclude: mergeMask(left, exclude) });
  const scatter: ScatterSpec = {
    x: plotted(x, left),
    y,
    xLabel: 'Turn rate (rad/s)',
    yLabel: factor === 1 ? 'Wheel speed (in/s)' : `Wheel speed × ${factor} (in/s)`,
    model: 'origin',
    slopeLabel: rr ? 'Track width' : 'Turn radius',
  };
  if (!fit.ok || !(fit.slope > 0)) return refused('RAMP_ANGULAR', fit.reason ?? 'The robot did not turn. Check the directions.', { scatter });
  let tw = fit.slope;
  const kineticNotes: string[] = [];
  if (!rr) {
    const radius = fit.slope;
    const radiusNote = `Turn radius ${fmtValue(radius, 4)} in (R² ${fmtValue(fit.r2, 4)}).`;
    if (ctx.profile === 'rr05') {
      // Road Runner 0.5.x's TRACK_WIDTH comes from the turn radius itself (× 1 mecanum, × 2 tank; withRr05Values), so it
      // needs no wheelbase, whatever the project states, and the Kinetic track width is not shown beside it.
      tw = NaN;
    } else if (tank) {
      tw = 2 * radius;
      kineticNotes.push('Kinetic turns a tank robot with track width / 2, so the track width is twice the turn radius.');
    } else {
      const wb = num(ctx.known?.wheelbaseIn);
      if (!(wb > 0))
        return refused('RAMP_ANGULAR', "Set the Wheelbase in the Auto Builder's Project settings (Robot tab) first: Kinetic turns a mecanum robot with (track width + wheelbase) / 2.", { scatter, notes: [radiusNote] });
      // An X-drive turns about its half diagonal (KineticProject.effectiveRadiusIn): radius² = (tw / 2)² + (wb / 2)².
      const xdrive = ctx.drive === 'xdrive';
      tw = xdrive ? (2 * radius > wb ? Math.sqrt(4 * radius * radius - wb * wb) : NaN) : 2 * radius - wb;
      if (!(tw > 0))
        return refused('RAMP_ANGULAR', `The Wheelbase (${fmtValue(wb, 4)} in) is at least twice the turn radius, so it looks wrong. Check it in the Auto Builder's Project settings (Robot tab).`, { scatter, notes: [radiusNote] });
      kineticNotes.push(
        xdrive
          ? `Kinetic turns an X-drive about its half diagonal, so the track width shown is √((2 × turn radius)² − wheelbase²), with the wheelbase ${fmtValue(wb, 4)} in.`
          : `Kinetic turns a mecanum robot with (track width + wheelbase) / 2, so the track width shown is twice the turn radius minus the wheelbase (${fmtValue(wb, 4)} in).`,
      );
    }
    canon.turnRadiusIn = radius;
    kineticNotes.unshift(radiusNote);
  }
  if (finite(tw)) canon.trackWidthIn = tw;
  produces.push('trackWidth');
  if (rr) {
    if (ipt > 0) values.push({ key: 'trackWidthTicks', label: 'Track width', value: tw / ipt, units: 'ticks', estimator: RR, r2: fit.r2, n: fit.n, inches: `${fmtValue(tw, 4)} in` });
  } else if (finite(tw)) {
    values.push({ key: 'trackWidthIn', label: 'Track width', value: tw, units: 'in', estimator: KINETIC, r2: fit.r2, n: fit.n, inches: `Turn radius ${fmtValue(fit.slope, 4)} in` });
  }
  // Three dead wheels, any profile: the parallel pods' lateral separation, which the robot's heading without the IMU
  // divides by (setupModel.headingLengths). Each pod moves at −y·ω; the left pod and the right pod sit on either side
  // of the center, so the separation is the sum of the two slopes' sizes whatever each pod's raw direction.
  if (ctx.localizer === 'deadWheels3' && ipt > 0) {
    const p0 = column(run, 'podv0');
    const p1 = column(run, 'podv1');
    if (p0 && p1) {
      const wz = column(run, 'gz') ?? w;
      const f0 = fitThroughOrigin(wz, p0, { exclude: mergeMask(base, exclude) });
      const f1 = fitThroughOrigin(wz, p1, { exclude: mergeMask(base, exclude) });
      const sep = (Math.abs(f0.slope) + Math.abs(f1.slope)) * ipt;
      if (f0.ok && f1.ok && sep > 0) canon.parSeparationIn = sep;
    }
  }
  // Dead-wheel positions (Road Runner): each pod's speed against the turn rate (signs: rrWheelSign.test.mjs).
  const podv = [0, 1, 2].map((i) => column(run, `podv${i}`)).filter((c): c is number[] => !!c);
  if (ctx.profile === 'rr1' && podv.length >= 2 && (ctx.localizer === 'deadWheels2' || ctx.localizer === 'deadWheels3' || ctx.localizer === 'pinpoint')) {
    const wz = column(run, 'gz') ?? w;
    const podFit = (c: number[]) => fitThroughOrigin(wz, c, { exclude: mergeMask(base, exclude) });
    // Physically a parallel pod at y (left positive) moves at −y·ω and a perpendicular pod at x (forward positive) at
    // x·ω. The written value is each pod's slope against ω, as Road Runner's own tuning page writes it (master_common.ts
    // loadDeadWheelAngularRampRegression), because RR's localizers read the parallel pods as par = vx + parYTicks·ω:
    // TwoDeadWheelLocalizer's x = par − parYTicks·Δθ, ThreeDeadWheelLocalizer's heading = (par0 − par1) /
    // (par0YTicks − par1YTicks), and both read the perpendicular pod as perp = vy + perpXTicks·ω. So RR's "y position" is
    // minus the pod's lateral position. Pinpoint is the exception: PinpointLocalizer hands parYTicks straight to
    // GoBildaPinpointDriver.setOffsets as the X pod offset, which goBILDA documents as left of center positive (the
    // pod's lateral position, the same convention Pedro Pathing uses), so its parallel pod is written as −slope. Its
    // perpendicular pod is the Y pod offset, forward positive, the slope itself.
    const pinpoint = ctx.localizer === 'pinpoint';
    const names: [string, string, number][] =
      ctx.localizer === 'deadWheels3'
        ? [
            ['par0YTicks', 'Parallel wheel 0 y', 1],
            ['par1YTicks', 'Parallel wheel 1 y', 1],
            ['perpXTicks', 'Perpendicular wheel x', 1],
          ]
        : pinpoint
          ? [
              // A Pinpoint has pods, as the rr1 profile's PinpointLocalizer targets call them; dead wheels are wheels.
              ['parYTicks', 'Parallel pod y', -1],
              ['perpXTicks', 'Perpendicular pod x', 1],
            ]
          : [
              ['parYTicks', 'Parallel wheel y', 1],
              ['perpXTicks', 'Perpendicular wheel x', 1],
            ];
    names.forEach(([key, label, s], i) => {
      const c = podv[i];
      if (!c) return;
      const f = podFit(c);
      if (f.ok) values.push({ key, label, value: s * f.slope, units: 'ticks', estimator: RR, r2: f.r2, n: f.n });
    });
    if (values.some((v) => /Ticks$/.test(v.key) && v.key !== 'trackWidthTicks')) produces.push('wheelPositions');
    notes.push(
      pinpoint
        ? "Pod positions (ticks): the parallel pod's y is goBILDA's X pod offset, left of center positive, so it is minus the pod's slope against the turn rate; the perpendicular pod's x is its slope. Road Runner's own tuning page shows the parallel pod's slope itself, the opposite sign."
        : "Wheel positions (ticks): each wheel's slope against the turn rate, as Road Runner's own tuning page shows it, so a parallel wheel's y is minus its distance left of center.",
    );
  }
  // Road Runner on dead wheels, Pinpoint, or OTOS: RR's own tuning page fits (V − kS) / kV × 2 (mecanum) or × 1 (tank)
  // against ω, where Kinetic uses × 1 and × 2 (RR's kinematics), so the page shows twice Kinetic's value on mecanum and
  // half on tank. Pinned against RR's page formula in tests/drive/driveSigns.test.mjs.
  const rrPage =
    ctx.profile === 'rr1' && !!ctx.localizer && ctx.localizer !== 'driveEncoders'
      ? [`Road Runner's own tuning page shows ${tank ? 'half' : 'twice'} this track width for dead wheels; Kinetic's value matches how Road Runner turns the robot.`]
      : [];
  if (rr) notes.unshift(`Track width ${fmtValue(tw, 4)} in (R² ${fmtValue(fit.r2, 4)}).`, ...rrPage);
  else notes.unshift(...kineticNotes, ...(finite(tw) ? [`Track width ${fmtValue(tw, 4)} in.`] : []));
  return analysis('RAMP_ANGULAR', { values, produces, notes, scatter, canon });
}
