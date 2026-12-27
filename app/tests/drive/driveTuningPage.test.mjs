// Unit tests for the Drive Tuning page shell (app/src/pages/drivetuning/pageState.ts): step state and
// lock reasons, the robot gate (competition mode first, replay, not connected, no library, waiting for the robot's hello,
// a library without tuning tests, the Drive Tuning OpMode missing, another OpMode, starting, not running, and ready), the §5.8 start gate (battery,
// prerequisites, Space card, full power), the session acknowledgments, and the leave-the-page rule.  Text checks of the
// navigation entry (after the Auto Builder, in Tune) and its icon.  Fixtures are generic; no team's names.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '../fix19/bundle.mjs';
import {
  ackSpace,
  batteryNote,
  DRIVE_BATTERY_BLOCK_V,
  DRIVE_BATTERY_WARN_V,
  DRIVE_STEPS,
  DRIVE_TUNING_PAGE,
  driveRobotGate,
  driveStartBlocked,
  driveSteps,
  GATE_NOT_RUNNING_TITLE,
  hasSpaceAck,
  leaveMessage,
  leaveNeedsConfirm,
  NO_ACKS,
  settleStep,
  START_NEEDS_FULL_POWER,
  START_NEEDS_SPACE,
  STEP_LOCKED_APPLY,
  STEP_LOCKED_RESULTS,
  STEP_LOCKED_RUNNING,
  STEP_LOCKED_SETUP,
  stepLockReason,
} from '../../src/pages/drivetuning/pageState.ts';
import { BLOCKED_COMPETITION, BLOCKED_REPLAY, initFirstText } from '../../src/robot/testSessionCore.ts';
import { COMPETITION_OPMODE, DRIVE_TUNING_OPMODE } from '../../shared/protocol.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

// ------------------------------------------------------------------------------------------------ steps

const facts = (over = {}) => ({ current: 'setup', setupDone: false, accepted: 0, applied: false, validated: false, testActive: false, ...over });

test('the four steps in order, with labels', () => {
  assert.deepEqual(
    DRIVE_STEPS.map((s) => [s.id, s.label]),
    [
      ['setup', 'Setup'],
      ['run', 'Run tests'],
      ['apply', 'Apply'],
      ['confirm', 'Confirm and try it'],
    ],
  );
});

test('a fresh page: Setup is current, every later step is locked with a reason', () => {
  const steps = driveSteps(facts());
  assert.deepEqual(
    steps.map((s) => s.state),
    ['current', 'locked', 'locked', 'locked'],
  );
  assert.equal(steps[1].reason, STEP_LOCKED_SETUP);
  assert.equal(steps[2].reason, STEP_LOCKED_SETUP);
  assert.equal(steps[3].reason, STEP_LOCKED_SETUP);
});

test('steps open as the student goes: setup done, a value accepted, a value applied, validated', () => {
  let s = driveSteps(facts({ setupDone: true }));
  assert.deepEqual(s.map((x) => x.state), ['current', 'open', 'locked', 'locked']);
  assert.equal(s[2].reason, STEP_LOCKED_RESULTS);
  assert.equal(s[3].reason, STEP_LOCKED_APPLY);

  s = driveSteps(facts({ current: 'run', setupDone: true, accepted: 2 }));
  assert.deepEqual(s.map((x) => x.state), ['done', 'current', 'open', 'locked']);

  s = driveSteps(facts({ current: 'apply', setupDone: true, accepted: 2, applied: true }));
  assert.deepEqual(s.map((x) => x.state), ['done', 'done', 'current', 'open']);

  s = driveSteps(facts({ current: 'setup', setupDone: true, accepted: 2, applied: true, validated: true }));
  assert.deepEqual(s.map((x) => x.state), ['current', 'done', 'done', 'done']);
});

test('while a test runs, every other step is locked (even Setup), and the current one stays', () => {
  const f = facts({ current: 'run', setupDone: true, accepted: 1, applied: true, testActive: true });
  const s = driveSteps(f);
  assert.deepEqual(s.map((x) => x.state), ['locked', 'current', 'locked', 'locked']);
  assert.ok(s.filter((x) => x.state === 'locked').every((x) => x.reason === STEP_LOCKED_RUNNING));
  assert.equal(stepLockReason(f, 'run'), null);
  assert.equal(stepLockReason(f, 'setup'), STEP_LOCKED_RUNNING);
});

test('settleStep walks back to a step that can still open', () => {
  // A profile change cleared the results while on Apply: back to Run tests.
  assert.equal(settleStep(facts({ current: 'apply', setupDone: true, accepted: 0 })), 'run');
  // Setup undone while on Confirm: back to Setup.
  assert.equal(settleStep(facts({ current: 'confirm', setupDone: false, applied: true })), 'setup');
  // Still reachable: stays.
  assert.equal(settleStep(facts({ current: 'confirm', setupDone: true, accepted: 1, applied: true })), 'confirm');
  // A running test keeps the step on screen.
  assert.equal(settleStep(facts({ current: 'apply', setupDone: true, testActive: true })), 'apply');
});

// ------------------------------------------------------------------------------------------------ robot gate

const robot = (over = {}) => ({
  competition: false,
  competitionRobot: false,
  replay: false,
  connected: true,
  noLibrary: false,
  tuning: [],
  activeOpMode: null,
  activeState: null,
  opModesKnown: true,
  driveOpModeListed: true,
  ...over,
});

test('competition mode comes first and is never ready, whatever else is true', () => {
  const g = driveRobotGate(robot({ competition: true, tuning: ['drive'], activeOpMode: DRIVE_TUNING_OPMODE, activeState: 'RUNNING' }));
  assert.equal(g.kind, 'competition');
  assert.equal(g.ready, false);
  assert.equal(g.canInit, false);
  assert.ok(g.text.startsWith(BLOCKED_COMPETITION));
  assert.match(g.text, /practice and pit tool/);
  assert.match(g.text, /Settings > Network/);
  // The robot announced competition mode and closed the connection: the way back is on the robot, not in Settings.
  const r = driveRobotGate(robot({ connected: false, competitionRobot: true, host: '192.168.43.1' }));
  assert.equal(r.kind, 'competition');
  assert.equal(r.ready, false);
  assert.ok(r.text.includes(`"${COMPETITION_OPMODE}"`));
  assert.doesNotMatch(r.text, /Settings/);
  const sim = driveRobotGate(robot({ connected: false, competitionRobot: true, host: 'localhost' }));
  assert.match(sim.text, /Restart the simulator/);
});

test('connected before the robot said hello: waiting, never "no Drive Tuning"', () => {
  const g = driveRobotGate(robot({ waitingForHello: true, tuning: undefined }));
  assert.equal(g.kind, 'waiting');
  assert.equal(g.ready, false);
  assert.equal(g.canInit, false);
  assert.doesNotMatch(g.text, /Update Kinetic/);
  // Competition mode and replay still come first.
  assert.equal(driveRobotGate(robot({ waitingForHello: true, competition: true })).kind, 'competition');
  assert.equal(driveRobotGate(robot({ waitingForHello: true, replay: true })).kind, 'replay');
});

test('replay, not connected, and no library', () => {
  assert.equal(driveRobotGate(robot({ replay: true, tuning: ['drive'] })).text, BLOCKED_REPLAY);
  assert.equal(driveRobotGate(robot({ replay: true, tuning: ['drive'] })).ready, false);
  const d = driveRobotGate(robot({ connected: false }));
  assert.equal(d.kind, 'disconnected');
  assert.equal(d.canInit, false);
  assert.match(d.text, /Setup without a robot/);
  const n = driveRobotGate(robot({ connected: false, noLibrary: true }));
  assert.equal(n.kind, 'noLibrary');
  assert.match(n.text, /Code & Deploy/);
});

test('a library without tuning tests says to update Kinetic', () => {
  const g = driveRobotGate(robot({ tuning: undefined }));
  assert.equal(g.kind, 'noTuningSupport');
  assert.equal(g.ready, false);
  assert.match(g.text, /Update Kinetic/);
});

test('no Drive Tuning OpMode running: says so clearly and offers INIT', () => {
  const g = driveRobotGate(robot());
  assert.equal(g.kind, 'notRunning');
  assert.equal(g.title, GATE_NOT_RUNNING_TITLE);
  assert.equal(g.canInit, true);
  assert.equal(g.ready, false);
  assert.ok(g.text.includes(initFirstText('drive')));
  // A mechanism tuning handler does not count for drive tests.
  assert.equal(driveRobotGate(robot({ tuning: ['mechanism'] })).kind, 'notRunning');
});

test('another OpMode in INIT or running: stop it first, no INIT button', () => {
  const g = driveRobotGate(robot({ activeOpMode: 'Some TeleOp', activeState: 'RUNNING' }));
  assert.equal(g.kind, 'otherOpMode');
  assert.equal(g.canInit, false);
  assert.match(g.title, /"Some TeleOp" is running/);
  assert.match(driveRobotGate(robot({ activeOpMode: 'Some Auto', activeState: 'INIT' })).title, /in INIT/);
  // A missing Drive Tuning OpMode is the real problem then: stopping the other OpMode would not help.
  assert.equal(driveRobotGate(robot({ activeOpMode: 'Some TeleOp', activeState: 'RUNNING', driveOpModeListed: false })).kind, 'notListed');
  assert.equal(
    driveRobotGate(robot({ activeOpMode: 'Some TeleOp', activeState: 'RUNNING', driveOpModeListed: false, simulator: true })).kind,
    'simNoDrive',
  );
});

test('the robot does not list the Drive Tuning OpMode: update Kinetic; unknown list still offers INIT', () => {
  const g = driveRobotGate(robot({ driveOpModeListed: false }));
  assert.equal(g.kind, 'notListed');
  assert.equal(g.canInit, false);
  assert.equal(driveRobotGate(robot({ opModesKnown: false, driveOpModeListed: false })).kind, 'notRunning');
});

test('a simulator without the drive robot: says that the one Kinetic starts has no drive tests, never "update Kinetic"', () => {
  const g = driveRobotGate(robot({ simulator: true, driveOpModeListed: false }));
  assert.equal(g.kind, 'simNoDrive');
  assert.equal(g.canInit, false);
  assert.match(g.text, /The simulator that Kinetic starts is a demo robot with no drive tests/);
  assert.doesNotMatch(g.text, /Restart/, 'the app has no way to start the other one');
  assert.doesNotMatch(g.text, /--profile|README/, 'no command-line flags or repository files in the app (audit L23)');
  assert.doesNotMatch(g.text, /Update Kinetic/);
  assert.equal(driveRobotGate(robot({ simulator: true, driveOpModeListed: false, tuning: ['drive'] })).ready, true);
});

test('the Drive Tuning OpMode in INIT before the robot accepts drive tests: starting', () => {
  const g = driveRobotGate(robot({ activeOpMode: DRIVE_TUNING_OPMODE, activeState: 'INIT' }));
  assert.equal(g.kind, 'starting');
  assert.equal(g.ready, false);
});

test('ready when the robot lists drive (the OpMode, or the simulator with no OpMode)', () => {
  const init = driveRobotGate(robot({ tuning: ['drive'], activeOpMode: DRIVE_TUNING_OPMODE, activeState: 'INIT' }));
  assert.equal(init.kind, 'ready');
  assert.equal(init.ready, true);
  assert.match(init.title, /is in INIT$/);
  assert.match(driveRobotGate(robot({ tuning: ['drive'], activeOpMode: DRIVE_TUNING_OPMODE, activeState: 'RUNNING' })).title, /is running$/);
  const sim = driveRobotGate(robot({ tuning: ['drive', 'mechanism'] }));
  assert.equal(sim.ready, true);
  assert.match(sim.title, /is ready$/);
});

// ------------------------------------------------------------------------------------------------ battery and start gate

test('battery: blocks below 12.0 V, warns below 12.5 V, unknown is a note', () => {
  assert.equal(DRIVE_BATTERY_BLOCK_V, 12);
  assert.equal(DRIVE_BATTERY_WARN_V, 12.5);
  assert.equal(batteryNote(11.95).level, 'block');
  assert.deepEqual(batteryNote(12.9, 'old'), { level: 'unknown', text: 'Battery 12.9 V: not live.' });
  assert.match(batteryNote(11.97).text, /^Battery 11\.97 V: charge or swap it\./);
  assert.match(batteryNote(12.46).text, /^Battery 12\.46 V: getting low/);
  assert.match(batteryNote(11.2).text, /^Battery 11\.2 V/);
  assert.equal(batteryNote(12).level, 'warn');
  assert.equal(batteryNote(12.49).level, 'warn');
  assert.equal(batteryNote(12.5).level, 'ok');
  assert.equal(batteryNote(13.1).text, 'Battery 13.1 V: good.');
  // 12.5 V up to the 12.6 V match limit: OK for tests, said apart from the match limit (1.9.13 Q2e), with two decimals
  // when one would round up to 12.6 V.
  assert.equal(batteryNote(12.5).text, 'Battery 12.5 V: OK for tests (below 12.6 V for a match).');
  assert.equal(batteryNote(12.58).text, 'Battery 12.58 V: OK for tests (below 12.6 V for a match).');
  assert.equal(batteryNote(12.58).level, 'ok');
  assert.equal(batteryNote(12.6).text, 'Battery 12.6 V: good.');
  // The word of the battery badge everywhere else (useBatteryStatus), with the start limit as its own sentence.
  assert.deepEqual(batteryNote(12.98, 'load'), { level: 'ok', text: 'Battery 13.0 V: under load. Tests need at least 12.0 V.' });
  assert.equal(batteryNote(12.3, 'load').text, 'Battery 12.3 V: under load. Results are more repeatable above 12.5 V.');
  assert.equal(batteryNote(12.62, 'warn').text, 'Battery 12.6 V: getting low.', 'inside the hysteresis, like the badge');
  assert.equal(batteryNote(11.4, 'load').level, 'block', 'the start limit counts under load too');
  assert.equal(batteryNote(undefined).level, 'unknown');
  assert.equal(batteryNote(Number.NaN).level, 'unknown');
});

const ready = driveRobotGate(robot({ tuning: ['drive'] }));
const start = (over = {}) => ({ gate: ready, batteryV: 12.8, prerequisitesMet: true, spaceAcknowledged: true, ...over });

test('start gate (§5.8): every condition in order, then null', () => {
  assert.equal(driveStartBlocked(start()), null);
  const comp = driveRobotGate(robot({ competition: true, tuning: ['drive'] }));
  assert.ok(driveStartBlocked(start({ gate: comp })).startsWith(BLOCKED_COMPETITION));
  assert.equal(driveStartBlocked(start({ gate: driveRobotGate(robot()) })), initFirstText('drive'));
  assert.match(driveStartBlocked(start({ batteryV: 11.6 })), /charge or swap/);
  assert.equal(driveStartBlocked(start({ batteryV: 12.2 })), null, 'a low-ish battery warns but does not block');
  assert.equal(driveStartBlocked(start({ batteryV: undefined })), null, 'an unknown battery does not block (the robot guards it)');
  assert.equal(driveStartBlocked(start({ prerequisitesMet: false, prerequisiteReason: 'Needs kS from Forward ramp.' })), 'Needs kS from Forward ramp.');
  assert.equal(driveStartBlocked(start({ prerequisitesMet: false })), 'Finish the earlier steps first.');
  assert.equal(driveStartBlocked(start({ spaceAcknowledged: false })), START_NEEDS_SPACE);
  assert.equal(driveStartBlocked(start({ fullPower: true })), START_NEEDS_FULL_POWER);
  assert.equal(driveStartBlocked(start({ fullPower: true, fullPowerConfirmed: true })), null);
});

test('Space card acknowledgments are per profile and test, and adding twice keeps one', () => {
  let a = NO_ACKS;
  assert.equal(hasSpaceAck(a, 'pedro3', 'VMAX'), false);
  a = ackSpace(a, 'pedro3', 'VMAX');
  assert.equal(hasSpaceAck(a, 'pedro3', 'VMAX'), true);
  assert.equal(hasSpaceAck(a, 'rr1', 'VMAX'), false);
  assert.equal(hasSpaceAck(a, 'pedro3', 'DECEL'), false);
  assert.equal(ackSpace(a, 'pedro3', 'VMAX'), a);
  assert.deepEqual(NO_ACKS.space, [], 'the shared empty value is not changed');
});

// ------------------------------------------------------------------------------------------------ leaving the page

test('leaving Drive Tuning asks only while a drive test runs', () => {
  assert.equal(DRIVE_TUNING_PAGE, 'drivetuning');
  assert.equal(leaveNeedsConfirm('drivetuning', 'dashboard', true), true);
  assert.equal(leaveNeedsConfirm('drivetuning', 'dashboard', false), false);
  assert.equal(leaveNeedsConfirm('drivetuning', 'drivetuning', true), false);
  assert.equal(leaveNeedsConfirm('dashboard', 'settings', true), false);
  assert.match(leaveMessage('Top speed'), /^"Top speed" is running\. Leaving this page stops it first/);
  assert.match(leaveMessage(null), /^A drive test is running\./);
});

// ------------------------------------------------------------------------------------------------ navigation wiring

test('pages/index.ts lists Drive Tuning right after Mechanisms, in Robot, always listed, with a hint', () => {
  const src = read('pages/index.ts');
  const body = src.slice(src.indexOf('export const pages'), src.indexOf('];', src.indexOf('export const pages')));
  const ids = [...body.matchAll(/\bid:\s*'([^']+)',\s*label:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.equal(ids[ids.indexOf('mechanisms') + 1], 'drivetuning');
  assert.equal(ids.filter((id) => id === 'drivetuning').length, 1);
  const line = body.split('\n').find((l) => l.includes("id: 'drivetuning'"));
  assert.match(line, /label: 'Drive Tuning'/);
  assert.match(line, /section: 'Robot'/);
  assert.match(line, /component: DriveTuningPage\b/);
  assert.match(line, /hint: '[^']{20,}'/);
  assert.doesNotMatch(line, /optional:/);
  assert.match(src, /import DriveTuningPage from '\.\/DriveTuningPage';/);
});

test('NAV_ICONS has a Drive Tuning icon', () => {
  const src = read('shell/NavIcons.tsx');
  assert.match(src.slice(src.indexOf('const NAV_ICONS')), /\n\s*drivetuning:\s*\(/);
});

test('the page never starts a test by itself and stops one on the way out', () => {
  const src = read('pages/DriveTuningPage.tsx');
  assert.doesNotMatch(src, /testSession\.start\(/, 'the shell starts no test (the Run step does, through TestControls)');
  assert.match(src, /testSession\.stop\(STOP_REASON_LEFT_PAGE\)/);
  assert.match(src, /<TestControls\b/, 'STOP, the status line, and the fault card are always on the page');
});

test('the steps start tests only through TestControls, never by calling testSession.start', () => {
  for (const f of ['SetupStep.tsx', 'RunStep.tsx', 'cardChord.ts', 'RunTestCard.tsx', 'LivePanel.tsx', 'ResultCard.tsx', 'FeedbackGains.tsx', 'ApplyStep.tsx', 'ConfirmStep.tsx']) {
    const src = read(`pages/drivetuning/${f}`);
    assert.doesNotMatch(src, /testSession\.start\(/, f);
  }
});

test('Setup: the diagram draws the motors the drive has, and the hub IMU box follows the localizer', async () => {
  const { mod, cleanup } = await bundle('setup-diagram', [
    `export { CornerDiagram } from './src/pages/drivetuning/CornerDiagram.tsx';`,
    `export { localizerUsesImu } from './src/pages/drivetuning/driveData.ts';`,
    `export { blankSetup } from './src/pages/drivetuning/setupModel.ts';`,
    `export { createElement } from 'react';`,
    `export { renderToStaticMarkup } from 'react-dom/server';`,
  ]);
  try {
    const draw = (drive, names) => {
      const s = mod.blankSetup(drive);
      for (const [c, n] of Object.entries(names)) s.motors[c].name = n;
      return mod.renderToStaticMarkup(mod.createElement(mod.CornerDiagram, { setup: s }));
    };
    const wheels = (html) => html.match(/dt-dg-wheel/g).length;
    const two = draw('tank', { fl: 'left_drive', fr: 'right_drive' });
    assert.equal(wheels(two), 2);
    assert.match(two, /aria-label="[^"]*one motor on each side/);
    assert.equal(wheels(draw('tank', { fl: 'a', fr: 'b', bl: 'c', br: 'd' })), 4);
    assert.equal(wheels(draw('mecanum', {})), 4);

    const uses = mod.localizerUsesImu;
    const read = { detect: { localizer: 'deadWheels3', usesImu: true }, template: null };
    assert.equal(uses('pedro3', 'pinpoint', read, true), false);
    assert.equal(uses('pedro3', 'deadWheels2', read, false), true);
    assert.equal(uses('pedro3', 'deadWheels3', read, false), true, 'as the code says');
    assert.equal(uses('pedro3', 'deadWheels3', null, true), false);
    assert.equal(uses('rr1', 'pinpoint', read, false), true);
    for (const now of [true, false]) assert.equal(uses('kinetic', 'teamFactory', null, now), now);
    assert.match(fs.readFileSync(new URL('../../src/pages/drivetuning/SetupStep.tsx', import.meta.url), 'utf8'), /edit\(\{ localizer, locNames: \{\}, usesImu: localizerUsesImu\(/);
  } finally {
    cleanup();
  }
});
