// Unit tests for the frozen-position watchdog and the stalled-stream stop (app/src/tuning/frozenPose.ts;
// SOLO-TESTING-SPEC §2.5): the encoder rule (team-follower runs, whose p columns are NaN), the power rule, the 0.75 s
// window with 0.5 in and 2°, heading or integrated gz counting as motion on turn tests, the no-pose rule only for tests
// that need a pose, ramp arming after the first motion (no trip with kS 0.45), DIRECTIONS exempt, the stalled stream
// after 1 s, and "unguarded" when the encoder and power columns are NaN.  Synthetic DriveTests.Proc rows at 50 Hz;
// no team's names.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFrozenPoseWatch } from '../../src/tuning/frozenPose.ts';
import { STOP_REASON_FROZEN_POSE, STOP_REASON_NO_POSE, STOP_REASON_STREAM } from '../../src/tuning/runModel.ts';

const COLUMNS = ['t', 'phase', 'p0', 'p1', 'p2', 'p3', 'vbatt', 'x', 'y', 'h', 'vx', 'vy', 'w', 'pos0', 'pos1', 'pos2', 'pos3', 'gx', 'gy', 'gz'];
const N = NaN;

/** One row from a sample function f(t) -> {p, x, y, h, pos, gz}. */
function row(t, s) {
  const p = s.p ?? N;
  const pos = s.pos ?? N;
  return [t, 1, p, p, p, p, 12.5, s.x ?? 0, s.y ?? 0, s.h ?? 0, 0, 0, 0, pos, pos, pos, pos, 0, 0, s.gz ?? N];
}

/** Feeds rows at 50 Hz up to `seconds` in chunks of 5 (as the robot sends them); returns {reason, at} of the first stop. */
function run(watch, f, seconds) {
  const rows = [];
  for (let i = 0; i <= seconds * 50; i++) {
    const t = i / 50;
    rows.push(row(t, f(t)));
    if (rows.length % 5 === 0) {
      const why = watch.push(COLUMNS, rows, t);
      if (why) return { reason: why, at: t };
    }
  }
  return { reason: null, at: null };
}

test('encoder rule: wheels turn (team follower, p NaN) while the pose stays still: stop after about 0.75 s', () => {
  const w = createFrozenPoseWatch({ needsPose: true });
  const r = run(w, (t) => ({ pos: t * 1000 }), 3);
  assert.equal(r.reason, STOP_REASON_FROZEN_POSE);
  assert.ok(r.at >= 0.75 && r.at <= 0.9, `tripped at ${r.at}`);
  assert.equal(w.guard(), 'encoder');
  // the same wheels with the pose following: no stop
  const ok = createFrozenPoseWatch({ needsPose: true });
  assert.equal(run(ok, (t) => ({ pos: t * 1000, x: t * 20 }), 3).reason, null);
});

test('encoder rule: inches per tick counts a small encoder change as motion', () => {
  // 100 ticks per 0.75 s is under MOVED_TICKS (200) but 5 in with 0.05 in per tick
  const w = createFrozenPoseWatch({ needsPose: true, inPerTick: 0.05 });
  assert.equal(run(w, (t) => ({ pos: (t * 100) / 0.75 }), 2).reason, STOP_REASON_FROZEN_POSE);
  const plain = createFrozenPoseWatch({ needsPose: true });
  assert.equal(run(plain, (t) => ({ pos: (t * 100) / 0.75 }), 2).reason, null);
});

test('power rule (no encoders): |p| >= 0.3 for 0.75 s with the pose still stops; below 0.3 or moving does not', () => {
  const w = createFrozenPoseWatch({ needsPose: true });
  const r = run(w, () => ({ p: 0.5 }), 3);
  assert.equal(r.reason, STOP_REASON_FROZEN_POSE);
  assert.ok(r.at >= 0.75 && r.at <= 0.9, `tripped at ${r.at}`);
  assert.equal(w.guard(), 'power');
  assert.equal(run(createFrozenPoseWatch({ needsPose: true }), () => ({ p: 0.25 }), 3).reason, null);
  assert.equal(run(createFrozenPoseWatch({ needsPose: true }), () => ({ p: -0.6 }), 3).reason, STOP_REASON_FROZEN_POSE, 'reverse power counts');
  assert.equal(run(createFrozenPoseWatch({ needsPose: true }), (t) => ({ p: 0.5, y: t * 10 }), 3).reason, null);
});

test('thresholds: 0.5 in and 2 degrees over the 0.75 s window', () => {
  const inPer = (inches) => (t) => ({ p: 0.5, x: (t / 0.75) * inches });
  assert.equal(run(createFrozenPoseWatch({}), inPer(0.4), 3).reason, STOP_REASON_FROZEN_POSE, '0.4 in is not motion');
  assert.equal(run(createFrozenPoseWatch({}), inPer(0.6), 3).reason, null, '0.6 in is motion');
  const degPer = (deg) => (t) => ({ p: 0.5, h: ((t / 0.75) * deg * Math.PI) / 180 });
  assert.equal(run(createFrozenPoseWatch({}), degPer(1.5), 3).reason, STOP_REASON_FROZEN_POSE);
  assert.equal(run(createFrozenPoseWatch({}), degPer(2.5), 3).reason, null, 'a turn test turning in place is motion');
});

test('turn tests: with h NaN the integrated gz counts as motion', () => {
  const turning = createFrozenPoseWatch({ needsPose: false });
  assert.equal(run(turning, () => ({ p: 0.5, h: N, gz: 0.5 }), 3).reason, null);
  const stuck = createFrozenPoseWatch({ needsPose: false });
  assert.equal(run(stuck, () => ({ p: 0.5, h: N, gz: 0 }), 3).reason, STOP_REASON_FROZEN_POSE);
});

test('no-pose rule: only when the test needs a pose, and only while it drives', () => {
  const noPose = (t) => ({ pos: t * 1000, x: N, y: N });
  assert.equal(run(createFrozenPoseWatch({ needsPose: true }), noPose, 3).reason, STOP_REASON_NO_POSE);
  assert.equal(run(createFrozenPoseWatch({ needsPose: false }), (t) => ({ pos: t * 1000, x: N, y: N, h: N, gz: N }), 3).reason, null, 'IMU, DIRECTIONS, RAMP_ANGULAR');
  assert.equal(run(createFrozenPoseWatch({ needsPose: true }), () => ({ x: N, y: N }), 3).reason, null, 'not driving: wheels still, no power');
});

test('ramps: the power rule arms only after the pose first moves (kS 0.45 sits still at 0.3 and above)', () => {
  // power rises 0.1 per second; the robot breaks free at 0.45
  const ramp = (t) => {
    const p = 0.1 * t;
    const moving = Math.max(0, t - 4.5);
    return { p, x: moving * moving * 10 };
  };
  assert.equal(run(createFrozenPoseWatch({ needsPose: true }), ramp, 8).reason, STOP_REASON_FROZEN_POSE, 'unarmed it would trip');
  assert.equal(run(createFrozenPoseWatch({ needsPose: true, armAfterMotion: true }), ramp, 8).reason, null, 'armed after motion: no trip');
  // after it moved, a frozen localizer still trips
  const frozenLater = (t) => ({ p: 0.1 * t, x: t < 5 ? Math.max(0, t - 4.5) * 4 : 2 });
  assert.equal(run(createFrozenPoseWatch({ needsPose: true, armAfterMotion: true }), frozenLater, 9).reason, STOP_REASON_FROZEN_POSE);
});

test('exempt (DIRECTIONS, hand tests, band-view mechanism runs): no pose rule, the stalled stream still stops', () => {
  const w = createFrozenPoseWatch({ exempt: true });
  assert.equal(run(w, (t) => ({ pos: t * 1000, p: 0.6 }), 3).reason, null);
  assert.equal(w.guard(), 'exempt');
  assert.equal(w.tick(3.5), null);
  assert.equal(w.tick(4.0), STOP_REASON_STREAM);
});

test('stalled stream: after the first rows, 1 s without new rows stops; before any row it waits', () => {
  const w = createFrozenPoseWatch({ needsPose: true });
  assert.equal(w.tick(10), null, 'no rows yet: nothing to judge');
  const rows = [row(0, { x: 0 }), row(0.02, { x: 0 })];
  assert.equal(w.push(COLUMNS, rows, 1.0), null);
  assert.equal(w.tick(1.9), null);
  rows.push(row(0.04, { x: 0 }));
  assert.equal(w.push(COLUMNS, rows, 1.95), null, 'new rows reset the timer');
  assert.equal(w.tick(2.9), null);
  assert.equal(w.tick(2.95), STOP_REASON_STREAM);
  assert.equal(w.push(COLUMNS, rows, 3), STOP_REASON_STREAM, 'a stop sticks');
});

test('unguarded: encoder and power columns NaN (a team follower with no Kinetic drive encoders)', () => {
  const w = createFrozenPoseWatch({ needsPose: true });
  assert.equal(w.guard(), 'pending');
  assert.equal(run(w, () => ({}), 2).reason, null);
  assert.equal(w.guard(), 'none');
});

test('a chunk asked for again lands among rows already read: older rows are skipped, no false trip', () => {
  const w = createFrozenPoseWatch({ needsPose: true });
  // a robot driving straight with its pose following; chunk 2 (rows 5..9) arrives last
  const all = [];
  for (let i = 0; i < 100; i++) all.push(row(i / 50, { pos: i * 20, x: i * 0.4 }));
  const late = all.slice(5, 10);
  const early = [...all.slice(0, 5), ...all.slice(10)];
  assert.equal(w.push(COLUMNS, early, 2), null);
  // the late chunk is inserted in order, so every row after it shifts by five
  assert.equal(w.push(COLUMNS, [...all.slice(0, 5), ...late, ...all.slice(10), ...late.map((r) => [...r])], 2.1), null);
});
