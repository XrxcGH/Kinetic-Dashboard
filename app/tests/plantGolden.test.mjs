// The app's motor math (app/shared/motorCatalog.ts) against the simulator's MotorModel (robot/sim), through the golden
// fixture tests/fixtures/plants/motor-golden.json that robot/sim's PlantGoldenTest writes and checks (MECHANISM-TOOLS-SPEC
// §5.1; PS3 R15).  Every catalog motor at a sweep of volts and shaft speeds, plus the drive free speed.
// Run: through the memory guard (see .claude/CLAUDE.md), never plain npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  parseMotorCatalog,
  motorById,
  freeSpeedRadPerS,
  motorCurrentA,
  motorTorqueNm,
  freeSpeedInPerS,
} from '../shared/motorCatalog.ts';

const read = (rel) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'));
const golden = read('./fixtures/plants/motor-golden.json');
const catalog = parseMotorCatalog(read('../shared/motorCatalog.json'));

const near = (got, want, what) => {
  const tol = golden.relTol * Math.max(1, Math.abs(want));
  assert.ok(Math.abs(got - want) <= tol, `${what}: expected ${want}, got ${got}`);
};

test('the fixture covers every catalog motor', () => {
  assert.deepEqual(catalog.errors, []);
  assert.equal(golden.kind, 'motorGolden');
  assert.ok(golden.relTol > 0 && golden.relTol <= 1e-6);
  const ids = new Set(golden.motors.map((r) => r.id));
  assert.deepEqual([...ids].sort(), catalog.motors.map((m) => m.id).sort(), 'regenerate the fixture after a catalog change');
  assert.deepEqual([...new Set(golden.drive.map((r) => r.id))].sort(), [...ids].sort());
});

test('free speed, current, and torque match the Java motor model', () => {
  for (const r of golden.motors) {
    const m = motorById(catalog, r.id);
    assert.ok(m, r.id);
    const at = `${r.id} at ${r.volts} V, ${r.shaftRadPerS} rad/s`;
    near(freeSpeedRadPerS(m, r.volts), r.freeSpeedRadPerS, `${at} free speed`);
    near(motorCurrentA(m, r.volts, r.shaftRadPerS), r.currentA, `${at} current`);
    near(motorTorqueNm(m, r.volts, r.shaftRadPerS), r.torqueNm, `${at} torque`);
  }
});

test('the drive free speed matches the Java motor model', () => {
  for (const r of golden.drive) {
    const m = motorById(catalog, r.id);
    const volts = r.volts === null ? undefined : r.volts;
    near(freeSpeedInPerS(m, r.wheelDiameterIn, r.externalRatio, volts), r.freeSpeedInPerS, `${r.id} drive at ${r.volts} V`);
  }
});

test('model identities: stall and free points at nominal volts', () => {
  for (const m of catalog.motors) {
    const v = m.nominalVolts;
    near(motorCurrentA(m, v, 0), m.stallCurrentA, `${m.id} stall current`);
    near(motorTorqueNm(m, v, 0), m.stallTorqueNm, `${m.id} stall torque`);
    const w = freeSpeedRadPerS(m, v);
    near(w, freeSpeedRadPerS(m), `${m.id} free speed at nominal`);
    near(motorCurrentA(m, v, w), m.freeCurrentA, `${m.id} free current`);
  }
});
