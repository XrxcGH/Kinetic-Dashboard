// Tests for the Pedro Pathing 2.x analysis branch and run-test entries (item 10 S46 with d2-p2's W10 report;
// DRIVE-TUNING-SPEC §3.5, §3.11): VMAX gives xVelocity and yVelocity; DECEL gives the signed forward and lateral
// zero-power accelerations through estimators.ts DecelMode 'pedro2'; PIDF_LOOP, PREDICTIVE_BRAKE, and CENTRIPETAL
// report what they measured without a writable value until the 2.x library is checked, and their TEST_INFO entries
// send the params DriveLoopTests reads.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NO_TARGET_NOTE } from '../../src/pages/drivetuning/analysisHelpers.ts';
import { PEDRO2_READ_ONLY_NOTE } from '../../src/pages/drivetuning/analyzePedro2.ts';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';
import { isFullPower, requiredVariants, spaceText, TEST_INFO, testParams, variantsFor } from '../../src/pages/drivetuning/testPlan.ts';
import { naturalDeceleration } from '../../src/tuning/drive/estimators.ts';
import { pedro2Map } from '../../src/tuning/drive/profiles/pedro2.ts';
import { testOrder } from '../../src/tuning/drive/order.ts';

const DRIVE = fileURLToPath(new URL('../fixtures/drive/', import.meta.url));
const LOOPS = readFileSync(fileURLToPath(new URL('../../../robot/src/com/kinetic/tuning/DriveLoopTests.java', import.meta.url)), 'utf8');

function fixtureRun(file) {
  const j = JSON.parse(readFileSync(DRIVE + file, 'utf8'));
  return { j, run: { test: j.test, ok: j.result?.ok ?? true, message: j.result?.message ?? null, values: j.result?.values ?? {}, columns: j.columns, rows: j.rows } };
}

const ctx = (extra = {}) => ({ profile: 'pedro2', drive: 'mecanum', localizer: 'pinpoint', ...extra });
const resultKeys = new Set(pedro2Map.targets.map((t) => t.result ?? t.member));

// ------------------------------------------------------------------------------------------------ VMAX and DECEL

test('VMAX gives Pedro 2.x xVelocity and yVelocity (the last-10 estimator), which the target map writes', () => {
  const { run } = fixtureRun('drive-vmax-dt20.json');
  const a = analyzeRun(run, ctx());
  assert.equal(a.ok, true, a.reason ?? '');
  assert.deepEqual(a.values.map((v) => v.key), ['xVelocity', 'yVelocity']);
  assert.equal(a.values[0].value, Math.abs(run.values.forward.maxVelocity));
  assert.equal(a.values[1].value, Math.abs(run.values.left.maxVelocity));
  assert.ok(a.values.every((v) => v.units === 'in/s' && /Pedro/.test(v.estimator)));
  for (const v of a.values) assert.ok(resultKeys.has(v.key), `${v.key} is a pedro2 target`);
  const byKey = Object.fromEntries(pedro2Map.targets.map((t) => [t.result ?? t.member, t]));
  assert.ok(byKey.xVelocity.measuredBy.includes('VMAX') && !byKey.xVelocity.readOnly, 'xVelocity is written (source only)');
  assert.deepEqual(a.produces, ['vmax']);
});

/** Each trial's signed coast acceleration from the samples, as the pedro2 branch computes it. */
function perTrial(run, velocityColumn) {
  const c = (n) => run.columns.indexOf(n);
  const out = [];
  for (const tr of run.values.trials) {
    const rows = run.rows.filter((r) => r[c('trial')] === tr.trial && r[c('phase')] === 1);
    const sgn = Math.sign(tr.cutoffSpeed);
    const r = naturalDeceleration({ t: rows.map((x) => x[c('t')]), v: rows.map((x) => x[c(velocityColumn)] * sgn), mode: 'pedro2' });
    assert.ok(r.ok, r.reason ?? '');
    out.push(r.value);
  }
  return out;
}

test('DECEL forward gives a negative forwardZeroPowerAcceleration through the signed pedro2 estimator', () => {
  const { run } = fixtureRun('drive-decel-dt20.json');
  const a = analyzeRun(run, ctx({ params: { direction: 'forward' } }));
  assert.equal(a.ok, true, a.reason ?? '');
  assert.equal(a.values.length, 1);
  const v = a.values[0];
  assert.equal(v.key, 'forwardZeroPowerAcceleration');
  assert.ok(v.value < 0, `signed: ${v.value}`);
  const per = perTrial(run, 'vx');
  assert.ok(per.every((x) => x < 0));
  assert.ok(Math.abs(v.value - per.reduce((s, x) => s + x, 0) / per.length) < 1e-9, 'the mean of the trials');
  assert.equal(v.n, 3);
  // The same coast through Pedro Pathing 3's Foresight estimator is the size, positive.
  const p3 = analyzeRun(run, { profile: 'pedro3', drive: 'mecanum', localizer: 'pinpoint', params: { direction: 'forward' } }).values[0].value;
  assert.ok(p3 > 0);
  assert.ok(Math.abs(Math.abs(v.value) - p3) / p3 < 0.25, `the two estimators agree roughly: ${v.value} vs ${p3}`);
  assert.ok(a.canon.decelForward > 0, 'the canonical value stays a size');
  assert.ok(a.notes.some((n) => /direction set to left for the lateral value/.test(n)));
  const later = analyzeRun(run, ctx({ params: { direction: 'forward' }, doneVariants: ['left'] }));
  assert.ok(!later.notes.some((n) => /direction set to left/.test(n)));
  assert.equal(pedro2Map.targets.find((t) => t.member === 'forwardZeroPowerAcceleration').valid.sign, 'negative', 'the target wants it negative');
});

test('DECEL left gives lateralZeroPowerAcceleration from the strafe velocity', () => {
  const { run } = fixtureRun('drive-decel-left-dt20.json');
  const a = analyzeRun(run, ctx({ params: { direction: 'left' } }));
  assert.equal(a.ok, true, a.reason ?? '');
  assert.equal(a.values[0].key, 'lateralZeroPowerAcceleration');
  const per = perTrial(run, 'vy');
  assert.ok(Math.abs(a.values[0].value - per.reduce((s, x) => s + x, 0) / per.length) < 1e-9);
  assert.ok(a.values[0].value < 0);
  assert.ok(!a.notes.some((n) => /direction set to left/.test(n)));
});

test('DECEL without samples falls back to the speed lost over the coast time, still negative', () => {
  const { run } = fixtureRun('drive-decel-dt20.json');
  const a = analyzeRun({ ...run, columns: null, rows: [] }, ctx({ params: { direction: 'forward' } }));
  const expect = run.values.trials.map((t) => -(Math.abs(t.cutoffSpeed) - 1) / t.coastS);
  assert.ok(Math.abs(a.values[0].value - expect.reduce((s, x) => s + x, 0) / expect.length) < 1e-9);
  assert.ok(a.notes.some((n) => /no coast samples/.test(n)));
});

test('Pedro 2.x needs DECEL both ways on mecanum (forward and lateral zero-power accelerations)', () => {
  assert.deepEqual(requiredVariants('DECEL', 'pedro2', 'mecanum'), ['forward', 'left']);
  assert.deepEqual(requiredVariants('DECEL', 'pedro2', 'tank'), []);
  assert.deepEqual(requiredVariants('VMAX', 'pedro2', 'mecanum'), []);
});

// ------------------------------------------------------------------------------------------------ the loop kinds

const LOOP_KINDS = ['PIDF_LOOP', 'PREDICTIVE_BRAKE', 'CENTRIPETAL'];

test('RunStep can start the three loop kinds: words, space, and variants with the params DriveLoopTests reads', () => {
  for (const kind of LOOP_KINDS) {
    const info = TEST_INFO[kind];
    assert.ok(info, kind);
    assert.equal(info.test, kind);
    assert.ok(info.what.length > 40 && info.variants.length >= 1, kind);
    assert.match(spaceText(kind, info.variants[0].id).lines[0], /^Clear \d+ by \d+ tiles/, kind);
    assert.ok(variantsFor(kind, 'mecanum', 'pedro2').length >= 1, kind);
  }
  assert.deepEqual(TEST_INFO.PIDF_LOOP.variants.map((v) => v.params.loop), ['translational', 'heading', 'drive']);
  assert.match(LOOPS, /loop must be translational, heading, or drive\./);
  assert.deepEqual(TEST_INFO.CENTRIPETAL.variants.map((v) => v.params.side), ['left', 'right']);
  assert.match(LOOPS, /side must be left or right\./);
  for (const name of ['passes', 'loop', 'side']) assert.match(LOOPS, new RegExp(`DriveTests\\.(num|str)\\(params, "${name}"`), name);
  assert.equal(TEST_INFO.CENTRIPETAL.defaultDistanceIn, 20, 'CENTRIPETAL default distance');
  assert.match(LOOPS, /double defaultDistanceIn\(\) \{ return 20; \}/);
  assert.equal(TEST_INFO.PREDICTIVE_BRAKE.defaultDistanceIn, 72);
  assert.match(LOOPS, /double defaultDistanceIn\(\) \{ return 72; \}/);
  assert.equal(isFullPower('PREDICTIVE_BRAKE'), true, 'its first trials run at full power');
  assert.equal(testParams('PIDF_LOOP', {}, { variant: 'drive' }).loop, 'drive');
  assert.equal(testParams('CENTRIPETAL', {}, { variant: 'right' }).side, 'right');
  const order = testOrder({ profile: 'pedro2', drive: 'mecanum', localizer: 'pinpoint', pedro2Mode: 'predictiveBraking' }).map((s) => s.test);
  for (const k of ['PREDICTIVE_BRAKE', 'CENTRIPETAL']) assert.ok(order.includes(k), k);
});

test('the values the loop kinds measure are read-only targets, and their analysis gives no writable value', () => {
  const measured = pedro2Map.targets.filter((t) => t.measuredBy?.some((k) => LOOP_KINDS.includes(k)));
  assert.ok(measured.length > 0 && measured.every((t) => t.readOnly && t.applies === 'deploy'));
});

/** PREDICTIVE_BRAKE trials from a known curve, distance = 0.05·v + 0.002·v². */
function brakeResult() {
  const powers = [1, 1, 1, 0.9, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2];
  return {
    trials: powers.map((p, i) => {
      const v = 60 * p;
      return { trial: i, power: p, sign: i % 2 ? -1 : 1, speed: v * (i % 2 ? -1 : 1), startIn: 30, brakeIn: 0.05 * v + 0.002 * v * v, brakeAlongIn: 0.05 * v + 0.002 * v * v, brakeS: 0.4, headingChangeDeg: 1, endReason: 'stopped' };
    }),
    brakePower: 0.2,
    driveS: 1,
    distanceIn: 72,
  };
}

test('PREDICTIVE_BRAKE fits kLinear and kQuadratic through the origin and says the values stay read-only', () => {
  const a = analyzeRun({ test: 'PREDICTIVE_BRAKE', ok: true, values: brakeResult(), columns: null, rows: [] }, ctx({ pedro2Mode: 'predictiveBraking' }));
  assert.equal(a.ok, true, a.reason ?? '');
  assert.deepEqual(a.values, [], 'no writable value until H3');
  assert.deepEqual(a.produces, ['predictiveBraking']);
  assert.ok(Math.abs(a.canon.predictiveKLinear - 0.05) < 1e-6);
  assert.ok(Math.abs(a.canon.predictiveKQuadratic - 0.002) < 1e-8);
  assert.ok(a.notes.includes(PEDRO2_READ_ONLY_NOTE));
  assert.ok(!a.notes.includes(NO_TARGET_NOTE), 'not "this library has no setting"');
  assert.equal(a.scatter.model, 'origin');
  const few = analyzeRun({ test: 'PREDICTIVE_BRAKE', ok: false, message: 'Stopped from the app.', values: { trials: brakeResult().trials.slice(0, 2) }, columns: null, rows: [] }, ctx());
  assert.equal(few.ok, false);
  assert.match(few.reason, /^Fewer than three braking trials finished \(Stopped from the app\)\./);
});

test('PIDF_LOOP reports the pushes (hold loops) or the passes (drive loop), read-only', () => {
  const hold = {
    loop: 'translational',
    motion: 'hold',
    disturbances: [
      { index: 0, peakIn: 2.4, overshootIn: 0.3, settleS: 0.5, startS: 1, settled: true },
      { index: 1, peakIn: 3, overshootIn: 0.2, settleS: 0.7, startS: 4, settled: true },
      { index: 2, peakIn: 1.5, overshootIn: 0.1, settleS: null, startS: 8, settled: false },
    ],
    holdScaling: 'followerDefault',
    peakOffsetIn: 3,
    peakHeadingDeg: 2,
  };
  // A hold loop ends when the student lets go (a stop): what was measured still counts.
  const a = analyzeRun({ test: 'PIDF_LOOP', ok: false, message: 'Run button released.', values: hold, columns: null, rows: [] }, ctx());
  assert.equal(a.ok, true, a.reason ?? '');
  assert.deepEqual(a.values, []);
  assert.deepEqual(a.produces, ['pidf']);
  assert.match(a.notes[0], /^Translational loop: 3 pushes, up to 3 in away; it came back with up to 0\.3 in of overshoot and settled in 0\.6 s on average\.$/);
  assert.ok(a.warnings.some((w) => /1 push did not settle/.test(w)));
  assert.ok(a.notes.some((n) => /holdPoint\(pose, false\)/.test(n)));
  assert.ok(a.notes.includes(PEDRO2_READ_ONLY_NOTE));
  const heading = analyzeRun({ test: 'PIDF_LOOP', ok: true, values: { loop: 'heading', disturbances: [{ peakDeg: 12, overshootDeg: 1, settleS: 0.4, settled: true }], holdScaling: 'off' }, columns: null, rows: [] }, ctx());
  assert.match(heading.notes[0], /^Heading loop: 1 twist, up to 12° away/);
  const none = analyzeRun({ test: 'PIDF_LOOP', ok: false, message: 'Run button released.', values: { loop: 'translational', disturbances: [] }, columns: null, rows: [] }, ctx());
  assert.equal(none.ok, false);
  assert.match(none.reason, /No push was measured\. Push the robot at least 1 in/);
  const drive = analyzeRun(
    { test: 'PIDF_LOOP', ok: true, values: { loop: 'drive', motion: 'line', passes: [{ pass: 0, direction: 'out', endOffsetIn: 0.4, overshootIn: 0.6, peakCrossIn: 0.3, peakHeadingDeg: 1.1, moveS: 1.8 }], distanceIn: 40 }, columns: null, rows: [] },
    ctx(),
  );
  assert.equal(drive.ok, true);
  assert.match(drive.notes[0], /^Pass 1 \(out\): ended 0\.4 in from the end, overshoot 0\.6 in/);
  const refused = analyzeRun({ test: 'PIDF_LOOP', ok: false, message: 'Follower has no public activateDrive().', values: { loop: 'drive', passes: [] }, columns: null, rows: [] }, ctx());
  assert.equal(refused.reason, 'Follower has no public activateDrive().', 'the robot’s sentence');
});

test('CENTRIPETAL turns the signed mean offset into a direction for the scaling, read-only', () => {
  const pass = (m, n = 50) => ({ pass: 0, direction: 'out', meanInsideIn: m, rmsOffsetIn: Math.abs(m), peakInsideIn: Math.max(0, m) + 0.2, peakOutsideIn: Math.max(0, -m) + 0.2, samples: n, moveS: 1.5 });
  const wide = analyzeRun({ test: 'CENTRIPETAL', ok: true, values: { passes: [pass(-0.8), pass(-0.6, 150)], side: 'left' }, columns: null, rows: [] }, ctx());
  assert.equal(wide.ok, true, wide.reason ?? '');
  assert.deepEqual(wide.values, []);
  assert.deepEqual(wide.produces, ['centripetal']);
  assert.ok(Math.abs(wide.canon.centripetalMeanInsideIn - -0.65) < 1e-12, 'weighted by samples');
  assert.match(wide.notes[0], /0\.65 in outside the curve on average/);
  assert.match(wide.notes[1], /runs wide, so raise the centripetal scaling/);
  assert.ok(wide.notes.includes(PEDRO2_READ_ONLY_NOTE));
  const inside = analyzeRun({ test: 'CENTRIPETAL', ok: true, values: { passes: [pass(0.9)] }, columns: null, rows: [] }, ctx());
  assert.match(inside.notes[1], /cuts inside the turn, so lower/);
  const right = analyzeRun({ test: 'CENTRIPETAL', ok: true, values: { passes: [pass(0.1)] }, columns: null, rows: [] }, ctx());
  assert.match(right.notes[1], /looks about right/);
  const none = analyzeRun({ test: 'CENTRIPETAL', ok: false, message: 'Pass 1 did not finish within 8 s: check the follower\'s constants and the localizer.', values: { passes: [] }, columns: null, rows: [] }, ctx());
  assert.equal(none.reason, "Pass 1 did not finish within 8 s: check the follower's constants and the localizer.");
});
