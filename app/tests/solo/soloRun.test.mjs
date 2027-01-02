// Unit tests for the robot's solo rules, app side (app/src/tuning/soloRun.ts; SOLO-TESTING-SPEC §5 Phase C, lane
// solo-c3): the level each robot library gets, the run descriptor (attend, countdownS, loopS) and the VALIDATE path move,
// the prompt table pinned to the library's released strings (read from the Java sources), the run view's prompt line,
// keys, and paused clock, the review values, the "X or B" legends, and the Run options and confirm-step pins.  Pure;
// no team's names.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../../src/tuning/soloRun.ts';
import * as R from '../../src/tuning/runModel.ts';
import { validationParams } from '../../src/pages/drivetuning/confirmModel.ts';
import { read, readRepo } from '../fix19/bundle.mjs';

const hello = (server, soloRun) => ({ server, features: soloRun === undefined ? {} : { soloRun } });

test('soloRunLevel: none without soloRun, guard before 1.9.3, drive from 1.9.3, full with the mechanism release or version 2', () => {
  assert.equal(S.soloRunLevel(null), 'none');
  assert.equal(S.soloRunLevel(hello('kinetic-robot/1.9.6')), 'none', 'no soloRun: none, whatever the server');
  assert.equal(S.soloRunLevel(hello('kinetic-robot/1.9.0', { version: 1, requireHold: false })), 'guard');
  assert.equal(S.soloRunLevel(hello('kinetic-robot/1.9.2', { version: 1, requireHold: false })), 'guard');
  assert.equal(S.soloRunLevel(hello('kinetic-robot/1.9.3', { version: 1, requireHold: false })), 'drive');
  assert.equal(S.soloRunLevel(hello('kinetic-robot/1.9.6', { version: 1, requireHold: false })), 'drive');
  assert.equal(S.soloRunLevel(hello(`kinetic-robot/${S.MECHANISM_RULES_SERVER}`, { version: 1, requireHold: false })), 'full');
  assert.equal(S.soloRunLevel(hello('kinetic-robot/2.0.0', { version: 1, requireHold: false })), 'full');
  assert.equal(S.soloRunLevel(hello('', { version: 1, requireHold: false })), 'drive', 'no server version: the rules of version 1');
  assert.equal(S.soloRunLevel(hello('kinetic-robot/1.9.0', { version: 2, requireHold: false })), 'full');
  assert.equal(S.DRIVE_RULES_SERVER, '1.9.3');
  for (const l of ['none', 'guard']) assert.equal(S.robotRulesOn(l), false, l);
  for (const l of ['drive', 'full']) assert.equal(S.robotRulesOn(l), true, l);
  assert.equal(S.robotRequiresHold(hello('kinetic-robot/1.9.6', { version: 1, requireHold: true })), true);
  assert.equal(S.robotRequiresHold(hello('kinetic-robot/1.9.6', { version: 1, requireHold: false })), false);
  assert.equal(S.robotRequiresHold(null), false);
});

test('the run descriptor: attend from the start kind (hold for the hold control), the countdown run, and loopS for the drive loop tests', () => {
  const drive = (test, timeoutS) => ({ test, target: { kind: 'drive' }, params: timeoutS == null ? {} : { limits: { timeoutS } } });
  assert.deepEqual(S.runParamsFor(drive('VMAX'), 'stand', false, 3), { attend: 'stand', countdownS: 3 });
  assert.deepEqual(S.runParamsFor(drive('RAMP_FORWARD'), 'walk', false, 10), { attend: 'walk', countdownS: 10 });
  assert.deepEqual(S.runParamsFor(drive('LOCALIZATION'), 'read', false, 0), { attend: 'read', countdownS: 0 });
  assert.deepEqual(S.runParamsFor(drive('VMAX'), 'stand', true, 3), { attend: 'hold', countdownS: 0 }, 'the hold control');
  for (const t of ['FF_CHECK', 'FEEDBACK', 'PIDF_LOOP', 'CENTRIPETAL', 'LOCALIZATION']) {
    assert.deepEqual(S.runParamsFor(drive(t, 45), 'stand', false, 3), { attend: 'stand', countdownS: 3, loopS: 45 }, t);
    assert.deepEqual(S.runParamsFor(drive(t, 45), 'stand', true, 0), { attend: 'hold', countdownS: 0 }, `${t} held: no loopS`);
    assert.deepEqual(S.runParamsFor(drive(t), 'stand', false, 3), { attend: 'stand', countdownS: 3 }, `${t} with no budget`);
  }
  assert.deepEqual(S.runParamsFor(drive('VMAX', 45), 'stand', false, 3), { attend: 'stand', countdownS: 3 }, 'not a loop test');
  assert.deepEqual(S.runParamsFor({ test: 'FEEDBACK', target: { kind: 'mechanism' }, params: { limits: { timeoutS: 45 } } }, 'stand', false, 3), { attend: 'stand', countdownS: 3 });
  assert.equal(S.attendFor('hand', false), 'hand');
  assert.equal(S.attendFor('hold', false), 'hold');
});

test('soloStartParams: older robots get the same params object; VALIDATE moves its path at drive and full, and sends none at guard', () => {
  const run = { attend: 'stand', countdownS: 3 };
  const params = { limits: { powerCap: 0.4 } };
  assert.equal(S.soloStartParams('VMAX', params, 'none', run), params, 'none: the same object (byte-identical testStart)');
  assert.equal(S.soloStartParams('VMAX', params, 'drive', null), params, 'no descriptor: the same object');
  assert.deepEqual(S.soloStartParams('VMAX', params, 'guard', run), { limits: { powerCap: 0.4 }, run });
  assert.deepEqual(S.soloStartParams('VMAX', params, 'drive', run), { limits: { powerCap: 0.4 }, run });
  assert.deepEqual(params, { limits: { powerCap: 0.4 } }, 'the page params are not changed');
  const v = validationParams('kinetic', 'Line');
  assert.deepEqual(v, { run: 'Line' }, 'the page keeps the path in params.run');
  assert.equal(S.soloStartParams('VALIDATE', v, 'guard', run), v, '1.9.0 to 1.9.2 read params.run as the path');
  assert.deepEqual(S.soloStartParams('VALIDATE', v, 'drive', run), { run, path: 'Line' });
  assert.deepEqual(S.soloStartParams('VALIDATE', validationParams('pedro2', 'Line'), 'full', run), { run, path: 'Line', follower: 'pedro2' });
  assert.equal(S.soloStartParams('VALIDATE', v, 'none', run), v);
});

test('the prompt table matches the library strings (DriveProc, MechanismProc, DriveSetupTests, DriveFfCheck)', () => {
  const drive = readRepo('robot/src/com/kinetic/tuning/DriveProc.java');
  const mech = readRepo('robot/src/com/kinetic/tuning/MechanismProc.java');
  const setup = readRepo('robot/src/com/kinetic/tuning/DriveSetupTests.java');
  const ffCheck = readRepo('robot/src/com/kinetic/tuning/DriveFfCheck.java');
  assert.ok(drive.includes(`CHECK_IN_PROMPT = "${S.PROMPTS.checkIn}";`));
  assert.ok(drive.includes(`REVIEW_PROMPT = "${S.PROMPTS.review}";`));
  assert.ok(drive.includes('REVIEW_KEEP = "keep", REVIEW_AGAIN = "again", REVIEW_DISCARD = "discard";'));
  assert.ok(drive.includes(`prompt = "${S.PROMPTS.gatePrefix}" + label + " (power up to "`));
  assert.ok(mech.includes(`prompt = "${S.PROMPTS.gatePrefix}" + label + (`));
  assert.ok(setup.includes(`"${S.PROMPTS.mark}"`));
  assert.ok(ffCheck.includes(`"${S.PROMPTS.resume}"`));
});

test('soloPrompt, the prompt line, its keys, and which prompts pause the clock', () => {
  const gate = S.soloPrompt('press A to start the forward run (power up to 0.6)');
  assert.deepEqual(gate, { kind: 'gate', text: 'press A to start the forward run (power up to 0.6)' });
  assert.equal(S.promptLine(gate), 'On the gamepad, press A to start the forward run (power up to 0.6).');
  assert.deepEqual(S.promptKeys(gate), ['a']);
  assert.equal(S.promptPauses(gate), true);
  const review = S.soloPrompt(S.PROMPTS.review);
  assert.equal(review.kind, 'review');
  assert.equal(S.promptLine(review), 'On the gamepad, press A to keep the result, X to run again, or B to discard it.');
  assert.deepEqual(S.promptKeys(review), ['a', 'x', 'b']);
  assert.equal(S.promptPauses(review), true);
  const checkIn = S.soloPrompt('press A to keep going');
  assert.equal(checkIn.kind, 'checkIn');
  assert.equal(S.promptPauses(checkIn), false, 'a check-in does not stop the robot');
  assert.equal(S.promptLine(checkIn), 'On the gamepad, press A to keep going.');
  assert.equal(S.soloPrompt('pushed: press A at the mark, or hold still to finish (tape 1 in)').kind, 'mark');
  assert.equal(S.promptLine(S.soloPrompt(S.PROMPTS.mark)), 'On the gamepad, press A at the mark, or hold still to finish.', 'the still view has no line of its own');
  assert.equal(S.promptLine(S.soloPrompt(`${S.PROMPTS.mark} (tape 1 in)`)), 'On the gamepad, press A at the mark, or hold still to finish (tape 1 in).');
  assert.equal(S.promptLine(S.soloPrompt(S.PROMPTS.resume)), null, 'the reposition phase line already shows');
  assert.equal(S.soloPrompt('repositioning: press A to resume').kind, 'resume');
  assert.equal(S.soloPrompt('repositioning: press B to resume'), null, 'the older non-solo resume is not a solo prompt');
  for (const m of [null, '', 'forward', 'waiting for a push', 'Stopped: X, B, or BACK was pressed.']) assert.equal(S.soloPrompt(m), null, String(m));
  assert.deepEqual(S.promptKeys(null), []);
});

test('the paused clock: the A wait and the review are left out of the time shown', () => {
  const c = S.createPauseClock();
  assert.equal(c.update(0.5, false), 0.5);
  assert.equal(c.update(1.0, true), 1.0, 'the wait starts');
  assert.equal(c.update(9.0, true), 1.0, 'stands still while the robot waits');
  assert.equal(c.update(10.0, false), 1.0, 'goes on from there');
  assert.equal(c.update(11.0, false), 2.0);
  assert.equal(c.update(12.0, true), 3.0);
  assert.equal(c.update(20.0, false), 3.0);
});

test('reviewOf: keep, again, and discard; anything else is no review', () => {
  assert.equal(S.reviewOf({ review: 'keep' }), 'keep');
  assert.equal(S.reviewOf({ review: 'again' }), 'again');
  assert.equal(S.reviewOf({ review: 'discard' }), 'discard');
  for (const v of [null, undefined, {}, { review: 'Keep' }, { review: 1 }]) assert.equal(S.reviewOf(v), null);
  assert.equal(S.DISCARDED_TEXT, 'Result discarded from the gamepad.');
});

test('legends: "X or B" only when the robot reads B; the default arguments keep the older text', () => {
  assert.equal(R.legendText('powered', true, true), 'To stop: any key, a click, STOP, or gamepad X or B. If it does not stop, press STOP on the Driver Station. If that fails, turn off the robot\'s main power switch if you can reach it safely.');
  assert.equal(R.legendText('hand', true, true), 'To stop: Esc, STOP, or gamepad X or B.');
  assert.equal(R.legendText('powered', true), R.LEGENDS.powered);
  assert.equal(R.legendText('powered', false, true), R.LEGENDS_NO_PAD.powered, 'no gamepad stop: no B either');
  assert.equal(R.hintFor('stand', false, true, true), 'Starts after a short countdown. To stop: any key, a click, STOP, or gamepad X or B.');
  assert.equal(R.hintFor('stand', false, true), 'Starts after a short countdown. To stop: any key, a click, STOP, or gamepad X.');
  assert.equal(R.runStateWord('waiting'), 'Waiting');
});

test('pins: Run options locks the hold switch for the robot code, and the stored setting is what it edits', () => {
  assert.equal(S.ROBOT_REQUIRES_HOLD, 'Your robot code requires holding the button (Kinetic.tuning.requireHold).');
  const opts = read('src/tuning/RunOptions.tsx');
  assert.match(opts, /const s = useStoredRunSettings\(\);/);
  assert.match(opts, /checked=\{s\.requireHold \|\| robotHold\}/);
  assert.match(opts, /disabled=\{robotHold\}/);
  assert.match(opts, /\{robotHold \? ROBOT_REQUIRES_HOLD : /);
  const rs = read('src/tuning/runSettings.ts');
  assert.match(rs, /normalizeRunSettings\(\{ \.\.\.getStoredRunSettings\(\), \.\.\.patch \}\)/, 'saving never stores the robot flag');
  assert.match(rs, /return s\.status === 'connected' && robotRequiresHold\(s\.hello\);/);
});

test('pins: the answer buttons are simulator-only and never stop the run', () => {
  const tc = read('src/tuning/TestControls.tsx');
  assert.match(tc, /answers=\{simulator && robotPrompt \? \{ keys: promptKeys\(robotPrompt\), onAnswer: pressSimButton \} : null\}/);
  const ov = read('src/tuning/RunOverlay.tsx');
  assert.match(ov, /className="btn small ro-answer"\n\s+data-run-nostop=""/);
  const remote = read('src/tuning/useGamepadRemote.ts');
  assert.match(remote, /s\.hello\?\.robot\?\.sim === true && !robotRequestsBlocked\(s\)/);
});
