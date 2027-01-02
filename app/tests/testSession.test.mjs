// Unit tests for the tuning-test client core (app/src/robot/testSessionCore.ts): heartbeat cadence
// and the held flag, hold-to-run release stops, STOP always sent, sample chunk reassembly with testAck and testResend
// (and "samples lost"), apply and read bookkeeping, rebuild refusal, the fault latch mirror with Clear, competition mode
// blocking every command, and the key map (Esc stops, Space is not mapped).  A fake transport records what would go to
// the robot and a fake clock runs the timers.  Fixtures are generic; no team's names.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APPLY_TIMEOUT_MS,
  BLOCKED_COMPETITION,
  BLOCKED_DISCONNECTED,
  BLOCKED_NO_LIBRARY_SUPPORT,
  BLOCKED_REPLAY,
  RESEND_MAX_TRIES,
  RESEND_RETRY_MS,
  STOP_REASON_BUTTON,
  STOP_REASON_RELEASED,
  STOP_SETTLE_MS,
  createTestSession,
  faultTitle,
  initFirstText,
  isDriveTestActive,
  testBlockedReason,
  testKeyAction,
  testStatusText,
} from '../src/robot/testSessionCore.ts';
import { TEST_HEARTBEAT_MS, TEST_HEARTBEAT_TIMEOUT_MS } from '../shared/protocol.ts';

// ------------------------------------------------------------------------------------------------ fakes

function fakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map(); // id -> {at, fn, every}
  const clock = {
    now: () => now,
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn, every: 0 });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    setInterval(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn, every: ms });
      return id;
    },
    clearInterval(id) {
      timers.delete(id);
    },
    /** Moves time forward, firing due timers in order. */
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
        if (!next) break;
        const [id, t] = next;
        now = t.at;
        if (t.every) t.at += t.every;
        else timers.delete(id);
        t.fn();
      }
      now = end;
    },
    pending: () => timers.size,
  };
  return clock;
}

const flush = () => new Promise((r) => setImmediate(r));

function fakeTransport(opts = {}) {
  const facts = { competition: false, replay: false, connected: true, tuning: ['drive', 'mechanism'], ...opts };
  const sent = [];
  const requests = [];
  const t = {
    facts,
    sent,
    requests,
    /** Answer for each request type (default ok). */
    answers: {},
    send(msg) {
      if (facts.competition || !facts.connected) return false;
      sent.push(msg);
      return true;
    },
    request(msg) {
      requests.push(msg);
      sent.push(msg);
      const a = t.answers[msg.t];
      if (a instanceof Error) return Promise.reject(a);
      return Promise.resolve({ t: 'result', re: requests.length, ok: true, ...(a ?? {}) });
    },
    blockedReason: (kind) => testBlockedReason(facts, kind),
    of: (type) => sent.filter((m) => m.t === type),
  };
  return t;
}

const DRIVE = { kind: 'drive', group: 'kinetic' };
const MECH = { kind: 'mechanism', group: 'lift' };
const SPEC = { test: 'RAMP_FORWARD', target: DRIVE, params: { limits: { powerCap: 0.4, distanceIn: 48, crossDriftIn: 6, headingRad: 0.3, timeoutS: 10 } } };
const VT = { id: 'kV', path: 'com.example.Tuning.kV', kind: 'staticField', applies: 'immediate', valid: { min: 0, max: 1 } };

function setup(opts) {
  const clock = fakeClock();
  const tr = fakeTransport(opts);
  const s = createTestSession(tr, clock);
  return { clock, tr, s };
}

const progress = (state, extra = {}) => ({ t: 'testProgress', test: 'RAMP_FORWARD', target: DRIVE, state, elapsedS: 1, ...extra });
const result = (ok, extra = {}) => ({ t: 'testResult', test: 'RAMP_FORWARD', target: DRIVE, ok, ...extra });
const FAULT = { kind: 'brownout', what: 'Control Hub', value: 6.8, message: 'The battery dropped to 6.8 V on Control Hub.' };

// ------------------------------------------------------------------------------------------------ gate and words

test('testBlockedReason: competition first, then replay, connection, library, and the target kind', () => {
  const ok = { competition: false, replay: false, connected: true, tuning: ['drive'] };
  assert.equal(testBlockedReason(ok, 'drive'), null);
  assert.equal(testBlockedReason(ok), null);
  assert.equal(testBlockedReason({ ...ok, competition: true, replay: true, connected: false }, 'drive'), BLOCKED_COMPETITION);
  assert.equal(testBlockedReason({ ...ok, competition: true }), BLOCKED_COMPETITION, 'competition blocks even STOP-class commands');
  assert.equal(testBlockedReason({ ...ok, replay: true }), BLOCKED_REPLAY);
  assert.equal(testBlockedReason({ ...ok, connected: false }), BLOCKED_DISCONNECTED);
  assert.equal(testBlockedReason({ ...ok, tuning: undefined }, 'drive'), BLOCKED_NO_LIBRARY_SUPPORT);
  assert.equal(testBlockedReason({ ...ok, tuning: undefined }), null, 'connection-only commands do not need the feature');
  assert.equal(testBlockedReason(ok, 'mechanism'), initFirstText('mechanism'));
  assert.match(initFirstText('drive'), /"Kinetic Drive Tuning"/);
  assert.match(initFirstText('mechanism'), /"Kinetic Mechanism Tuning"/);
});

test('keys: Esc stops; Space and other keys are not mapped', () => {
  assert.equal(testKeyAction('Escape'), 'stop');
  assert.equal(testKeyAction('Esc'), 'stop');
  assert.equal(testKeyAction(' '), null);
  assert.equal(testKeyAction('Spacebar'), null);
  assert.equal(testKeyAction('Space'), null);
  assert.equal(testKeyAction('Enter'), null);
  assert.equal(testKeyAction('s'), null);
});

test('faultTitle names every fault kind and falls back for unknown ones', () => {
  for (const k of ['brownout', 'overCurrent', 'stall', 'hubUnresponsive', 'hubReset', 'noBattery']) {
    assert.ok(faultTitle(k).length > 5, k);
    assert.notEqual(faultTitle(k), faultTitle('somethingNew'));
  }
});

// ------------------------------------------------------------------------------------------------ heartbeat

test('heartbeat: starts with testStart, every TEST_HEARTBEAT_MS, and stops when the test ends', async () => {
  const { clock, tr, s } = setup();
  assert.ok(TEST_HEARTBEAT_MS * 2 <= TEST_HEARTBEAT_TIMEOUT_MS);
  await s.start(SPEC);
  assert.equal(tr.sent[0].t, 'testStart');
  assert.deepEqual(tr.sent[0].target, DRIVE);
  assert.equal(tr.of('testHeartbeat').length, 1, 'one heartbeat right away');
  clock.advance(1000);
  assert.equal(tr.of('testHeartbeat').length, 1 + 1000 / TEST_HEARTBEAT_MS, 'one every 100 ms');
  // gaps between heartbeats never exceed the cadence
  s.handleMessage(progress('running'));
  assert.equal(s.getState().phase, 'running');
  s.handleMessage(result(true, { message: 'Done.', values: { kV: 0.012 } }));
  assert.equal(s.getState().phase, 'done');
  const n = tr.of('testHeartbeat').length;
  clock.advance(1000);
  assert.equal(tr.of('testHeartbeat').length, n, 'no heartbeat after the test ended');
  assert.equal(clock.pending(), 0, 'no timers left');
});

test('heartbeat carries held: true for a hold-to-run test and false for others', async () => {
  const a = setup();
  await a.s.start(SPEC, { holdToRun: true });
  a.clock.advance(TEST_HEARTBEAT_MS);
  assert.ok(a.tr.of('testHeartbeat').every((m) => m.held === true));
  const b = setup();
  await b.s.start({ ...SPEC, test: 'PUSH_FORWARD' });
  b.clock.advance(TEST_HEARTBEAT_MS);
  assert.ok(b.tr.of('testHeartbeat').every((m) => m.held === false));
});

test('competition mode: no command is sent, and start, apply, rebuild, and Clear are refused', async () => {
  const { clock, tr, s } = setup({ competition: true });
  await assert.rejects(s.start(SPEC), { message: BLOCKED_COMPETITION });
  await assert.rejects(s.apply(VT, 0.5), { message: BLOCKED_COMPETITION });
  await assert.rejects(s.read(VT), { message: BLOCKED_COMPETITION });
  await assert.rejects(s.rebuild('com.example.Drive#create'), { message: BLOCKED_COMPETITION });
  await assert.rejects(s.clearFault(), { message: BLOCKED_COMPETITION });
  s.stop();
  clock.advance(1000);
  assert.deepEqual(tr.sent, [], 'nothing reaches the robot');
  assert.equal(s.getState().error, BLOCKED_COMPETITION);
  assert.equal(s.startBlockedReason('drive'), BLOCKED_COMPETITION);
});

test('competition mode turning on mid-test: the heartbeat stops and the session ends', async () => {
  const { clock, tr, s } = setup();
  await s.start(SPEC, { holdToRun: true });
  s.handleMessage(progress('running'));
  tr.facts.competition = true;
  s.connectionLost('Competition mode turned on, so the test stopped.');
  const n = tr.sent.length;
  clock.advance(1000);
  assert.equal(tr.sent.length, n);
  assert.equal(s.getState().phase, 'stopped');
  assert.equal(s.getState().held, false);
  assert.match(s.getState().stopReason, /Competition mode/);
  assert.equal(isDriveTestActive(s.getState()), false);
});

test('start refused by the robot: back to idle with the reason, heartbeat stopped', async () => {
  const { clock, tr, s } = setup();
  tr.answers.testStart = { ok: false, error: 'No IMU named "imu".' };
  await assert.rejects(s.start(SPEC), { message: 'No IMU named "imu".' });
  assert.equal(s.getState().phase, 'idle');
  assert.equal(s.getState().error, 'No IMU named "imu".');
  assert.equal(testStatusText(s.getState()).detail, 'No IMU named "imu".');
  const n = tr.of('testHeartbeat').length;
  clock.advance(500);
  assert.equal(tr.of('testHeartbeat').length, n);
});

test('a target kind the robot does not accept now is refused locally', async () => {
  const { tr, s } = setup({ tuning: ['drive'] });
  await assert.rejects(s.start({ ...SPEC, target: MECH }), { message: initFirstText('mechanism') });
  assert.equal(tr.sent.length, 0);
});

// ------------------------------------------------------------------------------------------------ STOP and hold-to-run

test('release stops a hold-to-run test: held false heartbeat, then testStop with the reason', async () => {
  const { clock, tr, s } = setup();
  await s.start(SPEC, { holdToRun: true });
  s.handleMessage(progress('running'));
  assert.equal(s.getState().held, true);
  s.release();
  const hb = tr.of('testHeartbeat');
  assert.equal(hb[hb.length - 1].held, false, 'the robot hears the release at once');
  const stops = tr.of('testStop');
  assert.equal(stops.length, 1);
  assert.equal(stops[0].reason, STOP_REASON_RELEASED);
  assert.equal(s.getState().phase, 'stopping');
  assert.equal(testStatusText(s.getState()).word, 'Stopping');
  // pressing again while stopping does not restart anything
  s.setHeld(true);
  assert.equal(s.getState().held, false);
  s.handleMessage(progress('stopped', { message: 'Released.' }));
  assert.equal(s.getState().phase, 'stopped');
  assert.equal(s.getState().stopReason, STOP_REASON_RELEASED);
  clock.advance(1000);
  assert.equal(tr.of('testStop').length, 1);
});

test('release does not stop a test that is not hold-to-run', async () => {
  const { tr, s } = setup();
  await s.start({ ...SPEC, test: 'PUSH_FORWARD' });
  s.setHeld(true);
  s.release();
  assert.equal(tr.of('testStop').length, 0);
  assert.equal(s.getState().phase, 'starting');
});

test('STOP is always sent, even with no test running here', async () => {
  const { tr, s } = setup();
  s.stop();
  assert.deepEqual(tr.of('testStop'), [{ t: 'testStop', reason: STOP_REASON_BUTTON }]);
  assert.equal(s.getState().phase, 'idle');
});

test('STOP while running: heartbeat continues until the robot reports the end (or the settle time passes)', async () => {
  const { clock, tr, s } = setup();
  await s.start(SPEC);
  s.handleMessage(progress('running'));
  s.stop();
  assert.equal(s.getState().phase, 'stopping');
  // a late "running" progress does not undo the stop
  s.handleMessage(progress('running', { elapsedS: 2 }));
  assert.equal(s.getState().phase, 'stopping');
  const n = tr.of('testHeartbeat').length;
  clock.advance(TEST_HEARTBEAT_MS * 3);
  assert.ok(tr.of('testHeartbeat').length > n);
  clock.advance(STOP_SETTLE_MS);
  assert.equal(s.getState().phase, 'stopped');
  assert.equal(s.getState().stopReason, STOP_REASON_BUTTON);
  const m = tr.of('testHeartbeat').length;
  clock.advance(1000);
  assert.equal(tr.of('testHeartbeat').length, m);
});

test('connection lost ends the test locally and fails pending applies', async () => {
  const { s } = setup();
  await s.start(SPEC);
  const p = s.apply(VT, 0.4);
  s.connectionLost('Connection lost: the robot stopped the test.');
  await assert.rejects(p, /Connection lost/);
  assert.equal(s.getState().phase, 'stopped');
  assert.equal(s.getState().applies.kV.pending, false);
});

// ------------------------------------------------------------------------------------------------ samples

const chunk = (seq, rows, extra = {}) => ({ t: 'testSamples', seq, rows, ...extra });

test('samples: in-order chunks are acknowledged and reassembled', async () => {
  const { tr, s } = setup();
  await s.start(SPEC);
  s.handleMessage(chunk(0, [[0, 0.1], [0.02, 0.12]], { columns: ['t', 'power'] }));
  s.handleMessage(chunk(1, [[0.04, 0.14]]));
  s.handleMessage(chunk(2, [[0.06, 0.16]]));
  assert.deepEqual(tr.of('testAck').map((m) => m.seq), [0, 1, 2]);
  assert.deepEqual(tr.of('testResend'), []);
  const got = s.getSamples();
  assert.deepEqual(got.columns, ['t', 'power']);
  assert.equal(got.rows.length, 4);
  assert.deepEqual(got.rows[3], [0.06, 0.16]);
  assert.equal(got.complete, true);
  assert.equal(s.getState().samples.acked, 2);
  assert.equal(s.getState().samples.rows, 4);
  assert.equal(s.getSamples(), got, 'cached until the samples change');
});

test('samples: a missing chunk is asked for again, acked once it arrives, and rows stay in order', async () => {
  const { clock, tr, s } = setup();
  await s.start(SPEC);
  s.handleMessage(chunk(0, [[0, 1]], { columns: ['t', 'x'] }));
  s.handleMessage(chunk(2, [[2, 3]]));
  s.handleMessage(chunk(3, [[3, 4]]));
  assert.deepEqual(tr.of('testResend'), [{ t: 'testResend', seqs: [1] }], 'asked once for the gap');
  assert.deepEqual(tr.of('testAck').map((m) => m.seq), [0], 'no ack past the gap');
  assert.deepEqual(s.getState().samples.missing, [1]);
  assert.equal(s.getSamples().complete, false);
  // not answered yet: asked again after the retry time
  clock.advance(RESEND_RETRY_MS);
  assert.equal(tr.of('testResend').length, 2);
  s.handleMessage(chunk(1, [[1, 2]]));
  assert.deepEqual(tr.of('testAck').map((m) => m.seq), [0, 3], 'one ack covers the filled gap and what followed');
  assert.deepEqual(s.getState().samples.missing, []);
  const got = s.getSamples();
  assert.deepEqual(got.rows.map((r) => r[0]), [0, 1, 2, 3]);
  assert.equal(got.complete, true);
  const n = tr.of('testResend').length;
  clock.advance(RESEND_RETRY_MS * 4);
  assert.equal(tr.of('testResend').length, n, 'no more asks once complete');
});

test('samples: joining a long test late, or coming back after a long gap, still gets every later chunk', async () => {
  for (const first of [[], [0]]) {
    const { clock, tr, s } = setup();
    await s.start(SPEC);
    for (const q of first) s.handleMessage(chunk(q, [[q]], { columns: ['t'] }));
    for (let q = 50_000; q < 50_005; q++) s.handleMessage(chunk(q, [[q]]));
    assert.deepEqual(s.getSamples().rows.map((r) => r[0]), [...first, 50_000, 50_001, 50_002, 50_003, 50_004]);
    assert.equal(s.getSamples().complete, false, 'the gap is not hidden');
    assert.equal(tr.of('testAck').at(-1).seq, 50_004, 'the robot can let go of them');
    assert.deepEqual(tr.of('testResend'), [], 'the robot no longer has the chunks of the gap');
    // a small gap after it is asked for as always, and a number the robot cannot count to changes nothing
    s.handleMessage(chunk(50_006, [[50_006]]));
    for (const wild of [2 ** 31, 1e15, 1e308]) s.handleMessage(chunk(wild, [[-1]]));
    assert.deepEqual(tr.of('testResend').at(-1).seqs, [50_005]);
    s.handleMessage(chunk(50_005, [[50_005]]));
    assert.equal(tr.of('testAck').at(-1).seq, 50_006);
    assert.equal(s.getSamples().rows.length, first.length + 7);
    // the next test starts clean
    s.handleMessage(result(true));
    await s.start(SPEC);
    s.handleMessage(chunk(0, [[0]], { columns: ['t'] }));
    assert.equal(s.getSamples().complete, true);
    clock.advance(RESEND_RETRY_MS);
  }
});

test('samples: a recycled chunk ("samples lost") is reported and acknowledged past', async () => {
  const { tr, s } = setup();
  await s.start(SPEC);
  s.handleMessage(chunk(0, [[0]], { columns: ['t'] }));
  s.handleMessage(chunk(2, [[2]]));
  s.handleMessage(chunk(1, [], { error: 'samples lost' }));
  assert.deepEqual(s.getState().samples.lost, [1]);
  assert.deepEqual(s.getState().samples.missing, []);
  assert.deepEqual(tr.of('testAck').map((m) => m.seq), [0, 2]);
  const got = s.getSamples();
  assert.equal(got.complete, false);
  assert.deepEqual(got.lost, [1]);
  assert.deepEqual(got.rows, [[0], [2]]);
});

test('samples: a chunk never sent again counts as lost after RESEND_MAX_TRIES asks', async () => {
  const { clock, tr, s } = setup();
  await s.start(SPEC);
  s.handleMessage(chunk(0, [[0]], { columns: ['t'] }));
  s.handleMessage(chunk(2, [[2]]));
  clock.advance(RESEND_RETRY_MS * (RESEND_MAX_TRIES + 2));
  assert.equal(tr.of('testResend').length, RESEND_MAX_TRIES);
  assert.deepEqual(s.getState().samples.lost, [1]);
  assert.equal(s.getState().samples.acked, 2);
});

test('samples: a chunk given up on when the test ends is published as lost and acked past', async () => {
  const { clock, tr, s } = setup();
  await s.start(SPEC);
  s.handleMessage(chunk(0, [[0]], { columns: ['t'] }));
  s.handleMessage(chunk(2, [[2]]));
  // Asked for at once and twice more by the retry timer: RESEND_MAX_TRIES asks, still missing.
  clock.advance(RESEND_RETRY_MS * (RESEND_MAX_TRIES - 1));
  assert.equal(tr.of('testResend').length, RESEND_MAX_TRIES);
  assert.deepEqual(s.getState().samples.missing, [1]);
  const before = s.getState().samplesVersion;
  s.handleMessage(result(true));
  assert.deepEqual(s.getState().samples.lost, [1], 'the loss is published, not only recorded');
  assert.deepEqual(s.getState().samples.missing, []);
  assert.equal(s.getState().samples.acked, 2);
  assert.ok(s.getState().samplesVersion > before);
  assert.deepEqual(s.getSamples().lost, [1]);
});

test('samples: a repeated "samples lost" answer changes nothing', async () => {
  const { s } = setup();
  await s.start(SPEC);
  s.handleMessage(chunk(0, [[0]], { columns: ['t'] }));
  s.handleMessage(chunk(1, [], { error: 'samples lost' }));
  const v = s.getState().samplesVersion;
  s.handleMessage(chunk(1, [], { error: 'samples lost' }));
  s.handleMessage(chunk(0, [], { error: 'samples lost' }));
  assert.equal(s.getState().samplesVersion, v);
  assert.deepEqual(s.getSamples().rows, [[0]]);
});

test('samples: duplicates are ignored and a new start clears the previous stream', async () => {
  const { s } = setup();
  await s.start(SPEC);
  s.handleMessage(chunk(0, [[0]], { columns: ['t'] }));
  s.handleMessage(chunk(0, [[99]], { columns: ['t'] }));
  assert.deepEqual(s.getSamples().rows, [[0]]);
  s.handleMessage(result(true));
  await s.start(SPEC);
  assert.equal(s.getSamples().rows.length, 0);
  assert.equal(s.getState().samples.acked, -1);
});

// ------------------------------------------------------------------------------------------------ results, faults

test('a fault on progress latches; new tests are refused until Clear succeeds', async () => {
  const { tr, s } = setup();
  await s.start(SPEC);
  s.handleMessage(progress('fault', { fault: FAULT, message: FAULT.message }));
  assert.equal(s.getState().phase, 'fault');
  assert.deepEqual(s.getState().fault, FAULT);
  assert.equal(testStatusText(s.getState()).detail, FAULT.message);
  // a later result without a fault does not clear the latch
  s.handleMessage(result(false, { message: 'Stopped.' }));
  assert.deepEqual(s.getState().fault, FAULT);
  assert.equal(s.startBlockedReason('drive'), 'Clear the fault first.');
  await assert.rejects(s.start(SPEC), /Clear the fault/);
  tr.answers.testClearFault = { ok: false, error: 'Still below 7 V.' };
  await assert.rejects(s.clearFault(), /Still below 7 V/);
  assert.deepEqual(s.getState().fault, FAULT);
  tr.answers.testClearFault = {};
  await s.clearFault();
  assert.equal(s.getState().fault, null);
  assert.equal(tr.of('testClearFault').length, 2);
  await s.start(SPEC);
  assert.equal(s.getState().phase, 'starting');
});

test('a fault on a testResult latches too', async () => {
  const { s } = setup();
  await s.start(SPEC);
  s.handleMessage(result(false, { fault: FAULT }));
  assert.equal(s.getState().phase, 'fault');
  assert.equal(s.getState().stopReason, FAULT.message);
});

test('progress of another test only updates the fault mirror', async () => {
  const { s } = setup();
  await s.start(SPEC);
  s.handleMessage({ ...progress('running'), test: 'VMAX' });
  assert.equal(s.getState().phase, 'starting');
  s.handleMessage({ ...progress('done'), target: { kind: 'drive', group: 'rr1' } });
  assert.equal(s.getState().phase, 'starting');
});

test('done keeps the result and values; reset goes back to idle', async () => {
  const { s } = setup();
  await s.start(SPEC);
  s.handleMessage(progress('running', { values: { trial: 2 }, message: 'Ramping' }));
  assert.equal(testStatusText(s.getState()).detail, 'Ramping');
  assert.equal(testStatusText(s.getState()).elapsed, '1.0 s', 'elapsed is kept out of the announced detail');
  s.handleMessage(result(true, { values: { kV: 0.0123, kS: 0.05 }, message: 'Fit ready.' }));
  assert.equal(s.getState().phase, 'done');
  assert.equal(s.getState().result.values.kV, 0.0123);
  assert.equal(s.getState().stopReason, null);
  assert.equal(testStatusText(s.getState()).word, 'Finished');
  s.reset();
  assert.equal(s.getState().phase, 'idle');
  assert.equal(s.getState().result, null);
});

test('a finished test leaves no question of the robot on screen: the last prompt goes with the run', async () => {
  const prompt = 'press A to keep the result, X to run again, or B to discard it';
  for (const end of [progress('done'), result(true, { values: {} })]) {
    const { s } = setup();
    await s.start(SPEC);
    s.handleMessage(progress('running', { message: prompt }));
    assert.equal(testStatusText(s.getState()).detail, prompt);
    s.handleMessage(end);
    assert.equal(testStatusText(s.getState()).word, 'Finished');
    assert.equal(testStatusText(s.getState()).detail, '');
  }
});

// ------------------------------------------------------------------------------------------------ apply, read, rebuild

test('apply: resolves with the robot\'s testResult apply answer and records it', async () => {
  const { tr, s } = setup();
  const p = s.apply(VT, 0.0125);
  assert.deepEqual(tr.of('testApply')[0], { t: 'testApply', target: VT, value: 0.0125 });
  assert.equal(s.getState().applies.kV.pending, true);
  const answer = { target: VT, before: 0.012, after: 0.0125, readBack: 0.0125, applies: 'immediate', error: null };
  s.handleMessage({ t: 'testResult', test: null, target: DRIVE, ok: true, apply: answer });
  assert.deepEqual(await p, answer);
  const e = s.getState().applies.kV;
  assert.equal(e.pending, false);
  assert.equal(e.op, 'apply');
  assert.equal(e.value, 0.0125);
  assert.deepEqual(e.result, answer);
  assert.equal(e.error, null);
});

test('read: sends testRead; a robot refusal rejects and is recorded', async () => {
  const { tr, s } = setup();
  tr.answers.testRead = { ok: false, error: 'No field kV in com.example.Tuning.' };
  await assert.rejects(s.read(VT), /No field kV/);
  assert.equal(tr.of('testRead').length, 1);
  assert.equal(s.getState().applies.kV.error, 'No field kV in com.example.Tuning.');
});

test('apply: no answer within APPLY_TIMEOUT_MS rejects', async () => {
  const { clock, s } = setup();
  const p = s.apply(VT, 0.3);
  await flush();
  clock.advance(APPLY_TIMEOUT_MS);
  await assert.rejects(p, /did not confirm this value, so it may or may not have arrived\. To stop the robot, press STOP/);
  assert.equal(s.getState().applies.kV.pending, false);
});

test('rebuild: refused while a test runs; sent otherwise', async () => {
  const { tr, s } = setup();
  await s.start(SPEC);
  await assert.rejects(s.rebuild('com.example.Drive#create'), /Stop the test/);
  assert.equal(tr.of('testRebuild').length, 0);
  s.handleMessage(result(true));
  await s.rebuild('com.example.Drive#create');
  assert.deepEqual(tr.of('testRebuild'), [{ t: 'testRebuild', factory: 'com.example.Drive#create' }]);
  assert.equal(s.getState().rebuilding, false);
  tr.answers.testRebuild = { ok: false, error: 'Constructor threw.' };
  await assert.rejects(s.rebuild('com.example.Drive#create'), /Constructor threw/);
  assert.equal(s.getState().error, 'Constructor threw.');
});

test('isDriveTestActive: only while a drive test is starting, running, or stopping', async () => {
  const { s } = setup();
  assert.equal(isDriveTestActive(s.getState()), false);
  await s.start(SPEC);
  assert.equal(isDriveTestActive(s.getState()), true);
  s.handleMessage(result(true));
  assert.equal(isDriveTestActive(s.getState()), false);
  await s.start({ ...SPEC, test: 'NUDGE', target: MECH });
  assert.equal(isDriveTestActive(s.getState()), false, 'mechanism tests do not set driveTuningActive');
});

test('subscribe sees every change; dispose stops all timers', async () => {
  const { clock, s } = setup();
  const seen = [];
  s.subscribe((st) => seen.push(st.phase));
  await s.start(SPEC);
  s.handleMessage(progress('running'));
  assert.deepEqual(seen.slice(0, 2), ['starting', 'running']);
  s.dispose();
  assert.equal(clock.pending(), 0);
});

// ------------------------------------------------------------------------------------------------ latched runs

test('latch: held stays true until the end; setHeld(false) and release() do nothing while latched', async () => {
  const { clock, tr, s } = setup();
  await s.start(SPEC, { holdToRun: true, latch: true });
  s.handleMessage(progress('running'));
  assert.equal(s.getState().latched, true);
  s.release();
  s.setHeld(false);
  clock.advance(1000);
  assert.equal(s.getState().held, true);
  assert.equal(tr.of('testStop').length, 0, 'release never stops a latched run');
  assert.ok(tr.of('testHeartbeat').every((m) => m.held === true), 'every heartbeat says held');
  s.stop('Stopped with a key.');
  assert.equal(tr.of('testStop')[0].reason, 'Stopped with a key.');
  assert.equal(s.getState().held, false);
  s.handleMessage(result(false, { message: 'Stopped.' }));
  assert.equal(s.getState().latched, false, 'the latch ends with the run');
  assert.equal(s.getState().stopReason, 'Stopped with a key.');
});

test('latch: a refused start clears it; a later hold-to-run start without latch releases as before', async () => {
  const { tr, s } = setup();
  tr.answers.testStart = { ok: false, error: 'Refused.' };
  await assert.rejects(s.start(SPEC, { holdToRun: true, latch: true }), /Refused/);
  assert.equal(s.getState().latched, false);
  delete tr.answers.testStart;
  await s.start(SPEC, { holdToRun: true });
  assert.equal(s.getState().latched, false);
  s.release();
  assert.equal(tr.of('testStop').length, 1, 'hold path unchanged');
});

test('latch: the connection dropping ends the run and the latch', async () => {
  const { s } = setup();
  await s.start(SPEC, { holdToRun: true, latch: true });
  s.connectionLost('Connection lost: the robot stopped the test.');
  assert.equal(s.getState().phase, 'stopped');
  assert.equal(s.getState().latched, false);
  assert.equal(s.getState().held, false);
});
