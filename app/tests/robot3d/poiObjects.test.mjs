// The points of interest in the 3D field (item 8 plan S18): app/src/field/3d/poiObjects.ts, the builder of the reserved
// 'pois' layer. Marker, ray, and camera view cone geometry from a POI (yaw, pitch, roll, and an explicit direction),
// hidden POIs skipped, the DOM labels through the robot matrix (C14: no WebGL text), the label ink in the light and dark
// themes with the real field/fieldView.ts readableInk (taken from the file's text, the poiStore.test.mjs way), a marker
// shape per type, and the LayerImpl in a LayerRegistry (built, kept current, freed). Synthetic POIs and the demo robot's
// robot3d.json only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Group } from 'three';
import {
  POI_CAMERA_RAY_IN, POI_FRUSTUM_DEPTH_IN, POI_LABEL_LIFT_IN, POI_LABEL_PRIO, POI_RAY_IN, createPoiLayer, frustumSegments, gizmoTip, markerGeometry, poiFrustum,
  poiLabels, poiLayerLabels, poiMarkerSpecs, poiRay, snapLabelText,
} from '../../src/field/3d/poiObjects.ts';
import { poiLabelInks } from '../../src/field/3d/poiStore.ts';
import { GIZMO_LENGTH_IN } from '../../src/field/3d/picking.ts';
import { LayerRegistry } from '../../src/field/3d/layers.ts';
import { poseMatrix, transformPoint } from '../../src/field/3d/sceneFrame.ts';
import { POI_TYPES, cameraFromPreset, LIMELIGHT_3A, newPoi, parseRobot3d } from '../../shared/robot3d.ts';

const here = dirname(fileURLToPath(import.meta.url));
const APP = join(here, '..', '..');
const read = (rel) => readFileSync(join(APP, rel), 'utf8').replace(/\r\n/g, '\n');
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
const nearVec = (a, b, tol = 1e-9, msg = '') => {
  assert.equal(a.length, b.length, `${msg} length`);
  for (let i = 0; i < a.length; i++) near(a[i], b[i], tol, `${msg}[${i}]`);
};
const DEG = Math.PI / 180;

function poi(type, over = {}) {
  return { ...newPoi(`${type}-1`, type), ...over };
}

// ------------------------------------------------------------------------------------------------ rays

test('ray: along yaw and pitch (+X forward, yaw left, pitch up), and along an explicit direction when set', () => {
  const r = poiRay(poi('intake', { xIn: 8, yIn: 0, zIn: 1.25 }), 6);
  nearVec(r.origin, [8, 0, 1.25]);
  nearVec(r.direction, [1, 0, 0]);
  nearVec(r.end, [14, 0, 1.25]);
  const left = poiRay(poi('sensor', { yawDeg: 90 }), 4);
  nearVec(left.end, [0, 4, 0]);
  const up = poiRay(poi('shooterExit', { pitchDeg: 30 }), 10);
  nearVec(up.end, [10 * Math.cos(30 * DEG), 0, 10 * Math.sin(30 * DEG)]);
  // an explicit direction wins over yaw and pitch (and is made a unit vector)
  const d = poiRay(poi('custom', { yawDeg: 90, direction: [0, 0, -3] }), 5);
  nearVec(d.direction, [0, 0, -1]);
  nearVec(d.end, [0, 0, -5]);
  // the arrow's handle sits at the tip of an 8 in arrow
  nearVec(gizmoTip(poi('custom', { xIn: 1, yIn: 2, zIn: 3, yawDeg: 180 })), [1 - GIZMO_LENGTH_IN, 2, 3], 1e-12);
});

// ------------------------------------------------------------------------------------------------ view cones

test('frustum: a level camera looking forward has corners at the FOV half-angles (left is +Y, up is +Z)', () => {
  const cam = poi('camera', { xIn: 2, yIn: 1, zIn: 5, camera: { hfovDeg: 90, vfovDeg: 60, resolution: [640, 480] } });
  const f = poiFrustum(cam, 10);
  nearVec(f.apex, [2, 1, 5]);
  const h = 10; // tan 45
  const v = 10 * Math.tan(30 * DEG);
  nearVec(f.corners[0], [12, 1 + h, 5 + v], 1e-9, 'top left');
  nearVec(f.corners[1], [12, 1 - h, 5 + v], 1e-9, 'top right');
  nearVec(f.corners[2], [12, 1 - h, 5 - v], 1e-9, 'bottom right');
  nearVec(f.corners[3], [12, 1 + h, 5 - v], 1e-9, 'bottom left');
  nearVec(f.center, [12, 1, 5]);
  assert.equal(f.depthIn, 10);
  assert.deepEqual(f.resolution, [640, 480]);
  // the far rectangle's aspect is the FOVs'
  near(Math.hypot(...f.corners[0].map((x, i) => x - f.corners[1][i])) / Math.hypot(...f.corners[1].map((x, i) => x - f.corners[2][i])), Math.tan(45 * DEG) / Math.tan(30 * DEG));
});

test('frustum: pitch tilts the axis up, yaw turns it left, roll turns the rectangle about the axis', () => {
  const base = { camera: cameraFromPreset(LIMELIGHT_3A) };
  const pitched = poiFrustum(poi('camera', { ...base, pitchDeg: 15 }), 24);
  nearVec(pitched.center, [24 * Math.cos(15 * DEG), 0, 24 * Math.sin(15 * DEG)]);
  // every corner is the same distance from the apex, and the top corners are higher than the bottom ones
  const lens = pitched.corners.map((c) => Math.hypot(...c));
  for (const l of lens) near(l, lens[0], 1e-9);
  assert.ok(pitched.corners[0][2] > pitched.corners[3][2]);
  const yawed = poiFrustum(poi('camera', { ...base, yawDeg: 90 }), 24);
  nearVec(yawed.center, [0, 24, 0], 1e-9);
  // rolled 90 degrees: the wide side of the rectangle stands up
  const rolled = poiFrustum(poi('camera', { ...base, rollDeg: 90 }), 24);
  const width = (f) => Math.hypot(...f.corners[0].map((x, i) => x - f.corners[1][i]));
  const height = (f) => Math.hypot(...f.corners[1].map((x, i) => x - f.corners[2][i]));
  near(width(rolled), width(pitched), 1e-9);
  near(height(rolled), height(pitched), 1e-9);
  near(rolled.corners[0][1] - rolled.corners[1][1], 0, 1e-9, 'the top edge is vertical in y');
  // an explicit direction sets the axis
  const aimed = poiFrustum(poi('camera', { ...base, direction: [0, 0, 1] }), 10);
  nearVec(aimed.center, [0, 0, 10], 1e-9);
  // no camera fields, no cone
  assert.equal(poiFrustum(poi('intake')), null);
});

test('frustum segments: four edges from the apex and the far rectangle (8 segments)', () => {
  const f = poiFrustum(poi('camera', { camera: cameraFromPreset(LIMELIGHT_3A) }), 10);
  const seg = frustumSegments(f);
  assert.equal(seg.length, 8 * 6);
  nearVec(seg.slice(0, 3), f.apex);
  nearVec(seg.slice(3, 6), f.corners[0]);
  nearVec(seg.slice(24, 27), f.corners[0]);
  nearVec(seg.slice(27, 30), f.corners[1]);
});

// ------------------------------------------------------------------------------------------------ marker specs and labels

const DEMO = parseRobot3d(JSON.parse(read('src/assets/robot3d/demo-robot3d.json'))).value;

test('markers: one per visible POI in its color, hidden ones skipped, a view cone only for a camera', () => {
  const pois = [
    poi('camera', { id: 'cam', name: 'Front camera', camera: cameraFromPreset(LIMELIGHT_3A) }),
    poi('intake', { id: 'in', name: 'Intake', visible: false }),
    poi('shooterExit', { id: 'out', name: 'Shooter exit', label: 'Exit', color: '#eb5757' }),
  ];
  const specs = poiMarkerSpecs(pois);
  assert.deepEqual(specs.map((s) => s.id), ['cam', 'out'], 'the hidden intake is skipped');
  assert.ok(specs[0].frustum);
  assert.equal(specs[0].frustum.depthIn, POI_FRUSTUM_DEPTH_IN);
  near(Math.hypot(...specs[0].ray.end.map((v, i) => v - specs[0].ray.origin[i])), POI_CAMERA_RAY_IN, 1e-9, 'a camera ray is its optical axis');
  assert.equal(specs[1].frustum, null);
  assert.equal(specs[1].text, 'Exit', 'the label text, else the name');
  assert.equal(specs[1].color, '#eb5757');
  near(Math.hypot(...specs[1].ray.end.map((v, i) => v - specs[1].ray.origin[i])), POI_RAY_IN);
  assert.ok(specs.every((s) => !s.selected));
  // the point being placed: selected, with a ray at least as long as the direction arrow
  const sel = poiMarkerSpecs(pois, 'out');
  assert.equal(sel[1].selected, true);
  near(Math.hypot(...sel[1].ray.end.map((v, i) => v - sel[1].ray.origin[i])), GIZMO_LENGTH_IN);
  // a hidden point is never drawn, selected or not
  assert.deepEqual(poiMarkerSpecs(pois, 'in').map((s) => s.id), ['cam', 'out']);
  // the demo robot: four points, the camera one with a cone
  const demo = poiMarkerSpecs(DEMO.pois);
  assert.equal(demo.length, DEMO.pois.filter((p) => p.visible).length);
  assert.equal(demo.filter((s) => s.frustum).length, 1);
});

test('labels: DOM labels above each marker in world meters through the robot matrix; the snap marker says what it snapped to', () => {
  const S = 141.24;
  const m = poseMatrix('pedro', S, { x: 30, y: 50, heading: Math.PI / 4 });
  const pois = [poi('camera', { id: 'cam', xIn: 7, yIn: -1, zIn: 6, camera: cameraFromPreset(LIMELIGHT_3A) }), poi('wheel', { id: 'w', name: 'Left wheel', yIn: 7 })];
  const specs = poiMarkerSpecs(pois, 'w');
  const labels = poiLabels(specs, m, { point: [1, 2, 3], kind: 'edgeMidpoint' }, '#123456');
  assert.equal(labels.length, 3);
  assert.equal(labels[0].kind, 'poi');
  assert.equal(labels[0].text, 'Camera');
  nearVec(labels[0].at, transformPoint(m, [7, -1, 6 + POI_LABEL_LIFT_IN]), 1e-12);
  assert.equal(labels[0].prio, POI_LABEL_PRIO.poi);
  assert.equal(labels[1].text, 'Left wheel');
  assert.equal(labels[1].keep, undefined, 'a POI label is dropped, never forced over another, when no spot is free');
  assert.equal(labels[1].prio, POI_LABEL_PRIO.selected);
  assert.deepEqual({ ...labels[2], at: null }, { id: 'poi:snap', kind: 'poiSnap', text: 'Snap: edge midpoint', at: null, color: '#123456', prio: POI_LABEL_PRIO.snap });
  nearVec(labels[2].at, transformPoint(m, [1, 2, 3]), 1e-12);
  // a plain hit (no snap) has no snap label
  assert.equal(poiLabels(specs, m, { point: [1, 2, 3], kind: null }).length, 2);
  assert.equal(snapLabelText(null), '');
  assert.equal(snapLabelText('vertex'), 'Snap: vertex');
  assert.equal(snapLabelText('faceCenter'), 'Snap: face center');
});

const VIEW = read('src/field/fieldView.ts');
function loadReadableInk() {
  const a = VIEW.indexOf('export function rgbOf(');
  const b = VIEW.indexOf('// ----', a);
  assert.ok(a >= 0 && b > a, 'fieldView.ts has rgbOf and readableInk');
  const js = stripTypeScriptTypes(VIEW.slice(a, b)).replace(/^export /gm, '');
  return new Function(`${js}\nreturn readableInk;`)();
}

test('label ink: every marker label reads at 4.5:1 in the light and dark themes (the demo robot, every type color, and extremes)', () => {
  const readableInk = loadReadableInk();
  const colors = new Set([...DEMO.pois.map((p) => p.color), ...POI_TYPES.map((t) => newPoi('x', t).color), '#ffffff', '#000000', '#f2c94c', '#1d2b6b']);
  for (const color of colors) {
    const inks = poiLabelInks(color, readableInk);
    for (const theme of ['light', 'dark']) {
      assert.ok(inks[theme].ok, `${color} in the ${theme} theme: ${inks[theme].ratio.toFixed(2)}:1`);
      assert.ok(inks[theme].ratio >= 4.5 - 1e-9);
    }
  }
});

test('marker shapes: one per type, so the type never rests on color alone', () => {
  // the shape, and for the two cones which way they point (an intake points down, a shooter exit up)
  const meanZ = (g) => {
    const p = g.getAttribute('position');
    let z = 0;
    for (let i = 0; i < p.count; i++) z += p.getZ(i);
    return z / p.count;
  };
  const kinds = POI_TYPES.map((t) => {
    const g = markerGeometry(t);
    return `${g.type}:${Math.sign(Math.round(meanZ(g) * 1000))}`;
  });
  assert.equal(new Set(kinds).size, POI_TYPES.length, kinds.join(', '));
  const cone = (t) => markerGeometry(t);
  assert.ok(meanZ(cone('intake')) > 0, 'an intake cone points down: its wide base is on top');
  assert.ok(meanZ(cone('shooterExit')) < 0, 'a shooter exit cone points up');
  // about the marker size across, centered on the point
  for (const t of POI_TYPES) {
    const g = markerGeometry(t, 2);
    g.computeBoundingBox();
    const size = g.boundingBox.max.clone().sub(g.boundingBox.min);
    assert.ok(Math.max(size.x, size.y, size.z) <= 2.8 && Math.max(size.x, size.y, size.z) >= 1, `${t}: ${size.toArray().join(', ')}`);
    const c = g.boundingBox.max.clone().add(g.boundingBox.min).multiplyScalar(0.5);
    assert.ok(c.length() < 0.6, `${t} is centered`);
    g.dispose();
  }
});

// ------------------------------------------------------------------------------------------------ the layer

test('the pois layer: built in the robot frame, kept current, skips hidden points, draws the arrow, cone, and snap marker, and frees', () => {
  let pois = [poi('camera', { id: 'cam', camera: cameraFromPreset(LIMELIGHT_3A) }), poi('intake', { id: 'in', visible: false }), poi('wheel', { id: 'w' })];
  let matrix = poseMatrix('pedro', 141.24, { x: 70, y: 70, heading: 0 });
  let selected = null;
  let snap = null;
  const impl = createPoiLayer({
    pois: () => pois,
    robotMatrix: () => matrix,
    selectedId: () => selected,
    snap: () => snap,
    colors: () => ({ highlight: '#1e1530', snap: '#6b3fd4' }),
  });
  const reg = new LayerRegistry({}, { impls: { pois: impl } });
  const g = reg.object('pois');
  assert.ok(g instanceof Group);
  assert.equal(g.name, 'field3d.pois');
  assert.equal(reg.update(), true, 'the first update draws');
  const names = () => g.children.map((c) => c.name);
  assert.ok(names().includes('poi.marker.cam') && names().includes('poi.frustum.cam') && names().includes('poi.ray.cam'));
  assert.ok(names().includes('poi.marker.w') && !names().includes('poi.frustum.w'));
  assert.ok(!names().some((n) => n.endsWith('.in')), 'the hidden intake is skipped');
  assert.ok(!names().includes('poi.snap') && !names().some((n) => n.startsWith('poi.handle')));
  nearVec(Array.from(g.matrix.elements), matrix, 1e-12, 'the group rides with the robot');
  assert.equal(poiLayerLabels(g).length, 2);
  assert.equal(reg.update(), false, 'nothing changed: no redraw');
  // the robot moves: only the matrix and the labels change
  const before = g.children[0];
  matrix = poseMatrix('pedro', 141.24, { x: 80, y: 70, heading: 1 });
  assert.equal(reg.update(), true);
  assert.equal(g.children[0], before, 'the markers are kept');
  nearVec(Array.from(g.matrix.elements), matrix, 1e-12);
  nearVec(poiLayerLabels(g)[0].at, transformPoint(matrix, [0, 0, POI_LABEL_LIFT_IN]), 1e-9);
  // the point being placed gets its ring and the arrow's handle; the snap marker gets its label
  selected = 'w';
  snap = { point: [1, 1, 6], kind: 'vertex' };
  assert.equal(reg.update(), true);
  assert.ok(names().includes('poi.ring.w') && names().includes('poi.handle.w') && names().includes('poi.snap'));
  assert.deepEqual(poiLayerLabels(g).map((l) => l.text), ['Camera', 'Wheel', 'Snap: vertex']);
  // an edit in the panel (a new list) redraws at once
  pois = pois.map((p) => (p.id === 'w' ? { ...p, visible: false } : p));
  assert.equal(reg.update(), true);
  assert.ok(!names().includes('poi.marker.w'));
  // no robot: nothing drawn, no labels
  matrix = null;
  assert.equal(reg.update(), true);
  assert.equal(g.children.length, 0);
  assert.deepEqual(poiLayerLabels(g), []);
  reg.dispose();
  assert.equal(reg.object('pois'), null);
  assert.deepEqual(poiLayerLabels(null), []);
});

test('no WebGL text: the layer has no text geometry, sprites, or canvas textures (C14)', () => {
  const src = read('src/field/3d/poiObjects.ts');
  assert.doesNotMatch(src, /TextGeometry|CanvasTexture|Sprite\b|document\./);
});
