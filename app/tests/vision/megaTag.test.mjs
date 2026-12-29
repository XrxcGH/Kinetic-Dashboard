// Unit tests for src/pages/vision/megaTag.ts (the MegaTag card's topics, frames, stale rule, error math, and the
// "MegaTag 2 missing" check).  Fixtures are generic and simulator-shaped; no team's names.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ERROR_SERIES,
  MEGATAG_STALE_MS,
  SAME_SPOT_IN,
  cameraPoseStale,
  headingNotTaken,
  isMegaTag2,
  combinedMapLabel,
  isZeroPose,
  megaTagEmptyState,
  megaTagTopics,
  LABEL_H,
  sendsAimOnly,
  newErrorSamples,
  placeMapLabels,
  poseErrorIn,
  poseOf,
  poseStateText,
  readMegaTag,
  toPedroPose,
} from '../../src/pages/vision/megaTag.ts';

/** A topic map from [name, type, meta?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, meta] of rows) out[name] = { name, type, kind: type === 'pose' ? 'pose' : undefined, writable: false, ...(meta ? { meta } : {}) };
  return out;
}

const S = 144;
const NOW = 100_000; // robot clock (ms)

// What the simulator publishes with --sim-camera: odometry in the Pedro frame, both MegaTag poses in the FTC frame.
const SIM = topics([
  ['Field/Robot', 'pose', { frame: 'pedro' }],
  ['Field/Truth', 'pose', { frame: 'pedro' }],
  ['Limelight/valid', 'boolean', { role: 'visionValid', group: 'Limelight' }],
  ['Limelight/captureAgeMs', 'double', { role: 'visionCaptureAge', group: 'Limelight' }],
  ['Field/Limelight', 'pose', { role: 'visionPose', group: 'Limelight', frame: 'ftc' }],
  ['Field/Limelight MT1', 'pose', { role: 'visionPoseAlt', group: 'Limelight', frame: 'ftc' }],
]);

test('a pose is MegaTag 2 by its name, or when the newest other pose beside it is MegaTag 1', () => {
  const T = (...names) => topics(names.map((n) => [n, 'pose']));
  const is = (t, topic, valueTs = {}) => isMegaTag2({ topics: t, valueTs }, topic);
  assert.equal(is(SIM, 'Field/Limelight'), true);
  assert.equal(is(SIM, 'Field/Limelight MT1'), false);
  assert.equal(is(T('Field/Limelight', 'Field/Limelight MT2'), 'Field/Limelight'), false);
  assert.equal(is(T('Field/Limelight', 'Field/Limelight MT2'), 'Field/Limelight MT2'), true);
  assert.equal(is(T('Field/Limelight'), 'Field/Limelight'), false, 'unknown');
  assert.equal(is(T('Field/Front', 'Field/Limelight MT1'), 'Field/Front'), false, 'another camera');
  const both = T('Field/Limelight', 'Field/Limelight MT1', 'Field/Limelight MT2');
  assert.equal(is(both, 'Field/Limelight', { 'Field/Limelight MT1': 10, 'Field/Limelight MT2': 5 }), true);
  assert.equal(is(both, 'Field/Limelight', { 'Field/Limelight MT1': 5, 'Field/Limelight MT2': 10 }), false);
});

test('a warning only while a Limelight accepts no heading that the robot code sends now', () => {
  const T = topics([['Front/headingAgeMs', 'double', { group: 'Front' }], ['Front/status', 'string', { group: 'Front' }]]);
  const st = (age, status = 'OK', ts = NOW - 20, state = 'RUNNING') => ({ topics: T, values: { 'Front/headingAgeMs': age, 'Front/status': status }, valueTs: { 'Front/headingAgeMs': ts }, opModeState: { state } });
  assert.equal(headingNotTaken(st(900), NOW), true);
  assert.equal(headingNotTaken(st(900, 'OK', NOW - 20, 'INIT'), NOW), true);
  assert.equal(headingNotTaken(st(200), NOW), false);
  assert.equal(headingNotTaken(st(null), NOW), false, 'the robot code sends none now');
  assert.equal(headingNotTaken(st(900, 'DISCONNECTED'), NOW), false, 'the status says it');
  assert.equal(headingNotTaken(st(900, 'OK', NOW - 5000), NOW), false, 'an old value');
  assert.equal(headingNotTaken(st(900, 'OK', NOW - 20, 'STOPPED'), NOW), false);
  assert.equal(headingNotTaken({ ...st(900), topics: SIM }, NOW), false, 'limelightHeading was never called');
});

/** Pedro (72, 72) heading 0 is FTC (0, 0) heading pi/2. */
function simState(over = {}) {
  return {
    topics: SIM,
    values: {
      'Field/Robot': [72, 72, 0],
      'Field/Truth': [72, 72, 0],
      'Limelight/valid': true,
      'Limelight/captureAgeMs': 40,
      // 3 in toward +y_ftc = +x_pedro: MegaTag 2 is 3 in off; MegaTag 1 is 4 in off (3, 4, 5 triangle in Pedro).
      'Field/Limelight': [0, 3, Math.PI / 2],
      'Field/Limelight MT1': [-4, 3, Math.PI / 2],
      ...over.values,
    },
    valueTs: {
      'Field/Robot': NOW - 20,
      'Field/Truth': NOW - 20,
      'Limelight/valid': NOW - 20,
      'Limelight/captureAgeMs': NOW - 20,
      'Field/Limelight': NOW - 20,
      'Field/Limelight MT1': NOW - 20,
      ...over.valueTs,
    },
  };
}

test('topics by role: the camera with another MegaTag pose, odometry from the pose ranking', () => {
  const f = megaTagTopics(SIM);
  assert.equal(f.group, 'Limelight');
  assert.equal(f.main, 'Field/Limelight');
  assert.deepEqual(f.alts, ['Field/Limelight MT1']);
  assert.equal(f.odometry, 'Field/Robot');
  assert.equal(f.fused, undefined); // optional: no fused pose on this robot
});

test('topics by name: no roles, the Limelight adapter and simulator names', () => {
  const t = topics([
    ['Field/Robot', 'pose'],
    ['Field/Limelight', 'pose'],
    ['Field/Limelight MT2', 'pose'],
    ['Field/Fused', 'pose'],
  ]);
  const f = megaTagTopics(t);
  assert.equal(f.main, 'Field/Limelight');
  assert.deepEqual(f.alts, ['Field/Limelight MT2']);
  assert.equal(f.fused, 'Field/Fused');
  // a team's own names by role, in the alt pose's group
  const own = topics([
    ['Field/Drive', 'pose', { group: 'Drive' }],
    ['Drive/HeadingDeg', 'double', { role: 'heading', group: 'Drive' }],
    ['Field/FrontCam', 'pose', { role: 'visionPose', group: 'Front' }],
    ['Field/FrontCam MT1', 'pose', { role: 'visionPoseAlt', group: 'Front' }],
    ['Field/Estimate', 'pose', { role: 'fusedPose', group: 'Estimator' }],
  ]);
  const g = megaTagTopics(own);
  assert.deepEqual([g.group, g.main, g.alts, g.odometry, g.fused], ['Front', 'Field/FrontCam', ['Field/FrontCam MT1'], 'Field/Drive', 'Field/Estimate']);
});

test('no odometry: a robot whose only poses are vision poses has none to compare with', () => {
  const t = topics([
    ['Field/Limelight', 'pose', { role: 'visionPose', group: 'Limelight' }],
    ['Field/Limelight MT1', 'pose', { role: 'visionPoseAlt', group: 'Limelight' }],
  ]);
  assert.equal(megaTagTopics(t).odometry, undefined);
  assert.deepEqual(megaTagTopics({}), { group: undefined, main: undefined, alts: [], odometry: undefined, fused: undefined });
});

test('pose values, frames, and the error math', () => {
  assert.deepEqual(poseOf([1, 2, 3]), [1, 2, 3]);
  assert.deepEqual(poseOf(new Float64Array([1, 2])), [1, 2, 0]);
  assert.equal(poseOf([1]), null);
  assert.equal(poseOf('1,2'), null);
  assert.equal(poseOf([NaN, 2, 0]), null);
  assert.equal(isZeroPose([0, 0, 0]), true);
  assert.equal(isZeroPose([0, 0, 0.1]), false);
  assert.equal(isZeroPose(null), false);
  // FTC (0, 0, pi/2) is Pedro (72, 72, 0); Pedro stays as it is
  const p = toPedroPose([0, 0, Math.PI / 2], 'ftc', S);
  assert.deepEqual(p.map((v) => Math.round(v * 1e9) / 1e9), [72, 72, 0]);
  assert.deepEqual(toPedroPose([10, 20, 1], 'pedro', S), [10, 20, 1]);
  assert.equal(poseErrorIn([0, 0], [3, 4]), 5);
});

test('readMegaTag: MegaTag 2 is the main pose, MegaTag 1 the other, errors against odometry across frames', () => {
  const r = readMegaTag(simState(), megaTagTopics(SIM), NOW, 'auto', S);
  assert.equal(r.odometry.topic, 'Field/Robot');
  assert.deepEqual(r.poses.map((p) => [p.slot, p.topic, p.state]), [
    ['mt2', 'Field/Limelight', 'fresh'],
    ['mt1', 'Field/Limelight MT1', 'fresh'],
  ]);
  assert.ok(Math.abs(r.poses[0].errorIn - 3) < 1e-9);
  assert.ok(Math.abs(r.poses[1].errorIn - 5) < 1e-9);
  assert.equal(r.mt2Missing, false);
  // a topic with no meta.frame follows the Field widget's frame setting: read as FTC, the odometry moves to the corner
  const noFrame = { ...SIM, 'Field/Robot': { ...SIM['Field/Robot'], meta: {} } };
  const r2 = readMegaTag({ ...simState(), topics: noFrame }, megaTagTopics(noFrame), NOW, 'ftc', S);
  assert.deepEqual(r2.odometry.pose.slice(0, 2), [144, 0]);
});

test('the main pose is MegaTag 1 when the other pose is named MT2', () => {
  const t = topics([
    ['Field/Robot', 'pose'],
    ['Field/Limelight', 'pose', { role: 'visionPose', group: 'Limelight' }],
    ['Field/Limelight MT2', 'pose', { role: 'visionPoseAlt', group: 'Limelight' }],
  ]);
  const st = { topics: t, values: { 'Field/Robot': [10, 10, 0], 'Field/Limelight': [11, 10, 0], 'Field/Limelight MT2': [10, 12, 0] }, valueTs: {} };
  const r = readMegaTag(st, megaTagTopics(t), NOW, 'pedro', S);
  assert.deepEqual(r.poses.map((p) => [p.slot, p.label]), [
    ['mt2', 'MegaTag 2'],
    ['mt1', 'MegaTag 1'],
  ]);
  assert.equal(r.poses.find((p) => p.slot === 'mt1').topic, 'Field/Limelight');
});

test('without another pose the camera pose is a vision pose of unknown MegaTag', () => {
  const t = topics([
    ['Field/Robot', 'pose'],
    ['Field/Front', 'pose', { role: 'visionPose', group: 'Front' }],
  ]);
  const r = readMegaTag({ topics: t, values: { 'Field/Robot': [0, 0, 0], 'Field/Front': [1, 1, 0] }, valueTs: {} }, megaTagTopics(t), 0, 'pedro', S);
  assert.deepEqual(r.poses.map((p) => [p.slot, p.label]), [['vision', 'Vision pose']]);
  assert.equal(r.mt2Missing, false);
});

test('the stale rule: no target, an old capture, or a frozen topic', () => {
  // fresh
  assert.deepEqual(cameraPoseStale(simState(), 'Field/Limelight', NOW), { stale: false, ageMs: 60 });
  // the camera sees no target
  assert.deepEqual(cameraPoseStale(simState({ values: { 'Limelight/valid': false } }), 'Field/Limelight', NOW), { stale: true, why: 'noTarget' });
  assert.equal(cameraPoseStale(simState({ values: { 'Limelight/valid': 0 } }), 'Field/Limelight', 0).why, 'noTarget');
  // the capture age (captureAgeMs plus the time since it arrived) reaches the limit
  const old = cameraPoseStale(simState({ values: { 'Limelight/captureAgeMs': 900 }, valueTs: { 'Limelight/captureAgeMs': NOW - 150 } }), 'Field/Limelight', NOW);
  assert.deepEqual(old, { stale: true, why: 'old', ageMs: 1050 });
  // a frozen topic: fresh capture age (the camera still runs) but the pose itself stopped (a MegaTag switch leftover)
  const frozen = cameraPoseStale(simState({ valueTs: { 'Field/Limelight MT1': NOW - MEGATAG_STALE_MS } }), 'Field/Limelight MT1', NOW);
  assert.deepEqual(frozen, { stale: true, why: 'frozen', ageMs: MEGATAG_STALE_MS });
  // an unknown robot clock: only the no-target answer counts
  assert.deepEqual(cameraPoseStale(simState({ valueTs: { 'Field/Limelight': 0 } }), 'Field/Limelight', 0), { stale: false });
  // a stale pose has no error and is drawn stale
  const r = readMegaTag(simState({ values: { 'Limelight/valid': false } }), megaTagTopics(SIM), NOW, 'auto', S);
  assert.ok(r.poses.every((p) => p.state === 'stale' && p.errorIn === undefined));
  assert.equal(poseStateText(r.poses[0]), 'Stale: no target in view');
});

test('a MegaTag switch at runtime: the old other-pose topic stays, drawn stale, never hidden', () => {
  // The robot code switched megaTag2 off: the main pose is MegaTag 1 now, "MT2" is the live other pose, and the old
  // "MT1" topic is frozen with its last value.
  const t = { ...SIM, ...topics([['Field/Limelight MT2', 'pose', { role: 'visionPoseAlt', group: 'Limelight', frame: 'ftc' }]]) };
  const st = simState({ values: { 'Field/Limelight MT2': [0, 2, Math.PI / 2] }, valueTs: { 'Field/Limelight MT1': NOW - 5000, 'Field/Limelight MT2': NOW - 10 } });
  const f = megaTagTopics({ ...t });
  assert.deepEqual(f.alts, ['Field/Limelight MT1', 'Field/Limelight MT2']);
  const r = readMegaTag({ ...st, topics: t }, f, NOW, 'auto', S);
  assert.deepEqual(r.poses.map((p) => [p.slot, p.topic, p.state, !!p.leftover]), [
    ['mt2', 'Field/Limelight MT2', 'fresh', false],
    ['mt1', 'Field/Limelight', 'fresh', false],
    ['mt1', 'Field/Limelight MT1', 'stale', true],
  ]);
  const left = r.poses[2];
  assert.equal(left.why, 'frozen');
  assert.equal(poseStateText(left), 'Stale: no update for 5.0 s');
  assert.equal(left.errorIn, undefined);
  assert.equal(r.mt2Missing, false);
});

test('MegaTag 2 missing while MegaTag 1 publishes', () => {
  const f = megaTagTopics(SIM);
  // all zero: the Limelight did not compute MegaTag 2 (no robot heading this frame)
  const zero = readMegaTag(simState({ values: { 'Field/Limelight': [0, 0, 0] } }), f, NOW, 'auto', S);
  assert.equal(zero.poses[0].state, 'zero');
  assert.equal(zero.poses[0].pose, null);
  assert.equal(poseStateText(zero.poses[0]), 'Not computed (all zero)');
  assert.equal(zero.mt2Missing, true);
  // no value yet
  const st = simState();
  delete st.values['Field/Limelight'];
  assert.equal(readMegaTag(st, f, NOW, 'auto', S).mt2Missing, true);
  // the MegaTag 2 topic stopped while MegaTag 1 keeps arriving
  assert.equal(readMegaTag(simState({ valueTs: { 'Field/Limelight': NOW - 3000 } }), f, NOW, 'auto', S).mt2Missing, true);
  // MegaTag 1 stale too: nothing to say
  assert.equal(readMegaTag(simState({ values: { 'Field/Limelight': [0, 0, 0], 'Limelight/valid': false } }), f, NOW, 'auto', S).mt2Missing, false);
  // both fresh
  assert.equal(readMegaTag(simState(), f, NOW, 'auto', S).mt2Missing, false);
});

test('the fused pose is optional, compared with odometry, and never stale by age', () => {
  const t = { ...SIM, ...topics([['Field/Fused', 'pose', { role: 'fusedPose', frame: 'pedro' }]]) };
  const st = simState({ values: { 'Field/Fused': [73, 72, 0] }, valueTs: { 'Field/Fused': NOW - 60_000 } });
  const r = readMegaTag({ ...st, topics: t }, megaTagTopics(t), NOW, 'auto', S);
  const fused = r.poses.find((p) => p.slot === 'fused');
  assert.equal(fused.topic, 'Field/Fused');
  assert.equal(fused.state, 'fresh');
  assert.ok(Math.abs(fused.errorIn - 1) < 1e-9);
  assert.equal(r.poses.at(-1).slot, 'fused');
  // fallback name without a role
  const named = { ...SIM, ...topics([['Field/Fused', 'pose']]) };
  assert.equal(megaTagTopics(named).fused, 'Field/Fused');
  assert.equal(megaTagTopics(named).odometry, 'Field/Robot');
});

test('error samples: one per new pose value, timed at it, only for fresh poses with odometry', () => {
  const f = megaTagTopics(SIM);
  const last = new Map();
  const r = readMegaTag(simState(), f, NOW, 'auto', S);
  const first = newErrorSamples(r, last);
  assert.deepEqual(
    first.map((e) => [e.series, e.tSec, Math.round(e.value * 1e6) / 1e6]),
    [
      [ERROR_SERIES.mt2, (NOW - 20) / 1000, 3],
      [ERROR_SERIES.mt1, (NOW - 20) / 1000, 5],
    ],
  );
  // the same values again: nothing new
  assert.deepEqual(newErrorSamples(r, last), []);
  // a newer MegaTag 2 value only
  const r2 = readMegaTag(simState({ valueTs: { 'Field/Limelight': NOW - 5 } }), f, NOW, 'auto', S);
  assert.deepEqual(newErrorSamples(r2, last).map((e) => e.series), [ERROR_SERIES.mt2]);
  // no odometry value: no error, no sample
  const st = simState({ valueTs: { 'Field/Limelight': NOW } });
  delete st.values['Field/Robot'];
  assert.deepEqual(newErrorSamples(readMegaTag(st, f, NOW, 'auto', S), last), []);
  // a little older than the last value: not added again; far older (the robot restarted its clock): the series restarts
  const back = (ms) => simState({ valueTs: { 'Field/Limelight': ms, 'Field/Limelight MT1': ms } });
  assert.deepEqual(newErrorSamples(readMegaTag(back(NOW - 1000), f, NOW, 'auto', S), last), []);
  const restarted = newErrorSamples(readMegaTag(back(800), f, 1000, 'auto', S), last);
  assert.deepEqual(
    restarted.map((e) => [e.series, e.tSec]),
    [
      [ERROR_SERIES.mt2, 0.8],
      [ERROR_SERIES.mt1, 0.8],
    ],
  );
  assert.equal(last.get(ERROR_SERIES.mt2), 800);
  // the series are laptop names, never robot topics
  for (const s of Object.values(ERROR_SERIES)) assert.ok(s.startsWith('$'), s);
});

test('map labels: next to their markers, inside the map, never over another label or marker', () => {
  // three markers a few pixels apart (poses within an inch of each other), as on the near-the-robot map
  const items = [
    { x: 200, y: 200, w: 40, prefer: 7 },
    { x: 205, y: 196, w: 30, prefer: 1 },
    { x: 196, y: 203, w: 30, prefer: 3 },
  ];
  const spots = placeMapLabels(items, 400);
  const boxes = spots.map((s, i) => ({ l: s.left, t: s.top, w: items[i].w, h: LABEL_H }));
  const hit = (a, b) => a.l < b.l + b.w && b.l < a.l + a.w && a.t < b.t + b.h && b.t < a.t + a.h;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) assert.equal(hit(boxes[i], boxes[j]), false, `${i} ${j}`);
    for (const m of items) assert.equal(hit(boxes[i], { l: m.x - 9, t: m.y - 9, w: 18, h: 18 }), false);
    assert.ok(boxes[i].l >= 2 && boxes[i].t >= 2 && boxes[i].l + boxes[i].w <= 398 && boxes[i].t + LABEL_H <= 398);
  }
  // the preferred side when it is free: down right of the marker
  const [one] = placeMapLabels([{ x: 100, y: 100, w: 40, prefer: 7 }], 400);
  assert.deepEqual(one, { left: 110, top: 110 });
  // at the right edge it turns to another side
  const [edge] = placeMapLabels([{ x: 395, y: 100, w: 40, prefer: 0 }], 400);
  assert.ok(edge.left + 40 <= 398);
  // no room at all: left out
  assert.deepEqual(placeMapLabels([{ x: 10, y: 10, w: 500, prefer: 0 }], 40), [null]);
});

test('map labels: poses all within 1 in share one label (1.9.13, L55)', () => {
  assert.equal(SAME_SPOT_IN, 1);
  const together = [[72, 72, 0], [72.4, 72.3, 0.1], [71.8, 72.5, 0], [72.2, 71.9, 0]];
  assert.equal(combinedMapLabel(together), '4 poses within 1 in');
  assert.equal(combinedMapLabel([[0, 0, 0], [0.6, 0.8, 0]]), '2 poses within 1 in', 'exactly 1 in apart still counts');
  assert.equal(combinedMapLabel([[0, 0, 0], [0.5, 0, 0], [1.2, 0, 0]]), null, 'one pair 1.2 in apart: each its own label');
  assert.equal(combinedMapLabel([[0, 0, 0]]), null, 'one pose keeps its own label');
  assert.equal(combinedMapLabel([]), null);
});

// ------------------------------------------------------------------------------------------------ empty state

test('no camera pose, but the robot aims from tx and ty: the empty state says so', () => {
  const aim = topics([
    ['Field/Robot', 'pose', { frame: 'pedro' }],
    ['Limelight/tx', 'double', { role: 'tx', group: 'Limelight' }],
    ['Limelight/ty', 'double', { role: 'ty', group: 'Limelight' }],
    ['Limelight/valid', 'boolean', { role: 'visionValid', group: 'Limelight' }],
  ]);
  const found = megaTagTopics(aim);
  assert.equal(found.main, undefined);
  assert.deepEqual(found.alts, []);
  assert.ok(sendsAimOnly(aim));
  const e = megaTagEmptyState(aim);
  assert.equal(e.aimOnly, true);
  assert.equal(e.title, 'No MegaTag pose from the robot yet');
  assert.match(e.hint, /tx and ty/);
  assert.match(e.hint, /role visionPose/);
  assert.match(e.hint, /Limelight adapter/);
});

test('older robot code with plain Limelight names (no roles) also counts as aiming only', () => {
  const old = topics([
    ['Limelight/tx', 'double'],
    ['Limelight/ty', 'double'],
  ]);
  assert.ok(sendsAimOnly(old));
  assert.equal(megaTagEmptyState(old).aimOnly, true);
});

test('no camera values at all: the empty state waits for an OpMode that sends the pose', () => {
  const none = topics([['Field/Robot', 'pose', { frame: 'pedro' }]]);
  assert.equal(sendsAimOnly(none), false);
  const e = megaTagEmptyState(none);
  assert.equal(e.aimOnly, false);
  assert.match(e.hint, /Start an OpMode/);
  assert.doesNotMatch(e.hint, /tx and ty/);
});

test('the empty-state copy: sentence case, American English, no dashes or team names', () => {
  for (const t of [megaTagEmptyState({}), megaTagEmptyState(topics([['Limelight/tx', 'double']]))]) {
    assert.match(t.title, /^[A-Z][^.]*[a-z]$/);
    assert.match(t.hint, /^[A-Z].*\.$/);
    assert.doesNotMatch(`${t.title} ${t.hint}`, /[–—]|colour|centre|team \d+/i);
  }
});

test('odometry and the fused pose are the last values once the robot is not live, and fresh at rest or in a replay', () => {
  const t = { ...SIM, 'Field/Fused': { name: 'Field/Fused', type: 'pose', kind: 'pose', writable: false } };
  const st = { ...simState({ values: { 'Field/Fused': [72, 72, 0] }, valueTs: { 'Field/Fused': NOW - 60_000 } }), topics: t };
  const states = (link) => {
    const r = readMegaTag({ ...st, ...link }, megaTagTopics(t), NOW, 'pedro', S);
    return [r.odometry, r.poses.find((p) => p.slot === 'fused')].map(poseStateText);
  };
  assert.deepEqual(states({ status: 'connected', source: 'live' }), ['Reference', 'Fresh'], 'a robot at rest');
  assert.deepEqual(states({ status: 'connected', source: 'live', notResponding: true }), ['Last value', 'Last value']);
  assert.deepEqual(states({ status: 'connecting', source: 'live' }), ['Last value', 'Last value']);
  assert.deepEqual(states({ status: 'disconnected', source: 'replay' }), ['Reference', 'Fresh']);
});