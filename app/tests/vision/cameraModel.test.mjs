// Unit tests for txTyToPixel in field/cameraModel.ts, the Camera widget's tx/ty marker mapping (VISION-TOOLS-SPEC §4.2
// and §9 V9; item 7c plan S12). `linear` (the default until V2(g)'s bench part, 7c S2) must reproduce the marker's old
// formula exactly; `pinhole` must agree with predictTxTy(..., 'pinhole') through projectPoint on the shared fixture's
// cameras (tests/fixtures/camera/predicted-txty.json, read-only here); tag-corner projection stays as it was.
// The "within 2 px of the sim's fake stream" acceptance needs the simulated tag quads and is checked by 7c S16 (W10).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as routePlan from '../../src/field/routePlan.ts';
import { poiToField } from '../../shared/robot3dFrames.ts';
import {
  cameraPoseFromPose3,
  fieldToCamera,
  intrinsicsFromCameraSpec,
  intrinsicsFromFov,
  isInImage,
  predictTxTy,
  projectFieldPoint,
  projectPoint,
  projectTagCorners,
  tagCorners,
  txTyToPixel,
} from '../../src/field/cameraModel.ts';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/camera/predicted-txty.json', import.meta.url), 'utf8'));
const D = Math.PI / 180;
const helpers = {
  framePointToPedro: routePlan.framePointToPedro,
  pedroPointToFrame: routePlan.pedroPointToFrame,
  frameHeadingToPedro: routePlan.frameHeadingToPedro,
  pedroHeadingToFrame: routePlan.pedroHeadingToFrame,
};
const ctx = { frame: 'pedro', fieldSizeIn: 141.348, helpers };
const intrinsics = intrinsicsFromCameraSpec(fixture.camera);
const ORIGIN = { x: 0, y: 0, z: 0, yawRad: 0, pitchRad: 0, rollRad: 0 };

function near(actual, expected, eps, msg = '') {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} expected ${expected}, got ${actual}`);
}

/** The camera for a robot pose and a mount (a camera POI), as tests/robot3d/cameraModel.test.mjs builds it. */
function cameraFor(robotPose, mount = fixture.mount) {
  const field = poiToField({ ...mount, name: 'Camera' }, { x: robotPose.x, y: robotPose.y, headingRad: robotPose.headingDeg * D }, ctx);
  return { pose: cameraPoseFromPose3(field), intrinsics };
}

/** The marker's position before 7c S12 (CameraWidget.tsx TargetMarker), FOV in degrees, picture at (ox, oy, dw, dh). */
function oldMarker(tx, ty, hfov, vfov, ox, oy, dw, dh) {
  const cx = ox + dw / 2;
  const cy = oy + dh / 2;
  return { x: cx + (tx / (hfov / 2)) * (dw / 2), y: cy - (ty / (vfov / 2)) * (dh / 2), cx, cy };
}

/** TargetMarker's composition since 7c S12: a camera from the widget's FOV and the drawn size, then `linear`. */
function newMarker(tx, ty, hfov, vfov, ox, oy, dw, dh) {
  const camera = { pose: ORIGIN, intrinsics: intrinsicsFromFov(hfov * D, vfov * D, dw, dh) };
  const p = txTyToPixel(camera, tx, ty, 'linear');
  return { x: ox + p.px, y: oy + p.py, cx: ox + camera.intrinsics.cx, cy: oy + camera.intrinsics.cy };
}

test('linear reproduces the old TargetMarker positions to 1e-9 px over a grid of tx, ty, FOVs, and picture sizes', () => {
  const fovs = [
    [54.5, 42],
    [63.3, 49.7],
    [70, 43.75],
    [10, 10],
    [120, 90],
    [170, 150],
  ];
  const pictures = [
    [0, 0, 640, 480],
    [12.5, 30, 320, 180],
    [0, 7, 1280, 720],
    [3, 0, 97, 61],
  ];
  let checked = 0;
  for (const [hfov, vfov] of fovs) {
    for (const [ox, oy, dw, dh] of pictures) {
      for (let tx = -40; tx <= 40; tx += 2.5) {
        for (let ty = -35; ty <= 35; ty += 2.5) {
          const a = oldMarker(tx, ty, hfov, vfov, ox, oy, dw, dh);
          const b = newMarker(tx, ty, hfov, vfov, ox, oy, dw, dh);
          const at = `tx ${tx}, ty ${ty}, fov ${hfov}x${vfov}, picture ${dw}x${dh}`;
          near(b.x, a.x, 1e-9, `x at ${at}`);
          near(b.y, a.y, 1e-9, `y at ${at}`);
          near(b.cx, a.cx, 1e-9, `center x at ${at}`);
          near(b.cy, a.cy, 1e-9, `center y at ${at}`);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 5000, `checked ${checked} positions`);
});

test('linear is the default mapping; tx right and ty up move the pixel right and up (y down)', () => {
  const camera = { pose: ORIGIN, intrinsics };
  for (const [tx, ty] of [[0, 0], [10, -5], [-20.3, 17.1]]) {
    assert.deepEqual(txTyToPixel(camera, tx, ty), txTyToPixel(camera, tx, ty, 'linear'));
  }
  const c = txTyToPixel(camera, 0, 0);
  for (const mapping of ['linear', 'pinhole']) {
    const p = txTyToPixel(camera, 10, 10, mapping);
    assert.ok(p.px > c.px, `${mapping}: tx right positive`);
    assert.ok(p.py < c.py, `${mapping}: ty up positive, pixels y down`);
  }
  // Half the FOV lands on the image edges.
  const edge = txTyToPixel(camera, fixture.camera.hfovDeg / 2, -fixture.camera.vfovDeg / 2);
  near(edge.px, 640, 1e-9, 'right edge');
  near(edge.py, 480, 1e-9, 'bottom edge');
});

test('pinhole agrees with linear at the center and the edges and differs off-axis as the tangent says', () => {
  const camera = { pose: ORIGIN, intrinsics };
  const h = fixture.camera.hfovDeg / 2;
  const v = fixture.camera.vfovDeg / 2;
  for (const mapping of ['linear', 'pinhole']) {
    const c = txTyToPixel(camera, 0, 0, mapping);
    near(c.px, intrinsics.cx, 1e-12, `${mapping} center x`);
    near(c.py, intrinsics.cy, 1e-12, `${mapping} center y`);
  }
  for (const [tx, ty] of [[h, v], [-h, -v], [h, -v]]) {
    const a = txTyToPixel(camera, tx, ty, 'linear');
    const b = txTyToPixel(camera, tx, ty, 'pinhole');
    near(b.px, a.px, 1e-9, `edge x at ${tx}`);
    near(b.py, a.py, 1e-9, `edge y at ${ty}`);
  }
  // Inside the FOV pinhole sits nearer the center (tan is convex), past the edge farther out.
  let worst = 0;
  for (let tx = 0.5; tx < h; tx += 0.25) {
    const a = txTyToPixel(camera, tx, 0, 'linear');
    const b = txTyToPixel(camera, tx, 0, 'pinhole');
    assert.ok(b.px < a.px, `pinhole nearer the center at tx ${tx}`);
    near(b.px, intrinsics.cx + intrinsics.fx * Math.tan(tx * D), 1e-9, `pinhole x at tx ${tx}`);
    near(b.py, intrinsics.cy, 1e-12, `pinhole y at tx ${tx}`);
    worst = Math.max(worst, (a.px - b.px) / (intrinsics.widthPx / 2));
  }
  // VISION-TOOLS-SPEC §4.1: the worst case is about 3% of the half width at a 54.5-degree FOV.
  assert.ok(worst > 0.025 && worst < 0.035, `worst difference ${worst} of the half width`);
  for (const ty of [-30, -25, 25, 30]) {
    const a = txTyToPixel(camera, 0, ty, 'linear');
    const b = txTyToPixel(camera, 0, ty, 'pinhole');
    assert.ok(Math.abs(b.py - intrinsics.cy) > Math.abs(a.py - intrinsics.cy), `pinhole farther out past the edge at ty ${ty}`);
  }
});

test('pinhole matches projectPoint for predictTxTy(..., "pinhole") on every fixture camera, rolled or not', () => {
  let checked = 0;
  for (const c of fixture.cases) {
    for (const rollDeg of [c.mount?.rollDeg ?? fixture.mount.rollDeg, 0, 90, -30]) {
      const camera = cameraFor(c.robotPose, { ...(c.mount ?? fixture.mount), rollDeg });
      // The target and points around it (some off the image), so tx and ty are both well away from 0.
      for (const off of [[0, 0, 0], [0, 12, 0], [-15, 0, 6], [10, -8, -20], [25, 25, 10]]) {
        const target = [c.target[0] + off[0], c.target[1] + off[1], c.target[2] + off[2]];
        const angles = predictTxTy(camera, target, 'pinhole');
        if (!angles) continue;
        const expected = projectPoint(camera, fieldToCamera(camera, target));
        const got = txTyToPixel(camera, angles.txDeg, angles.tyDeg, 'pinhole');
        const at = `${c.id} roll ${rollDeg} offset ${off}`;
        near(got.px, expected.px, 1e-6, `x at ${at}`);
        near(got.py, expected.py, 1e-6, `y at ${at}`);
        assert.deepEqual(projectFieldPoint(camera, target), expected, `projectFieldPoint at ${at}`);
        checked++;
      }
    }
  }
  assert.ok(checked >= 100, `checked ${checked} points`);
  // The fixture's tag centers are on the image (the camera looks at them).
  for (const c of fixture.cases) {
    const camera = cameraFor(c.robotPose, c.mount ?? fixture.mount);
    const a = predictTxTy(camera, c.target, 'pinhole');
    assert.ok(isInImage(camera, txTyToPixel(camera, a.txDeg, a.tyDeg, 'pinhole')), `${c.id} on the image`);
  }
});

test('corner projection is unchanged: an independent pinhole projection, and its diagonals meet at the marker', () => {
  // R = Rz(yaw) * Ry(-pitch) * Rx(roll); a field point d (from the camera) is R^T d in the camera frame.
  function independent(pose, k, point) {
    const [cy, sy, cp, sp, cr, sr] = [Math.cos(pose.yawRad), Math.sin(pose.yawRad), Math.cos(pose.pitchRad), Math.sin(pose.pitchRad), Math.cos(pose.rollRad), Math.sin(pose.rollRad)];
    const Rz = [[cy, -sy, 0], [sy, cy, 0], [0, 0, 1]];
    const Ry = [[cp, 0, -sp], [0, 1, 0], [sp, 0, cp]]; // rotation by -pitch about +y
    const Rx = [[1, 0, 0], [0, cr, -sr], [0, sr, cr]];
    const mul = (A, B) => A.map((row) => B[0].map((_, j) => row.reduce((s, a, i) => s + a * B[i][j], 0)));
    const R = mul(mul(Rz, Ry), Rx);
    const d = [point[0] - pose.x, point[1] - pose.y, point[2] - pose.z];
    const cam = [0, 1, 2].map((j) => R[0][j] * d[0] + R[1][j] * d[1] + R[2][j] * d[2]);
    return { px: k.cx - (k.fx * cam[1]) / cam[0], py: k.cy - (k.fy * cam[2]) / cam[0] };
  }
  const SIZE = 4;
  for (const c of fixture.cases) {
    const camera = cameraFor(c.robotPose, c.mount ?? fixture.mount);
    const tag = { center: c.target, normal: c.targetNormal };
    const quad = projectTagCorners(camera, tag, SIZE);
    assert.equal(quad.length, 4, c.id);
    tagCorners(tag, SIZE).forEach((corner, i) => {
      const e = independent(camera.pose, intrinsics, corner);
      near(quad[i].px, e.px, 1e-9, `${c.id} corner ${i} x`);
      near(quad[i].py, e.py, 1e-9, `${c.id} corner ${i} y`);
    });
    // A projection keeps lines: the quad's diagonals cross at the tag center's pixel, which is the pinhole marker.
    const [p0, p1, p2, p3] = quad;
    const d1 = [p2.px - p0.px, p2.py - p0.py];
    const d2 = [p3.px - p1.px, p3.py - p1.py];
    const den = d1[0] * d2[1] - d1[1] * d2[0];
    const t = ((p1.px - p0.px) * d2[1] - (p1.py - p0.py) * d2[0]) / den;
    const cross = { px: p0.px + t * d1[0], py: p0.py + t * d1[1] };
    const a = predictTxTy(camera, c.target, 'pinhole');
    const marker = txTyToPixel(camera, a.txDeg, a.tyDeg, 'pinhole');
    near(marker.px, cross.px, 1e-6, `${c.id} marker x`);
    near(marker.py, cross.py, 1e-6, `${c.id} marker y`);
  }
});

test('txTyToPixel returns null for angles it cannot place', () => {
  const camera = { pose: ORIGIN, intrinsics };
  for (const mapping of ['linear', 'pinhole']) {
    assert.equal(txTyToPixel(camera, Number.NaN, 0, mapping), null, `${mapping} NaN tx`);
    assert.equal(txTyToPixel(camera, 0, Number.POSITIVE_INFINITY, mapping), null, `${mapping} infinite ty`);
  }
  assert.equal(txTyToPixel(camera, 90, 0, 'pinhole'), null, 'pinhole tx 90');
  assert.equal(txTyToPixel(camera, 0, -95, 'pinhole'), null, 'pinhole ty -95');
  // Linear still places an angle past the FOV (outside the image), as the old marker did.
  const far = txTyToPixel(camera, 90, 0, 'linear');
  assert.ok(far.px > intrinsics.widthPx && !isInImage(camera, far));
});
