// One-person setup flows (§4.4 item 7 Phase B, §4.5 Phase B, §4.8 header): Drive Tuning Setup in
// one screen (the clear floor answer and laneDistanceFor, the names that need a fix, at most five decisions), Calibrate's
// automatic marks after 1.5 s of stillness and gamepad A (only during a live sweep, from a real pad), the Test Day starter
// wording and the next open step, Test Day's "Start in 5 s" for Autonomous OpModes only, and the Shooter header's OpModes
// menu that keeps STOP in view.  Pure modules run for real; the React wiring is checked in the source.  Fixtures are
// generic; no team's names.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../practice/seasonHooks.mjs';
import { TEST_INFO, spaceArea } from '../../src/pages/drivetuning/testPlan.ts';
import { PROFILES } from '../../src/tuning/drive/profiles/index.ts';
import {
  CLEAR_FLOOR_CHOICES,
  MIN_LANE_SHARE,
  blankSetup,
  hardwareCheck,
  laneDistanceFor,
  laneDistanceReason,
  namesToFix,
} from '../../src/pages/drivetuning/setupModel.ts';
import { STILL_MS, STILL_START, nextMark, padMarks, stillStep } from '../../src/pages/mechanisms/autoMark.ts';
import { autoPeriodOver, periodOverText, timedAutoState } from '../../src/pages/testday/timedAutoStart.ts';
import { headerActiveOpMode, menuLeft, quickRunNames } from '../../src/pages/shooter/quickRun.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

const { starterChecklist, mechanismBringUpChecklist } = await import('../../src/pages/testday/starter.ts');

// ------------------------------------------------------------------------------------------------ clear floor

test('the clear floor answers are 4, 6, and 8 ft', () => {
  assert.deepEqual([...CLEAR_FLOOR_CHOICES], [48, 72, 96]);
});

test('laneDistanceFor: every test and variant at 4, 6, and 8 ft is the default, a shorter lane that fits, or does not fit', () => {
  let shortened = 0;
  let tooShort = 0;
  for (const [test, info] of Object.entries(TEST_INFO)) {
    for (const v of info.variants) {
      for (const floor of CLEAR_FLOOR_CHOICES) {
        const d = laneDistanceFor(test, v.id, floor);
        const why = laneDistanceReason(test, v.id, floor);
        if (!info.defaultDistanceIn) {
          assert.equal(d, undefined, `${test}/${v.id}: no lane distance, so nothing to set`);
          assert.equal(why, null);
          continue;
        }
        const area = spaceArea(test, v.id);
        const lane = area.travel === 'forward' ? area.lengthIn : area.travel === 'left' ? area.widthIn : Math.max(area.lengthIn, area.widthIn);
        if (d === undefined) {
          assert.ok(lane <= floor, `${test}/${v.id} at ${floor} in: the usual lane fits`);
          assert.equal(why, null);
        } else if (d === null) {
          tooShort++;
          assert.ok(lane > floor);
          assert.match(why, /^This test needs at least \d+ ft of clear floor\. Find more room before you run it\.$/);
        } else {
          shortened++;
          assert.ok(Number.isInteger(d), 'whole inches');
          assert.ok(d < info.defaultDistanceIn, `${test}/${v.id} at ${floor} in: never longer than the default`);
          assert.ok(d >= Math.ceil(info.defaultDistanceIn * MIN_LANE_SHARE), 'never below the shortest sensible lane');
          assert.ok(lane - (info.defaultDistanceIn - d) <= floor, 'the shortened lane fits the floor');
          assert.equal(why, null);
        }
      }
    }
  }
  assert.ok(shortened > 0 && tooShort > 0, 'the table has both kinds');
});

test('laneDistanceFor: the forward ramp, and no answer keeps the robot default', () => {
  assert.equal(laneDistanceFor('RAMP_FORWARD', 'default', 96), undefined);
  assert.equal(laneDistanceFor('RAMP_FORWARD', 'default', 72), 48);
  assert.equal(laneDistanceFor('RAMP_FORWARD', 'default', 48), null);
  assert.equal(laneDistanceReason('RAMP_FORWARD', 'default', 48), 'This test needs at least 5 ft of clear floor. Find more room before you run it.');
  assert.equal(laneDistanceFor('RAMP_FORWARD', 'default', undefined), undefined);
  assert.equal(laneDistanceFor('IMU', 'default', 48), undefined, 'a test with no lane distance');
});

test('Run tests uses the clear floor only while the distance field is empty; a typed value still wins', () => {
  const run = read('src/pages/drivetuning/RunTestCard.tsx');
  assert.match(run, /const laneIn = laneDistanceFor\(test, variant, setup\?\.clearFloorIn\);/);
  assert.match(run, /const distance = typedDistance\.trim\(\) === '' && typeof laneIn === 'number' \? String\(laneIn\) : typedDistance;/);
  assert.match(run, /value=\{typedDistance\}/);
  assert.match(run, /opts: \{ variant, distanceIn: numOrUndef\(distance\),/);
  // a lane that cannot fit the floor blocks START (it never runs the full default) until a distance is typed
  assert.match(run, /: laneIn === null && !typedDistance\.trim\(\)\s*\? laneDistanceReason\(test, variant, setup\?\.clearFloorIn\)\s*: null;/);
  assert.match(run, /const blockedReason = gateReason \?\? turnReason \?\? nameProblem \?\? fieldProblem;/);
});

// ------------------------------------------------------------------------------------------------ Setup in one screen

test('Setup shows only the names that need a fix; with a matching configuration there are none', () => {
  const s = blankSetup('mecanum', 'driveEncoders', false);
  for (const [c, n] of [['fl', 'leftFront'], ['fr', 'rightFront'], ['bl', 'leftBack'], ['br', 'rightBack']]) s.motors[c].name = n;
  s.imu.name = 'imu';
  const devices = [
    ...['leftFront', 'rightFront', 'leftBack', 'rightBack'].map((name) => ({ name, type: 'DcMotor', className: 'DcMotorImplEx' })),
    { name: 'imu', type: 'IMU', className: 'BHI260IMU' },
  ];
  assert.deepEqual(namesToFix(hardwareCheck(s, devices)), []);
  s.motors.br.name = 'nope';
  assert.deepEqual(namesToFix(hardwareCheck(s, devices)).map((c) => c.status), ['missing']);
  s.motors.br.name = 'leftBack';
  assert.equal(namesToFix(hardwareCheck(s, devices)).filter((c) => c.status === 'duplicate').length, 2);
  // not connected: names are unknown, never "to fix"
  s.motors.br.name = 'rightBack';
  assert.deepEqual(namesToFix(hardwareCheck(s, null)), []);
});

test('Setup reaches Run tests in at most five decisions with a detected project', () => {
  const src = read('src/pages/drivetuning/SetupStep.tsx');
  const decisions = [...src.matchAll(/data-setup-decision="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(decisions, ['library', 'floor', 'names', 'next']);
  // the Practice stop is the safety card's one decision
  assert.match(src, /<SafetyCard gate=\{gate\}/);
  assert.equal(decisions.length + 1, 5);
  // the names show only when some need a fix, and the full list (with the directions) sits under More
  assert.match(src, /fix\.length > 0 \? \(/);
  // a name the student edits stays in view once it is fixed (the field never vanishes mid-typing)
  assert.match(src, /checks\.filter\(\(c\) => need\.includes\(c\) \|\| editedNames\.includes\(c\.label\)\)/);
  assert.match(src, /onInput=\{\(\) => markEdited\(c\.label\)\}/);
  assert.match(src, /The Directions test on Run tests finds which way each motor turns/);
  assert.ok(src.indexOf('data-setup-names-more') < src.indexOf('<option value="REVERSE">Reverse</option>'), 'the Direction dropdowns are under More');
  // the library is one line each, the radios stay in view, and the evidence is under More
  const lib = src.slice(src.indexOf('function LibraryLines('), src.indexOf("/** The team's follower"));
  assert.ok(lib.indexOf('type="radio"') < lib.indexOf('<details'), 'the radios come before More');
  assert.ok(lib.indexOf('What Kinetic found') > lib.indexOf('<details'), 'the evidence is under More');
  assert.match(src, /<LibraryLines value=\{profile\} detect=\{project\?\.detect \?\? null\} disabled=\{testActive\} onPick=\{\(id\) => void pickProfile\(id\)\} \/>/);
  // the clear floor is stored once on the setup
  assert.match(src, /onChange=\{\(v\) => edit\(\{ clearFloorIn: v \}\)\}/);
  // Next stays at the bottom, and the selectors the UI audit uses are kept
  assert.match(src, /<div className="dt-actions dt-actions-end" style=\{STICKY_NEXT\}>/);
  assert.match(src, /position: 'sticky',\s+bottom: 'calc\(-1 \* var\(--page-pad\)\)',/, 'at the page\'s edge, not above its padding');
  for (const sel of ['data-step-body="setup"', 'data-setup-continue', 'data-directions-unread', 'data-pedro2-setup', 'data-pedro2-mass', '<FirmwareHandoff firmware={firmware} />']) assert.ok(src.includes(sel), sel);
});

test("Setup's More has a line for every library the picker offers, and never shows an empty one", () => {
  const src = read('src/pages/drivetuning/SetupStep.tsx');
  const block = /const LIBRARY_WRITES: Partial<Record<ProfileId, string>> = \{([\s\S]*?)\n\};/.exec(src);
  assert.ok(block, 'LIBRARY_WRITES is defined');
  const writes = Object.fromEntries([...block[1].matchAll(/^\s*(\w+): (['"])(.*)\2,$/gm)].map((m) => [m[1], m[3]]));
  // LibraryLines offers every phase 1 profile (the starter template only with its map).
  const offered = PROFILES.filter((p) => p.phase === 1).map((p) => p.id);
  assert.ok(offered.includes('rr05'), 'the picker offers Road Runner 0.5.x');
  for (const id of offered) {
    assert.ok(typeof writes[id] === 'string' && writes[id].trim().length > 0, `${id} has a line under More`);
    assert.doesNotMatch(writes[id], /undefined/, id);
  }
  // Road Runner 0.5.x: the three classes it writes, and the two kinds of edits by hand (rr05.ts readOnly targets).
  for (const word of ['DriveConstants', 'SampleMecanumDrive', 'StandardTrackingWheelLocalizer', 'motor velocity PID', 'final fields', 'by hand']) assert.ok(writes.rr05.includes(word), word);
  // A profile with no line is left out, never rendered as "undefined".
  const lib = src.slice(src.indexOf('function LibraryLines('), src.indexOf("/** The team's follower"));
  assert.doesNotMatch(lib, /\{LIBRARY_WRITES\[p\.id\]\}/);
  assert.match(lib, /const writes = LIBRARY_WRITES\[p\.id\];\s+return writes \? \(/);
});

// ------------------------------------------------------------------------------------------------ Calibrate auto marks

/** Feeds readings every 100 ms and returns the marks set, with a taken list that grows like the page's. */
function sweep(readings, taken = []) {
  let s = STILL_START;
  const marks = [];
  let t = 0;
  for (const r of readings) {
    const step = stillStep(s, r, t, [...taken, ...marks]);
    s = step.state;
    if (step.mark != null) marks.push(step.mark);
    t += 100;
  }
  return marks;
}
const hold = (v, ms) => Array.from({ length: Math.round(ms / 100) + 1 }, () => v);
const move = (from, to, steps = 20) => Array.from({ length: steps }, (_, i) => from + ((to - from) * (i + 1)) / steps);

test('stillness: no mark while it rests where the sweep started, or while it moves', () => {
  assert.deepEqual(sweep(hold(0, 5000)), [], 'resting at the start never marks');
  assert.deepEqual(sweep([...hold(0, 300), ...move(0, 1000, 40)]), [], 'moving never marks');
});

test('stillness: a mark after 1.5 s still once it moved, not before', () => {
  const almost = sweep([...hold(0, 300), ...move(0, 1000), ...hold(1000, STILL_MS - 200)]);
  assert.deepEqual(almost, []);
  const marked = sweep([...hold(0, 300), ...move(0, 1000), ...hold(1000, STILL_MS)]);
  assert.deepEqual(marked, [1000]);
  // a small wobble inside the band still counts as still
  const wobble = sweep([...hold(0, 300), ...move(0, 1000), ...Array.from({ length: 20 }, (_, i) => 1000 + (i % 2 ? 2 : -2))]);
  assert.equal(wobble.length, 1);
});

test('stillness: no second mark at the same spot; the next one comes after it moves again', () => {
  const marks = sweep([...hold(0, 300), ...move(0, 1000), ...hold(1000, 4000), ...move(1000, 3000), ...hold(3000, STILL_MS)]);
  assert.deepEqual(marks, [1000, 3000]);
  // an undone mark is not set again at the same spot
  assert.deepEqual(sweep([...move(0, 1000), ...hold(1000, 4000)], [1000]), []);
});

test('the next mark: zero, then the far end, then horizontal on an arm only', () => {
  assert.equal(nextMark({ zero: null, top: null, horizontal: null }, true), 'zero');
  assert.equal(nextMark({ zero: 0, top: null, horizontal: null }, true), 'top');
  assert.equal(nextMark({ zero: 0, top: 900, horizontal: null }, true), 'horizontal');
  assert.equal(nextMark({ zero: 0, top: 900, horizontal: null }, false), null);
});

test('gamepad A marks only during a live sweep on the Mechanisms page, from a real gamepad', () => {
  const a = { type: 'press', button: 'a', virtual: false };
  const ok = { sweepLive: true, page: 'mechanisms', padReal: true };
  assert.equal(padMarks(a, ok), true);
  assert.equal(padMarks(a, { ...ok, sweepLive: false }), false, 'not before or after the sweep');
  assert.equal(padMarks(a, { ...ok, page: 'testday' }), false);
  assert.equal(padMarks(a, { ...ok, padReal: false }), false, 'an unassigned pad');
  assert.equal(padMarks({ ...a, virtual: true }, ok), false, 'never a Kinetic virtual pad');
  assert.equal(padMarks({ ...a, button: 'b' }, ok), false);
  assert.equal(padMarks({ type: 'x', virtual: false }, ok), false);
});

test('Calibrate reads A and stillness only while its own sweep runs, and keeps the Phase A pins', () => {
  const cal = read('src/pages/mechanisms/CalibrateStep.tsx');
  assert.match(cal, /const sweepLive = useTestSession\(\(s\) => s\.phase === 'running' && s\.test === 'SWEEP' && s\.target\?\.kind === 'mechanism' && s\.target\.group === name\);/);
  const effect = cal.slice(cal.indexOf('if (!sweepLive) return;'), cal.indexOf('}, [sweepLive, name, arm]);'));
  assert.match(effect, /onPadEvent\(/);
  assert.match(effect, /padMarks\(e, \{ sweepLive: true, page: useNav\.getState\(\)\.page, padReal: padReal\(e\.slot\) \}\)/);
  assert.match(effect, /stillStep\(still, t, contact\.at\(\), taken\)/);
  // stillness reads only the sweep's own readings, never a value left from the last test or the monitor
  assert.match(effect, /const t = liveTicks\.current;/);
  assert.match(cal, /liveTicks\.current = current\.from === 'the running test' \? ticks : null;/);
  assert.match(cal, /const ticks = current\.old \? null : current\.ticks;/, 'never a reading that is no longer live');
  assert.equal((cal.match(/onPadEvent\(/g) ?? []).length, 1, 'A is read in one place');
  assert.match(cal, /playCue\('done', getRunSettings\(\)\)/, 'a chime');
  assert.match(cal, /data-mech-auto-undo/, 'and Undo');
  assert.equal((cal.match(/<MarkLater /g) ?? []).length, 3);
  assert.doesNotMatch(cal, /useCountdown/);
  assert.match(cal, /startLabel=\{`Hold to jog \$\{jogWord\}`\}/);
});

// ------------------------------------------------------------------------------------------------ Test Day

test('the starters say you know how to stop the robot, and practice it once', () => {
  const want = /and you know how to stop the robot \(practice it once\)$/m;
  const day = starterChecklist([], undefined);
  const bring = mechanismBringUpChecklist([], undefined);
  assert.match(day, want);
  assert.match(bring, want);
  for (const md of [day, bring]) assert.doesNotMatch(md, /who presses STOP/);
});

test('after a pass the next open step is selected (wrapping to one above); a fail stays on its step', () => {
  const page = read('src/pages/TestDayPage.tsx');
  const fn = page.slice(page.indexOf('const setStatus = useCallback('), page.indexOf('// Keyboard: P pass'));
  assert.match(fn, /goTo\(\(all\.slice\(idx \+ 1\)\.find\(open\) \?\? all\.slice\(0, Math\.max\(idx, 0\)\)\.find\(open\)\)\?\.id \?\? id\);/);
  assert.match(fn, /\} else if \(status === 'fail'\) \{\s*\/\/[^\n]*\n[^\n]*\n\s*goTo\(id\);/);
});

test('"Start in 5 s" is offered only for an Autonomous with a season period, and never with Require holding the button', () => {
  const base = { flavor: 'AUTONOMOUS', autoS: 30, competition: false, requireHold: false, practiced: true };
  assert.equal(timedAutoState(base), 'ready');
  assert.equal(timedAutoState({ ...base, flavor: 'TELEOP' }), 'off', 'a TeleOp shows none');
  assert.equal(timedAutoState({ ...base, autoS: 0 }), 'off', 'no season pack, no period');
  assert.equal(timedAutoState({ ...base, competition: true }), 'off');
  assert.equal(timedAutoState({ ...base, requireHold: true }), 'hold');
  assert.equal(timedAutoState({ ...base, practiced: false }), 'practice');
  assert.equal(autoPeriodOver(29.9, 30), false);
  assert.equal(autoPeriodOver(30, 30), true);
  assert.equal(autoPeriodOver(100, 0), false);
  assert.equal(periodOverText(30), 'Autonomous period over (30 s): STOP sent.');
});

test('"Start in 5 s" sends nothing before 0, stops on every input and at the period, and START stays instant', () => {
  const host = read('src/pages/testday/AutoCountdown.tsx');
  assert.equal((host.match(/act\('start', name\)/g) ?? []).length, 1, 'START is sent in one place');
  const fire = host.slice(host.indexOf('onFire: () => {'), host.indexOf('onInputAfterFire'));
  assert.match(fire, /act\('start', name\)/, 'only when the countdown fires at 0');
  assert.match(host, /seconds: TIMED_START_S,/);
  assert.match(host, /useCancelInputs\(timedLive, \(i\) => stopTimed\(opModeStopReason\(i\), i\.via === 'key' && i\.repeat\)\);/);
  assert.match(host, /legend="opmode"/);
  assert.match(host, /autoPeriodOver\(elapsed, t\.autoS\)/);
  assert.match(host, /const autoS = useSeasonTiming\(\)\.autoS;/);
  assert.doesNotMatch(host, /\b30\b/, 'the period comes from the season pack');
  assert.match(host, /if \(!stopInFlight\.current\?\.pressed\) void sendAppStop\(\);\s*oweStop\(t\.name, t\.ts \?\? null, true\);/, 'unmount sends STOP (once: stopTimedRuns.test.mjs)');
  assert.doesNotMatch(read('src/components/OpModeRunner.tsx'), /AutoCountdown/, 'the runner is not edited');
  const panel = read('src/pages/testday/LivePanel.tsx');
  assert.match(panel, /<StartIn5 op=\{op\} small off=\{!inInit \|\| !!swap\} \/>/);
  assert.match(panel, /\{active && activeInfo && <StartIn5 op=\{activeInfo\} off=\{running \|\| !!swap\} \/>\}/);
  assert.equal((panel.match(/<TimedAutoHost \/>/g) ?? []).length, 1);
  // plain START is still one instant click on both
  assert.match(panel, /onClick=\{\(\) => run\('start'\)\}/);
  assert.match(panel, /onClick=\{\(\) => act\('start'\)\}/);
});

// ------------------------------------------------------------------------------------------------ Shooter header

test('the Shooter OpModes menu keeps the active OpMode and its STOP in the header outside the menu', () => {
  const names = quickRunNames('Flywheel Tune', 'Camera Check');
  assert.deepEqual(names, ['Flywheel Tune', 'Camera Check']);
  assert.deepEqual(quickRunNames('Same', 'Same'), ['Same']);
  assert.equal(headerActiveOpMode({ name: 'Flywheel Tune', state: 'INIT' }, names), 'Flywheel Tune');
  assert.equal(headerActiveOpMode({ name: 'Camera Check', state: 'RUNNING' }, names), 'Camera Check');
  assert.equal(headerActiveOpMode({ name: 'Camera Check', state: 'STOPPED' }, names), null);
  assert.equal(headerActiveOpMode({ name: 'Driver TeleOp', state: 'RUNNING' }, names), null);
  assert.equal(headerActiveOpMode(null, names), null);
  assert.equal(menuLeft(860, 440, { left: 224, right: 1366 }), 860);
  assert.equal(menuLeft(62, 440, { left: 224, right: 1366 }), 240, 'clear of the side bar');
  assert.equal(menuLeft(700, 440, { left: 224, right: 1000 }), 544, 'clear of the right edge');

  const menu = read('src/pages/shooter/OpModesMenu.tsx');
  const view = menu.slice(menu.indexOf('  return (\n    <>'));
  assert.ok(view.indexOf('{active && !open && <ActiveOpMode name={active} />}') >= 0 && view.indexOf('{active && !open && <ActiveOpMode') < view.indexOf('{open && ('), 'STOP is outside the menu');
  assert.match(menu, /data-shooter-stop/);
  assert.match(menu, /if \(e\.key === 'Escape'\) \{/);
  assert.match(menu, /aria-haspopup="dialog"/);
  assert.match(menu, /Choose OpModes…/);
  const page = read('src/pages/ShooterPage.tsx');
  assert.match(page, /<OpModesMenu names=\{quickRunNames\(tunerName, diagName\)\} onChoose=\{\(\) => setQuickOpen\(true\)\} \/>/);
  assert.doesNotMatch(page, /<OpModeQuick /);
  assert.doesNotMatch(page, /Quick-run OpModes/);
  assert.match(page, /<HeldReadout pack=\{seasonPack\} \/>/);
  assert.match(page, /\nconnectRobotEvents\(\);\n/);
});
