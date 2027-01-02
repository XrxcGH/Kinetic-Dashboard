// One-person timed tools: the Vision accuracy test's "Record in 5 s" and its steady-pose
// record rule, the 4 default marks in floor words, the Color tuner's "Freeze in 3 s", the OpMode runner's "Start in 5 s"
// (offered only with `countdownSec`, the STOP at 0 forced on, every run view stop sends OpMode STOP, nothing sent
// before 0), the shot session's Distances list and Made and Missed, and the Vision Tools card at the top of the page.
// The pages are React, so their pure helpers are bundled with esbuild (tests/fix19/bundle.mjs) into an OS temp folder;
// the wiring is checked in the source.  A fake clock runs the countdowns.  Fixtures are generic; no team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createCountdown, isCountdownCancelKey } from '../../src/tuning/countdown.ts';
import {
  CANCELLED_TEXT,
  STOP_REASON_BLUR,
  STOP_REASON_CLICK,
  STOP_REASON_GAMEPAD,
  STOP_REASON_HIDDEN,
  STOP_REASON_KEY,
  STOP_REASON_LEFT,
  legendText,
} from '../../src/tuning/runModel.ts';
import { DEFAULT_ANGLES_DEG, DEFAULT_DISTANCES_IN, buildMarks } from '../../src/tuning/visionAccuracy.ts';
import { GENERIC_RESULTS } from '../../shared/season.ts';
import { bundle, read } from '../fix19/bundle.mjs';

let ACC;
let CT;
let OPM;
let SHOT;
let cleanup;

before(async () => {
  const b = await bundle('solo-timed', [
    `export * as acc from './src/pages/vision/accuracyFlow.ts';`,
    `export * as ct from './src/pages/vision/useFreezeCountdown.ts';`,
    `export * as opm from './src/components/OpModeRunner.tsx';`,
    `export * as shotDistances from './src/pages/shooter/shotDistances.ts';`,
    `export * as shotRating from './src/pages/shooter/shotRating.ts';`,
  ]);
  ({ acc: ACC, ct: CT, opm: OPM } = b.mod);
  SHOT = { ...b.mod.shotDistances, ...b.mod.shotRating };
  cleanup = b.cleanup;
});

after(() => cleanup?.());

function fakeClock() {
  let now = 0;
  let id = 1;
  const timers = new Map();
  return {
    now: () => now,
    wall: () => now,
    setTimeout(fn, ms) {
      timers.set(id, { at: now + ms, fn });
      return id++;
    },
    clearTimeout(h) {
      timers.delete(h);
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [k, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [k, t];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
    },
  };
}

/** A countdown of `seconds` whose onFire records what the tool would do at 0. */
function countdownOf(seconds) {
  const clock = fakeClock();
  const cd = createCountdown(clock);
  const fired = [];
  cd.start({ seconds, gate: () => null, onFire: () => fired.push('fire') });
  return { clock, cd, fired };
}

// ------------------------------------------------------------------------------------------------ Vision: accuracy test

/** Readings every 100 ms from `t0` to `t1` (ms) with the pose `at(t)` (null = no valid pose). */
function readings(t0, t1, at) {
  const out = [];
  for (let t = t0; t <= t1; t += 100) out.push({ t, pose: at(t) });
  return out;
}

test('the steady-pose rule: 1 s of readings that all have a pose and stay inside the band', () => {
  const rule = ACC.steadyRuleFor(48);
  assert.equal(rule.windowMs, 1000);
  assert.equal(rule.windowMs, ACC.STEADY_MS);
  const still = readings(0, 1200, (t) => [10 + 0.1 * Math.sin(t), 20 - 0.1 * Math.cos(t), 1.0 + 0.001 * Math.sin(t)]);
  assert.equal(ACC.steadyPose(still, 1200, rule), true, 'small noise is still');
  assert.equal(ACC.steadyPose(still.filter((o) => o.t >= 700), 1200, rule), false, 'half a second is not enough');
  assert.equal(ACC.steadyPose([], 1200, rule), false);
  const hidden = still.map((o) => (o.t === 900 ? { ...o, pose: null } : o));
  assert.equal(ACC.steadyPose(hidden, 1200, rule), false, 'a reading with no pose (a person in front of the camera) is not steady');
  const walking = readings(0, 1200, (t) => [10 + t / 300, 20, 1.0]);
  assert.equal(ACC.steadyPose(walking, 1200, rule), false, 'x moved 3 in or more');
  const turning = readings(0, 1200, (t) => [10, 20, 1.0 + ((5 * Math.PI) / 180) * (t / 1200)]);
  assert.equal(ACC.steadyPose(turning, 1200, rule), false, 'the heading turned 5 degrees');
  // a heading near +-180 degrees that wraps is not a jump
  const wrap = readings(0, 1200, (t) => [10, 20, t % 200 === 0 ? Math.PI - 0.005 : -Math.PI + 0.005]);
  assert.equal(ACC.steadyPose(wrap, 1200, rule), true, 'a wrap at 180 degrees is still');
  // it becomes steady once the motion stops for a full second
  const settles = readings(0, 3000, (t) => (t < 1500 ? [10 + t / 100, 20, 1] : [25, 20, 1]));
  assert.equal(ACC.steadyPose(settles, 2000, rule), false);
  assert.equal(ACC.steadyPose(settles, 2600, rule), true);
});

test('the steady band grows with the distance (motion, not the noise the test measures), and old readings are dropped', () => {
  const near = ACC.steadyRuleFor(24);
  const far = ACC.steadyRuleFor(96);
  assert.equal(near.moveIn, 1, 'at least 1 in');
  assert.ok(far.moveIn > near.moveIn);
  const noisyFar = readings(0, 1200, (t) => [60 + (t % 200 === 0 ? 1.2 : -1.2), 0, 0]);
  assert.equal(ACC.steadyPose(noisyFar, 1200, near), false);
  assert.equal(ACC.steadyPose(noisyFar, 1200, far), true);
  const kept = ACC.trimObs(readings(0, 5000, () => [0, 0, 0]), 5000, near);
  assert.ok(kept.every((o) => o.t >= 5000 - near.windowMs - near.periodMs));
  assert.ok(kept.length >= 11 && kept.length <= 12);
});

test('4 marks by default (2 distances x 2 angles); More marks adds the rest', () => {
  assert.equal(ACC.FEW_DISTANCES_IN.length, 2);
  assert.ok(ACC.FEW_DISTANCES_IN.every((d) => DEFAULT_DISTANCES_IN.includes(d)));
  assert.ok(Math.max(...ACC.FEW_DISTANCES_IN) > Math.min(...ACC.FEW_DISTANCES_IN), 'near and far');
  assert.equal(DEFAULT_ANGLES_DEG.length, 2);
  const tag = { id: 7, x: 0, y: 72, yawDeg: -90 };
  assert.equal(buildMarks(tag, ACC.FEW_DISTANCES_IN, DEFAULT_ANGLES_DEG).length, 4);
  assert.equal(ACC.isAllDistances(ACC.FEW_DISTANCES_IN), false);
  assert.equal(ACC.isAllDistances([...DEFAULT_DISTANCES_IN].reverse()), true);
  assert.equal(ACC.isFewDistances([...ACC.FEW_DISTANCES_IN].reverse()), true);
  assert.equal(ACC.isFewDistances([30, 60]), false, 'a list of your own: More marks would replace it, so it is off');
  const src = read('src/pages/vision/AccuracyTest.tsx');
  assert.match(src, /useState\(FEW_DISTANCES_IN\.join\(', '\)\)/, 'the dialog starts with the few distances');
  assert.match(src, /setDistText\(\(allDistances \? FEW_DISTANCES_IN : DEFAULT_DISTANCES_IN\)\.join\(', '\)\)/, 'More marks switches to every distance');
  assert.match(src, /> More marks\r?\n/);
  // the audit seed fills the marks the dialog shows (now the 4 default ones)
  assert.match(read('src/pages/vision/accuracyAuditSeed.dev.ts'), /frames: seedFrames/);
});

test('marks read in floor words; x and y stay under Details', () => {
  assert.equal(ACC.markFloorWords({ distanceIn: 48, angleDeg: 0 }, 12), '48 in straight out from tag 12, facing it');
  assert.equal(ACC.markFloorWords({ distanceIn: 24, angleDeg: 30 }, 3), "24 in out from tag 3, 30° to the tag's left, facing it");
  assert.equal(ACC.markFloorWords({ distanceIn: 72, angleDeg: -30 }, 3), "72 in out from tag 3, 30° to the tag's right, facing it");
  const src = read('src/pages/vision/AccuracyTest.tsx');
  assert.match(src, /\{markFloorWords\(m, tag\.id\)\}/);
  assert.match(src, /\{details && <th scope="col">Place at \(in\)<\/th>\}/);
  assert.match(src, /\{details && <th scope="col">Heading<\/th>\}/);
});

test('Ready starts "Record in 5 s", then waits for a steady pose before it records', () => {
  assert.equal(ACC.RECORD_COUNTDOWN_S, 5);
  assert.equal(ACC.RECORD_INSTRUCTION, "Step out of the camera's view.");
  const src = read('src/pages/vision/AccuracyTest.tsx');
  assert.match(src, /import \{ useCountdown \} from '\.\.\/\.\.\/tuning\/useCountdown';/);
  assert.match(src, /seconds: RECORD_COUNTDOWN_S,/);
  assert.match(src, /startFlow\(m, /, 'the button starts the flow, not a recording');
  assert.equal(ACC.recordLabel(false), 'Record in 5 s');
  assert.equal(ACC.recordLabel(true), 'Record again in 5 s');
  assert.match(src, /aria-label=\{`\$\{recordLabel\(!!stats\[m\.id\]\)\}: /, 'the accessible name starts with the visible label');
  assert.doesNotMatch(src + read('src/pages/vision/AccuracyResults.tsx'), /markLabel\(/, 'marks have one name, in floor words');
  // too few frames: the same mark is selected again, so the highlighted button records it
  const short = src.slice(src.indexOf('if (samples < MIN_SAMPLES) {'), src.indexOf('if (samples < MIN_SAMPLES) {') + 400);
  assert.match(short, /setSelected\(again\)/);
  assert.match(short, /endFlow\('fault', /);
  // the reason stays beside the marks after the view closes; the dialog under the run view is inert
  assert.match(src, /\{lastNote && !flow && \(/);
  assert.match(src, /backdrop\.setAttribute\('inert', ''\);/);
  assert.match(src, /if \(end !== 'cancelled'\) playCue\(/);
  // the recording starts only in the settling tick, after steadyPose
  const tick = src.slice(src.indexOf('flowTick.current = (r: LiveReading)'), src.indexOf('flowRecorded.current = '));
  assert.ok(tick.indexOf('steadyPose(') > 0 && tick.indexOf('steadyPose(') < tick.indexOf('rec.current = {'));
  assert.equal((src.match(/rec\.current = \{ markId/g) ?? []).length, 1, 'one place starts a recording');
  assert.match(src, /STEADY_LIMIT_MS/);
  // it chimes when done and selects the next mark; Esc stops the wait or the recording instead of closing the dialog
  assert.match(src, /playCue\(end === 'done' \? 'done'/);
  assert.match(src, /if \(next\) setSelected\(list\.indexOf\(next\)\);/);
  assert.match(src, /if \(isEscKey\(e\.key\)\) stopFlow\(\);/);
  assert.match(src, /onClose=\{closeDialog\}/);
  // nothing in the countdown's gate talks to the robot
  const gate = src.slice(src.indexOf('function flowGate('), src.indexOf('function startFlow('));
  assert.doesNotMatch(gate, /\b(set|tune|opMode|send)\(/);
});

// ------------------------------------------------------------------------------------------------ Vision: color tuner

test('Color tuner: "Freeze in 3 s" freezes the picture at 0, and Esc cancels the countdown', () => {
  assert.equal(CT.FREEZE_COUNTDOWN_S, 3);
  const src = read('src/pages/vision/ColorTuner.tsx');
  const hook = read('src/pages/vision/useFreezeCountdown.ts');
  assert.match(hook, /seconds: FREEZE_COUNTDOWN_S,/);
  assert.match(src, /Freeze in \{FREEZE_COUNTDOWN_S\} s/);
  const onFire = hook.slice(hook.indexOf('onFire: () => {', hook.indexOf('seconds: FREEZE_COUNTDOWN_S')));
  assert.ok(onFire.indexOf('setFrozen(true)') > 0 && onFire.indexOf('setFrozen(true)') < 120, 'onFire freezes');
  assert.match(src, /onClose=\{closeDialog\}/, 'Esc cancels the countdown, not the dialog');
  assert.match(src, /\{freeze\.view && \(\s*<RunOverlay\s*mode="band"/, 'a band, so the picture stays in view while the person aims');
  // the countdown hook's cancel rule: Esc cancels; at 0 it fires once; a canceled one never fires
  assert.equal(isCountdownCancelKey({ key: 'Escape' }), true);
  const a = countdownOf(CT.FREEZE_COUNTDOWN_S);
  a.clock.advance(2999);
  assert.deepEqual(a.fired, []);
  a.clock.advance(1);
  assert.deepEqual(a.fired, ['fire']);
  const b = countdownOf(CT.FREEZE_COUNTDOWN_S);
  b.clock.advance(1500);
  assert.equal(b.cd.cancel(CANCELLED_TEXT), true);
  b.clock.advance(5000);
  assert.deepEqual(b.fired, []);
});

// ------------------------------------------------------------------------------------------------ OpMode runner

test('OpMode runner: "Start in 5 s" is offered only with countdownSec, and it forces the STOP at 0', () => {
  assert.equal(OPM.TIMED_START_S, 5);
  assert.equal(OPM.timedStartOffered(undefined), false, 'a TeleOp runner has no countdownSec');
  assert.equal(OPM.timedStartOffered(null), false);
  assert.equal(OPM.timedStartOffered(0), false);
  assert.equal(OPM.timedStartOffered(30), true);
  assert.equal(OPM.effectiveStopAtZero(true), true, 'forced on for a timed run');
  assert.equal(OPM.effectiveStopAtZero(false), false, 'otherwise the app-wide auto-stop sends it (robot/autoStop.ts)');
  const src = read('src/components/OpModeRunner.tsx');
  assert.match(src, /const offered = timedStartOffered\(countdownSec\);/);
  assert.match(src, /\{offered && \(\s*<details className="sp-details"[^\n]*>\s*<summary>More<\/summary>/, 'under More, only when offered');
  assert.match(src, /usePersistentState<boolean>\(storageKey \+ '\.more', false\)/, 'More remembers whether it is open');
  // like a test card's first start: the Practice stop drill first, and off while "Require holding the button" is on
  assert.match(src, /getRunSettings\(\)\.requireHold \|\| !practicedThisSession\(\)\) return;/);
  assert.match(src, /\{!practiced && <PracticeStop compact \/>\}/);
  assert.match(src, /runSettings\.requireHold \? \(/);
  assert.match(src, /Start in \{TIMED_START_S\} s/);
  assert.match(src, /checked=\{timedLive \|\| autoStopOn\} disabled=\{timedLive\}/, 'shows checked and disabled during the run');
  assert.match(src, /if \(remaining === 0 && stopNow && !stopSent\.current\)/);
});

test('OpMode runner: nothing is sent before 0, and every run view stop sends OpMode STOP', () => {
  const a = countdownOf(OPM.TIMED_START_S);
  a.clock.advance(4999);
  assert.deepEqual(a.fired, [], 'no START before 0');
  a.clock.advance(1);
  assert.deepEqual(a.fired, ['fire']);
  const b = countdownOf(OPM.TIMED_START_S);
  b.clock.advance(2000);
  // any key cancels the countdown (a modifier alone does not)
  assert.equal(isCountdownCancelKey({ key: 'a' }), true);
  assert.equal(isCountdownCancelKey({ key: 'Shift' }), false);
  b.cd.cancel(CANCELLED_TEXT);
  b.clock.advance(10000);
  assert.deepEqual(b.fired, [], 'a canceled countdown never sends START');

  assert.equal(OPM.opModeStopReason({ via: 'key', key: 'Escape' }), OPM.OPMODE_STOP_ESC);
  assert.equal(OPM.opModeStopReason({ via: 'key', key: ' ' }), STOP_REASON_KEY);
  assert.equal(OPM.opModeStopReason({ via: 'click', onStop: false }), STOP_REASON_CLICK);
  assert.equal(OPM.opModeStopReason({ via: 'click', onStop: true }), OPM.OPMODE_STOP_BUTTON);
  assert.equal(OPM.opModeStopReason({ via: 'blur' }), STOP_REASON_BLUR);
  assert.equal(OPM.opModeStopReason({ via: 'hidden' }), STOP_REASON_HIDDEN);
  assert.equal(OPM.opModeStopReason({ via: 'leave' }), STOP_REASON_LEFT);
  assert.equal(OPM.opModeStopReason({ via: 'gamepad', x: true }), STOP_REASON_GAMEPAD);
  assert.equal(OPM.opModeStopReason({ via: 'connection' }), OPM.OPMODE_STOP_CONNECTION);
  assert.equal(OPM.timedViewState({ phase: 'counting' }), 'counting');
  assert.equal(OPM.timedViewState({ phase: 'starting' }), 'running');
  assert.equal(OPM.timedViewState({ phase: 'ended', end: 'stopped' }), 'stopped');
  assert.equal(legendText('opmode', false), 'To stop: any key, a click, or STOP. If it does not stop, press STOP on the Driver Station. If that fails, turn off the robot\'s main power switch if you can reach it safely.');

  const src = read('src/components/OpModeRunner.tsx');
  assert.match(src, /useCancelInputs\(timedLive, \(i\) => stopTimed\(opModeStopReason\(i\), i\.via === 'key' && i\.repeat\)\);/, 'every input stops the run');
  const stop = src.slice(src.indexOf('const stopTimed = '), src.indexOf('// Every stop input'));
  assert.match(stop, /sendTimedStop\(\);/, 'a stop sends OpMode STOP');
  assert.doesNotMatch(stop, /t\.stopReason\) return;/, 'every later stop input sends it again (only the first reason is kept)');
  const send = src.slice(src.indexOf('const sendTimedStop = '), src.indexOf('const sendTimedStop = ') + 700);
  assert.match(send, /void act\('stop', undefined, auto && t \? \{ name: t\.name, ts: t\.ts \} : undefined\)\.then\(\(ok\) => \{/, 'only a STOP nobody pressed names its run');
  assert.match(send, /setStopFailed\(!ok\)/, 'an unconfirmed STOP is shown');
  assert.equal(OPM.OPMODE_STOP_FAILED, 'The robot did not confirm STOP. Press STOP on the Driver Station.');
  // a lost connection never reads as "Stopped", and STOP is sent again on reconnect while that OpMode runs
  assert.match(src, /if \(live && !connected\) \{\s*\/\/[^\n]*\n\s*oweStop\(t\.name, t\.ts \?\? null, false\);\s*endTimed\('fault', OPMODE_CONNECTION_LOST\);/);
  // a failed START response sends STOP unless the run already counts as running
  assert.match(src, /if \(ok \|\| timedRef\.current\?\.phase !== 'starting'\) return;\s*void act\('stop', undefined, \{ name \}\);\s*oweStop\(name, null, true\);\s*endTimed\('fault', OPMODE_START_FAILED\);/);
  // a backup to the robot clock
  assert.match(src, /\(countdownSec \+ TIMED_BACKUP_S\) \* 1000/);
  // a canceled countdown plays no second cue, and the reason stays under the runner after the view closes
  assert.match(src, /if \(end !== 'cancelled'\) playCue\(/);
  assert.match(src, /\{lastEnd && !timed && \(/);
  assert.match(src, /onInputAfterFire: \(i\) => stopTimed\(opModeStopReason\(i\), /, 'a stop pressed at 0 is not lost');
  assert.match(src, /if \(!stopInFlight\.current\?\.pressed\) void sendStop\(\);\s*oweStop\(t\.name, t\.ts \?\? null, true\);/, 'unmount sends STOP (once: tests/solo/stopTimedRuns.test.mjs)');
  assert.match(src, /legend="opmode"/);
  // In the runner, START goes out from two places only: the START button and the countdown's onFire
  const runner = src.slice(src.indexOf('export function OpModeRunner('), src.indexOf('export function OpModeQuick('));
  assert.equal((runner.match(/act\('start', (inInit|name)\)/g) ?? []).length, 2);
  const fire = src.slice(src.indexOf('onFire: () => {', src.indexOf('seconds: TIMED_START_S')));
  assert.ok(fire.indexOf("act('start', name)") > 0 && fire.indexOf("act('start', name)") < 400, 'START is sent in onFire, at 0');
});

// ------------------------------------------------------------------------------------------------ Shooter: shot session

test('shot session: the Distances list parses once, pre-fills each row, and Next distance advances it', () => {
  assert.deepEqual(SHOT.parseDistances('36, 48, 60'), { values: [36, 48, 60], problems: [] });
  assert.deepEqual(SHOT.parseDistances('36 48;48'), { values: [36, 48], problems: [] }, 'no repeats');
  assert.deepEqual(SHOT.parseDistances(''), { values: [], problems: [] }, 'optional');
  const bad = SHOT.parseDistances('36, far, -2, 999');
  assert.deepEqual(bad.values, [36]);
  assert.equal(bad.problems.length, 3);
  assert.match(bad.problems[0], /"far" is not a number\./);
  assert.equal(SHOT.nextDistanceIndex(3, 0), 1);
  assert.equal(SHOT.nextDistanceIndex(3, 2), 0, 'back to the first after the last');
  assert.equal(SHOT.nextDistanceIndex(0, 4), 0);
  assert.equal(SHOT.distanceIndex(2, 5), 1, 'kept inside a shorter list');
  assert.equal(SHOT.currentDistance([36, 48, 60], 1), 48);
  assert.equal(SHOT.currentDistance([], 0), null);
  const src = read('src/pages/shooter/ShotSession.tsx');
  assert.match(src, /tapedIn: nowDist,/, 'Record shot pre-fills the current distance');
  assert.match(read('src/pages/shooter/useLaunchRows.ts'), /tapedIn: dist,/, 'a launch row pre-fills it too');
  assert.match(read('src/pages/shooter/ShotDistanceStrip.tsx'), /Next distance/);
  assert.match(src, /const autoRows = autoPref \?\? launchTopics !== '';/, 'launch rows default on when the robot has a launch count');
});

test('shot session: Made and Missed rate the oldest shot with no result; M and N work outside fields', () => {
  const shots = [
    { id: 1, result: 'score' },
    { id: 2, result: '' },
    { id: 3, result: '', pending: true },
  ];
  assert.equal(SHOT.rateTarget(shots).id, 2);
  assert.equal(SHOT.rateTarget([{ id: 1, result: 'miss' }]), null);
  const g = SHOT.madeMissedWords(GENERIC_RESULTS);
  assert.equal(g.made.id, 'score');
  assert.equal(g.missed.id, 'miss');
  const pack = [
    { id: 'in', label: 'In', symbol: '✓', tone: 'ok', hit: true },
    { id: 'short', label: 'Short', symbol: '↓', tone: 'warn', hit: false },
    { id: 'wide', label: 'Wide', symbol: '✕', tone: 'err', hit: false },
  ];
  assert.equal(SHOT.madeMissedWords(pack).missed.id, 'wide', 'the word marked as an error');
  assert.equal(SHOT.madeMissedWords([pack[0]]).missed, null);
  assert.equal(SHOT.shotKeyAction({ key: 'm' }, false), 'made');
  assert.equal(SHOT.shotKeyAction({ key: 'N' }, false), 'missed');
  assert.equal(SHOT.shotKeyAction({ key: 'm' }, true), null, 'never in a field');
  assert.equal(SHOT.shotKeyAction({ key: 'm', ctrlKey: true }, false), null);
  assert.equal(SHOT.shotKeyAction({ key: 'n', repeat: true }, false), null);
  assert.equal(SHOT.shotKeyAction({ key: 'x' }, false), null);
  const src = read('src/pages/shooter/ShotSession.tsx');
  const buttons = read('src/pages/shooter/ShotRateButtons.tsx');
  assert.match(buttons, /Made \(M\)/);
  assert.match(buttons, /Missed \(N\)/);
  assert.match(src, /shotKeyAction\(e, isTextTarget\(e\.target\)\)/);
  assert.match(src, /document\.querySelector\('\[aria-modal="true"\], \[data-run-overlay\]'\)\) return;/, 'not behind a dialog or a run view');
});

// ------------------------------------------------------------------------------------------------ Vision page

test('the Vision Tools card sits at the top of the page and keeps its audit markup', () => {
  const src = read('src/pages/VisionPage.tsx');
  const tools = src.indexOf('<ToolsCard />');
  assert.ok(tools > 0);
  assert.ok(tools < src.indexOf('{layout.state && ('), 'above the state panel');
  assert.ok(tools < src.indexOf('{cards.map('), 'above the cards');
  assert.equal((src.match(/<ToolsCard \/>/g) ?? []).length, 1);
  assert.match(src, /<PanelCard icon="list" title="Tools" className="vp-card">/, 'section[aria-label="Tools"]');
  assert.match(src, /<li key=\{t\.id\} className="vp-tool">\s*<button type="button" className="btn"/);
});
