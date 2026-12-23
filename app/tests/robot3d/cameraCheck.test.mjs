// Item 8 S20 (Camera check): field/3d/cameraCheck.ts against the shared fixture tests/fixtures/camera/predicted-txty.json
// (the simulator's tx/ty convention), the plan's acceptance (with a camera point set to the simulator's camera
// constants, predicted and published tx and ty agree within 0.5 degrees at the red start pose), frustum culling, the rolled-180
// sign, the role-first topic lookup, the reasons when nothing can be compared, and the hint wording. Plus the wiring:
// the one panels.ts line, the gated audit states, and the panel's own stylesheet. Synthetic topics and values only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CAMERA_CHECK_LIMITS, CAMERA_CHECK_TEXT, cameraAtPose, cameraCheck, cameraGroupFor, cameraPois, differenceHints, fieldCheckTags, isCameraPoi, isLargeDiff, layoutCheckTags,
  measuredTopics, mergeCheckTags, predictVisibleTags, readMeasured, tagInView,
} from '../../src/field/3d/cameraCheck.ts';
import { predictTxTy } from '../../src/field/cameraModel.ts';
import { fieldScene3d } from '../../src/field/3d/fieldModel.ts';
import { tagLayout, withTeamTags } from '../../src/field/tagLayouts.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO = path.resolve(APP, '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8').replace(/\r\n/g, '\n');
const readRepo = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8').replace(/\r\n/g, '\n');
const fixture = JSON.parse(read('tests/fixtures/camera/predicted-txty.json'));
const D = Math.PI / 180;

// The simulator's demo robot camera, copied from robot/sim/src/com/kinetic/sim/DemoConstants.java (class Vision:
// CAMERA_FORWARD_IN, CAMERA_LEFT_IN, CAMERA_HEIGHT_IN, CAMERA_YAW_DEG, CAMERA_PITCH_UP_DEG, CAMERA_RESULTS_ROLLED_180).
// A test below reads the Java source, so a change there fails here first.
const SIM_CAMERA_FORWARD_IN = -4.0;
const SIM_CAMERA_LEFT_IN = 0.0;
const SIM_CAMERA_HEIGHT_IN = 12.0;
const SIM_CAMERA_YAW_DEG = 180.0;
const SIM_CAMERA_PITCH_UP_DEG = 30.0;
const SIM_CAMERA_RESULTS_ROLLED_180 = true;
// The red start pose and the red sticker center (the sim places the cell's tags along it, as the 3D field does), from
// robot/sim/src/com/kinetic/sim/KineticSim.java (RED_START_X, RED_START_Y, RED_START_H; RED_TAG_X, RED_TAG_Y, TAG_Z),
// pedro inches and radians.
const SIM_RED_START_X = 57.924;
const SIM_RED_START_Y = 9.0;
const SIM_RED_START_H = -Math.PI / 2;
const SIM_RED_TAG_X = 57.932;
const SIM_RED_TAG_Y = 57.787;
const SIM_TAG_Z = 49.666;

/** A camera POI (robot frame). */
function cameraPoi(mount, name = 'Camera') {
  return {
    id: name.toLowerCase(), name, type: 'camera', color: '#2f80ed', label: '', visible: true, notes: '',
    xIn: mount.xIn, yIn: mount.yIn, zIn: mount.zIn, yawDeg: mount.yawDeg, pitchDeg: mount.pitchDeg, rollDeg: mount.rollDeg,
    camera: { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480], preset: 'limelight3a' },
  };
}

/** The sim's camera mount as a POI (roll 180 when the sim publishes its results rolled). */
const SIM_POI = cameraPoi({
  xIn: SIM_CAMERA_FORWARD_IN, yIn: SIM_CAMERA_LEFT_IN, zIn: SIM_CAMERA_HEIGHT_IN,
  yawDeg: SIM_CAMERA_YAW_DEG, pitchDeg: SIM_CAMERA_PITCH_UP_DEG, rollDeg: SIM_CAMERA_RESULTS_ROLLED_180 ? 180 : 0,
});
const RED_START = { x: SIM_RED_START_X, y: SIM_RED_START_Y, headingRad: SIM_RED_START_H, frame: 'pedro' };

/** The sim camera's lens position (pedro inches) and field yaw (radians) at a robot pose, from the mount constants. */
function simCamera(pose) {
  const camCos = Math.cos(pose.headingRad), camSin = Math.sin(pose.headingRad);
  return {
    x: pose.x + SIM_CAMERA_FORWARD_IN * camCos - SIM_CAMERA_LEFT_IN * camSin,
    y: pose.y + SIM_CAMERA_FORWARD_IN * camSin + SIM_CAMERA_LEFT_IN * camCos,
    z: SIM_CAMERA_HEIGHT_IN,
    h: pose.headingRad + SIM_CAMERA_YAW_DEG * D,
  };
}

/**
 * A port of the angles the sim's Limelight reports for a target (SimCamera.observe's limelightTxDeg and limelightTyDeg,
 * no noise): the sim reports them for the nearest tag in view. The target defaults to the red sticker center.
 */
function simPublished(pose, target = [SIM_RED_TAG_X, SIM_RED_TAG_Y, SIM_TAG_Z]) {
  const { x: camX, y: camY, h: camH } = simCamera(pose);
  const flat = Math.max(1e-6, Math.hypot(target[0] - camX, target[1] - camY));
  const bearing = Math.atan2(target[1] - camY, target[0] - camX);
  let w = (bearing - camH) % (2 * Math.PI);
  if (w > Math.PI) w -= 2 * Math.PI;
  if (w < -Math.PI) w += 2 * Math.PI;
  let tx = -w / D;
  let ty = Math.atan2(target[2] - SIM_CAMERA_HEIGHT_IN, flat) / D - SIM_CAMERA_PITCH_UP_DEG;
  if (SIM_CAMERA_RESULTS_ROLLED_180) {
    tx = -tx;
    ty = -ty;
  }
  return { tx, ty };
}

const SCENE = fieldScene3d(undefined, 'pedro');
const FIELD = SCENE.size;
const FIELD_TAGS = fieldCheckTags(SCENE.primitives.filter((p) => p.kind === 'tag'));

function measured(over = {}) {
  return { txDeg: null, tyDeg: null, tagIds: [], primaryId: null, valid: null, topics: { tx: 'Limelight/tx', ty: 'Limelight/ty' }, ...over };
}

// ------------------------------------------------------------------------------------------------ the simulator's numbers

test('the copied simulator constants match DemoConstants.java and KineticSim.java, and the sim negates tx and ty when rolled', () => {
  const demo = readRepo('robot/sim/src/com/kinetic/sim/DemoConstants.java');
  const v = demo.slice(demo.indexOf('public static final class Vision'));
  const javaNum = (name) => Number(new RegExp(`\\b${name} = (-?[\\d.]+);`).exec(v)?.[1]);
  assert.equal(javaNum('CAMERA_FORWARD_IN'), SIM_CAMERA_FORWARD_IN);
  assert.equal(javaNum('CAMERA_LEFT_IN'), SIM_CAMERA_LEFT_IN);
  assert.equal(javaNum('CAMERA_HEIGHT_IN'), SIM_CAMERA_HEIGHT_IN);
  assert.equal(javaNum('CAMERA_YAW_DEG'), SIM_CAMERA_YAW_DEG);
  assert.equal(javaNum('CAMERA_PITCH_UP_DEG'), SIM_CAMERA_PITCH_UP_DEG);
  assert.match(v, new RegExp(`CAMERA_RESULTS_ROLLED_180 = ${SIM_CAMERA_RESULTS_ROLLED_180};`));
  const sim = readRepo('robot/sim/src/com/kinetic/sim/KineticSim.java');
  assert.match(sim, new RegExp(`RED_TAG_X = ${SIM_RED_TAG_X}, RED_TAG_Y = ${SIM_RED_TAG_Y},.*TAG_Z = ${SIM_TAG_Z};`));
  assert.match(sim, new RegExp(`RED_START_X = ${SIM_RED_START_X}, RED_START_Y = ${SIM_RED_START_Y.toFixed(1)}, RED_START_H = -Math\\.PI / 2;`));
  // the sim's camera takes the mount constants, the rolled flag included, and the Limelight block reports its angles
  const limelight = readRepo('robot/sim/src/com/kinetic/sim/SimLimelight.java');
  assert.match(limelight, /setPose\(camX, camY, Vision\.CAMERA_HEIGHT_IN, camH, Math\.toRadians\(Vision\.CAMERA_PITCH_UP_DEG\),\s+Vision\.CAMERA_RESULTS_ROLLED_180\);/);
  assert.match(limelight, /llTx = seen \? primary\.limelightTxDeg \+/);
  // the roll convention the check follows (SimCamera): rolled 180, both angles are negated (so the POI carries roll 180)
  const cam = readRepo('robot/sim/src/com/kinetic/sim/SimCamera.java');
  assert.match(cam, /if \(rolled\) \{\n\s+llTx = -llTx;\n\s+llTy = -llTy;\n\s+\}/);
  assert.match(cam, /double llTx = -Math\.toDegrees\(wrapRad\(o\.fieldBearingRad - yawRad\)\);/);
  assert.match(cam, /double llTy = Math\.toDegrees\(Math\.atan2\(dz, Math\.max\(1e-6, Math\.hypot\(dx, dy\)\)\)\) - Math\.toDegrees\(pitchRad\);/);
});

// ------------------------------------------------------------------------------------------------ the shared fixture

test('the shared fixture: the camera point at each robot pose predicts the fixture tx and ty (sim convention)', () => {
  assert.match(fixture.convention, /^sim /);
  for (const c of fixture.cases) {
    const poi = cameraPoi(c.mount ?? fixture.mount);
    const pose = { x: c.robotPose.x, y: c.robotPose.y, headingRad: c.robotPose.headingDeg * D, frame: 'pedro' };
    const cam = cameraAtPose(poi, pose, FIELD);
    assert.ok(cam, c.id);
    const eps = fixture.toleranceDeg;
    assert.ok(Math.abs(cam.pose.x - c.expect.cameraIn[0]) <= fixture.toleranceIn, `${c.id} x`);
    assert.ok(Math.abs(cam.pose.y - c.expect.cameraIn[1]) <= fixture.toleranceIn, `${c.id} y`);
    assert.ok(Math.abs(cam.pose.z - c.expect.cameraIn[2]) <= fixture.toleranceIn, `${c.id} z`);
    const p = predictTxTy(cam, c.target, 'sim');
    assert.ok(Math.abs(p.txDeg - c.expect.txDeg) <= eps, `${c.id} tx ${p.txDeg} vs ${c.expect.txDeg}`);
    assert.ok(Math.abs(p.tyDeg - c.expect.tyDeg) <= eps, `${c.id} ty ${p.tyDeg} vs ${c.expect.tyDeg}`);
  }
});

test('the same pose in the FTC frame gives the same camera (the robot pose is converted, not assumed pedro)', () => {
  const S = FIELD;
  const ftc = { x: S / 2 - RED_START.y, y: RED_START.x - S / 2, headingRad: RED_START.headingRad + Math.PI / 2, frame: 'ftc' };
  const a = cameraAtPose(SIM_POI, RED_START, S).pose;
  const b = cameraAtPose(SIM_POI, ftc, S).pose;
  for (const k of ['x', 'y', 'z', 'pitchRad']) assert.ok(Math.abs(a[k] - b[k]) < 1e-9, k);
  assert.ok(Math.abs(Math.cos(a.yawRad - b.yawRad) - 1) < 1e-9);
});

// ------------------------------------------------------------------------------------------------ acceptance

test('acceptance: with the camera point at the sim constants, predicted and published tx and ty agree within 0.5 degrees at the red start pose', () => {
  // the sim reports the red cell's tags nearest first, with the angles of the nearest (its tags are the 3D field's)
  const c = simCamera(RED_START);
  const red = FIELD_TAGS.filter((t) => t.id >= 34 && t.id <= 37)
    .map((t) => ({ t, d: Math.hypot(t.center[0] - c.x, t.center[1] - c.y, t.center[2] - c.z) }))
    .sort((a, b) => a.d - b.d);
  const primary = red[0].t;
  const pub = simPublished(RED_START, primary.center);
  const r = cameraCheck({
    poi: SIM_POI, pose: RED_START, fieldSizeIn: FIELD, tags: FIELD_TAGS,
    measured: measured({ txDeg: pub.tx, tyDeg: pub.ty, tagIds: red.map((x) => x.t.id), primaryId: primary.id, valid: true }),
  });
  assert.equal(r.reason, null, r.message);
  assert.equal(r.matchedId, primary.id);
  const row = r.rows.find((x) => x.matched);
  assert.ok(Math.abs(row.diff.txDeg) < 0.5, `tx difference ${row.diff.txDeg}`);
  assert.ok(Math.abs(row.diff.tyDeg) < 0.5, `ty difference ${row.diff.tyDeg}`);
  assert.equal(row.flagTx, false);
  assert.equal(row.flagTy, false);
  // the old sim aimed at the sticker center but reported tag 34: about 8 degrees of tx away from where tag 34 is
  const center = simPublished(RED_START);
  const tag34 = predictTxTy(cameraAtPose(SIM_POI, RED_START, FIELD), FIELD_TAGS.find((t) => t.id === 34).center);
  assert.ok(Math.abs(tag34.txDeg - center.tx) > 7, `tag 34 is ${tag34.txDeg - center.tx} degrees of tx from the sticker center`);
  // every tag of the cell is in view; the far cell's tags (the other red cell) too
  for (const id of [34, 35, 36, 37]) assert.ok(r.rows.some((x) => x.id === id && x.predicted), `tag ${id}`);
});

// ------------------------------------------------------------------------------------------------ frustum culling

test('frustum culling: tags behind the camera, outside the image, or edge-on are not in view', () => {
  const cam = cameraAtPose(SIM_POI, RED_START, FIELD);
  const tag = (center, normal, id = 1) => ({ id, name: `Tag ${id}`, center, normal, widthAxis: [1, 0, 0], sizeIn: 4, source: 'layout' });
  // straight along the optical axis, 40 in out, facing the camera: in view
  const f = [Math.cos(cam.pose.pitchRad) * Math.cos(cam.pose.yawRad), Math.cos(cam.pose.pitchRad) * Math.sin(cam.pose.yawRad), Math.sin(cam.pose.pitchRad)];
  const ahead = [cam.pose.x + 40 * f[0], cam.pose.y + 40 * f[1], cam.pose.z + 40 * f[2]];
  const facing = [-f[0], -f[1], -f[2]];
  assert.equal(tagInView(cam, { ...tag(ahead, facing), widthAxis: [-1, 0, 0] }), '');
  // behind the camera
  const behind = [cam.pose.x - 40 * f[0], cam.pose.y - 40 * f[1], cam.pose.z - 40 * f[2]];
  assert.equal(tagInView(cam, tag(behind, f)), 'behind');
  // far to the side (outside the 54.5 degree field of view)
  assert.equal(tagInView(cam, tag([cam.pose.x + 60, cam.pose.y + 20, cam.pose.z + 10], [-1, 0, 0])), 'outside');
  // in the image but seen from behind its face
  assert.equal(tagInView(cam, { ...tag(ahead, f), widthAxis: [1, 0, 0] }), 'edgeOn');
  assert.equal(CAMERA_CHECK_LIMITS.maxIncidenceDeg, 65);
  // the robot turned away from the cell: no tag of the field is in view
  const away = { ...RED_START, headingRad: Math.PI / 2 };
  assert.deepEqual(predictVisibleTags(cameraAtPose(SIM_POI, away, FIELD), FIELD_TAGS), []);
  // nearest first
  const seen = predictVisibleTags(cam, FIELD_TAGS);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i].rangeIn >= seen[i - 1].rangeIn);
});

// ------------------------------------------------------------------------------------------------ the roll

test('the rolled-180 sign follows the camera point roll, as the sim does (never a fixed sign)', () => {
  const upright = cameraPoi({ ...SIM_POI, rollDeg: 0 });
  const camU = cameraAtPose(upright, RED_START, FIELD);
  const camR = cameraAtPose(SIM_POI, RED_START, FIELD);
  for (const t of predictVisibleTags(camU, FIELD_TAGS)) {
    const r = predictVisibleTags(camR, FIELD_TAGS).find((x) => x.tag.id === t.tag.id);
    assert.ok(r, `tag ${t.tag.id} in view both ways`);
    assert.ok(Math.abs(r.predicted.txDeg + t.predicted.txDeg) < 1e-9 && Math.abs(r.predicted.tyDeg + t.predicted.tyDeg) < 1e-9, `tag ${t.tag.id}`);
  }
  // the source has no hard-coded sign flip: the roll goes through predictTxTy
  const code = read('src/field/3d/cameraCheck.ts').replace(/^\s*\/\/.*$/gm, '');
  assert.match(code, /predictTxTy\(camera, tag\.center, 'sim'\)/);
  assert.doesNotMatch(code, /ROLLED_180|(:|=)\s*-\s*[\w.]+\.(tx|ty)Deg\b|\* -1\b/);
});

test('a camera point rolled the wrong way gets the roll hint', () => {
  const pub = simPublished(RED_START);
  const upright = cameraPoi({ ...SIM_POI, rollDeg: 0 });
  // compare against the sticker-center tag of a made-up layout (one tag) so the only difference is the roll
  const one = [{ id: 7, name: 'Tag 7', center: [SIM_RED_TAG_X, SIM_RED_TAG_Y, SIM_TAG_Z], normal: [0, -0.5, -0.866], widthAxis: [1, 0, 0], sizeIn: 3.25, source: 'layout' }];
  const r = cameraCheck({ poi: upright, pose: RED_START, fieldSizeIn: FIELD, tags: one, measured: measured({ txDeg: pub.tx, tyDeg: pub.ty, tagIds: [7], valid: true }) });
  assert.equal(r.matchedId, 7);
  assert.equal(r.rows[0].flagTy, true);
  assert.deepEqual(r.hints, [CAMERA_CHECK_TEXT.roll]);
  // near the image center a flip is no bigger than a small aim error: the yaw hint, not the roll hint
  assert.deepEqual(differenceHints({ txDeg: 0.6, tyDeg: 0 }, { txDeg: -0.6, tyDeg: 0 }, 0), ['Measured tx is 1.2° lower: the camera yaw may be set too far to the left.']);
  assert.ok(Math.hypot(0.6, 0) < CAMERA_CHECK_LIMITS.rollMinDeg);
});

// ------------------------------------------------------------------------------------------------ hints

test('hints: the plain words for pitch and yaw, turned back by the roll; thresholds in one constant', () => {
  assert.deepEqual(Object.keys(CAMERA_CHECK_LIMITS).sort(), ['flagDeg', 'matchMarginDeg', 'maxIncidenceDeg', 'rollMinDeg']);
  const p = { txDeg: 3, tyDeg: 10 };
  // upright: measured ty 2.1 higher means the camera tips up less than its point says: pitch set too high
  assert.deepEqual(differenceHints(p, { txDeg: 3, tyDeg: 12.1 }, 0), ['Measured ty is 2.1° higher: the camera pitch (or its height) may be set too high.']);
  assert.deepEqual(differenceHints(p, { txDeg: 3, tyDeg: 7.9 }, 0), ['Measured ty is 2.1° lower: the camera pitch (or its height) may be set too low.']);
  // rolled 180 (the sim's camera): the reported ty is negated, so 2.1 higher means pitch set too low
  assert.deepEqual(differenceHints({ txDeg: -3, tyDeg: -10 }, { txDeg: -3, tyDeg: -7.9 }, Math.PI), ['Measured ty is 2.1° higher: the camera pitch (or its height) may be set too low.']);
  // yaw: the tag farther right than predicted means the camera points farther left than its yaw says
  assert.deepEqual(differenceHints(p, { txDeg: 5.5, tyDeg: 10 }, 0), ['Measured tx is 2.5° higher: the camera yaw may be set too far to the right.']);
  assert.deepEqual(differenceHints(p, { txDeg: 0.5, tyDeg: 10 }, 0), ['Measured tx is 2.5° lower: the camera yaw may be set too far to the left.']);
  // both
  assert.equal(differenceHints(p, { txDeg: 6, tyDeg: 13 }, 0).length, 2);
  // a camera on its side (roll 90): a pitch error shows on tx
  const side = differenceHints({ txDeg: -10, tyDeg: 3 }, { txDeg: -12.1, tyDeg: 3 }, Math.PI / 2);
  assert.deepEqual(side, ['Measured tx is 2.1° lower: the camera pitch (or its height) may be set too high.']);
  // within the threshold: no hint
  assert.deepEqual(differenceHints(p, { txDeg: 3 + CAMERA_CHECK_LIMITS.flagDeg, tyDeg: 10 - CAMERA_CHECK_LIMITS.flagDeg }, 0), []);
  // the flag follows the value as shown (a tenth of a degree): 1.04 reads 1.0 and is not large, 1.05 reads 1.1 and is
  assert.equal(isLargeDiff(1.04), false);
  assert.equal(isLargeDiff(-1.04), false);
  assert.equal(isLargeDiff(1.05), true);
  assert.deepEqual(differenceHints(p, { txDeg: 3, tyDeg: 11.04 }, 0), []);
});

test('a compared tag flags a large difference and explains it', () => {
  const cam = cameraAtPose(SIM_POI, RED_START, FIELD);
  const first = predictVisibleTags(cam, FIELD_TAGS)[0];
  const r = cameraCheck({
    poi: SIM_POI, pose: RED_START, fieldSizeIn: FIELD, tags: FIELD_TAGS,
    measured: measured({ txDeg: first.predicted.txDeg + 0.2, tyDeg: first.predicted.tyDeg + 2.1, primaryId: first.tag.id, valid: true }),
  });
  const row = r.rows.find((x) => x.matched);
  assert.equal(row.id, first.tag.id);
  assert.equal(row.flagTx, false);
  assert.equal(row.flagTy, true);
  assert.ok(Math.abs(row.diff.tyDeg - 2.1) < 1e-6);
  assert.deepEqual(r.hints, ['Measured ty is 2.1° higher: the camera pitch (or its height) may be set too low.']);
});

// ------------------------------------------------------------------------------------------------ measured values

test('measured values: by role first, then the fallback names; tag ids as numbers, strings, or text', () => {
  const topic = (name, kind, meta) => [name, { name, kind, ...(meta ? { meta } : {}) }];
  const fallback = Object.fromEntries([topic('Limelight/tx', 'double'), topic('Limelight/ty', 'double'), topic('Limelight/tags', 'string[]'), topic('Limelight/tagId', 'double')]);
  assert.deepEqual(measuredTopics(fallback), { tx: 'Limelight/tx', ty: 'Limelight/ty', tagIds: 'Limelight/tags', tagId: 'Limelight/tagId', valid: undefined });
  const roles = {
    ...fallback,
    ...Object.fromEntries([
      topic('Front/angleX', 'double', { role: 'tx', group: 'Front' }),
      topic('Front/angleY', 'double', { role: 'ty', group: 'Front' }),
      topic('Front/seen', 'double[]', { role: 'tagIds', group: 'Front' }),
      topic('Front/ok', 'boolean', { role: 'visionValid', group: 'Front' }),
    ]),
  };
  const t = measuredTopics(roles);
  assert.equal(t.tx, 'Front/angleX', 'a topic with the role wins over the fallback name');
  assert.equal(t.ty, 'Front/angleY');
  assert.equal(t.tagIds, 'Front/seen');
  assert.equal(t.valid, 'Front/ok');
  assert.equal(t.tagId, 'Limelight/tagId', 'no topic has the role: the fallback name');
  const m = readMeasured(roles, { 'Front/angleX': 1.5, 'Front/angleY': -2, 'Front/seen': [12, 13.0, 'x'], 'Front/ok': true, 'Limelight/tagId': 12 });
  assert.deepEqual({ ...m, topics: undefined }, { txDeg: 1.5, tyDeg: -2, tagIds: [12, 13], primaryId: 12, valid: true, topics: undefined });
  assert.deepEqual(readMeasured(fallback, { 'Limelight/tags': '34, 35' }).tagIds, [34, 35]);
  assert.deepEqual(readMeasured(fallback, { 'Limelight/tags': ['36'] }).tagIds, [36]);
  assert.equal(readMeasured(fallback, { 'Limelight/tx': Number.NaN }).txDeg, null);
  // a Limelight reports tid -1 without a tag: no tag id
  const none = readMeasured(fallback, { 'Limelight/tagId': -1, 'Limelight/tags': ['-1', '34'] });
  assert.equal(none.primaryId, null);
  assert.deepEqual(none.tagIds, [34]);
  // a camera group: the vision group named like the camera point, else the only one
  const two = { ...roles, ...Object.fromEntries([topic('Back/angleX', 'double', { role: 'tx', group: 'Back' })]) };
  assert.equal(cameraGroupFor(two, 'back'), 'Back');
  assert.equal(cameraGroupFor(two, 'Camera'), undefined);
  assert.equal(cameraGroupFor(roles, 'Camera'), 'Front');
  assert.equal(measuredTopics(two, 'Back').tx, 'Back/angleX');
  // the source reads them through resolveRoleTopic and tagIdList (no second lookup)
  const src = read('src/field/3d/cameraCheck.ts');
  for (const role of ['tx', 'ty', 'tagIds', 'tagId', 'visionValid']) assert.ok(src.includes(`resolveRoleTopic(topics, '${role}', group)`), role);
  assert.match(src, /tagIdList\(/);
});

// ------------------------------------------------------------------------------------------------ reasons

test('the reasons when nothing can be compared, in words', () => {
  const base = { poi: SIM_POI, pose: RED_START, fieldSizeIn: FIELD, tags: FIELD_TAGS };
  const first = predictVisibleTags(cameraAtPose(SIM_POI, RED_START, FIELD), FIELD_TAGS)[0];
  const ok = measured({ txDeg: first.predicted.txDeg, tyDeg: first.predicted.tyDeg, primaryId: first.tag.id, valid: true });
  const reason = (over) => cameraCheck({ ...base, measured: ok, ...over });

  assert.equal(reason({ poi: null }).reason, 'noCameraPoi');
  assert.equal(reason({ poi: { ...SIM_POI, camera: undefined } }).reason, 'noCameraPoi');
  assert.equal(reason({ poi: null }).message, CAMERA_CHECK_TEXT.noCameraPoi);
  assert.equal(reason({ pose: null }).reason, 'noPose');
  assert.equal(reason({ tags: [] }).reason, 'noTags');
  assert.equal(reason({ pose: { ...RED_START, headingRad: Math.PI / 2 }, measured: measured({ txDeg: 1, tyDeg: 1, valid: true }) }).reason, 'noTagInView');
  // no tx or ty topic: the predicted rows still show
  const noTopics = reason({ measured: measured({ topics: {} }) });
  assert.equal(noTopics.reason, 'noTopics');
  assert.ok(noTopics.rows.length > 0 && noTopics.rows.every((r) => r.predicted && !r.measured));
  assert.equal(reason({ measured: measured({ txDeg: 1, tyDeg: 1, valid: false }) }).reason, 'noTarget');
  assert.equal(reason({ measured: measured({ txDeg: null, tyDeg: null }) }).reason, 'noTarget');
  // without a target, a stale tag id (the sim keeps its last tagId) marks no tag as seen and adds no row
  const stale = reason({ measured: measured({ txDeg: 0, tyDeg: 0, primaryId: 99, tagIds: [first.tag.id], valid: false }) });
  assert.equal(stale.reason, 'noTarget');
  assert.ok(stale.rows.every((r) => !r.seen && r.id !== 99));
  // the camera reports a tag this camera point cannot see
  const away = reason({ measured: measured({ txDeg: 0, tyDeg: 0, primaryId: 99, valid: true }) });
  assert.equal(away.reason, 'notInView');
  assert.equal(away.message, CAMERA_CHECK_TEXT.notInView(99));
  assert.ok(away.rows.some((r) => r.id === 99 && r.predicted === null && r.seen));
  // several tags in view, no tag id, and angles halfway between two predictions
  const seen = predictVisibleTags(cameraAtPose(SIM_POI, RED_START, FIELD), FIELD_TAGS).filter((v) => [35, 36].includes(v.tag.id));
  const mid = { txDeg: (seen[0].predicted.txDeg + seen[1].predicted.txDeg) / 2, tyDeg: (seen[0].predicted.tyDeg + seen[1].predicted.tyDeg) / 2 };
  const amb = reason({ measured: measured({ ...mid, tagIds: [35, 36], valid: true }) });
  assert.equal(amb.reason, 'ambiguous');
  assert.equal(amb.message, CAMERA_CHECK_TEXT.ambiguous(2));
  // ... but angles near one prediction match it (the margin), and one listed id matches it outright
  const nearOne = reason({ measured: measured({ txDeg: seen[0].predicted.txDeg + 0.2, tyDeg: seen[0].predicted.tyDeg, tagIds: [35, 36], valid: true }) });
  assert.equal(nearOne.matchedId, seen[0].tag.id);
  assert.equal(reason({ measured: measured({ ...mid, tagIds: [36], valid: true }) }).matchedId, 36);
  // every message is a sentence that says what to do next
  for (const k of ['noCameraPoi', 'noPose', 'noTags', 'noTagInView', 'noTopics', 'noTarget']) assert.match(CAMERA_CHECK_TEXT[k], /^[A-Z].*\.$/, k);
});

// ------------------------------------------------------------------------------------------------ tags and camera points

test('tags: the layout poses (FTC frame) in the scene frame, then the 3D field tags for ids the layout has no pose for', () => {
  const decode = layoutCheckTags(withTeamTags(tagLayout('decode'), []), FIELD);
  assert.ok(decode.length >= 2 && decode.every((t) => t.source === 'layout'));
  for (const t of decode) {
    // a goal tag faces into the field: its normal points toward the field center
    const toCenter = [FIELD / 2 - t.center[0], FIELD / 2 - t.center[1]];
    assert.ok(t.normal[0] * toCenter[0] + t.normal[1] * toCenter[1] > 0, `tag ${t.id} faces the field`);
    assert.ok(Math.abs(Math.hypot(...t.normal) - 1) < 1e-9 && Math.abs(Math.hypot(...t.widthAxis) - 1) < 1e-9);
    assert.ok(Math.abs(t.normal[0] * t.widthAxis[0] + t.normal[1] * t.widthAxis[1] + t.normal[2] * t.widthAxis[2]) < 1e-9);
  }
  // a team tag replaces the layout's (and a BIOBUZZ cluster member gets the team's pose over the field model's)
  const team = [{ id: 34, name: 'Measured 34', family: 'tag36h11', size: 3.25, x: 0, y: 0, z: 20, yawDeg: 90, tiltDeg: 0 }];
  const merged = mergeCheckTags(layoutCheckTags(withTeamTags(tagLayout('biobuzz'), team), FIELD), FIELD_TAGS);
  assert.equal(merged.filter((t) => t.id === 34).length, 1);
  assert.equal(merged.find((t) => t.id === 34).source, 'layout');
  assert.deepEqual(merged.find((t) => t.id === 34).center.map((v) => Math.round(v * 1000) / 1000), [FIELD / 2, FIELD / 2, 20].map((v) => Math.round(v * 1000) / 1000));
  assert.ok(merged.some((t) => t.id === 35 && t.source === 'field'));
  // camera points: a POI with camera values only
  assert.equal(isCameraPoi(SIM_POI), true);
  assert.equal(isCameraPoi({ camera: undefined }), false);
  assert.equal(isCameraPoi({ camera: { hfovDeg: 0, vfovDeg: 42, resolution: [640, 480] } }), false);
  assert.deepEqual(cameraPois([{ id: 'a', camera: undefined }, SIM_POI]).map((p) => p.id), ['camera']);
});

// ------------------------------------------------------------------------------------------------ purity and wiring

test('cameraCheck.ts is pure and uses the one camera model (C5)', () => {
  const src = read('src/field/3d/cameraCheck.ts');
  const imports = [...src.matchAll(/^import [^;]*?from '([^']+)';/gms)].map((m) => m[1]);
  for (const i of imports) assert.ok(i.startsWith('.') && (i.endsWith('.ts')), `relative .ts import: ${i}`);
  assert.ok(imports.includes('../cameraModel.ts'));
  assert.doesNotMatch(src, /from 'three'|document\.|window\.|react/);
  assert.doesNotMatch(src, /Math\.atan2|Math\.tan\(/, 'no second camera model: every angle comes from cameraModel.ts');
  assert.doesNotMatch(src, /\benum\b|\bnamespace\b|\bconstructor\s*\(\s*(private|public|readonly)/, 'erasable TypeScript only');
});

test('the panel: one panels.ts line last, gated audit states with made-up values, its own stylesheet, and the C5 note', () => {
  const panels = read('src/pages/field3d/panels.ts');
  assert.match(panels, /^import CameraCheckPanel from '\.\/CameraCheckPanel';$/m);
  const entries = panels.match(/^ {2}\{ id: '[^']+'.*\},$/gm);
  assert.equal(entries.at(-1), "  { id: 'advantageScope', title: 'AdvantageScope', icon: 'folder', component: AdvantageScopePanel },");
  assert.equal(entries.filter((e) => e.includes('CameraCheckPanel')).length, 1);
  const icons = read('src/components/icons.tsx');
  assert.match(icons, /^ {2}camera: \(/m, 'the icon exists');
  const panel = read('src/pages/field3d/CameraCheckPanel.tsx');
  assert.match(panel, /if \(!started \|\| !canvasAuditOn\(\)\) return;/);
  assert.match(panel, /addField3dAuditStates\('s20-camera-check', states\)/);
  for (const n of ['no camera point', 'matching values', 'mismatch with a hint']) assert.ok(panel.includes(`'Camera check: ${n}'`), n);
  assert.doesNotMatch(panel.slice(panel.indexOf('function auditCamera')), /usePoiStore|\.edit\(|\.add\(/, 'the audit states change no saved point');
  assert.match(panel, /import '\.\/cameraCheck\.css';/);
  assert.ok(panel.includes("'Not yet checked against a real Limelight."), 'the C5 note');
  for (const h of ['Tag', 'Predicted', 'Measured', 'Difference']) assert.ok(panel.includes(`<th scope="col">${h}</th>`), h);
  // a large difference is an icon and words, never color alone
  assert.match(panel, /<Icon name="alert" size=\{12\} \/> \{CAMERA_CHECK_PANEL_TEXT\.large\}/);
  // LF line endings in every new file
  for (const f of ['src/field/3d/cameraCheck.ts', 'src/pages/field3d/CameraCheckPanel.tsx', 'src/pages/field3d/cameraCheck.css', 'tests/robot3d/cameraCheck.test.mjs']) {
    assert.ok(!fs.readFileSync(path.join(APP, f), 'utf8').includes('\r'), `${f} has LF line endings`);
  }
});
