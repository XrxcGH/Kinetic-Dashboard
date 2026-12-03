// Mechanisms wizard state: pure reducers, status per mechanism (Calibrated, Checked, Tuned, Saved, last edited), and
// what goes back into the project.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_STEPS, emptyMechanisms, findEntry, mechanismStatus, projectChanges, reduceMechanisms, statusSummary,
  validateContextFor,
} from '../../src/mechanisms/mechanismStore.ts';
import { validateMechanism } from '../../src/mechanisms/validate.ts';
import { SPEC_EXAMPLE } from './helpers.mjs';

const T0 = '2026-12-05T10:00:00.000Z';
const T1 = '2026-12-05T10:05:00.000Z';
const T2 = '2026-12-05T10:10:00.000Z';
const T3 = '2026-12-05T10:15:00.000Z';

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** Runs actions on frozen states, so any mutation throws. */
function run(state, ...actions) {
  let s = deepFreeze(state);
  for (const a of actions) s = deepFreeze(reduceMechanisms(s, a));
  return s;
}

const loaded = () => run(emptyMechanisms(), {
  type: 'load',
  mechanisms: [
    { name: 'Lift', kinetic: structuredClone(SPEC_EXAMPLE) },
    { name: 'Intake' },
    { name: 'Odd', kinetic: { version: 9, type: 'lift' } },
  ],
});

test('load: set-up, not set up, and unreadable entries', () => {
  const s = loaded();
  assert.deepEqual(s.entries.map((e) => e.name), ['Lift', 'Intake', 'Odd']);
  assert.equal(findEntry(s, 'Lift').kinetic.type, 'lift');
  assert.equal(findEntry(s, 'Intake').kinetic, null);
  const odd = findEntry(s, 'Odd');
  assert.equal(odd.kinetic, null);
  assert.match(odd.unreadable.error, /newer Kinetic/);
  assert.deepEqual(odd.unreadable.raw, { version: 9, type: 'lift' });
  assert.deepEqual(projectChanges(s), []);
  assert.equal(mechanismStatus(findEntry(s, 'Intake')).setUp, false);
  assert.equal(statusSummary(mechanismStatus(findEntry(s, 'Intake'))), 'Not set up');
});

test('an unreadable setup is never edited or written back', () => {
  let s = run(loaded(), { type: 'setUp', name: 'Odd', mechType: 'arm', at: T1 });
  assert.equal(findEntry(s, 'Odd').kinetic, null);
  s = run(s, { type: 'edit', name: 'Odd', patch: { units: 'rev' }, at: T1 }, { type: 'clearSetup', name: 'Odd' });
  assert.deepEqual(projectChanges(s), []);
});

test('setUp creates and selects a new mechanism; a set-up one is left alone', () => {
  let s = run(loaded(), { type: 'setUp', name: 'Intake', mechType: 'roller', at: T1 });
  const e = findEntry(s, 'Intake');
  assert.equal(e.kinetic.type, 'roller');
  assert.equal(e.kinetic.editedAt, T1);
  assert.equal(e.dirty, true);
  assert.equal(s.selected, 'Intake');
  s = run(s, { type: 'setUp', name: 'Arm', mechType: 'arm', at: T1 });
  assert.deepEqual(s.entries.map((x) => x.name), ['Lift', 'Intake', 'Odd', 'Arm']);
  const same = reduceMechanisms(s, { type: 'setUp', name: 'Lift', mechType: 'arm', at: T2 });
  assert.equal(same, s);
  assert.deepEqual(projectChanges(s).map((c) => [c.name, c.kinetic.type]), [['Intake', 'roller'], ['Arm', 'arm']]);
});

test('select, rename, and clearSetup', () => {
  let s = run(loaded(), { type: 'select', name: 'Lift' });
  assert.equal(s.selected, 'Lift');
  assert.equal(reduceMechanisms(s, { type: 'select', name: 'Nope' }), s);
  s = run(s, { type: 'rename', from: 'Lift', to: 'Elevator' });
  assert.equal(s.selected, 'Elevator');
  assert.ok(findEntry(s, 'Elevator').kinetic);
  assert.equal(reduceMechanisms(s, { type: 'rename', from: 'Elevator', to: 'Intake' }), s);
  s = run(s, { type: 'clearSetup', name: 'Elevator' });
  assert.equal(findEntry(s, 'Elevator').kinetic, null);
  assert.deepEqual(projectChanges(s), [{ name: 'Elevator', kinetic: null }]);
  s = run(s, { type: 'load', mechanisms: [{ name: 'Other' }] });
  assert.equal(s.selected, null);
});

test('status walks Calibrated, Checked, Tuned, Saved for a lift', () => {
  let s = run(emptyMechanisms(), { type: 'setUp', name: 'Lift', mechType: 'lift', at: T0 });
  const st = () => mechanismStatus(findEntry(s, 'Lift'));
  assert.deepEqual(st(), {
    setUp: true, devices: 'todo', calibrated: 'todo', checked: 'todo', tuned: 'todo', saved: 'todo', unsavedGains: [], lastEdited: T0,
  });
  // no motor yet: the card points at Devices, never at Calibrate
  assert.equal(statusSummary(st()), 'Next: Devices');
  s = run(s, { type: 'edit', name: 'Lift', at: T0, patch: { motors: [{ name: 'liftLeft', direction: 'FORWARD', encoder: true }] } });
  assert.equal(st().devices, 'done');
  assert.equal(statusSummary(st()), 'Next: Calibrate');
  s = run(s, {
    type: 'setCalibration', name: 'Lift', at: T1, ticksPerUnit: 112.4,
    calibration: { zeroTicks: 0, topTicks: 3147, encoderSign: 1, horizontalTicks: null, measuredAt: '2026-12-05' },
  });
  assert.equal(st().calibrated, 'done');
  assert.equal(statusSummary(st()), 'Calibrated; next: Check');
  s = run(s, { type: 'markChecked', name: 'Lift', at: T1 });
  assert.equal(st().checked, 'done');
  assert.equal(findEntry(s, 'Lift').session.directionsConfirmed, true);
  s = run(s, {
    type: 'applyHoldProbe', name: 'Lift', at: T2,
    result: { kG: 0.62, kS: 0.14, upVolts: 0.76, downVolts: 0.48, neverFalls: false, springOrTubing: false },
  });
  assert.equal(st().tuned, 'done');
  assert.equal(findEntry(s, 'Lift').kinetic.gains.source, 'holdProbe');
  assert.equal(st().saved, 'todo');
  s = run(s, { type: 'markSaved', name: 'Lift', at: T2, output: { path: 'B', file: 'LiftMechanism.java', lastWritten: { KG: 0.62 } } });
  assert.equal(st().saved, 'done');
  assert.equal(statusSummary(st()), 'Calibrated, Checked, Tuned, Saved');
  assert.equal(st().lastEdited, T2);
  // an edit after the save, or a gain applied on the robot, means not saved
  s = run(s, { type: 'setGains', name: 'Lift', gains: { kP: 1.2 }, at: T3 });
  assert.equal(st().saved, 'todo');
  assert.equal(findEntry(s, 'Lift').kinetic.gains.source, 'tuned');
  s = run(s, { type: 'markSaved', name: 'Lift', at: T3, output: { path: 'B', file: 'LiftMechanism.java', lastWritten: { KP: 1.2 } } });
  assert.equal(st().saved, 'done');
  s = run(s, { type: 'appliedOnRobot', name: 'Lift', gain: 'kD', value: 0.03 });
  assert.equal(st().saved, 'todo');
  assert.deepEqual(st().unsavedGains, ['kD']);
  s = run(s, { type: 'markSaved', name: 'Lift', at: T3, output: { path: 'B', file: 'LiftMechanism.java', lastWritten: { KD: 0.03 } } });
  assert.deepEqual(st().unsavedGains, []);
  assert.equal(st().saved, 'done');
  assert.deepEqual(STATUS_STEPS.map((x) => x.label), ['Calibrated', 'Checked', 'Tuned', 'Saved']);
});

test('steps that do not apply are skipped', () => {
  let s = run(emptyMechanisms(),
    { type: 'setUp', name: 'Shooter', mechType: 'flywheel', at: T0 },
    { type: 'setUp', name: 'Intake', mechType: 'roller', at: T0 },
    { type: 'setUp', name: 'Claw', mechType: 'servo', at: T0 });
  assert.equal(mechanismStatus(findEntry(s, 'Shooter')).calibrated, 'skipped');
  assert.equal(statusSummary(mechanismStatus(findEntry(s, 'Shooter'))), 'Next: Devices');
  s = run(s, { type: 'edit', name: 'Shooter', at: T0, patch: { motors: [{ name: 'launcher', direction: 'FORWARD', encoder: true }] } });
  assert.equal(statusSummary(mechanismStatus(findEntry(s, 'Shooter'))), 'Next: Check');
  assert.equal(mechanismStatus(findEntry(s, 'Intake')).tuned, 'skipped');
  assert.equal(mechanismStatus(findEntry(s, 'Claw')).calibrated, 'todo');
  s = run(s, { type: 'edit', name: 'Claw', patch: { servo: 'claw', servoRange: { min: 0.1, max: 0.9 } }, at: T1 });
  assert.equal(mechanismStatus(findEntry(s, 'Claw')).calibrated, 'done');
  s = run(s, { type: 'edit', name: 'Claw', patch: { setpoints: [{ name: 'OPEN', value: 0.2 }] }, at: T1 });
  assert.equal(mechanismStatus(findEntry(s, 'Claw')).tuned, 'done');
});

test('changing motors needs a new Check; a new encoder motor needs a new calibration', () => {
  let s = run(loaded(), { type: 'markChecked', name: 'Lift', at: T1 });
  const before = findEntry(s, 'Lift').kinetic;
  assert.equal(before.checkedAt, T1);
  const flipped = before.motors.map((m, i) => (i === 1 ? { ...m, direction: 'FORWARD' } : m));
  s = run(s, { type: 'edit', name: 'Lift', patch: { motors: flipped }, at: T2 });
  assert.equal(findEntry(s, 'Lift').kinetic.checkedAt, null);
  assert.ok(findEntry(s, 'Lift').kinetic.calibration, 'same encoder motor keeps the calibration');
  const moved = [{ ...before.motors[0], encoder: false }, { ...before.motors[1], encoder: true }];
  s = run(s, { type: 'edit', name: 'Lift', patch: { motors: moved }, at: T2 });
  assert.equal(findEntry(s, 'Lift').kinetic.calibration, null);
  // the same motors again changes nothing that needs a new Check
  s = run(s, { type: 'markChecked', name: 'Lift', at: T3 }, { type: 'edit', name: 'Lift', patch: { motors: moved.map((m) => ({ ...m })) }, at: T3 });
  assert.equal(findEntry(s, 'Lift').kinetic.checkedAt, T3);
  assert.equal(findEntry(s, 'Lift').session.directionsConfirmed, true);
  assert.equal(mechanismStatus(findEntry(s, 'Lift')).checked, 'done');
});

test("a device change after this session's Check also voids the session confirmation", () => {
  let s = run(loaded(), { type: 'confirmDirections', name: 'Lift' }, { type: 'markChecked', name: 'Lift', at: T1 });
  assert.equal(mechanismStatus(findEntry(s, 'Lift')).checked, 'done');
  const m = findEntry(s, 'Lift').kinetic;
  s = run(s, { type: 'edit', name: 'Lift', patch: { motors: m.motors.map((x, i) => (i === 0 ? { ...x, direction: 'REVERSE' } : x)) }, at: T2 });
  const e = findEntry(s, 'Lift');
  assert.equal(e.session.directionsConfirmed, false);
  assert.equal(mechanismStatus(e).checked, 'todo');
  const issues = validateMechanism('Lift', e.kinetic, validateContextFor(s, 'Lift'));
  assert.ok(issues.some((i) => i.level === 'error' && /Confirm motor directions/.test(i.message)));
  // a new limit switch needs a new Check too; an unrelated edit does not
  s = run(s, { type: 'markChecked', name: 'Lift', at: T2 }, { type: 'edit', name: 'Lift', patch: { homing: 'stall' }, at: T3 });
  assert.equal(mechanismStatus(findEntry(s, 'Lift')).checked, 'done');
  s = run(s, { type: 'edit', name: 'Lift', patch: { limitSwitch: 'liftBottom' }, at: T3 });
  assert.equal(mechanismStatus(findEntry(s, 'Lift')).checked, 'todo');
});

test('new units void the per-unit values and keep the volt gains', () => {
  const s = run(loaded(), { type: 'edit', name: 'Lift', patch: { units: 'ticks' }, at: T1 });
  const m = findEntry(s, 'Lift').kinetic;
  assert.equal(m.units, 'ticks');
  assert.equal(m.ticksPerUnit, 1, 'ticks need no measuring: one tick per tick');
  const rev = findEntry(run(s, { type: 'edit', name: 'Lift', patch: { units: 'rev' }, at: T2 }), 'Lift').kinetic;
  assert.equal(rev.ticksPerUnit, null, 'other units are measured again in Calibrate');
  assert.equal(m.limits, null);
  assert.equal(m.profile, null);
  assert.deepEqual(m.setpoints, []);
  assert.deepEqual([m.gains.kP, m.gains.kD, m.gains.kV, m.gains.kS, m.gains.kG], [0, 0, 0, 0.14, 0.62]);
  assert.ok(m.calibration, 'the sweep ticks stay');
});

test('changing the type starts over but keeps the motors', () => {
  const s = run(loaded(), { type: 'setType', name: 'Lift', mechType: 'arm', at: T1 });
  const m = findEntry(s, 'Lift').kinetic;
  assert.equal(m.type, 'arm');
  assert.equal(m.units, 'deg');
  assert.equal(m.gains.gravity, 'COSINE');
  assert.equal(m.calibration, null);
  assert.deepEqual(m.motors, SPEC_EXAMPLE.motors);
  assert.equal(m.limitSwitch, 'liftDown');
  const servo = findEntry(run(loaded(), { type: 'setType', name: 'Lift', mechType: 'servo', at: T1 }), 'Lift').kinetic;
  assert.deepEqual(servo.motors, []);
  assert.equal(servo.limitSwitch, null);
});

test('a version 1 setup is upgraded to version 2 on its first edit only', () => {
  const v1 = structuredClone(SPEC_EXAMPLE);
  v1.version = 1;
  delete v1.physics;
  let s = run(emptyMechanisms(), { type: 'load', mechanisms: [{ name: 'Lift', kinetic: v1 }] });
  assert.equal(findEntry(s, 'Lift').kinetic.version, 1);
  s = run(s, { type: 'edit', name: 'Lift', patch: { homing: 'stall' }, at: T1 });
  const m = findEntry(s, 'Lift').kinetic;
  assert.equal(m.version, 2);
  assert.equal(m.physics.motorCount, 2);
  assert.equal(m.homing, 'stall');
});

test('session flags: sweeps, directions, setpoints run, and markWritten', () => {
  let s = run(loaded(),
    { type: 'addSweep', name: 'Lift', ticksPerUnit: 112.4 },
    { type: 'addSweep', name: 'Lift', ticksPerUnit: Number.NaN },
    { type: 'addSweep', name: 'Lift', ticksPerUnit: 118 },
    { type: 'confirmDirections', name: 'Lift' },
    { type: 'setpointRun', name: 'Lift', setpoint: 'LOW' },
    { type: 'setpointRun', name: 'Lift', setpoint: 'LOW' },
    { type: 'appliedOnRobot', name: 'Lift', gain: 'kP', value: Number.POSITIVE_INFINITY });
  const e = findEntry(s, 'Lift');
  assert.deepEqual(e.session, { directionsConfirmed: true, sweeps: [112.4, 118], setpointsRun: ['LOW'], applied: {} });
  assert.equal(e.dirty, false, 'session flags are not project changes');
  // the sweeps feed validation through the context
  const issues = validateMechanism('Lift', e.kinetic, validateContextFor(s, 'Lift'));
  assert.ok(issues.some((i) => i.level === 'error' && /sweeps disagree/.test(i.message)));
  assert.ok(issues.some((i) => i.level === 'warning' && /HIGH has not been run/.test(i.message)));
  // session flags survive a reload of the project
  s = run(s, { type: 'load', mechanisms: [{ name: 'Lift', kinetic: structuredClone(SPEC_EXAMPLE) }] });
  assert.deepEqual(findEntry(s, 'Lift').session.sweeps, [112.4, 118]);
  s = run(s, { type: 'setGains', name: 'Lift', gains: { kD: 0.05 }, at: T1 }, { type: 'setUp', name: 'Arm', mechType: 'arm', at: T1 });
  assert.equal(projectChanges(s).length, 2);
  s = run(s, { type: 'markWritten', names: ['Lift'] });
  assert.deepEqual(projectChanges(s).map((c) => c.name), ['Arm']);
  s = run(s, { type: 'markWritten' });
  assert.deepEqual(projectChanges(s), []);
  assert.equal(reduceMechanisms(s, { type: 'markWritten' }), s);
});

test('validateContextFor lists the other mechanisms for names and shared devices', () => {
  const s = run(loaded(), { type: 'setUp', name: 'Climb', mechType: 'lift', at: T1 },
    { type: 'edit', name: 'Climb', patch: { motors: [{ name: 'liftLeft', direction: 'FORWARD', encoder: true }] }, at: T1 });
  const ctx = validateContextFor(s, 'Climb');
  assert.deepEqual(ctx.others.map((o) => o.name), ['Lift', 'Intake', 'Odd']);
  const issues = validateMechanism('Climb', findEntry(s, 'Climb').kinetic, ctx);
  assert.ok(issues.some((i) => i.level === 'warning' && /"liftLeft" is already used by Lift/.test(i.message)));
  assert.ok(issues.some((i) => i.level === 'error' && /Confirm motor directions/.test(i.message)));
  assert.equal(validateContextFor(s, 'Nope').session, null);
});
