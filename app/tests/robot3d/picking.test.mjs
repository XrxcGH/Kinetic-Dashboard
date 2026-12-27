// Placing points of interest on the robot model: app/src/field/3d/picking.ts. Ray hits on a known
// triangle and a triangle list, the snap math on a known triangle (vertex, edge midpoint, face center), a drag that
// stays on the surface of a box, the direction arrow, the keyboard nudges and the robot frame's signs (+X forward, +Y
// left, +Z up), the world-to-robot ray, and the thin three.js picker on a placed box (hidden parts skipped). Also the
// store's place state (poiStore.ts, additive) and the view's wiring (Field3dScene.ts, Field3dView.tsx, PoiPanel.tsx). Synthetic
// fixtures only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera } from 'three';
import {
  GIZMO_LENGTH_IN, ModelPicker, NUDGES, NUDGE_FAST_IN, NUDGE_STEP_IN, SNAP_KIND_PHRASE, SNAP_KIND_TEXT, aimOf, distanceToPlane, dragOnSurface, gizmoDirection,
  nudgeDelta, nudged, pickTriangles, placeFromHit, rayToRobot, rayTriangle, round3, round3Vec, snapOnTriangle, snapPoints,
} from '../../src/field/3d/picking.ts';
import { poseMatrix, transformPoint } from '../../src/field/3d/sceneFrame.ts';
import { directionFromYawPitch } from '../../shared/robot3dFrames.ts';

const here = dirname(fileURLToPath(import.meta.url));
const APP = join(here, '..', '..');
const read = (rel) => readFileSync(join(APP, rel), 'utf8').replace(/\r\n/g, '\n');
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
const nearVec = (a, b, tol = 1e-9, msg = '') => {
  assert.equal(a.length, b.length, `${msg} length`);
  for (let i = 0; i < a.length; i++) near(a[i], b[i], tol, `${msg}[${i}]`);
};

// a right triangle in the z = 2 plane: legs of 6 in along +X and +Y
const A = [0, 0, 2];
const B = [6, 0, 2];
const C = [0, 6, 2];
const TRI = [A, B, C];

// ------------------------------------------------------------------------------------------------ ray hits

test('ray-triangle: a hit inside, on an edge, from either face; misses outside, parallel, and behind', () => {
  // straight down onto (1, 1)
  near(rayTriangle([1, 1, 10], [0, 0, -1], A, B, C), 8);
  // from below (the back face counts too: a model's winding is not trusted)
  near(rayTriangle([1, 1, -3], [0, 0, 1], A, B, C), 5);
  // a dir that is not a unit vector: t is in its lengths
  near(rayTriangle([1, 1, 10], [0, 0, -2], A, B, C), 4);
  // on the hypotenuse
  near(rayTriangle([3, 3, 5], [0, 0, -1], A, B, C), 3);
  assert.equal(rayTriangle([5, 5, 10], [0, 0, -1], A, B, C), null, 'past the hypotenuse');
  assert.equal(rayTriangle([-1, 1, 10], [0, 0, -1], A, B, C), null, 'left of the triangle');
  assert.equal(rayTriangle([1, 1, 10], [1, 0, 0], A, B, C), null, 'parallel to its plane');
  assert.equal(rayTriangle([1, 1, 10], [0, 0, 1], A, B, C), null, 'the triangle is behind the ray');
});

test('pickTriangles: the nearest of two stacked triangles, indexed and not', () => {
  // two copies of the triangle, at z = 2 and z = 5
  const flat = [...A, ...B, ...C, 0, 0, 5, 6, 0, 5, 0, 6, 5];
  const down = pickTriangles([1, 1, 10], [0, 0, -1], flat);
  assert.ok(down);
  near(down.t, 5);
  nearVec(down.point, [1, 1, 5]);
  nearVec(down.triangle[0], [0, 0, 5]);
  const up = pickTriangles([1, 1, -1], [0, 0, 1], flat);
  nearVec(up.point, [1, 1, 2]);
  // indexed: the same vertices, the triangles listed in the other order
  const hit = pickTriangles([1, 1, 10], [0, 0, -1], flat, [0, 1, 2, 3, 4, 5]);
  nearVec(hit.point, [1, 1, 5]);
  assert.equal(pickTriangles([9, 9, 10], [0, 0, -1], flat), null);
  assert.equal(pickTriangles([1, 1, 10], [0, 0, -1], []), null);
});

// ------------------------------------------------------------------------------------------------ snapping

test('snap points of a known triangle: three vertices, three edge midpoints, and the face center', () => {
  const pts = snapPoints(TRI);
  assert.deepEqual(pts.map((p) => p.kind), ['vertex', 'vertex', 'vertex', 'edgeMidpoint', 'edgeMidpoint', 'edgeMidpoint', 'faceCenter']);
  nearVec(pts[3].point, [3, 0, 2]);
  nearVec(pts[4].point, [3, 3, 2]);
  nearVec(pts[5].point, [0, 3, 2]);
  nearVec(pts[6].point, [2, 2, 2]);
});

test('snap: a hit snaps to the nearest vertex, edge midpoint, or face center of its triangle', () => {
  const v = snapOnTriangle([0.4, 0.3, 2], TRI);
  assert.equal(v.kind, 'vertex');
  nearVec(v.point, A);
  const v2 = snapOnTriangle([5.2, 0.4, 2], TRI);
  assert.equal(v2.kind, 'vertex');
  nearVec(v2.point, B);
  const e = snapOnTriangle([3.1, 0.2, 2], TRI);
  assert.equal(e.kind, 'edgeMidpoint');
  nearVec(e.point, [3, 0, 2]);
  const e2 = snapOnTriangle([2.9, 3.2, 2], TRI);
  assert.equal(e2.kind, 'edgeMidpoint');
  nearVec(e2.point, [3, 3, 2]);
  const f = snapOnTriangle([1.9, 2.1, 2], TRI);
  assert.equal(f.kind, 'faceCenter');
  nearVec(f.point, [2, 2, 2]);
  // a snapped point is a fresh array (editing it never moves the model's vertex)
  v.point[0] = 99;
  assert.equal(A[0], 0);
});

test('placeFromHit: the hit itself without snapping, its snap point with it; words for each snap', () => {
  const hit = { point: [3.1, 0.2, 2], triangle: TRI };
  assert.deepEqual(placeFromHit(hit, false), { point: [3.1, 0.2, 2], snap: null });
  assert.deepEqual(placeFromHit(hit, true), { point: [3, 0, 2], snap: 'edgeMidpoint' });
  assert.deepEqual(SNAP_KIND_TEXT, { vertex: 'vertex', edgeMidpoint: 'edge midpoint', faceCenter: 'face center' });
  assert.deepEqual(SNAP_KIND_PHRASE, { vertex: 'a vertex', edgeMidpoint: 'an edge midpoint', faceCenter: 'a face center' });
});

// ------------------------------------------------------------------------------------------------ dragging

/** A box from `min` to `max` as 12 triangles (x, y, z per vertex, not indexed). */
function boxTriangles(min, max) {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const quad = (a, b, c, d) => [...a, ...b, ...c, ...a, ...c, ...d];
  return [
    ...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]), // top
    ...quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]), // bottom
    ...quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]), // front (+X)
    ...quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]), // back
    ...quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]), // left (+Y)
    ...quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]), // right
  ];
}

const BOX_MIN = [-9, -8, 0.5];
const BOX_MAX = [9, 8, 6];
const BOX = boxTriangles(BOX_MIN, BOX_MAX);

/** True when `p` lies on the box's surface (on one face plane, inside its other two bounds). */
function onBoxSurface(p, tol = 1e-9) {
  for (let axis = 0; axis < 3; axis++) {
    for (const v of [BOX_MIN[axis], BOX_MAX[axis]]) {
      if (Math.abs(p[axis] - v) > tol) continue;
      const others = [0, 1, 2].filter((a) => a !== axis);
      if (others.every((a) => p[a] >= BOX_MIN[a] - tol && p[a] <= BOX_MAX[a] + tol)) return true;
    }
  }
  return false;
}

test('a drag stays on the surface: across the top, over the edge, off the model, and back', () => {
  // the pointer's ray comes from a camera up and behind the robot, sweeping from left to right past the box
  const eye = [-30, 0, 30];
  let point = [0, 0, BOX_MAX[2]];
  let onModel = 0;
  let off = 0;
  for (let i = 0; i <= 60; i++) {
    const target = [-12 + i * 0.6, -14 + i * 0.5, 0];
    const dir = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
    const hit = pickTriangles(eye, dir, BOX);
    const step = dragOnSurface(point, hit, false);
    if (step.onModel) {
      onModel++;
      // the hit lies on the plane of the triangle it hit, and on the box
      assert.ok(distanceToPlane(step.point, hit.triangle) < 1e-9);
    } else {
      off++;
      assert.deepEqual(step.point, point, 'off the model, the point stays where it was');
      assert.equal(step.snap, null);
    }
    assert.ok(onBoxSurface(step.point), `step ${i}: ${step.point.join(', ')} is on the surface`);
    point = step.point;
  }
  assert.ok(onModel > 10 && off > 5, `the sweep crossed the box (${onModel} on, ${off} off)`);
});

test('a snapped drag also stays on the surface (every snap point is a vertex, edge midpoint, or face center of a hit face)', () => {
  const eye = [0, 0, 40];
  let point = [0, 0, BOX_MAX[2]];
  for (let i = 0; i <= 20; i++) {
    const dir = [-10 + i, 3 - i * 0.2, -40];
    const hit = pickTriangles(eye, dir, BOX);
    const step = dragOnSurface(point, hit, true);
    assert.ok(onBoxSurface(step.point), `step ${i}`);
    if (step.onModel) assert.ok(['vertex', 'edgeMidpoint', 'faceCenter'].includes(step.snap));
    point = step.point;
  }
});

test('distanceToPlane: 0 on the plane, the height above it otherwise', () => {
  near(distanceToPlane([1, 1, 2], TRI), 0);
  near(distanceToPlane([1, 1, 5], TRI), 3);
  near(distanceToPlane([10, -4, -1], TRI), 3);
});

// ------------------------------------------------------------------------------------------------ the direction arrow

test('the direction arrow: the ray meets the sphere around the point, or its nearest point when it misses', () => {
  const center = [2, 0, 4];
  // looking straight down at the point: the near side of the sphere is straight up
  nearVec(gizmoDirection(center, [2, 0, 40], [0, 0, -1]), [0, 0, 1]);
  // from the front, a bit to the left: hits the sphere's front
  const d = gizmoDirection(center, [40, 3, 4], [-1, 0, 0]);
  near(Math.hypot(...d), 1);
  assert.ok(d[0] > 0.9 && d[1] > 0, d.join(', '));
  // a miss: the nearest point of the ray (high and to the left, passing forward) gives up-left
  nearVec(gizmoDirection(center, [-50, 20, 24], [1, 0, 0]), [0, Math.SQRT1_2, Math.SQRT1_2]);
  // a ray from inside the sphere goes out the far side
  nearVec(gizmoDirection(center, center, [1, 0, 0]), [1, 0, 0]);
  assert.equal(gizmoDirection(center, [2, 0, 40], [0, 0, 0]), null);
  assert.equal(GIZMO_LENGTH_IN, 8);
});

test('aimOf: yaw and pitch of a direction (left and up positive), rounded to 0.1 degrees', () => {
  assert.deepEqual(aimOf([1, 0, 0]), { yawDeg: 0, pitchDeg: 0 });
  assert.deepEqual(aimOf([0, 1, 1]), { yawDeg: 90, pitchDeg: 45 });
  assert.deepEqual(aimOf([0, -2, 0]), { yawDeg: -90, pitchDeg: 0 });
  assert.deepEqual(aimOf([0, 0, -1]), { yawDeg: 0, pitchDeg: -90 });
  const back = aimOf(directionFromYawPitch(33.33, 12.34));
  assert.deepEqual(back, { yawDeg: 33.3, pitchDeg: 12.3 });
});

// ------------------------------------------------------------------------------------------------ keyboard nudges

test('nudges: arrows and Page Up/Down move 0.25 in (Shift 1 in) in the robot frame: +X forward, +Y left, +Z up', () => {
  assert.equal(NUDGE_STEP_IN, 0.25);
  assert.equal(NUDGE_FAST_IN, 1);
  assert.deepEqual(nudgeDelta('ArrowUp', false), [0.25, 0, 0]);
  assert.deepEqual(nudgeDelta('ArrowDown', false), [-0.25, 0, 0]);
  assert.deepEqual(nudgeDelta('ArrowLeft', false), [0, 0.25, 0]);
  assert.deepEqual(nudgeDelta('ArrowRight', false), [0, -0.25, 0]);
  assert.deepEqual(nudgeDelta('PageUp', false), [0, 0, 0.25]);
  assert.deepEqual(nudgeDelta('PageDown', false), [0, 0, -0.25]);
  assert.deepEqual(nudgeDelta('ArrowUp', true), [1, 0, 0]);
  assert.deepEqual(nudgeDelta('PageDown', true), [0, 0, -1]);
  for (const k of ['w', 'a', 'Enter', 'Home', 'End', ' ', 'Tab']) assert.equal(nudgeDelta(k, false), null, k);
  // the buttons: one per key, with its word and the key's name
  assert.deepEqual(NUDGES.map((n) => [n.key, n.word, n.keyName]), [
    ['ArrowUp', 'Forward', 'Up arrow'],
    ['ArrowDown', 'Back', 'Down arrow'],
    ['ArrowLeft', 'Left', 'Left arrow'],
    ['ArrowRight', 'Right', 'Right arrow'],
    ['PageUp', 'Up', 'Page up'],
    ['PageDown', 'Down', 'Page down'],
  ]);
});

test('nudged: steps add up without float noise (0.001 in)', () => {
  let p = { xIn: 0.1, yIn: -0.2, zIn: 5.84 };
  p = nudged(p, nudgeDelta('ArrowUp', false));
  assert.deepEqual(p, { xIn: 0.35, yIn: -0.2, zIn: 5.84 });
  for (let i = 0; i < 7; i++) p = nudged(p, nudgeDelta('ArrowLeft', false));
  assert.deepEqual(p, { xIn: 0.35, yIn: 1.55, zIn: 5.84 });
  p = nudged(p, nudgeDelta('PageDown', true));
  assert.deepEqual(p, { xIn: 0.35, yIn: 1.55, zIn: 4.84 });
  assert.equal(round3(-0.0001), 0);
  assert.ok(Object.is(round3(-0.0001), 0), 'no -0');
  assert.deepEqual(round3Vec([1.23456, -2.0004, 3]), [1.235, -2, 3]);
});

// ------------------------------------------------------------------------------------------------ frames and the three.js picker

const SIZE = 141.24;

test('rayToRobot: a world ray through the robot matrix lands in robot inches with the robot frame signs', () => {
  const pose = { x: 30, y: 40, heading: Math.PI / 2 };
  const m = poseMatrix('pedro', SIZE, pose);
  // a world point straight above the robot point (5 forward, 2 left), looking down
  const top = transformPoint(m, [5, 2, 20]);
  const bottom = transformPoint(m, [5, 2, 0]);
  const r = rayToRobot(m, top, [bottom[0] - top[0], bottom[1] - top[1], bottom[2] - top[2]]);
  nearVec(r.origin, [5, 2, 20], 1e-9);
  const len = Math.hypot(...r.dir);
  nearVec(r.dir.map((v) => v / len), [0, 0, -1], 1e-12);
  assert.equal(rayToRobot(new Array(16).fill(0), [0, 0, 0], [1, 0, 0]), null, 'no inverse');
});

/** A robot root placed at a pose with a box mesh in robot inches (the box robot's shape), and a camera above it. */
function scene() {
  const root = new Group();
  root.matrixAutoUpdate = false;
  root.matrix.fromArray(poseMatrix('pedro', SIZE, { x: 70, y: 70, heading: 0 }));
  const body = new Mesh(new BoxGeometry(18, 16, 5.5), new MeshBasicMaterial());
  body.position.set(0, 0, 3.25); // top at 6 in
  root.add(body);
  const arm = new Mesh(new BoxGeometry(2, 2, 2), new MeshBasicMaterial());
  arm.position.set(0, 0, 10); // above the body; hidden in one test
  root.add(arm);
  const camera = new PerspectiveCamera(50, 1, 0.01, 100);
  const above = transformPoint(root.matrix.elements, [0, 0, 60]);
  camera.position.set(above[0], above[1], above[2]);
  const target = transformPoint(root.matrix.elements, [0, 0, 0]);
  camera.up.set(1, 0, 0);
  camera.lookAt(target[0], target[1], target[2]);
  camera.updateMatrixWorld(true);
  return { root, camera, arm, body };
}

test('ModelPicker: hits the robot in robot inches with its triangle, skips hidden parts, and misses off the robot', () => {
  const { root, camera, arm } = scene();
  const picker = new ModelPicker();
  const hit = picker.pick(root, camera, 0, 0);
  assert.ok(hit, 'the middle of the view is the robot');
  nearVec(hit.point, [0, 0, 11], 1e-4, 'the top of the arm, straight below the camera');
  for (const v of hit.triangle) near(v[2], 11, 1e-4, 'its triangle is the arm top');
  arm.visible = false;
  const body = picker.pick(root, camera, 0, 0);
  nearVec(body.point, [0, 0, 6], 1e-4, 'the hidden arm is skipped: the body top');
  assert.ok(distanceToPlane(body.point, body.triangle) < 1e-4);
  // snapping a hit near the middle of the body top: a face center, an edge midpoint, or a vertex of its triangle
  const snapped = placeFromHit(body, true);
  assert.ok(snapped.snap);
  near(snapped.point[2], 6, 1e-4);
  assert.equal(picker.pick(root, camera, 0.95, 0.95), null, 'a corner of the view is the floor, not the robot');
  // the robot-frame ray points down (-Z) through the middle
  const ray = picker.robotRay(root, camera, 0, 0);
  const len = Math.hypot(...ray.dir);
  nearVec(ray.dir.map((v) => v / len), [0, 0, -1], 1e-6);
  nearVec(ray.origin.slice(0, 2), [0, 0], 1e-4);
});

// ------------------------------------------------------------------------------------------------ the store and the wiring

test('poiStore: the place state is additive (setPlace, placeTargetId), and a drag of edits is one undo step', async () => {
  const S = await import('../../src/field/3d/poiStore.ts');
  const st = S.usePoiStore;
  assert.deepEqual(st.getState().place, { on: false, id: null, snap: false, note: '' });
  assert.deepEqual(S.POI_PLACE_OFF, { on: false, id: null, snap: false, note: '' });
  st.getState().loadModel({ kind: 'box', name: '' }, '');
  const a = st.getState().add('camera');
  const b = st.getState().add('intake');
  assert.equal(S.placeTargetId(st.getState()), a.id, 'none chosen: the first point');
  st.getState().setPlace({ on: true, id: b.id });
  assert.equal(S.placeTargetId(st.getState()), b.id);
  st.getState().setPlace({ id: 'gone' });
  assert.equal(S.placeTargetId(st.getState()), a.id, 'a point no longer in the list: the first');
  const before = st.getState().place;
  st.getState().setPlace({ on: true });
  assert.equal(st.getState().place, before, 'no change, no new state');
  // a drag: three edits with one coalesce key are one undo step
  const undoBefore = st.getState().past.length;
  for (const x of [1, 2, 3]) assert.ok(st.getState().edit(a.id, { xIn: x, yIn: 0, zIn: 4 }, 'place:1').ok);
  assert.equal(st.getState().past.length, undoBefore + 1);
  assert.ok(st.getState().undo());
  assert.equal(st.getState().pois.find((p) => p.id === a.id).xIn, 0);
  st.getState().setPlace({ on: false });
  assert.equal(S.placeTargetId({ pois: [], place: { id: null } }), null);
});

test('the view: pois layer from poiObjects, POIs from usePoiStore, picking only while placing, capture phase', () => {
  const view = ['Field3dView.tsx', 'Field3dScene.ts', 'field3dStates.ts'].map((f) => read(`src/pages/field3d/${f}`)).join('\n');
  assert.match(view, /this\.registry\.register\(\s*'pois',\s*createPoiLayer<Field3dCtx>\(/);
  assert.match(view, /usePoiStore\.subscribe\(/);
  assert.match(view, /if \(this\.page\) usePoiStore\.getState\(\)\.loadModel\(ref, fileName, pois\);/, 'the sidecar seeds the store');
  assert.match(view, /if \(this\.page\) this\.listenPlace\(canvas\);/);
  assert.match(view, /addEventListener\(type, fn, \{ capture: true \}\)/);
  assert.match(view, /if \(this\.disposed \|\| !this\.placeOn \|\| this\.drag \|\| e\.button !== 0/, 'only a left press while placing, one pointer at a time');
  assert.match(view, /const placing = on && !!target;/, 'the crosshair and the placing name only while there is a point to place');
  assert.match(view, /pois: \(\) => this\.pois,/, 'the Robot camera view still reads the POIs');
  assert.match(view, /new Field3dScene\([^]*?\{ page: true \}\);/, 'only the page places points');
  assert.match(view, /addField3dAuditStates\('s18-place', placeAuditStates\(/);
  for (const n of ['on', 'selected point and its ray', 'camera view cone', 'snap marker', 'off']) assert.ok(view.includes(`'Place on the model: ${n}'`), n);
  // the widget's scene is the same class without the page flag
  const widget = read('src/widgets/special/Field3dWidget.tsx');
  assert.doesNotMatch(widget, /page: true/);
  const panel = read('src/pages/field3d/PoiPanel.tsx');
  assert.match(panel, /Place on the model/);
  assert.match(panel, /aria-pressed=\{place\.on\}/);
  assert.match(panel, /aria-keyshortcuts=\{n\.key\}/);
  assert.match(panel, /POI_TEXT\.frame/);
});
