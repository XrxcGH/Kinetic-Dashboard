// Drive Tuning analysis of the localizer: PUSH_FORWARD, PUSH_LATERAL, SPIN_OFFSETS, OTOS, ODOMETRY_CHECK, and
// LOCALIZATION.
import type { DriveTestKind } from '@shared/protocol';
import { holonomicDrive } from '../../tuning/drive/targetMap.ts';
import { trialStats } from '../../tuning/drive/estimators.ts';
import {
  angularScalar,
  otosLinearScalar,
  pedroForwardPodSign,
  pedroPodOffsets,
  rrLateralTicks,
  spinAccepted,
  spinPodOffsets,
  spinSolvable,
  theoryCheck,
  trackedPointFromSpin,
} from '../../tuning/drive/push.ts';
import type { AnalyzeContext, CatalogCheck, MeasuredValue, TestAnalysis, TestRun } from './analysisTypes.ts';
import { analysis, finite, fmtPct, fmtValue, KINETIC, num, nums, obj, objs, PEDRO, refused, RR } from './analysisHelpers.ts';

/** A ticks check: flagged over 5% (THEORY_TOLERANCE), with a warning that names both numbers. */
function ticksCheck(label: string, measured: number, catalog: number | null | undefined, basis: string, warnings: string[]): CatalogCheck | null {
  if (!(measured > 0) || !(typeof catalog === 'number' && catalog > 0)) return null;
  const { flag } = theoryCheck(measured, catalog);
  const diff = (measured - catalog) / catalog;
  if (flag) {
    warnings.push(
      `${label}: measured ${fmtValue(measured, 4)}, but ${basis} gives ${fmtValue(catalog, 4)} (${diff >= 0 ? '+' : ''}${fmtPct(diff)}). Check the selected motor or pod, the wheel diameter, and the gear ratio.`,
    );
  }
  return { label, measured, catalog, units: 'ticks per in', basis, diff, flag };
}

function pushDistance(run: TestRun, ctx: AnalyzeContext): number {
  const typed = num(ctx.typedDistanceIn);
  return typed > 0 ? typed : Math.abs(num(run.values.distanceIn));
}

export function analyzePush(run: TestRun, ctx: AnalyzeContext, lateral: boolean): TestAnalysis {
  const test: DriveTestKind = lateral ? 'PUSH_LATERAL' : 'PUSH_FORWARD';
  if (run.values.moved === false) return refused(test, 'The robot did not move. Push it slowly and straight, then let go.');
  const dist = pushDistance(run, ctx);
  if (!(dist > 0)) return refused(test, 'Enter the distance you pushed the robot, in inches.');
  const wheels = nums(run.values.wheels);
  const pods = nums(run.values.pods);
  const measured = Math.abs(num(run.values.distanceIn));
  const notes: string[] = [];
  const warnings: string[] = [];
  const values: MeasuredValue[] = [];
  const canon: Record<string, number> = {};
  const checks: CatalogCheck[] = [];
  const typed = num(ctx.typedDistanceIn) > 0;
  if (typed && measured > 0) {
    const err = (measured - dist) / dist;
    notes.push(`The localizer read ${fmtValue(measured, 4)} in against your ${fmtValue(dist, 4)} in (${err >= 0 ? '+' : ''}${fmtPct(err)}).`);
  } else if (measured > 0) {
    notes.push(`Using the localizer's ${fmtValue(measured, 4)} in. Type the tape-measure distance for a better value.`);
  }
  const loc = ctx.localizer ?? 'driveEncoders';
  const usePods = loc === 'deadWheels2' || loc === 'deadWheels3';
  // Road Runner counts a Pinpoint's own pod ticks (its PinpointView encoders and the ramp loggers read the device's raw
  // encoder counts, and RAMP_ANGULAR fits parYTicks and perpXTicks in them), so its inPerTick is per pod tick there.
  const podTicks = usePods || (ctx.profile === 'rr1' && loc === 'pinpoint');
  if (!lateral) {
    let ticks = NaN;
    if (podTicks && pods.length) ticks = loc === 'deadWheels3' && pods.length >= 2 ? (pods[0] + pods[1]) / 2 : pods[0];
    else if (wheels.length) ticks = wheels.reduce((s, x) => s + x, 0) / wheels.length;
    if (finite(ticks) && wheels.length && !podTicks) {
      const mag = wheels.reduce((s, x) => s + Math.abs(x), 0) / wheels.length;
      if (Math.abs(ticks) < 0.25 * mag) return refused(test, 'The forward ticks are near zero: the encoders on one side are probably reversed. Run Directions first.', { notes });
    }
    if (finite(ticks) && ticks < 0) return refused(test, 'The forward ticks went down while pushing forward. Fix the encoder directions (Directions) first.', { notes });
    if (finite(ticks) && ticks > 0) {
      const inPerTick = dist / ticks;
      canon.inPerTick = inPerTick;
      // The catalog cross-check: drive-encoder ticks against the drive motor's, pod ticks against the pod's.
      const ref = ctx.catalog;
      if (ref) {
        // Every drive encoder must count (a pod robot may leave some unplugged or reversed): else no drive-encoder check.
        const mags = wheels.map((x) => Math.abs(x));
        const top = mags.length ? Math.max(...mags) : 0;
        const wheelTicks = top > 0 && mags.every((x) => x >= 0.5 * top) ? mags.reduce((sum, x) => sum + x, 0) / mags.length : NaN;
        const podCount = pods.length && (usePods || loc === 'pinpoint') ? (loc === 'deadWheels3' && pods.length >= 2 ? (pods[0] + pods[1]) / 2 : pods[0]) : NaN;
        const c1 = ref.motorId && wheelTicks > 0 ? ticksCheck('Drive encoder ticks per inch', wheelTicks / dist, ref.ticksPerIn, ref.motorId, warnings) : null;
        const c2 = ref.podId && podCount > 0 ? ticksCheck('Pod ticks per inch', podCount / dist, ref.podTicksPerIn, ref.podId, warnings) : null;
        if (c1) checks.push(c1);
        if (c2) checks.push(c2);
      }
      if (ctx.profile === 'rr1') {
        values.push({ key: 'inPerTick', label: 'Inches per tick', value: inPerTick, units: 'in per tick', estimator: RR, inches: `${fmtValue(1 / inPerTick, 4)} ticks per in` });
      } else if (ctx.profile === 'pedro3' && usePods) {
        values.push({ key: 'forwardTicksToInches', label: 'Forward inches per tick', value: inPerTick, units: 'in per tick', estimator: PEDRO });
      } else if (ctx.profile === 'pedro3' && loc === 'pinpoint' && pods.length && pods[0] > 0) {
        notes.push(`The Pinpoint counted ${fmtValue(pods[0] / dist, 4)} ticks per inch; goBILDA pods need no ticksPerUnit.`);
      } else {
        notes.push(`${fmtValue(1 / inPerTick, 4)} encoder ticks per inch.`);
      }
    }
  } else {
    let lateralInPerTick = NaN;
    if (usePods && pods.length >= 2 && pods[pods.length - 1] > 0) lateralInPerTick = dist / pods[pods.length - 1];
    else if (wheels.length === 4) {
      const lt = rrLateralTicks({ leftFront: wheels[0], rightFront: wheels[1], leftBack: wheels[2], rightBack: wheels[3] });
      if (!(lt > 0)) return refused(test, 'The lateral ticks are zero or negative. Push the robot to the left, and check the motor and encoder directions.', { notes });
      lateralInPerTick = dist / lt;
      const fwdTicks = wheels.reduce((s, x) => s + Math.abs(x), 0) / 4;
      const known = num(ctx.known?.inPerTick);
      const ratio = known > 0 ? lateralInPerTick / known : NaN;
      if (finite(ratio)) {
        canon.strafeMultiplier = 1 / ratio;
        if (ratio < 0.6 || ratio > 1.0) warnings.push(`lateralInPerTick is ${fmtValue(ratio, 3)} × inPerTick; 0.6 to 1.0 is typical (strafing slips). Push again and check.`);
      } else if (fwdTicks > 0) {
        canon.strafeMultiplier = lt / (dist / (known > 0 ? known : dist / lt));
      }
    }
    if (finite(lateralInPerTick) && lateralInPerTick > 0) {
      canon.lateralInPerTick = lateralInPerTick;
      if (ctx.profile === 'rr1') values.push({ key: 'lateralInPerTick', label: 'Lateral inches per tick', value: lateralInPerTick, units: 'in per tick', estimator: RR });
      else if (ctx.profile === 'pedro3' && usePods) values.push({ key: 'strafeTicksToInches', label: 'Strafe inches per tick', value: lateralInPerTick, units: 'in per tick', estimator: PEDRO });
      const known = num(ctx.known?.inPerTick);
      if (known > 0 && holonomicDrive(ctx.drive)) {
        const m = known / lateralInPerTick;
        canon.strafeMultiplier = m;
        if (ctx.profile === 'kinetic' || ctx.profile === 'measure') {
          values.push({ key: 'strafeMultiplier', label: 'Strafe multiplier', value: m, units: '', estimator: KINETIC, inches: `Strafing needs ${fmtValue(m, 3)} × the wheel travel of driving` });
        }
      }
    }
  }
  if (!values.length && !notes.length) return refused(test, 'No encoder moved during the push. Check the encoder cables and names in Setup.');
  return analysis(test, {
    ok: true,
    values,
    produces: lateral ? ['lateralInPerTick'] : ['inPerTick'],
    notes,
    warnings,
    checks,
    canon,
  });
}

export function analyzeSpin(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const reading = { x: num(run.values.dx), y: num(run.values.dy), headingChange: num(run.values.dh) };
  if (![reading.x, reading.y, reading.headingChange].every(finite)) return refused('SPIN_OFFSETS', 'The localizer did not report the spin. Check the localizer in Setup.');
  if (!spinAccepted(reading)) {
    return refused('SPIN_OFFSETS', `The robot turned ${fmtValue((Math.abs(reading.headingChange) * 180) / Math.PI, 3)}°; at least 175° is needed. Run it again and let it finish the half turn.`);
  }
  if (!spinSolvable(reading)) return refused('SPIN_OFFSETS', 'The robot turned close to a whole turn, so the offsets cannot be solved. Run it again and stop after a half turn.');
  const notes: string[] = [];
  const values: MeasuredValue[] = [];
  const canon: Record<string, number> = {};
  if (ctx.localizer === 'otos') {
    const exact = trackedPointFromSpin(reading);
    values.push({ key: 'xOffset', label: 'OTOS x offset', value: exact.px, units: 'in', estimator: KINETIC });
    values.push({ key: 'yOffset', label: 'OTOS y offset', value: exact.py, units: 'in', estimator: KINETIC });
  } else {
    const r = spinPodOffsets([reading]);
    if (!r.ok) return refused('SPIN_OFFSETS', r.reason ?? 'The offsets could not be solved. Run the spin again.');
    // Solved for the heading change the localizer measured (a powered spin stops past 180°), for every profile; Pedro's
    // own tuner halves the displacement, which assumes exactly 180°, so that value is shown as a check.
    const fwd = r.offsets.forwardPodLateral;
    const str = r.offsets.strafePodForward;
    // Pedro's two-wheel localizer subtracts xPodOffset·Δθ from the forward pod, so it wants minus the lateral position
    // (push.ts pedroPodOffsets); every other localizer and profile takes the position itself. canon keeps the meaning.
    const pedro = ctx.profile === 'pedro3';
    const written = pedro ? pedroPodOffsets(r.offsets, ctx.localizer) : { xPodOffset: fwd, yPodOffset: str };
    const flipped = pedro && pedroForwardPodSign(ctx.localizer) < 0;
    values.push({
      key: 'xPodOffset',
      label: 'Forward pod offset',
      value: written.xPodOffset,
      units: 'in',
      estimator: KINETIC,
      inches: flipped ? 'Positive = right of center' : 'Positive = left of center',
    });
    values.push({ key: 'yPodOffset', label: 'Strafe pod offset', value: written.yPodOffset, units: 'in', estimator: KINETIC, inches: 'Positive = forward of center' });
    canon.xPodOffset = fwd;
    canon.yPodOffset = str;
    notes.push(`Solved for the measured ${fmtValue((reading.headingChange * 180) / Math.PI, 4)}° turn, not an assumed 180°.`);
    if (flipped) {
      notes.push(
        `The forward pod is ${fmtValue(Math.abs(fwd), 3)} in ${fwd >= 0 ? 'left' : 'right'} of center. Pedro's two-wheel localizer subtracts the forward pod offset times the turn, so its offset is positive right of center: the opposite of Pinpoint's sign.`,
      );
    }
    if (pedro) {
      // Pedro's own tuners, Pinpoint and two-wheel alike, show (−y/2, −x/2) of the displacement (push.ts
      // pedroPodOffsets), so the check is shown as Pedro shows it; on two-wheel its forward value is the opposite sign.
      const half = r.halfTurn;
      const shown = `${fmtValue(half.forwardPodLateral, 3)} in and ${fmtValue(half.strafePodForward, 3)} in`;
      notes.push(
        flipped
          ? `Pedro's two-wheel tuner, which assumes exactly 180°, would show ${shown}. It uses Pinpoint's sign for the forward pod, which Pedro's two-wheel localizer reads the other way, so Kinetic's value is the one to write.`
          : `Pedro's tuner, which assumes exactly 180°, would show ${shown}.`,
      );
    }
  }
  return analysis('SPIN_OFFSETS', { values, produces: ['podOffsets'], notes, canon });
}

export function analyzeOtos(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const mode = typeof run.values.mode === 'string' ? run.values.mode : 'angular';
  const values: MeasuredValue[] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  if (mode === 'angular') {
    const turns = num(ctx.params?.turns ?? run.values.turns);
    const acc = num(run.values.accumulatedRad);
    const imu = num(run.values.imuTurnedRad);
    const realTurns = imu > 0 && !(turns > 0) ? Math.abs(imu) / (2 * Math.PI) : turns;
    if (!(realTurns > 0) || !finite(acc) || acc === 0) return refused('OTOS', 'The OTOS did not report a turn. Turn the robot the number of full turns you set, then press STOP.');
    const s = angularScalar(realTurns, acc);
    values.push({ key: 'angularScalar', label: 'OTOS angular scalar', value: s, units: '', estimator: "SparkFun's formula, written" });
    if (imu > 0) notes.push(`The hub IMU counted ${fmtValue(imu / (2 * Math.PI), 4)} turns.`);
    if (s < 0.872 || s > 1.127) warnings.push('The scalar is outside 0.872 to 1.127: check the turn count and run it again.');
  } else if (mode === 'linear') {
    const measured = Math.abs(num(run.values.distanceIn));
    const actual = num(ctx.typedDistanceIn);
    if (!(actual > 0)) return refused('OTOS', 'Type the tape-measure distance you pushed, in inches.');
    if (!(measured > 0)) return refused('OTOS', 'The OTOS did not report a distance. Push the robot along the lane, then let go.');
    const s = otosLinearScalar(actual, measured);
    values.push({ key: 'linearScalar', label: 'OTOS linear scalar', value: s, units: '', estimator: "SparkFun's formula, written" });
    notes.push("Road Runner's docs state the inverse ratio; Kinetic writes actual / measured, as SparkFun and Pedro do.");
    if (s < 0.872 || s > 1.127) warnings.push('The scalar is outside 0.872 to 1.127: measure again.');
  } else {
    return refused('OTOS', 'This OTOS mode is shown for reference only in this version.');
  }
  return analysis('OTOS', { values, produces: ['otos'], notes, warnings });
}

/** Pedro's ODOMETRY_CHECK pass rules: x and y each 2 to 144 in, the turn 0.02 to 2π rad; rest drift 0.2 in or 0.5°. */
export function analyzeOdometryCheck(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const fwd = obj(run.values.forward);
  const left = obj(run.values.left);
  const turn = obj(run.values.turn);
  const rest = obj(run.values.rest);
  const notes: string[] = [];
  const warnings: string[] = [];
  const axis = (name: string, v: number, lo: number, hi: number, unit: string) => {
    if (!finite(v)) return;
    if (v < 0) warnings.push(`${name}: ${fmtValue(v, 3)} ${unit} went the wrong way: a pod or encoder direction is flipped.`);
    else if (v < lo) warnings.push(`${name}: ${fmtValue(v, 3)} ${unit} is too small: the resolution (ticks per inch) is set too high.`);
    else if (v > hi) warnings.push(`${name}: ${fmtValue(v, 3)} ${unit} is too large: the resolution is set too low.`);
    else notes.push(`${name}: ${fmtValue(v, 3)} ${unit}, within ${lo} to ${fmtValue(hi, 3)}.`);
  };
  axis('Forward', num(fwd.dx), 2, 144, 'in');
  if (ctx.drive !== 'tank') axis('Left', num(left.dy), 2, 144, 'in');
  axis('Turn', num(turn.dh), 0.02, 2 * Math.PI, 'rad');
  const rx = Math.hypot(num(rest.dx) || 0, num(rest.dy) || 0);
  const rh = Math.abs(num(rest.dh) || 0);
  if (rx > 0.2 || rh > (0.5 * Math.PI) / 180) warnings.push(`At rest it drifted ${fmtValue(rx, 2)} in and ${fmtValue((rh * 180) / Math.PI, 2)}° in 5 s (more than 0.2 in or 0.5°).`);
  else notes.push(`At rest it drifted ${fmtValue(rx, 2)} in and ${fmtValue((rh * 180) / Math.PI, 2)}° in 5 s.`);
  const pass = warnings.length === 0;
  return analysis('ODOMETRY_CHECK', { ok: pass, reason: pass ? null : 'The odometry check found problems (below).', produces: pass ? ['odometryCheck'] : [], notes, warnings, canon: { restDriftIn: rx, restDriftRad: rh } });
}

export function analyzeLocalization(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const marks = objs(run.values.marks);
  const start = nums(run.values.start);
  const notes = [
    'Check the field view while you drove: forward is +x, left is +y, and counter-clockwise turns raise the heading.',
  ];
  const values: MeasuredValue[] = [];
  if (marks.length >= 2 && start.length >= 3) {
    const ex = marks.map((m) => num(m.x) - start[0]);
    const ey = marks.map((m) => num(m.y) - start[1]);
    const eh = marks.map((m) => num(m.h) - start[2]);
    const sx = trialStats(ex).sd;
    const sy = trialStats(ey).sd;
    const sh = trialStats(eh).sd;
    const floorIn = Math.max(0.05, num(ctx.known?.restDriftIn) || 0);
    const floorRad = Math.max(0.002, num(ctx.known?.restDriftRad) || 0);
    const est = "Kinetic's suggestion (spread of your returns to the mark)";
    values.push({ key: 'odometryStdDevs.xIn', label: 'Odometry std dev x', value: Math.max(sx, floorIn), units: 'in', estimator: est, suggestion: true, n: marks.length });
    values.push({ key: 'odometryStdDevs.yIn', label: 'Odometry std dev y', value: Math.max(sy, floorIn), units: 'in', estimator: est, suggestion: true, n: marks.length });
    values.push({ key: 'odometryStdDevs.headingRad', label: 'Odometry std dev heading', value: Math.max(sh, floorRad), units: 'rad', estimator: est, suggestion: true, n: marks.length });
  } else {
    notes.push('Press A on gamepad 1 each time the robot is back on the floor mark (two or more) for suggested odometry standard deviations.');
  }
  return analysis('LOCALIZATION', { ok: true, values, produces: ['localization'], notes });
}
