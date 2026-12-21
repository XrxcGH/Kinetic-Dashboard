// Known-truth checks of the Drive Tuning fits (plan item 7 S10, DRIVE-TUNING-SPEC §8 "Known truth on the simulator"): the
// app's estimators (tuning/drive/{push,rrFits,estimators}.ts) run on the simulator's fixtures (tests/fixtures/drive,
// written by FixtureGen from DrivePlant with known true values) and must recover those values. The §8 initial tolerances
// are inPerTick 1%, kV 3%, kS 10%, track width 2%, offsets 0.25 in, braking a and b 10%, and max velocity 3%; the
// constants below are tightened from the spread observed on these fixtures (noted beside each). Checks the fits cannot
// meet yet are `todo` tests with the numbers, so they show in the run without failing it. Fixture shape and columns:
// driveFixtures.mjs. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { driveIndex, loadDriveFixture, relErr } from './driveFixtures.mjs';
import { fitLine } from '../../src/tuning/characterize/fit.ts';
import {
  brakingCurve,
  foresightHeadingId,
  foresightTranslationalId,
  maxVelocity,
  naturalDeceleration,
} from '../../src/tuning/drive/estimators.ts';
import {
  angularScalar,
  otosLinearScalar,
  podPush,
  rrInPerTick,
  rrLateralInPerTick,
  rrLateralTicks,
  spinPodOffsets,
} from '../../src/tuning/drive/push.ts';
import {
  angularRampDeadWheels,
  angularRampDriveEncoders,
  checkSpinAxis,
  feedforwardKaFit,
  forwardRampFit,
  lateralRampFit,
} from '../../src/tuning/drive/rrFits.ts';

/** Tolerances (fractions unless named in inches), each with the largest error seen on the fixtures. */
const TOL = {
  /** Wheel, pod, lateral, and OTOS scales (§8 1%; observed 0.27%, the 145.1 counts-per-turn encoder). */
  inPerTick: 0.005,
  /** kV from the ramps (§8 3%; observed 2.0%, the coarse encoder). */
  kV: 0.025,
  /** kS against kS + kA·(mean ramp acceleration), as a fraction of the true kS (§8 10%; observed 5.2%, 50 ms loop). */
  kS: 0.07,
  /** Track width (§8 2%; observed 1.4%). */
  trackWidth: 0.0175,
  /** Wheel positions from RAMP_ANGULAR, inches (§8 0.25 in; observed 0.027 in). */
  wheelPositionIn: 0.05,
  /** SPIN_OFFSETS pod offsets, inches (§8 0.25 in; observed 0.001 in). */
  spinOffsetIn: 0.01,
  /** Braking-curve a and b (§8 10%; observed 5.8%, the realistic robot's forward a). */
  braking: 0.075,
  /** Max velocity (§8 3%; observed 0.11%). */
  maxVelocity: 0.005,
  /** RAMP_LATERAL lateralInPerTick against the true lateral gains at the same points (not in §8; observed 2.2%). */
  lateralRamp: 0.03,
  /** DECEL mean deceleration against the true coast law (not in §8; observed 4.9%, realistic noise). */
  decel: 0.06,
  /** First-order K, steady speed per unit power (not in §8; observed 0.36%). */
  firstOrderK: 0.01,
  /** First-order τ (not in §8; observed 11.4%, the realistic robot's strafe with velocity noise). */
  firstOrderTau: 0.15,
};

/** The pushed distance of the sim's scripted hand moves (KineticSim `script`): the student's tape measure. */
const PUSH_IN = 24;
const OTOS_LINEAR_IN = 48;
/** TRANSLATIONAL_ID's default move time and the ID tests' default power (DriveCoastTests). */
const ID_MOVE_S = 1.2;
const ID_POWER = 0.4;

const INDEX = driveIndex().fixtures;
const ofTest = (kind) => INDEX.filter((e) => e.test === kind).map((e) => loadDriveFixture(e.file));
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

function near(actual, expected, frac, what) {
  assert.ok(Number.isFinite(actual), `${what}: got ${actual}`);
  const e = relErr(actual, expected);
  assert.ok(e <= frac, `${what}: ${actual} vs true ${expected} (${(100 * e).toFixed(2)}% > ${(100 * frac).toFixed(2)}%)`);
}

function nearIn(actual, expected, inches, what) {
  assert.ok(Number.isFinite(actual), `${what}: got ${actual}`);
  const d = Math.abs(actual - expected);
  assert.ok(d <= inches, `${what}: ${actual.toFixed(4)} in vs true ${expected.toFixed(4)} in (off ${d.toFixed(4)} in > ${inches} in)`);
}

/** True when the robot's localizer has odometry pods in the table (Pinpoint, dead wheels). */
const hasPods = (f) => f.has('pod0');

/** RAMP_FORWARD fitted as the app does, with the points before the robot moved left out (the box exclusion). */
function forwardRamp(f) {
  const log = { t: f.col('t'), volts: f.col('vbatt') };
  const powers = f.indexed('p').map((c) => f.col(c));
  const encoders = hasPods(f)
    ? [{ pos: f.col('pod0'), vel: f.col('podv0'), lynx: false }]
    : f.indexed('pos').map((c, i) => ({ pos: f.col(c), vel: f.col(`vel${i}`), lynx: true }));
  const probe = forwardRampFit(log, powers, encoders);
  const fit = forwardRampFit(log, powers, encoders, { exclude: probe.x.map((x) => !(x > 0)) });
  // probe keeps every point, as Road Runner's page does; fit leaves the standstill points out.
  return { fit, probe, inPerTick: hasPods(f) ? f.truth.podInPerTick : f.truth.wheelInPerTick };
}

/**
 * Mean acceleration (in/s²) over a ramp's moving points of the first pooled encoder. A ramp's intercept is kS plus
 * kA times this (the robot is still speeding up), so kS is checked against kS + kA·a.
 */
function rampAcceleration(fit, t, inPerTick) {
  const ts = [];
  const vs = [];
  fit.source.forEach((s, k) => {
    if (s.enc === 0 && fit.x[k] > 0) {
      ts.push(t[s.sample]);
      vs.push(fit.x[k] * inPerTick);
    }
  });
  return fitLine(ts, vs).slope;
}

/** The forward ramp fixture recorded with the same robot and loop as a lateral or angular one. */
const forwardOf = (f) => loadDriveFixture(f.file.replace(/ramp-(lateral|angular)/, 'ramp-forward'));

/** Rows of a fixture where every given column has the given value. */
function rowsWith(f, match) {
  const cols = Object.entries(match).map(([c, v]) => [f.col(c), v]);
  return f.rows.filter((_, i) => cols.every(([col, v]) => col[i] === v));
}

test('every fixture kind with a fit is covered here, and every fit fixture loads', () => {
  const covered = ['PUSH_FORWARD', 'PUSH_LATERAL', 'SPIN_OFFSETS', 'OTOS', 'RAMP_FORWARD', 'RAMP_LATERAL', 'RAMP_ANGULAR',
    'VMAX', 'DECEL', 'BRAKE', 'HEADING_BRAKE', 'HEADING_ID', 'TRANSLATIONAL_ID', 'IMU', 'FF_CHECK'];
  for (const k of covered) assert.ok(ofTest(k).length > 0, `fixtures for ${k}`);
  for (const f of covered.flatMap(ofTest)) assert.equal(f.synthetic, true, f.file);
});

// ------------------------------------------------------------------------------------------------ pushes and spins

test('PUSH_FORWARD gives the wheel and pod inches per tick (RR inPerTick, Pedro ticks per inch)', () => {
  for (const f of ofTest('PUSH_FORWARD')) {
    const v = f.result.values;
    const r = rrInPerTick(PUSH_IN, v.wheels);
    assert.ok(r.ok, `${f.file}: ${r.reason}`);
    near(r.value, f.truth.wheelInPerTick, TOL.inPerTick, `${f.file} wheel inPerTick`);
    if (hasPods(f)) {
      const pod = podPush(v.pods[0], PUSH_IN);
      assert.equal(pod.reversed, false, `${f.file} forward pod direction`);
      near(1 / pod.ticksPerInch, f.truth.podInPerTick, TOL.inPerTick, `${f.file} forward pod inPerTick`);
    }
  }
});

test('PUSH_LATERAL gives the strafe slip (RR lateralInPerTick) and the strafe pod scale', () => {
  for (const f of ofTest('PUSH_LATERAL')) {
    const v = f.result.values;
    const [fl, fr, bl, br] = v.wheels; // port order fl, fr, bl, br
    const ticks = rrLateralTicks({ leftFront: fl, leftBack: bl, rightBack: br, rightFront: fr });
    const r = rrLateralInPerTick(PUSH_IN, ticks, f.truth.wheelInPerTick);
    assert.ok(r.ok, `${f.file}: ${r.reason}`);
    assert.deepEqual(r.warnings, [], `${f.file} warnings`);
    // Mecanum wheels turn 1 / lateralMultiplier more than the robot moves sideways.
    near(r.value, f.truth.wheelInPerTick * f.truth.lateralMultiplier, TOL.inPerTick, `${f.file} lateralInPerTick`);
    const pod = podPush(v.pods[1], PUSH_IN);
    assert.equal(pod.reversed, false, `${f.file} strafe pod direction`);
    near(1 / pod.ticksPerInch, f.truth.podInPerTick, TOL.inPerTick, `${f.file} strafe pod inPerTick`);
  }
});

test("SPIN_OFFSETS gives the pod offsets, solved for the measured turn (Pedro's half-turn formula for a hand half turn)", () => {
  for (const f of ofTest('SPIN_OFFSETS')) {
    const v = f.result.values;
    const r = spinPodOffsets([{ x: v.dx, y: v.dy, headingChange: v.dh }]);
    assert.ok(r.ok, `${f.file}: ${r.reason}`);
    nearIn(r.offsets.forwardPodLateral, f.truth.forwardPodY, TOL.spinOffsetIn, `${f.file} forward pod lateral`);
    nearIn(r.offsets.strafePodForward, f.truth.strafePodX, TOL.spinOffsetIn, `${f.file} strafe pod forward`);
    if (f.params.hand) {
      nearIn(r.halfTurn.forwardPodLateral, f.truth.forwardPodY, TOL.spinOffsetIn, `${f.file} forward pod lateral (half turn)`);
      nearIn(r.halfTurn.strafePodForward, f.truth.strafePodX, TOL.spinOffsetIn, `${f.file} strafe pod forward (half turn)`);
    }
  }
});

test('SPIN_OFFSETS from a powered spin, which stops past 180°, are solved for the measured turn', () => {
  // The powered spin stops near 186° (dh 3.254 rad ideal, 3.234 realistic): Pedro's half-displacement formula would
  // miss by 0.11 to 0.23 in; the written value uses the measured heading change.
  const powered = ofTest('SPIN_OFFSETS').filter((x) => !x.params.hand);
  assert.ok(powered.length > 0);
  for (const f of powered) {
    const v = f.result.values;
    assert.ok(Math.abs(v.dh) > Math.PI, `${f.file}: the powered spin turned past 180° (${v.dh} rad)`);
    const r = spinPodOffsets([{ x: v.dx, y: v.dy, headingChange: v.dh }]);
    nearIn(r.offsets.forwardPodLateral, f.truth.forwardPodY, TOL.spinOffsetIn, `${f.file} forward pod lateral`);
    nearIn(r.offsets.strafePodForward, f.truth.strafePodX, TOL.spinOffsetIn, `${f.file} strafe pod forward`);
  }
});

test('OTOS gives the linear and angular scalars', () => {
  const otos = ofTest('OTOS');
  const linear = otos.find((f) => f.params.mode === 'linear');
  const angular = otos.find((f) => f.params.mode === 'angular');
  assert.ok(linear && angular);
  // Measured with scalars 1 and zero offsets configured; the hand push is 48 in and the hand turns are 3 full turns.
  near(otosLinearScalar(OTOS_LINEAR_IN, linear.result.values.dx), linear.truth.otosLinearScalar, TOL.inPerTick, 'OTOS linear scalar');
  near(
    angularScalar(angular.params.turns, angular.result.values.accumulatedRad),
    angular.truth.otosAngularScalar,
    TOL.inPerTick,
    'OTOS angular scalar',
  );
});

test('IMU: the spin shows on +z', () => {
  for (const f of ofTest('IMU')) {
    const r = checkSpinAxis({ x: f.col('gx'), y: f.col('gy'), z: f.col('gz') });
    assert.deepEqual([r.ok, r.axis, r.reversed], [true, 'z', false], `${f.file}: ${r.message}`);
  }
});

// ------------------------------------------------------------------------------------------------ ramps

test('RAMP_FORWARD gives kV and kS at every loop period, encoder resolution, battery, and drive', () => {
  for (const f of ofTest('RAMP_FORWARD')) {
    const { fit, inPerTick } = forwardRamp(f);
    assert.ok(fit.ok, `${f.file}: ${fit.reason}`);
    near(fit.kV / inPerTick, f.truth.kVVoltsPerInPerS, TOL.kV, `${f.file} kV (V per in/s)`);
    const a = rampAcceleration(fit, f.col('t'), inPerTick);
    const expected = f.truth.kSVolts + f.truth.kAVoltsPerInPerS2 * a;
    const off = Math.abs(fit.kS - expected) / f.truth.kSVolts;
    assert.ok(off <= TOL.kS, `${f.file} kS ${fit.kS.toFixed(4)} vs kS + kA·a ${expected.toFixed(4)} (${(100 * off).toFixed(2)}% of kS)`);
  }
});

/** The window the plant's encoders average a velocity over (EncoderModel.DEFAULT_WINDOW_S, the hub's 50 ms). */
const VELOCITY_WINDOW_S = 0.05;

test(
  'RAMP_FORWARD kS (RR parity, no acceleration term) is within 10% of the true kS',
  {
    // Kept as a todo on purpose (S2W9): parity cannot hold, and the remedy would break parity. RR's forward-ramp page
    // fits volts = kS + kV·v with no acceleration term, on the device's own windowed velocity. On a ramp the robot is
    // always speeding up (a ≈ 7.2 in/s² at 0.1 power/s here), so that line's intercept is, by physics, kS + kA·a
    // (+7.0% to 8.4% of kS on these fixtures) plus kV·a·W/2 for a velocity averaged over the last W = 50 ms, which reads
    // the speed of 25 ms ago (+2.6% to 3.2%), plus the loop's own lag and encoder steps (+0.1% to 2.5%; 50 ms loop and
    // the coarse encoder are the largest). Total: 10.0% to 12.8% high with the standstill points left out (the box RR's
    // docs ask for, and what the other profiles do automatically). With RR's page as is, every point kept, the
    // standstill points pull the intercept down instead: 10.5% to 16.2% low. Neither is a bug in Kinetic's fit; the next
    // test pins this breakdown as a hard check. Kinetic could subtract kA·a and the window lag (or fit kS and kA
    // together), but the value would then no longer be the one RR's page shows.
    todo:
      "RR's page has no kA term and fits the device's 50 ms windowed velocity, so its kS is kS + kA·a + kV·a·25 ms: " +
      '10.0% to 12.8% high on these fixtures with the standstill points boxed out (10.5% to 16.2% low with them kept). ' +
      'Parity and the true kS cannot both hold; the breakdown is pinned by the next test.',
  },
  () => {
    for (const f of ofTest('RAMP_FORWARD')) {
      const { fit } = forwardRamp(f);
      near(fit.kS, f.truth.kSVolts, 0.1, `${f.file} kS`);
    }
  },
);

test("RAMP_FORWARD RR-parity kS is the true kS plus kA·a plus the velocity window's lag (why parity misses kS)", () => {
  // The plant's true kS + kA·a + kV·a·W/2 (a from the fit's own moving points); observed within 2.5% of kS (the coarse
  // encoder and the 50 ms loop), checked at 3%. The two named terms alone are 9.6% to 11.6% of kS, more than any
  // loop-rate residual, so the RR-parity kS sitting about 10% high is the method, not noise.
  for (const f of ofTest('RAMP_FORWARD')) {
    const T = f.truth;
    const { fit, probe: kept, inPerTick } = forwardRamp(f);
    const a = rampAcceleration(fit, f.col('t'), inPerTick);
    const kAa = T.kAVoltsPerInPerS2 * a;
    const lag = T.kVVoltsPerInPerS * a * (VELOCITY_WINDOW_S / 2);
    const expected = T.kSVolts + kAa + lag;
    const off = Math.abs(fit.kS - expected) / T.kSVolts;
    assert.ok(off <= 0.03, `${f.file} kS ${fit.kS.toFixed(4)} vs kS + kA·a + kV·a·W/2 ${expected.toFixed(4)} (${(100 * off).toFixed(2)}% of kS)`);
    assert.ok((kAa + lag) / T.kSVolts > 0.09, `${f.file}: the two terms are ${(100 * (kAa + lag) / T.kSVolts).toFixed(1)}% of kS`);
    // RR's page as is (every point kept): the standstill points pull kS below the boxed-out value.
    assert.ok(kept.kS < T.kSVolts && kept.kS < fit.kS, `${f.file}: every point kept gives kS ${kept.kS.toFixed(4)}`);
  }
});

test('RAMP_LATERAL gives lateralInPerTick as the true lateral gains predict it', () => {
  for (const f of ofTest('RAMP_LATERAL')) {
    const { fit: ff } = forwardRamp(forwardOf(f));
    const log = { t: f.col('t'), volts: f.col('vbatt') };
    const powers = { frontLeft: f.col('p0'), frontRight: f.col('p1'), backLeft: f.col('p2'), backRight: f.col('p3') };
    const perp = [{ pos: f.col('pod1'), vel: f.col('podv1'), lynx: false }];
    const inputs = { kS: ff.kS, kV: ff.kV, inPerTick: f.truth.podInPerTick };
    const probe = lateralRampFit(log, powers, perp, inputs);
    const r = lateralRampFit(log, powers, perp, inputs, { exclude: probe.suggestExclude });
    assert.ok(r.ok, `${f.file}: ${r.reason}`);
    assert.deepEqual(r.warnings, [], `${f.file} warnings`);
    // At each kept point x = (V − kS)/kV; the true strafe speed there is (V − kS lateral) / kV lateral.
    const xs = [];
    const ys = [];
    r.x.forEach((x, k) => {
      if (probe.suggestExclude[k]) return;
      const volts = x * ff.kV + ff.kS;
      xs.push(x);
      ys.push(Math.max(0, (volts - f.truth.kSLateralVolts) / f.truth.kVLateralVoltsPerInPerS));
    });
    const expected = xs.reduce((s, x, k) => s + x * ys[k], 0) / xs.reduce((s, x) => s + x * x, 0);
    near(r.lateralInPerTick, expected, TOL.lateralRamp, `${f.file} lateralInPerTick`);
  }
});

/** RAMP_ANGULAR on the Pinpoint pods as the app fits it, with kS and kV from the matching forward ramp. */
function angularDeadWheels(f) {
  const { fit: ff } = forwardRamp(forwardOf(f));
  return angularRampDeadWheels({ t: f.col('t'), volts: f.col('vbatt') }, {
    powers: f.indexed('p').map((c) => f.col(c)),
    par: [{ pos: f.col('pod0'), vel: f.col('podv0') }],
    perp: [{ pos: f.col('pod1'), vel: f.col('podv1') }],
    zRate: f.col('gz'),
    kS: ff.kS,
    kV: ff.kV,
    drive: f.truth.drive,
  });
}

/**
 * The track width Road Runner 1.0 turns with, from the plant's geometry: its MecanumKinematics turns a wheel at
 * ω × trackWidth with trackWidth = (track + wheelbase) / 2; its TankKinematics at ω × trackWidth / 2 (the track itself).
 */
const rrTrackWidth = (T) => (T.drive === 'tank' ? T.trackWidthIn : (T.trackWidthIn + T.wheelbaseIn) / 2);

test('the plant states the track width Road Runner turns with', () => {
  for (const f of ofTest('RAMP_ANGULAR')) {
    assert.ok(f.truth.wheelbaseIn > 0, `${f.file} wheelbase`);
    assert.equal(f.truth.rrTrackWidthIn, rrTrackWidth(f.truth), f.file);
  }
});

test('RAMP_ANGULAR on Pinpoint pods gives the wheel positions and the track width (mecanum and tank)', () => {
  const runs = ofTest('RAMP_ANGULAR').filter(hasPods);
  assert.ok(runs.length >= 5);
  assert.ok(runs.some((f) => f.truth.drive === 'tank'), 'a tank drive on pods');
  for (const f of runs) {
    const T = f.truth;
    const r = angularDeadWheels(f);
    assert.ok(r.ok, `${f.file}: ${r.reason}`);
    const ipt = T.podInPerTick;
    // RR's sign convention: the parallel pod's slope is minus its lateral position; the perpendicular pod's is its x.
    nearIn(r.par[0].ticks * ipt, -T.forwardPodY, TOL.wheelPositionIn, `${f.file} parYTicks`);
    nearIn(r.perp[0].ticks * ipt, T.strafePodX, TOL.wheelPositionIn, `${f.file} perpXTicks`);
    near(r.trackWidthTicks * ipt, rrTrackWidth(T), TOL.trackWidth, `${f.file} track width`);
  }
});

/** RAMP_ANGULAR on the drive encoders as the app fits it (left: ports 0 and 2 mecanum, 0 and 1 tank). */
function angularDriveEncoders(f) {
  const tank = f.truth.drive === 'tank';
  const m = (i) => ({ pos: f.col(`pos${i}`), vel: f.col(`vel${i}`), lynx: true, power: f.col(`p${i}`) });
  const inputs = {
    left: tank ? [m(0), m(1)] : [m(0), m(2)],
    right: tank ? [m(2), m(3)] : [m(1), m(3)],
    zRate: f.col('gz'),
    drive: f.truth.drive,
  };
  const log = { t: f.col('t'), volts: f.col('vbatt') };
  const probe = angularRampDriveEncoders(log, inputs);
  return angularRampDriveEncoders(log, inputs, { exclude: probe.feedforward.x.map((x) => !(x > 0)) });
}

test('RAMP_ANGULAR on drive encoders gives kV, kS, and the track width', () => {
  // Every angular fixture logs the drive encoders, the Pinpoint ones included.
  const runs = ofTest('RAMP_ANGULAR');
  assert.ok(runs.length >= 6);
  for (const f of runs) {
    const r = angularDriveEncoders(f);
    const T = f.truth;
    const ipt = T.wheelInPerTick;
    assert.ok(r.ok, `${f.file}: ${r.reason}`);
    near(r.kV / ipt, T.kVVoltsPerInPerS, TOL.kV, `${f.file} kV`);
    const a = rampAcceleration(r.feedforward, f.col('t'), ipt);
    const expected = T.kSVolts + T.kAAngularVoltsPerInPerS2 * a;
    const off = Math.abs(r.kS - expected) / T.kSVolts;
    assert.ok(off <= TOL.kS, `${f.file} kS ${r.kS.toFixed(4)} vs kS + kA·a ${expected.toFixed(4)} (${(100 * off).toFixed(2)}% of kS)`);
    near(r.trackWidthTicks * ipt, rrTrackWidth(T), TOL.trackWidth, `${f.file} track width`);
  }
});

test('RAMP_ANGULAR track width agrees between drive encoders and dead wheels, and with RR (track + wheelbase) / 2 on mecanum', () => {
  // The same run of the same robot, fitted both ways: drive encoders (factor 0.5 mecanum, 1 tank) and the feedforward
  // side of the dead-wheel path (factor 1 mecanum, 2 tank; RR's tuning page uses 2 and 1, which RR's kinematics do not
  // turn with). Within TOL.trackWidth of each other and of RR's value.
  const runs = ofTest('RAMP_ANGULAR').filter(hasPods);
  assert.ok(runs.some((f) => f.truth.drive === 'mecanum') && runs.some((f) => f.truth.drive === 'tank'));
  for (const f of runs) {
    const T = f.truth;
    const enc = angularDriveEncoders(f).trackWidthTicks * T.wheelInPerTick;
    const dead = angularDeadWheels(f).trackWidthTicks * T.podInPerTick;
    const rr = T.drive === 'mecanum' ? (T.trackWidthIn + T.wheelbaseIn) / 2 : T.trackWidthIn;
    near(enc, dead, TOL.trackWidth, `${f.file} drive-encoder track width against the dead-wheel one`);
    near(enc, rr, TOL.trackWidth, `${f.file} drive-encoder track width against RR's`);
    near(dead, rr, TOL.trackWidth, `${f.file} dead-wheel track width against RR's`);
  }
});

// ------------------------------------------------------------------------------------------------ Pedro coast and ID

test('VMAX gives the top speed at the battery voltage it ran at, forward and strafing', () => {
  let checked = 0;
  for (const f of ofTest('VMAX')) {
    const T = f.truth;
    for (const [trial, dir] of [[0, 'forward'], [1, 'left']]) {
      const robot = f.result.values[dir];
      if (!robot) continue;
      const rows = rowsWith(f, { trial, phase: 0 });
      const along = f.col(trial ? 'y' : 'x', rows);
      const r = maxVelocity({ t: f.col('t', rows), v: f.col(trial ? 'vy' : 'vx', rows), pos: along.map((p) => p - along[0]) });
      assert.ok(r.ok, `${f.file} ${dir}: ${r.reason}`);
      assert.ok(r.plateau, `${f.file} ${dir}: no plateau (${r.plateauChange})`);
      const volts = mean(r.window.map((i) => f.col('vbatt', rows)[i]));
      const top = trial ? (volts - T.kSLateralVolts) / T.kVLateralVoltsPerInPerS : (volts - T.kSVolts) / T.kVVoltsPerInPerS;
      near(r.value, top, TOL.maxVelocity, `${f.file} ${dir} max velocity`);
      // The app's estimator and the robot's own ring buffer agree (the table keeps four decimals).
      near(r.value, robot.maxVelocity, 1e-4, `${f.file} ${dir} app and robot`);
      checked++;
    }
  }
  assert.ok(checked >= ofTest('VMAX').length, `every VMAX fixture has a forward trial (${checked} checked)`);
});

test('DECEL gives the mean coast deceleration the true coast law predicts', () => {
  for (const f of ofTest('DECEL')) {
    const v = f.result.values;
    const [a, b] = v.direction === 'left' ? f.truth.coast.lateral : f.truth.coast.forward;
    for (const tr of v.trials) {
      const rows = rowsWith(f, { trial: tr.trial, phase: 1 });
      const speed = f.col(v.direction === 'left' ? 'vy' : 'vx', rows).map((x) => x * tr.sign);
      const r = naturalDeceleration({ t: f.col('t', rows), v: speed });
      assert.ok(r.ok, `${f.file} trial ${tr.trial}: ${r.reason}`);
      // Coasting rolls a·v + b·v², so dv/dt = −v / (a + 2b·v): from v0 to v1 takes a·ln(v0/v1) + 2b·(v0 − v1).
      const v0 = speed[r.window[0]];
      const v1 = speed[r.window[r.window.length - 1]];
      const expected = (v0 - v1) / (a * Math.log(v0 / v1) + 2 * b * (v0 - v1));
      near(r.value, expected, TOL.decel, `${f.file} trial ${tr.trial} deceleration`);
    }
  }
});

test('BRAKE and HEADING_BRAKE give the braking-curve a and b', () => {
  for (const f of [...ofTest('BRAKE'), ...ofTest('HEADING_BRAKE')]) {
    const heading = f.test === 'HEADING_BRAKE';
    const trials = f.result.values.trials.map((x) => ({
      speed: heading ? x.omega : x.speed,
      distance: heading ? x.angle : x.brakeIn,
    }));
    const r = brakingCurve(trials);
    assert.ok(r.ok, `${f.file}: ${r.reason}`);
    // The trials coast (a tiny opposite power), so the curve is the plant's FLOAT coast law.
    const [a, b] = heading ? f.truth.coast.heading : f.params.direction === 'left' ? f.truth.coast.lateral : f.truth.coast.forward;
    near(r.linear, a, TOL.braking, `${f.file} a`);
    near(r.quadratic, b, TOL.braking, `${f.file} b`);
  }
});

test('HEADING_ID and TRANSLATIONAL_ID identify the steady speed per power and the time constant', () => {
  const cases = [];
  for (const f of ofTest('HEADING_ID')) cases.push({ f, axis: 'heading', rows: rowsWith(f, { phase: 0 }) });
  for (const f of ofTest('TRANSLATIONAL_ID')) {
    // The settle second after each 1.2 s move shares its phase, so the move is cut at 1.2 s.
    for (const [phase, axis] of [[0, 'forward'], [1, 'strafe']]) {
      const all = rowsWith(f, { phase });
      const t = f.col('t', all);
      cases.push({ f, axis, rows: all.filter((_, i) => t[i] - t[0] < (f.params.moveS ?? ID_MOVE_S)) });
    }
  }
  for (const { f, axis, rows } of cases) {
    const T = f.truth;
    const t = f.col('t', rows);
    const time = t.map((x) => x - t[0]);
    const lateral = axis === 'strafe';
    const speed = f.col(axis === 'heading' ? 'w' : lateral ? 'vy' : 'vx', rows);
    const power = f.result.values.power ?? ID_POWER;
    const r = axis === 'heading' ? foresightHeadingId(time, speed, { power }) : foresightTranslationalId(time, speed, { axis, power });
    const id = axis === 'heading' ? r : r.primary;
    assert.ok(r.ok, `${f.file} ${axis}: ${r.reason}`);
    const volts = mean(f.col('vbatt', rows).slice(-15)) * power;
    const kS = lateral ? T.kSLateralVolts : T.kSVolts;
    const kV = lateral ? T.kVLateralVoltsPerInPerS : T.kVVoltsPerInPerS;
    const kA = axis === 'heading' ? T.kAAngularVoltsPerInPerS2 : lateral ? T.kALateralVoltsPerInPerS2 : T.kAVoltsPerInPerS2;
    // The turn axis works in wheel-surface in/s: omega = surface speed / turn radius ((track + wheelbase) / 2, mecanum).
    const steady = (volts - kS) / kV / (axis === 'heading' ? T.turnRadiusIn : 1);
    near(id.K, steady / power, TOL.firstOrderK, `${f.file} ${axis} K`);
    near(id.tau, kA / kV, TOL.firstOrderTau, `${f.file} ${axis} tau`);
    if (axis === 'forward') near(r.coastKv, power / steady, TOL.firstOrderK, `${f.file} coast kV`);
  }
});

test('FF_CHECK recovers the kA the robot applied (residual volts against reference acceleration)', () => {
  // The linear check only: the turn variant's fixtures (params.variant "turn") are checked in ffTurn.test.mjs.
  for (const f of ofTest('FF_CHECK').filter((x) => x.params.variant !== 'turn')) {
    const ff = f.params.feedforward;
    const p = f.indexed('p').map((c) => f.col(c));
    const applied = f.col('vbatt').map((vb, i) => (vb * p.reduce((s, col) => s + col[i], 0)) / p.length);
    const r = feedforwardKaFit({ vRef: f.col('rv'), aRef: f.col('ra'), applied, kS: ff.kStatic, kV: ff.kV });
    assert.ok(r.ok, `${f.file}: ${r.reason}`);
    near(r.kA, ff.kA, 0.01, `${f.file} kA`);
    near(r.kA, f.truth.kAVoltsPerInPerS2, 0.01, `${f.file} kA against the plant`);
  }
});
