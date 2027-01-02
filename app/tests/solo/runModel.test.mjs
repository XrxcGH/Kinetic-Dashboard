// Unit tests for the shared start and stop model (app/src/tuning/runModel.ts):
// isRunStopKey (modifier keys never stop, Space stops only during a powered run, hand and band runs stop on Esc only),
// countdownSeconds, startLabelFor for every acknowledgment, isReadKindSpec (and that the marks' READ_ONLY_CHECKS set is
// unchanged), startFocusOk, the stop reasons, and the run view's words.  Pure; no team's names.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../../src/tuning/runModel.ts';
import { read } from '../fix19/bundle.mjs';

const key = (k, mods = {}) => ({ key: k, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...mods });
const S = { standBackS: 3, walkUpS: 10 };

test('isRunStopKey: during a powered run any non-modifier key stops, Space included', () => {
  for (const kind of ['read', 'stand', 'walk']) {
    for (const k of [' ', 'Escape', 'Enter', 'a', 'Tab', 'ArrowDown', 'F1', 'Backspace']) assert.equal(R.isRunStopKey(key(k), kind, false), true, `${kind} ${k}`);
    for (const k of ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Insert', 'AltGraph']) assert.equal(R.isRunStopKey(key(k, { shiftKey: k === 'Shift' }), kind, false), false, `${kind} ${k}`);
    // a key with a modifier held is still a key
    assert.equal(R.isRunStopKey(key('c', { ctrlKey: true }), kind, false), true);
  }
});

test('isRunStopKey: hand runs, band-view (live edit) runs, and the hold path stop on Esc only; Space never', () => {
  for (const [kind, live] of [['hand', false], ['stand', true], ['walk', true], ['hold', false]]) {
    assert.equal(R.isRunStopKey(key('Escape'), kind, live), true);
    assert.equal(R.isRunStopKey(key('Esc'), kind, live), true);
    for (const k of [' ', 'Enter', 'a', 'Shift']) assert.equal(R.isRunStopKey(key(k), kind, live), false, `${kind} ${live} ${k}`);
  }
});

test('countdownSeconds: read, hand, and hold 0; stand never under 3; walk 5 to 15 from the laptop and 3 from the gamepad', () => {
  for (const k of ['read', 'hand', 'hold']) {
    assert.equal(R.countdownSeconds(k, 'laptop', S), 0);
    assert.equal(R.countdownSeconds(k, 'gamepad', S), 0);
  }
  assert.equal(R.countdownSeconds('stand', 'laptop', S), 3);
  assert.equal(R.countdownSeconds('stand', 'gamepad', S), 3);
  assert.equal(R.countdownSeconds('stand', 'laptop', { ...S, standBackS: 10 }), 10);
  assert.equal(R.countdownSeconds('stand', 'laptop', { ...S, standBackS: 1 }), 3, 'never under 3');
  assert.equal(R.countdownSeconds('walk', 'laptop', S), 10);
  assert.equal(R.countdownSeconds('walk', 'gamepad', S), 3, 'the person is already at the robot');
  assert.equal(R.countdownSeconds('walk', 'laptop', { ...S, walkUpS: 2 }), 5);
  assert.equal(R.countdownSeconds('walk', 'laptop', { ...S, walkUpS: 60 }), 15);
});

test('resolveKind and the hold path rule: callers written before click mode keep the hold path', () => {
  assert.equal(R.resolveKind(undefined, true), 'hold', 'no kind and holdToRun: today\'s hold path, unchanged');
  assert.equal(R.resolveKind('stand', true), 'stand', 'click mode is opted into by passing a kind');
  assert.equal(R.resolveKind(undefined, false), 'hand');
  assert.equal(R.resolveKind(undefined, undefined), 'hand');
  assert.equal(R.resolveKind('walk', false), 'walk');
  assert.equal(R.usesHoldPath('hold', false), true);
  for (const k of ['read', 'stand', 'walk']) assert.equal(R.usesHoldPath(k, true), true, `Require holding the button: ${k}`);
  assert.equal(R.usesHoldPath('hand', true), false, 'hand tests stay one click');
  assert.equal(R.usesHoldPath('stand', false), false);
});

test('startLabelFor: every acknowledgment, the card label as given, and no "Hold" on a one-click button', () => {
  assert.equal(R.startLabelFor('stand', { ack: 'space' }), 'Space is clear: start');
  assert.equal(R.startLabelFor('stand', { ack: 'free' }), 'Free to move: start');
  assert.equal(R.startLabelFor('stand', { ack: 'full', base: 'Find max speed' }), 'Allow full power: start');
  assert.equal(R.startLabelFor('stand', { ack: null, base: 'Run the burst' }), 'Run the burst');
  assert.equal(R.startLabelFor('stand', {}), 'Start');
  assert.equal(R.startLabelFor('hold', {}), 'Hold to run');
  assert.equal(R.startLabelFor('hold', { base: 'Hold to jog' }), 'Hold to jog');
  assert.equal(R.startLabelFor('read', { base: 'Read the modes' }), 'Read the modes');
  // a label written for the hold path never says "Hold" on a one-click button
  assert.equal(R.startLabelFor('stand', { base: 'Hold to step up' }), 'Step up');
  assert.equal(R.startLabelFor('read', { base: 'Hold to run the checks' }), 'Run the checks');
  assert.equal(R.startLabelFor('stand', { base: 'Hold to find max speed' }), 'Find max speed');
  assert.equal(R.startLabelFor('stand', { base: 'Hold to run' }), 'Start');
  assert.equal(R.startLabelFor('stand', { base: 'Holding pattern' }), 'Holding pattern', 'only a leading "Hold to "');
  assert.equal(R.holdLabel(undefined), 'Hold to run');
  assert.equal(R.holdLabel('Hold to ramp'), 'Hold to ramp');
  assert.equal(R.holdLabel('Slow ramp'), 'Hold: Slow ramp');
  assert.equal(R.ackRefusal('space'), 'Press "Space is clear: start" on the laptop first.');
});

test('isReadKindSpec: only CHECKS whose every check only reads; READ_ONLY_CHECKS for marks is unchanged', () => {
  assert.deepEqual([...R.READ_KIND_CHECKS].sort(), ['countedVsFed', 'runMode']);
  assert.equal(R.isReadKindSpec({ test: 'CHECKS', params: { checks: ['runMode'] } }), true);
  assert.equal(R.isReadKindSpec({ test: 'CHECKS', params: { checks: ['countedVsFed'] } }), true);
  assert.equal(R.isReadKindSpec({ test: 'CHECKS', params: { checks: ['runMode', 'countedVsFed'] } }), true);
  assert.equal(R.isReadKindSpec({ test: 'CHECKS', params: { checks: ['stall'] } }), false, 'a moving check is Stand-back');
  assert.equal(R.isReadKindSpec({ test: 'CHECKS', params: { checks: ['runMode', 'stall'] } }), false);
  assert.equal(R.isReadKindSpec({ test: 'CHECKS', params: { checks: [] } }), false);
  assert.equal(R.isReadKindSpec({ test: 'CHECKS' }), false);
  assert.equal(R.isReadKindSpec({ test: 'STEP', params: { checks: ['runMode'] } }), false);
  assert.match(read('src/robot/testSession.ts'), /const READ_ONLY_CHECKS: ReadonlySet<string> = new Set\(\['runMode'\]\);/);
});

test('startFocusOk: focused and visible only', () => {
  assert.equal(R.startFocusOk({ hasFocus: () => true, visibilityState: 'visible' }), true);
  assert.equal(R.startFocusOk({ hasFocus: () => false, visibilityState: 'visible' }), false);
  assert.equal(R.startFocusOk({ hasFocus: () => true, visibilityState: 'hidden' }), false);
  assert.equal(R.startFocusOk({ hasFocus: () => { throw new Error('gone'); }, visibilityState: 'visible' }), false);
});

test('stop reasons are plain sentences, each distinct; the run view words and legends', () => {
  const reasons = [
    R.STOP_REASON_KEY, R.STOP_REASON_CLICK, R.STOP_REASON_GAMEPAD, R.STOP_REASON_GAMEPAD_LOST, R.STOP_REASON_BLUR,
    R.STOP_REASON_HIDDEN, R.STOP_REASON_LEFT, R.STOP_REASON_FROZEN_POSE, R.STOP_REASON_NO_POSE, R.STOP_REASON_STREAM,
    R.STOP_REASON_START_FAILED,
  ];
  assert.equal(new Set(reasons).size, reasons.length);
  for (const r of reasons) assert.match(r, /^Stopped[ :].*\.$/);
  assert.equal(R.STOP_REASON_STREAM, 'Stopped: the robot stopped sending test data.');
  assert.equal(R.runStateWord('counting', 3), 'Starting in 3');
  assert.equal(R.runStateAnnounce('counting'), 'Starting', 'the seconds are never announced');
  assert.deepEqual(['running', 'push', 'still', 'done', 'stopped', 'fault'].map((s) => R.runStateWord(s)), ['Running', 'Push now', 'Hold still', 'Done', 'Stopped', 'Fault']);
  assert.equal(R.CANCELLED_TEXT, 'Canceled. Nothing was sent to the robot.');
  assert.equal(R.LEGENDS.powered, 'To stop: any key, a click, STOP, or gamepad X. If it does not stop, press STOP on the Driver Station. If that fails, turn off the robot\'s main power switch if you can reach it safely.');
  assert.equal(R.POWER_OFF, 'Keep clear of a raised lift or arm: it can drop when the power goes off.');
  assert.equal(R.LEGENDS.hand, 'To stop: Esc, STOP, or gamepad X.');
  // gamepad X is named only when it really stops the run (a page holds the remote, it is on, and the library has it)
  assert.equal(R.legendText('powered', false), 'To stop: any key, a click, or STOP. If it does not stop, press STOP on the Driver Station. If that fails, turn off the robot\'s main power switch if you can reach it safely.');
  assert.equal(R.legendText('hand', false), 'To stop: Esc or STOP.');
  assert.equal(R.legendText('band', false), 'To stop: Esc or STOP. If it does not stop, press STOP on the Driver Station. If that fails, turn off the robot\'s main power switch if you can reach it safely.');
  assert.equal(R.legendText('powered', true), R.LEGENDS.powered);
  assert.equal(R.legendText('opmode', false), R.LEGENDS.opmode);
  for (const k of ['powered', 'hand', 'band', 'opmode']) assert.doesNotMatch(R.legendText(k, false), /gamepad/);
  // the practice drill stops a countdown, not the robot, and never promises that every test stops with any key
  assert.equal(R.legendText('drill', true), 'To stop the countdown: any key, a click, STOP, or gamepad X. Most tests stop the same way, and each test shows how.');
  assert.equal(R.legendText('drill', false), 'To stop the countdown: any key, a click, or STOP. Most tests stop the same way, and each test shows how.');
  assert.deepEqual(R.plainPhase('waiting for a push'), { state: 'push', text: 'Push the robot now' });
  assert.deepEqual(R.plainPhase('pushed: hold still to finish'), { state: 'still', text: 'Hold still' });
  assert.deepEqual(R.plainPhase('Ramping'), { state: 'running', text: 'Ramping' });
  assert.deepEqual(R.plainPhase('motor 1, settling'), { state: 'running', text: 'Motor 1, settling' });
  // the instruction never repeats the state word, and a run that ended drops the countdown's line
  assert.equal(R.runInstruction('still', R.plainPhase('pushed: hold still to finish'), 'Push the robot straight forward to the end tape.'), undefined);
  assert.equal(R.runInstruction('push', R.plainPhase('waiting for a push'), 'Stand back.'), 'Push the robot now');
  assert.equal(R.runInstruction('running', R.plainPhase('stepping at 3.5 V'), 'Stand back.'), 'Stepping at 3.5 V');
  assert.equal(R.runInstruction('running', R.plainPhase(null), 'Stand back.'), 'Stand back.');
  for (const v of ['done', 'stopped', 'fault', 'cancelled']) assert.equal(R.runInstruction(v, R.plainPhase(null), 'Stand back.'), undefined, v);
  assert.equal(R.progressText(7, 45), '0:07 of 0:45');
  assert.equal(R.progressText(75.4), '1:15');
  assert.equal(R.hintFor('stand', false, true), 'Starts after a short countdown. To stop: any key, a click, STOP, or gamepad X.');
  assert.equal(R.hintFor('stand', false), 'Starts after a short countdown. To stop: any key, a click, or STOP.');
  assert.equal(R.hintFor('read', false, false), 'To stop: any key, a click, or STOP.');
  assert.equal(R.hintFor('hand', false), 'To stop: Esc or STOP.');
  assert.match(R.hintFor('stand', true), /letting go stops the test/);
});
