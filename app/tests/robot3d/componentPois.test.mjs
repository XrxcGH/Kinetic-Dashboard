// Lane r3-comp2 (amendment R02 with K12-25 and the QB-G5 3D part, the R03 component POIs, R01's K12-03 limit tint, the
// K12-02 target ghost, and the View cone switch the user asked for on 2026-12-15): `Poi.component` in
// shared/robot3d.ts; `posedPoi`, the `cameraPose` role, the limit tint, the target ghost, and the follower groups in
// src/field/3d/components.ts; the follower groups, the whole view cone, and the reported tags in poiObjects.ts; the
// role's override and a camera on a component in cameraControls.ts; and the page wiring. Synthetic values only.
// Run through the lane memory guard (tests/robot3d/componentPois.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Group, Mesh, PerspectiveCamera, PlaneGeometry, Vector3 } from 'three';
import { LIMELIGHT_3A, cameraFromPreset, emptyRobot3d, newPoi, parseRobot3d, robot3dToJson } from '../../shared/robot3d.ts';
import { mat4RotationZ, mat4TransformPoint } from '../../shared/robot3dFrames.ts';
import {
  COMPONENT_POSES_KEY, FOLLOWERS_KEY, FOLLOW_KEY, GHOST_OPACITY, LIMIT_TINT, ComponentRig, cameraPoiNow, cameraPoseTopic, componentMatrix, componentModelValue,
  componentPosesIn, componentTargetTopic, poiWithMatrix, poseComponents, posedPoi, readCameraPose, reportedCameraPose, seriesValueAt, targetMatrix,
} from '../../src/field/3d/components.ts';
import {
  POI_VIEW_CONE_RANGE_IN, cameraRangeIn, createPoiLayer, getViewCone, poiLayerLabels, poiMarkerSpecs, reportedTagIds, setViewCone, viewConeSaved,
  withViewConeSaved, POI_LABEL_LIFT_IN,
} from '../../src/field/3d/poiObjects.ts';
import { CameraControls, cameraOverrideFromRobot } from '../../src/field/3d/cameraControls.ts';
import { fixedCameraPose } from '../../src/field/3d/views.ts';
import { LayerRegistry } from '../../src/field/3d/layers.ts';
import { frameToWorld, poseMatrix, transformPoint } from '../../src/field/3d/sceneFrame.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
const near = (a, e, what, eps = 1e-9) => assert.ok(Math.abs(a - e) < eps, `${what}: ${a} is about ${e}`);
const nearVec = (a, e, what, eps = 1e-9) => e.forEach((v, k) => near(a[k], v, `${what}[${k}]`, eps));
const S = 141.24;

function comp(name, extra = {}) {
  return { name, parts: [name], kind: 'rotate', pivotIn: [0, 0, 0], axis: [0, 0, 1], topic: '', scale: 1, offset: 0, units: 'deg', ...extra };
}
function camPoi(extra = {}) {
  return { ...newPoi('cam', 'camera'), xIn: 4, yIn: 0, zIn: 10, ...extra };
}
const turret90 = () => poseComponents([comp('Turret')], () => 90);

// ------------------------------------------------------------------------------------------------ the file

test('Poi.component: kept when it names a component, listed and left out when not, absent stays absent', () => {
  const r = emptyRobot3d('Bot');
  r.components = [comp('Turret')];
  r.pois = [camPoi({ component: ' Turret ' }), { ...newPoi('in', 'intake'), component: 'Nope' }, newPoi('w', 'wheel')];
  const p = parseRobot3d(robot3dToJson(r));
  assert.equal(p.value.pois[0].component, 'Turret', 'trimmed and kept');
  assert.equal('component' in p.value.pois[1], false, 'a name no component has is left out');
  assert.equal('component' in p.value.pois[2], false);
  assert.deepEqual(p.errors.map((e) => e.path), ['pois[1].component']);
  assert.match(p.errors[0].message, /No component is named "Nope"\. The point rides on the robot\./);
  // a file with no component keys writes exactly as it read
  const plain = emptyRobot3d('Bot');
  plain.pois = [newPoi('w', 'wheel')];
  const text = robot3dToJson(plain);
  assert.equal(robot3dToJson(parseRobot3d(text).value), text);
});

// ------------------------------------------------------------------------------------------------ posedPoi

test('posedPoi: a camera on a turret turns with it (position, aim, explicit direction), and a plain POI stays', () => {
  const list = [comp('Turret', { topic: 'Turret/Angle' })];
  const values = { 'Turret/Angle': 90 };
  const read = (t) => values[t];
  const p = posedPoi(camPoi({ component: 'Turret', pitchDeg: 20 }), list, read);
  nearVec([p.xIn, p.yIn, p.zIn], [0, 4, 10], 'position');
  near(p.yawDeg, 90, 'yaw');
  near(p.pitchDeg, 20, 'pitch');
  assert.equal('component' in p, false, 'posed once: it now rides on the robot');
  const d = posedPoi(camPoi({ component: 'Turret', direction: [1, 0, 0] }), list, read);
  nearVec(d.direction, [0, 1, 0], 'direction');
  // no component, a missing component, or the zero: the same object back
  const plain = camPoi();
  assert.equal(posedPoi(plain, list, read), plain);
  const missing = camPoi({ component: 'Arm' });
  assert.equal(posedPoi(missing, list, read), missing);
  const zero = camPoi({ component: 'Turret' });
  assert.equal(posedPoi(zero, list, () => 0), zero);
});

test('posedPoi: rides the chain of parents, holds the limits, and reads each value at tSec', () => {
  const list = [comp('Turret', { topic: 'T', max: 45 }), comp('Arm', { topic: 'A', parent: 'Turret', pivotIn: [4, 0, 10], axis: [0, -1, 0] })];
  const series = { T: { t: [0, 1, 2], v: [0, 30, 90] }, A: { t: [0, 2], v: [0, 90] } };
  const read = (topic, tSec) => seriesValueAt(series[topic], tSec ?? 2);
  // at t = 2: the turret is held at 45, the arm (pitching up 90 about -Y through its pivot) lifts the point straight up
  const p = posedPoi(camPoi({ component: 'Arm', xIn: 8, zIn: 10 }), list, read, 2);
  const c45 = Math.cos(Math.PI / 4);
  nearVec([p.xIn, p.yIn, p.zIn], [4 * c45, 4 * c45, 14], 'turret 45 then arm 90');
  // at t = 1.5 the turret reads 30 (sample and hold) and the arm 0
  const q = posedPoi(camPoi({ component: 'Arm', xIn: 8, zIn: 10 }), list, read, 1.5);
  nearVec([q.xIn, q.yIn, q.zIn], [8 * Math.cos(Math.PI / 6), 8 * Math.sin(Math.PI / 6), 10], 't = 1.5');
});

test('seriesValueAt: sample and hold, undefined before the first sample', () => {
  const s = { t: [1, 2, 4], v: [10, 20, 40] };
  assert.equal(seriesValueAt(s, 0.5), undefined);
  assert.equal(seriesValueAt(s, 1), 10);
  assert.equal(seriesValueAt(s, 3.9), 20);
  assert.equal(seriesValueAt(s, 99), 40);
  assert.equal(seriesValueAt(undefined, 1), undefined);
  assert.equal(seriesValueAt(s, NaN), undefined);
});

// ------------------------------------------------------------------------------------------------ the cameraPose role

test('readCameraPose: five or six numbers (inches, degrees), or the POI keys; anything else is null', () => {
  assert.deepEqual(readCameraPose([1, 2, 3, 90, -10]), { xIn: 1, yIn: 2, zIn: 3, yawDeg: 90, pitchDeg: -10, rollDeg: 0 });
  assert.deepEqual(readCameraPose(new Float64Array([1, 2, 3, 4, 5, 6])), { xIn: 1, yIn: 2, zIn: 3, yawDeg: 4, pitchDeg: 5, rollDeg: 6 });
  assert.deepEqual(readCameraPose({ xIn: 1, yIn: 2, zIn: 3, yawDeg: 4, pitchDeg: 5 }), { xIn: 1, yIn: 2, zIn: 3, yawDeg: 4, pitchDeg: 5, rollDeg: 0 });
  for (const bad of [null, 3, 'x', [1, 2, 3], [1, 2, 3, 4, 5, 6, 7], [1, 2, NaN, 4, 5], [1, '2', 3, 4, 5], {}]) assert.equal(readCameraPose(bad), null, JSON.stringify(bad));
});

test('the cameraPose topic: the only one, else the one in the group named like the camera point', () => {
  const t = (name, group) => ({ name, type: 'double[]', meta: { role: 'cameraPose', ...(group ? { group } : {}) } });
  const one = { 'Turret/CameraPose': t('Turret/CameraPose') };
  assert.equal(cameraPoseTopic(one, 'Anything'), 'Turret/CameraPose');
  const two = { 'Front/Pose': t('Front/Pose', 'Front'), 'Back/Pose': t('Back/Pose', 'Back') };
  assert.equal(cameraPoseTopic(two, 'back'), 'Back/Pose');
  assert.equal(cameraPoseTopic(two, 'Side'), undefined);
  assert.equal(cameraPoseTopic({}, 'Front'), undefined);
  // a lone topic grouped under another camera's name never moves this camera
  assert.equal(cameraPoseTopic({ 'Front/Pose': t('Front/Pose', 'Front') }, 'Back'), undefined);
  assert.equal(cameraPoseTopic({ 'Front/Pose': t('Front/Pose', 'Front') }, 'front'), 'Front/Pose');
  const rv = { topics: one, values: { 'Turret/CameraPose': [2, 0, 12, 45, 0] } };
  assert.deepEqual(reportedCameraPose(rv, 'Camera'), { xIn: 2, yIn: 0, zIn: 12, yawDeg: 45, pitchDeg: 0, rollDeg: 0 });
  assert.equal(reportedCameraPose(null), null);
  // the camera check: the reported pose wins; without one the point rides on its component
  const list = [comp('Turret', { topic: 'Turret/Angle' })];
  const reported = cameraPoiNow(camPoi({ component: 'Turret' }), list, rv);
  assert.deepEqual([reported.xIn, reported.yIn, reported.zIn, reported.yawDeg], [2, 0, 12, 45]);
  assert.ok(reported.camera, 'the camera fields are kept');
  const posed = cameraPoiNow(camPoi({ component: 'Turret' }), list, { topics: {}, values: { 'Turret/Angle': 90 } });
  nearVec([posed.xIn, posed.yIn], [0, 4], 'posed');
  assert.equal(cameraPoiNow(null, list, rv), null);
});

test('cameraOverrideFromRobot: the robot-frame camera placed at the robot pose (heading turns it)', () => {
  const o = cameraOverrideFromRobot({ pose: { x: 10, y: 20, heading: Math.PI / 2 }, frame: 'ftc' }, { xIn: 4, yIn: 1, zIn: 10, yawDeg: 15, pitchDeg: -5, rollDeg: 180 });
  assert.equal(o.frame, 'ftc');
  nearVec([o.pose.x, o.pose.y, o.pose.z, o.pose.yawDeg, o.pose.pitchDeg, o.pose.rollDeg], [9, 24, 10, 105, -5, 180], 'override');
});

class FakeCanvas extends EventTarget {
  constructor() {
    super();
    this.attrs = new Map();
    this.style = { touchAction: '' };
    this.clientHeight = 600;
    this.clientWidth = 800;
  }
  hasAttribute(n) {
    return this.attrs.has(n);
  }
  setAttribute(n, v) {
    this.attrs.set(n, v);
  }
  removeAttribute(n) {
    this.attrs.delete(n);
  }
}

function controlsWith(extra) {
  const camera = new PerspectiveCamera(50, 1.5, 0.05, 100);
  const host = { n: 0, invalidate() { this.n++; }, onFrame: () => () => {} };
  const c = new CameraControls({ camera, element: new FakeCanvas(), host, fieldSizeIn: S, reducedMotion: () => true, now: () => 0, ...extra });
  return { c, camera, host };
}

test('Robot camera: the cameraPose role becomes the override at the robot pose; a camera POI on a component follows the rig', () => {
  const robot = { pose: { x: 70, y: 70, heading: 0 }, frame: 'pedro' };
  const { c, camera } = controlsWith({ robot: () => robot, cameraPose: () => ({ xIn: 4, yIn: 0, zIn: 10, yawDeg: 0, pitchDeg: 0, rollDeg: 0 }) });
  const ok = c.setView('fixedCamera');
  assert.equal(ok.ok, true, 'no camera POI needed when the robot reports the camera pose');
  c.update(1);
  nearVec(camera.position.toArray(), frameToWorld('pedro', S, [74, 70, 10]), 'eye', 1e-9);
  c.dispose();
  // a camera POI on the turret, turned 90 degrees by the rig (its poses on the model frame of the scene)
  const frame = { userData: { [COMPONENT_POSES_KEY]: turret90() } };
  const scene = { userData: {}, getObjectByName: (n) => (n === 'robot3d.modelFrame' ? frame : undefined) };
  const poi = camPoi({ component: 'Turret' });
  const b = controlsWith({ robot: () => robot, pois: () => [poi], scene, cameraPose: () => null });
  b.c.setView('fixedCamera');
  b.c.update(1);
  const want = fixedCameraPose(S, { robot, poi: poiWithMatrix(poi, turret90().get('Turret').matrix) }, 50);
  nearVec(b.camera.position.toArray(), want.eye, 'eye on the turned turret', 1e-9);
  // the View cone switch asks the view for a frame
  const before = b.host.n;
  setViewCone(!getViewCone());
  setViewCone(!getViewCone());
  assert.equal(b.host.n, before + 2);
  b.c.dispose();
  setViewCone(true);
  assert.equal(b.host.n, before + 2, 'no frames after dispose');
  setViewCone(false);
});

// ------------------------------------------------------------------------------------------------ the rig: tint, ghost, followers

class FakeMat {
  constructor() {
    this.emissive = { v: null, set(c) { this.v = c; } };
    this.emissiveIntensity = 0;
    this.transparent = false;
    this.opacity = 1;
    this.depthWrite = true;
    this.disposed = false;
  }
  clone() {
    const m = new FakeMat();
    m.from = this;
    return m;
  }
  dispose() {
    this.disposed = true;
  }
}

class N {
  constructor(name, children = [], userData = {}) {
    this.name = name;
    this.children = [];
    this.userData = userData;
    this.matrix = { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };
    this.matrixAutoUpdate = false;
    this.matrixWorldNeedsUpdate = false;
    this.parent = null;
    this.visible = true;
    for (const c of children) this.add(c);
  }
  add(c) {
    c.parent = this;
    this.children.push(c);
  }
  remove(c) {
    this.children = this.children.filter((x) => x !== c);
    c.parent = null;
  }
  clone() {
    const n = new N(this.name, [], { ...this.userData });
    n.material = this.material;
    n.matrix = { elements: [...this.matrix.elements] };
    for (const c of this.children) n.add(c.clone());
    return n;
  }
  getObjectByName(name) {
    if (this.name === name) return this;
    for (const c of this.children) {
      const f = c.getObjectByName(name);
      if (f) return f;
    }
    return undefined;
  }
}

function rigScene(extra = {}) {
  const loaded = new FakeMat();
  const turret = new N('Turret');
  turret.material = loaded;
  const glb = new N('Scene', [turret]);
  const frame = new N('robot3d.modelFrame', [glb]);
  const root = new N('scene', [frame]);
  const list = [comp('Turret', { topic: 'T', max: 30, ...extra })];
  return { loaded, turret, glb, frame, root, list, rig: new ComponentRig(frame, list) };
}
const posesAt = (list, v) => poseComponents(list, (c) => componentModelValue(c, v));

test('limit tint: a component held at a limit is tinted, and its own materials come back when it leaves it', () => {
  const { loaded, turret, list, rig } = rigScene();
  rig.apply(posesAt(list, 45), null);
  assert.notEqual(turret.material, loaded);
  assert.equal(turret.material.from, loaded, 'a copy of the loaded material');
  assert.equal(turret.material.emissive.v, LIMIT_TINT);
  const tinted = turret.material;
  rig.apply(posesAt(list, 50), null);
  assert.equal(turret.material, tinted, 'one copy, kept while at the limit');
  rig.apply(posesAt(list, 10), null);
  assert.equal(turret.material, loaded, 'back to the loaded material');
  assert.equal(loaded.emissive.v, null, 'the loaded material never changes');
  rig.apply(posesAt(list, 45), null);
  rig.reset();
  assert.equal(turret.material, loaded);
  assert.equal(tinted.disposed, true, 'the copy is freed on reset');
});

test('target ghost: a see-through copy at the target value beside the parts, hidden when the target is where they are', () => {
  const { loaded, turret, glb, frame, list, rig } = rigScene({ targetTopic: 'T/Target' });
  assert.equal(componentTargetTopic(list[0]), 'T/Target');
  assert.equal(componentTargetTopic(comp('X')), '');
  rig.apply(posesAt(list, 10), { topics: {}, values: { 'T/Target': 25 } });
  const ghost = glb.children.find((c) => c.name === 'Turret.target');
  assert.ok(ghost, 'the ghost sits beside the node');
  assert.equal(ghost.visible, true);
  assert.equal(ghost.userData.kineticGhost, true);
  assert.equal(ghost.material.from, loaded);
  assert.equal(ghost.material.transparent, true);
  assert.equal(ghost.material.opacity, GHOST_OPACITY);
  assert.equal(ghost.material.depthWrite, false);
  nearVec(Array.from(ghost.matrix.elements), componentMatrix(list[0], 25), 'at the target');
  nearVec(Array.from(turret.matrix.elements), componentMatrix(list[0], 10), 'the parts stay at the measured value');
  // the target goes through the same limits; about where the parts are, the ghost hides
  rig.apply(posesAt(list, 10), { topics: {}, values: { 'T/Target': 10.01 } });
  assert.equal(ghost.visible, false);
  rig.apply(posesAt(list, 10), { topics: {}, values: { 'T/Target': 90 } });
  nearVec(Array.from(ghost.matrix.elements), componentMatrix(list[0], 30), 'held at the upper limit');
  assert.equal(new ComponentRig(frame, list).found().length, 1, 'a ghost is never taken for a part');
  rig.reset();
  assert.equal(glb.children.some((c) => c.name === 'Turret.target'), false, 'removed on reset');
  // the target matrix rides on the measured parent
  const arm = comp('Arm', { parent: 'Turret', pivotIn: [4, 0, 0] });
  const m = targetMatrix(arm, 90, { value: 0 }, mat4RotationZ(Math.PI / 2));
  nearVec(mat4TransformPoint(m, [8, 0, 0]), [-4, 4, 0], 'parent then target');
  assert.equal(targetMatrix(arm, undefined, { value: 0 }, null), null);
});

test('followers: the rig publishes its poses and moves the follower groups of its scene', () => {
  const { frame, root, list, rig } = rigScene();
  const f = { name: 'f', parent: root, userData: { [FOLLOW_KEY]: 'Turret' }, matrix: { elements: new Array(16).fill(0) }, matrixAutoUpdate: true, matrixWorldNeedsUpdate: false };
  const gone = { ...f, parent: null, userData: { [FOLLOW_KEY]: 'Turret' } };
  root.userData[FOLLOWERS_KEY] = new Set([f, gone]);
  rig.apply(posesAt(list, 20), null);
  nearVec(Array.from(f.matrix.elements), componentMatrix(list[0], 20), 'follower');
  assert.equal(f.matrixAutoUpdate, false);
  assert.equal(root.userData[FOLLOWERS_KEY].has(gone), false, 'a detached follower is dropped');
  assert.ok(frame.userData[COMPONENT_POSES_KEY] instanceof Map);
  assert.equal(componentPosesIn(root).get('Turret').value, 20);
  rig.reset();
  nearVec(Array.from(f.matrix.elements), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 'back at the zero');
  assert.equal(componentPosesIn(root), null);
});

// ------------------------------------------------------------------------------------------------ the pois layer

function layerScene(pois, matrix) {
  const scene = new Group();
  const impl = createPoiLayer({ pois: () => pois, robotMatrix: () => matrix, selectedId: () => null, snap: () => null, colors: () => ({ highlight: '#1e1530', snap: '#6b3fd4' }) });
  const reg = new LayerRegistry({}, { impls: { pois: impl } });
  scene.add(reg.root);
  return { scene, reg, g: reg.object('pois') };
}

test('the layer: a point on a component sits in a follower group the rig moves, and its label follows', () => {
  const matrix = poseMatrix('pedro', S, { x: 70, y: 70, heading: 0 });
  const { scene, reg, g } = layerScene([camPoi({ component: 'Turret' }), newPoi('w', 'wheel')], matrix);
  const modelFrame = new Group();
  modelFrame.name = 'robot3d.modelFrame';
  const turretNode = new Group();
  turretNode.name = 'Turret';
  modelFrame.add(turretNode);
  scene.add(modelFrame);
  const list = [comp('Turret')];
  const rig = new ComponentRig(modelFrame, list);
  rig.apply(posesAt(list, 90), null);
  assert.equal(reg.update(), true);
  const f = g.getObjectByName('poi.follow.cam');
  assert.ok(f, 'the follower group');
  assert.equal(f.userData[FOLLOW_KEY], 'Turret');
  assert.ok(f.getObjectByName('poi.marker.cam') && f.getObjectByName('poi.ray.cam') && f.getObjectByName('poi.viewCone.cam'));
  assert.ok(g.children.some((c) => c.name === 'poi.marker.w'), 'a plain point stays in the robot frame');
  nearVec(Array.from(f.matrix.elements), componentMatrix(list[0], 90), 'placed from the poses at build');
  const label = () => poiLayerLabels(g).find((l) => l.id === 'poi:cam').at;
  nearVec(label(), transformPoint(matrix, [0, 4, 10 + POI_LABEL_LIFT_IN]), 'label on the turned turret', 1e-9);
  // the rig moves it with no layer update (a Test value, smoothing)
  rig.apply(posesAt(list, 0), null);
  nearVec(label(), transformPoint(matrix, [4, 0, 10 + POI_LABEL_LIFT_IN]), 'label back at the zero', 1e-9);
  assert.equal(reg.update(), false, 'nothing for the layer to redraw');
  reg.dispose();
  assert.equal(scene.userData[FOLLOWERS_KEY].size, 0, 'the followers leave with the layer');
});

test('View cone: the whole cone out to the range in place of the short frustum, switched at once', () => {
  setViewCone(false);
  const far = camPoi({ camera: { ...cameraFromPreset(LIMELIGHT_3A), maxRangeIn: 60 } });
  assert.equal(cameraRangeIn(camPoi()), POI_VIEW_CONE_RANGE_IN);
  assert.equal(cameraRangeIn(far), 60);
  assert.equal(cameraRangeIn(camPoi({ camera: { ...cameraFromPreset(LIMELIGHT_3A), maxRangeIn: -1 } })), POI_VIEW_CONE_RANGE_IN);
  const spec = poiMarkerSpecs([far])[0];
  near(spec.viewCone.depthIn, 60, 'depth');
  near(spec.frustum.depthIn, 24, 'the short frustum stays');
  const { g, reg } = layerScene([camPoi()], poseMatrix('pedro', S, { x: 70, y: 70, heading: 0 }));
  reg.update();
  const cone = g.getObjectByName('poi.viewCone.cam');
  const frustum = g.getObjectByName('poi.frustum.cam');
  assert.equal(cone.visible, false, 'off by default');
  assert.equal(frustum.visible, true);
  setViewCone(true);
  assert.equal(cone.visible, true);
  assert.equal(frustum.visible, false);
  assert.equal(cone.getObjectByName('poi.viewCone.fill.cam').material.depthWrite, false, 'translucent sides never hide the field');
  assert.ok(cone.getObjectByName('poi.viewCone.line.cam'), 'a crisp outline');
  setViewCone(false);
  assert.equal(cone.visible, false);
  reg.dispose();
  // kept per project folder ('' = none); off is left out
  assert.equal(viewConeSaved({ 'C:/a': true }, 'C:/a'), true);
  assert.equal(viewConeSaved({ 'C:/a': true }, 'C:/b'), false);
  assert.equal(viewConeSaved('junk', ''), false);
  assert.deepEqual(withViewConeSaved({ 'C:/a': true }, '', true), { 'C:/a': true, '': true });
  assert.deepEqual(withViewConeSaved({ 'C:/a': true, x: 3 }, 'C:/a', false), {});
});

test('reported tags: the tags the camera reports get an outline on the field; a tag it does not report gets none', () => {
  const topics = { 'Camera/tags': { name: 'Camera/tags', type: 'string', meta: { role: 'tagIds', group: 'Camera' } } };
  assert.deepEqual(reportedTagIds(topics, { 'Camera/tags': '9, 7' }, 'Camera'), [7, 9]);
  assert.deepEqual(reportedTagIds(topics, { 'Camera/tags': -1 }, 'Camera'), [], 'tid -1 is no tag');
  assert.deepEqual(reportedTagIds(undefined, undefined, 'Camera'), []);
  // with several camera points, a camera reads only the vision group named like it
  assert.deepEqual(reportedTagIds(topics, { 'Camera/tags': '9' }, 'Back camera', false), []);
  assert.deepEqual(reportedTagIds(topics, { 'Camera/tags': '9' }, 'camera', false), [9]);
  setViewCone(true);
  const { scene, g, reg } = layerScene([camPoi({ name: 'Camera' })], poseMatrix('pedro', S, { x: 70, y: 70, heading: 1 }));
  const tag = (id, at) => {
    const m = new Mesh(new PlaneGeometry(0.16, 0.16));
    m.userData = { tagId: id };
    m.position.set(...at);
    scene.add(m);
    return m;
  };
  tag(7, [1, 0.5, -1]);
  tag(9, [-1, 0.5, -1]);
  reg.update({ pose: { topics, values: { 'Camera/tags': '7' } } });
  const hits = g.getObjectByName('poi.tagHits');
  assert.ok(hits);
  assert.equal(hits.visible, true);
  assert.deepEqual(hits.children.map((c) => c.name), ['poi.tagHit.7']);
  scene.updateMatrixWorld(true);
  nearVec(hits.children[0].getWorldPosition(new Vector3()).toArray(), [1, 0.5, -1], 'on the tag', 1e-6);
  // nothing changed: the same outline is kept
  reg.update({ pose: { topics, values: { 'Camera/tags': '7' } } });
  assert.equal(g.getObjectByName('poi.tagHits'), hits);
  // the camera reports nothing: no outline
  reg.update({ pose: { topics, values: { 'Camera/tags': '' } } });
  assert.equal(g.getObjectByName('poi.tagHits'), undefined);
  setViewCone(false);
  reg.dispose();
});

// ------------------------------------------------------------------------------------------------ wiring

test('wiring: the toolbar switch, the panel words, the camera check, the values reader, and the audit states', () => {
  const bar = read('src/pages/field3d/ViewToolbar.tsx');
  assert.match(bar, /<Switch checked=\{viewCone\} onChange=\{setViewConeOn\} label="View cone"/);
  assert.match(bar, /useProjectDir\(\)/);
  assert.match(bar, /addComp2AuditStates\(\)/);
  const panel = read('src/pages/field3d/ComponentsPanel.tsx');
  const words = read('src/pages/field3d/componentsText.ts');
  assert.match(words, /atMin: 'At its lowest value'/);
  assert.match(words, /atMax: 'At its highest value'/);
  assert.match(panel, /data-cmp-limit=\{now\.atLimit\}/);
  assert.match(panel, /^setRobotValuesReader\(\(\) => useRobot\.getState\(\)\);$/m);
  const check = read('src/pages/field3d/CameraCheckPanel.tsx');
  assert.match(check, /const poi = cameraPoiNow\(cams\.find\(\(p\) => p\.id === pickedId\) \?\? cams\[0\] \?\? null, activeComponents\(\), audit \? null : useRobot\.getState\(\)\);/);
  const audit = read('src/pages/field3d/comp2Audit.ts');
  assert.match(audit, /addField3dAuditStates\('r3-comp2', states\)/);
  for (const n of ['View cone: on', 'Components: at a limit']) assert.ok(audit.includes(`'${n}'`), n);
  assert.doesNotMatch(read('src/pages/field3d/auditStates.ts'), /View cone|at a limit/, 'auditStates.ts never changes for them');
  // components.ts stays pure: no DOM and no three.js at run time
  assert.doesNotMatch(read('src/field/3d/components.ts'), /^import (?!type )[^;]*from '(three|react)/m);
  for (const f of [
    'shared/robot3d.ts', 'src/field/3d/components.ts', 'src/field/3d/poiObjects.ts', 'src/field/3d/cameraControls.ts', 'src/pages/field3d/ViewToolbar.tsx',
    'src/pages/field3d/ComponentsPanel.tsx', 'src/pages/field3d/CameraCheckPanel.tsx', 'src/pages/field3d/comp2Audit.ts', 'tests/robot3d/componentPois.test.mjs',
  ]) {
    assert.ok(!read(f).includes('\r'), `${f} has LF line endings`);
  }
});
