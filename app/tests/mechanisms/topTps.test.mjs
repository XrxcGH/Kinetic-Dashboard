// The solo stall rule's top speed (SOLO-TESTING-SPEC §5 Phase C; the library's MechanismTests.topTps): a mechanism test
// whose physics.motor is a catalog motor sends limits.topTps, the motor's free speed in encoder ticks/s at the encoder
// motor (free RPM / 60 × counts per output-shaft turn, the same product the robot computes for physics.motorOther), so a
// robot configuration without a motor type is not refused.  A typed motor and an unknown or missing motor send none, and
// TestCard adds it to every mechanism spec it starts.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogTopTps, testParams, withTopTps } from '../../src/mechanisms/mechanismStore.ts';
import { parseMotorCatalog } from '../../shared/motorCatalog.ts';
import { SPEC_EXAMPLE } from './helpers.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MOTORS = parseMotorCatalog(JSON.parse(fs.readFileSync(path.join(APP, 'shared', 'motorCatalog.json'), 'utf8'))).motors;

test('catalogTopTps: free RPM / 60 × encoder counts per output turn, rounded to 0.1', () => {
  // goBILDA 5203 312 RPM: 312 / 60 × 537.7 = 2796.04 ticks/s
  assert.equal(catalogTopTps({ motor: 'gobilda-5203-312' }, MOTORS), 2796);
  assert.equal(catalogTopTps({ motor: 'gobilda-5203-6000' }, MOTORS), 2800);
  // every catalog motor's encoder spins near 6000 RPM × 28 counts, so each top speed is near 2800 ticks/s
  for (const m of MOTORS) {
    const t = catalogTopTps({ motor: m.id }, MOTORS);
    assert.ok(t > 2700 && t < 2900, `${m.id}: ${t}`);
  }
});

test('catalogTopTps: none for a typed motor, an unknown id, no physics, or a motor without the numbers', () => {
  assert.equal(catalogTopTps({ motor: null, motorOther: { freeRpm: 435, encoderCountsPerRev: 384.5, source: 'typed' } }, MOTORS), null);
  assert.equal(catalogTopTps({ motor: 'not-a-motor' }, MOTORS), null);
  assert.equal(catalogTopTps(undefined, MOTORS), null);
  assert.equal(catalogTopTps({ motor: 'gobilda-5203-312' }, []), null);
  const zero = [{ ...MOTORS[0], id: 'zero', freeRpm: 0 }];
  assert.equal(catalogTopTps({ motor: 'zero' }, zero), null);
});

test('withTopTps: a catalog motor adds limits.topTps beside the test limits', () => {
  const p = withTopTps(testParams('Lift', structuredClone(SPEC_EXAMPLE), { voltsPerS: 1 }), MOTORS);
  assert.deepEqual(p.limits, { powerCap: 0.4, min: 0.8, max: 27.2, topTps: 2796 });
  assert.equal(p.voltsPerS, 1);
});

test('withTopTps: a typed motor sends no topTps (the robot reads physics.motorOther); an existing one stays', () => {
  const typed = structuredClone(SPEC_EXAMPLE);
  typed.physics.motor = null;
  typed.physics.motorOther = { freeRpm: 435, encoderCountsPerRev: 384.5, source: 'typed' };
  const p = testParams('Lift', typed);
  assert.equal(withTopTps(p, MOTORS), p);
  assert.equal('topTps' in withTopTps(p, MOTORS).limits, false);
  const given = testParams('Lift', structuredClone(SPEC_EXAMPLE), { limits: { topTps: 1234 } });
  assert.equal(withTopTps(given, MOTORS).limits.topTps, 1234);
});

test('withTopTps: the params are copied, not changed', () => {
  const p = testParams('Lift', structuredClone(SPEC_EXAMPLE));
  const before = structuredClone(p);
  withTopTps(p, MOTORS);
  assert.deepEqual(p, before);
});

test('TestCard sends limits.topTps with every mechanism spec; the robot reads that key', () => {
  const card = fs.readFileSync(path.join(APP, 'src', 'pages', 'mechanisms', 'TestCard.tsx'), 'utf8');
  assert.match(card, /params: problem \? \{\} : withTopTps\(p\.params\(/);
  const java = fs.readFileSync(path.join(APP, '..', 'robot', 'src', 'com', 'kinetic', 'tuning', 'MechanismTests.java'), 'utf8');
  assert.match(java, /TOP_TPS = "topTps"/);
});
