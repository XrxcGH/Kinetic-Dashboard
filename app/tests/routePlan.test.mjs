// Unit tests for src/field/routePlan.ts (route plan parsing, end-pose inference, progress, pose source, odometry ring).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  asFieldFrame,
  frameHeadingToPedro,
  framePointToPedro,
  FUSED_POSE_FALLBACK,
  fusedDecisionOf,
  fusedDecisionTopic,
  isFusedPoseTopic,
  OdoUncertainty,
  ODO_RING,
  pedroHeadingToFrame,
  pedroPointToFrame,
  pedroVectorToFrame,
  robotSizeFromMeta,
  parseRoutePlan,
  planSummary,
  poseSourceOf,
  poseTags,
  progressTopicName,
  resolveFusedPoseTopics,
  resolveTagsTopic,
  stepState,
  stepTimeText,
  tagsFromValue,
} from '../src/field/routePlan.ts';
import { mainPoseTopic, rankPoseTopics } from '../src/robot/poseRank.ts';

const H = -Math.PI / 2;
const plan = () => ({
  name: 'Self anchor, shoot, park',
  id: 'self_anchor_shoot_park',
  frame: 'pedro',
  alliance: 'red',
  robot: { w: 16, l: 17.5 },
  totalSec: 8.4,
  steps: [
    { kind: 'start', pose: [57.924, 9.77, H], t0: 0, t1: 0 },
    { kind: 'score', label: 'Shoot 3 at the UP cell', pose: [57.924, 9.77, H], target: [57.924, 54.156], count: 3, t0: 0, t1: 2.6 },
    { kind: 'drive', path: [57.924, 9.77, 40, 60, 22, 120.5], t0: 2.6, t1: 6.2 },
    { kind: 'score', pose: [22, 120.5, 0.5], target: [57.924, 54.156], count: 3, t0: 6.2, t1: 8.0 },
    { kind: 'wait', pose: [22, 120.5, 0.5], seconds: 0.4 },
    { kind: 'marker', label: 'Gate', pose: [30, 100, 0] },
    { kind: 'park', pose: [22, 120.5, 0.5], t0: 8.0, t1: 8.4 },
  ],
});

test('parses an object plan', () => {
  const p = parseRoutePlan(plan());
  assert.ok(p);
  assert.equal(p.name, 'Self anchor, shoot, park');
  assert.equal(p.id, 'self_anchor_shoot_park');
  assert.equal(p.frame, 'pedro');
  assert.equal(p.alliance, 'red');
  assert.deepEqual(p.robot, { w: 16, l: 17.5 });
  assert.equal(p.totalSec, 8.4);
  assert.equal(p.steps.length, 7);
  assert.deepEqual(p.steps.map((s) => s.number), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(p.steps[1].text, 'Shoot 3 at the UP cell');
  assert.equal(p.steps[3].text, 'Score 3 at (57.9, 54.2)');
  assert.equal(p.steps[2].text, 'Drive to (22.0, 120.5)');
  assert.equal(p.steps[4].text, 'Wait 0.4 s at (22.0, 120.5)');
  assert.equal(p.steps[0].text, 'Start at (57.9, 9.8)');
  assert.equal(p.steps[6].text, 'Park at (22.0, 120.5)');
  assert.equal(p.steps[5].text, 'Gate');
  // Badge anchors: the pose, else the halfway point of the drive path.
  assert.deepEqual(p.steps[0].anchor, [57.924, 9.77]);
  const a = p.steps[2].anchor;
  assert.ok(a && Number.isFinite(a[0]) && Number.isFinite(a[1]));
  assert.equal(planSummary(p), 'Route Self anchor, shoot, park: 7 steps, about 8.4 s, ends at x 22.0, y 120.5.');
});

test('parses a JSON string plan, and the live simulator shape', () => {
  const p = parseRoutePlan(JSON.stringify(plan()));
  assert.ok(p);
  assert.equal(p.steps.length, 7);
  const sim = {
    name: 'Self: shoot 4 from the start, no drive', id: 'self_shoot_only', frame: 'pedro', alliance: 'red',
    robot: { w: 16, l: 17.5 }, totalSec: 2.6,
    steps: [
      { kind: 'start', pose: [57.924, 9.77, H], t0: 0, t1: 0, note: 'Anchor start.' },
      { kind: 'score', label: 'Shoot 4 at the UP cell', pose: [57.924, 9.77, H], target: [57.924, 54.156], count: 4, t0: 0, t1: 2.6 },
      { kind: 'end', pose: [57.924, 9.77, H], t0: 2.6, t1: 2.6 },
    ],
  };
  const s = parseRoutePlan(JSON.stringify(sim));
  assert.ok(s);
  assert.equal(s.hasExplicitEnd, true);
  assert.equal(s.steps[0].note, 'Anchor start.');
  assert.equal(planSummary(s), 'Route Self: shoot 4 from the start, no drive: 3 steps, about 2.6 s, ends at x 57.9, y 9.8.');
});

test('rejects garbage', () => {
  for (const v of [undefined, null, 0, 42, true, '', 'not json', '{"steps":', '[1,2,3]', '{"name":"x"}', [], [1, 2], { steps: 'no' }, { steps: null }]) {
    assert.equal(parseRoutePlan(v), null, JSON.stringify(v));
  }
  const empty = parseRoutePlan({ steps: [] });
  assert.ok(empty);
  assert.equal(empty.steps.length, 0);
  assert.equal(empty.endPose, null);
  assert.equal(planSummary(empty), 'Route: no steps.');
});

test('drops unknown kinds and non-finite geometry, keeps the rest with their original indices', () => {
  const p = parseRoutePlan({
    name: 'Mixed',
    frame: 'nope',
    alliance: 'BLUE',
    robot: { w: NaN, l: 17 },
    totalSec: Infinity,
    steps: [
      { kind: 'start', pose: [1, 2, 0] },
      { kind: 'teleport', pose: [5, 5, 0] },
      { kind: 'drive', path: [1, 2, NaN, 4] },
      'junk',
      null,
      { kind: 'score', pose: [3, 4, Infinity], target: [0, 0] },
      { kind: 'INTAKE', pose: [10, 20, 1], target: [12, 22], count: 2, t0: NaN, t1: 3, nominal: 'yes', error: true },
      { kind: 'drive', path: [10, 20, 30, 40, 50] },
    ],
  });
  assert.ok(p);
  assert.equal(p.frame, undefined);
  assert.equal(p.alliance, 'blue');
  assert.equal(p.robot, undefined);
  assert.equal(p.totalSec, undefined);
  assert.deepEqual(p.steps.map((s) => s.kind), ['start', 'intake', 'drive']);
  assert.deepEqual(p.steps.map((s) => s.index), [0, 6, 7]);
  assert.deepEqual(p.steps.map((s) => s.number), [1, 7, 8]);
  const intake = p.steps[1];
  assert.equal(intake.t0, undefined);
  assert.equal(intake.t1, 3);
  assert.equal(intake.nominal, undefined);
  assert.equal(intake.error, true);
  assert.equal(intake.text, 'Intake 2 at (12.0, 22.0)');
  assert.deepEqual(p.steps[2].path, [10, 20, 30, 40]); // trailing odd coordinate ignored
});

test('end pose: explicit end step wins', () => {
  const p = parseRoutePlan({
    steps: [
      { kind: 'start', pose: [0, 0, 0] },
      { kind: 'end', pose: [5, 6, 1] },
      { kind: 'park', pose: [9, 9, 2] },
    ],
  });
  assert.deepEqual(p.endPose, [5, 6, 1]);
  assert.equal(p.hasExplicitEnd, true);
});

test('end pose: a marker last is skipped', () => {
  const p = parseRoutePlan({
    steps: [
      { kind: 'start', pose: [0, 0, 0] },
      { kind: 'park', pose: [22, 120.5, 0.5] },
      { kind: 'marker', label: 'Done', pose: [70, 70, 0] },
    ],
  });
  assert.deepEqual(p.endPose, [22, 120.5, 0.5]);
  assert.equal(p.hasExplicitEnd, false);
});

test('end pose: a drive last ends at its last point with the previous heading', () => {
  const p = parseRoutePlan({
    steps: [
      { kind: 'start', pose: [0, 0, 1.25] },
      { kind: 'marker', pose: [5, 5, 0] },
      { kind: 'drive', path: [0, 0, 10, 10, 20, 30] },
      { kind: 'marker', pose: [6, 6, 0] },
    ],
  });
  assert.deepEqual(p.endPose, [20, 30, 1.25]);
  assert.equal(p.hasExplicitEnd, false);
  const noPose = parseRoutePlan({ steps: [{ kind: 'drive', path: [0, 0, 3, 4] }] });
  assert.deepEqual(noPose.endPose, [3, 4, 0]);
  const markersOnly = parseRoutePlan({ steps: [{ kind: 'marker', pose: [1, 1, 0] }] });
  assert.equal(markersOnly.endPose, null);
});

test('caches by value identity', () => {
  const obj = plan();
  const a = parseRoutePlan(obj);
  assert.equal(parseRoutePlan(obj), a);
  assert.notEqual(parseRoutePlan(plan()), a); // a new object is parsed anew
  const s = JSON.stringify(plan());
  const b = parseRoutePlan(s);
  assert.equal(parseRoutePlan(s), b);
  assert.equal(parseRoutePlan(JSON.stringify(plan())), b); // equal strings share a cache entry
  const bad = { steps: 'x' };
  assert.equal(parseRoutePlan(bad), null);
  assert.equal(parseRoutePlan(bad), null);
  // The string cache stays small but still works after many distinct strings.
  for (let i = 0; i < 50; i++) parseRoutePlan(JSON.stringify({ name: `r${i}`, steps: [] }));
  assert.equal(parseRoutePlan(JSON.stringify({ name: 'r49', steps: [] })).name, 'r49');
});

test('step time text', () => {
  assert.equal(stepTimeText({ t0: 6.2, t1: 8 }), 't 6.2–8.0 s');
  assert.equal(stepTimeText({ t0: 2.6, t1: 2.6 }), 't 2.6 s');
  assert.equal(stepTimeText({ t0: 1 }), 't 1.0 s');
  assert.equal(stepTimeText({ t1: 4.04 }), 't 4.0 s');
  assert.equal(stepTimeText({}), '');
  assert.equal(stepTimeText({ t0: NaN, t1: undefined }), '');
});

test('progress topic and step states', () => {
  assert.equal(progressTopicName('Field/Auto'), 'Field/AutoStep');
  assert.equal(stepState(0, undefined), 'idle');
  assert.equal(stepState(0, null), 'idle');
  assert.equal(stepState(0, -1), 'idle');
  assert.equal(stepState(2, NaN), 'idle');
  assert.equal(stepState(0, 2), 'done');
  assert.equal(stepState(1, 2), 'done');
  assert.equal(stepState(2, 2), 'current');
  assert.equal(stepState(3, 2), 'upcoming');
  assert.equal(stepState(0, 0), 'current');
  assert.equal(stepState(6, 99), 'done'); // past the end: everything finished
});

test('pose tags and tags topic resolution', () => {
  assert.equal(poseTags([1, 2, 3, 2]), 2);
  assert.equal(poseTags([1, 2, 3, 0]), 0);
  assert.equal(poseTags([1, 2, 3]), undefined);
  assert.equal(poseTags([1, 2, 3, NaN]), undefined);
  assert.equal(poseTags(undefined), undefined);

  const info = (name, type) => ({ name, type, writable: false, kind: 'value' });
  const both = { 'Limelight/tagCount': info('Limelight/tagCount', 'double'), 'Limelight/valid': info('Limelight/valid', 'boolean') };
  const validOnly = { 'Limelight/valid': info('Limelight/valid', 'boolean') };
  assert.equal(resolveTagsTopic(both, 'Vision/Tags'), 'Vision/Tags');
  assert.equal(resolveTagsTopic(both, '  '), 'Limelight/tagCount');
  assert.equal(resolveTagsTopic(both, ''), 'Limelight/tagCount');
  assert.equal(resolveTagsTopic(validOnly, ''), 'Limelight/valid');
  assert.equal(resolveTagsTopic({}, ''), '');

  // roles beat the old names; the setting beats roles
  const role = (name, type, meta) => ({ name, type, writable: false, kind: 'value', meta });
  const withRoles = {
    ...both,
    'Webcam/count': role('Webcam/count', 'double', { role: 'tagCount', group: 'Webcam' }),
    'Front/n': role('Front/n', 'double', { role: 'tagCount', group: 'Front' }),
    'Cam/seen': role('Cam/seen', 'boolean', { role: 'visionValid', group: 'Cam' }),
  };
  assert.equal(resolveTagsTopic(withRoles, ''), 'Front/n'); // first by group name
  assert.equal(resolveTagsTopic(withRoles, 'Vision/Tags'), 'Vision/Tags');
  const odo = { ...withRoles, 'Robot/Tags': role('Robot/Tags', 'double', { role: 'poseSource', group: 'Robot' }) };
  assert.equal(resolveTagsTopic(odo, ''), 'Robot/Tags'); // the odometry's own tag count first
  assert.equal(resolveTagsTopic({ ...both, 'Cam/seen': withRoles['Cam/seen'] }, ''), 'Limelight/tagCount'); // a count before valid
  assert.equal(resolveTagsTopic({ ...validOnly, 'Cam/seen': withRoles['Cam/seen'] }, ''), 'Cam/seen');
  assert.equal(resolveTagsTopic({ 'X/n': role('X/n', 'double', { role: 'tagCount' }), 'Front/n': withRoles['Front/n'] }, ''), 'Front/n'); // no group last

  assert.equal(tagsFromValue(3), 3);
  assert.equal(tagsFromValue(NaN), undefined);
  assert.equal(tagsFromValue(true), 1);
  assert.equal(tagsFromValue(false), 0);
  assert.equal(tagsFromValue(['34', '35']), 2);
  assert.equal(tagsFromValue([]), 0);
  assert.equal(tagsFromValue('2'), undefined);
  assert.equal(tagsFromValue(undefined), undefined);

  assert.equal(poseSourceOf(2), 'fix');
  assert.equal(poseSourceOf(1), 'fix');
  assert.equal(poseSourceOf(0), 'odometry');
  assert.equal(poseSourceOf(undefined), 'unknown');
  assert.equal(poseSourceOf(NaN), 'unknown');
});

test('odometry uncertainty grows with distance and time, ignores teleports, resets on a fix', () => {
  const u = new OdoUncertainty();
  assert.equal(u.radiusIn(0), 0);
  assert.equal(u.sinceFixSec(0), null);

  u.update('fix', 0, 0, 1000);
  assert.equal(u.source, 'fix');
  assert.equal(u.radiusIn(1000), ODO_RING.baseIn);
  assert.equal(u.sinceFixSec(1000), 0);

  u.update('odometry', 10, 0, 2000); // 10 in
  u.update('odometry', 10, 20, 3000); // 20 in
  u.update('odometry', 100, 20, 3500); // teleport (90 in), ignored
  u.update('odometry', 100, 30, 5000); // 10 in
  assert.equal(u.distanceIn, 40);
  assert.equal(u.sinceFixSec(5000), 4);
  assert.ok(Math.abs(u.radiusIn(5000) - (1 + 0.02 * 40 + 0.25 * 4)) < 1e-9);
  assert.ok(u.radiusIn(6000) > u.radiusIn(5000)); // grows while standing still

  assert.equal(u.radiusIn(1000 + 3600e3), ODO_RING.maxIn); // capped

  u.update('fix', 100, 30, 7000);
  assert.equal(u.distanceIn, 0);
  assert.equal(u.radiusIn(7000), 1);
  assert.equal(u.sinceFixSec(9000), 2);
  u.update('odometry', 100, 35, 8000);
  assert.ok(Math.abs(u.radiusIn(8000) - (1 + 0.02 * 5 + 0.25 * 1)) < 1e-9);

  u.update('unknown', 0, 0, 9000);
  assert.equal(u.radiusIn(9000), 0);
  assert.equal(u.sinceFixSec(9000), null);
});

test('odometry with no fix yet measures time from when odometry began', () => {
  const u = new OdoUncertainty();
  u.update('odometry', 0, 0, 10_000);
  u.update('odometry', 0, 0, 14_000);
  assert.equal(u.sinceFixSec(14_000), null);
  assert.ok(Math.abs(u.radiusIn(14_000) - (1 + 0.25 * 4)) < 1e-9);
  u.update('odometry', NaN, 5, 15_000); // bad position: no distance, no crash
  assert.equal(u.distanceIn, 0);
});

// ---- field frames (Pedro drawing frame <-> official FTC field frame)

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const wrap = (h) => Math.atan2(Math.sin(h), Math.cos(h));

test('an FTC pose at (0, 0, 0) is the field center, facing the audience (Pedro -y)', () => {
  const S = 144;
  const [x, y] = framePointToPedro('ftc', S, 0, 0);
  near(x, 72);
  near(y, 72);
  const h = frameHeadingToPedro('ftc', 0);
  near(Math.cos(h), 0);
  near(Math.sin(h), -1); // pointing at y = 0, the audience wall in the BIOBUZZ drawing
});

test('FTC +y points from the red wall (Pedro x = 0) toward blue (Pedro x = S)', () => {
  const S = 141.348;
  const red = framePointToPedro('ftc', S, 0, -S / 2);
  const blue = framePointToPedro('ftc', S, 0, S / 2);
  near(red[0], 0);
  near(blue[0], S);
  near(red[1], S / 2);
  // facing blue in FTC (heading +90 degrees) is facing +x in Pedro (heading 0)
  near(wrap(frameHeadingToPedro('ftc', Math.PI / 2)), 0);
});

test("matches Pedro Pathing's FTCCoordinates.convertToPedro on a 144 in field", () => {
  // convertToPedro: rotate by -90 degrees (heading too), then add (72, 72)
  const pedroOf = (x, y, h) => [y + 72, -x + 72, h - Math.PI / 2];
  for (const [x, y, h] of [[10, 20, 0.3], [-50, 33, -2], [71, -71, Math.PI]]) {
    const want = pedroOf(x, y, h);
    const [px, py] = framePointToPedro('ftc', 144, x, y);
    near(px, want[0]);
    near(py, want[1]);
    near(frameHeadingToPedro('ftc', h), want[2]);
  }
});

test('frame conversions round-trip, and pedro is the identity', () => {
  const S = 141.348;
  for (const [x, y, h] of [[0, 0, 0], [12.5, -40, 1.1], [-70, 70, -3]]) {
    const [px, py] = framePointToPedro('ftc', S, x, y);
    const [bx, by] = pedroPointToFrame('ftc', S, px, py);
    near(bx, x);
    near(by, y);
    near(pedroHeadingToFrame('ftc', frameHeadingToPedro('ftc', h)), h);
    assert.deepEqual(framePointToPedro('pedro', S, x, y), [x, y]);
    assert.deepEqual(framePointToPedro(undefined, S, x, y), [x, y]);
    assert.equal(frameHeadingToPedro('pedro', h), h);
  }
  // a displacement rotates with the frame (no shift)
  const [ax, ay] = framePointToPedro('ftc', S, 3, 4);
  const [bx, by] = framePointToPedro('ftc', S, 8, 6);
  const [dx, dy] = pedroVectorToFrame('ftc', bx - ax, by - ay);
  near(dx, 5);
  near(dy, 2);
});

test('asFieldFrame and robotSizeFromMeta', () => {
  assert.equal(asFieldFrame('ftc'), 'ftc');
  assert.equal(asFieldFrame('pedro'), 'pedro');
  assert.equal(asFieldFrame(null), undefined);
  assert.equal(asFieldFrame('FTC'), undefined);
  assert.deepEqual(robotSizeFromMeta({ frame: 'pedro', robot: { w: 17.62, l: 17.8 } }), { w: 17.62, l: 17.8 });
  assert.deepEqual(robotSizeFromMeta({ robotW: 14, robotL: 16 }), { w: 14, l: 16 });
  assert.equal(robotSizeFromMeta({ robot: { w: 0, l: 18 } }), undefined);
  assert.equal(robotSizeFromMeta({ frame: 'ftc' }), undefined);
  assert.equal(robotSizeFromMeta(undefined), undefined);
});

// --- fused pose (7c S23, VISION-TOOLS-SPEC §3.4): KineticPoseEstimator publishes Field/<name> (role fusedPose,
// meta.frame, meta.group <name>) and <name>/decision (role visionDecision, group <name>).  Synthetic topics only.
const fpose = (name, meta) => ({ name, type: 'double[]', writable: false, kind: 'pose', ...(meta ? { meta } : {}) });
const fvalue = (name, type, meta) => ({ name, type, writable: false, kind: 'value', ...(meta ? { meta } : {}) });
const fmap = (...list) => Object.fromEntries(list.map((t) => [t.name, t]));
/** An odometry pose Field/<g> with the heading topic that makes it one (poseRank's rule). */
const odometry = (g) => [fpose(`Field/${g}`, { group: g, frame: 'pedro' }), fvalue(`${g}/HeadingDeg`, 'double', { role: 'heading', group: g })];
/** What KineticPoseEstimator("<n>") sends. */
const estimator = (n, frame = 'pedro') => [
  fpose(`Field/${n}`, { role: 'fusedPose', group: n, frame }),
  fvalue(`${n}/decision`, 'string', { role: 'visionDecision', group: n }),
  fvalue(`${n}/correction`, 'double[]', { group: n }),
  fvalue(`${n}/counts`, 'double[]', { group: n }),
];

test('fused pose: resolved as a pose source by role, any estimator name, and the Field/Fused fallback', () => {
  const topics = fmap(...odometry('Drive'), ...estimator('Fused'), ...estimator('Back'));
  assert.deepEqual(resolveFusedPoseTopics(topics), ['Field/Back', 'Field/Fused']); // by group name, A-Z
  assert.equal(isFusedPoseTopic(topics, 'Field/Fused'), true);
  assert.equal(isFusedPoseTopic(topics, 'Field/Drive'), false);
  assert.equal(isFusedPoseTopic(topics, 'Field/Missing'), false);
  assert.equal(isFusedPoseTopic(topics, undefined), false);
  // the fallback name: only when no topic has the role, and only when Field/Fused has no other role of its own
  assert.equal(FUSED_POSE_FALLBACK, 'Field/Fused');
  assert.deepEqual(resolveFusedPoseTopics(fmap(...odometry('Drive'), fpose('Field/Fused'))), ['Field/Fused']);
  assert.deepEqual(resolveFusedPoseTopics(fmap(fpose('Field/Fused', { role: 'visionPose' }))), []);
  assert.deepEqual(resolveFusedPoseTopics(fmap(fpose('Field/Fused'), ...estimator('Est'))), ['Field/Est']);
  assert.deepEqual(resolveFusedPoseTopics(fmap(...odometry('Drive'))), []);
  assert.deepEqual(resolveFusedPoseTopics({}), []);
  // shorter names, then A-Z, inside one group; no group last
  const same = fmap(fpose('Field/Bb', { role: 'fusedPose', group: 'G' }), fpose('Field/A', { role: 'fusedPose', group: 'G' }), fpose('Field/Z', { role: 'fusedPose' }));
  assert.deepEqual(resolveFusedPoseTopics(same), ['Field/A', 'Field/Bb', 'Field/Z']);
});

test('fused pose: never the main pose while an odometry pose exists; the only pose otherwise', () => {
  const both = fmap(...estimator('Fused'), ...odometry('Drive'));
  assert.equal(mainPoseTopic(both), 'Field/Drive');
  assert.deepEqual(rankPoseTopics(both), ['Field/Drive', 'Field/Fused']);
  // a short odometry name and Field/Robot do not change that either
  assert.equal(mainPoseTopic(fmap(...estimator('A'), fpose('Field/Robot'))), 'Field/Robot');
  // a robot that publishes only the estimator's output still gets a main pose
  assert.equal(mainPoseTopic(fmap(...estimator('Fused'))), 'Field/Fused');
});

test('fused pose: its decision topic, by role in its group, else <name>/decision', () => {
  const topics = fmap(...odometry('Drive'), ...estimator('Fused'));
  assert.equal(fusedDecisionTopic(topics, 'Field/Fused'), 'Fused/decision');
  assert.equal(fusedDecisionTopic(topics, 'Field/Drive'), undefined); // not a fused pose
  assert.equal(fusedDecisionTopic(topics, undefined), undefined);
  // by role in the group, whatever its name
  const renamed = fmap(fpose('Field/Est', { role: 'fusedPose', group: 'Est' }), fvalue('Est/why', 'string', { role: 'visionDecision', group: 'est' }));
  assert.equal(fusedDecisionTopic(renamed, 'Field/Est'), 'Est/why');
  // the fallback pose with no meta: the leaf is the estimator's name
  const old = fmap(fpose('Field/Fused'), fvalue('Fused/decision', 'string'));
  assert.equal(fusedDecisionTopic(old, 'Field/Fused'), 'Fused/decision');
  assert.equal(fusedDecisionTopic(fmap(fpose('Field/Fused')), 'Field/Fused'), undefined);
  // the value
  const st = { topics, values: { 'Fused/decision': 'jump' } };
  assert.equal(fusedDecisionOf(st, 'Field/Fused'), 'jump');
  assert.equal(fusedDecisionOf({ topics, values: {} }, 'Field/Fused'), undefined);
  assert.equal(fusedDecisionOf({ topics, values: { 'Fused/decision': '' } }, 'Field/Fused'), undefined);
  assert.equal(fusedDecisionOf(st, 'Field/Drive'), undefined);
});

test('fused pose: the tags topic and the pose source of a fused main pose', () => {
  const role = (name, type, meta) => fvalue(name, type, meta);
  const cams = fmap(
    role('Robot/Tags', 'double', { role: 'poseSource', group: 'Robot' }),
    role('Limelight/tagCount', 'double', { role: 'tagCount', group: 'Limelight' }),
    ...estimator('Fused'),
  );
  // an odometry main pose keeps the odometry's own count first; a fused main pose reads the camera's count first
  assert.equal(resolveTagsTopic(cams, '', 'Field/Robot'), 'Robot/Tags');
  assert.equal(resolveTagsTopic(cams, ''), 'Robot/Tags');
  assert.equal(resolveTagsTopic(cams, '', 'Field/Fused'), 'Limelight/tagCount');
  assert.equal(resolveTagsTopic(cams, 'My/Tags', 'Field/Fused'), 'My/Tags'); // the setting still wins
  // no camera count: poseSource, then visionValid
  const noCam = fmap(role('Robot/Tags', 'double', { role: 'poseSource', group: 'Robot' }), ...estimator('Fused'));
  assert.equal(resolveTagsTopic(noCam, '', 'Field/Fused'), 'Robot/Tags');
  assert.equal(resolveTagsTopic(fmap(fvalue('Limelight/valid', 'boolean'), ...estimator('Fused')), '', 'Field/Fused'), 'Limelight/valid');
  assert.equal(resolveTagsTopic(fmap(...estimator('Fused')), '', 'Field/Fused'), '');

  // the estimator's decision: a refused frame is odometry, an accepted one a fix (unless a count says no tag now)
  assert.equal(poseSourceOf(2, 'accepted'), 'fix');
  assert.equal(poseSourceOf(undefined, 'accepted'), 'fix');
  assert.equal(poseSourceOf(0, 'accepted'), 'odometry');
  for (const reason of ['noTags', 'stale', 'tooOldForBuffer', 'outOfOrder', 'jump', 'spinning', 'moving', 'lowArea', 'tagNotAllowed', 'highStdDev', 'outOfField', 'rateLimit', 'disabled'])
    assert.equal(poseSourceOf(2, reason), 'odometry', reason);
  // no decision: the count alone, as before
  assert.equal(poseSourceOf(2, undefined), 'fix');
  assert.equal(poseSourceOf(0, null), 'odometry');
  assert.equal(poseSourceOf(undefined, ''), 'unknown');
});
