// Tests for app/shared/motorCatalog.json and its loader app/shared/motorCatalog.ts (MECHANISM-TOOLS-SPEC §3.9, D15, T26).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  parseMotorCatalog,
  motorById,
  freeSpeedInPerS,
  ticksPerInch,
  percentOff,
  nmToKgCm,
  kgCmToNm,
  nmToInLb,
  inLbToNm,
  ozInToNm,
  rpmToRadPerS,
  NM_PER_KG_CM,
} from '../shared/motorCatalog.ts';

const raw = JSON.parse(readFileSync(fileURLToPath(new URL('../shared/motorCatalog.json', import.meta.url)), 'utf8'));
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a}`);

test('the catalog file loads with no errors', () => {
  const cat = parseMotorCatalog(raw);
  assert.deepEqual(cat.errors, []);
  assert.equal(cat.motors.length, raw.length);
  assert.ok(cat.motors.length >= 1);
});

test('every row has the schema fields, a vendor https source, and a provenance tag', () => {
  const ids = new Set();
  for (const m of raw) {
    assert.ok(!ids.has(m.id), `duplicate id ${m.id}`);
    ids.add(m.id);
    assert.match(m.id, /^[a-z0-9-]+$/, `${m.id}: lowercase id`);
    for (const k of ['freeRpm', 'stallTorqueNm', 'stallCurrentA', 'freeCurrentA', 'nominalVolts', 'encoderCountsPerRev']) {
      assert.ok(typeof m[k] === 'number' && m[k] > 0, `${m.id}.${k}`);
    }
    assert.equal(m.nominalVolts, 12, `${m.id}: FTC motors are rated at 12 V`);
    assert.ok(['datasheet', 'estimate'].includes(m.provenance), `${m.id}: provenance`);
    assert.match(m.source, /^https:\/\//, `${m.id}: source`);
    // Rows are read from the vendor's own page, never a third-party tool.
    const host = new URL(m.source).hostname;
    if (m.vendor === 'goBILDA') assert.match(host, /(^|\.)gobilda\.com$/, `${m.id}: goBILDA page`);
    else if (m.vendor === 'REV Robotics') assert.match(host, /(^|\.)revrobotics\.com$/, `${m.id}: REV page`);
    else assert.fail(`${m.id}: add a vendor-domain rule for ${m.vendor}`);
  }
});

test('the goBILDA 5203 19.2:1 row matches the verified vendor figures (MECHANISM-TOOLS-SPEC §3.9)', () => {
  const m = motorById(parseMotorCatalog(raw), 'gobilda-5203-312');
  assert.ok(m);
  assert.equal(m.freeRpm, 312);
  assert.equal(m.stallCurrentA, 9.2);
  assert.equal(m.freeCurrentA, 0.25);
  assert.equal(m.encoderCountsPerRev, 537.7);
  assert.equal(m.provenance, 'datasheet');
  close(nmToKgCm(m.stallTorqueNm), 24.3, 0.005, 'stall torque in kg·cm');
});

test('goBILDA torques in N·m match the kg·cm figure the row cites', () => {
  for (const m of raw.filter((r) => r.vendor === 'goBILDA')) {
    const kgcm = Number(/([\d.]+) kg·cm/.exec(m.notes)?.[1]);
    assert.ok(kgcm > 0, `${m.id}: notes cite kg·cm`);
    close(m.stallTorqueNm, kgcm * NM_PER_KG_CM, 0.0001, m.id);
  }
});

test('REV gearbox output counts are 28 counts at the motor times the stated ratio', () => {
  for (const m of raw.filter((r) => r.vendor === 'REV Robotics')) {
    close(m.encoderCountsPerRev, 28 * m.gearRatio, 0.01, m.id);
  }
});

test('parseMotorCatalog skips bad rows with one sentence each and never throws', () => {
  assert.deepEqual(parseMotorCatalog({}).motors, []);
  assert.equal(parseMotorCatalog(null).errors.length, 1);
  const good = { ...raw[0] };
  const res = parseMotorCatalog([
    good,
    { ...good, id: 'x1', freeRpm: -1 },
    { ...good, id: 'x2', provenance: 'guess' },
    { ...good, id: 'x3', source: 'http://example.com' },
    { ...good }, // duplicate id
    'nope',
    { ...good, id: 'x4', gearRatio: 0 },
    { ...good, id: '' },
  ]);
  assert.equal(res.motors.length, 1);
  assert.equal(res.errors.length, 7);
  for (const e of res.errors) assert.match(e, /^Row \d+.*\.$/);
  assert.ok(res.errors.some((e) => /freeRpm must be a positive number/.test(e)));
  assert.ok(res.errors.some((e) => /provenance/.test(e)));
  assert.ok(res.errors.some((e) => /https/.test(e)));
  assert.ok(res.errors.some((e) => /duplicate id/.test(e)));
});

test('motorById accepts the catalog or a list and returns null when missing', () => {
  const cat = parseMotorCatalog(raw);
  assert.equal(motorById(cat.motors, 'gobilda-5203-435')?.freeRpm, 435);
  assert.equal(motorById(cat, 'no-such-motor'), null);
});

test('drive helpers: expected free speed and ticks per inch', () => {
  const m = motorById(parseMotorCatalog(raw), 'gobilda-5203-312');
  const d = 104 / 25.4; // 104 mm mecanum wheel
  close(freeSpeedInPerS(m, d), (312 / 60) * Math.PI * d, 1e-9);
  close(freeSpeedInPerS(m, d, 2), ((312 / 60) * Math.PI * d) / 2, 1e-9, 'external reduction');
  close(freeSpeedInPerS(m, d, 1, 12), (312 / 60) * Math.PI * d, 1e-9, 'nominal volts');
  // below nominal: kV·(V − Ifree·R), as the simulator's MotorModel (R = 12 / 9.2 ohm, Ifree = 0.25 A), so a bit under half
  const ifreeR = 0.25 * (12 / 9.2);
  close(freeSpeedInPerS(m, d, 1, 6), (312 / 60) * Math.PI * d * ((6 - ifreeR) / (12 - ifreeR)), 1e-9, 'half voltage');
  assert.ok(freeSpeedInPerS(m, d, 1, 6) < ((312 / 60) * Math.PI * d) / 2);
  assert.equal(freeSpeedInPerS(m, d, 1, 0.2), 0, 'under Ifree·R the motor does not turn');
  close(ticksPerInch(m, d), 537.7 / (Math.PI * d), 1e-9);
  assert.ok(Number.isNaN(freeSpeedInPerS(m, 0)));
  assert.ok(Number.isNaN(ticksPerInch(m, d, -1)));
  close(percentOff(105, 100), 5, 1e-12);
  assert.ok(Number.isNaN(percentOff(1, 0)));
});

test('unit conversions round-trip', () => {
  close(kgCmToNm(nmToKgCm(2.5)), 2.5, 1e-12);
  close(inLbToNm(nmToInLb(2.5)), 2.5, 1e-12);
  close(ozInToNm(16), inLbToNm(1), 1e-12);
  close(kgCmToNm(24.3), 2.383, 0.0001);
  close(rpmToRadPerS(60), 2 * Math.PI, 1e-12);
});
