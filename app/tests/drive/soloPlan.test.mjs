// Unit tests for the one-person plan of Drive Tuning (SOLO-TESTING-SPEC §4.1, §4.2, §2.5, §2.6, §9;
// app/src/pages/drivetuning/soloPlan.ts): each test's start kind, the time budgets and the walk-up power limit sent
// through TestOptions (and only there), stillS for hand tests, the SPIN_OFFSETS default, the push lane and the short-push
// rule, the tape pre-fill, the automatic accept, and the source wiring of the Run tests and Confirm cards.  Pure: no DOM.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  autoAccepts,
  confirmCapS,
  confirmInstruction,
  confirmKind,
  CONFIRM_HOLD_CAP_S,
  displayCapS,
  endsAwayFromStart,
  HAND_STILL_S,
  hasWalkUpCap,
  initialVariant,
  isCapRefusal,
  isShortPush,
  movedFromSamples,
  pushedText,
  pushLaneIn,
  pushMovedIn,
  readsStillS,
  shortPushText,
  endsByPersonStop,
  HOLD_HOW,
  isPersonStop,
  LIVE_EDIT_HOW,
  runFinished,
  soloBudgetS,
  soloDefaultVariant,
  soloHow,
  soloInstruction,
  soloKind,
  soloOptions,
  soloWatch,
  SOLO_BUDGET_S,
  tapePrefill,
  usesTape,
  WALK_UP_CAP,
} from '../../src/pages/drivetuning/soloPlan.ts';
import { POWERED, runCardParams, TEST_INFO, testParams, VALIDATION_WORDS, variantsFor } from '../../src/pages/drivetuning/testPlan.ts';
import { STOP_REASON_BLUR, STOP_REASON_CLICK, STOP_REASON_FROZEN_POSE, STOP_REASON_GAMEPAD, STOP_REASON_GAMEPAD_LOST, STOP_REASON_KEY } from '../../src/tuning/runModel.ts';
import { STOP_REASON_BUTTON, STOP_REASON_ESC, STOP_REASON_RELEASED } from '../../src/robot/testSessionCore.ts';

const APP = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(APP, rel), 'utf8');
/** The Run tests step and its parts, in the order they are used. */
const RUN_FILES = ['RunStep.tsx', 'cardChord.ts', 'RunTestCard.tsx', 'LivePanel.tsx', 'ResultCard.tsx', 'FeedbackGains.tsx'];
const readRun = () => RUN_FILES.map((f) => read(`src/pages/drivetuning/${f}`)).join('\n');

const TESTS = Object.keys(TEST_INFO);
const BUDGETED = ['FEEDBACK', 'PIDF_LOOP', 'CENTRIPETAL', 'FF_CHECK', 'LOCALIZATION'];
const KINDS = new Set(['read', 'hand', 'stand', 'walk', 'hold']);
const click = { requireHold: false, someoneAtLaptop: false };
const hold = { requireHold: true, someoneAtLaptop: false };

// ------------------------------------------------------------------------------------------------ kinds

test('every Run tests variant has a start kind: hand variants are Hand, the hold loops and Localization are Walk-up', () => {
  for (const t of TESTS) {
    for (const v of TEST_INFO[t].variants) {
      const k = soloKind(t, v.id);
      assert.ok(KINDS.has(k), `${t} ${v.id}`);
      assert.notEqual(k, 'hold', `${t} ${v.id}: hold is the setting's path, never a test's kind`);
      assert.notEqual(k, 'read', `${t} ${v.id}: every drive test moves the robot`);
      if (v.hand) assert.equal(k, 'hand', `${t} ${v.id}`);
      else if (t === 'LOCALIZATION' || (t === 'PIDF_LOOP' && (v.id === 'translational' || v.id === 'heading'))) assert.equal(k, 'walk', `${t} ${v.id}`);
      else assert.equal(k, 'stand', `${t} ${v.id}`);
    }
  }
  assert.equal(soloKind('PIDF_LOOP', 'drive'), 'stand');
  assert.equal(soloKind('PUSH_FORWARD'), 'hand');
  assert.equal(soloKind('RAMP_FORWARD'), 'stand');
  assert.equal(soloKind('NOT_A_TEST'), 'stand');
});

test('every Confirm run has a kind: Hold is Walk-up, every route is Stand-back', () => {
  for (const run of Object.keys(VALIDATION_WORDS)) {
    assert.equal(confirmKind(run), run === 'Hold' ? 'walk' : 'stand', run);
    assert.equal(confirmInstruction(run), run === 'Hold' ? 'Walk to the robot. Push it when it starts holding.' : 'Stand back.');
    assert.equal(confirmCapS(run), run === 'Hold' ? CONFIRM_HOLD_CAP_S : undefined);
  }
});

test('SPIN_OFFSETS opens on Turn by hand; other tests open on their first offered variant', () => {
  assert.equal(soloDefaultVariant('SPIN_OFFSETS'), 'hand');
  assert.equal(TEST_INFO.SPIN_OFFSETS.variants.some((v) => v.id === 'hand'), true);
  assert.equal(initialVariant('SPIN_OFFSETS', variantsFor('SPIN_OFFSETS', 'mecanum')), 'hand');
  assert.equal(soloKind('SPIN_OFFSETS', initialVariant('SPIN_OFFSETS', variantsFor('SPIN_OFFSETS', 'mecanum'))), 'hand');
  for (const t of TESTS.filter((x) => x !== 'SPIN_OFFSETS')) {
    const offered = variantsFor(t, 'mecanum');
    assert.equal(soloDefaultVariant(t), undefined, t);
    assert.equal(initialVariant(t, offered), offered[0]?.id ?? 'default', t);
  }
  assert.equal(initialVariant('SPIN_OFFSETS', [{ id: 'powered' }]), 'powered');
  assert.equal(initialVariant('IMU', []), 'default');
});

test('each instruction line is one short sentence for its kind', () => {
  assert.equal(soloInstruction('PUSH_FORWARD'), 'Push the robot straight forward to the end tape.');
  assert.equal(soloInstruction('PUSH_LATERAL'), 'Push the robot straight to its left to the end tape.');
  assert.equal(soloInstruction('LOCALIZATION'), 'Walk to the robot. Drive it with gamepad 1 when it starts.');
  assert.equal(soloInstruction('PIDF_LOOP', 'heading'), 'Walk to the robot. Push it when it starts holding.');
  assert.equal(soloInstruction('RAMP_FORWARD'), 'Stand back.');
  for (const t of TESTS) for (const v of TEST_INFO[t].variants) assert.match(soloInstruction(t, v.id), /^[A-Z][^]*\.$/, `${t} ${v.id}`);
});

// ------------------------------------------------------------------------------------------------ limits

test('the time budget goes only to the five budgeted tests, and only in click mode', () => {
  assert.deepEqual(Object.keys(SOLO_BUDGET_S).sort(), [...BUDGETED].sort());
  assert.deepEqual(SOLO_BUDGET_S, { FEEDBACK: 45, PIDF_LOOP: 45, CENTRIPETAL: 60, FF_CHECK: 60, LOCALIZATION: 120 });
  for (const t of TESTS) {
    for (const v of TEST_INFO[t].variants) {
      const o = soloOptions({ test: t, variant: v.id, ...click });
      if (BUDGETED.includes(t)) assert.equal(o.timeoutS, SOLO_BUDGET_S[t], `${t} ${v.id}`);
      else assert.equal('timeoutS' in o, false, `${t} ${v.id}`);
      assert.equal('timeoutS' in soloOptions({ test: t, variant: v.id, ...hold }), false, `${t} ${v.id} with Require holding`);
      const p = testParams(t, { drive: 'mecanum' }, { variant: v.id, ...o });
      const limits = p.limits ?? {};
      if (BUDGETED.includes(t)) assert.equal(limits.timeoutS, SOLO_BUDGET_S[t], `${t} ${v.id} params`);
      else assert.equal('timeoutS' in limits, false, `${t} ${v.id} params`);
    }
  }
  assert.equal(soloBudgetS('RAMP_FORWARD'), undefined);
});

test('no Confirm run carries a time budget or a power cap (no solo options are built for VALIDATE)', () => {
  const src = read('src/pages/drivetuning/ConfirmStep.tsx');
  assert.doesNotMatch(src, /timeoutS/);
  assert.doesNotMatch(src, /powerCap/);
  assert.doesNotMatch(src, /soloOptions/);
  assert.doesNotMatch(src, /holdToRun: true/);
  for (const run of Object.keys(VALIDATION_WORDS)) assert.equal(hasWalkUpCap('VALIDATE', run), false, run);
});

test('the walk-up limit applies only to the PIDF hold loops in click mode, and lifts for one run on request', () => {
  for (const t of TESTS) {
    for (const v of TEST_INFO[t].variants) {
      const loop = t === 'PIDF_LOOP' && (v.id === 'translational' || v.id === 'heading');
      assert.equal(hasWalkUpCap(t, v.id), loop, `${t} ${v.id}`);
      const o = soloOptions({ test: t, variant: v.id, ...click });
      if (loop) assert.equal(o.powerCap, WALK_UP_CAP, `${t} ${v.id}`);
      else assert.equal('powerCap' in o, false, `${t} ${v.id}`);
      assert.equal('powerCap' in soloOptions({ test: t, variant: v.id, ...hold }), false, `${t} ${v.id} with Require holding`);
    }
  }
  assert.equal(WALK_UP_CAP, 0.5);
  // A lower typed cap is kept; a higher one never lifts the limit; "Run without the 0.5 limit" sends 1.
  assert.equal(soloOptions({ test: 'PIDF_LOOP', variant: 'heading', ...click, typedCap: 0.3 }).powerCap, 0.3);
  assert.equal(soloOptions({ test: 'PIDF_LOOP', variant: 'heading', ...click, typedCap: 0.9 }).powerCap, 0.5);
  assert.equal(soloOptions({ test: 'PIDF_LOOP', variant: 'heading', ...click, withoutLimit: true }).powerCap, 1);
  // Otherwise the typed cap passes through when valid.
  assert.equal(soloOptions({ test: 'RAMP_FORWARD', ...click, typedCap: 0.7 }).powerCap, 0.7);
  assert.equal('powerCap' in soloOptions({ test: 'RAMP_FORWARD', ...click, typedCap: 1.4 }), false);
  assert.equal(soloOptions({ test: 'PIDF_LOOP', variant: 'heading', ...hold, typedCap: 0.8 }).powerCap, 0.8);
  // The limit reaches the command.
  const p = testParams('PIDF_LOOP', { drive: 'mecanum' }, { variant: 'translational', ...soloOptions({ test: 'PIDF_LOOP', variant: 'translational', ...click }) });
  assert.deepEqual(p.limits, { powerCap: 0.5, timeoutS: 45 });
});

test('the robot refusal for a cap below 1 is recognized; other messages are not', () => {
  assert.equal(isCapRefusal('This follower cannot hold a power cap below 1 on it: set the cap to 1.'), true);
  assert.equal(isCapRefusal('The robot did not move.'), false);
  assert.equal(isCapRefusal(null), false);
  assert.equal(isCapRefusal(undefined), false);
});

test('"Run without the 0.5 limit" is one laptop run and never a chord start', () => {
  const src = readRun();
  assert.match(src, /Run without the 0\.5 limit/);
  // The chord refuses while it is pending; every end clears it.
  assert.match(src, /useCardChord\(test, startRef, \(\) => \(withoutLimitRef\.current \?/);
  assert.match(src, /const onEnded = \(end: RunEnd\) => \{\s*setWithoutLimit\(false\);/);
  assert.match(src, /startRef\.current\('laptop'\)/);
});

test('hand tests that end on stillness get 4 s unless someone is at the laptop; nothing else gets stillS', () => {
  assert.equal(HAND_STILL_S, 4);
  for (const t of TESTS) {
    for (const v of TEST_INFO[t].variants) {
      const reads = readsStillS(t, v.id);
      if (reads) assert.equal(v.hand, true, `${t} ${v.id}`);
      const o = soloOptions({ test: t, variant: v.id, ...click });
      if (reads) assert.equal(o.stillS, HAND_STILL_S, `${t} ${v.id}`);
      else assert.equal('stillS' in o, false, `${t} ${v.id}`);
      assert.equal('stillS' in soloOptions({ test: t, variant: v.id, requireHold: false, someoneAtLaptop: true }), false, `${t} ${v.id} with someone at the laptop`);
    }
  }
  assert.equal(readsStillS('PUSH_FORWARD'), true);
  assert.equal(readsStillS('PUSH_LATERAL'), true);
  assert.equal(readsStillS('SPIN_OFFSETS', 'hand'), true);
  assert.equal(readsStillS('OCTOQUAD'), true);
  assert.equal(testParams('PUSH_FORWARD', {}, soloOptions({ test: 'PUSH_FORWARD', ...click })).stillS, 4);
  assert.equal('stillS' in testParams('PUSH_FORWARD', {}, soloOptions({ test: 'PUSH_FORWARD', ...click, someoneAtLaptop: true })), false);
});

test('runCardParams carries the solo options to the command', () => {
  const o = soloOptions({ test: 'FEEDBACK', ...click });
  const p = runCardParams({ test: 'FEEDBACK', profile: 'kinetic', drive: 'mecanum', base: { drive: 'mecanum' }, opts: { variant: undefined, ...o } });
  assert.deepEqual(p.limits, { timeoutS: 45 });
  const q = runCardParams({ test: 'RAMP_FORWARD', profile: 'kinetic', drive: 'mecanum', base: {}, opts: soloOptions({ test: 'RAMP_FORWARD', ...click }) });
  assert.equal('limits' in q, false);
  assert.equal('stillS' in q, false);
});

test('the progress bar cap is the budget when sent, else the robot cap where known', () => {
  for (const t of BUDGETED) assert.equal(displayCapS(t), SOLO_BUDGET_S[t], t);
  assert.equal(displayCapS('FEEDBACK', undefined, true), 120);
  assert.equal(displayCapS('LOCALIZATION', undefined, true), 300);
  assert.equal(displayCapS('SPIN_OFFSETS', 'hand'), 60);
  assert.equal(displayCapS('PUSH_FORWARD'), 60);
  assert.equal(displayCapS('RAMP_FORWARD'), undefined);
});

test('the frozen-position watch: Directions is exempt, the ramps arm after motion, inches per tick passes when known', () => {
  assert.deepEqual(soloWatch('DIRECTIONS'), { exempt: true });
  assert.equal(soloWatch('RAMP_FORWARD').armAfterMotion, true);
  assert.equal(soloWatch('BRAKE').armAfterMotion, false);
  assert.equal(soloWatch('IMU').needsPose, false);
  assert.equal(soloWatch('BRAKE').needsPose, true);
  assert.equal(soloWatch('BRAKE', 0.002).inPerTick, 0.002);
  assert.equal('inPerTick' in soloWatch('BRAKE', 0), false);
  assert.equal(soloWatch('VALIDATE').needsPose, true);
  // The encoder rule reads drive-wheel ticks: a pod localizer's inches per tick is left out.
  assert.equal(soloWatch('BRAKE', 0.002, 'driveEncoders').inPerTick, 0.002);
  for (const loc of ['deadWheels2', 'deadWheels3', 'pinpoint', 'otos', 'octoquad', 'teamFactory']) assert.equal('inPerTick' in soloWatch('BRAKE', 0.002, loc), false, loc);
});

// ------------------------------------------------------------------------------------------------ the card's how line

test('the how line fits the run: click text, the band view for live edit, and the hold words on the hold path', () => {
  const plain = { liveEdit: false, holdPath: false };
  // Click mode: the test's own line; a powered variant of a hand-worded test reads as any powered test.
  assert.equal(soloHow('RAMP_FORWARD', undefined, plain), TEST_INFO.RAMP_FORWARD.how);
  assert.equal(soloHow('LOCALIZATION', undefined, plain), TEST_INFO.LOCALIZATION.how);
  assert.equal(soloHow('SPIN_OFFSETS', 'hand', plain), TEST_INFO.SPIN_OFFSETS.how);
  assert.equal(soloHow('SPIN_OFFSETS', 'powered', plain), POWERED);
  assert.equal(soloHow('OTOS', 'angularPowered', plain), POWERED);
  // A live-edit run is a band view: any key or a click does not stop it, so the line never says so.
  const live = soloHow('FEEDBACK', 'default', { liveEdit: true, holdPath: false });
  assert.equal(live, LIVE_EDIT_HOW);
  assert.doesNotMatch(live, /any key|a click/i);
  // The hold path: no countdown, no any key, no budget, no chord.
  for (const t of TESTS) {
    for (const v of TEST_INFO[t].variants) {
      const h = soloHow(t, v.id, { liveEdit: false, holdPath: true });
      if (v.hand) {
        assert.equal(h, TEST_INFO[t].how, `${t} ${v.id}`);
        continue;
      }
      assert.doesNotMatch(h, /countdown|Any key|a click|seconds|minutes|LB and RB/, `${t} ${v.id}`);
      assert.match(h, /Hold the run button/, `${t} ${v.id}`);
    }
  }
  assert.equal(soloHow('RAMP_FORWARD', undefined, { liveEdit: false, holdPath: true }), HOLD_HOW);
  assert.equal(soloHow('NOT_A_TEST', undefined, plain), '');
});

// ------------------------------------------------------------------------------------------------ runs the person ends

test('a stop by the person is the normal end of Localization, Feedback, and the hold loops; other stops stay flagged', () => {
  assert.equal(endsByPersonStop('LOCALIZATION'), true);
  assert.equal(endsByPersonStop('FEEDBACK', 'rr1'), true);
  assert.equal(endsByPersonStop('PIDF_LOOP', 'translational'), true);
  assert.equal(endsByPersonStop('PIDF_LOOP', 'heading'), true);
  assert.equal(endsByPersonStop('PIDF_LOOP', 'drive'), false);
  assert.equal(endsByPersonStop('RAMP_FORWARD'), false);
  for (const r of [STOP_REASON_KEY, STOP_REASON_CLICK, STOP_REASON_GAMEPAD, STOP_REASON_ESC, STOP_REASON_BUTTON, STOP_REASON_RELEASED]) assert.equal(isPersonStop(r), true, r);
  for (const r of [STOP_REASON_BLUR, STOP_REASON_FROZEN_POSE, STOP_REASON_GAMEPAD_LOST, 'Stopped: you left Drive Tuning.', null, undefined, '']) assert.equal(isPersonStop(r), false, String(r));
  // A stopped run reports ok false (KineticTestRunner.end): the person's stop still counts as finished there.
  assert.equal(runFinished('LOCALIZATION', 'default', false, STOP_REASON_GAMEPAD), true);
  assert.equal(runFinished('PIDF_LOOP', 'heading', false, STOP_REASON_KEY), true);
  assert.equal(runFinished('LOCALIZATION', 'default', false, STOP_REASON_BLUR), false);
  assert.equal(runFinished('LOCALIZATION', 'default', false, STOP_REASON_FROZEN_POSE), false);
  assert.equal(runFinished('RAMP_FORWARD', undefined, false, STOP_REASON_KEY), false);
  assert.equal(runFinished('RAMP_FORWARD', undefined, true, null), true);
  assert.equal(runFinished('LOCALIZATION', 'default', true, null), true);
  assert.equal(runFinished('LOCALIZATION', 'default', false, null), false);
});

// ------------------------------------------------------------------------------------------------ pushes

test('pushes: a 48 in lane, the tape pre-filled with it, and a short push under 60 percent', () => {
  assert.equal(pushLaneIn('PUSH_FORWARD'), 48);
  assert.equal(pushLaneIn('PUSH_LATERAL'), 48);
  assert.equal(pushLaneIn('RAMP_FORWARD'), null);
  assert.equal(tapePrefill('PUSH_FORWARD'), '48');
  assert.equal(tapePrefill('PUSH_LATERAL'), '48');
  assert.equal(tapePrefill('OTOS'), '');
  assert.equal(usesTape('PUSH_FORWARD'), true);
  assert.equal(usesTape('OTOS', 'linear'), true);
  assert.equal(usesTape('OTOS', 'angular'), false);
  assert.equal(usesTape('RAMP_FORWARD'), false);
  assert.equal(isShortPush(24, 48), true);
  assert.equal(isShortPush(28.7, 48), true);
  assert.equal(isShortPush(28.8, 48), false);
  assert.equal(isShortPush(41.8, 48), false);
  assert.equal(isShortPush(-24, 48), true);
  assert.equal(isShortPush(null, 48), false);
  assert.equal(isShortPush(24, null), false);
  assert.equal(pushedText(41.83, 48), 'Pushed 41.8 in of 48');
  assert.equal(shortPushText(24, 48), 'Short push: the robot moved 24 in of 48. Push again.');
});

test('the distance a push moved comes from the robot value, else the first and last pose in the samples', () => {
  const cols = ['t', 'x', 'y'];
  const rows = [
    [0, NaN, NaN],
    [0.1, 0, 0],
    [0.2, 30, 40],
  ];
  assert.equal(movedFromSamples(cols, rows), 50);
  assert.equal(movedFromSamples(null, rows), null);
  assert.equal(movedFromSamples(['t', 'v'], [[0, 1]]), null);
  assert.equal(pushMovedIn({ distanceIn: -42 }, cols, rows), 42);
  assert.equal(pushMovedIn({}, cols, rows), 50);
});

test('the tests that leave the robot away from its start tape say to put it back', () => {
  assert.equal(endsAwayFromStart('PUSH_FORWARD'), true);
  assert.equal(endsAwayFromStart('RAMP_FORWARD'), true);
  assert.equal(endsAwayFromStart('OTOS', 'linear'), true);
  assert.equal(endsAwayFromStart('SPIN_OFFSETS', 'hand'), false);
  assert.equal(endsAwayFromStart('IMU'), false);
});

// ------------------------------------------------------------------------------------------------ accepting

test('hand results are never accepted by themselves; good finished powered results are', () => {
  const good = { liveEdit: false, ok: true, flagged: false, finished: true };
  assert.equal(autoAccepts({ kind: 'hand', ...good }), false);
  assert.equal(autoAccepts({ kind: 'stand', ...good }), true);
  assert.equal(autoAccepts({ kind: 'walk', ...good }), true);
  assert.equal(autoAccepts({ kind: 'stand', ...good, flagged: true }), false);
  assert.equal(autoAccepts({ kind: 'stand', ...good, finished: false }), false);
  assert.equal(autoAccepts({ kind: 'stand', ...good, ok: false }), false);
  assert.equal(autoAccepts({ kind: 'stand', ...good, liveEdit: true }), false);
  for (const t of TESTS) {
    for (const v of TEST_INFO[t].variants.filter((x) => x.hand)) assert.equal(autoAccepts({ kind: soloKind(t, v.id), ...good }), false, `${t} ${v.id}`);
  }
});

// ------------------------------------------------------------------------------------------------ source wiring

test('the Run tests card renders its own TestControls with an explicit kind and never calls testSession.start', () => {
  const src = readRun();
  assert.match(src, /<TestControls\s[^>]*?kind=\{kind\}/);
  assert.match(src, /const kind = soloKind\(test, variant\);/);
  assert.match(src, /startRef=\{startRef\}/);
  assert.match(src, /escToStop=\{false\}/);
  assert.match(src, /showFault=\{false\}/);
  assert.match(src, /soloOptions\(\{/);
  assert.match(src, /opts: \{ variant, distanceIn: numOrUndef\(distance\), powerCap: solo\.powerCap, timeoutS: solo\.timeoutS, stillS: solo\.stillS \}/);
  assert.match(src, /useState\(\(\) => initialVariant\(test, variants\)\)/);
  assert.match(src, /useState\(\(\) => tapePrefill\(test\)\)/);
  assert.match(src, /Pushed to \(in\)/);
  assert.doesNotMatch(src, /testSession\.start\(/);
  assert.doesNotMatch(src, /useGamepadRemote\(/);
});

test('the Confirm card renders its own Run route with its kind; the page holds the gamepad remote once', () => {
  const src = read('src/pages/drivetuning/ConfirmStep.tsx');
  assert.match(src, /<TestControls\s[^>]*?kind=\{runKind\}/);
  assert.match(src, /const runKind = confirmKind\(kind\);/);
  assert.match(src, /Run route: \$\{kind\}/);
  assert.match(src, /Press Run route to drive it\./);
  assert.doesNotMatch(src, /testSession\.start\(/);
  assert.doesNotMatch(src, /useGamepadRemote\(/);
  const page = read('src/pages/DriveTuningPage.tsx');
  assert.equal(page.match(/useGamepadRemote\(/g)?.length, 1);
  assert.match(page, /useGamepadRemote\(DRIVE_TUNING_PAGE\)/);
  assert.doesNotMatch(page, /dt-armed/);
});

test('a result never starts a test: Next only selects (and clears the chord target), and an accepted push uses the tape shown at Accept', () => {
  const src = readRun();
  // "Next" selects the next test and clears the gamepad chord target; it never calls a start.
  assert.match(src, /if \(next\) useDrivePage\.setState\(\{ selectedTest: next\.test, chordKey: null \}\);/);
  const onNext = src.slice(src.indexOf('onNext={() => {'), src.indexOf('onNext={() => {') + 300);
  assert.doesNotMatch(onNext, /startRef/);
  // The only starts outside the card's Start: Run again (a short push) and the one run without the 0.5 limit.
  assert.equal((src.match(/startRef\.current\?\.\('laptop'\)|startRef\.current\('laptop'\)/g) ?? []).length, 2);
  // The result re-analyzes with the tape value on screen, and the field sits beside Accept.
  assert.match(src, /typedDistanceIn: tapeIn \?\? record\.inputs\?\.typedDistanceIn/);
  const actions = src.slice(src.indexOf('<div className="dt-actions">'), src.indexOf('Export CSV'));
  assert.match(actions, /Pushed to \(in\)/);
  assert.match(actions, /data-accept/);
  // The automatic accept is decided once per run, on a timer keyed on the run (not on every page update).
  assert.match(src, /\}, \[handled, testActive, record\.id, record\.time, record\.run\]\);/);
  assert.match(src, /autoAccepts\(\{ kind, liveEdit, ok: a\.ok, flagged: verdict\.flagged \|\| shortPush, finished, holdMode \}\)/);
});

test('the Pedro bridge Continue counts down 3 s first and sends nothing before 0', () => {
  const src = ['BridgePanel.tsx', 'BridgeConfirmCard.tsx', 'bridgeCountdown.ts', 'BridgeStepCards.tsx'].map((f) => read(`src/pages/drivetuning/${f}`)).join('\n');
  assert.match(src, /The step’s OpMode starts 3 seconds after Continue\. Any key or a click cancels it before then\./);
  assert.doesNotMatch(src, /The step’s OpMode starts by itself after Continue\./);
  // onContinue runs only from the countdown's fire, after the gate (the block reason and focus) is asked again.
  assert.match(src, /cd\.start\(gate, \(\) => latest\.current\.onContinue\(card\.requestId\), startKey\)/);
  // The robot gate (competition mode, the desktop block, a send in flight) is read fresh every second and at 0.
  assert.match(src, /if \(now\.disabled\) return now\.blockedReason \?\? CANCELLED_TEXT;/);
  assert.match(src, /seconds: 3,/);
  assert.match(src, /startFocusOk\(document\) \? null : REFUSE_FOCUS/);
  assert.equal((src.match(/onContinue\(card\.requestId\)/g) ?? []).length, 1);
});

test('the result card: a person-ended run is finished, a short push can still be accepted, and the tape resets per run', () => {
  const src = readRun();
  assert.match(src, /const finished = runFinished\(record\.test, record\.variant, record\.run\.ok, record\.stopReason\);/);
  // A short push offers Run again first and Accept anyway beside it (the localizer may be what reads short).
  const short = src.slice(src.indexOf('{shortPush ? ('), src.indexOf('Export CSV'));
  assert.ok(short.indexOf('data-run-again') >= 0 && short.indexOf('data-run-again') < short.indexOf('data-accept'));
  // A new run of the test puts the lane back in "Pushed to (in)".
  assert.match(src, /setTape\(tapePrefill\(test\)\);/);
  // The how line comes from soloPlan (live edit and the hold path have their own words).
  assert.match(src, /soloHow\(test, variant, \{ liveEdit: gainInputs, holdPath \}\)/);
  // The watch gets the localizer, so a pod's inches per tick never reaches the drive-wheel rule.
  assert.match(src, /soloWatch\(test, known\.inPerTick, setup\?\.localizer\)/);
});
