// Unit tests for src/widgets/special/visionTopics.ts (the vision card's topics by role and group, the automatic camera,
// and the Camera widget's target marker).  Fixtures are generic and simulator-shaped; no team's names.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_VISION_PREFIX,
  VISION_LEAVES,
  autoVisionPrefix,
  cameraTargetTopics,
  hasVisionSource,
  isLimelightName,
  megaTagOfName,
  megaTagPair,
  targetGroup,
  targetOnCamera,
  visionLeafTopics,
  visionSourceGroups,
} from '../src/widgets/special/visionTopics.ts';

/** A topic map from [name, type, meta?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, meta] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}) };
  return out;
}

// What the simulator publishes for its Limelight (KineticVision "Limelight" with latency renamed to ageMs).
const SIM = topics([
  ['Limelight/valid', 'boolean', { role: 'visionValid', group: 'Limelight' }],
  ['Limelight/tx', 'double', { role: 'tx', group: 'Limelight' }],
  ['Limelight/ty', 'double', { role: 'ty', group: 'Limelight' }],
  ['Limelight/ta', 'double', { role: 'ta', group: 'Limelight' }],
  ['Limelight/tags', 'string[]', { role: 'tagIds', group: 'Limelight' }],
  ['Limelight/tagCount', 'double', { role: 'tagCount', group: 'Limelight' }],
  ['Limelight/rangeIn', 'double', { role: 'targetRange', group: 'Limelight' }],
  ['Limelight/ageMs', 'double', { role: 'latencyMs', group: 'Limelight' }],
  ['Limelight/fps', 'double', { role: 'fps', group: 'Limelight' }],
  ['Limelight/status', 'string', { role: 'visionStatus', group: 'Limelight' }],
  ['Shooter/RangeIn', 'double', { role: 'targetRange', group: 'Shooter' }],
]);

// A team's own names: a webcam AprilTag processor published with roles only.
const WEBCAM = topics([
  ['Webcam/seen', 'boolean', { role: 'visionValid', group: 'Webcam' }],
  ['Webcam/xErr', 'double', { role: 'tx', group: 'Webcam' }],
  ['Webcam/yErr', 'double', { role: 'ty', group: 'Webcam' }],
  ['Webcam/area', 'double', { role: 'ta', group: 'Webcam' }],
  ['Webcam/rate', 'double', { role: 'fps', group: 'Webcam' }],
  ['Webcam/dist', 'double', { role: 'targetRange', group: 'Webcam' }],
  ['Webcam/ids', 'double[]', { role: 'tagIds', group: 'Webcam' }],
  ['Webcam/count', 'double', { role: 'tagCount', group: 'Webcam' }],
  ['Webcam/state', 'string', { role: 'visionStatus', group: 'Webcam' }],
  ['Webcam/lag', 'double', { role: 'latencyMs', group: 'Webcam' }],
]);

test('every leaf has a role and an old name', () => {
  assert.deepEqual(
    VISION_LEAVES.map((l) => l.leaf),
    ['valid', 'tx', 'ty', 'ta', 'fps', 'range', 'tags', 'tagCount', 'status', 'latency', 'stdDevs', 'captureAge', 'pipeline', 'pose', 'altPose'],
  );
  for (const l of VISION_LEAVES) assert.ok(l.role && (l.names.length > 0 || (l.fieldNames?.length ?? 0) > 0), l.leaf);
  assert.equal(BUILTIN_VISION_PREFIX, 'Limelight/');
});

test('a renamed camera group resolves every leaf by role', () => {
  assert.deepEqual(visionLeafTopics(WEBCAM, 'Webcam/'), {
    valid: 'Webcam/seen',
    tx: 'Webcam/xErr',
    ty: 'Webcam/yErr',
    ta: 'Webcam/area',
    fps: 'Webcam/rate',
    range: 'Webcam/dist',
    tags: 'Webcam/ids',
    tagCount: 'Webcam/count',
    status: 'Webcam/state',
    latency: 'Webcam/lag',
    // not published by this camera: the names KineticVision would use, so the card waits for them
    stdDevs: 'Webcam/stdDevs',
    captureAge: 'Webcam/captureAgeMs',
    pipeline: 'Webcam/pipeline',
    pose: 'Field/Webcam',
    altPose: 'Field/Webcam MT1',
  });
  // the group matches case-insensitively, and a prefix without its slash names the same group
  assert.equal(visionLeafTopics(WEBCAM, 'webcam/').tx, 'Webcam/xErr');
  assert.equal(visionLeafTopics(WEBCAM, 'Webcam').valid, 'Webcam/seen');
});

test('the simulator: range from the camera group, latency from ageMs', () => {
  const t = visionLeafTopics(SIM, 'Limelight/');
  assert.equal(t.range, 'Limelight/rangeIn'); // not Shooter/RangeIn (another group)
  assert.equal(t.latency, 'Limelight/ageMs');
  assert.equal(t.tags, 'Limelight/tags');
  assert.equal(t.valid, 'Limelight/valid');
});

test('legacy names only (no roles): the names under the prefix', () => {
  const legacy = topics([
    ['Vision/valid', 'boolean'],
    ['Vision/tx', 'double'],
    ['Vision/ageMs', 'double'],
  ]);
  const t = visionLeafTopics(legacy, 'Vision/');
  assert.equal(t.valid, 'Vision/valid');
  assert.equal(t.tx, 'Vision/tx');
  assert.equal(t.range, 'Vision/rangeIn'); // not published: the old name, so the card waits for it
  assert.equal(t.latency, 'Vision/ageMs'); // latencyMs is not published, ageMs is
  assert.equal(visionLeafTopics(topics([['Vision/latencyMs', 'double'], ['Vision/ageMs', 'double']]), 'Vision/').latency, 'Vision/latencyMs');
  assert.equal(visionLeafTopics({}, 'Vision/').latency, 'Vision/latencyMs');
  // an empty prefix reads the bare leaf names (the card shows "Choose a topic prefix")
  assert.equal(visionLeafTopics(WEBCAM, '').tx, 'tx');
});

test('a role topic beats the old name in the same group', () => {
  const both = topics([
    ['Limelight/tx', 'double'],
    ['Limelight/txFiltered', 'double', { role: 'tx', group: 'Limelight' }],
  ]);
  assert.equal(visionLeafTopics(both, 'Limelight/').tx, 'Limelight/txFiltered');
});

test('vision source groups skip pose-only cameras', () => {
  const t = { ...SIM, ...WEBCAM, ...topics([['Field/Front', 'pose', { role: 'visionPose', group: 'Front' }]]) };
  assert.deepEqual(visionSourceGroups(t), ['Limelight', 'Webcam']);
  assert.deepEqual(visionSourceGroups({}), []);
});

test('autoVisionPrefix: only the built-in prefix finds another camera', () => {
  assert.equal(autoVisionPrefix(WEBCAM, 'Limelight/'), 'Webcam/');
  assert.equal(autoVisionPrefix(WEBCAM, ' Limelight/ '), 'Webcam/');
  assert.equal(autoVisionPrefix(SIM, 'Limelight/'), 'Limelight/'); // the Limelight is there
  assert.equal(autoVisionPrefix({ ...SIM, ...WEBCAM }, 'Limelight/'), 'Limelight/');
  assert.equal(autoVisionPrefix(WEBCAM, 'Vision/'), 'Vision/'); // the user's prefix is kept
  assert.equal(autoVisionPrefix({}, 'Limelight/'), 'Limelight/'); // nothing to switch to
  // a Limelight group under other names keeps the prefix (its topics resolve by role)
  const renamedLl = topics([['Cam/ok', 'boolean', { role: 'visionValid', group: 'Limelight' }], ...Object.values(WEBCAM).map((x) => [x.name, x.type, x.meta])]);
  assert.equal(autoVisionPrefix(renamedLl, 'Limelight/'), 'Limelight/');
  // old Limelight/ names without roles keep the prefix too
  assert.equal(autoVisionPrefix({ ...WEBCAM, ...topics([['Limelight/tx', 'double']]) }, 'Limelight/'), 'Limelight/');
  // a pose-only camera is not a source
  assert.equal(autoVisionPrefix(topics([['Field/Front', 'pose', { role: 'visionPose', group: 'Front' }]]), 'Limelight/'), 'Limelight/');
});

test('hasVisionSource: names under the prefix or roles in its group', () => {
  assert.equal(hasVisionSource(SIM, 'Limelight/'), true);
  assert.equal(hasVisionSource(WEBCAM, 'Webcam/'), true);
  assert.equal(hasVisionSource(topics([['Cam/ok', 'boolean', { role: 'visionValid', group: 'Front' }]]), 'front/'), true);
  assert.equal(hasVisionSource(WEBCAM, 'Limelight/'), false);
  assert.equal(hasVisionSource(WEBCAM, ''), false);
});

const BUILT_IN = { tx: 'Limelight/tx', ty: 'Limelight/ty', valid: 'Limelight/valid' };

test('cameraTargetTopics: built-in names follow the shown camera', () => {
  const all = { ...SIM, ...WEBCAM };
  assert.deepEqual(cameraTargetTopics(all, 'Webcam', BUILT_IN, BUILT_IN), { tx: 'Webcam/xErr', ty: 'Webcam/yErr', valid: 'Webcam/seen' });
  assert.deepEqual(cameraTargetTopics(all, 'webcam', BUILT_IN, BUILT_IN).tx, 'Webcam/xErr');
  assert.deepEqual(cameraTargetTopics(all, 'Limelight', BUILT_IN, BUILT_IN), BUILT_IN);
  // a camera with no vision topics, or no camera (a custom URL): today's Limelight names
  assert.deepEqual(cameraTargetTopics(all, 'Arm cam', BUILT_IN, BUILT_IN), BUILT_IN);
  assert.deepEqual(cameraTargetTopics(all, undefined, BUILT_IN, BUILT_IN), BUILT_IN);
  // the user's topics, and an empty one (no marker), are kept
  const mine = { tx: 'Mine/tx', ty: '', valid: 'Limelight/valid' };
  assert.deepEqual(cameraTargetTopics(all, 'Webcam', mine, BUILT_IN), { tx: 'Mine/tx', ty: '', valid: 'Webcam/seen' });
});

test('targetOnCamera: a camera draws its own topics only', () => {
  const all = { ...SIM, ...WEBCAM };
  const cams = ['Limelight', 'Webcam'];
  assert.equal(targetGroup(all, 'Webcam/xErr'), 'Webcam');
  assert.equal(targetGroup({}, 'limelight/tx'), 'Limelight'); // a replay without the topic list
  assert.equal(targetGroup({}, 'Mine/tx'), undefined);
  assert.equal(targetOnCamera(all, 'Webcam/xErr', 'Webcam', cams), true);
  assert.equal(targetOnCamera(all, 'Webcam/xErr', 'Limelight', cams), false);
  assert.equal(targetOnCamera(all, 'Limelight/tx', 'Limelight', cams), true);
  assert.equal(targetOnCamera(all, 'Limelight/tx', 'Webcam', cams), false);
  assert.equal(targetOnCamera({}, 'Limelight/tx', 'Webcam', cams), false); // today's rule by name
  // no group, or a group no camera is named after: any camera
  assert.equal(targetOnCamera(all, 'Mine/tx', 'Webcam', cams), true);
  const front = topics([['Front/tx', 'double', { role: 'tx', group: 'Front' }]]);
  assert.equal(targetOnCamera(front, 'Front/tx', 'Webcam', cams), true);
  assert.equal(targetOnCamera(front, 'Front/tx', 'Webcam', [...cams, 'front']), false);
  assert.equal(isLimelightName('Limelight 3A'), true);
  assert.equal(isLimelightName(undefined), false);
});

// What KineticVision and the simulator's camera add (--sim-camera): std devs, capture age, pipeline, and both poses.
const SIM_CAMERA = {
  ...SIM,
  ...topics([
    ['Limelight/stdDevs', 'double[]', { role: 'visionStdDevs', group: 'Limelight' }],
    ['Limelight/captureAgeMs', 'double', { role: 'visionCaptureAge', group: 'Limelight' }],
    ['Limelight/pipeline', 'double', { role: 'pipelineIndex', group: 'Limelight' }],
    ['Field/Limelight', 'pose', { role: 'visionPose', group: 'Limelight', frame: 'ftc' }],
    ['Field/Limelight MT1', 'pose', { role: 'visionPoseAlt', group: 'Limelight', frame: 'ftc' }],
  ]),
};

test('the new leaves by role: std devs, capture age, pipeline, and both poses', () => {
  const t = visionLeafTopics(SIM_CAMERA, 'Limelight/');
  assert.equal(t.stdDevs, 'Limelight/stdDevs');
  assert.equal(t.captureAge, 'Limelight/captureAgeMs');
  assert.equal(t.pipeline, 'Limelight/pipeline');
  assert.equal(t.pose, 'Field/Limelight');
  assert.equal(t.altPose, 'Field/Limelight MT1');
  // a team's own names, by role in the group
  const own = topics([
    ['Front/trust', 'double[]', { role: 'visionStdDevs', group: 'Front' }],
    ['Front/frameAge', 'double', { role: 'visionCaptureAge', group: 'Front' }],
    ['Front/pipe', 'double', { role: 'pipelineIndex', group: 'Front' }],
    ['Field/FrontCam', 'pose', { role: 'visionPose', group: 'Front' }],
    ['Field/FrontCam other', 'pose', { role: 'visionPoseAlt', group: 'Front' }],
    // another camera's roles never leak in
    ['Rear/trust', 'double[]', { role: 'visionStdDevs', group: 'Rear' }],
  ]);
  const f = visionLeafTopics(own, 'Front/');
  assert.deepEqual([f.stdDevs, f.captureAge, f.pipeline, f.pose, f.altPose], ['Front/trust', 'Front/frameAge', 'Front/pipe', 'Field/FrontCam', 'Field/FrontCam other']);
});

test('the new leaves by name: no roles, the names KineticVision publishes', () => {
  const legacy = topics([
    ['Cam/stdDevs', 'double[]'],
    ['Cam/captureAgeMs', 'double'],
    ['Cam/pipeline', 'double'],
    ['Field/Cam', 'pose'],
    ['Field/Cam MT2', 'pose'],
  ]);
  const t = visionLeafTopics(legacy, 'Cam/');
  assert.equal(t.stdDevs, 'Cam/stdDevs');
  assert.equal(t.captureAge, 'Cam/captureAgeMs');
  assert.equal(t.pipeline, 'Cam/pipeline');
  assert.equal(t.pose, 'Field/Cam');
  assert.equal(t.altPose, 'Field/Cam MT2'); // MT1 is not published, MT2 is
});

test('absent leaves: the built-in name, which the robot does not publish', () => {
  const t = visionLeafTopics(SIM, 'Limelight/');
  for (const leaf of ['stdDevs', 'captureAge', 'pipeline', 'pose', 'altPose']) assert.equal(SIM[t[leaf]], undefined, leaf);
  assert.equal(t.altPose, 'Field/Limelight MT1');
  // an empty prefix has no group: "Field/" names nothing published
  assert.equal(visionLeafTopics(SIM_CAMERA, '').pose, 'Field/');
});

test('megaTagOfName and megaTagPair: the other pose names the MegaTag the robot code did not pick', () => {
  assert.equal(megaTagOfName('Field/Limelight MT1'), 1);
  assert.equal(megaTagOfName('Field/Limelight mt2'), 2);
  assert.equal(megaTagOfName('Field/Limelight'), null);
  assert.equal(megaTagOfName('Field/SMT2'), null); // only a whole word
  assert.equal(megaTagOfName(undefined), null);
  assert.deepEqual(megaTagPair('Field/Limelight MT1'), { main: 2, alt: 1 });
  assert.deepEqual(megaTagPair('Field/Limelight MT2'), { main: 1, alt: 2 });
  assert.deepEqual(megaTagPair('Field/FrontCam other'), { main: null, alt: null });
  assert.deepEqual(megaTagPair(undefined), { main: null, alt: null });
});
