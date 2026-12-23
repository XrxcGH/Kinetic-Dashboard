// Tests for OCTOQUAD: the analysis of a synthetic result (each pod's
// direction and ticks per inch from a push forward and a push to the left, through push.ts podPush), the Pedro 3 order
// for the OctoQuad localizer (a real, optional step, no longer "later"), the Run step entry (a hand test), and the
// pedro3 OctoQuadConfig targets still at phase 3, so the result is shown without a writable value.  Synthetic values
// only; not yet hub-tested with an OctoQuad.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NO_TARGET_NOTE } from '../../src/pages/drivetuning/analysisHelpers.ts';
import {
  OCTOQUAD_CROSS_LIMIT,
  OCTOQUAD_DIRECTION_NOTE,
  OCTOQUAD_NOT_HUB_TESTED,
  OCTOQUAD_READ_ONLY_NOTE,
  octoQuadPods,
} from '../../src/pages/drivetuning/analyzeOctoQuad.ts';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';
import { isPowered, spaceText, TEST_INFO, testParams, variantsFor } from '../../src/pages/drivetuning/testPlan.ts';
import { gateSteps, TEST_LABELS, testOrder } from '../../src/tuning/drive/order.ts';
import { GOBILDA_POD_TICKS_PER_IN } from '../../src/tuning/drive/push.ts';
import { pedro3Map } from '../../src/tuning/drive/profiles/index.ts';
import { targetsFor } from '../../src/tuning/drive/targetMap.ts';

const SETUP = readFileSync(fileURLToPath(new URL('../../../robot/src/com/kinetic/tuning/DriveSetupTests.java', import.meta.url)), 'utf8');
const KINDS = readFileSync(fileURLToPath(new URL('../../../robot/src/com/kinetic/tuning/DriveTests.java', import.meta.url)), 'utf8');

const FOUR_BAR = GOBILDA_POD_TICKS_PER_IN.fourBar;
const ctx = (extra = {}) => ({ profile: 'pedro3', drive: 'mecanum', localizer: 'octoquad', ...extra });

/** A finished OCTOQUAD result as DriveSetupTests.OctoQuadPods reports it, for pods that count xGain and yGain per inch. */
function result({ xGain = [FOUR_BAR, 0], yGain = [0, -FOUR_BAR], distanceIn = 48, pushedIn = distanceIn, leftDone = true, lateral = true } = {}) {
  return {
    podCount: xGain.length,
    forwardDone: true,
    leftDone,
    lateral,
    distanceIn,
    forwardPods: xGain.map((g) => g * pushedIn),
    leftPods: leftDone ? yGain.map((g) => g * pushedIn) : null,
    forwardPoseIn: pushedIn,
    leftPoseIn: leftDone ? pushedIn : NaN,
    moved: true,
  };
}
const run = (values, extra = {}) => ({ test: 'OCTOQUAD', ok: true, message: null, values, columns: null, rows: [], ...extra });

// ------------------------------------------------------------------------------------------------ analysis

test('a forward pod and a reversed strafe pod: directions and ticks per inch, shown without a writable value', () => {
  const a = analyzeRun(run(result()), ctx());
  assert.equal(a.ok, true, a.reason ?? '');
  assert.deepEqual(a.values, [], 'no writable value until the OctoQuadConfig names are checked on a robot');
  assert.deepEqual(a.produces, []);
  assert.equal(a.canon['podDirection.x'], 1);
  assert.equal(a.canon['podDirection.y'], -1);
  assert.ok(Math.abs(a.canon['ticksPerInch.x'] - FOUR_BAR) < 1e-9);
  assert.ok(Math.abs(a.canon['ticksPerInch.y'] - FOUR_BAR) < 1e-9);
  assert.ok(a.notes.some((n) => /^The forward \(x\) pod is the parallel pod: FORWARD \(it counted up moving forward\), 505\.3 ticks per inch\. That is within 2% of goBILDA's 4-bar pod/.test(n)), a.notes.join('\n'));
  assert.ok(a.notes.some((n) => /^The strafe \(y\) pod is the perpendicular pod: REVERSE \(it counted down moving left\)/.test(n)), a.notes.join('\n'));
  for (const n of [OCTOQUAD_DIRECTION_NOTE, OCTOQUAD_READ_ONLY_NOTE, OCTOQUAD_NOT_HUB_TESTED]) assert.ok(a.notes.includes(n), n);
  assert.ok(!a.notes.includes(NO_TARGET_NOTE), 'a report, like the Pedro 2.x kinds');
  assert.deepEqual(a.warnings, []);
});

test('the tape distance replaces the lane distance', () => {
  // pushed 50 in although the lane distance said 48: the typed tape distance gives the true ticks per inch
  const a = analyzeRun(run(result({ pushedIn: 50 })), ctx({ typedDistanceIn: 50 }));
  assert.ok(Math.abs(a.canon['ticksPerInch.x'] - FOUR_BAR) < 1e-9);
  assert.ok(a.notes.includes("The OctoQuad's own localizer read 50 in for the push forward of 50 in."), a.notes.join('\n'));
  assert.ok(a.notes.includes('Over 50 in (your tape distance).'));
  const lane = analyzeRun(run(result({ pushedIn: 50 })), ctx());
  assert.ok(Math.abs(lane.canon['ticksPerInch.x'] - (FOUR_BAR * 50) / 48) < 1e-9, 'without a tape distance, the lane distance');
  assert.ok(lane.notes.includes('Over 48 in (the lane distance).'));
  assert.ok(lane.notes.includes("The OctoQuad's own localizer read 50 in for the push forward of 48 in."), 'the localizer note shows without a tape distance too');
});

test('octoQuadPods finds each pod by the push it followed, not by its place', () => {
  const pods = octoQuadPods([10 * 48, -336.88 * 48], [505 * 48, 4 * 48], 48);
  assert.equal(pods[0].axis, 'y');
  assert.equal(pods[0].direction, 'FORWARD');
  assert.ok(Math.abs(pods[0].ticksPerInch - 505) < 1e-9);
  assert.equal(pods[1].axis, 'x');
  assert.equal(pods[1].direction, 'REVERSE');
  assert.ok(Math.abs(pods[1].crossTalk - 4 / 336.88) < 1e-9);
  assert.deepEqual(octoQuadPods([50, 0], [0, 120], 48).map((p) => p.axis), [null, null], 'under 200 ticks: no axis');
  assert.ok(Number.isNaN(octoQuadPods([48 * 505], null, 48)[0].crossTalk), 'no push to the left: cross-talk unknown');
});

test('swapped channels, a crooked push, a still pod, and pods that disagree are flagged', () => {
  const swapped = analyzeRun(run(result({ xGain: [0, FOUR_BAR], yGain: [FOUR_BAR, 0] })), ctx());
  assert.ok(swapped.warnings.some((w) => /channels in Setup may be swapped/.test(w)));
  const crooked = analyzeRun(run(result({ xGain: [FOUR_BAR, 0.1 * FOUR_BAR], yGain: [0, FOUR_BAR] })), ctx());
  assert.ok(0.1 > OCTOQUAD_CROSS_LIMIT);
  assert.ok(crooked.warnings.some((w) => /The strafe \(y\) pod also counted 10\.0% of its own push in the other push/.test(w)), crooked.warnings.join('\n'));
  const still = analyzeRun(run(result({ xGain: [FOUR_BAR, 0], yGain: [0, 0] })), ctx());
  assert.ok(still.warnings.includes('The perpendicular pod barely counted in either push. Check its channel number and cable.'));
  assert.ok(still.warnings.includes('No pod followed the push to the left. Check the perpendicular pod channel in Setup.'));
  const mixed = analyzeRun(run(result({ xGain: [FOUR_BAR, 0], yGain: [0, GOBILDA_POD_TICKS_PER_IN.swingArm] })), ctx());
  assert.ok(mixed.warnings.some((w) => /If they are the same type of pod/.test(w)));
  assert.ok(mixed.notes.some((n) => /goBILDA's swing-arm pod/.test(n)));
});

test('forward only (a tank drive or the forward variant) measures the forward pod and says why the strafe pod has none', () => {
  const a = analyzeRun(run(result({ leftDone: false, lateral: false })), ctx({ drive: 'tank' }));
  assert.equal(a.ok, true);
  assert.equal(a.canon['podDirection.x'], 1);
  assert.equal(a.canon['podDirection.y'], undefined);
  assert.ok(a.notes.includes('Only the push forward was measured, so the strafe pod has no result.'));
  assert.deepEqual(a.warnings, [], 'a strafe pod that did not count is expected here');
  const capped = analyzeRun(run(result({ leftDone: false, lateral: true })), ctx());
  assert.ok(capped.warnings.some((w) => /The push to the left did not finish/.test(w)));
});

test('refusals: no pods (the robot message), no finished push, and a stop before the push forward', () => {
  const noPods = analyzeRun(run({ podCount: 0, pods: [] }, { ok: false, message: 'No OctoQuad pod channels were read. Name them in Setup.' }), ctx());
  assert.equal(noPods.ok, false);
  assert.equal(noPods.reason, 'No OctoQuad pod channels were read. Name them in Setup.');
  const notFinished = analyzeRun(run({ podCount: 2, forwardDone: false, distanceIn: 48 }), ctx());
  assert.match(notFinished.reason, /^The push forward did not finish/);
  const stopped = analyzeRun(run({ podCount: 2, forwardDone: false }, { ok: false, message: 'Stopped.' }), ctx());
  assert.equal(stopped.reason, 'Stopped.');
  const kept = analyzeRun(run({ ...result({ leftDone: false }), stopped: true }, { ok: false, message: 'Stopped.' }), ctx());
  assert.equal(kept.ok, true, 'a stop after the push forward keeps it');
  const none = analyzeRun(run(result({ xGain: [1, 0], yGain: [0, 1] })), ctx());
  assert.match(none.reason, /No pod counted during the pushes/);
});

test('the result names match what DriveSetupTests.OctoQuadPods reports and reads', () => {
  for (const key of ['podCount', 'forwardDone', 'leftDone', 'lateral', 'distanceIn', 'forwardPods', 'leftPods', 'forwardPoseIn', 'podDirection', 'ticksPerInch']) {
    assert.ok(SETUP.includes(`r.put("${key}"`), key);
  }
  assert.ok(SETUP.includes('"forwardOnly"'));
  assert.match(KINDS, /"CENTRIPETAL", "OCTOQUAD"\)\);/, 'OCTOQUAD is a kind');
  assert.match(KINDS, /RESERVED = Collections\.unmodifiableList\(Arrays\.<String>asList\(\)\)/, 'nothing is reserved');
  assert.match(KINDS, /"OCTOQUAD"\.equals\(kind\)\) p = new DriveSetupTests\.OctoQuadPods\(this\)/);
});

// ------------------------------------------------------------------------------------------------ order and Run step

test('Pedro 3 with the OctoQuad localizer: OCTOQUAD is a real, optional step after the directions', () => {
  const o = testOrder(ctx());
  assert.deepEqual(o.slice(0, 3).map((s) => s.test), ['DIRECTIONS', 'OCTOQUAD', 'SPIN_OFFSETS']);
  const step = o.find((s) => s.test === 'OCTOQUAD');
  assert.equal(step.later, undefined);
  assert.equal(step.optional, true);
  assert.deepEqual(step.needs, ['directions']);
  assert.deepEqual(step.produces, [], 'nothing a later step needs: it never blocks one');
  assert.equal(gateSteps({ ...ctx(), results: [] }).find((s) => s.test === 'OCTOQUAD').state, 'blocked');
  assert.equal(gateSteps({ ...ctx(), results: ['directions'] }).find((s) => s.test === 'OCTOQUAD').state, 'ready');
  assert.equal(gateSteps({ ...ctx(), results: ['directions'], done: ['OCTOQUAD'] }).find((s) => s.test === 'OCTOQUAD').state, 'done');
  assert.equal(gateSteps({ ...ctx(), results: ['directions'] }).find((s) => s.test === 'SPIN_OFFSETS').state, 'ready', 'the offsets do not wait for it');
  assert.equal(TEST_LABELS.OCTOQUAD, 'OctoQuad calibration');
  for (const profile of ['pedro2', 'rr1', 'kinetic', 'measure']) {
    assert.ok(!testOrder({ ...ctx(), profile }).some((s) => s.test === 'OCTOQUAD'), profile);
  }
});

test('the Run step entry: a hand test with a lane distance, forward and left on mecanum, forward only on tank', () => {
  const info = TEST_INFO.OCTOQUAD;
  assert.match(info.what, /Not yet hub-tested with an OctoQuad\./);
  assert.equal(isPowered('OCTOQUAD'), false, 'the student pushes the robot');
  assert.ok(info.variants.every((v) => v.hand));
  assert.equal(info.defaultDistanceIn, 48);
  assert.deepEqual(variantsFor('OCTOQUAD', 'mecanum').map((v) => v.id), ['default', 'forward']);
  assert.deepEqual(variantsFor('OCTOQUAD', 'tank').map((v) => v.id), ['forward']);
  assert.equal(testParams('OCTOQUAD', {}, { variant: 'forward' }).forwardOnly, true);
  assert.equal(testParams('OCTOQUAD', {}, { distanceIn: 36 }).distanceIn, 36);
  assert.match(spaceText('OCTOQUAD', 'default').lines[0], /^Clear 3 by 3 tiles \(72 by 72 in\)/);
  assert.match(spaceText('OCTOQUAD', 'forward').lines[1], /unless you push forward only/, 'the space words fit the forward-only variant too');
  assert.match(info.how, /did not pick Push forward only/, 'the steps fit a tank drive and the forward-only variant');
});

// ------------------------------------------------------------------------------------------------ targets

test("pedro3's OctoQuadConfig targets stay at phase 3, so the result has no writable value yet", () => {
  const oq = pedro3Map.targets.filter((t) => t.configType === 'OctoQuadConfig');
  assert.ok(oq.length > 0);
  assert.ok(oq.every((t) => t.phase === 3));
  assert.equal(targetsFor(pedro3Map.targets, { localizer: 'octoquad' }).filter((t) => t.configType === 'OctoQuadConfig').length, 0);
  const byMember = Object.fromEntries(oq.map((t) => [t.member, t]));
  // the canon keys follow these targets' result names, so moving them to phase 1 later needs no new keys
  assert.equal(byMember.xPodDirection.result, 'podDirection.x');
  assert.equal(byMember.yPodDirection.result, 'podDirection.y');
  for (const m of ['ticksPerUnit', 'xPodDirection', 'yPodDirection']) assert.ok(byMember[m].measuredBy.includes('OCTOQUAD'), m);
});
