// Unit tests for field/cameraModel.ts, the shared camera model (VISION-TOOLS-SPEC §4.2; item 8 plan S3, C5; A8):
// FOV <-> intrinsics, pinhole projection, tag corners in the SDK order, ray to floor, and predicted tx/ty in the sim's
// convention, against the shared fixture tests/fixtures/camera/predicted-txty.json and a line-for-line port of the
// KineticSim Limelight formula. The red start case is fieldcad/verified.md finding 2.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as routePlan from '../../src/field/routePlan.ts';
import { mat4FromYawPitchRoll, poiToField } from '../../shared/robot3dFrames.ts';
import { LIMELIGHT_3A } from '../../shared/robot3d.ts';
import { BIOBUZZ_2026_3D } from '../../src/field/presets/biobuzz2026.3d.ts';
import { stickerTags } from '../../src/field/3d/fieldModel.ts';
import {
  cameraAxes,
  cameraPoseFromPose3,
  cameraToField,
  fieldToCamera,
  fovFromIntrinsics,
  incidenceRad,
  intrinsicsFromCameraSpec,
  intrinsicsFromFov,
  isInImage,
  lineOfSight,
  pixelRay,
  predictTxTy,
  projectFieldPoint,
  projectPoint,
  projectTagCorners,
  rayToFloor,
  tagAxes,
  tagCorners,
} from '../../src/field/cameraModel.ts';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/camera/predicted-txty.json', import.meta.url), 'utf8'));
const D = Math.PI / 180;
const FIELD = 141.348;
const helpers = {
  framePointToPedro: routePlan.framePointToPedro,
  pedroPointToFrame: routePlan.pedroPointToFrame,
  frameHeadingToPedro: routePlan.frameHeadingToPedro,
  pedroHeadingToFrame: routePlan.pedroHeadingToFrame,
};
const ctx = { frame: 'pedro', fieldSizeIn: FIELD, helpers };

function near(actual, expected, eps, msg = '') {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} expected ${expected}, got ${actual}`);
}
function nearVec(actual, expected, eps, msg = '') {
  assert.equal(actual.length, expected.length, msg);
  expected.forEach((e, i) => near(actual[i], e, eps, `${msg}[${i}]`));
}
/** Angle difference in degrees, wrapped to (-180, 180]. */
function angDiff(a, b) {
  let d = (a - b) % 360;
  if (d <= -180) d += 360;
  else if (d > 180) d -= 360;
  return d;
}

const intrinsics = intrinsicsFromCameraSpec(fixture.camera);

/** The camera for a robot pose and a mount (a camera POI), through robot3dFrames.poiToField (S2). */
function cameraFor(robotPose, mount = fixture.mount) {
  const poi = { ...mount, name: 'Camera' };
  const field = poiToField(poi, { x: robotPose.x, y: robotPose.y, headingRad: robotPose.headingDeg * D }, ctx);
  return { pose: cameraPoseFromPose3(field), intrinsics };
}
/** The same camera with its roll removed (the values "before the roll"). */
function unrolled(camera) {
  return { ...camera, pose: { ...camera.pose, rollRad: 0 } };
}

/**
 * KineticSim's Limelight block, line for line (robot/sim/.../KineticSim.java, the "Limelight" section): the camera mount
 * from BioBuzzConstants.Vision, `ty = atan2(TAG_Z - CAMERA_HEIGHT_IN, flat) - CAMERA_PITCH_UP_DEG`, and the rolled flag.
 */
function simLimelight(poseX, poseY, heading, tag, normal, m = { fwd: -3.655, left: 0, h: 14.25, yaw: 180, pitch: 40, rolled: true }) {
  const wrap = (a) => {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  };
  const camCos = Math.cos(heading), camSin = Math.sin(heading);
  const camX = poseX + m.fwd * camCos - m.left * camSin;
  const camY = poseY + m.fwd * camSin + m.left * camCos;
  const camH = heading + m.yaw * D;
  const flat = Math.max(1e-6, Math.hypot(tag[0] - camX, tag[1] - camY));
  const bearing = Math.atan2(tag[1] - camY, tag[0] - camX);
  let tx = -(wrap(bearing - camH) / D);
  let ty = Math.atan2(tag[2] - m.h, flat) / D - m.pitch;
  if (m.rolled) {
    tx = -tx;
    ty = -ty;
  }
  const lookX = camX - tag[0], lookY = camY - tag[1], lookZ = m.h - tag[2];
  const lookN = Math.max(1e-6, Math.sqrt(lookX * lookX + lookY * lookY + lookZ * lookZ));
  const faceDot = (lookX * normal[0] + lookY * normal[1] + lookZ * normal[2]) / lookN;
  return { tx, ty, incidence: Math.acos(Math.max(-1, Math.min(1, faceDot))) / D, flat };
}

// ------------------------------------------------------------------------------------------------ intrinsics

test('intrinsicsFromFov: focal lengths from the FOV, principal point at the image center', () => {
  const k = intrinsicsFromFov(54.5 * D, 42 * D, 640, 480);
  near(k.fx, 320 / Math.tan(27.25 * D), 1e-9, 'fx');
  near(k.fy, 240 / Math.tan(21 * D), 1e-9, 'fy');
  assert.equal(k.cx, 320);
  assert.equal(k.cy, 240);
  assert.equal(k.widthPx, 640);
  assert.equal(k.heightPx, 480);
  // The preset path gives the same numbers (Limelight 3A, @shared/robot3d.ts).
  assert.deepEqual(intrinsicsFromCameraSpec(LIMELIGHT_3A), k);
});

test('fovFromIntrinsics: round trip, and an off-center principal point', () => {
  for (const [h, v, w, hh] of [[54.5, 42, 640, 480], [70, 43.3, 1280, 720], [90, 90, 100, 100]]) {
    const f = fovFromIntrinsics(intrinsicsFromFov(h * D, v * D, w, hh));
    near(f.hfovRad / D, h, 1e-9, 'hfov');
    near(f.vfovRad / D, v, 1e-9, 'vfov');
    assert.equal(f.widthPx, w);
    assert.equal(f.heightPx, hh);
  }
  const off = fovFromIntrinsics({ fx: 100, fy: 100, cx: 100, cy: 50, widthPx: 300, heightPx: 100 });
  near(off.hfovRad, Math.atan(1) + Math.atan(2), 1e-12, 'off-center hfov');
  near(off.vfovRad, 2 * Math.atan(0.5), 1e-12, 'vfov');
});

// ------------------------------------------------------------------------------------------------ frames and projection

test('cameraAxes: yaw, pitch, and roll in the robot3dFrames order, orthonormal', () => {
  const a = cameraAxes({ x: 0, y: 0, z: 0, yawRad: 0, pitchRad: 0, rollRad: 0 });
  nearVec(a.forward, [1, 0, 0], 1e-12);
  nearVec(a.left, [0, 1, 0], 1e-12);
  nearVec(a.up, [0, 0, 1], 1e-12);
  const b = cameraAxes({ x: 0, y: 0, z: 0, yawRad: 90 * D, pitchRad: 40 * D, rollRad: 180 * D });
  nearVec(b.forward, [0, Math.cos(40 * D), Math.sin(40 * D)], 1e-12, 'forward');
  nearVec(b.left, [1, 0, 0], 1e-12, 'left after the half-turn roll');
  nearVec(b.up, [0, Math.sin(40 * D), -Math.cos(40 * D)], 1e-12, 'up after the half-turn roll');
  const c = cameraAxes({ x: 0, y: 0, z: 0, yawRad: 0.3, pitchRad: -0.7, rollRad: 1.1 });
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  near(dot(c.forward, c.left), 0, 1e-12);
  near(dot(c.forward, c.up), 0, 1e-12);
  near(dot(c.left, c.up), 0, 1e-12);
  // Right-handed: forward x left = up.
  const fx = c.forward, l = c.left;
  nearVec([fx[1] * l[2] - fx[2] * l[1], fx[2] * l[0] - fx[0] * l[2], fx[0] * l[1] - fx[1] * l[0]], c.up, 1e-12);
});

test('cameraAxes equals the robot3dFrames rotation, and forward is the POI direction poiToField reports', () => {
  // Columns of mat4FromYawPitchRoll (column-major): forward m[0..2], left m[4..6], up m[8..10].
  for (const [yaw, pitch, roll] of [[0, 0, 0], [90, 40, 180], [17, -33, 71], [-150, 80, -120], [180, 40, 180]]) {
    const m = mat4FromYawPitchRoll(yaw, pitch, roll);
    const a = cameraAxes({ x: 0, y: 0, z: 0, yawRad: yaw * D, pitchRad: pitch * D, rollRad: roll * D });
    nearVec(a.forward, m.slice(0, 3), 1e-12, `forward at ${yaw}/${pitch}/${roll}`);
    nearVec(a.left, m.slice(4, 7), 1e-12, `left at ${yaw}/${pitch}/${roll}`);
    nearVec(a.up, m.slice(8, 11), 1e-12, `up at ${yaw}/${pitch}/${roll}`);
  }
  for (const c of fixture.cases) {
    const poi = { ...(c.mount ?? fixture.mount), name: 'Camera' };
    const field = poiToField(poi, { x: c.robotPose.x, y: c.robotPose.y, headingRad: c.robotPose.headingDeg * D }, ctx);
    nearVec(cameraAxes(cameraPoseFromPose3(field)).forward, field.direction, 1e-9, `${c.id} forward`);
  }
});

test('fieldToCamera and cameraToField are inverses', () => {
  const camera = { pose: { x: 10, y: 20, z: 12, yawRad: 0.4, pitchRad: 0.5, rollRad: 2.9 }, intrinsics };
  for (const p of [[0, 0, 0], [50, 60, 40], [-3, 7, 1.5]]) {
    nearVec(cameraToField(camera, fieldToCamera(camera, p)), p, 1e-9);
  }
});

test('projectPoint: the optical axis hits the center, FOV edges hit the image edges, behind is null', () => {
  const camera = { pose: { x: 0, y: 0, z: 0, yawRad: 0, pitchRad: 0, rollRad: 0 }, intrinsics };
  assert.deepEqual(projectPoint(camera, [10, 0, 0]), { px: 320, py: 240 });
  // Right edge (y negative = right), top edge (z positive = up).
  const right = projectPoint(camera, [1, -Math.tan(27.25 * D), 0]);
  near(right.px, 640, 1e-9, 'right edge');
  const top = projectPoint(camera, [1, 0, Math.tan(21 * D)]);
  near(top.py, 0, 1e-9, 'top edge');
  assert.ok(isInImage(camera, right) && isInImage(camera, top));
  assert.ok(!isInImage(camera, projectPoint(camera, [1, -1, 0])), 'outside the 54.5 degree FOV');
  assert.equal(projectPoint(camera, [0, 1, 1]), null);
  assert.equal(projectPoint(camera, [-5, 0, 0]), null);
});

test('projectFieldPoint and pixelRay agree; a rolled camera sees the image turned half a turn', () => {
  const pose = { x: 30, y: 40, z: 14, yawRad: 0.7, pitchRad: 0.3, rollRad: 0 };
  const upright = { pose, intrinsics };
  const rolled = { pose: { ...pose, rollRad: Math.PI }, intrinsics };
  const target = [60, 75, 30];
  const a = projectFieldPoint(upright, target);
  const b = projectFieldPoint(rolled, target);
  near(a.px - 320, -(b.px - 320), 1e-9, 'px mirrored about the center');
  near(a.py - 240, -(b.py - 240), 1e-9, 'py mirrored about the center');
  const dir = pixelRay(upright, a.px, a.py);
  const toTarget = [target[0] - pose.x, target[1] - pose.y, target[2] - pose.z];
  const n = Math.hypot(...toTarget);
  nearVec(dir, toTarget.map((v) => v / n), 1e-12, 'ray toward the target');
});

// ------------------------------------------------------------------------------------------------ ray to floor

test('rayToFloor: inverts the projection of floor points; above the horizon is null', () => {
  const camera = { pose: { x: 20, y: 10, z: 14.25, yawRad: 1.2, pitchRad: -0.35, rollRad: 0.2 }, intrinsics };
  for (const p of [[30, 40, 0], [10, 30, 0], [25, 25, 0]]) {
    const px = projectFieldPoint(camera, p);
    assert.ok(px, `${p} is in front of the camera`);
    nearVec(rayToFloor(camera, px.px, px.py), p, 1e-9, `floor point ${p}`);
  }
  // A level camera: the center pixel looks at the horizon, the top row above it.
  const level = { pose: { x: 0, y: 0, z: 10, yawRad: 0, pitchRad: 0, rollRad: 0 }, intrinsics };
  assert.equal(rayToFloor(level, 320, 240), null);
  assert.equal(rayToFloor(level, 320, 0), null);
  // The bottom row: 21 degrees down from 10 in up meets the floor 10 / tan(21 deg) ahead.
  nearVec(rayToFloor(level, 320, 480), [10 / Math.tan(21 * D), 0, 0], 1e-9, 'bottom row');
  // A different floor height, and a camera on the floor.
  nearVec(rayToFloor(level, 320, 480, 2), [8 / Math.tan(21 * D), 0, 2], 1e-9, 'floorZ 2');
  assert.equal(rayToFloor({ ...level, pose: { ...level.pose, z: 0 } }, 320, 480), null);
});

// ------------------------------------------------------------------------------------------------ tags

test('tagCorners: SDK order (bottom-left, bottom-right, top-right, top-left) for an upright wall tag', () => {
  // A tag on a wall facing -y (toward a viewer at smaller y): facing it, right is +x and up is +z.
  const tag = { center: [10, 20, 5], normal: [0, -1, 0] };
  const ax = tagAxes(tag);
  nearVec(ax.right, [1, 0, 0], 1e-12, 'right');
  nearVec(ax.up, [0, 0, 1], 1e-12, 'up');
  const c = tagCorners(tag, 2);
  nearVec(c[0], [9, 20, 4], 1e-12, 'bottom-left');
  nearVec(c[1], [11, 20, 4], 1e-12, 'bottom-right');
  nearVec(c[2], [11, 20, 6], 1e-12, 'top-right');
  nearVec(c[3], [9, 20, 6], 1e-12, 'top-left');
  // An explicit width axis wins; one off the face plane is flattened into it.
  const turned = tagAxes({ center: [0, 0, 0], normal: [0, -1, 0], widthAxis: [-1, 0.5, 0] });
  nearVec(turned.right, [-1, 0, 0], 1e-12, 'flattened width axis');
  nearVec(turned.up, [0, 0, -1], 1e-12, 'upside-down tag');
  // A face-up tag: width along +x.
  const floor = tagAxes({ center: [0, 0, 0], normal: [0, 0, 1] });
  nearVec(floor.right, [1, 0, 0], 1e-12, 'face-up right');
  nearVec(floor.up, [0, 1, 0], 1e-12, 'face-up up');
});

test('BIOBUZZ sticker tags: the field model width axis matches the upright default', () => {
  for (const t of stickerTags(BIOBUZZ_2026_3D, 'red1')) {
    const def = tagAxes({ center: t.center, normal: t.normal });
    nearVec(def.right, tagAxes(t).right, 1e-9, `tag ${t.tagId} right`);
    nearVec(def.right, [1, 0, 0], 1e-3, `tag ${t.tagId} right is +x for the audience cell`);
    nearVec(def.up, [0, -0.866, 0.5], 1e-3, `tag ${t.tagId} up is the opening normal`);
  }
});

test('projectTagCorners: the red start camera sees all four red1 tags, upright before the roll and turned after', () => {
  const start = fixture.cases.find((c) => c.id === 'red-start');
  const rolled = cameraFor(start.robotPose);
  const plain = unrolled(rolled);
  const tags = stickerTags(BIOBUZZ_2026_3D, 'red1');
  assert.equal(tags.length, 4);
  for (const t of tags) {
    const a = projectTagCorners(plain, t, t.sizeIn);
    const b = projectTagCorners(rolled, t, t.sizeIn);
    assert.ok(a && b, `tag ${t.tagId} is in front of the camera`);
    for (const p of [...a, ...b]) assert.ok(isInImage(plain, p), `tag ${t.tagId} corner (${p.px}, ${p.py}) is in the image`);
    // Upright camera: bottom corners lower in the image (larger y) than top corners, left corners left of right ones.
    assert.ok(a[0].py > a[3].py && a[1].py > a[2].py, 'bottom below top');
    assert.ok(a[0].px < a[1].px && a[3].px < a[2].px, 'left before right');
    // Rolled 180 degrees: every corner mirrored through the image center.
    for (let i = 0; i < 4; i++) {
      near(a[i].px + b[i].px, 640, 1e-9, 'rolled px');
      near(a[i].py + b[i].py, 480, 1e-9, 'rolled py');
    }
  }
  // Tag ids rise left to right as seen facing the opening (field model order): their centers run left to right in the
  // upright image too.
  const xs = tags.map((t) => projectFieldPoint(plain, t.center).px);
  assert.deepEqual([...xs].sort((p, q) => p - q), xs);
  // Behind the camera: null.
  assert.equal(projectTagCorners(plain, { center: [57.924, 0, 14.25], normal: [0, 1, 0] }, 3.25), null);
});

// ------------------------------------------------------------------------------------------------ the red start case

test('red start (verified.md finding 2): camera pose, distance, elevation, ty before and after the roll, incidence', () => {
  const start = fixture.cases.find((c) => c.id === 'red-start');
  const camera = cameraFor(start.robotPose);
  const camIn = [camera.pose.x, camera.pose.y, camera.pose.z];
  nearVec(camIn, [57.924, 13.425, 14.25], 1e-9, 'camera position');
  near(camera.pose.yawRad / D, 90, 1e-9, 'camera yaw');
  near(camera.pose.pitchRad / D, 40, 1e-9, 'camera pitch');
  near(Math.abs(camera.pose.rollRad / D), 180, 1e-9, 'camera roll');
  const los = lineOfSight(camIn, start.target);
  near(los.horizontalIn, 44.362, 0.001, 'horizontal distance');
  near(los.elevationRad / D, 38.60, 0.005, 'elevation');
  const before = predictTxTy(unrolled(camera), start.target);
  const after = predictTxTy(camera, start.target);
  near(before.tyDeg, -1.40, 0.005, 'ty before the 180 degree roll');
  near(after.tyDeg, 1.40, 0.005, 'ty after the roll');
  near(after.txDeg, -before.txDeg, 1e-9, 'tx flips with the roll');
  near(incidenceRad(camIn, start.target, start.targetNormal) / D, 21.4, 0.005, 'incidence');
  // The pinhole convention agrees on the crosshair line (tx about 0).
  const pin = predictTxTy(camera, start.target, 'pinhole');
  near(pin.tyDeg, after.tyDeg, 0.01, 'pinhole ty');
  near(pin.txDeg, after.txDeg, 0.01, 'pinhole tx');
});

test('every fixture case: camera, line of sight, tx/ty before and after the roll, incidence', () => {
  const tolDeg = fixture.toleranceDeg;
  const tolIn = fixture.toleranceIn;
  assert.ok(fixture.cases.length >= 5);
  for (const c of fixture.cases) {
    const camera = cameraFor(c.robotPose, c.mount ?? fixture.mount);
    const e = c.expect;
    const camIn = [camera.pose.x, camera.pose.y, camera.pose.z];
    nearVec(camIn, e.cameraIn, tolIn, `${c.id} camera`);
    near(angDiff(camera.pose.yawRad / D, e.cameraYawDeg), 0, 1e-9, `${c.id} camera yaw`);
    const los = lineOfSight(camIn, c.target);
    near(los.horizontalIn, e.horizontalIn, tolIn, `${c.id} horizontal distance`);
    near(los.elevationRad / D, e.elevationDeg, tolDeg, `${c.id} elevation`);
    const before = predictTxTy(unrolled(camera), c.target);
    const after = predictTxTy(camera, c.target);
    near(before.txDeg, e.txDegBeforeRoll, tolDeg, `${c.id} tx before the roll`);
    near(before.tyDeg, e.tyDegBeforeRoll, tolDeg, `${c.id} ty before the roll`);
    near(after.txDeg, e.txDeg, tolDeg, `${c.id} tx`);
    near(after.tyDeg, e.tyDeg, tolDeg, `${c.id} ty`);
    near(incidenceRad(camIn, c.target, c.targetNormal) / D, e.incidenceDeg, tolDeg, `${c.id} incidence`);
  }
});

test('predictTxTy reproduces the KineticSim formula to 0.01 degree across the field', () => {
  // Exact unit normals (60 degrees below horizontal): the sim's rounded (0, 0.5, 0.866) is 2e-5 short of unit length,
  // which moves its incidence by hundredths of a degree, more when the camera is nearly head-on.
  const R3 = Math.sqrt(3) / 2;
  const tags = [
    { target: [57.932, 57.787, 49.666], normal: [0, -0.5, -R3] },
    { target: [83.432, 83.561, 49.666], normal: [0, 0.5, -R3] },
  ];
  let checked = 0;
  for (let x = 12; x <= 130; x += 17) {
    for (let y = 12; y <= 130; y += 19) {
      for (let h = -180; h < 180; h += 30) {
        for (const { target, normal } of tags) {
          for (const rolled of [true, false]) {
            const mount = { ...fixture.mount, rollDeg: rolled ? 180 : 0 };
            const camera = cameraFor({ x, y, headingDeg: h }, mount);
            const sim = simLimelight(x, y, h * D, target, normal, { fwd: -3.655, left: 0, h: 14.25, yaw: 180, pitch: 40, rolled });
            const got = predictTxTy(camera, target);
            near(angDiff(got.txDeg, sim.tx), 0, 0.01, `tx at (${x}, ${y}, ${h})`);
            near(got.tyDeg, sim.ty, 0.01, `ty at (${x}, ${y}, ${h})`);
            const camIn = [camera.pose.x, camera.pose.y, camera.pose.z];
            near(incidenceRad(camIn, target, normal) / D, sim.incidence, 0.01, `incidence at (${x}, ${y}, ${h})`);
            near(lineOfSight(camIn, target).horizontalIn, sim.flat, 1e-9, `distance at (${x}, ${y}, ${h})`);
            checked++;
          }
        }
      }
    }
  }
  assert.ok(checked > 1000, `checked ${checked} poses`);
  // With the sim's literal normal (0, +-0.5, -0.866), its incidence at the fixture's rolled-mount poses sits within
  // 0.02 degree of the unit-normal values the fixture records (the fixture's note).
  for (const c of fixture.cases.filter((k) => !k.mount)) {
    const p = c.robotPose;
    const sim = simLimelight(p.x, p.y, p.headingDeg * D, c.target, c.targetNormal);
    near(sim.incidence, c.expect.incidenceDeg, 0.02, `${c.id} sim incidence`);
  }
});

test('predictTxTy: a general roll turns the (tx, ty) pair; the pinhole convention turns their tangents', () => {
  const base = { x: 57.924, y: 20, z: 14.25, yawRad: 90 * D, pitchRad: 40 * D, rollRad: 0 };
  const target = [60, 57.787, 49.666];
  const t0 = predictTxTy({ pose: base, intrinsics }, target);
  const p0 = predictTxTy({ pose: base, intrinsics }, target, 'pinhole');
  const tan = (deg) => Math.tan(deg * D);
  for (const r of [10, 90, -45, 180]) {
    const c = Math.cos(r * D), s = Math.sin(r * D);
    const t = predictTxTy({ pose: { ...base, rollRad: r * D }, intrinsics }, target);
    near(t.txDeg, t0.txDeg * c - t0.tyDeg * s, 1e-9, `tx at roll ${r}`);
    near(t.tyDeg, t0.txDeg * s + t0.tyDeg * c, 1e-9, `ty at roll ${r}`);
    const p = predictTxTy({ pose: { ...base, rollRad: r * D }, intrinsics }, target, 'pinhole');
    near(tan(p.txDeg), tan(p0.txDeg) * c - tan(p0.tyDeg) * s, 1e-12, `pinhole tx at roll ${r}`);
    near(tan(p.tyDeg), tan(p0.txDeg) * s + tan(p0.tyDeg) * c, 1e-12, `pinhole ty at roll ${r}`);
  }
  // On the camera's vertical center line (tx 0) the two conventions agree, whatever the roll.
  const onLine = [57.924, 57.787, 49.666];
  for (const r of [0, 180]) {
    const cam = { pose: { ...base, rollRad: r * D }, intrinsics };
    near(predictTxTy(cam, onLine, 'pinhole').tyDeg, predictTxTy(cam, onLine).tyDeg, 1e-9, `center line ty at roll ${r}`);
    near(predictTxTy(cam, onLine, 'pinhole').txDeg, 0, 1e-9, `center line tx at roll ${r}`);
  }
  // Off-center the conventions differ (V2(g) decides which one a real Limelight uses); pinhole is null behind.
  const side = predictTxTy({ pose: base, intrinsics }, [80, 40, 40]);
  const sidePin = predictTxTy({ pose: base, intrinsics }, [80, 40, 40], 'pinhole');
  assert.ok(Math.abs(side.tyDeg - sidePin.tyDeg) > 0.1, 'the conventions drift apart away from the crosshair');
  assert.equal(predictTxTy({ pose: base, intrinsics }, [57.924, 0, 14.25], 'pinhole'), null);
  assert.ok(predictTxTy({ pose: base, intrinsics }, [57.924, 20, 40]), 'sim answers straight above the camera');
});

test('predicted tx/ty and the projected pixel point the same way (sign check, sim convention)', () => {
  // tx right positive and ty up positive: a target right of and above the crosshair projects right of and above the
  // image center (smaller py).
  const camera = { pose: { x: 0, y: 0, z: 10, yawRad: 0, pitchRad: 0, rollRad: 0 }, intrinsics };
  const target = [50, -8, 16];
  const t = predictTxTy(camera, target);
  const p = projectFieldPoint(camera, target);
  assert.ok(t.txDeg > 0 && p.px > 320, 'right');
  assert.ok(t.tyDeg > 0 && p.py < 240, 'up');
});
