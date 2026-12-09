// Unit tests for src/pages/vision/fusionTopics.ts (the Fusion card's data, item 7c plan S25 and amendment W14-e):
// estimators found by role (several, any name, never by the name "Fused"), decisions, counts, corrections, the mode and
// std devs (and a robot that sends neither), the counts chart, the timeline built from the counts, and the words.
// Fixtures are generic and simulator-shaped; no team's names.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  REASONS,
  REASON_LABEL,
  bucketText,
  countBars,
  decisionLabel,
  estimatorTopicList,
  frameEvent,
  fusionEstimators,
  hasEstimator,
  inchesText,
  keepEvents,
  parseCounts,
  parseMode,
  parseStdDevs,
  radiansText,
  readFusion,
  timelineBuckets,
  timelineSummary,
} from '../../src/pages/vision/fusionTopics.ts';

/** A topic map from [name, type, meta?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, meta] of rows) out[name] = { name, type, kind: type === 'pose' ? 'pose' : undefined, writable: false, ...(meta ? { meta } : {}) };
  return out;
}

/** What KineticPoseEstimator.send() publishes for `name` (1.9.0: with mode and stdDevs). */
function estimatorRows(name, { decision = true, mode = true, stdDevs = true } = {}) {
  const rows = [
    [`Field/${name}`, 'pose', { role: 'fusedPose', group: name, frame: 'pedro' }],
    [`${name}/correction`, 'double[]', { group: name, units: 'in, in, rad' }],
    [`${name}/counts`, 'double[]', { group: name }],
  ];
  if (decision) rows.push([`${name}/decision`, 'string', { role: 'visionDecision', group: name }]);
  if (mode) rows.push([`${name}/mode`, 'string', { group: name }]);
  if (stdDevs) rows.push([`${name}/stdDevs`, 'double[]', { group: name, units: 'in, in, rad, in, in, rad' }]);
  return rows;
}

const counts = (byReason) => REASONS.map((r) => byReason[r] ?? 0);

test('REASONS follow the estimator constants (ACCEPTED = 0 ... DISABLED = 13)', () => {
  assert.equal(REASONS.length, 14);
  assert.equal(REASONS[0], 'accepted');
  assert.equal(REASONS[5], 'jump');
  assert.equal(REASONS[10], 'highStdDev');
  assert.equal(REASONS[13], 'disabled');
  for (const r of REASONS) assert.ok(REASON_LABEL[r]);
});

test('REASONS and the mode names match KineticPoseEstimator (NAMES and MODE_NAMES, in order)', () => {
  const java = readFileSync(new URL('../../../robot/src/com/kinetic/KineticPoseEstimator.java', import.meta.url), 'utf8');
  const list = (field) => {
    const m = new RegExp(String.raw`String\[\]\s+${field}\s*=\s*\{([^}]*)\}`).exec(java);
    assert.ok(m, `${field} not found in KineticPoseEstimator.java`);
    return [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
  };
  assert.deepEqual(list('NAMES'), [...REASONS]);
  assert.deepEqual(list('MODE_NAMES').map(parseMode), ['shadow', 'apply']);
});

test('the simulator estimator is found by role, with every leaf', () => {
  const t = topics([['Field/Robot', 'pose', { frame: 'pedro' }], ['Limelight/tx', 'double', { role: 'tx', group: 'Limelight' }], ...estimatorRows('Fused')]);
  const found = fusionEstimators(t);
  assert.equal(found.length, 1);
  assert.deepEqual(found[0], {
    name: 'Fused',
    pose: 'Field/Fused',
    decision: 'Fused/decision',
    counts: 'Fused/counts',
    correction: 'Fused/correction',
    mode: 'Fused/mode',
    stdDevs: 'Fused/stdDevs',
  });
  assert.deepEqual(estimatorTopicList(found[0]), ['Fused/decision', 'Fused/counts', 'Fused/correction', 'Fused/mode', 'Fused/stdDevs']);
  assert.equal(hasEstimator(t), true);
});

test('several estimators with any names are found by role, sorted', () => {
  const t = topics([...estimatorRows('Pose Est'), ...estimatorRows('backCam', { mode: false, stdDevs: false }), ...estimatorRows('Alpha')]);
  const found = fusionEstimators(t);
  assert.deepEqual(found.map((e) => e.name), ['Alpha', 'backCam', 'Pose Est']);
  assert.equal(found[1].mode, undefined);
  assert.equal(found[1].stdDevs, undefined);
  assert.equal(found[2].decision, 'Pose Est/decision');
});

test('before the first frame (no decision topic yet) the fused pose and its leaves find the estimator', () => {
  const t = topics(estimatorRows('Odo', { decision: false }));
  const found = fusionEstimators(t);
  assert.equal(found.length, 1);
  assert.equal(found[0].name, 'Odo');
  assert.equal(found[0].decision, undefined);
  assert.equal(found[0].counts, 'Odo/counts');
});

test('a topic named like the estimator but without a role is not an estimator', () => {
  // "Field/Fused" without role fusedPose, and Fused/* without a decision role: nothing found by name
  const t = topics([
    ['Field/Fused', 'pose', { frame: 'pedro' }],
    ['Fused/decision', 'string'],
    ['Fused/counts', 'double[]'],
  ]);
  assert.deepEqual(fusionEstimators(t), []);
  assert.equal(hasEstimator(t), false);
  // a fused pose from other code, with no estimator leaves, is not an estimator either
  assert.deepEqual(fusionEstimators(topics([['Field/Mine', 'pose', { role: 'fusedPose', group: 'Mine' }]])), []);
});

test('a decision topic without a group is owned by its name', () => {
  const t = topics([
    ['Est/decision', 'string', { role: 'visionDecision' }],
    ['Est/counts', 'double[]'],
  ]);
  const found = fusionEstimators(t);
  assert.equal(found.length, 1);
  assert.equal(found[0].name, 'Est');
  assert.equal(found[0].counts, 'Est/counts');
});

test('readFusion parses the decision, counts, correction, mode, and std devs', () => {
  const [e] = fusionEstimators(topics(estimatorRows('Fused')));
  const r = readFusion(
    {
      'Fused/decision': 'jump',
      'Fused/counts': counts({ accepted: 40, jump: 6, stale: 3 }),
      'Fused/correction': [0.5, -0.25, 0.01],
      'Fused/mode': 'shadow',
      'Fused/stdDevs': [8, 8, 0.5, 1, 1, 0.05],
    },
    e,
  );
  assert.equal(r.mode, 'shadow');
  assert.equal(r.decision, 'jump');
  assert.equal(r.total, 49);
  assert.equal(r.accepted, 40);
  assert.equal(r.rejected, 9);
  assert.deepEqual(r.correction, [0.5, -0.25, 0.01]);
  assert.deepEqual(r.stdDevs, { vision: [8, 8, 0.5], odometry: [1, 1, 0.05] });
  assert.equal(readFusion({ 'Fused/mode': 'apply' }, e).mode, 'apply');
});

test('a missing mode or std devs topic reads as not reported, never as a value', () => {
  const [e] = fusionEstimators(topics(estimatorRows('Old', { mode: false, stdDevs: false })));
  const r = readFusion({ 'Old/decision': 'accepted', 'Old/counts': counts({ accepted: 3 }), 'Old/mode': 'apply', 'Old/stdDevs': [1, 2, 3] }, e);
  assert.equal(r.mode, null);
  assert.equal(r.stdDevs, null);
  assert.equal(r.decision, 'accepted');
  assert.equal(r.accepted, 3);
  // topics listed but no values yet
  const [n] = fusionEstimators(topics(estimatorRows('New')));
  const empty = readFusion({}, n);
  assert.equal(empty.mode, null);
  assert.equal(empty.decision, null);
  assert.equal(empty.counts, null);
  assert.equal(empty.total, 0);
  assert.equal(empty.correction, null);
  assert.equal(empty.stdDevs, null);
});

test('value parsing is defensive', () => {
  assert.equal(parseMode('SHADOW'), 'shadow');
  assert.equal(parseMode(' apply '), 'apply');
  assert.equal(parseMode(1), 'apply');
  assert.equal(parseMode(0), 'shadow');
  assert.equal(parseMode('later'), null);
  assert.equal(parseMode(null), null);
  const c = parseCounts([3, -1, null, 2.7, Number.NaN]);
  assert.equal(c.length, 14);
  assert.deepEqual(c.slice(0, 5), [3, 0, 0, 2, 0]);
  assert.equal(parseCounts('x'), null);
  assert.deepEqual(parseStdDevs([1, 2, 3]), { vision: [1, 2, 3], odometry: null });
  assert.deepEqual(parseStdDevs([1, 2, 3, 4, null, 6]), { vision: [1, 2, 3], odometry: null });
  assert.equal(parseStdDevs([1, null, 3]), null);
  assert.equal(parseStdDevs(5), null);
});

test('countBars: Accepted always, then the reasons with counts, as shares of the largest', () => {
  const bars = countBars(counts({ accepted: 20, jump: 10, outOfField: 5 }));
  assert.deepEqual(bars.map((b) => [b.reason, b.label, b.count, b.share]), [
    ['accepted', 'Accepted', 20, 1],
    ['jump', 'Jump', 10, 0.5],
    ['outOfField', 'Out of field', 5, 0.25],
  ]);
  assert.deepEqual(countBars(null).map((b) => [b.reason, b.count, b.share]), [['accepted', 0, 0]]);
});

test('decisionLabel names every reason, keeps an unknown one, and says when there is none', () => {
  assert.equal(decisionLabel('tooOldForBuffer'), 'Too old for the buffer');
  assert.equal(decisionLabel('accepted'), 'Accepted');
  assert.equal(decisionLabel('newReason'), 'newReason');
  assert.equal(decisionLabel(null), 'No frames yet');
});

test('frameEvent: the growth of the counts, a restart, and no change', () => {
  const a = counts({ accepted: 10, jump: 2 });
  const b = counts({ accepted: 14, jump: 3, stale: 1 });
  const e = frameEvent(a, b, 5000);
  assert.equal(e.tMs, 5000);
  assert.equal(e.accepted, 4);
  assert.equal(e.rejected, 2);
  assert.equal(e.perReason[REASONS.indexOf('jump')], 1);
  assert.equal(e.perReason[REASONS.indexOf('stale')], 1);
  assert.equal(frameEvent(b, b, 6000), null);
  // the first sample is the baseline
  assert.equal(frameEvent(null, b, 6000), null);
  // the robot code started again: the counts went down, so they are all new
  const r = frameEvent(b, counts({ accepted: 2, jump: 1 }), 7000);
  assert.equal(r.accepted, 2);
  assert.equal(r.rejected, 1);
});

test('timeline buckets: oldest first, sums per bucket, events outside the window dropped', () => {
  const now = 100_000;
  const ev = (ago, acc, rejByReason = {}) => {
    const per = REASONS.map((r) => (r === 'accepted' ? acc : rejByReason[r] ?? 0));
    return { tMs: now - ago, accepted: acc, rejected: per.reduce((x, y) => x + y, 0) - acc, perReason: per };
  };
  const events = [ev(29_500, 1), ev(1000, 3, { jump: 2 }), ev(500, 2, { stale: 1, jump: 1 }), ev(40_000, 9)];
  const kept = keepEvents(events, null, now, 30_000);
  assert.equal(kept.length, 3);
  const b = timelineBuckets(kept, now, 30_000, 15);
  assert.equal(b.length, 15);
  assert.equal(b[0].fromSec, 30);
  assert.equal(b[0].toSec, 28);
  assert.equal(b[0].accepted, 1);
  assert.equal(b[14].fromSec, 2);
  assert.equal(b[14].toSec, 0);
  assert.equal(b[14].accepted, 5);
  assert.equal(b[14].rejected, 4);
  assert.deepEqual(b[14].reasons.map((r) => [r.reason, r.count]), [['jump', 3], ['stale', 1]]);
  assert.equal(bucketText(b[14]), 'Last 2 s: 5 accepted, 4 rejected (jump 3, stale 1)');
  assert.equal(bucketText(b[0]), '30 to 28 s ago: 1 accepted, 0 rejected');
  assert.equal(bucketText(b[5]), '20 to 18 s ago: no frames');
  assert.equal(timelineSummary(b, 30), 'Last 30 s: 6 frames accepted and 4 frames rejected.');
  assert.equal(timelineSummary(timelineBuckets([], now, 30_000, 15), 30), 'No frames in the last 30 s.');
  assert.equal(timelineSummary(timelineBuckets([ev(100, 1)], now, 30_000, 15), 30), 'Last 30 s: 1 frame accepted and 0 frames rejected.');
});

test('std dev words carry units', () => {
  assert.equal(inchesText(8), '8.00 in');
  assert.equal(inchesText(12.345), '12.3 in');
  assert.equal(radiansText(0.5), '0.500 rad (28.6°)');
  assert.equal(radiansText(1.5), '1.50 rad (85.9°)');
});
