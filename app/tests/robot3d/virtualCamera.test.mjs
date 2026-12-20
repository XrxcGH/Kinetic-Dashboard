// Item 8 S21 (Camera view: the virtual camera and the feed overlay): field/3d/virtualCamera.ts. The view's projection
// matrix, made from a camera point's field of view and resolution, and its world matrix put every field point on the
// pixel field/cameraModel.ts gives (also through a real three.js camera, after three's own matrix update), with an
// off-center principal point, unequal focal lengths, pitch, and a camera rolled 180 degrees. The outlines over the feed:
// which tags and edges show, the near-plane cut, and the tiles left out. Plus the wiring: the one panels.ts line, the
// gated audit states with the demo robot's camera point, the picture that takes no pointer, and the panel's stylesheet.
// Synthetic cameras and primitives only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PerspectiveCamera, Vector3 } from 'three';
import {
  applyVirtualCamera, cameraWorldMatrix, fieldOutlineEdges, OUTLINE_NEAR_IN, overlayMarks, projectionFromIntrinsics, virtualCameraMatrices, worldToPixel,
} from '../../src/field/3d/virtualCamera.ts';
import { cameraAxes, cameraPoseFromPose3, intrinsicsFromCameraSpec, intrinsicsFromFov, projectFieldPoint, projectTagCorners } from '../../src/field/cameraModel.ts';
import { cameraAtPose } from '../../src/field/3d/cameraCheck.ts';
import { pedroToWorld } from '../../src/field/3d/sceneFrame.ts';
import { parseRobot3d } from '../../shared/robot3d.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8').replace(/\r\n/g, '\n');
const D = Math.PI / 180;
const S = 141.348;

/** A camera: pose in pedro inches and degrees, intrinsics as given. */
function camera(pose, intrinsics) {
  return { pose: cameraPoseFromPose3({ rollDeg: 0, ...pose }), intrinsics };
}

const LL = intrinsicsFromCameraSpec({ hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480] });
const CAMERAS = {
  level: camera({ xIn: 70, yIn: 20, zIn: 10, yawDeg: 90, pitchDeg: 0 }, LL),
  pitched: camera({ xIn: 30, yIn: 70, zIn: 12, yawDeg: -20, pitchDeg: 25 }, LL),
  rolled: camera({ xIn: 70, yIn: 110, zIn: 12, yawDeg: -90, pitchDeg: 30, rollDeg: 180 }, LL),
  // a principal point off the center and unequal focal lengths (a calibrated camera)
  offCenter: camera({ xIn: 10, yIn: 10, zIn: 8, yawDeg: 45, pitchDeg: -5, rollDeg: 7 }, { fx: 520, fy: 500, cx: 300, cy: 260, widthPx: 640, heightPx: 480 }),
};

/** Field points (pedro inches) spread in front of a camera: a grid in its image at several distances. */
function pointsInFront(cam) {
  const out = [];
  const { forward, left, up } = cameraAxes(cam.pose);
  for (const d of [12, 40, 90]) {
    for (const a of [-0.3, 0, 0.3]) {
      for (const b of [-0.2, 0, 0.25]) {
        out.push([0, 1, 2].map((i) => [cam.pose.x, cam.pose.y, cam.pose.z][i] + forward[i] * d + left[i] * a * d + up[i] * b * d));
      }
    }
  }
  return out;
}

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('the projection matrix from the field of view and the world matrix give cameraModel.ts pixels', () => {
  for (const [name, cam] of Object.entries(CAMERAS)) {
    const m = virtualCameraMatrices(cam, S);
    for (const p of pointsInFront(cam)) {
      const want = projectFieldPoint(cam, p);
      assert.ok(want, `${name}: the point is in front`);
      const got = worldToPixel(m, cam.intrinsics, pedroToWorld(S, p));
      assert.ok(got, `${name}: the point is in front of the virtual camera too`);
      close(got.px, want.px, 1e-6, `${name} px`);
      close(got.py, want.py, 1e-6, `${name} py`);
    }
  }
});

test('the world matrix is a rotation (orthonormal, right-handed) with the camera at its position', () => {
  for (const [name, cam] of Object.entries(CAMERAS)) {
    const m = cameraWorldMatrix(cam, S);
    const col = (c) => [m[c], m[c + 1], m[c + 2]];
    const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const [r, u, b] = [col(0), col(4), col(8)];
    for (const [x, y, want] of [[r, r, 1], [u, u, 1], [b, b, 1], [r, u, 0], [r, b, 0], [u, b, 0]]) close(dot(x, y), want, 1e-12, `${name} axes`);
    const cross = [r[1] * u[2] - r[2] * u[1], r[2] * u[0] - r[0] * u[2], r[0] * u[1] - r[1] * u[0]];
    close(dot(cross, b), 1, 1e-12, `${name}: right x up = back`);
    const at = pedroToWorld(S, [cam.pose.x, cam.pose.y, cam.pose.z]);
    for (let i = 0; i < 3; i++) close(m[12 + i], at[i], 1e-12, `${name} position`);
    // the forward axis (-back) is cameraModel.ts's, in world terms
    const f = cameraAxes(cam.pose).forward;
    const fw = [f[0], f[2], -f[1]];
    for (let i = 0; i < 3; i++) close(-b[i], fw[i], 1e-12, `${name} forward`);
  }
});

test('a point behind the camera has no pixel', () => {
  const cam = CAMERAS.level;
  const m = virtualCameraMatrices(cam, S);
  const behind = [cam.pose.x, cam.pose.y - 20, cam.pose.z]; // yaw 90: the camera looks along pedro +y
  assert.equal(projectFieldPoint(cam, behind), null);
  assert.equal(worldToPixel(m, cam.intrinsics, pedroToWorld(S, behind)), null);
});

test('the projection matrix: a centered pinhole is the symmetric frustum of its fields of view', () => {
  const k = intrinsicsFromFov(60 * D, 45 * D, 800, 600);
  const P = projectionFromIntrinsics(k, 0.05, 100);
  close(P[0], 1 / Math.tan(30 * D), 1e-12, 'x scale');
  close(P[5], 1 / Math.tan(22.5 * D), 1e-12, 'y scale');
  assert.equal(P[8], 0, 'no x shift at the center');
  assert.equal(P[9], 0, 'no y shift at the center');
  assert.equal(P[11], -1);
  assert.equal(P[15], 0);
});

test('through a real three.js camera, after three updates its own matrices as a render does', () => {
  for (const [name, cam] of Object.entries(CAMERAS)) {
    const three = new PerspectiveCamera(50, 1, 0.05, 100);
    applyVirtualCamera(three, virtualCameraMatrices(cam, S));
    three.updateMatrixWorld(true); // what WebGLRenderer.render does for a camera with no parent
    const k = cam.intrinsics;
    for (const p of pointsInFront(cam)) {
      const want = projectFieldPoint(cam, p);
      const v = new Vector3(...pedroToWorld(S, p)).project(three);
      close(((v.x + 1) / 2) * k.widthPx, want.px, 1e-4, `${name} px`);
      close(((1 - v.y) / 2) * k.heightPx, want.py, 1e-4, `${name} py`);
      assert.ok(v.z > -1 && v.z < 1, `${name}: inside the depth range`);
    }
  }
});

test('the demo robot camera point at a robot pose: the virtual camera and the Camera check use the same camera', () => {
  const demo = parseRobot3d(JSON.parse(read('src/assets/robot3d/demo-robot3d.json'))).value;
  const poi = demo.pois.find((p) => p.type === 'camera');
  assert.ok(poi, 'the demo robot has a camera point');
  const cam = cameraAtPose(poi, { x: 60, y: 40, headingRad: 0.4, frame: 'pedro' }, S);
  const m = virtualCameraMatrices(cam, S);
  for (const p of pointsInFront(cam)) {
    const want = projectFieldPoint(cam, p);
    const got = worldToPixel(m, cam.intrinsics, pedroToWorld(S, p));
    close(got.px, want.px, 1e-6, 'px');
    close(got.py, want.py, 1e-6, 'py');
  }
});

// ------------------------------------------------------------------------------------------------ outlines

const box = (part, min, max) => ({ id: `${part}.x`, part, material: 'structure', alliance: null, source: '', kind: 'box', min, max });

test('outline edges: every box and prism but the tiles; twelve per box, three per prism side', () => {
  const prims = [
    box('tile', [0, 0, -1], [S, S, 0]),
    box('wall', [0, 0, 0], [S, 1, 12]),
    { id: 'p', part: 'hive', material: 'structure', alliance: null, source: '', kind: 'prism', points: [[0, 0], [10, 0], [0, 10]], z0: 0, z1: 5 },
    { id: 't', part: 'tag', material: 'tag', alliance: null, source: '', kind: 'tag', tagId: 1, cell: '', center: [1, 1, 1], normal: [0, 1, 0], widthAxis: [1, 0, 0], sizeIn: 4, note: '' },
  ];
  const edges = fieldOutlineEdges(prims);
  assert.equal(edges.length, 12 + 9);
  for (const [a, b] of edges) assert.ok(!(a[2] === -1 || b[2] === -1), 'no tile edge');
  // every box edge runs along one axis
  for (const [a, b] of edges.slice(0, 12)) assert.equal([0, 1, 2].filter((i) => a[i] !== b[i]).length, 1);
});

/** A camera 40 in in front of a tag on the far side, looking at it head-on. */
function tagScene() {
  const cam = camera({ xIn: 70, yIn: 60, zIn: 6, yawDeg: 90, pitchDeg: 0 }, LL);
  const tag = { id: 7, name: 'Tag 7', center: [70, 100, 6], normal: [0, -1, 0], widthAxis: [1, 0, 0], sizeIn: 4, source: 'field' };
  return { cam, tag };
}

test('outline tags: in front and facing the camera, with the cameraModel.ts corners and the readable flag', () => {
  const { cam, tag } = tagScene();
  const marks = overlayMarks(cam, [tag], []);
  assert.equal(marks.tags.length, 1);
  const t = marks.tags[0];
  assert.equal(t.id, 7);
  assert.equal(t.readable, true);
  const want = projectTagCorners(cam, tag, tag.sizeIn);
  t.corners.forEach((c, i) => {
    close(c.px, want[i].px, 0.05, `corner ${i} px`);
    close(c.py, want[i].py, 0.05, `corner ${i} py`);
  });
  close(t.center.px, 320, 0.05, 'centered');
  close(t.center.py, 240, 0.05, 'centered');
  // the same tag turned away from the camera, and one behind it, are not outlined
  assert.equal(overlayMarks(cam, [{ ...tag, normal: [0, 1, 0], widthAxis: [-1, 0, 0] }], []).tags.length, 0);
  assert.equal(overlayMarks(cam, [{ ...tag, center: [70, 30, 6], normal: [0, 1, 0], widthAxis: [-1, 0, 0] }], []).tags.length, 0);
  // seen steeply (70 degrees off its face) it is outlined but not readable (the Camera check's edge-on limit)
  const steep = { ...tag, normal: [Math.sin(70 * D), -Math.cos(70 * D), 0], widthAxis: [-Math.cos(70 * D), -Math.sin(70 * D), 0] };
  const m2 = overlayMarks(cam, [steep], []);
  assert.equal(m2.tags.length, 1);
  assert.equal(m2.tags[0].readable, false);
  // far outside the image: not outlined
  assert.equal(overlayMarks(cam, [{ ...tag, center: [140, 61, 6] }], []).tags.length, 0);
});

test('outline edges: cut at the near plane, and left out when nothing of them is in the image', () => {
  const { cam } = tagScene();
  // from beside the camera (behind its near plane) to 40 in ahead: cut, so the drawn end is the near-plane point
  const cut = overlayMarks(cam, [], [[[70, 50, 2], [70, 100, 2]]]);
  assert.equal(cut.lines.length, 1);
  const [x1, y1, x2, y2] = cut.lines[0];
  const near = projectFieldPoint(cam, [70, 60 + OUTLINE_NEAR_IN, 2]);
  const far = projectFieldPoint(cam, [70, 100, 2]);
  close(x1, near.px, 0.05, 'near x');
  close(y1, near.py, 0.05, 'near y');
  close(x2, far.px, 0.05, 'far x');
  close(y2, far.py, 0.05, 'far y');
  // wholly behind the camera, and wholly to its left: nothing
  assert.equal(overlayMarks(cam, [], [[[60, 40, 2], [80, 40, 2]]]).lines.length, 0);
  assert.equal(overlayMarks(cam, [], [[[20, 100, 2], [20, 120, 2]]]).lines.length, 0);
  // across the whole image: kept (the drawing clips it)
  assert.equal(overlayMarks(cam, [], [[[0, 100, 2], [140, 100, 2]]]).lines.length, 1);
});

// ------------------------------------------------------------------------------------------------ wiring

test('the panel: one panels.ts line last, gated audit states with the demo camera point, a picture that takes no pointer, its own stylesheet', () => {
  const panels = read('src/pages/field3d/panels.ts');
  assert.match(panels, /^import VirtualCameraView from '\.\/VirtualCameraView';$/m);
  const entries = panels.match(/^ {2}\{ id: '[^']+'.*\},$/gm);
  assert.equal(entries.at(-1), "  { id: 'advantageScope', title: 'AdvantageScope', icon: 'folder', component: AdvantageScopePanel },");
  assert.equal(entries.filter((e) => e.includes('VirtualCameraView')).length, 1);
  assert.match(read('src/components/icons.tsx'), /^ {2}video: \(/m, 'the icon exists');
  const panel = read('src/pages/field3d/VirtualCameraView.tsx');
  assert.match(panel, /if \(!started \|\| !canvasAuditOn\(\)\) return;/);
  assert.match(panel, /addField3dAuditStates\('s21-camera-view', states\)/);
  for (const n of ['no camera point', 'view', 'no camera feed', 'overlay']) assert.ok(panel.includes(`'Camera view: ${n}'`), n);
  const audit = panel.slice(panel.indexOf('function auditCamera'));
  assert.doesNotMatch(audit, /usePoiStore|\.edit\(|\.add\(|writeJSON/, 'the audit states change no saved point');
  assert.match(audit, /parseRobot3d\(demoSidecar\)/, 'the demo robot camera point is the one source');
  assert.match(panel, /import '\.\/virtualCamera\.css';/);
  // the same camera as the Camera check, written into the view each frame, with only the Field layer shown
  assert.match(panel, /cameraAtPose\(poi, pose, S\)/);
  assert.match(panel, /cameraPoiNow\(/);
  assert.match(panel, /applyVirtualCamera\(cam, virtualCameraMatrices\(model, S\)\)/);
  assert.match(panel, /field: true,\n {2}robot: false,/);
  // the stream the Camera widget would show
  assert.match(panel, /useRobotCameras\(/);
  assert.match(panel, /cameraCandidates\(cameras, poiName\)/);
  assert.match(panel, /robotFiles\(\)\.cameraProxy\(cam\.url\)/);
  assert.match(panel, /robotRequestsBlocked/, 'no stream in competition mode');
  const css = read('src/pages/field3d/virtualCamera.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.vc-canvas \{\n {2}pointer-events: none;\n\}/);
  assert.match(panel, /canvas\.setAttribute\('tabindex', '-1'\)/);
  for (const c of ['.vc-feed[hidden]', '.vc-view[hidden]', '.vc-marks[hidden]']) assert.ok(css.includes(c), `${c} hides`);
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'theme tokens only');
});
