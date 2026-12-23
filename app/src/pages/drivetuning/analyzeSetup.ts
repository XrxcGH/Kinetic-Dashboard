// Drive Tuning analysis: IMU (the hub orientation) and DIRECTIONS (motor, encoder, and pod directions).
import type { HubFacing } from '@shared/protocol';
import type { AnalyzeContext, MeasuredValue, TestAnalysis, TestRun } from './analysisTypes.ts';
import { analysis, finite, fmtValue, num, nums, obj, objs, refused, sign } from './analysisHelpers.ts';

const HUB_AXIS_UP: Record<HubFacing, { axis: 'x' | 'y' | 'z'; sign: number } | null> = {
  // The hub's z axis comes out of the logo face: a counter-clockwise turn reads +z when the logo faces up.
  UP: { axis: 'z', sign: 1 },
  DOWN: { axis: 'z', sign: -1 },
  FORWARD: null,
  BACKWARD: null,
  LEFT: null,
  RIGHT: null,
};

export function analyzeImu(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const axis = typeof run.values.dominantAxis === 'string' ? run.values.dominantAxis : null;
  const s = sign(run.values.sign);
  if (!axis || !s) return refused('IMU', 'The IMU did not report a turn. Check the IMU name in Setup and run the test again.');
  const turned = Math.abs(num(run.values.turnedRad));
  const notes = [`The hub's ${axis} axis read the counter-clockwise turn as ${s > 0 ? 'positive' : 'negative'}${finite(turned) ? ` over ${fmtValue((turned * 180) / Math.PI, 3)}°` : ''}.`];
  const imu = ctx.imu;
  if (!imu) return refused('IMU', 'Set the hub orientation in Setup first, then run the test again.', { notes });
  const want = HUB_AXIS_UP[imu.logo];
  const consistent = want ? want.axis === axis && want.sign === s : axis !== 'z';
  if (!consistent) {
    const fix =
      axis === 'z'
        ? `Pick logo ${s > 0 ? 'UP' : 'DOWN'} in Setup.`
        : 'The logo faces sideways, forward, or backward: pick the face that matches the robot in Setup.';
    return refused('IMU', `The orientation in Setup (logo ${imu.logo}, USB ${imu.usb}) does not match what the IMU read. ${fix} Then run the test again.`, { notes });
  }
  notes.push(`The orientation in Setup (logo ${imu.logo}, USB ${imu.usb}) matches the turn the IMU read.`);
  const est = 'Kinetic check of the orientation you picked';
  return analysis('IMU', {
    values: [
      { key: 'logoFacingDirection', label: 'Hub logo faces', value: imu.logo, units: '', estimator: est },
      { key: 'usbFacingDirection', label: 'Hub USB ports face', value: imu.usb, units: '', estimator: est },
    ],
    produces: ['imu'],
    notes,
  });
}

const CORNERS = ['fl', 'fr', 'bl', 'br'] as const;

function flip(d: 'FORWARD' | 'REVERSE' | undefined): 'FORWARD' | 'REVERSE' {
  return d === 'REVERSE' ? 'FORWARD' : 'REVERSE';
}

export function analyzeDirections(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const motors = objs(run.values.motors);
  const patterns = obj(run.values.patterns);
  const tank = run.values.tank === true || ctx.drive === 'tank';
  const notes: string[] = [];
  const warnings: string[] = [];
  const values: MeasuredValue[] = [];
  const est = 'Kinetic diagnosis';
  // 1. Each motor alone: its own encoder should count up.
  let encodersOk = true;
  motors.forEach((m, i) => {
    const wheels = nums(m.wheels);
    const own = wheels[i];
    if (!finite(own)) return;
    if (own < 0) {
      encodersOk = false;
      warnings.push(`Motor ${i + 1} ran forward but its encoder counted down: the encoder direction is reversed (or the motor is).`);
    } else if (own === 0) {
      warnings.push(`Motor ${i + 1}'s encoder did not move: check its cable, or the motor is not plugged into the port named in Setup.`);
    }
    const most = num(m.mostMoved);
    if (finite(most) && most !== i) warnings.push(`Motor ${i + 1} moved encoder ${most + 1} the most: two motor ports or names are swapped.`);
  });
  if (motors.length && encodersOk && !warnings.length) notes.push('Each motor moved its own encoder, counting up.');
  // 2. Chassis patterns: forward should go forward, left should go left, the turn should turn counter-clockwise.
  const fwd = obj(patterns.forward);
  const left = obj(patterns.left);
  const turn = obj(patterns.turn);
  const dx = num(fwd.dx);
  const fdh = num(fwd.dh);
  let chassisOk = finite(dx);
  if (finite(dx)) {
    const dirs = ctx.motorDirections ?? {};
    if (dx < 0) {
      chassisOk = false;
      warnings.push('Driving forward moved the robot backward: every motor direction is reversed.');
      for (const c of CORNERS) values.push(dirValue(c, flip(dirs[c]), est));
    } else if (finite(fdh) && Math.abs(fdh) > 0.15) {
      chassisOk = false;
      // The side turning against the drive is reversed: a counter-clockwise turn means the left side ran backward.
      const side = fdh > 0 ? ['fl', 'bl'] : ['fr', 'br'];
      warnings.push(`Driving forward turned the robot ${fdh > 0 ? 'counter-clockwise' : 'clockwise'}: the ${fdh > 0 ? 'left' : 'right'} side's motor directions are reversed.`);
      for (const c of CORNERS) values.push(dirValue(c, side.includes(c) ? flip(dirs[c]) : (dirs[c] ?? 'FORWARD'), est));
    } else {
      notes.push(`Driving forward moved the robot ${fmtValue(dx, 3)} in forward.`);
    }
    if (!tank) {
      const ldy = num(left.dy);
      const ldx = num(left.dx);
      if (finite(ldy) && ldy <= 0) {
        chassisOk = false;
        warnings.push('Strafing left did not move the robot left: one diagonal pair of motors is reversed, or two motors on one side are swapped.');
      } else if (finite(ldy) && finite(ldx) && Math.abs(ldx) > Math.abs(ldy)) {
        chassisOk = false;
        warnings.push('Strafing left moved the robot mostly forward or backward: the front and back motors on one side are swapped.');
      } else if (finite(ldy)) {
        notes.push(`Strafing left moved the robot ${fmtValue(ldy, 3)} in left.`);
      }
    }
    const tdh = num(turn.dh);
    if (finite(tdh) && tdh <= 0) {
      chassisOk = false;
      warnings.push('The counter-clockwise turn pattern turned the robot clockwise (or not at all): check the localizer heading direction.');
    } else if (finite(tdh)) {
      notes.push(`The turn pattern turned the robot ${fmtValue((tdh * 180) / Math.PI, 3)}° counter-clockwise.`);
    }
    if (chassisOk) for (const c of CORNERS) values.push(dirValue(c, dirs[c] ?? 'FORWARD', 'Kinetic check of the directions you set'));
  } else {
    notes.push('The robot was on blocks (or had no pose), so only the encoders were checked.');
  }
  // 3. Pods (odometry): forward should count up on the forward pod, left on the strafe pod.
  const fpods = nums(fwd.pods);
  const lpods = nums(left.pods);
  if (fpods.length >= 1 && finite(fpods[0]) && fpods[0] !== 0) {
    const x = fpods[0] > 0 ? 'FORWARD' : ctx.localizer === 'pinpoint' ? 'REVERSED' : 'REVERSE';
    if (fpods[0] < 0) warnings.push('The forward pod counted down while driving forward: its direction is reversed.');
    // Road Runner names the pods par and perp; Pedro Pathing and the Kinetic follower x and y.
    if (ctx.profile === 'rr1') values.push({ key: 'podDirection.par', label: 'Parallel pod direction', value: x, units: '', estimator: est });
    else values.push({ key: 'podDirection.x', label: 'Forward pod direction', value: x, units: '', estimator: est });
  }
  if (!tank && lpods.length >= 2 && finite(lpods[1]) && lpods[1] !== 0) {
    const y = lpods[1] > 0 ? 'FORWARD' : ctx.localizer === 'pinpoint' ? 'REVERSED' : 'REVERSE';
    if (lpods[1] < 0) warnings.push('The strafe pod counted down while strafing left: its direction is reversed.');
    if (ctx.profile === 'rr1') values.push({ key: 'podDirection.perp', label: 'Perpendicular pod direction', value: y, units: '', estimator: est });
    else values.push({ key: 'podDirection.y', label: 'Strafe pod direction', value: y, units: '', estimator: est });
  }
  const good = encodersOk && (chassisOk || !finite(dx));
  return analysis('DIRECTIONS', {
    ok: values.length > 0 || good,
    reason: values.length > 0 || good ? null : 'Fix the problems below, then run the test again.',
    values,
    produces: good && !warnings.length ? ['directions'] : values.length ? ['directions'] : [],
    notes,
    warnings,
  });
}

function dirValue(c: 'fl' | 'fr' | 'bl' | 'br', d: 'FORWARD' | 'REVERSE', estimator: string): MeasuredValue {
  const label = { fl: 'Front left', fr: 'Front right', bl: 'Back left', br: 'Back right' }[c];
  return { key: `direction.${c}`, label: `${label} motor direction`, value: d, units: '', estimator };
}
