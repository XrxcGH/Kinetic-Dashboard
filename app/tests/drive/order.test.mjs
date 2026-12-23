// Tests for src/tuning/drive/order.ts (§3.7 validation runs).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testOrder, gateSteps, missingMessage, rrWheelPositionsAtDefaults, validationRuns, TEST_LABELS, RESULT_LABELS } from '../../src/tuning/drive/order.ts';
import { TARGET_MAPS } from '../../src/tuning/drive/profiles/index.ts';
import { targetsFor, USABLE_PROFILES } from '../../src/tuning/drive/targetMap.ts';

const kinds = (steps) => steps.filter((s) => !s.optional).map((s) => s.test);

test('RR 1.0 mecanum with drive encoders follows §3.4', () => {
  const o = testOrder({ profile: 'rr1', drive: 'mecanum', localizer: 'driveEncoders' });
  assert.deepEqual(kinds(o), ['IMU', 'DIRECTIONS', 'PUSH_FORWARD', 'PUSH_LATERAL', 'RAMP_ANGULAR', 'FF_CHECK', 'FEEDBACK', 'VALIDATE']);
  const ramp = o.find((s) => s.test === 'RAMP_ANGULAR');
  assert.deepEqual(ramp.produces, ['kS', 'kV', 'trackWidth']);
  const fb = o.find((s) => s.test === 'FEEDBACK');
  assert.equal(fb.manual, undefined, 'FEEDBACK is a Kinetic run in Phase 2 (item 10 S46), not a manual step');
  assert.equal(fb.follower, 'rr1', 'through the team’s Road Runner drive');
});

test('RR 1.0 with dead wheels or Pinpoint follows §3.4', () => {
  for (const localizer of ['deadWheels2', 'deadWheels3', 'pinpoint']) {
    const o = testOrder({ profile: 'rr1', drive: 'mecanum', localizer });
    assert.deepEqual(kinds(o), ['IMU', 'DIRECTIONS', 'PUSH_FORWARD', 'RAMP_FORWARD', 'RAMP_LATERAL', 'RAMP_ANGULAR', 'FF_CHECK', 'FEEDBACK', 'VALIDATE'], localizer);
    assert.deepEqual(o.find((s) => s.test === 'RAMP_LATERAL').needs, ['kS', 'kV'], 'lateral ramp reuses kS and kV');
    assert.ok(o.find((s) => s.test === 'FEEDBACK').needs.includes('wheelPositions'));
  }
});

test('RR 1.0 with OTOS: OTOS first, inPerTick from it, no wheel positions', () => {
  const o = testOrder({ profile: 'rr1', drive: 'mecanum', localizer: 'otos' });
  assert.deepEqual(kinds(o), ['OTOS', 'IMU', 'DIRECTIONS', 'RAMP_FORWARD', 'RAMP_LATERAL', 'RAMP_ANGULAR', 'FF_CHECK', 'FEEDBACK', 'VALIDATE']);
  assert.ok(o[0].produces.includes('inPerTick'));
  assert.ok(!o.find((s) => s.test === 'FEEDBACK').needs.includes('wheelPositions'));
});

test('RR 1.0 tank has no lateral steps', () => {
  for (const localizer of ['driveEncoders', 'deadWheels3']) {
    const o = testOrder({ profile: 'rr1', drive: 'tank', localizer });
    assert.ok(!o.some((s) => s.test === 'PUSH_LATERAL' || s.test === 'RAMP_LATERAL'), localizer);
    assert.ok(o.some((s) => s.test === 'FEEDBACK'));
  }
});

test('Pedro 3 follows the Foresight order after directions and the localizer', () => {
  const o = testOrder({ profile: 'pedro3', drive: 'mecanum', localizer: 'pinpoint' });
  assert.deepEqual(kinds(o), ['DIRECTIONS', 'SPIN_OFFSETS', 'VMAX', 'DECEL', 'HEADING_BRAKE', 'HEADING_ID', 'BRAKE', 'TRANSLATIONAL_ID', 'VALIDATE']);
  assert.deepEqual(o.find((s) => s.test === 'BRAKE').needs, ['headingBrake', 'headingId'], 'BRAKE holds heading with the previous two');
  assert.deepEqual(kinds(testOrder({ profile: 'pedro3', drive: 'mecanum', localizer: 'otos' })).slice(0, 3), ['DIRECTIONS', 'OTOS', 'VMAX']);
  assert.deepEqual(kinds(testOrder({ profile: 'pedro3', drive: 'mecanum', localizer: 'deadWheels2' })).slice(0, 5), ['DIRECTIONS', 'IMU', 'PUSH_FORWARD', 'PUSH_LATERAL', 'SPIN_OFFSETS']);
  const oq = gateSteps({ profile: 'pedro3', drive: 'mecanum', localizer: 'octoquad', results: [] });
  assert.equal(oq.find((s) => s.test === 'OCTOQUAD').state, 'blocked', 'OCTOQUAD runs for real (item 11 S43): it waits for the directions, never "later"');
});

test('Kinetic follower follows §3.4', () => {
  const o = testOrder({ profile: 'kinetic', drive: 'mecanum', localizer: 'pinpoint', usesImu: true });
  assert.deepEqual(kinds(o), ['IMU', 'DIRECTIONS', 'PUSH_FORWARD', 'PUSH_LATERAL', 'SPIN_OFFSETS', 'RAMP_FORWARD', 'FF_CHECK', 'VMAX', 'FEEDBACK', 'VALIDATE']);
  assert.equal(testOrder({ profile: 'kinetic', drive: 'mecanum', localizer: 'otos' })[0].test, 'DIRECTIONS', 'IMU only when used');
  // Drive encoders have no pods: no Spin for offsets, and no later test waits for pod offsets.
  for (const profile of ['kinetic', 'template']) {
    const d = testOrder({ profile, drive: 'tank', localizer: 'driveEncoders', usesImu: true });
    assert.deepEqual(kinds(d), ['IMU', 'DIRECTIONS', 'PUSH_FORWARD', 'RAMP_FORWARD', 'FF_CHECK', 'VMAX', 'FEEDBACK', 'VALIDATE']);
    assert.ok(d.every((x) => !x.needs.includes('podOffsets')), profile);
  }
});

test('Measure only: every test, any order, all ready', () => {
  const g = gateSteps({ profile: 'measure', drive: 'mecanum', localizer: null, results: [] });
  assert.ok(g.length >= 15);
  assert.ok(g.every((s) => s.state === 'ready'));
  assert.ok(!g.some((s) => s.test === 'VALIDATE' || s.test === 'FEEDBACK'));
  // Pedro 2.x has its own order (pedro2.test.mjs); Road Runner 0.5.x is the Measure-only list plus the feedforward check.
  assert.ok(!testOrder({ profile: 'measure', drive: 'mecanum', localizer: null }).some((s) => s.test === 'FF_CHECK'), 'Measure only stores no kA');
  const all = (steps) => steps.map((s) => s.test);
  const rr05 = all(testOrder({ profile: 'rr05', drive: 'mecanum', localizer: null }));
  assert.deepEqual(
    rr05.filter((k) => k !== 'FF_CHECK'),
    all(testOrder({ profile: 'measure', drive: 'mecanum', localizer: null })),
  );
  assert.equal(rr05.indexOf('FF_CHECK'), rr05.indexOf('RAMP_ANGULAR') + 1);
  assert.notDeepEqual(testOrder({ profile: 'pedro2', drive: 'mecanum', localizer: null }), testOrder({ profile: 'measure', drive: 'mecanum', localizer: null }));
  assert.ok(!testOrder({ profile: 'measure', drive: 'tank', localizer: null }).some((s) => s.test === 'PUSH_LATERAL'));
});

test('gating: blocked steps name what is missing and which test gives it', () => {
  const ctx = { profile: 'rr1', drive: 'mecanum', localizer: 'deadWheels3' };
  let g = gateSteps({ ...ctx, results: [] });
  assert.equal(g[0].test, 'IMU');
  assert.equal(g[0].state, 'ready');
  assert.equal(g[1].state, 'blocked');
  assert.equal(g[1].message, 'Needs the IMU orientation from IMU orientation.');
  const lateral = g.find((s) => s.test === 'RAMP_LATERAL');
  assert.deepEqual(lateral.missing, ['kS', 'kV']);
  assert.equal(lateral.message, 'Needs kS and kV from Forward ramp.');

  g = gateSteps({ ...ctx, results: ['imu', 'directions', 'inPerTick', 'kS', 'kV', 'lateralInPerTick', 'trackWidth', 'kA'] });
  const fb = g.find((s) => s.test === 'FEEDBACK');
  assert.equal(fb.state, 'blocked');
  assert.match(fb.message, /^Needs the wheel positions from Angular ramp\. Road Runner refuses feedback tuning/);
  assert.equal(g.find((s) => s.test === 'RAMP_FORWARD').state, 'done');

  g = gateSteps({ ...ctx, results: ['imu', 'directions', 'inPerTick', 'kS', 'kV', 'lateralInPerTick', 'trackWidth', 'kA', 'wheelPositions'] });
  const run = g.find((s) => s.test === 'FEEDBACK');
  assert.equal(run.state, 'ready', 'a run the student starts, no longer a manual step');
  assert.equal(run.message, undefined);
  assert.equal(g.find((s) => s.test === 'VALIDATE').state, 'blocked');
  g = gateSteps({ ...ctx, results: ['imu', 'directions', 'inPerTick', 'kS', 'kV', 'lateralInPerTick', 'trackWidth', 'kA', 'wheelPositions', 'feedback'] });
  assert.equal(g.find((s) => s.test === 'VALIDATE').state, 'ready');
  g = gateSteps({ ...ctx, results: ['feedback'], done: ['VALIDATE'] });
  assert.equal(g.find((s) => s.test === 'VALIDATE').state, 'done');
});

test('RR FEEDBACK is refused while every wheel position is still the default (Pinpoint included)', () => {
  const all = ['imu', 'directions', 'inPerTick', 'kS', 'kV', 'lateralInPerTick', 'trackWidth', 'kA', 'wheelPositions'];
  const defaults3 = { 'ThreeDeadWheelLocalizer.par0YTicks': 0, 'ThreeDeadWheelLocalizer.par1YTicks': 1, 'ThreeDeadWheelLocalizer.perpXTicks': 0 };
  assert.equal(rrWheelPositionsAtDefaults('deadWheels3', defaults3), true);
  assert.equal(rrWheelPositionsAtDefaults('deadWheels3', { ...defaults3, 'ThreeDeadWheelLocalizer.par1YTicks': -1200 }), false);
  assert.equal(rrWheelPositionsAtDefaults('deadWheels3', {}), false, 'unknown values do not refuse');
  assert.equal(rrWheelPositionsAtDefaults('pinpoint', { 'PinpointLocalizer.parYTicks': 0, 'PinpointLocalizer.perpXTicks': 0 }), true);
  assert.equal(rrWheelPositionsAtDefaults('driveEncoders', defaults3), false);
  const g = gateSteps({ profile: 'rr1', drive: 'mecanum', localizer: 'deadWheels3', results: all, values: defaults3 });
  const fb = g.find((s) => s.test === 'FEEDBACK');
  assert.equal(fb.state, 'blocked');
  assert.deepEqual(fb.missing, ['wheelPositions']);
});

test('missingMessage groups by test with the Oxford comma', () => {
  const o = testOrder({ profile: 'kinetic', drive: 'mecanum', localizer: 'pinpoint' });
  assert.equal(missingMessage(['kS', 'kV', 'kA', 'vmax'], o), 'Needs kS and kV from Forward ramp, kA from Feedforward check, and the top speeds from Top speed.');
  assert.equal(missingMessage(['kS'], []), 'Needs kS.');
});

test('every step and result has a label', () => {
  for (const profile of ['rr1', 'rr05', 'pedro3', 'kinetic', 'measure']) {
    for (const localizer of ['driveEncoders', 'deadWheels2', 'deadWheels3', 'pinpoint', 'otos', 'octoquad', null]) {
      for (const st of testOrder({ profile, drive: 'mecanum', localizer })) {
        assert.ok(TEST_LABELS[st.test], st.test);
        for (const k of [...st.needs, ...st.produces]) assert.ok(RESULT_LABELS[k], k);
      }
    }
  }
});

test('Phase 1 validation runs: Strafe and Square only for holonomic drives', () => {
  assert.deepEqual(validationRuns('mecanum'), ['Line', 'Strafe', 'Square', 'Turn']);
  assert.deepEqual(validationRuns('tank'), ['Line', 'Turn']);
});

test('Pedro 3 three-wheel: the IMU step only for the IMU config', () => {
  const plain = kinds(testOrder({ profile: 'pedro3', drive: 'mecanum', localizer: 'deadWheels3' }));
  assert.ok(!plain.includes('IMU'));
  const imu = kinds(testOrder({ profile: 'pedro3', drive: 'mecanum', localizer: 'deadWheels3', usesImu: true }));
  assert.deepEqual(imu.slice(0, 5), ['DIRECTIONS', 'IMU', 'PUSH_FORWARD', 'PUSH_LATERAL', 'SPIN_OFFSETS']);
});

test('Road Runner 0.5.x and Measure only: every measured target can be filled by a test in the order (every drive and localizer)', () => {
  const unreachable = [];
  for (const profile of ['rr05', 'measure']) {
    assert.ok(USABLE_PROFILES.includes(profile), profile);
    for (const drive of ['mecanum', 'tank']) {
      for (const localizer of ['driveEncoders', 'deadWheels2', 'deadWheels3', 'pinpoint', 'otos']) {
        const tests = new Set(testOrder({ profile, drive, localizer }).filter((st) => !st.later).map((st) => st.test));
        for (const t of targetsFor(TARGET_MAPS[profile].targets, { drive, localizer })) {
          if (t.readOnly || !t.measuredBy?.length) continue;
          if (!t.measuredBy.some((k) => tests.has(k))) unreachable.push(`${profile} ${drive} ${localizer}: ${t.id} <- ${t.measuredBy.join(', ')}`);
        }
      }
    }
  }
  assert.deepEqual(unreachable, []);
});

test('Road Runner 0.5.x: the feedforward check waits for kS and kV from the forward ramp, then gives kA', () => {
  const ctx = { profile: 'rr05', drive: 'mecanum', localizer: 'deadWheels3' };
  let ff = gateSteps({ ...ctx, results: [] }).find((s) => s.test === 'FF_CHECK');
  assert.equal(ff.state, 'blocked');
  assert.equal(ff.message, 'Needs kS and kV from Forward ramp.');
  ff = gateSteps({ ...ctx, results: ['kS', 'kV'] }).find((s) => s.test === 'FF_CHECK');
  assert.equal(ff.state, 'ready');
  assert.deepEqual(ff.produces, ['kA']);
});
