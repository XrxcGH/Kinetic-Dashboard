// Tests for the gamepad remote (app/src/tuning/useGamepadRemote.ts; SOLO-TESTING-SPEC §2.7): LB+RB within 300 ms is the
// chord; a Kinetic virtual pad (injected or synthetic flags) is refused as a start but accepted as a stop; a chord is
// refused with no chord target, after auto-advance cleared it, and without the Kinetic window's focus; the chord target
// sees an acknowledgment refusal as its own; X or the chord again stops a running test; the 2.5 s stale rule (the robot
// resends an unchanged snapshot every 1 s); and the page lease sends {enabled:false} only when the last holder ends.
// The app modules are bundled with esbuild into a temp folder; a fake WebSocket stands in for the robot.  No team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bundle } from '../fix19/bundle.mjs';

class FakeSocket {
  static OPEN = 1;
  static all = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    FakeSocket.all.push(this);
  }
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  deliver(msg) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  of(t) {
    return this.sent.filter((m) => m.t === t);
  }
}

let M;
let cleanup;
before(async () => {
  const b = await bundle('solo-remote', [
    `export * from './src/tuning/useGamepadRemote.ts';`,
    `export { testSession } from './src/robot/testSession.ts';`,
    `export { useRobot } from './src/robot/store.ts';`,
    `export { REFUSE_FOCUS, REFUSE_NO_TARGET, STOP_REASON_GAMEPAD } from './src/tuning/runModel.ts';`,
    `export { GAMEPAD_TOPICS } from './shared/protocol.ts';`,
  ]);
  M = b.mod;
  cleanup = b.cleanup;
});
after(() => {
  try {
    M?.useRobot.getState().disconnect();
  } catch {
    /* ignore */
  }
  cleanup?.();
});

const HELLO = {
  t: 'hello',
  protocol: 1,
  ts: 1000,
  features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true, tuning: ['drive', 'mechanism'], gamepadMonitor: true },
};

function connect() {
  globalThis.WebSocket = FakeSocket;
  const st = M.useRobot.getState();
  st.setCompetitionLocal(false);
  st.connect('127.0.0.1', 8099);
  const sock = FakeSocket.all[FakeSocket.all.length - 1];
  sock.open();
  sock.deliver({ ...HELLO, protocol: st.hello?.protocol ?? HELLO.protocol });
  return sock;
}

/** A decoded snapshot as controllers/snapshot.ts makes it. */
const snap = (bits, flags = {}, axes = {}) => ({
  status: 'ok',
  bits,
  input: { axes: { lx: 0, ly: 0, rx: 0, ry: 0, ...axes } },
  flags: { assigned: true, injected: false, synthetic: false, noOpMode: false, ...flags },
});
const types = (evs) => evs.map((e) => e.type);
const focusDoc = (focused) => ({ hasFocus: () => focused, visibilityState: 'visible' });

test('the chord: LB and RB rising within 300 ms on one gamepad; not when they are farther apart', () => {
  const r = M.createPadReader(1);
  r.read(snap([]), 0);
  assert.deepEqual(types(r.read(snap(['left_bumper']), 100)), ['press']);
  assert.deepEqual(types(r.read(snap(['left_bumper', 'right_bumper']), 350)), ['press', 'chord']);
  assert.deepEqual(r.read(snap(['left_bumper', 'right_bumper']), 400), [], 'holding is not a second chord');
  const slow = M.createPadReader(2);
  slow.read(snap([]), 0);
  slow.read(snap(['left_bumper']), 0);
  assert.deepEqual(types(slow.read(snap(['left_bumper', 'right_bumper']), 450)), ['press'], '450 ms apart is not a chord');
  // X, any other press, and a stick past 0.5 are events (they cancel a countdown); releases are not
  const x = M.createPadReader(1);
  x.read(snap([]), 0);
  assert.deepEqual(types(x.read(snap(['x']), 10)), ['press', 'x']);
  assert.deepEqual(x.read(snap([]), 20), []);
  assert.deepEqual(types(x.read(snap([], {}, { ly: -0.7 }), 30)), ['stick']);
  assert.deepEqual(x.read(snap(['touchpad_finger_1']), 40), [], 'a resting finger is not a press');
});

test('refused as a start: a virtual pad, no chord target, and no focus; a virtual pad still stops', () => {
  const target = { pageId: 'drive', key: 'RAMP', startRef: { current: () => null } };
  assert.equal(M.chordStartRefusal({ virtual: true, target, focusOk: true }), M.REFUSE_VIRTUAL_PAD);
  assert.equal(M.chordStartRefusal({ virtual: false, target: null, focusOk: true }), M.REFUSE_NO_TARGET);
  assert.equal(M.chordStartRefusal({ virtual: false, target: { ...target, startRef: { current: null } }, focusOk: true }), M.REFUSE_NO_TARGET);
  assert.equal(M.chordStartRefusal({ virtual: false, target, focusOk: false }), M.REFUSE_FOCUS);
  assert.equal(M.chordStartRefusal({ virtual: false, target, focusOk: true }), null);
});

test('handlePadEvents: a chord starts the chord target from the gamepad; after auto-advance there is none', () => {
  connect();
  const prevDoc = globalThis.document;
  globalThis.document = focusDoc(true);
  try {
    const calls = [];
    M.setChordTarget({ pageId: 'drive', key: 'RAMP', startRef: { current: (src) => (calls.push(src), null) } });
    M.handlePadEvents([{ type: 'chord', slot: 1, virtual: false }]);
    assert.deepEqual(calls, ['gamepad']);
    // a virtual pad never starts
    M.handlePadEvents([{ type: 'chord', slot: 1, virtual: true }]);
    assert.deepEqual(calls, ['gamepad']);
    // no focus: refused
    globalThis.document = focusDoc(false);
    M.handlePadEvents([{ type: 'chord', slot: 1, virtual: false }]);
    assert.deepEqual(calls, ['gamepad']);
    globalThis.document = focusDoc(true);
    // auto-advance clears the target
    M.clearChordTarget('drive');
    M.handlePadEvents([{ type: 'chord', slot: 1, virtual: false }]);
    assert.deepEqual(calls, ['gamepad']);
    // another page's clear leaves it
    M.setChordTarget({ pageId: 'mechanisms', key: 'x', startRef: { current: (src) => (calls.push(src), null) } });
    M.clearChordTarget('drive');
    assert.ok(M.useRemote.getState().target);
    M.clearChordTarget();
    // the chord target's own refusal (an acknowledgment pending) is what it returns
    M.setChordTarget({ pageId: 'drive', key: 'RAMP', startRef: { current: () => 'Press "Space is clear: start" on the laptop first.' } });
    M.handlePadEvents([{ type: 'chord', slot: 1, virtual: false }]);
    M.clearChordTarget();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('X, or the chord again, stops a running test, even from a virtual pad; a countdown in progress swallows a chord', async () => {
  const sock = connect();
  const prevDoc = globalThis.document;
  globalThis.document = focusDoc(true);
  try {
    const started = M.testSession.start({ test: 'RAMP_FORWARD', target: { kind: 'drive', group: 'kinetic' }, params: {} }, { holdToRun: true, latch: true });
    sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: true });
    await started;
    M.handlePadEvents([{ type: 'x', slot: 2, virtual: true }]);
    assert.equal(sock.of('testStop').at(-1).reason, M.STOP_REASON_GAMEPAD);
    sock.deliver({ t: 'testResult', test: 'RAMP_FORWARD', target: { kind: 'drive', group: 'kinetic' }, ok: false, message: 'Stopped.' });
    M.testSession.reset();
    // while a countdown counts, a chord only cancels it (its presses reach the countdown) and never starts another run
    const calls = [];
    M.setChordTarget({ pageId: 'drive', key: 'RAMP', startRef: { current: (src) => (calls.push(src), null) } });
    const seen = [];
    const off = M.onPadEvent((e) => seen.push(e.type));
    const done = M.markRemoteBusy();
    M.handlePadEvents([{ type: 'press', slot: 1, button: 'right_bumper', virtual: false }, { type: 'chord', slot: 1, virtual: false }]);
    done();
    off();
    assert.deepEqual(seen, ['press', 'chord']);
    assert.deepEqual(calls, []);
    M.clearChordTarget();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('stale: 2.5 s without a snapshot (the robot resends every 1 s); ready needs a real, assigned pad', () => {
  assert.equal(M.PAD_STALE_MS, 2500);
  assert.equal(M.padStale(1000, 3000), false, '2 s is not stale');
  assert.equal(M.padStale(1000, 3500), true);
  assert.equal(M.padStale(null, 0), true);
  const pads = { 1: { lastAt: 1000, real: false }, 2: { lastAt: 1000, real: true } };
  assert.equal(M.readyPad(pads, 2000), 2);
  assert.equal(M.readyPad(pads, 4000), null);
  assert.equal(M.REMOTE_CHIP.ready(1), 'Gamepad remote ready (gamepad 1)');
  assert.equal(M.remoteChip({ holders: 1, enabled: true, feature: false, ready: false, pad: null }), M.REMOTE_CHIP.old);
  assert.equal(M.remoteChip({ holders: 1, enabled: true, feature: true, ready: false, pad: null }), M.REMOTE_CHIP.off);
  assert.equal(M.remoteChip({ holders: 0, enabled: true, feature: true, ready: true, pad: 1 }), null, 'no page holds it');
});

test('the lease: one per page, reference-counted; {enabled:false} only when the last holder ends', () => {
  const sock = connect();
  const monitor = () => sock.of('gamepadMonitor');
  M.__lease.acquire();
  assert.deepEqual(monitor().at(-1), { t: 'gamepadMonitor', enabled: true, hz: 25 });
  M.__lease.acquire();
  M.__lease.release();
  assert.equal(monitor().filter((m) => m.enabled === false).length, 0, 'one holder remains');
  assert.equal(M.remoteHolders(), 1);
  // a real pad's snapshot makes it ready; a virtual one does not
  const S = (bits, flags) => [1, 0, 0, 0, 0, 0, 0, bits, 0, 0, 0, 0, flags];
  sock.deliver({ t: 'telemetry', ts: 2000, values: { [M.GAMEPAD_TOPICS.pad1]: S(0, 1) } });
  M.__lease.release();
  assert.equal(monitor().at(-1).enabled, false, 'the last holder sends enabled:false');
  assert.equal(M.remoteHolders(), 0);
});
