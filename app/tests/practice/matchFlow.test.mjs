// Practice match flow tests (practice-real plan, decisions 3 and 4): Setup with its checklist (the INIT item ticked by
// the robot's report), Ready starting FTC Live's 6-second countdown (6 down to 1 on the clock, as on the field's
// display), "Go" starting the clock (Follow the robot off) or waiting for the robot's START (on), an early Autonomous
// START kept for the start's mark, Abort in every phase, and what a clock face shows before the start.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../../src/practice/matchFlow.ts';

const T0 = 5000;

test('Setup: the checklist, ticked by hand or by the robot reporting INIT', () => {
  let s = F.idleFlow();
  assert.equal(F.setCheck(s, 'placed', true), s, 'no checklist outside Setup');
  s = F.beginSetup(s);
  assert.equal(s.phase, 'setup');
  assert.equal(F.beginSetup(s), s, 'Setup twice changes nothing');
  assert.deepEqual(F.CHECKLIST.map((c) => c.id), ['placed', 'initd', 'drivers']);
  assert.equal(F.checkedCount(s), 0);
  s = F.setCheck(s, 'placed', true);
  s = F.setRobotInit(s, 'Left auto');
  assert.equal(F.isChecked(s, 'initd'), true, 'the robot reports INIT');
  assert.equal(F.checkedCount(s), 2);
  s = F.setRobotInit(s, null);
  assert.equal(F.isChecked(s, 'initd'), false, 'unticked when the robot leaves INIT');
  assert.equal(F.flowLabel(s), 'Setup');
  assert.deepEqual(F.flowFace(s, T0), { label: 'Setup', digits: null }, 'Setup shows the full match time');
  // A new Setup starts with an empty list but keeps what the robot reports.
  const again = F.beginSetup({ ...F.abortFlow(F.setRobotInit(s, 'Right auto')) });
  assert.equal(F.isChecked(again, 'placed'), false);
  assert.equal(F.isChecked(again, 'initd'), true);
});

test('Ready: a 6 s countdown, 6 down to 1, then Go; Follow the robot off starts the clock, on waits for the START', () => {
  let s = F.beginSetup(F.idleFlow());
  assert.equal(F.readyFlow(F.idleFlow(), T0).phase, 'idle', 'Ready only from Setup');
  s = F.readyFlow(s, T0);
  assert.equal(s.phase, 'countdown');
  assert.equal(s.goLt, T0 + 6000, "FTC Live's 6 s countdown");
  // FTC Live's Match display shows the seconds left, rounded up: 6 at Ready, 1 in the last second.
  assert.deepEqual(
    [0, 999, 1000, 2000, 2999, 3000, 4000, 5000, 5999].map((d) => F.countdownText(s, T0 + d)),
    ['6', '6', '5', '4', '4', '3', '2', '1', '1'],
  );
  assert.equal(F.countdownText(s, T0 + 6000), 'Go');
  assert.deepEqual(F.flowFace(s, T0 + 1200), { label: 'Countdown', digits: '5' });
  assert.equal(F.tickFlow(s, T0 + 5999, false).go, false);
  const go = F.tickFlow(s, T0 + 6000, false);
  assert.equal(go.go, true);
  assert.equal(go.state.phase, 'idle', 'the caller starts the clock');
  assert.equal(go.state.goLt, T0 + 6000);
  const wait = F.tickFlow(s, T0 + 6050, true);
  assert.equal(wait.go, true);
  assert.equal(wait.state.phase, 'waiting');
  assert.equal(F.countdownText(wait.state, T0 + 9000), 'Go');
  assert.equal(F.flowLabel(wait.state), "Go: waiting for the robot's START");
});

test('an Autonomous START before Go is kept (the first only), and Abort works in every phase', () => {
  let s = F.beginSetup(F.idleFlow());
  s = F.noteEarlyAuto(s, 'Left auto', T0 - 400);
  s = F.noteEarlyAuto(s, 'Other', T0 - 100);
  assert.deepEqual(s.earlyAuto, { name: 'Left auto', lt: T0 - 400 });
  assert.equal(F.noteEarlyAuto(F.idleFlow(), 'x', 1).earlyAuto, null, 'not before Setup');
  s = F.readyFlow(s, T0);
  assert.deepEqual(F.tickFlow(s, T0 + 6000, false).state.earlyAuto, { name: 'Left auto', lt: T0 - 400 }, 'carried to the start');
  for (const phase of [F.beginSetup(F.idleFlow()), s, F.tickFlow(s, T0 + 6000, true).state]) {
    const a = F.abortFlow(phase);
    assert.equal(a.phase, 'idle');
    assert.equal(a.earlyAuto, null);
    assert.equal(a.goLt, null);
  }
  assert.equal(F.flowFace(F.idleFlow(), T0), null);
});
