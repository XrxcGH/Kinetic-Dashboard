// The latched run in the test session core (app/src/robot/testSessionCore.ts; SOLO-TESTING-SPEC §2.4, §3): held stays
// true until the run ends; release() and setHeld(false) do nothing while latched; every app stop reason sends testStop
// first; the hold path is byte-identical to before (a snapshot of what goes to the robot); and TestControls wires blur,
// hidden, leave, and unmount of a latched run to stop(reason), never to release() (the DOM behavior itself is checked in
// testControlsLatched.test.mjs).  A fake transport and clock; no team's names.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestSession, STOP_REASON_RELEASED, testBlockedReason } from '../../src/robot/testSessionCore.ts';
import * as R from '../../src/tuning/runModel.ts';
import { TEST_HEARTBEAT_MS } from '../../shared/protocol.ts';
import { read } from '../fix19/bundle.mjs';

function fakeClock() {
  let now = 0;
  let id = 1;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms) {
      timers.set(id, { at: now + ms, fn, every: 0 });
      return id++;
    },
    clearTimeout: (h) => timers.delete(h),
    setInterval(fn, ms) {
      timers.set(id, { at: now + ms, fn, every: ms });
      return id++;
    },
    clearInterval: (h) => timers.delete(h),
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [k, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [k, t];
        if (!next) break;
        const [k, t] = next;
        now = t.at;
        if (t.every) t.at += t.every;
        else timers.delete(k);
        t.fn();
      }
      now = end;
    },
  };
}

function setup() {
  const clock = fakeClock();
  const facts = { competition: false, replay: false, connected: true, tuning: ['drive', 'mechanism'] };
  const sent = [];
  const tr = {
    send: (m) => (sent.push(m), true),
    request: (m) => (sent.push(m), Promise.resolve({ t: 'result', re: 1, ok: true })),
    blockedReason: (k) => testBlockedReason(facts, k),
  };
  return { clock, sent, s: createTestSession(tr, clock) };
}

const DRIVE = { kind: 'drive', group: 'kinetic' };
const SPEC = { test: 'PIDF_LOOP', target: DRIVE, params: { variant: 'translational' } };
const progress = (state) => ({ t: 'testProgress', test: SPEC.test, target: DRIVE, state, elapsedS: 1 });
const result = (ok) => ({ t: 'testResult', test: SPEC.test, target: DRIVE, ok });

test('held: true on every heartbeat until the run ends; release() and setHeld(false) are ignored', async () => {
  const { clock, sent, s } = setup();
  await s.start(SPEC, { holdToRun: true, latch: true });
  s.handleMessage(progress('running'));
  for (let i = 0; i < 20; i++) {
    clock.advance(TEST_HEARTBEAT_MS);
    s.release();
    s.setHeld(false);
  }
  const hb = sent.filter((m) => m.t === 'testHeartbeat');
  assert.ok(hb.length >= 20);
  assert.ok(hb.every((m) => m.held === true));
  assert.equal(sent.filter((m) => m.t === 'testStop').length, 0);
  s.handleMessage(result(true));
  assert.equal(s.getState().latched, false);
  assert.equal(s.getState().held, false);
});

test('every app stop reason sends testStop first, then the held: false heartbeat', async () => {
  for (const reason of [R.STOP_REASON_KEY, R.STOP_REASON_CLICK, R.STOP_REASON_GAMEPAD, R.STOP_REASON_GAMEPAD_LOST, R.STOP_REASON_BLUR, R.STOP_REASON_HIDDEN, R.STOP_REASON_LEFT, R.STOP_REASON_FROZEN_POSE, R.STOP_REASON_NO_POSE, R.STOP_REASON_STREAM]) {
    const { sent, s } = setup();
    await s.start(SPEC, { holdToRun: true, latch: true });
    s.handleMessage(progress('running'));
    const n = sent.length;
    s.stop(reason);
    assert.deepEqual(sent[n], { t: 'testStop', reason }, reason);
    assert.deepEqual(sent[n + 1], { t: 'testHeartbeat', held: false });
    assert.equal(s.getState().stopReason, reason);
  }
});

test('the hold path is unchanged: the same messages, in the same order, as before latch existed', async () => {
  const { clock, sent, s } = setup();
  await s.start(SPEC, { holdToRun: true });
  s.handleMessage(progress('running'));
  clock.advance(3 * TEST_HEARTBEAT_MS);
  s.release();
  s.handleMessage(progress('stopped'));
  clock.advance(1000);
  assert.deepEqual(sent, [
    { t: 'testStart', test: SPEC.test, target: DRIVE, params: SPEC.params },
    { t: 'testHeartbeat', held: true },
    { t: 'testHeartbeat', held: true },
    { t: 'testHeartbeat', held: true },
    { t: 'testHeartbeat', held: true },
    { t: 'testHeartbeat', held: false },
    { t: 'testStop', reason: STOP_REASON_RELEASED },
    { t: 'testHeartbeat', held: false },
  ]);
  assert.equal(s.getState().latched, false);
});

test('TestControls wires blur, hidden, leave, and unmount of a latched run to stop(reason), never release()', () => {
  const src = read('src/tuning/TestControls.tsx');
  const block = src.slice(src.indexOf('// ---------------------------------------------------------------------------------------------- click-mode stop inputs'), src.indexOf('// The frozen-position watchdog'));
  for (const r of ['STOP_REASON_BLUR', 'STOP_REASON_HIDDEN', 'STOP_REASON_LEFT', 'STOP_REASON_CLICK']) assert.match(block, new RegExp(`stop\\(${r}\\)`), r);
  assert.match(block, /stop\(isEscKey\(e\.key\) \? STOP_REASON_ESC : STOP_REASON_KEY\)/);
  assert.match(block, /testSession\.stop\(STOP_REASON_LEFT\)/, 'unmount stops');
  assert.doesNotMatch(block, /release\(\)/);
  // keyed on the run's own capture (a ref set in the same call as the run's startedAt), never on the cap state, which a
  // store update can render ahead of
  assert.match(block, /\}, \[runCap\]\);/, 'keyed on the run and what was captured at its start');
  assert.match(src, /own\.current = s\.startedAt;\r?\n\s+ownCap\.current = c;/);
  // the spec captured at the request is the one sent at 0 (solo-c3: with how it was started, params.run)
  assert.match(src, /const run = runParamsFor\(c\.spec, c\.kind, false, c\.countdownS\);/);
  assert.match(src, /testSession\.start\(c\.spec, latched \? \{ holdToRun: true, latch: true, run \} : \{ holdToRun: false, run \}\)/);
  // the hold path's own effect is only for hold runs
  assert.match(src, /if \(!holdPath\) return;\r?\n\s+const release = \(\) => \{/);
});
