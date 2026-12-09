// Unit tests for src/pages/vision/pipelineGuard.ts (the Vision page's Limelight Switch guard): when the switch asks
// first, the pipeline it remembers, when it switches back, and the remembered restore setting.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NO_GUARD,
  RESTORE_KEY,
  afterRestore,
  afterSwitch,
  expectedPipeline,
  observeActive,
  offersRestore,
  opModeActive,
  opModeStopped,
  pendingNote,
  readRestoreSetting,
  restoreLabel,
  restoreTarget,
  restoredText,
  switchQuestion,
  writeRestoreSetting,
} from '../../src/pages/vision/pipelineGuard.ts';

const ON = { restoreOn: true, blocked: false };

test('an OpMode in INIT or running counts; stopped, idle, and no state do not', () => {
  assert.equal(opModeActive({ name: 'TeleOp', state: 'INIT' }), true);
  assert.equal(opModeActive({ name: 'TeleOp', state: 'RUNNING' }), true);
  assert.equal(opModeActive({ name: 'TeleOp', state: 'STOPPED' }), false);
  assert.equal(opModeActive({ name: '$Stop$Robot$', state: 'RUNNING' }), false);
  assert.equal(opModeActive({ name: null, state: 'INIT' }), false);
  assert.equal(opModeActive(null), false);
  assert.equal(opModeStopped(true, false), true);
  assert.equal(opModeStopped(false, false), false);
  assert.equal(opModeStopped(true, true), false);
  assert.equal(opModeStopped(false, true), false);
});

test('while an OpMode runs, Switch asks with the pipeline it may expect', () => {
  const q = switchQuestion(2, 0, true, 'Blobs');
  assert.equal(q.title, 'Switch to pipeline 2?');
  assert.match(q.message, /^Your OpMode may expect pipeline 0\./);
  assert.match(q.message, /pipeline 2 \(Blobs\) now\.$/);
  // the expected pipeline not known
  assert.match(switchQuestion(2, null, true).message, /^Your OpMode may expect the pipeline it set\./);
  // back to the pipeline the OpMode may expect: no warning that it stops working
  const back = switchQuestion(0, 0, true);
  assert.equal(back.title, 'Switch to pipeline 0?');
  assert.match(back.message, /^Your OpMode may expect pipeline 0, so this switches back to it\./);
  assert.doesNotMatch(back.message, /stops working/);
  // with no OpMode, the practice question
  const idle = switchQuestion(2, 0, false);
  assert.equal(idle.title, 'Switch the Limelight to pipeline 2?');
  assert.match(idle.message, /^Practice only\./);
});

test('the remembered pipeline: the active one when the page opened, followed until the first switch', () => {
  let g = observeActive(NO_GUARD, null);
  assert.equal(g, NO_GUARD, 'nothing read yet');
  g = observeActive(g, 0);
  assert.deepEqual(g, { original: 0, switchedTo: null });
  assert.equal(observeActive(g, 0), g, 'unchanged: the same object');
  // the robot code picks pipeline 1 before Kinetic switches anything: the OpMode expects 1 now
  g = observeActive(g, 1);
  assert.equal(expectedPipeline(g, 1), 1);
  g = afterSwitch(g, 1, 3);
  assert.deepEqual(g, { original: 1, switchedTo: 3 });
  // after the switch, reads of the active pipeline no longer move it
  assert.deepEqual(observeActive(g, 3), g);
  assert.equal(expectedPipeline(g, 3), 1);
});

test('the first switch remembers the pipeline it switched from when none was read before', () => {
  const g = afterSwitch(NO_GUARD, 0, 2);
  assert.deepEqual(g, { original: 0, switchedTo: 2 });
  assert.equal(expectedPipeline(NO_GUARD, 4), 4);
  assert.equal(expectedPipeline(NO_GUARD, null), null);
});

test('switching back to the remembered pipeline leaves nothing to restore', () => {
  let g = afterSwitch({ original: 0, switchedTo: null }, 0, 2);
  g = afterSwitch(g, 2, 5);
  assert.deepEqual(g, { original: 0, switchedTo: 5 });
  g = afterSwitch(g, 5, 0);
  assert.deepEqual(g, { original: 0, switchedTo: null });
  assert.equal(restoreTarget(g, { ...ON, active: 0 }), null);
});

test('restore: back to the remembered pipeline while Kinetic’s choice is still active', () => {
  const g = { original: 0, switchedTo: 2 };
  assert.equal(restoreTarget(g, { ...ON, active: 2 }), 0);
  assert.equal(restoreTarget(g, { ...ON, active: null }), 0, 'active not known: still restore');
  assert.equal(restoredText(0), 'Restored pipeline 0.');
});

test('no restore when it is off, in competition mode, with nothing to undo, or after the robot code moved it', () => {
  const g = { original: 0, switchedTo: 2 };
  assert.equal(restoreTarget(g, { restoreOn: false, blocked: false, active: 2 }), null);
  assert.equal(restoreTarget(g, { restoreOn: true, blocked: true, active: 2 }), null);
  assert.equal(restoreTarget(NO_GUARD, { ...ON, active: 2 }), null);
  assert.equal(restoreTarget({ original: null, switchedTo: 2 }, { ...ON, active: 2 }), null);
  // the OpMode switched the Limelight itself (to 1, or back to 0): its choice stays
  assert.equal(restoreTarget(g, { ...ON, active: 1 }), null);
  assert.equal(restoreTarget(g, { ...ON, active: 0 }), null);
});

test('after a restore the guard starts over, and the next read is remembered afresh', () => {
  const g = afterRestore({ original: 0, switchedTo: 2 });
  assert.deepEqual(g, NO_GUARD);
  assert.deepEqual(observeActive(g, 0), { original: 0, switchedTo: null });
  const idle = { original: 3, switchedTo: null };
  assert.equal(afterRestore(idle), idle, 'nothing pending: unchanged');
});

test('the dialog offers the restore only for a known, different pipeline', () => {
  assert.equal(offersRestore(2, 0), true);
  assert.equal(offersRestore(2, 2), false);
  assert.equal(offersRestore(2, null), false);
  assert.equal(restoreLabel(0), 'Restore pipeline 0 when I leave the Vision page or the OpMode stops');
  assert.equal(pendingNote(0), 'Kinetic restores pipeline 0 when you leave this page or the OpMode stops.');
});

test('the restore setting: on by default, remembered when turned off, and safe without storage', () => {
  const mem = new Map();
  const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  assert.equal(readRestoreSetting(store), true);
  writeRestoreSetting(store, false);
  assert.equal(mem.get(RESTORE_KEY), 'off');
  assert.equal(readRestoreSetting(store), false);
  writeRestoreSetting(store, true);
  assert.equal(readRestoreSetting(store), true);
  assert.equal(readRestoreSetting(null), true);
  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('full');
    },
  };
  assert.equal(readRestoreSetting(broken), true);
  assert.doesNotThrow(() => writeRestoreSetting(broken, false));
});

test('the copy: sentence case, American English, no dashes or team names', () => {
  const texts = [
    ...Object.values(switchQuestion(1, 0, true, 'Tags')),
    ...Object.values(switchQuestion(1, null, false)),
    restoreLabel(0),
    pendingNote(0),
    restoredText(0),
  ];
  for (const t of texts) {
    assert.match(t, /^[A-Z]/);
    assert.doesNotMatch(t, /[–—]|colour|centre|team \d+/i);
  }
});
