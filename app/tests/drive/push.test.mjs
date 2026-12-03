// Unit tests for src/tuning/drive/push.ts (PUSH_FORWARD, PUSH_LATERAL, SPIN_OFFSETS, OTOS math, DRIVE-TUNING-SPEC §3.5),
// including the offset sign conventions with and without the axis swap. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GOBILDA_POD_TICKS_PER_IN,
  angularScalar,
  combineTrials,
  harmonicMean,
  otosHeadingOffset,
  otosLinearScalar,
  otosScalarOutOfRange,
  otosSpinOffset,
  pedro2CornerOffsets,
  pedro2Multiplier,
  pinpointTicksPerUnit,
  podOffsetsFromSpin,
  podPush,
  rrInPerTick,
  rrLateralInPerTick,
  rrLateralTicks,
  rrOtosPositionOffset,
  spinAccepted,
  spinPodOffsets,
  spinSolvable,
  theoreticalInPerTick,
  theoryCheck,
  threeWheelForwardTicksToInches,
  threeWheelSpinOffsets,
  threeWheelTurnTicksToRadians,
  ticksToInchesScale,
  trackedPointFromSpin,
  unwrapHeadingChange,
} from '../../src/tuning/drive/push.ts';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a} (tol ${tol})`);

/**
 * What a localizer with zero offsets configured reports after the robot turns `theta` about its center from heading 0:
 * the tracked point p (robot frame) moves to R(θ)·p, so the reported displacement is (R(θ) − I)·p.
 */
function spinReading(px, py, theta) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return { x: c * px - s * py - px, y: s * px + c * py - py, headingChange: theta };
}

test('RR inPerTick = distance / mean forward ticks; opposed encoders are refused with the reversed hint', () => {
  const ok = rrInPerTick(48, [24000, 24100, 23900]);
  assert.ok(ok.ok);
  close(ok.value, 48 / 24000, 1e-15);
  const opposed = rrInPerTick(48, [24000, -23800]);
  assert.equal(opposed.ok, false);
  assert.match(opposed.reason, /one side are probably reversed/);
  assert.match(rrInPerTick(48, [-24000, -24000]).reason, /went down/);
  assert.match(rrInPerTick(0, [24000]).reason, /distance/);
});

test('RR lateral ticks use 0.25 × (−lf + lb − rb + rf); pushing left reads positive', () => {
  // Strafing left on mecanum: front left and back right wheels turn backward, the other two forward.
  const a = 1000;
  assert.equal(rrLateralTicks({ leftFront: -a, leftBack: a, rightBack: -a, rightFront: a }), a);
  const res = rrLateralInPerTick(48, 30000, 0.002);
  assert.ok(res.ok);
  close(res.value, 0.0016, 1e-15);
  assert.deepEqual(res.warnings, []);
  const odd = rrLateralInPerTick(48, 20000, 0.002); // 1.2 × inPerTick
  assert.match(odd.warnings[0], /0\.6 to 1\.0/);
  assert.equal(rrLateralInPerTick(48, -30000).ok, false);
});

test('push trials: mean written, spread over 1% flagged', () => {
  const tight = combineTrials([0.002, 0.002005, 0.001998]);
  close(tight.value, (0.002 + 0.002005 + 0.001998) / 3, 1e-15);
  assert.equal(tight.spreadFlag, false);
  assert.equal(combineTrials([0.002, 0.00205, 0.00199]).spreadFlag, true);
  assert.equal(combineTrials([0.002]).spreadFlag, false);
});

test('theoretical cross-check from the wheel and the 5% flag', () => {
  // goBILDA 104 mm wheel on a 537.7 ticks/rev motor.
  const theory = theoreticalInPerTick(104 / 25.4, 537.7);
  close(theory, (Math.PI * (104 / 25.4)) / 537.7, 1e-15);
  assert.equal(theoryCheck(theory * 1.03, theory).flag, false);
  assert.equal(theoryCheck(theory * 1.06, theory).flag, true);
  assert.ok(Number.isNaN(theoreticalInPerTick(0, 537.7)));
  close(GOBILDA_POD_TICKS_PER_IN.fourBar / 25.4, 19.894, 0.001, 'presets are ticks per inch');
});

test('Pedro pod pushes: Pinpoint ticksPerUnit, direction by sign, three-wheel harmonic mean, Pedro 2 multiplier', () => {
  close(pinpointTicksPerUnit(-24254, 48), 24254 / 48, 1e-12);
  assert.deepEqual(podPush(-960, 48), { ticksPerInch: 20, reversed: true });
  assert.deepEqual(podPush(960, 48), { ticksPerInch: 20, reversed: false });
  close(harmonicMean(500, 520), 2 / (1 / 500 + 1 / 520), 1e-12);
  // forwardTicksToInches = mean of the two pods' inches per tick.
  close(threeWheelForwardTicksToInches(500, 520), (1 / 500 + 1 / 520) / 2, 1e-15);
  close(ticksToInchesScale(400), 0.0025, 1e-15);
  close(pedro2Multiplier(48, 50, 1.0), 0.96, 1e-12);
  close(pedro2Multiplier(48, 48, 0.96), 0.96, 1e-12, 'stable once right');
  assert.ok(Number.isNaN(pedro2Multiplier(48, 0, 1)));
});

test('SPIN_OFFSETS sign convention (axis swap): positive xPodOffset = forward pod left, positive yPodOffset = strafe pod forward', () => {
  // Forward pod 3 in left of center, strafe pod 5 in behind center: the tracked point is (−5, 3) in the robot frame.
  const forwardPodLateral = 3;
  const strafePodForward = -5;
  const reading = spinReading(strafePodForward, forwardPodLateral, Math.PI);
  const o = podOffsetsFromSpin(reading);
  close(o.forwardPodLateral, 3, 1e-12, 'xPodOffset = −y/2');
  close(o.strafePodForward, -5, 1e-12, 'yPodOffset = −x/2');
  // Without the swap (OTOS) the same reading maps x to x.
  const otos = otosSpinOffset(reading);
  close(otos.x, -5, 1e-12);
  close(otos.y, 3, 1e-12);
});

test('SPIN_OFFSETS averages accepted spins, rejects spins under 175°, and solves each for its measured turn', () => {
  const p = { px: 2.5, py: -4 };
  const theta = (178 * Math.PI) / 180;
  const spins = [spinReading(p.px, p.py, Math.PI), spinReading(p.px, p.py, theta), spinReading(p.px, p.py, (170 * Math.PI) / 180)];
  assert.equal(spinAccepted(spins[2]), false);
  assert.equal(spinAccepted({ x: 0, y: 0, headingChange: -Math.PI }), true, 'either direction');
  const res = spinPodOffsets(spins);
  assert.ok(res.ok);
  assert.equal(res.perSpin.length, 2);
  close(res.offsets.strafePodForward, p.px, 1e-9, 'written x: solved for the measured turn');
  close(res.offsets.forwardPodLateral, p.py, 1e-9, 'written y: solved for the measured turn');
  close(res.perSpin[1].strafePodForward, p.px, 1e-9, 'the 178° spin alone');
  close(res.halfTurn.strafePodForward, p.px, 0.1, "Pedro's half-turn value near the truth");
  assert.ok(Math.abs(res.halfTurn.strafePodForward - p.px) > 1e-6, 'the half-turn value is off for 178°');
  // A spin past 180° (a powered spin stops near 186°): the measured-turn solve is still exact.
  const past = spinPodOffsets([spinReading(p.px, p.py, (186 * Math.PI) / 180)]);
  close(past.offsets.strafePodForward, p.px, 1e-9, '186° x');
  close(past.offsets.forwardPodLateral, p.py, 1e-9, '186° y');
  // Close to a whole turn the offsets cannot be solved.
  const whole = spinPodOffsets([{ x: 0.001, y: 0.001, headingChange: 2 * Math.PI }]);
  assert.equal(whole.ok, false);
  assert.match(whole.reason, /whole turn/);
  const ex = trackedPointFromSpin(spinReading(1, 2, 2));
  close(ex.px, 1, 1e-12);
  close(ex.py, 2, 1e-12);
  assert.ok(Number.isNaN(trackedPointFromSpin({ x: 0, y: 0, headingChange: 2 * Math.PI }).px));
  const none = spinPodOffsets([spins[2]]);
  assert.equal(none.ok, false);
  assert.match(none.reason, /175/);
});

test('three-wheel spins: pod Y = −x/π per stage, strafePodX from the mean y/π, turnTicksToRadians rescale', () => {
  const res = threeWheelSpinOffsets({ x: -3 * Math.PI, y: 2 * Math.PI }, { x: 3.2 * Math.PI, y: 2.2 * Math.PI }, 0.002, 0.001);
  close(res.leftPodY, 3, 1e-12);
  close(res.rightPodY, -3.2, 1e-12);
  close(res.strafePodX, 2.1 * 2, 1e-12);
  close(threeWheelTurnTicksToRadians(0.002, 2 * Math.PI * 1.02), 0.002 / 1.02, 1e-15);
});

test('Pedro 2 corner method from (72, 72), named by meaning', () => {
  assert.deepEqual(pedro2CornerOffsets(66, 80), { strafePodX: 3, forwardPodY: -4 });
});

test('OTOS: angular scalar, linear scalar (actual / measured), heading offset, RR position offset sign, range warning', () => {
  close(angularScalar(10, 10 * 2 * Math.PI * 1.01), 1 / 1.01, 1e-12);
  close(angularScalar(10, -10 * 2 * Math.PI), 1, 1e-12, 'clockwise accumulates negative');
  close(otosLinearScalar(100, 103), 0.9708737864, 1e-9, 'SparkFun example');
  close(otosHeadingOffset(10, 10), Math.PI / 4, 1e-12);
  assert.ok(Number.isNaN(otosHeadingOffset(0, 0)));
  assert.deepEqual(rrOtosPositionOffset(4, -6), { x: 2, y: -3 });
  assert.equal(otosScalarOutOfRange(1.0), false);
  assert.equal(otosScalarOutOfRange(1.2), true);
  assert.equal(otosScalarOutOfRange(NaN), true);
});

test('unwrapHeadingChange accumulates wrapped readings through ±π', () => {
  const readings = [];
  for (let k = 0; k <= 400; k++) {
    const a = (k / 400) * 4 * Math.PI; // two full turns counter-clockwise
    readings.push(Math.atan2(Math.sin(a), Math.cos(a)));
  }
  close(unwrapHeadingChange(readings), 4 * Math.PI, 1e-9);
  close(unwrapHeadingChange(readings.slice().reverse()), -4 * Math.PI, 1e-9);
});

test('spinSolvable: a spin at least 60° from a whole turn', () => {
  const at = (deg) => spinSolvable({ x: 0, y: 0, headingChange: (deg * Math.PI) / 180 });
  assert.equal(at(180), true);
  assert.equal(at(186), true);
  assert.equal(at(299), true);
  assert.equal(at(301), false);
  assert.equal(at(350), false);
  assert.equal(at(-186), true);
  const r = spinPodOffsets([spinReading(1, 2, (330 * Math.PI) / 180)]);
  assert.equal(r.ok, false);
  assert.match(r.reason, /whole turn/);
});
