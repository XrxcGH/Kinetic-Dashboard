// Practice clock tests (7b S5, PRACTICE-MATCH-SPEC §4.6 and §7): the phase sequence and durations from the season
// timing (the shipped BIOBUZZ pack, the DECODE and Ultimate Goal test packs, and "None"), cue times, the field-style
// display, Follow-the-robot start, the TELEOP OpMode mark, abort (no pause), the marks the clock writes (and the phase
// bands they make), and the audit jump. Times are local ms on the recorder's clock; every expected value is worked out
// from the pack in the comment next to it.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NO_SEASON_TIMING, seasonTiming, validateSeason } from '../../shared/season.ts';
import * as C from '../../src/practice/clock.ts';
import { phaseBands } from '../../src/robot/events.ts';
import { decodePack, ultimateGoalPack } from './packs.mjs';

function load(raw) {
  const v = validateSeason(raw);
  assert.deepEqual(v.errors, []);
  return v.pack;
}
const BIOBUZZ = seasonTiming(load(JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'))));
const DECODE = seasonTiming(load(decodePack()));
const UG = seasonTiming(load(ultimateGoalPack()));
const NONE = NO_SEASON_TIMING;

const T0 = 10_000; // the start, local ms
const at = (s) => T0 + s * 1000;
const start = (timing, source = 'manual') => C.startClock(C.readyClock(timing), timing, T0, { source, matchId: 'practice-test' });
const brief = (events) => events.map((e) => (e.type === 'phase' ? `phase:${e.period.id}@${(e.lt - T0) / 1000}` : e.type === 'cue' ? `cue:${e.cue.id}@${(e.lt - T0) / 1000}` : e.type === 'end' ? `end${e.aborted ? ':aborted' : ''}@${(e.lt - T0) / 1000}` : e.type === 'start' ? `start:${e.source}` : `${e.type}`));

test('BIOBUZZ: AUTO 30 s, transition 8 s, TELEOP 120 s, cues at 1:00 and 0:20 left, end at 158 s', () => {
  // Periods from the pack: AUTO 0..30, Transition 30..38, TELEOP 38..158. Cues count down inside TELEOP:
  // FLOWER unlock at 158 - 60 = 98 s, Final 20 seconds at 158 - 20 = 138 s.
  let { state, events } = start(BIOBUZZ);
  assert.deepEqual(brief(events), ['start:manual', 'phase:auto@0']);
  assert.equal(state.status, 'running');
  assert.equal(state.periodIndex, 0);

  const step = (s) => {
    const r = C.advanceClock(state, at(s));
    state = r.state;
    return brief(r.events);
  };
  assert.deepEqual(step(29.999), []);
  assert.deepEqual(step(30), ['phase:transition@30']);
  assert.deepEqual(step(30), [], 'the same time twice gives nothing new');
  assert.deepEqual(step(37.9), []);
  assert.deepEqual(step(38), ['phase:teleop@38']);
  assert.deepEqual(step(97.99), []);
  assert.deepEqual(step(98), ['cue:flowerUnlock@98']);
  assert.deepEqual(step(138.5), ['cue:final20@138'], 'a late tick still stamps the cue at its own time');
  assert.equal(state.status, 'running');
  assert.deepEqual(step(158), ['end@158']);
  assert.equal(state.status, 'ended');
  assert.equal(state.endLt, at(158));
  assert.deepEqual(step(200), [], 'nothing after the end');
});

test('one late tick returns every event since the last one, in time order', () => {
  const s0 = start(BIOBUZZ).state;
  const r = C.advanceClock(s0, at(1000));
  assert.deepEqual(brief(r.events), ['phase:transition@30', 'phase:teleop@38', 'cue:flowerUnlock@98', 'cue:final20@138', 'end@158']);
  assert.ok(r.events.every((e, i) => i === 0 || e.lt >= r.events[i - 1].lt));
});

test('"None": AUTO 30 s straight into TELEOP 120 s, "Endgame" at 0:20 left (130 s)', () => {
  const { state } = start(NONE);
  const r = C.advanceClock(state, at(150));
  assert.deepEqual(brief(r.events), ['phase:teleop@30', 'cue:endgame@130', 'end@150']);
});

test('other seasons: DECODE and Ultimate Goal periods drive the clock the same way', () => {
  // Each test pack: its periods in order, ending at its total length.
  for (const timing of [DECODE, UG]) {
    const r = C.advanceClock(start(timing).state, at(timing.totalS + 1));
    const phases = r.events.filter((e) => e.type === 'phase').map((e) => e.period.id);
    assert.deepEqual(phases, timing.periods.slice(1).map((p) => p.id));
    const end = r.events.at(-1);
    assert.equal(end.type, 'end');
    assert.equal(end.lt, at(timing.totalS));
    for (const cue of timing.cues) assert.ok(r.events.some((e) => e.type === 'cue' && e.cue.id === cue.id && e.lt === at(cue.atS)), cue.id);
  }
});

test('the display counts down in field style and always names the phase', () => {
  const ready = C.readyClock(BIOBUZZ);
  let v = C.clockView(ready, BIOBUZZ, at(5));
  assert.equal(v.phase, 'ready');
  assert.equal(v.clockText, '2:30', 'AUTO + TELEOP without the transition');
  assert.equal(v.statusText, 'Ready');

  const s = start(BIOBUZZ).state;
  v = C.clockView(s, BIOBUZZ, at(0));
  assert.equal(v.clockText, '2:30');
  assert.equal(v.phase, 'auto');
  assert.equal(v.phaseLabel, 'AUTO');
  v = C.clockView(s, BIOBUZZ, at(0.4));
  assert.equal(v.clockText, '2:30', 'a match clock shows 2:30 until a full second has passed');
  v = C.clockView(s, BIOBUZZ, at(29.5));
  assert.equal(v.clockText, '2:01');
  v = C.clockView(s, BIOBUZZ, at(30));
  assert.equal(v.phase, 'transition');
  assert.equal(v.clockText, '0:08');
  assert.equal(v.handsOff, true);
  assert.equal(v.statusText, 'Transition · Hands off');
  v = C.clockView(s, BIOBUZZ, at(37.5));
  assert.equal(v.clockText, '0:01');
  v = C.clockView(s, BIOBUZZ, at(38));
  assert.equal(v.phase, 'teleop');
  assert.equal(v.clockText, '2:00');
  assert.equal(v.statusText, 'TELEOP');
  assert.equal(v.nextCue.id, 'flowerUnlock');
  v = C.clockView(s, BIOBUZZ, at(100));
  assert.equal(v.statusText, 'TELEOP · FLOWER ownership unlocked');
  assert.equal(v.endgame, false);
  v = C.clockView(s, BIOBUZZ, at(140));
  assert.equal(v.clockText, '0:18');
  assert.equal(v.statusText, 'TELEOP · Final 20 seconds');
  assert.equal(v.endgame, true);
  assert.equal(v.nextCue, null);
  v = C.clockView(s, BIOBUZZ, at(158));
  assert.equal(v.phase, 'ended');
  assert.equal(v.clockText, '0:00');
  assert.equal(v.statusText, 'Match ended');
  assert.equal(v.progress, 1);

  // "None": 2:30 -> 2:00 through AUTO, then TELEOP 2:00 -> 0:00 with "Endgame" at 0:20.
  const n = start(NONE).state;
  assert.equal(C.clockView(n, NONE, at(0)).clockText, '2:30');
  assert.equal(C.clockView(n, NONE, at(30)).clockText, '2:00');
  assert.equal(C.clockView(n, NONE, at(131)).statusText, 'TeleOp · Endgame');
});

test('the ready display follows the timing it is given; a started match keeps its own', () => {
  const s = start(BIOBUZZ).state;
  assert.equal(C.clockView(C.readyClock(BIOBUZZ), NONE, at(0)).clockText, '2:30');
  assert.equal(C.clockView(s, NONE, at(30)).phase, 'transition', 'the match keeps the BIOBUZZ timing');
});

test('Follow the robot: an AUTONOMOUS OpMode entering RUNNING starts the match; nothing else does', () => {
  const ready = C.readyClock(BIOBUZZ);
  const opts = { follow: true, matchId: 'practice-follow' };
  let r = C.observeOpMode(ready, BIOBUZZ, { name: 'Drive', flavor: 'TELEOP', lt: T0 }, opts);
  assert.equal(r.state, ready, 'a TELEOP OpMode does not start a match');
  assert.deepEqual(r.events, []);
  r = C.observeOpMode(ready, BIOBUZZ, { name: 'Left auto', flavor: 'AUTONOMOUS', lt: T0 }, { ...opts, follow: false });
  assert.deepEqual(r.events, [], 'Follow the robot off (or competition mode): no start');
  r = C.observeOpMode(ready, BIOBUZZ, { name: 'Left auto', flavor: 'AUTONOMOUS', lt: T0, autoTransition: 'Drive' }, opts);
  assert.equal(r.state.status, 'running');
  assert.equal(r.state.source, 'robot');
  assert.equal(r.state.startLt, T0);
  assert.equal(r.state.autoOpMode, 'Left auto');
  assert.equal(r.state.autoTransition, 'Drive');
  assert.deepEqual(brief(r.events), ['start:robot', 'phase:auto@0']);
  assert.equal(r.events[0].opMode, 'Left auto');

  // A second AUTONOMOUS start while the match runs changes nothing: the clock is the authority.
  const again = C.observeOpMode(r.state, BIOBUZZ, { name: 'Left auto', flavor: 'AUTONOMOUS', lt: at(5) }, opts);
  assert.equal(again.state.startLt, T0);
  assert.deepEqual(again.events, []);
  // An ended match can be followed by a new one.
  const ended = C.advanceClock(r.state, at(200)).state;
  const next = C.observeOpMode(ended, BIOBUZZ, { name: 'Right auto', flavor: 'AUTONOMOUS', lt: at(300) }, opts);
  assert.equal(next.state.status, 'running');
  assert.equal(next.state.startLt, at(300));
});

test('a TELEOP OpMode start is a mark with how late it was; the clock never moves', () => {
  const s = start(BIOBUZZ).state;
  // TELEOP begins at 38 s; the OpMode starts at 39.4 s: 1.4 s late.
  const r = C.observeOpMode(s, BIOBUZZ, { name: 'Drive', flavor: 'TELEOP', lt: at(39.4) }, { follow: true, matchId: 'x' });
  assert.deepEqual(brief(r.events), ['phase:transition@30', 'phase:teleop@38', 'teleopOpMode']);
  const ev = r.events.at(-1);
  assert.equal(ev.delayS, 1.4);
  assert.equal(ev.label, 'TeleOp OpMode started 1.4 s after TELEOP began');
  assert.equal(r.state.startLt, T0, 'no clock shift');
  assert.equal(C.clockView(r.state, BIOBUZZ, at(39.4)).clockText, '1:59');
  // Only the first TELEOP start of a match is noted.
  const twice = C.observeOpMode(r.state, BIOBUZZ, { name: 'Drive', flavor: 'TELEOP', lt: at(50) }, { follow: true, matchId: 'x' });
  assert.deepEqual(twice.events, []);
  // Early (in the transition) and on time.
  const early = C.observeOpMode(s, BIOBUZZ, { name: 'Drive', flavor: 'TELEOP', lt: at(36) }, { follow: true, matchId: 'x' });
  assert.equal(early.events.at(-1).label, 'TeleOp OpMode started 2.0 s before TELEOP began');
  assert.equal(C.teleopOpModeLabel(0.01), 'TeleOp OpMode started with TELEOP');
  // "None" has no transition: TELEOP starts at 30 s.
  const n = C.observeOpMode(start(NONE).state, NONE, { name: 'Drive', flavor: 'TELEOP', lt: at(30.25) }, { follow: true, matchId: 'x' });
  assert.equal(n.events.at(-1).label, 'TeleOp OpMode started 0.3 s after TELEOP began');
});

test('abort ends the match early (the page confirms first); there is no pause', () => {
  const s = start(BIOBUZZ).state;
  const r = C.abortClock(s, at(45));
  assert.deepEqual(brief(r.events), ['phase:transition@30', 'phase:teleop@38', 'end:aborted@45']);
  assert.equal(r.state.status, 'ended');
  assert.equal(r.state.aborted, true);
  assert.equal(r.events.at(-1).matchS, 45);
  const v = C.clockView(r.state, BIOBUZZ, at(60));
  assert.equal(v.statusText, 'Match aborted');
  assert.equal(v.clockText, '0:00');
  assert.equal(v.matchS, 45, 'the view stops at the abort');
  // Nothing to abort when ready or ended; a running match ignores a second start.
  assert.deepEqual(C.abortClock(C.readyClock(BIOBUZZ), at(1)).events, []);
  assert.deepEqual(C.abortClock(r.state, at(50)).events, []);
  assert.deepEqual(C.startClock(s, BIOBUZZ, at(5), { source: 'manual', matchId: 'y' }).events, []);
  // An abort after the natural end is just the end.
  const late = C.abortClock(s, at(500));
  assert.equal(late.events.at(-1).aborted, false);
  assert.equal(late.events.filter((e) => e.type === 'end').length, 1);
  // No pause in a match (the field never pauses).
  assert.equal(Object.keys(C).some((k) => /pause/i.test(k)), false);
  // Reset goes back to Ready.
  assert.equal(C.resetClock(NONE).status, 'ready');
});

test('the marks: phase marks make the replay phase bands; cues are cue marks with the time left', () => {
  const s = C.observeOpMode(C.readyClock(BIOBUZZ), BIOBUZZ, { name: 'Left auto', flavor: 'AUTONOMOUS', lt: T0, autoTransition: 'Drive' }, { follow: true, matchId: 'm-1' });
  const all = [...s.events, ...C.advanceClock(s.state, at(200)).events];
  const marks = all.map((e) => ({ ...C.clockEventMark(e, s.state), t: (e.lt - T0) / 1000 }));
  assert.equal(marks[0].kind, 'practice');
  assert.equal(marks[0].label, 'Practice match started by Left auto');
  assert.deepEqual(marks[0].data, { matchId: 'm-1', source: 'robot', opMode: 'Left auto' });
  const cue = marks.find((m) => m.kind === 'cue' && m.data.cue === 'final20');
  assert.equal(cue.label, 'Final 20 seconds (0:20 left)');
  assert.equal(cue.data.remainingS, 20);
  const transition = marks.find((m) => m.data?.phase === 'transition');
  assert.equal(transition.label, 'Transition');
  assert.equal(transition.data.note, 'Hands off: transition. The robot queues Drive for TELEOP.');
  assert.equal(marks.at(-1).data.phase, 'ended');
  assert.equal(marks.at(-1).label, 'Match ended');
  const bands = phaseBands(marks, 200);
  assert.deepEqual(bands.map((b) => [b.phase, b.label, b.start, b.end, b.open]), [
    ['auto', 'AUTO', 0, 30, false],
    ['transition', 'Transition', 30, 38, false],
    ['teleop', 'TELEOP', 38, 158, false],
  ]);
  // Manual start and an abort.
  const m = C.startClock(C.readyClock(NONE), NONE, T0, { source: 'manual', matchId: 'm-2' });
  assert.equal(C.clockEventMark(m.events[0], m.state).label, 'Practice match started');
  const ab = C.abortClock(m.state, at(12));
  const abMark = C.clockEventMark(ab.events.at(-1), ab.state);
  assert.equal(abMark.label, 'Match aborted');
  assert.equal(abMark.data.phase, 'aborted');
  assert.equal(C.transitionNote({ autoTransition: null }), 'Hands off: transition.');
});

test('the audit jump puts the clock in a period with the time left and no events; periodAt names the period', () => {
  const j = C.jumpClock(C.readyClock(BIOBUZZ), BIOBUZZ, at(0), 'teleop', 20, 'audit');
  assert.equal(j.status, 'running');
  assert.equal(C.clockView(j, BIOBUZZ, at(0)).clockText, '0:20');
  assert.deepEqual([...j.firedCues], ['flowerUnlock', 'final20']);
  assert.deepEqual(brief(C.advanceClock(j, at(5)).events), [], 'cues before the jump do not fire again');
  assert.deepEqual(brief(C.advanceClock(j, at(20)).events), ['end@20'], 'the match ends 20 s after the jump');
  assert.equal(C.jumpClock(j, BIOBUZZ, at(0), 'nope', 5, 'x'), j);
  const tr = C.jumpClock(C.readyClock(BIOBUZZ), BIOBUZZ, at(0), 'transition', 3, 'audit');
  assert.equal(C.clockView(tr, BIOBUZZ, at(0)).clockText, '0:03');

  assert.equal(C.periodAt(BIOBUZZ, 0).id, 'auto');
  assert.equal(C.periodAt(BIOBUZZ, 30).id, 'transition');
  assert.equal(C.periodAt(BIOBUZZ, 38).id, 'teleop');
  assert.equal(C.periodAt(BIOBUZZ, 158).id, 'teleop');
  assert.equal(C.periodAt(BIOBUZZ, 158.1), null);
  assert.equal(C.periodAt(BIOBUZZ, -1), null);
});

test('helpers: match clock text and match ids', () => {
  assert.equal(C.formatMatchClock(150), '2:30');
  assert.equal(C.formatMatchClock(8), '0:08');
  assert.equal(C.formatMatchClock(-3), '0:00');
  assert.equal(C.practiceMatchId(new Date(2026, 11, 2, 9, 5, 7)), 'practice-20261202-090507');
});

test('Autonomous START marks: late after a manual start, early before "Go", and against "Go" with Follow the robot', () => {
  // A manual start at T0; the Autonomous OpMode starts 0.6 s later: a late START, marked once.
  const s = start(BIOBUZZ).state;
  const late = C.observeOpMode(s, BIOBUZZ, { name: 'Left auto', flavor: 'AUTONOMOUS', lt: at(0.6) }, { follow: false, matchId: 'x' });
  assert.equal(late.events.at(-1).type, 'autoOpMode');
  assert.equal(late.events.at(-1).label, 'Autonomous OpMode started 0.6 s after AUTO began');
  assert.deepEqual(late.state.autoStart, { name: 'Left auto', lt: at(0.6), delayS: 0.6 });
  assert.deepEqual(C.observeOpMode(late.state, BIOBUZZ, { name: 'Left auto', flavor: 'AUTONOMOUS', lt: at(5) }, { follow: false, matchId: 'x' }).events, [], 'the first START only');
  // Started 0.4 s before "Go" (the flow kept it): marked with the start, at its own time.
  const early = C.startClock(C.readyClock(BIOBUZZ), BIOBUZZ, T0, { source: 'manual', matchId: 'm', earlyAuto: { name: 'Left auto', lt: at(-0.4) } });
  const ev = early.events.find((e) => e.type === 'autoOpMode');
  assert.equal(ev.label, 'Autonomous OpMode started 0.4 s before AUTO began');
  assert.equal(ev.lt, at(-0.4));
  assert.equal(early.state.autoStart.delayS, -0.4);
  assert.equal(C.clockEventMark(ev, early.state).data.ref, 'auto');
  // Follow the robot after a countdown: the robot's START starts the clock and is marked against "Go".
  const follow = C.observeOpMode(C.readyClock(BIOBUZZ), BIOBUZZ, { name: 'Left auto', flavor: 'AUTONOMOUS', lt: at(0) }, { follow: true, matchId: 'f', goLt: at(-0.5) });
  assert.equal(follow.events.at(-1).label, 'Autonomous OpMode started 0.5 s after Go');
  assert.equal(follow.state.source, 'robot');
  // Follow the robot without a countdown: no START mark (the START is the start).
  const plain = C.observeOpMode(C.readyClock(BIOBUZZ), BIOBUZZ, { name: 'Left auto', flavor: 'AUTONOMOUS', lt: at(0) }, { follow: true, matchId: 'f' });
  assert.equal(plain.events.some((e) => e.type === 'autoOpMode'), false);
  assert.equal(plain.state.autoStart.name, 'Left auto');
  assert.equal(C.autoOpModeLabel(0.02), 'Autonomous OpMode started with AUTO');
  assert.equal(C.autoOpModeLabel(0, 'go'), 'Autonomous OpMode started with Go');
});

test("Kinetic's own marks: after the phase they belong to, also just after the end; none before a start", () => {
  const s = start(BIOBUZZ).state;
  const n = C.noteClock(s, at(30.2), 'stopAuto', 'Kinetic sent STOP: Left auto was still running when AUTO ended', { opMode: 'Left auto' });
  assert.deepEqual(brief(n.events), ['phase:transition@30', 'note']);
  const mark = C.clockEventMark(n.events.at(-1), n.state);
  assert.equal(mark.kind, 'practice');
  assert.deepEqual(mark.data, { matchId: 'practice-test', note: 'stopAuto', opMode: 'Left auto' });
  const ended = C.advanceClock(n.state, at(200)).state;
  assert.equal(ended.status, 'ended');
  assert.deepEqual(brief(C.noteClock(ended, at(160), 'afterEnd', 'Drive was still running 2 s after 0:00').events), ['note']);
  assert.deepEqual(C.noteClock(C.readyClock(BIOBUZZ), at(1), 'afterEnd', 'x').events, []);
});
