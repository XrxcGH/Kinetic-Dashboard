// Practice match enforcement tests (practice-real plan, decision 1): Kinetic sends only STOP (an Autonomous OpMode
// still running when AUTO ends, and the OpMode running at 0:00), never in competition mode or for an aborted match or
// after a long sleep; it marks an OpMode running or the robot moving in the transition (after the grace second), and an
// OpMode still running 2 s after 0:00, each once per match; and it reads nothing while the link is not allowed.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NO_SEASON_TIMING, seasonTiming, validateSeason } from '../../shared/season.ts';
import * as E from '../../src/practice/enforcement.ts';

const BIOBUZZ = seasonTiming(validateSeason(JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'))).pack);
const T0 = 100_000;
const at = (s) => T0 + s * 1000;
const clock = (over = {}) => ({ status: 'running', matchId: 'm1', startLt: T0, endLt: null, aborted: false, timing: BIOBUZZ, ...over });
const robot = (over = {}) => ({ allowed: true, known: true, lost: false, opMode: null, state: null, flavor: undefined, pose: null, ts: null, ageMs: null, ...over });
const auto = (state = 'RUNNING') => robot({ opMode: 'Left auto', state, flavor: 'AUTONOMOUS' });
const drive = (pose = null) => robot({ opMode: 'Drive', state: 'RUNNING', flavor: 'TELEOP', pose });

/** Runs the guard over a list of [seconds, clockOverride, robot] and returns the actions' codes with their times. */
function run(steps, g = E.freshGuard()) {
  const out = [];
  for (const [s, c, r] of steps) {
    const step = E.guardStep(g, clock(c), at(s), r);
    g = step.state;
    for (const a of step.actions) out.push(`${s}:${a.kind}:${a.code}`);
  }
  return { out, g };
}

test('the link: connected, live, and competition mode off', () => {
  assert.equal(E.linkAllowed({ status: 'connected', source: 'live', competitionLocal: false }), true);
  assert.equal(E.linkAllowed({ status: 'connected', source: 'live', competitionLocal: true }), false);
  assert.equal(E.linkAllowed({ status: 'connected', source: 'replay', competitionLocal: false }), false);
  assert.equal(E.linkAllowed({ status: 'disconnected', source: 'live', competitionLocal: false }), false);
});

test('STOP an Autonomous OpMode still running when AUTO ends (once), not a TeleOp one', () => {
  const r = run([
    [29.9, {}, auto()],
    [30.05, {}, auto()],
    [30.2, {}, auto()],
  ]);
  assert.deepEqual(r.out, ['30.05:stop:stopAuto']);
  const step = E.guardStep(E.freshGuard(), clock(), at(30.1), auto());
  assert.equal(step.actions[0].opMode, 'Left auto');
  assert.equal(step.actions[0].label, 'Kinetic sent STOP: Left auto was still running when AUTO ended');
  assert.deepEqual(run([[30.1, {}, drive()]]).out, [], 'a TeleOp OpMode at the end of AUTO is not stopped (it is marked in the transition)');
  assert.deepEqual(run([[30.1, {}, auto('INIT')]]).out, [], 'an OpMode in INIT is not running');
  assert.deepEqual(run([[40, {}, auto()]]).out, [], 'a guard that wakes up 10 s late sends nothing old');
});

test('season None: AUTO ends at 0:30 straight into TELEOP', () => {
  const r = run([[30.1, { timing: NO_SEASON_TIMING }, auto()]]);
  assert.deepEqual(r.out, ['30.1:stop:stopAuto']);
  assert.equal(E.autoEndS(NO_SEASON_TIMING), 30);
});

test('hands off: a running OpMode and movement in the transition, after the grace second, once each', () => {
  const r = run([
    [30.1, {}, robot({ pose: [0, 0, 0] })],
    [30.5, {}, drive([0, 0, 0])],
    [31.0, {}, drive([0, 0, 0])],
    [32, {}, drive([0.5, 0, 0])],
    [33, {}, drive([2, 0.5, 0])],
    [34, {}, drive([9, 0, 0])],
    [38.2, {}, drive([20, 0, 0])],
  ]);
  // 30.5: still in the grace second; 31.0: Drive runs (baseline [0,0,0]); 33: 2.06 in from the baseline.
  assert.deepEqual(r.out, ['31:note:transitionOpMode', '33:note:transitionMove']);
  const turn = run([
    [31.2, {}, robot({ pose: [0, 0, 0] })],
    [32, {}, robot({ pose: [0, 0, (10 * Math.PI) / 180] })],
  ]);
  assert.deepEqual(turn.out, ['32:note:transitionMove']);
  const step = E.guardStep(E.freshGuard(), clock(), at(32), robot({ pose: [0, 0, (10 * Math.PI) / 180] }));
  assert.deepEqual(step.actions, [], 'the first pose after the grace is the baseline');
  assert.equal(E.guardStep(turn.g, clock(), at(33), drive()).actions[0].label, 'Drive was running during the transition (hands off)');
  assert.equal(E.moved(E.poseChange([0, 0, 0], [0.9, 0, 0.05])), false, 'odometry noise does not count');
  assert.deepEqual(E.poseChange([0, 0, Math.PI - 0.01], [0, 0, -Math.PI + 0.01]).degrees.toFixed(2), '1.15', 'the heading wraps');
});

test('0:00: STOP the running OpMode, then mark it if it still runs 2 s later', () => {
  const end = { status: 'ended', endLt: at(158) };
  const r = run([
    [157.9, {}, drive()],
    [158.1, end, drive()],
    [159, end, drive()],
    [160.2, end, drive()],
    [161, end, drive()],
  ]);
  assert.deepEqual(r.out, ['158.1:stop:stopEnd', '160.2:note:afterEnd']);
  assert.equal(E.guardBusy(r.g, clock(end)), false, 'done for this match');
  const quiet = run([
    [158.1, end, drive()],
    [160.2, end, robot()],
  ]);
  assert.deepEqual(quiet.out, ['158.1:stop:stopEnd'], 'stopped in time: no mark');
  assert.deepEqual(run([[158.1, end, robot()]]).out, [], 'nothing running at 0:00: no STOP');
  assert.deepEqual(run([[170, end, drive()]]).out, [], 'a match that ended long ago sends nothing');
});

test('an aborted match sends nothing; competition mode reads and sends nothing', () => {
  const aborted = { status: 'ended', endLt: at(50), aborted: true };
  assert.deepEqual(run([[50.1, aborted, drive()]]).out, []);
  const off = { ...auto(), allowed: false };
  assert.deepEqual(
    run([
      [30.1, {}, off],
      [33, {}, { ...drive([9, 9, 0]), allowed: false }],
      [158.1, { status: 'ended', endLt: at(158) }, { ...drive(), allowed: false }],
    ]).out,
    [],
  );
  const endOff = { status: 'ended', endLt: at(158) };
  const offEnd = run([
    [158.1, endOff, { ...drive(), allowed: false }],
    [170, endOff, { ...drive(), allowed: false }],
  ]);
  assert.deepEqual(offEnd.out, []);
  assert.equal(E.guardBusy(offEnd.g, clock(endOff)), false, 'past the STOP window with no link: the runtime stops ticking');
  assert.equal(E.autoInitName({ ...auto('INIT'), allowed: false }), null, 'Setup is not ticked from the robot either');
  assert.equal(E.autoInitName(auto('INIT')), 'Left auto');
  assert.equal(E.autoInitName(robot({ opMode: 'Drive', state: 'INIT', flavor: 'TELEOP' })), null);
  assert.equal(E.runningOpMode(robot({ opMode: '$Stop$Robot$', state: 'RUNNING' })), null, "the SDK's idle OpMode");
});

test('a new match starts a fresh guard; ready sends nothing', () => {
  const first = run([[30.1, {}, auto()]]);
  const next = E.guardStep(first.g, clock({ matchId: 'm2' }), at(30.2), auto());
  assert.equal(next.state.matchId, 'm2');
  assert.equal(next.actions.length, 1);
  assert.deepEqual(E.guardStep(E.freshGuard(), clock({ status: 'ready', matchId: null, startLt: null }), at(1), auto()).actions, []);
  assert.equal(E.guardBusy(E.freshGuard('m1'), clock()), true);
});
