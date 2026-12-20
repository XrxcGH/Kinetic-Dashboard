// Tests for AdvantageScope robot folders (item 8 S25): shared/cad/advantageScope.ts (config.json read and write, the
// rotation order, meters, the field of view, cameras and components both ways, the preview placement), the worker's
// ascopeImport and ascopeExport jobs (electron/cad/cadWorker.ts runCadJob over electron/cad/advantageScopeFolder.ts) on a
// made-up model in temp folders (a folder round trip, the robot frame of the exported files, uncompressed GLBs, the
// refusals, and the replace question), and the export job keeping component parts as their own nodes. Every model is
// built here from tests/fixtures/cad/makeMeshes.mjs; no team data, and no AdvantageScope file is checked in.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cylinder, glb } from '../fixtures/cad/makeMeshes.mjs';
import {
  ascopeComponentOf, ascopeConfigToJson, ascopeFolderName, ascopePreviewPlacement, ascopeTempName, ascopeTransform, cleanModelName,
  componentFromAscope, inchesToMeters, metersToInches, modelNameOfFolder, parseAscopeConfig, parseAscopeTempName, partNamesOf, planParts,
  poiFromAscopeCamera, ascopeCameraFromPoi, rotationsFromYawPitchRoll, rotationsToMatrix, shiftSeed, verticalFovDeg, yawPitchRollOfRotations,
} from '../../shared/cad/advantageScope.ts';
import { runCadJob } from '../../electron/cad/cadWorker.ts';
import { parseGltf } from '../../shared/cad/formats/gltf.ts';
import { docBBox } from '../../shared/cad/meshDoc.ts';
import { emptyRobot3d, newPoi, parseRobot3d, robot3dToJson } from '../../shared/robot3d.ts';
import { mat4FromYawPitchRoll, mat4Identity, mat4RotationX, mat4TransformPoint, mat4Invert } from '../../shared/robot3dFrames.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const nearVec = (a, b, tol = 1e-6) => a.length === b.length && a.every((v, i) => near(v, b[i], tol));

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-ascope-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function run(request, ctx = {}) {
  const events = [];
  const result = await runCadJob(request, { post: (r) => events.push(r), ...ctx });
  return { result, events: events.map((e) => e.event) };
}

/** The JSON chunk of a GLB. */
function glbJson(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = view.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len)));
}

// ------------------------------------------------------------------------------------------------ pure rules

test('config.json reads tolerantly, keeps unknown keys, and writes back the same values', () => {
  const raw = {
    name: 'Test robot',
    sourceUrl: 'https://example.com/robot',
    isFTC: true,
    disableSimplification: false,
    rotations: [{ axis: 'x', degrees: 90 }, { axis: 'z', degrees: 180 }],
    position: [0.1, -0.05, 0.02],
    cameras: [{ name: 'Front camera', rotations: [{ axis: 'y', degrees: 20 }], position: [0.2, 0, 0.25], resolution: [1280, 800], fov: 75 }],
    components: [{ zeroedRotations: [], zeroedPosition: [-0.05, 0, -0.1] }],
  };
  const { value, problems } = parseAscopeConfig(JSON.stringify(raw));
  assert.deepEqual(problems, []);
  assert.equal(value.sourceUrl, raw.sourceUrl, 'unknown keys are kept');
  const again = parseAscopeConfig(ascopeConfigToJson(value));
  assert.deepEqual(again.problems, []);
  assert.deepEqual(again.value, value);
  const text = ascopeConfigToJson(value);
  assert.ok(text.endsWith('}\n'));
  assert.deepEqual(Object.keys(JSON.parse(text)).slice(0, 7), ['name', 'isFTC', 'disableSimplification', 'rotations', 'position', 'cameras', 'components']);
});

test('bad config values are listed with their path and replaced by defaults; a non-object is refused', () => {
  const { value, problems } = parseAscopeConfig({
    rotations: [{ axis: 'w', degrees: 10 }, { axis: 'z', degrees: 45 }],
    position: [1, 2],
    cameras: [{ name: '', position: [0, 0, 0], resolution: [0, 10], fov: 200 }],
    components: [42],
  });
  assert.deepEqual(problems.map((p) => p.path), ['name', 'cameras[0].name', 'cameras[0].resolution', 'cameras[0].fov', 'components[0]', 'rotations[0]', 'position']);
  for (const p of problems) assert.match(p.message, /^[A-Z].*\.$/, p.message);
  assert.deepEqual(value.rotations, [{ axis: 'z', degrees: 45 }]);
  assert.deepEqual(value.position, [0, 0, 0]);
  assert.equal(value.cameras[0].name, 'Camera 1');
  assert.deepEqual(value.cameras[0].resolution, [640, 480]);
  assert.equal(value.cameras[0].fov, 70);
  assert.deepEqual(value.components, [{ zeroedRotations: [], zeroedPosition: [0, 0, 0] }], 'a bad component keeps its place (its index names its file)');
  assert.equal(parseAscopeConfig('{ nope').value, null);
  assert.equal(parseAscopeConfig('[1, 2]').value, null);
  assert.equal(parseAscopeConfig('﻿{"name":"A"}').value.name, 'A', 'a byte order mark is fine');
});

test('rotations apply in order about the fixed axes, before the position', () => {
  // z 90 takes +X to +Y; then x 90 takes +Y to +Z
  const m = rotationsToMatrix([{ axis: 'z', degrees: 90 }, { axis: 'x', degrees: 90 }]);
  assert.ok(nearVec(mat4TransformPoint(m, [1, 0, 0]), [0, 0, 1]));
  // the other order: x 90 leaves +X, then z 90 takes it to +Y
  assert.ok(nearVec(mat4TransformPoint(rotationsToMatrix([{ axis: 'x', degrees: 90 }, { axis: 'z', degrees: 90 }]), [1, 0, 0]), [0, 1, 0]));
  // the position moves the turned model (it is not turned itself)
  const t = ascopeTransform([{ axis: 'z', degrees: 90 }], [1, 0, 0.5]);
  assert.ok(nearVec(mat4TransformPoint(t, [1, 0, 0]), [1, 1, 0.5]));
  assert.ok(nearVec(mat4TransformPoint(ascopeTransform([], [0, 0, 0]), [3, 4, 5]), [3, 4, 5]));
});

test('Kinetic yaw, pitch, and roll make the same matrix as the rotation list, both ways', () => {
  for (const [y, p, r] of [[30, -15, 0], [0, 0, 0], [-120, 40, 180], [90, 10, -30]]) {
    const list = rotationsFromYawPitchRoll(y, p, r);
    const a = rotationsToMatrix(list);
    const b = mat4FromYawPitchRoll(y, p, r);
    assert.ok(nearVec(a, b, 1e-9), `${y} ${p} ${r}`);
    const back = yawPitchRollOfRotations(list);
    assert.ok(nearVec(mat4FromYawPitchRoll(back.yawDeg, back.pitchDeg, back.rollDeg), b, 1e-6));
  }
  assert.deepEqual(rotationsFromYawPitchRoll(0, 0, 0), [], 'no turn, no entries');
  assert.deepEqual(rotationsFromYawPitchRoll(30, -15, 0), [{ axis: 'y', degrees: 15 }, { axis: 'z', degrees: 30 }]);
});

test('meters, names, and temporary folder names', () => {
  assert.equal(inchesToMeters(1), 0.0254);
  assert.ok(near(metersToInches(0.254), 10));
  assert.equal(ascopeFolderName('Test bot v2.1'), 'Robot_Test_bot_v2_1');
  assert.equal(ascopeFolderName('   '), 'Robot_Model');
  assert.equal(ascopeFolderName('a/b\\c:d'), 'Robot_a_b_c_d');
  assert.equal(cleanModelName('a/b'), 'a b');
  assert.equal(modelNameOfFolder('Robot_Test_bot'), 'Test bot');
  const tmp = ascopeTempName('Robot_A', 1234, 'ab12', 'tmp');
  assert.deepEqual(parseAscopeTempName(tmp), { folder: 'Robot_A', pid: 1234, kind: 'tmp' });
  assert.deepEqual(parseAscopeTempName(ascopeTempName('Robot_A', 9, 'z', 'old')), { folder: 'Robot_A', pid: 9, kind: 'old' });
  assert.equal(parseAscopeTempName('Robot_A'), null);
  assert.equal(parseAscopeTempName('robot.glb.12.ab.tmp'), null, 'only Robot_ folders');
  assert.deepEqual(partNamesOf('Arm (Color #aabbcc)'), ['Arm (Color #aabbcc)', 'Arm']);
  assert.deepEqual(partNamesOf('Arm'), ['Arm']);
});

test('fov is horizontal: the vertical one follows the resolution with pinhole math, and cameras convert both ways', () => {
  assert.ok(near(verticalFovDeg(54.5, [640, 480]), 42.25, 0.01));
  assert.ok(near(verticalFovDeg(90, [1000, 1000]), 90));
  const poi = { ...newPoi('camera', 'camera', 'Front camera'), xIn: 3, yIn: -1, zIn: 8, yawDeg: 30, pitchDeg: -15, rollDeg: 0, camera: { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480] } };
  const cam = ascopeCameraFromPoi(poi);
  assert.equal(cam.fov, 54.5);
  assert.deepEqual(cam.resolution, [640, 480]);
  assert.ok(nearVec(cam.position, [0.0762, -0.0254, 0.2032]));
  const back = poiFromAscopeCamera(cam, []);
  assert.equal(back.type, 'camera');
  assert.equal(back.name, 'Front camera');
  assert.ok(nearVec([back.xIn, back.yIn, back.zIn, back.yawDeg, back.pitchDeg, back.rollDeg], [3, -1, 8, 30, -15, 0], 1e-6));
  assert.ok(near(back.camera.vfovDeg, 42.25, 0.01));
  // a second camera of the same name gets its own name and id
  const two = poiFromAscopeCamera(cam, [back]);
  assert.equal(two.name, 'Front camera 2');
  assert.notEqual(two.id, back.id);
  // an explicit direction wins over yaw and pitch, as in Kinetic
  const aimed = ascopeCameraFromPoi({ ...poi, direction: [0, 1, 0] });
  assert.ok(nearVec(mat4TransformPoint(rotationsToMatrix(aimed.rotations), [1, 0, 0]), [0, 1, 0]));
});

test('components: the zeroed origin is the pivot, both ways', () => {
  const c = { name: 'Arm', parts: ['Arm'], kind: 'rotate', pivotIn: [2, -3, 4], axis: [0, 1, 0], topic: 'arm', scale: 1, offset: 0, units: 'deg' };
  const a = ascopeComponentOf(c);
  assert.deepEqual(a.zeroedRotations, []);
  assert.ok(nearVec(a.zeroedPosition, [-0.0508, 0.0762, -0.1016]));
  const back = componentFromAscope(0, a, mat4Identity(), ['Arm'], []);
  assert.equal(back.name, 'Component 1');
  assert.ok(nearVec(back.pivotIn, [2, -3, 4]));
  assert.deepEqual(back.axis, [0, 0, 1]);
  assert.equal(back.topic, '', 'no robot value yet');
  // a zeroed turn and the robot's own transform are both followed
  const base = ascopeTransform([{ axis: 'z', degrees: 90 }], [0.1, 0, 0]);
  const zeroed = { zeroedRotations: [{ axis: 'z', degrees: 90 }], zeroedPosition: [0, -0.0254, 0] };
  // the model point that the zeroed transform takes to the origin, then placed by the robot transform
  const modelPoint = mat4TransformPoint(mat4Invert(ascopeTransform(zeroed.zeroedRotations, zeroed.zeroedPosition)), [0, 0, 0]);
  const expect = mat4TransformPoint(base, modelPoint).map(metersToInches);
  assert.ok(nearVec(componentFromAscope(1, zeroed, base, [], [back]).pivotIn, expect, 1e-6));
  assert.equal(componentFromAscope(0, zeroed, base, [], [back]).name, 'Component 1 2', 'unique names');
});

test('the preview placement is Align and save’s: the plan center at minus the tracking offset, the floor kept, points moved along', () => {
  const { alignment, shiftIn } = ascopePreviewPlacement([-10, -4, -0.5, 10, 6, 12], { xIn: 2, yIn: 0 });
  assert.deepEqual(alignment, { units: 'm', upAxis: 'z', forward: '+x', floorOffsetIn: 0.5, trackingOffset: { xIn: 2, yIn: 0 } });
  assert.deepEqual(shiftIn, [-2, -1]);
  assert.deepEqual(ascopePreviewPlacement([0, 0, 0, 2, 2, 2], null).alignment.trackingOffset, null);
  const seed = { name: 'A', pois: [{ ...newPoi('c', 'camera'), xIn: 1, yIn: 1, zIn: 5 }], components: [{ name: 'C', parts: [], kind: 'rotate', pivotIn: [3, 3, 2], axis: [0, 0, 1], topic: '', scale: 1, offset: 0, units: 'deg' }], warnings: [] };
  const moved = shiftSeed(seed, shiftIn);
  assert.deepEqual([moved.pois[0].xIn, moved.pois[0].yIn, moved.pois[0].zIn], [-1, 0, 5]);
  assert.deepEqual(moved.components[0].pivotIn, [1, 2, 2]);
});

test('the export plan: hidden parts are left out; a part goes to the first component that names it, by part or node name', () => {
  const sidecar = {
    parts: [{ name: 'Hidden', hidden: true }, { name: 'Arm', hidden: false }],
    components: [
      { name: 'Lift', parts: ['Lift stage'] },
      { name: 'Arm group', parts: ['Arm', 'Lift stage'] },
    ],
  };
  assert.deepEqual(planParts(sidecar, ['Base', 'Hidden', 'Arm', 'Lift stage', 'Arm group (Color #ff0000)', 'Lift']), [
    { hidden: false, component: -1 },
    { hidden: true, component: -1 },
    { hidden: false, component: 1 },
    { hidden: false, component: 0 },
    { hidden: false, component: 1 },
    { hidden: false, component: 0 },
  ]);
});

// ------------------------------------------------------------------------------------------------ the saved model fixture

const GREY = [0.6, 0.6, 0.62];
const RED = [0.8, 0.1, 0.1];
const BLUE = [0.1, 0.2, 0.8];
const GREEN = [0.1, 0.7, 0.2];

/**
 * The saved model's alignment: a Y-up model in inches (robot = Rx(90) x model), so the export must bake a real turn.
 * Returns the GLB meters for robot-frame inch positions.
 */
const MODEL_TO_ROBOT = mat4RotationX(Math.PI / 2);
const ROBOT_TO_MODEL = mat4Invert(MODEL_TO_ROBOT);
function savedMesh(robotMesh) {
  const out = new Float32Array(robotMesh.positions.length);
  for (let i = 0; i < out.length; i += 3) {
    const p = mat4TransformPoint(ROBOT_TO_MODEL, [robotMesh.positions[i], robotMesh.positions[i + 1], robotMesh.positions[i + 2]]);
    out[i] = p[0] * 0.0254;
    out[i + 1] = p[1] * 0.0254;
    out[i + 2] = p[2] * 0.0254;
  }
  return { positions: out, indices: robotMesh.indices };
}

/** A made-up saved model (robot frame, inches): a chassis on the floor, a nose ahead, a pod on the left, an arm, a claw, and a hidden part. */
async function writeSavedModel(dir, name = 'Test bot') {
  fs.mkdirSync(dir, { recursive: true });
  const nodes = [
    { name: 'Chassis', mesh: savedMesh(cylinder({ radius: 8, height: 3, center: [0, 0], z0: 0 })), color: GREY },
    { name: 'Nose', mesh: savedMesh(cylinder({ radius: 1, height: 1, center: [9, 0], z0: 1 })), color: RED },
    { name: 'Left pod', mesh: savedMesh(cylinder({ radius: 1, height: 1, center: [0, 9], z0: 1 })), color: BLUE },
    { name: 'Arm', mesh: savedMesh(cylinder({ radius: 1, height: 6, center: [2, -3], z0: 4 })), color: GREY },
    { name: 'Claw', mesh: savedMesh(cylinder({ radius: 0.5, height: 1, center: [2, -3], z0: 10 })), color: GREEN },
    { name: 'Hidden bit', mesh: savedMesh(cylinder({ radius: 1, height: 1, center: [-6, 0], z0: 3 })), color: RED },
  ];
  fs.writeFileSync(path.join(dir, 'robot.glb'), await glb(nodes));
  const sidecar = {
    ...emptyRobot3d(name),
    model: 'robot.glb',
    alignment: { matrix: MODEL_TO_ROBOT, units: 'in', upAxis: 'y', forward: [1, 0, 0], floorOffsetIn: 0 },
    parts: nodes.map((n) => ({ name: n.name, color: '#999999', triangles: 1, hidden: n.name === 'Hidden bit', noSimplify: false })),
    pois: [
      { ...newPoi('camera', 'camera', 'Front camera'), xIn: 3, yIn: -1, zIn: 8, yawDeg: 30, pitchDeg: -15, rollDeg: 0, camera: { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480] } },
      { ...newPoi('intake', 'intake'), xIn: 8, yIn: 0, zIn: 2 },
    ],
    components: [
      { name: 'Arm', parts: ['Arm'], kind: 'rotate', pivotIn: [2, -3, 4], axis: [0, 1, 0], topic: 'arm', scale: 1, offset: 0, units: 'deg' },
      { name: 'Claw', parts: ['Claw'], kind: 'slide', pivotIn: [2, -3, 10], axis: [0, 0, 1], topic: 'claw', scale: 1, offset: 0, units: 'in', parent: 'Arm' },
    ],
  };
  fs.writeFileSync(path.join(dir, 'robot3d.json'), robot3dToJson(sidecar));
  return sidecar;
}

const bboxOf = (doc, name) => docBBox({ ...doc, parts: doc.parts.filter((p) => p.name === name) });

// ------------------------------------------------------------------------------------------------ the folder jobs

test('export writes Robot_<Name> in the robot frame, uncompressed, and import reads it back the same', async (t) => {
  const dir = tempDir(t);
  const saved = path.join(dir, 'saved');
  await writeSavedModel(saved);
  const dest = path.join(dir, 'assets');
  fs.mkdirSync(dest);

  const { result: exp, events } = await run({ type: 'ascopeExport', jobId: 'x', options: { jobId: 'x', sourceDir: saved }, destDir: dest });
  assert.equal(exp.status, 'ok');
  const folder = path.join(dest, 'Robot_Test_bot');
  assert.equal(exp.folder, folder);
  assert.deepEqual(exp.files, ['config.json', 'model.glb', 'model_0.glb', 'model_1.glb']);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['config.json', 'model.glb', 'model_0.glb', 'model_1.glb']);
  assert.deepEqual(fs.readdirSync(dest), ['Robot_Test_bot'], 'no temporary folder is left');
  assert.equal(exp.bytes, exp.files.reduce((n, f) => n + fs.statSync(path.join(folder, f)).size, 0));
  assert.deepEqual(events.map((e) => e.stage), ['reading', 'building', 'writing', 'done']);

  // config.json: FTC, no turn and no shift (the alignment is in the vertices), the camera, the components' pivots
  const config = parseAscopeConfig(fs.readFileSync(path.join(folder, 'config.json'), 'utf8'));
  assert.deepEqual(config.problems, []);
  const c = config.value;
  assert.equal(c.name, 'Test bot');
  assert.equal(c.isFTC, true);
  assert.deepEqual(c.rotations, []);
  assert.deepEqual(c.position, [0, 0, 0]);
  assert.equal(c.cameras.length, 1, 'camera points only');
  assert.equal(c.cameras[0].name, 'Front camera');
  assert.equal(c.cameras[0].fov, 54.5);
  assert.ok(nearVec(c.cameras[0].position, [0.0762, -0.0254, 0.2032]));
  assert.ok(nearVec(c.components[0].zeroedPosition, [-0.0508, 0.0762, -0.1016]));
  assert.ok(nearVec(c.components[1].zeroedPosition, [-0.0508, 0.0762, -0.254]));

  // every GLB is plain (no meshopt), and model.glb holds the parts that never move, without the hidden one
  for (const f of exp.files.filter((n) => n.endsWith('.glb'))) {
    const json = glbJson(new Uint8Array(fs.readFileSync(path.join(folder, f))));
    assert.ok(!(json.extensionsUsed ?? []).includes('EXT_meshopt_compression'), f);
    assert.ok(!(json.extensionsUsed ?? []).includes('KHR_mesh_quantization'), f);
  }
  const base = await parseGltf(fs.readFileSync(path.join(folder, 'model.glb')));
  assert.deepEqual(base.parts.map((p) => p.name).sort(), ['Chassis', 'Left pod', 'Nose']);
  const arm = await parseGltf(fs.readFileSync(path.join(folder, 'model_0.glb')));
  assert.deepEqual(arm.parts.map((p) => p.name), ['Arm']);
  const claw = await parseGltf(fs.readFileSync(path.join(folder, 'model_1.glb')));
  assert.deepEqual(claw.parts.map((p) => p.name), ['Claw']);

  // C13: the files are AdvantageScope's robot frame (meters, +X forward, +Y left, +Z up, floor at z = 0)
  const nose = bboxOf(base, 'Nose');
  assert.ok(nose.min[0] > 0.19 && near(nose.max[0], 10 * 0.0254, 1e-5), 'the nose is ahead (+X)');
  const pod = bboxOf(base, 'Left pod');
  assert.ok(pod.min[1] > 0.19, 'the pod is on the left (+Y)');
  assert.ok(near(docBBox(base).min[2], 0, 1e-6), 'the floor is z = 0');
  assert.ok(nearVec(docBBox(arm).min, [1 * 0.0254, -4 * 0.0254, 4 * 0.0254], 1e-5), 'a component at its zero place (no pose: drawn like the robot)');
  // and one pose (Center/Rotated; Kinetic's ftc frame is the same, tests/lib/wpilogStruct.test.mjs): a robot at
  // (0.6, -0.3) m facing +Y puts its nose (robot +X) further along +Y
  const pose = { x: 0.6, y: -0.3, heading: Math.PI / 2 };
  const noseTip = [nose.max[0], 0];
  const onField = [pose.x + noseTip[0] * Math.cos(pose.heading) - noseTip[1] * Math.sin(pose.heading), pose.y + noseTip[0] * Math.sin(pose.heading) + noseTip[1] * Math.cos(pose.heading)];
  assert.ok(nearVec(onField, [0.6, -0.3 + 10 * 0.0254], 1e-6));

  // import: the same parts, the components in order with their parts and pivots, the camera within tolerance
  const cacheDir = path.join(dir, 'cache');
  const { result: imp, events: impEvents } = await run({ type: 'ascopeImport', jobId: 'i', folder, options: { jobId: 'i' }, cacheDir });
  assert.equal(imp.status, 'ok');
  const stages = impEvents.map((e) => e.stage);
  assert.deepEqual(stages.slice(0, 2), ['reading', 'building']);
  assert.equal(stages.at(-1), 'done');
  assert.deepEqual(imp.parts.map((p) => p.name).sort(), ['Arm', 'Chassis', 'Claw', 'Left pod', 'Nose']);
  assert.equal(imp.seed.name, 'Test bot');
  assert.deepEqual(imp.seed.components.map((x) => [x.name, x.parts]), [['Component 1', ['Arm']], ['Component 2', ['Claw']]]);
  assert.ok(nearVec(imp.seed.components[0].pivotIn, [2, -3, 4], 1e-6));
  assert.ok(nearVec(imp.seed.components[1].pivotIn, [2, -3, 10], 1e-6));
  assert.equal(imp.seed.pois.length, 1);
  const cam = imp.seed.pois[0];
  assert.ok(nearVec([cam.xIn, cam.yIn, cam.zIn, cam.yawDeg, cam.pitchDeg, cam.rollDeg], [3, -1, 8, 30, -15, 0], 1e-4));
  assert.equal(cam.camera.hfovDeg, 54.5);
  assert.deepEqual(imp.seed.warnings, []);
  // inches, in the folder's own frame (the box of every part)
  assert.ok(nearVec(imp.bbox, [-8, -8, 0, 10, 10, 11], 1e-3), String(imp.bbox));
  assert.equal(imp.quality, 'medium');
  assert.equal(imp.fromCache, false);
  const again = await run({ type: 'ascopeImport', jobId: 'i2', folder, options: { jobId: 'i2' }, cacheDir });
  assert.equal(again.result.fromCache, true);
  assert.equal(again.result.key, imp.key);

  // the preview export with the placement Align and save uses: plan center to minus the tracking offset, floor kept
  const preview = path.join(dir, 'preview');
  fs.mkdirSync(preview);
  const { alignment, shiftIn } = ascopePreviewPlacement(imp.bbox, { xIn: 1, yIn: 0 });
  const seed = shiftSeed(imp.seed, shiftIn);
  fs.writeFileSync(path.join(preview, 'robot3d.json'), robot3dToJson({ ...emptyRobot3d(seed.name), pois: seed.pois, components: seed.components }));
  const shown = await run({ type: 'export', jobId: 'p', key: imp.key, options: { jobId: 'p', quality: imp.quality, fileName: 'preview.glb', alignment }, destDir: preview, cacheDir });
  assert.equal(shown.result.status, 'ok');
  const written = parseRobot3d(fs.readFileSync(path.join(preview, 'robot3d.json'), 'utf8')).value;
  const m = written.alignment.matrix;
  assert.ok(nearVec([m[12], m[13], m[14]], [shiftIn[0], shiftIn[1], 0], 1e-6), 'the model moves by the same shift as its points');
  assert.deepEqual(written.components.map((x) => x.name), ['Component 1', 'Component 2'], 'the seed is kept');
  assert.ok(['Arm', 'Claw'].every((n) => written.parts.some((p) => p.name === n)), 'component parts stay their own nodes');
});

test('disableSimplification shows the model as it is, and a big folder asks about memory first', async (t) => {
  const dir = tempDir(t);
  const folder = path.join(dir, 'Robot_Plain');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'model.glb'), await glb([{ name: 'Body', mesh: cylinder({ radius: 0.2, height: 0.1 }), color: GREY }]));
  fs.writeFileSync(path.join(folder, 'config.json'), JSON.stringify({ name: '', disableSimplification: true, rotations: [{ axis: 'x', degrees: 90 }], position: [0, 0, 0.05] }));
  const cacheDir = path.join(dir, 'cache');
  const ask = await run({ type: 'ascopeImport', jobId: 'a', folder, options: { jobId: 'a' }, cacheDir }, { freemem: () => 1 });
  assert.equal(ask.result.status, 'confirmMemory');
  assert.ok(!fs.existsSync(cacheDir), 'nothing was read');
  const { result } = await run({ type: 'ascopeImport', jobId: 'b', folder, options: { jobId: 'b', quality: 'low', allowLowMemory: true }, cacheDir }, { freemem: () => 1 });
  assert.equal(result.status, 'ok');
  assert.equal(result.quality, 'original');
  assert.equal(result.seed.name, 'Plain', 'no name: the folder name');
  assert.deepEqual(result.seed.warnings, ['config.json name: Expected the robot’s name. The folder name was used.']);
  // x 90 turns the cylinder's +Z height onto -Y; then the position lifts it 0.05 m
  const inch = 1 / 0.0254;
  assert.ok(nearVec(result.bbox, [-0.2 * inch, -0.1 * inch, -0.2 * inch + 0.05 * inch, 0.2 * inch, 0, 0.2 * inch + 0.05 * inch], 1e-3));
});

test('import refuses a folder with next steps: no config.json, no model.glb, a missing component model, not a folder', async (t) => {
  const dir = tempDir(t);
  const cacheDir = path.join(dir, 'cache');
  const folder = path.join(dir, 'Robot_X');
  fs.mkdirSync(folder);
  const imp = (f) => run({ type: 'ascopeImport', jobId: 'r', folder: f, options: { jobId: 'r' }, cacheDir });
  await assert.rejects(imp(folder), /has no config\.json.*Choose the Robot_ folder/);
  fs.writeFileSync(path.join(folder, 'config.json'), JSON.stringify({ name: 'X', components: [{}, {}] }));
  await assert.rejects(imp(folder), /has no model\.glb\. Choose the Robot_ folder/);
  fs.writeFileSync(path.join(folder, 'model.glb'), await glb([{ name: 'Body', mesh: cylinder(), color: GREY }]));
  fs.writeFileSync(path.join(folder, 'model_0.glb'), await glb([{ name: 'Part', mesh: cylinder(), color: GREY }]));
  await assert.rejects(imp(folder), /model_1\.glb, is missing\. Add the file/);
  fs.writeFileSync(path.join(folder, 'config.json'), '{ not json');
  await assert.rejects(imp(folder), /could not be read\. Fix it/);
  await assert.rejects(imp(path.join(folder, 'model.glb')), /This path is not a folder/);
  await assert.rejects(imp(path.join(dir, 'missing')), /was not found/);
  await assert.rejects(imp('Robot_X'), /not a full path/);
  fs.writeFileSync(path.join(folder, 'config.json'), JSON.stringify({ name: 'X' }));
  fs.writeFileSync(path.join(folder, 'model.glb'), new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]));
  await assert.rejects(imp(folder), /Kinetic could not read model\.glb\. This file is not a glTF file/);
});

test('export asks before replacing a folder, replaces it whole (never merges), and refuses with no saved model', async (t) => {
  const dir = tempDir(t);
  const saved = path.join(dir, 'saved');
  await writeSavedModel(saved, 'Bot');
  const dest = path.join(dir, 'assets');
  fs.mkdirSync(dest);
  const folder = path.join(dest, 'Robot_Bot');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'extra.txt'), 'from before');
  const exp = (replace) => run({ type: 'ascopeExport', jobId: 'e', options: { jobId: 'e', sourceDir: saved, replace }, destDir: dest });
  const { result: ask, events } = await exp(false);
  assert.deepEqual(ask, { status: 'confirmReplace', folder });
  assert.deepEqual(events.map((e) => e.stage), ['reading', 'done'], 'nothing was built');
  assert.ok(fs.existsSync(path.join(folder, 'extra.txt')), 'nothing was changed');
  const { result } = await exp(true);
  assert.equal(result.status, 'ok');
  assert.deepEqual(fs.readdirSync(folder).sort(), ['config.json', 'model.glb', 'model_0.glb', 'model_1.glb'], 'the old folder is gone, not merged');
  assert.deepEqual(fs.readdirSync(dest), ['Robot_Bot']);

  fs.writeFileSync(path.join(dest, 'Robot_Other'), 'a file');
  await writeSavedModel(saved, 'Other');
  await assert.rejects(exp(true), /A file named Robot_Other is in the way/);
  const empty = path.join(dir, 'empty');
  fs.mkdirSync(empty);
  const none = (sourceDir) => run({ type: 'ascopeExport', jobId: 'n', options: { jobId: 'n', sourceDir }, destDir: dest });
  await assert.rejects(none(empty), /no saved model to export\. Save the model first in Align and save/);
  await assert.rejects(none(path.join(dir, 'never-saved')), /no saved model to export/);
  fs.writeFileSync(path.join(empty, 'robot.glb'), 'x');
  fs.writeFileSync(path.join(empty, 'robot3d.json'), '{ broken');
  await assert.rejects(none(empty), /saved robot3d\.json could not be read/);
  await assert.rejects(run({ type: 'ascopeExport', jobId: 'n', options: { jobId: 'n', sourceDir: saved }, destDir: path.join(dir, 'nope') }), /not found/);
});

test('a component with nothing to show still exports, and its empty model file imports as a component with no parts', async (t) => {
  const dir = tempDir(t);
  const saved = path.join(dir, 'saved');
  const sidecar = await writeSavedModel(saved, 'Hidden claw');
  sidecar.parts = sidecar.parts.map((p) => (p.name === 'Claw' ? { ...p, hidden: true } : p));
  fs.writeFileSync(path.join(saved, 'robot3d.json'), robot3dToJson(sidecar));
  const dest = path.join(dir, 'assets');
  fs.mkdirSync(dest);
  const { result: exp } = await run({ type: 'ascopeExport', jobId: 'h', options: { jobId: 'h', sourceDir: saved }, destDir: dest });
  assert.equal(exp.status, 'ok');
  assert.deepEqual(exp.files, ['config.json', 'model.glb', 'model_0.glb', 'model_1.glb'], 'every component keeps its model file');
  const { result: imp } = await run({ type: 'ascopeImport', jobId: 'i', folder: exp.folder, options: { jobId: 'i' }, cacheDir: path.join(dir, 'cache') });
  assert.equal(imp.status, 'ok');
  assert.equal(imp.seed.components.length, 2);
  assert.ok(imp.seed.components[0].parts.length > 0);
  assert.deepEqual(imp.seed.components[1].parts, []);
});

test('the export job keeps component parts as their own nodes (an existing sidecar, or keepParts)', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'Lift test.glb');
  // two parts of one color: without a component they join into one color node
  fs.writeFileSync(file, await glb([
    { name: 'Base', mesh: cylinder({ radius: 0.2, height: 0.05 }), color: GREY },
    { name: 'Lift', mesh: cylinder({ radius: 0.03, height: 0.3, center: [0.1, 0], z0: 0.05 }), color: GREY },
  ]));
  const cacheDir = path.join(dir, 'cache');
  const { result: imp } = await run({ type: 'import', jobId: 'i', path: file, options: { jobId: 'i' }, cacheDir });
  assert.equal(imp.status, 'ok');
  const exportTo = async (name, sidecar, options = {}) => {
    const out = path.join(dir, name);
    fs.mkdirSync(out);
    if (sidecar) fs.writeFileSync(path.join(out, 'robot3d.json'), robot3dToJson(sidecar));
    const { result } = await run({ type: 'export', jobId: name, key: imp.key, options: { jobId: name, ...options }, destDir: out, cacheDir });
    assert.equal(result.status, 'ok');
    return parseRobot3d(fs.readFileSync(path.join(out, 'robot3d.json'), 'utf8')).value;
  };
  const plain = await exportTo('plain', null);
  assert.equal(plain.parts.length, 1, 'one color node, as before');
  assert.match(plain.parts[0].name, /^Color #[0-9a-f]{6}$/);
  const lift = { name: 'Lift', parts: ['Lift'], kind: 'slide', pivotIn: [0, 0, 0], axis: [0, 0, 1], topic: '', scale: 1, offset: 0, units: 'in' };
  const kept = await exportTo('kept', { ...emptyRobot3d('Lift test'), components: [lift] });
  assert.deepEqual(kept.parts.map((p) => p.name), ['Base', 'Lift']);
  assert.deepEqual(kept.components.map((c) => c.name), ['Lift'], 'the components are kept');
  const asked = await exportTo('asked', null, { keepParts: ['Lift'] });
  assert.deepEqual(asked.parts.map((p) => p.name), ['Base', 'Lift']);
  await assert.rejects(exportTo('bad', null, { keepParts: 'Lift' }), /list of part names/);
});

test('the IPC types, the handlers, and the panel line are in place; nothing here writes the official field', () => {
  const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
  const cad = read('electron/ipc/cad.ts');
  assert.match(cad, /'cad\.importAdvantageScope': \(folder, options\) =>/);
  assert.match(cad, /'cad\.exportAdvantageScope': \(options, destDir\) =>/);
  assert.match(cad, /removeAscopeTemps/);
  const worker = read('electron/cad/cadWorker.ts');
  assert.match(worker, /new Set\(\['import', 'reprocess', 'export', 'ascopeImport', 'ascopeExport'\]\)/);
  const folder = read('electron/cad/advantageScopeFolder.ts');
  assert.ok(!/^import .*glbWrite/m.test(folder), 'the GLB writer loads only for an export');
  assert.ok(!/field-cad|officialField/.test(folder), 'the official field CAD is never a source');
  const panels = read('src/pages/field3d/panels.ts');
  assert.match(panels, /^import AdvantageScopePanel from '\.\/AdvantageScopeDialog';$/m);
  const dialog = read('src/pages/field3d/AdvantageScopeDialog.tsx');
  assert.match(dialog, /if \(!started \|\| !canvasAuditOn\(\)\) return;/);
  assert.match(dialog, /addField3dAuditStates\('r3-ascope', states\)/);
  for (const n of ['panel', 'import summary', 'replace question', 'export done', 'error', 'desktop only']) assert.ok(dialog.includes(`'AdvantageScope: ${n}'`), n);
  assert.match(dialog, /import '\.\/advantageScope\.css';/);
  assert.ok(!/from '[^']*glbWrite|from '[^']*formats\/gltf/.test(dialog), 'no glTF reader or writer in the renderer (its CSP refuses WebAssembly)');
});
