// Tests for the validation path picker and Road Runner 1.0 FEEDBACK as a run (item 10 S46; DRIVE-TUNING-SPEC §3.5,
// §3.7, §3.8): the shapes each follower takes (matching FollowerBridge.runsFor), the metric rows a team-follower run
// fills ("Not measured" for what it does not send, never 0), the robot's sentence for a refused run, rr1 FEEDBACK as a
// run in the order with the default-wheel-position refusal kept, its variant and params, and its analysis.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ALONG_NOT_SENT,
  beforeAfter,
  compareRows,
  compareTable,
  followerInText,
  followerOfParams,
  lastRunProblem,
  metricRowsFor,
  metricsSummary,
  NOT_MEASURED,
  overlaySeries,
  overlayTrace,
  pathTravel,
  TEAM_FOLLOWER_PATHS,
  teamFollowerOf,
  validationFollowers,
  validationMetrics,
  validationParams,
  validationPaths,
} from '../../src/pages/drivetuning/confirmModel.ts';
import { feedbackParams, RR_FEEDBACK_GAINS, rrGainProblem, rrGainProblems, runCardParams, testParams, variantsFor, VALIDATION_WORDS } from '../../src/pages/drivetuning/testPlan.ts';
import { ALONG_NOT_MEASURED } from '../../src/pages/drivetuning/analyzeFeedback.ts';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';
import { gateSteps, testOrder } from '../../src/tuning/drive/order.ts';
import { rr1Map } from '../../src/tuning/drive/profiles/rr1.ts';

const ROBOT = fileURLToPath(new URL('../../../robot/src/com/kinetic/tuning/', import.meta.url));
const bridge = readFileSync(`${ROBOT}FollowerBridge.java`, 'utf8');
const follow = readFileSync(`${ROBOT}DriveFollowTests.java`, 'utf8');
const teamFollow = readFileSync(`${ROBOT}DriveTeamFollowTests.java`, 'utf8');

// ------------------------------------------------------------------------------------------------ shapes per follower

test('each team follower takes the shapes FollowerBridge.runsFor lists, in its order', () => {
  for (const [lib, constant] of [['pedro3', 'PEDRO3'], ['pedro2', 'PEDRO2'], ['rr1', 'RR1']]) {
    const m = bridge.match(new RegExp(`if \\(${constant}\\.equals\\(library\\)\\) return new String\\[\\]\\{([^}]*)\\};`));
    assert.ok(m, `runsFor has a line for ${constant}`);
    const java = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    assert.deepEqual(TEAM_FOLLOWER_PATHS[lib], java, lib);
    assert.deepEqual(validationPaths(lib, 'mecanum'), java, `${lib} on mecanum`);
  }
  assert.deepEqual(validationPaths('pedro3', 'mecanum'), ['Line', 'Curve', 'Interpolation', 'Hold']);
  assert.deepEqual(validationPaths('pedro2', 'mecanum'), ['Line', 'Hold', 'Circle', 'Triangle']);
  assert.deepEqual(validationPaths('rr1', 'tank'), ['Line', 'RR spline']);
});

test('the Kinetic follower keeps Line, Strafe, Square, and Turn (Line and Turn on a tank drive), as Validate reads them', () => {
  assert.deepEqual(validationPaths('kinetic', 'mecanum'), ['Line', 'Strafe', 'Square', 'Turn']);
  assert.deepEqual(validationPaths('kinetic', 'tank'), ['Line', 'Turn']);
  assert.match(follow, /run must be Line, Strafe, Square, or Turn\./);
});

test('the followers each profile offers: the team’s own first, then the Kinetic follower as a localizer check', () => {
  assert.deepEqual(validationFollowers('pedro3'), ['pedro3', 'kinetic']);
  assert.deepEqual(validationFollowers('pedro2'), ['pedro2', 'kinetic']);
  assert.deepEqual(validationFollowers('rr1'), ['rr1', 'kinetic']);
  assert.deepEqual(validationFollowers('kinetic'), ['kinetic']);
  assert.deepEqual(validationFollowers('measure'), ['kinetic']);
  assert.deepEqual(validationFollowers(null), ['kinetic']);
  assert.equal(teamFollowerOf('rr05'), null);
  assert.equal(followerInText('pedro3'), 'your Pedro Pathing 3 follower', 'a proper name keeps its capitals');
  assert.equal(followerInText('kinetic'), 'the Kinetic follower');
});

test('the run params name the path, and the follower only for a team follower (ByFollower reads params.follower)', () => {
  assert.deepEqual(validationParams('kinetic', 'Square'), { run: 'Square' });
  assert.deepEqual(validationParams('pedro2', 'Circle'), { run: 'Circle', follower: 'pedro2' });
  assert.deepEqual(validationParams('rr1', 'RR spline'), { run: 'RR spline', follower: 'rr1' });
  assert.match(follow, /DriveTests\.str\(p, "follower", "kinetic"\)/);
  assert.equal(followerOfParams({ follower: 'rr1' }), 'rr1');
  assert.equal(followerOfParams({ follower: 'something else' }), 'kinetic');
  assert.equal(followerOfParams(undefined), 'kinetic');
});

test('every path has words and a space, and the Space card travels the right way', () => {
  for (const f of ['kinetic', 'pedro3', 'pedro2', 'rr1']) {
    for (const p of validationPaths(f, 'mecanum')) {
      const w = VALIDATION_WORDS[p];
      assert.ok(w && w.what.length > 10, p);
      assert.ok(w.space.lengthIn >= 24 && w.space.widthIn >= 24, p);
      assert.ok(!/Kinetic follower/.test(w.what), `${p}: the words fit any follower`);
    }
  }
  assert.equal(pathTravel('Line'), 'forward');
  assert.equal(pathTravel('Strafe'), 'left');
  assert.equal(pathTravel('RR spline'), 'both');
});

// ------------------------------------------------------------------------------------------------ metrics

/** A TeamValidate result as the robot sends it (DriveTeamFollowTests.TeamValidate.addResult). */
function teamResult(run, follower, scale = 1) {
  const leg = (k, type = 'curve') => ({
    leg: k,
    type,
    endErrorXIn: 0.3 * scale,
    endErrorYIn: -0.4 * scale,
    endErrorHeadingDeg: -1.5 * scale,
    moveS: 2,
    peakCrossIn: -0.9 * scale,
    rmsCrossIn: (k === 0 ? 0.3 : 0.5) * scale,
    overshootIn: (k === 0 ? 0.2 : 0.35) * scale,
    settleS: 1.2 + k,
    samples: k === 0 ? 100 : 300,
  });
  return { run, sizeIn: 48, legs: [leg(0), leg(1)], plannedEnd: { xIn: 0, yIn: 0, headingDeg: 0 }, follower, followerClass: 'Follower' };
}

test('a team-follower run gives cross-track, end, overshoot, settle, and duration; along-track and heading are not sent', () => {
  const m = validationMetrics(teamResult('Curve', 'pedro3'));
  assert.equal(m.follower, 'pedro3');
  assert.equal(m.peakCrossIn, 0.9, 'peaks are sizes');
  assert.ok(Math.abs(m.rmsCrossIn - Math.sqrt((0.09 * 100 + 0.25 * 300) / 400)) < 1e-12, 'RMS weighted by samples');
  assert.ok(Math.abs(m.endPosIn - 0.5) < 1e-12);
  assert.equal(m.endHeadingDeg, 1.5);
  assert.equal(m.overshootIn, 0.35);
  assert.equal(m.settleS, 2.2, 'the last leg settles the run');
  assert.equal(m.durationS, 4);
  assert.ok(Number.isNaN(m.rmsAlongIn) && Number.isNaN(m.peakAlongIn) && Number.isNaN(m.rmsHeadingDeg));
  assert.equal(validationMetrics({ run: 'Curve' }), null, 'the Kinetic follower has no Curve');
  assert.equal(validationMetrics({ run: 'Curve', follower: 'pedro3', legs: [] }), null, 'no leg finished: nothing to compare');
  assert.match(metricsSummary(m), /Along the path: not measured\.$/);
});

test('the table says "Not measured" (never 0) with the reason for what a run does not send', () => {
  const before = validationMetrics(teamResult('Curve', 'pedro3', 1));
  const after = validationMetrics(teamResult('Curve', 'pedro3', 0.5));
  const rows = compareTable(before, after, 'Curve');
  assert.deepEqual(rows.map((r) => r.label), metricRowsFor('Curve').map((r) => r.label));
  const along = rows.find((r) => r.label === 'Along the path, RMS');
  assert.equal(along.before, NOT_MEASURED);
  assert.equal(along.after, NOT_MEASURED);
  assert.equal(along.verdict, '');
  assert.equal(along.note, ALONG_NOT_SENT.pedro3);
  assert.match(ALONG_NOT_SENT.pedro3, /closest point on the path, not a timed target/, 'Pedro Pathing has no timed reference');
  assert.match(ALONG_NOT_SENT.rr1, /time-based target Kinetic cannot see/, 'Road Runner follows a timed one');
  const rr = compareTable(null, validationMetrics(teamResult('Line', 'rr1')), 'Line');
  assert.equal(rr.find((r) => r.label === 'Along the path, peak').note, ALONG_NOT_SENT.rr1);
  const cross = rows.find((r) => r.label === 'Off the path, RMS');
  assert.equal(cross.verdict, 'Better');
  assert.equal(cross.note, undefined);
  for (const r of rows) for (const side of [r.before, r.after]) assert.notEqual(side, '0', `${r.label}: a missing metric is never 0`);
  // The Kinetic follower sends along-track error but no overshoot or settle time.
  const k = validationMetrics({ run: 'Line', segments: [{ errorXIn: 0.3, errorYIn: 0.4, errorHeadingDeg: -2 }], peakAlongIn: 1, rmsAlongIn: 0.5, peakCrossIn: 0.4, rmsCrossIn: 0.2, peakHeadingDeg: 2, rmsHeadingDeg: 1, plannedS: 5.5 });
  assert.equal(k.follower, 'kinetic');
  assert.equal(k.endPosIn, 0.5);
  const kr = compareTable(null, k, 'Line');
  assert.equal(kr[0].before, '—', 'no run before: a dash');
  assert.equal(kr.find((r) => r.label === 'Along the path, RMS').after, '0.5');
  const over = kr.find((r) => r.label === 'Overshoot past the end');
  assert.equal(over.after, NOT_MEASURED);
  assert.match(over.note, /Kinetic follower's run does not send this/);
  assert.equal(kr.find((r) => r.label === 'Duration').after, '5.5');
  // The six base rows stay as they were (compareRows).
  assert.equal(compareRows(before, after).length, 6);
  assert.deepEqual(metricRowsFor('Turn').map((r) => r.label), ['Heading, RMS', 'Heading, peak', 'End heading error', 'Duration']);
});

test('a Hold run reports the pushes: peak offset, overshoot back, and the settle time', () => {
  const values = {
    run: 'Hold',
    sizeIn: 48,
    legs: [{ leg: 0, type: 'hold', endErrorXIn: 0.1, endErrorYIn: 0, endErrorHeadingDeg: 0.4, moveS: 10 }],
    disturbances: [
      { index: 0, peakIn: 2.5, overshootIn: 0.3, settleS: 0.6, startS: 1, settled: true },
      { index: 1, peakIn: 3.1, overshootIn: 0.5, settleS: 0.8, startS: 4, settled: true },
      { index: 2, peakIn: 1.4, overshootIn: 0.1, settleS: null, startS: 9, settled: false },
    ],
    peakOffsetIn: 3.1,
    peakHeadingDeg: 4,
    holdS: 10,
    follower: 'pedro2',
  };
  const m = validationMetrics(values);
  assert.deepEqual(m.hold, { peakIn: 3.1, peakHeadingDeg: 4, overshootIn: 0.5, settleS: 0.7, pushes: 3, settled: 2 });
  assert.ok(Number.isNaN(m.peakCrossIn), 'a hold has no path');
  const rows = compareTable(null, m, 'Hold');
  assert.equal(rows.find((r) => r.label === 'Time to settle after a push').after, '0.7');
  assert.match(metricsSummary(m), /^3 pushes, up to 3\.1 in from the pose; back on it in 0\.7 s on average\.$/);
});

test('before and after compare runs of the same path and follower', () => {
  const kin = validationMetrics({ run: 'Line', segments: [], peakAlongIn: 1, rmsAlongIn: 1, peakCrossIn: 1, rmsCrossIn: 1, peakHeadingDeg: 1, rmsHeadingDeg: 1 });
  const team = validationMetrics(teamResult('Line', 'rr1'));
  const recs = [
    { run: 'Line', time: 100, metrics: kin },
    { run: 'Line', time: 150, metrics: team },
    { run: 'Line', time: 400, metrics: kin },
  ];
  const t = beforeAfter(recs, 'Line', 300, 'rr1');
  assert.equal(t.before.time, 150);
  assert.equal(t.after, null);
  const k = beforeAfter(recs, 'Line', 300, 'kinetic');
  assert.equal(k.before.time, 100);
  assert.equal(k.after.time, 400);
  const legacy = [{ run: 'Line', time: 50, metrics: { ...kin, follower: undefined } }];
  assert.equal(beforeAfter(legacy, 'Line', 300, 'kinetic').before.time, 50, 'a record kept without a follower is the Kinetic follower’s');
});

test('a refused or stopped run shows the robot’s one sentence; a finished one shows none', () => {
  const sentence = '"Strafe" is not a run for the team\'s Pedro Pathing 3 follower: use Line, Curve, Interpolation, or Hold.';
  assert.match(bridge, /is not a run/);
  const runs = [
    { test: 'VALIDATE', variant: 'Curve', time: 1, params: { run: 'Curve', follower: 'pedro3' }, run: { ok: true } },
    { test: 'VALIDATE', variant: 'Curve', time: 2, params: { run: 'Curve', follower: 'pedro3' }, run: { ok: false, message: sentence } },
    { test: 'VALIDATE', variant: 'Curve', time: 3, params: { run: 'Curve' }, run: { ok: true } },
  ];
  assert.equal(lastRunProblem(runs, 'Curve', 'pedro3'), sentence);
  assert.equal(lastRunProblem(runs, 'Curve', 'kinetic'), null, 'another follower’s run');
  assert.equal(lastRunProblem(runs, 'Line', 'pedro3'), null);
  assert.equal(lastRunProblem([{ ...runs[1], run: { ok: false, message: '' } }], 'Curve', 'pedro3'), 'The run did not finish.');
});

test('the overlay reads the team run’s cross-track column, a hold’s distance from the pose, and the Kinetic columns', () => {
  const run = { columns: ['t', 'phase', 'leg', 'ex', 'ey', 'eh', 'cross'], rows: [[0, 0, 0, 3, 4, 1, 0.2], [0.02, 0, 0, 0, 1, 1, -0.1]] };
  assert.deepEqual(overlayTrace(run, 'Curve', 'pedro3'), { t: [0, 0.02], y: [0.2, -0.1] });
  assert.deepEqual(overlayTrace(run, 'Hold', 'pedro2'), { t: [0, 0.02], y: [5, 1] });
  assert.equal(overlayTrace(run, 'Line', 'kinetic'), null, 'no ec column');
  assert.deepEqual(overlaySeries('Turn', 'kinetic').cols, ['eh']);
  assert.ok(teamFollow.includes('COLS = {"leg", "ex", "ey", "eh", "cross"}'), 'the team run’s columns');
});

// ------------------------------------------------------------------------------------------------ rr1 FEEDBACK as a run

const ALL = ['imu', 'directions', 'inPerTick', 'kS', 'kV', 'lateralInPerTick', 'trackWidth', 'kA', 'wheelPositions'];

test('rr1 FEEDBACK is a run through the team’s drive in every localizer’s order, never a manual step', () => {
  for (const drive of ['mecanum', 'tank']) {
    for (const localizer of ['driveEncoders', 'deadWheels2', 'deadWheels3', 'pinpoint', 'otos']) {
      const fb = testOrder({ profile: 'rr1', drive, localizer }).find((s) => s.test === 'FEEDBACK');
      assert.equal(fb.follower, 'rr1', `${drive} ${localizer}`);
      assert.equal(fb.manual, undefined);
    }
  }
  const g = gateSteps({ profile: 'rr1', drive: 'mecanum', localizer: 'deadWheels2', results: ALL, values: { 'TwoDeadWheelLocalizer.parYTicks': -1500, 'TwoDeadWheelLocalizer.perpXTicks': 900 } });
  assert.equal(g.find((s) => s.test === 'FEEDBACK').state, 'ready');
  assert.ok(!g.some((s) => s.state === 'manual'));
  assert.equal(testOrder({ profile: 'kinetic', drive: 'mecanum', localizer: 'pinpoint' }).find((s) => s.test === 'FEEDBACK').follower, undefined, 'the Kinetic follower runs its own');
});

test('the default-wheel-position refusal stays (Pinpoint included), as TeamFeedback refuses on the robot', () => {
  for (const [localizer, values] of [
    ['deadWheels2', { 'TwoDeadWheelLocalizer.parYTicks': 0, 'TwoDeadWheelLocalizer.perpXTicks': 0 }],
    ['deadWheels3', { 'ThreeDeadWheelLocalizer.par0YTicks': 0, 'ThreeDeadWheelLocalizer.par1YTicks': 1, 'ThreeDeadWheelLocalizer.perpXTicks': 0 }],
    ['pinpoint', { 'PinpointLocalizer.parYTicks': 0, 'PinpointLocalizer.perpXTicks': 0 }],
  ]) {
    const fb = gateSteps({ profile: 'rr1', drive: 'mecanum', localizer, results: ALL, values }).find((s) => s.test === 'FEEDBACK');
    assert.equal(fb.state, 'blocked', localizer);
    assert.deepEqual(fb.missing, ['wheelPositions']);
    assert.match(fb.message, /Road Runner refuses feedback tuning while the wheel positions are still its defaults\./);
  }
  assert.match(teamFollow, /String defaults = FollowerBridge\.rrWheelDefaults\(f\);/, 'the robot refuses too');
});

test('the FEEDBACK card offers the Road Runner variant to rr1 only, and its params name follower rr1', () => {
  assert.deepEqual(variantsFor('FEEDBACK', 'mecanum', 'rr1').map((v) => v.id), ['rr1']);
  assert.deepEqual(variantsFor('FEEDBACK', 'mecanum', 'kinetic').map((v) => v.id), ['default']);
  assert.deepEqual(variantsFor('FEEDBACK', 'mecanum').map((v) => v.id), ['default'], 'without a profile: the Kinetic follower, as before');
  assert.equal(testParams('FEEDBACK', {}, { variant: 'rr1' }).follower, 'rr1');
  assert.equal(testParams('FEEDBACK', {}, { profile: 'rr1' }).follower, 'rr1', 'the profile picks its own variant');
  assert.equal(testParams('FEEDBACK', {}, { variant: 'default', profile: 'rr1' }).follower, 'rr1', 'a variant the profile does not offer falls back to its own');
  assert.equal(testParams('FEEDBACK', {}, { profile: 'kinetic' }).follower, undefined);
  assert.equal(testParams('FEEDBACK', {}, {}).follower, undefined);
});

test('feedbackParams sends the typed Road Runner gains TeamFeedback takes, and leaves out a refused one', () => {
  assert.deepEqual(RR_FEEDBACK_GAINS.mecanum, ['axialGain', 'lateralGain', 'headingGain', 'axialVelGain', 'lateralVelGain', 'headingVelGain']);
  assert.deepEqual(RR_FEEDBACK_GAINS.tank, ['ramseteZeta', 'ramseteBBar', 'turnGain', 'turnVelGain']);
  for (const names of Object.values(RR_FEEDBACK_GAINS)) for (const n of names) assert.ok(bridge.includes(`"${n}"`), `${n} is FollowerBridge.RrGains's`);
  const gains = rr1Map.targets.filter((t) => t.measuredBy?.includes('FEEDBACK')).map((t) => t.member);
  assert.deepEqual(gains.sort(), [...RR_FEEDBACK_GAINS.mecanum, ...RR_FEEDBACK_GAINS.tank].sort(), 'the target map measures the same gains');
  assert.deepEqual(feedbackParams('rr1', 'mecanum', { axialGain: 8, headingGain: -1, ramseteZeta: 0.5 }), { follower: 'rr1', gains: { axialGain: 8 } });
  assert.deepEqual(feedbackParams('rr1', 'tank', { ramseteZeta: 1, ramseteBBar: 2 }), { follower: 'rr1', gains: { ramseteBBar: 2 } });
  assert.deepEqual(feedbackParams('rr1', 'mecanum'), { follower: 'rr1' });
  assert.deepEqual(feedbackParams('kinetic', 'mecanum', { axialGain: 8 }), {});
  assert.equal(rrGainProblem('ramseteZeta', 1), 'ramseteZeta must be between 0 and 1.');
  assert.match(bridge, /"ramseteZeta must be between 0 and 1\."/);
});

/** A TeamFeedback result as the robot sends it (DriveTeamFollowTests.TeamFeedback.addResult). */
function rrFeedbackResult() {
  const pass = (k, dir) => ({
    endErrorXIn: dir === 'out' ? 0.4 : 0.6,
    endErrorYIn: -0.1,
    endErrorHeadingDeg: 0.5,
    moveS: 2.4,
    peakCrossIn: 0.8,
    rmsCrossIn: 0.3,
    overshootIn: 0.2,
    settleS: k === 1 ? null : 2.9,
    samples: 120,
    pass: k,
    direction: dir,
    peakHeadingDeg: 2.1,
    rmsHeadingDeg: 0.9,
  });
  return {
    test: 'FEEDBACK',
    passes: [pass(0, 'out'), pass(1, 'back')],
    distanceIn: 64,
    drive: 'mecanum',
    gains: { axialGain: 6, lateralGain: 5, headingGain: 4, axialVelGain: 0.5, lateralVelGain: 0.4, headingVelGain: 0.3 },
    gainsBefore: { axialGain: 0, lateralGain: 5, headingGain: 4, axialVelGain: 0.5, lateralVelGain: 0.4, headingVelGain: 0.3 },
    gainTargets: { axialGain: 'org.example.MecanumDrive.PARAMS.axialGain' },
    gainKind: 'nestedField',
    applies: 'immediate',
    poseReset: true,
    follower: 'rr1',
    followerClass: 'MecanumDrive',
  };
}

test('rr1 FEEDBACK analysis: the gains in effect at the end, per-pass errors, and along-track not measured', () => {
  const run = { test: 'FEEDBACK', ok: false, message: 'Stopped from the app.', values: rrFeedbackResult(), columns: null, rows: [] };
  const a = analyzeRun(run, { profile: 'rr1', drive: 'mecanum', localizer: 'deadWheels3', params: { follower: 'rr1' } });
  assert.equal(a.ok, true, a.reason ?? '');
  assert.deepEqual(a.produces, ['feedback']);
  assert.deepEqual(a.values.map((v) => v.key), RR_FEEDBACK_GAINS.mecanum, 'keys are the rr1 targets’ result names');
  assert.equal(a.values[0].value, 6);
  assert.equal(a.values[0].label, 'Axial gain');
  assert.ok(a.notes.includes(ALONG_NOT_MEASURED));
  assert.match(a.notes[0], /^Pass 1 \(out\): cross-track 0\.3 in RMS \(peak 0\.8\), heading 0\.9° RMS \(peak 2\.1°\), ended 0\.4 in past the end, overshoot 0\.2 in, and settled in 2\.9 s\.$/);
  assert.match(a.notes[1], /stopped 0\.6 in short of the end/, 'the back pass travels −x');
  assert.match(a.notes[1], /did not settle/);
  assert.ok(a.notes.some((n) => /^1 gain changed live on your drive during the run; Apply writes it to your code\.$/.test(n)));
  assert.equal(a.values[0].units, 'per in', 'units from the rr1 target map');
  assert.ok(!a.notes.some((n) => /along-track [\d.]+ in/.test(n)), 'no along-track number');
  // Typed gains stand in when the robot sent none.
  const typed = analyzeRun({ ...run, values: { ...rrFeedbackResult(), gains: undefined } }, { profile: 'rr1', drive: 'mecanum', localizer: 'deadWheels3', params: { follower: 'rr1' }, typedGains: { axialGain: 3 } });
  assert.deepEqual(typed.values.map((v) => [v.key, v.value]), [['axialGain', 3]]);
  assert.ok(typed.warnings.length === 1);
});

test('rr1 FEEDBACK refused on the robot (default wheel positions) shows the robot’s sentence', () => {
  const sentence = "ThreeDeadWheelLocalizer's wheel positions are still at their defaults (par0YTicks 0, perpXTicks 0, par1YTicks 1): find them with the Angular ramp, then Update on robot and Rebuild now in Apply, before Feedback tuning.";
  const a = analyzeRun({ test: 'FEEDBACK', ok: false, message: sentence, values: { follower: 'rr1', passes: [] }, columns: null, rows: [] }, { profile: 'rr1', drive: 'mecanum', localizer: 'deadWheels3', params: { follower: 'rr1' } });
  assert.equal(a.ok, false);
  assert.equal(a.reason, sentence);
  assert.match(bridge, /wheel positions are still at their defaults \(/);
});

test('the Kinetic follower’s FEEDBACK analysis is unchanged (along-track still reported)', () => {
  const values = { passes: [{ pass: 0, peakAlongIn: 1.2, rmsAlongIn: 0.6, peakCrossIn: 0.4, rmsCrossIn: 0.2, peakHeadingDeg: 1, rmsHeadingDeg: 0.5 }] };
  const a = analyzeRun({ test: 'FEEDBACK', ok: true, values, columns: null, rows: [] }, { profile: 'kinetic', drive: 'mecanum', localizer: 'pinpoint', typedGains: { 'translation.kP': 0.1 } });
  assert.match(a.notes[0], /along-track 0\.6 in RMS/);
  assert.ok(!a.notes.includes(ALONG_NOT_MEASURED));
});

// ------------------------------------------------------------------------------------------------ the Run tests card

const RUN_STEP = ['RunStep.tsx', 'cardChord.ts', 'RunTestCard.tsx', 'LivePanel.tsx', 'ResultCard.tsx', 'FeedbackGains.tsx']
  .map((f) => readFileSync(fileURLToPath(new URL(`../../src/pages/drivetuning/${f}`, import.meta.url)), 'utf8'))
  .join('\n');

/** What the Run tests card starts for a gated step: its first variant for the profile, then runCardParams. */
function cardStart(step, profile, drive, typedGains = {}) {
  const variant = variantsFor(step.test, drive, profile)[0]?.id ?? 'default';
  return runCardParams({ test: step.test, follower: step.follower, profile, drive, base: { drive }, opts: { variant }, typedGains });
}

test('an rr1 FEEDBACK start from the Run tests card goes to TeamFeedback with follower rr1 and the typed gains', () => {
  const values = { 'TwoDeadWheelLocalizer.parYTicks': -1500, 'TwoDeadWheelLocalizer.perpXTicks': 900 };
  const fb = gateSteps({ profile: 'rr1', drive: 'mecanum', localizer: 'deadWheels2', results: ALL, values }).find((s) => s.test === 'FEEDBACK');
  assert.equal(fb.state, 'ready');
  const typed = { axialGain: 8, lateralGain: 6, headingGain: 4, axialVelGain: 0.5, lateralVelGain: 0.4, headingVelGain: -0.3, 'translation.kP': 0.1 };
  const p = cardStart(fb, 'rr1', 'mecanum', typed);
  assert.equal(p.follower, 'rr1', 'never the Kinetic follower');
  assert.deepEqual(p.gains, { axialGain: 8, lateralGain: 6, headingGain: 4, axialVelGain: 0.5, lateralVelGain: 0.4 }, 'a refused gain is left out, and only RR gains go');
  assert.equal(p.drive, 'mecanum', 'the base params stay');
  assert.equal(p.project, undefined, 'no Kinetic follower project');
  assert.deepEqual(rrGainProblems('mecanum', typed), ['headingVelGain must be 0 or more.']);
  // A tank drive sends its four gains.
  const tank = gateSteps({ profile: 'rr1', drive: 'tank', localizer: 'driveEncoders', results: ALL }).find((s) => s.test === 'FEEDBACK');
  assert.deepEqual(cardStart(tank, 'rr1', 'tank', { ramseteZeta: 0.7, ramseteBBar: 2, turnGain: 1, turnVelGain: 0 }), { drive: 'tank', follower: 'rr1', gains: { ramseteZeta: 0.7, ramseteBBar: 2, turnGain: 1, turnVelGain: 0 } });
  // The Kinetic follower's FEEDBACK is unchanged.
  const kin = gateSteps({ profile: 'kinetic', drive: 'mecanum', localizer: 'pinpoint', results: ALL }).find((s) => s.test === 'FEEDBACK');
  const k = cardStart(kin, 'kinetic', 'mecanum', { axialGain: 8 });
  assert.equal(k.follower, undefined);
  assert.equal(k.gains, undefined);
});

test('the Pedro Pathing 2.x loop kinds start with their own variant params from the card (no follower field)', () => {
  for (const [test, expected] of [
    ['PIDF_LOOP', { loop: 'translational' }],
    ['PREDICTIVE_BRAKE', {}],
    ['CENTRIPETAL', { side: 'left', passes: 6 }],
  ]) {
    const p = cardStart({ test }, 'pedro2', 'mecanum');
    assert.deepEqual(p, { drive: 'mecanum', ...expected }, test);
  }
});

test('wiring: the Run tests card passes the profile to variantsFor and starts through runCardParams with the step’s follower', () => {
  assert.match(RUN_STEP, /variantsFor\(test, drive, profile\)/);
  assert.match(RUN_STEP, /runCardParams\(\{\s*test,\s*follower: step\.follower,\s*profile,\s*drive,/);
  assert.ok(!/\btestParams\(/.test(RUN_STEP), 'no direct testParams call that drops the profile');
  assert.match(RUN_STEP, /typedGains: gainInputs \? typedGains : undefined/, 'the typed gains are kept for the analysis');
});
