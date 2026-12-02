// Mechanism setup data: factories, the version 1 and 2 parser, and the unit helpers.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GRAVITY_BY_TYPE, MECHANISM_TYPES, deviceNames, encoderMotor, newMechanism, parseKinetic, radiansPerUnit, ticksToUnits,
  toV2, travelUnits,
} from '../../src/mechanisms/types.ts';
import { SPEC_EXAMPLE } from './helpers.mjs';

test('newMechanism gives a version 2 object with the type defaults', () => {
  for (const t of MECHANISM_TYPES) {
    const m = newMechanism(t);
    assert.equal(m.version, 2);
    assert.equal(m.type, t);
    assert.equal(m.gains.gravity, GRAVITY_BY_TYPE[t][0]);
    assert.equal(m.gains.source, 'default');
    assert.deepEqual(m.motors, []);
    assert.equal(m.physics.motorCount, 1);
  }
  assert.equal(newMechanism('lift').units, 'in');
  assert.equal(newMechanism('arm').units, 'deg');
  assert.equal(newMechanism('arm').gains.gravity, 'COSINE');
  assert.equal(newMechanism('lift').gains.gravity, 'STATIC');
  assert.equal(newMechanism('lift').ticksPerUnit, null);
  assert.equal(newMechanism('flywheel').ticksPerUnit, 1);
  assert.equal(newMechanism('servo').servo, null);
  assert.equal(newMechanism('flywheel').feed, null);
});

test('the spec example parses to itself, and unknown keys survive', () => {
  const raw = { ...structuredClone(SPEC_EXAMPLE), futureKey: { a: 1 } };
  raw.physics.futurePhysics = 'kept';
  const r = parseKinetic(JSON.parse(JSON.stringify(raw)));
  assert.equal(r.ok, true);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.value, raw);
});

test('unknown keys inside the nested objects survive too', () => {
  const raw = structuredClone(SPEC_EXAMPLE);
  raw.motors[0].current = 'opt-in';
  raw.calibration.method = 'jog';
  raw.limits.softStop = true;
  raw.gains.staticSign = 'ERROR';
  raw.profile.jerk = 0;
  raw.setpoints[0].hold = true;
  raw.output.backup = 'x.bak';
  raw.physics.movingMassLb.note = 'with claw';
  const r = parseKinetic(structuredClone(raw));
  assert.equal(r.ok, true);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.value, raw);
});

test('version 1 loads unchanged and toV2 adds an empty physics block', () => {
  const v1 = structuredClone(SPEC_EXAMPLE);
  v1.version = 1;
  delete v1.physics;
  const r = parseKinetic(v1);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, v1);
  assert.equal(r.value.version, 1);
  assert.equal('physics' in r.value, false);
  const up = toV2(r.value);
  assert.equal(up.version, 2);
  assert.equal(up.physics.motorCount, 2);
  assert.deepEqual(up.physics.movingMassLb, { value: null, source: null });
  const v2 = parseKinetic(SPEC_EXAMPLE).value;
  assert.equal(toV2(v2), v2);
});

test('a newer version, no version, or an unknown type is refused with a message', () => {
  const newer = parseKinetic({ version: 3, type: 'lift' });
  assert.equal(newer.ok, false);
  assert.match(newer.error, /newer Kinetic/);
  assert.equal(parseKinetic({ type: 'lift' }).ok, false);
  const bad = parseKinetic({ version: 2, type: 'catapult' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /catapult/);
  assert.equal(parseKinetic(null).ok, false);
  assert.equal(parseKinetic([1]).ok, false);
});

test('bad optional values fall back to defaults with warnings', () => {
  const r = parseKinetic({
    version: 2, type: 'arm', motors: [{ name: 'arm', direction: 'sideways' }, 7], units: 'furlongs',
    calibration: { zeroTicks: 'x' }, gains: { kP: 'fast', gravity: 'UP' }, profile: { maxVelocity: 3 },
    setpoints: [{ name: 'UP', value: 'high' }], homing: 'magic', physics: { movingMassLb: { value: 'heavy' } },
  });
  assert.equal(r.ok, true);
  const m = r.value;
  assert.deepEqual(m.motors, [{ name: 'arm', direction: 'FORWARD' }]);
  assert.equal(m.units, 'deg');
  assert.equal(m.calibration, null);
  assert.equal(m.gains.kP, 0);
  assert.equal(m.gains.gravity, 'COSINE');
  assert.equal(m.profile, null);
  assert.deepEqual(m.setpoints, []);
  assert.equal(m.homing, null);
  assert.deepEqual(m.physics.movingMassLb, { value: null, source: null });
  assert.equal(parseKinetic({ version: 2, type: 'lift', motors: [{ name: 'a', direction: 'FORWARD', encoder: 'yes' }] }).value.motors[0].encoder, undefined);
  const ph = parseKinetic({ version: 2, type: 'lift', physics: { motor: 5, motorCount: 0, gearing: -1, spoolDiameterIn: 'big', comOffsetIn: { x: 'left' } } });
  assert.deepEqual(ph.value.physics, { motor: null, motorCount: 1, gearing: 1, spoolDiameterIn: null, movingMassLb: { value: null, source: null }, comOffsetIn: { x: null, y: null, z: null, source: null }, moiLbIn2: { value: null, source: null } });
  assert.deepEqual(ph.warnings.map((w) => w.split(' ')[0]), ['physics.motor', 'physics.motorCount', 'physics.gearing', 'physics.spoolDiameterIn', 'physics.comOffsetIn']);
  for (const w of ['motors[0].direction', 'motors[1]', 'units', 'calibration', 'gains.kP', 'gains.gravity', 'profile', 'setpoints[0]', 'homing', 'physics.movingMassLb']) {
    assert.ok(r.warnings.some((x) => x.startsWith(w + ' ')), `warning for ${w}: ${r.warnings.join(' | ')}`);
  }
});

test('travel, units from zero, and radians per unit', () => {
  const m = parseKinetic(SPEC_EXAMPLE).value;
  assert.ok(Math.abs(travelUnits(m) - 3147 / 112.4) < 1e-12);
  assert.equal(ticksToUnits(m, 1124), 10);
  const flipped = { ...m, calibration: { ...m.calibration, zeroTicks: 100, topTicks: -3047, encoderSign: -1 } };
  assert.ok(Math.abs(travelUnits(flipped) - 3147 / 112.4) < 1e-12);
  assert.equal(ticksToUnits(flipped, 100 - 1124), 10);
  assert.equal(travelUnits({ calibration: null, ticksPerUnit: 10 }), null);
  assert.equal(travelUnits({ calibration: m.calibration, ticksPerUnit: 0 }), null);
  assert.equal(radiansPerUnit('deg'), Math.PI / 180);
  assert.equal(radiansPerUnit('rev'), 2 * Math.PI);
  assert.equal(radiansPerUnit('in'), null);
  assert.equal(encoderMotor(m).name, 'liftLeft');
  assert.deepEqual(deviceNames(m), ['liftLeft', 'liftRight', 'liftDown']);
});
