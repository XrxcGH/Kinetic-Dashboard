// Tests for the Pedro Pathing 2.x profile (item 10 S44; DRIVE-TUNING-SPEC §3.1, §3.4, §3.11): detection of both
// sub-modes and the localizer from in-memory sources, the target map's applies values and read-only members (held check
// H3: nothing is verified against the 2.x jar yet), the sub-mode filter, and the test order for both sub-modes.
// Synthetic sources only (no team's code).  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectProfile } from '../../src/tuning/drive/detect.ts';
import { testOrder, gateSteps, TEST_LABELS, RESULT_LABELS } from '../../src/tuning/drive/order.ts';
import { PROFILES, TARGET_MAPS, pedro2Map, pedro2TargetsForMode, pedro2ModesOf } from '../../src/tuning/drive/profiles/index.ts';
import { checkValue, resolveTargets, targetsFor, toTestValueTarget, targetProblems, USABLE_PROFILES } from '../../src/tuning/drive/targetMap.ts';

const J = 'TeamCode/src/main/java/org/example/robot';
const gradle = (text) => ({ path: 'build.dependencies.gradle', text });
const src = (name, text) => ({ path: `${J}/${name}.java`, text });
const byId = (id) => {
  const t = pedro2Map.targets.find((x) => x.id === id);
  assert.ok(t, `missing target ${id}`);
  return t;
};

/** A 2.0.x-shaped constants file (PIDF sub-mode: no PredictiveBrakingCoefficients) with a Pinpoint localizer. */
const PIDF_CONSTANTS = `package org.example.robot;
// Synthetic Pedro Pathing 2.0 constants for tests.
public class Constants {
    public static FollowerConstants followerConstants = new FollowerConstants()
            .mass(11.2)
            .forwardZeroPowerAcceleration(-38.5)
            .lateralZeroPowerAcceleration(-61.0)
            .translationalPIDFCoefficients(new PIDFCoefficients(0.1, 0, 0.01, 0))
            .headingPIDFCoefficients(new PIDFCoefficients(1, 0, 0, 0.01))
            .drivePIDFCoefficients(new FilteredPIDFCoefficients(0.025, 0, 0.00001, 0.6, 0.01))
            .centripetalScaling(0.0005);

    public static MecanumConstants driveConstants = new MecanumConstants().xVelocity(60.1).yVelocity(48.7);

    public static PinpointConstants localizerConstants = new PinpointConstants()
            .forwardPodY(-5)
            .strafePodX(0.5)
            .encoderResolution(GoBildaPinpointDriver.GoBildaOdometryPods.goBILDA_4_BAR_POD);

    // new PredictiveBrakingCoefficients(0.1, 0.05, 0.002) is not used here (a comment is not code).
}`;

const PIDF_INPUT = { gradle: [gradle("implementation 'com.pedropathing:ftc:2.0.4'")], sources: [src('Constants', PIDF_CONSTANTS)] };

// ------------------------------------------------------------------------------------------------ detection

test('PIDF sub-mode from in-memory sources: the profile, the drive, the Pinpoint localizer, and the builder anchors', () => {
  const r = detectProfile(PIDF_INPUT);
  assert.equal(r.profile, 'pedro2');
  assert.equal(r.detected, 'pedro2');
  assert.equal(r.pedro2Mode, 'pidf', 'a commented PredictiveBrakingCoefficients is not the Predictive Braking sub-mode');
  assert.equal(r.pedroVersion, '2.0.4');
  assert.equal(r.drive, 'mecanum');
  assert.equal(r.localizer, 'pinpoint');
  assert.equal(r.usesImu, false);
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.anchors['pedro2:FollowerConstants'], { file: `${J}/Constants.java`, classChain: ['Constants'], runtime: 'org.example.robot.Constants.followerConstants' });
  assert.equal(r.anchors['pedro2:MecanumConstants'].runtime, 'org.example.robot.Constants.driveConstants');
  assert.equal(r.anchors['pedro2:PinpointConstants'].runtime, 'org.example.robot.Constants.localizerConstants');
  assert.deepEqual(r.ambiguous, []);
});

test('Pedro 2.x localizers: two-wheel and three-wheel IMU read the hub IMU; a chain built inline is found by its class', () => {
  const two = detectProfile({
    gradle: [gradle("implementation 'com.pedropathing:ftc:2.1.0'")],
    sources: [src('Constants', 'package org.example.robot; public class Constants { public static TwoWheelConstants loc = new TwoWheelConstants().forwardPodY(1); }')],
  });
  assert.equal(two.profile, 'pedro2');
  assert.equal(two.localizer, 'deadWheels2');
  assert.equal(two.usesImu, true);
  const three = detectProfile({
    gradle: [gradle("implementation 'com.pedropathing:ftc:2.1.0'")],
    sources: [src('Constants', 'package org.example.robot; public class Constants { static Follower create(HardwareMap h) { return new FollowerBuilder(new FollowerConstants().mass(10), h).threeWheelLocalizer(new ThreeWheelConstants().leftPodY(7)).build(); } }')],
  });
  assert.equal(three.localizer, 'deadWheels3');
  assert.equal(three.usesImu, false);
  assert.deepEqual(three.anchors['pedro2:FollowerConstants'], { file: `${J}/Constants.java`, classChain: ['Constants'], runtime: '' }, 'an inline chain is written but has no live path');
  const otos = detectProfile({
    gradle: [gradle("implementation 'com.pedropathing:ftc:2.1.0'")],
    sources: [src('Constants', 'package org.example.robot; public class Constants { public static OTOSConstants loc = new OTOSConstants(); }')],
  });
  assert.equal(otos.localizer, 'otos');
});

test('a library-shaped class that only keeps the constants is not a builder chain', () => {
  const r = detectProfile({
    gradle: [gradle("implementation 'com.pedropathing:ftc:2.0.4'")],
    sources: [src('Constants', PIDF_CONSTANTS), src('Follower', 'package org.example.robot; public class Follower { public final FollowerConstants constants; Follower(FollowerConstants c) { constants = c; } }')],
  });
  assert.equal(r.anchors['pedro2:FollowerConstants'].file, `${J}/Constants.java`);
  assert.deepEqual(r.ambiguous, []);
});

test('Pedro 2.x is a usable profile that the picker offers', () => {
  assert.ok(USABLE_PROFILES.includes('pedro2'));
  assert.equal(TARGET_MAPS.pedro2, pedro2Map);
  const info = PROFILES.find((p) => p.id === 'pedro2');
  assert.equal(info.label, 'Pedro Pathing 2.x');
  assert.equal(info.phase, 1, 'built: listed among the picker radios, not as a later version');
});

// ------------------------------------------------------------------------------------------------ target map

const READ_ONLY_KINDS = ['PIDF_LOOP', 'PREDICTIVE_BRAKE', 'CENTRIPETAL'];

test('every Pedro 2.x value is source only (applies "deploy", no live path) until the 2.x jar check (H3)', () => {
  const ids = new Set();
  for (const t of pedro2Map.targets) {
    assert.deepEqual(targetProblems(t), [], t.id);
    assert.ok(!ids.has(t.id), `duplicate id ${t.id}`);
    ids.add(t.id);
    assert.equal(t.applies, 'deploy', `${t.id} applies`);
    assert.equal(t.runtime, undefined, `${t.id} has no live path`);
    assert.equal(t.phase, undefined, `${t.id} is offered now`);
    assert.ok(t.label, `${t.id} label`);
    assert.match(t.file, /^\{pedro2:\w+\}$/, `${t.id} is anchored by its builder type`);
    assert.ok(t.shape === 'builderCall' || t.shape === 'constructorArgs', `${t.id} shape`);
    assert.equal(toTestValueTarget({ ...t, file: 'F.java', classChain: ['Constants'] }), null, `${t.id} is never applied live`);
  }
});

test('the values the three Pedro 2.x test kinds measure are read-only, matching DriveLoopTests', () => {
  const measured = pedro2Map.targets.filter((t) => t.measuredBy?.some((k) => READ_ONLY_KINDS.includes(k)));
  assert.ok(measured.length >= 30);
  for (const t of measured) assert.equal(t.readOnly, true, `${t.id} is read-only`);
  assert.equal(byId('FollowerConstants.centripetalScaling').readOnly, true);
  assert.equal(byId('FollowerConstants.predictiveBrakingCoefficients.kP').readOnly, true);
  assert.deepEqual(byId('FollowerConstants.drivePIDFCoefficients.T').valid, { min: 0, max: 1 });
  assert.equal(byId('FollowerConstants.translationalPIDFCoefficients.F').call, 'PIDFCoefficients');
  assert.equal(byId('FollowerConstants.translationalPIDFCoefficients.F').arg, 3);
  assert.equal(byId('FollowerConstants.drivePIDFCoefficients.F').arg, 4);
  assert.equal(byId('FollowerConstants.predictiveBrakingCoefficients.kQuadratic').arg, 2);
});

test('members not verified in Run C are read-only; the documented setup values are writable', () => {
  for (const id of [
    'MecanumConstants.maxPower',
    'MecanumConstants.leftFrontMotorDirection',
    'FollowerConstants.useSecondaryDrivePIDF',
    'PathConstraints.PathConstraints.arg0',
    'PinpointConstants.customEncoderResolution',
    'TwoWheelConstants.forwardPodY',
    'ThreeWheelIMUConstants.leftPodY',
    'OTOSConstants.linearScalar',
    'DriveEncoderConstants.forwardTicksToInches',
  ]) {
    assert.equal(byId(id).readOnly, true, `${id} is read-only`);
    assert.ok(byId(id).note, `${id} says why`);
  }
  const writable = pedro2Map.targets.filter((t) => !t.readOnly).map((t) => t.id);
  for (const id of [
    'FollowerConstants.mass',
    'FollowerConstants.forwardZeroPowerAcceleration',
    'FollowerConstants.lateralZeroPowerAcceleration',
    'MecanumConstants.xVelocity',
    'MecanumConstants.yVelocity',
    'PinpointConstants.forwardPodY',
    'PinpointConstants.strafePodX',
    'PinpointConstants.forwardEncoderDirection',
    'ThreeWheelConstants.turnTicksToInches',
    'ThreeWheelConstants.strafeEncoderDirection',
  ]) {
    assert.ok(writable.includes(id), `${id} is writable`);
  }
  assert.ok(!writable.some((id) => /PIDF|predictiveBraking|centripetal|Kalman/.test(id)), 'no loop value is writable');
});

test('units, signs, and results: mass in kilograms, zero-power accelerations negative, Pinpoint offsets from the spin', () => {
  const mass = byId('FollowerConstants.mass');
  assert.equal(mass.units, 'kg');
  assert.equal(mass.measuredBy, undefined, 'typed on the Setup step');
  assert.equal(byId('MecanumConstants.xVelocity').measuredBy[0], 'VMAX');
  assert.equal(byId('MecanumConstants.yVelocity').units, 'in/s');
  const zpa = byId('FollowerConstants.forwardZeroPowerAcceleration');
  assert.deepEqual(zpa.measuredBy, ['DECEL']);
  assert.equal(checkValue(zpa, -40), null);
  assert.equal(checkValue(zpa, 40), 'Forward zero-power acceleration must be negative.');
  assert.equal(byId('PinpointConstants.forwardPodY').result, 'xPodOffset');
  assert.equal(byId('PinpointConstants.strafePodX').result, 'yPodOffset');
  assert.deepEqual(byId('PinpointConstants.forwardEncoderDirection').enumValues, ['FORWARD', 'REVERSED']);
  assert.equal(byId('ThreeWheelConstants.leftEncoderDirection').enumType, 'Encoder');
});

test('the sub-mode filter: the drive loop in PIDF only, Predictive Braking in its sub-mode only, both apply the same way', () => {
  const pidf = pedro2TargetsForMode(pedro2Map.targets, 'pidf');
  const pb = pedro2TargetsForMode(pedro2Map.targets, 'predictiveBraking');
  assert.deepEqual(pedro2TargetsForMode(pedro2Map.targets, null), pidf, 'null is the PIDF sub-mode');
  assert.ok(pidf.some((t) => t.id === 'FollowerConstants.drivePIDFCoefficients.P'));
  assert.ok(!pidf.some((t) => t.id.startsWith('FollowerConstants.predictiveBrakingCoefficients')));
  assert.ok(pb.some((t) => t.id === 'FollowerConstants.predictiveBrakingCoefficients.kLinear'));
  assert.ok(!pb.some((t) => /drivePIDF|driveKalman|useSecondaryDrivePIDF/i.test(t.id)));
  for (const list of [pidf, pb]) {
    for (const id of ['FollowerConstants.translationalPIDFCoefficients.P', 'FollowerConstants.headingPIDFCoefficients.P', 'FollowerConstants.centripetalScaling', 'FollowerConstants.mass', 'MecanumConstants.xVelocity']) {
      assert.ok(list.some((t) => t.id === id), `${id} in both sub-modes`);
    }
    assert.ok(list.every((t) => t.applies === 'deploy'));
  }
  // The applies and read-only values per field are the same in both sub-modes.
  const both = pidf.filter((t) => pb.includes(t));
  assert.ok(both.length > 40);
  assert.equal(pidf.length + pb.length - both.length, pedro2Map.targets.length);
  assert.deepEqual(pedro2ModesOf(byId('FollowerConstants.driveKalmanFilterParameters.modelCovariance')), ['pidf']);
  assert.deepEqual(pedro2ModesOf(byId('FollowerConstants.predictiveBrakingCoefficients.kP')), ['predictiveBraking']);
});

test('the targets resolve against the PIDF constants: FollowerConstants and Pinpoint resolve, other localizers stay out', () => {
  const r = detectProfile(PIDF_INPUT);
  const list = targetsFor(pedro2TargetsForMode(pedro2Map.targets, r.pedro2Mode), { drive: r.drive, localizer: r.localizer });
  assert.ok(!list.some((t) => t.when?.localizer && !t.when.localizer.includes('pinpoint')));
  const res = resolveTargets(list, r.anchors);
  const mass = res.targets.find((t) => t.id === 'FollowerConstants.mass');
  assert.equal(mass.file, `${J}/Constants.java`);
  assert.deepEqual(mass.classChain, ['Constants']);
  assert.ok(res.targets.some((t) => t.id === 'PinpointConstants.forwardPodY'));
  assert.ok(res.unresolved.some((u) => u.id.startsWith('PathConstraints.')), 'no PathConstraints in this file');
  assert.ok(res.targets.every((t) => t.applies === 'deploy' && !t.runtime));
});

// ------------------------------------------------------------------------------------------------ order

const steps = (o) => o.map((s) => s.test);

test('PIDF sub-mode order (§3.4): directions, localizer, VMAX, ZPA, the PIDF loops, centripetal, validation', () => {
  const o = testOrder({ profile: 'pedro2', drive: 'mecanum', localizer: 'pinpoint', pedro2Mode: 'pidf' });
  assert.deepEqual(steps(o.filter((s) => !s.optional)), ['DIRECTIONS', 'SPIN_OFFSETS', 'VMAX', 'DECEL', 'PIDF_LOOP', 'CENTRIPETAL', 'VALIDATE']);
  assert.deepEqual(o.find((s) => s.test === 'DECEL').needs, ['vmax']);
  assert.deepEqual(o.find((s) => s.test === 'PIDF_LOOP').needs, ['decel']);
  assert.deepEqual(o.find((s) => s.test === 'CENTRIPETAL').needs, ['pidf']);
  assert.deepEqual(o.find((s) => s.test === 'VALIDATE').needs, ['centripetal']);
  assert.ok(!o.some((s) => s.test === 'PREDICTIVE_BRAKE'));
  // No mode (detection found none): PIDF, the 2.0.x default.
  assert.deepEqual(testOrder({ profile: 'pedro2', drive: 'mecanum', localizer: 'pinpoint' }), o);
  assert.deepEqual(testOrder({ profile: 'pedro2', drive: 'mecanum', localizer: 'pinpoint', pedro2Mode: null }), o);
});

test('Predictive Braking sub-mode order: PREDICTIVE_BRAKE takes the place of the PIDF loops', () => {
  const o = testOrder({ profile: 'pedro2', drive: 'mecanum', localizer: 'pinpoint', pedro2Mode: 'predictiveBraking' });
  assert.deepEqual(steps(o.filter((s) => !s.optional)), ['DIRECTIONS', 'SPIN_OFFSETS', 'VMAX', 'DECEL', 'PREDICTIVE_BRAKE', 'CENTRIPETAL', 'VALIDATE']);
  assert.deepEqual(o.find((s) => s.test === 'CENTRIPETAL').needs, ['predictiveBraking']);
  assert.ok(!o.some((s) => s.test === 'PIDF_LOOP'));
});

test('Pedro 2.x localizer steps: dead wheels push and spin, the IMU when used, OTOS calibration, no OctoQuad', () => {
  const three = testOrder({ profile: 'pedro2', drive: 'mecanum', localizer: 'deadWheels3', usesImu: true });
  assert.deepEqual(steps(three).slice(0, 5), ['DIRECTIONS', 'IMU', 'PUSH_FORWARD', 'PUSH_LATERAL', 'SPIN_OFFSETS']);
  assert.ok(!testOrder({ profile: 'pedro2', drive: 'mecanum', localizer: 'deadWheels3' }).some((s) => s.test === 'IMU'));
  assert.ok(testOrder({ profile: 'pedro2', drive: 'mecanum', localizer: 'deadWheels2' }).some((s) => s.test === 'IMU'));
  assert.deepEqual(steps(testOrder({ profile: 'pedro2', drive: 'mecanum', localizer: 'otos' })).slice(0, 2), ['DIRECTIONS', 'OTOS']);
  assert.ok(!testOrder({ profile: 'pedro2', drive: 'mecanum', localizer: 'octoquad' }).some((s) => s.test === 'OCTOQUAD'));
  // Every step has a name, and every result a phrase for the "Needs ..." message.
  for (const loc of [null, 'pinpoint', 'otos', 'deadWheels2', 'deadWheels3', 'driveEncoders']) {
    for (const mode of ['pidf', 'predictiveBraking']) {
      for (const st of testOrder({ profile: 'pedro2', drive: 'mecanum', localizer: loc, pedro2Mode: mode })) {
        assert.ok(TEST_LABELS[st.test], st.test);
        for (const k of [...st.needs, ...st.produces]) assert.ok(RESULT_LABELS[k], k);
      }
    }
  }
});

test('gating names the missing Pedro 2.x result and the test that gives it', () => {
  const ctx = { profile: 'pedro2', drive: 'mecanum', localizer: 'pinpoint', pedro2Mode: 'pidf' };
  let g = gateSteps({ ...ctx, results: ['directions', 'podOffsets', 'vmax', 'decel'] });
  assert.equal(g.find((s) => s.test === 'PIDF_LOOP').state, 'ready');
  const cen = g.find((s) => s.test === 'CENTRIPETAL');
  assert.equal(cen.state, 'blocked');
  assert.equal(cen.message, 'Needs the PIDF gains from PIDF loops.');
  g = gateSteps({ ...ctx, pedro2Mode: 'predictiveBraking', results: ['directions', 'podOffsets', 'vmax', 'decel'] });
  assert.equal(g.find((s) => s.test === 'CENTRIPETAL').message, 'Needs the predictive braking curve from Predictive braking.');
  g = gateSteps({ ...ctx, results: ['directions', 'podOffsets', 'vmax', 'decel'], done: ['PIDF_LOOP', 'CENTRIPETAL'] });
  assert.equal(g.find((s) => s.test === 'VALIDATE').state, 'blocked', 'a finished run without its result does not unlock validation');
  g = gateSteps({ ...ctx, results: ['directions', 'podOffsets', 'vmax', 'decel', 'pidf', 'centripetal'] });
  assert.equal(g.find((s) => s.test === 'VALIDATE').state, 'ready');
});
