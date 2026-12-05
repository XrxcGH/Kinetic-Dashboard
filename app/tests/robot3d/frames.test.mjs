// Unit tests for shared/robot3dFrames.ts: robot-frame POIs to frame-center mechanism points (item 8 plan C10), to field
// poses in pedro and ftc through field/routePlan.ts (C13), yaw/pitch/roll and direction vectors, and the 4 x 4 helpers.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as routePlan from '../../src/field/routePlan.ts';
import {
  directionFromYawPitch,
  fieldPointToRobot,
  INCHES_PER,
  mat4Chain,
  mat4FromPose,
  mat4FromYawPitchRoll,
  mat4Get,
  mat4Identity,
  mat4Invert,
  mat4Multiply,
  mat4RotationAxis,
  mat4RotationX,
  mat4RotationY,
  mat4RotationZ,
  mat4Scale,
  mat4TransformDirection,
  mat4TransformPoint,
  mat4Translation,
  mechanismToPoi,
  poiDirection,
  poiToField,
  poiToMechanism,
  poseOf,
  robotPointToField,
  robotToPedroMatrix,
  toInches,
  wrapDeg,
  yawPitchFromDirection,
  yawPitchRollOf,
} from '../../shared/robot3dFrames.ts';

const helpers = {
  framePointToPedro: routePlan.framePointToPedro,
  pedroPointToFrame: routePlan.pedroPointToFrame,
  frameHeadingToPedro: routePlan.frameHeadingToPedro,
  pedroHeadingToFrame: routePlan.pedroHeadingToFrame,
};
const S = 144;
const pedroCtx = { frame: 'pedro', fieldSizeIn: S, helpers };
const D = Math.PI / 180;

function near(actual, expected, eps = 1e-9, msg = '') {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} expected ${expected}, got ${actual}`);
}
function nearVec(actual, expected, eps = 1e-9, msg = '') {
  assert.equal(actual.length, expected.length, msg);
  expected.forEach((e, i) => near(actual[i], e, eps, `${msg}[${i}]`));
}

// A back-mounted camera: 3.655 in behind the tracking point, centered, 14.25 in up, facing backward (yaw 180), tilted
// 40 degrees up. The red start pose (57.924, 9.77, -90 deg) faces the audience wall, so the camera looks at the red goal.
const camera = { name: 'Camera', xIn: -3.655, yIn: 0, zIn: 14.25, yawDeg: 180, pitchDeg: 40, rollDeg: 0 };
const redStart = { x: 57.924, y: 9.77, headingRad: -90 * D };

test('hand case: the back camera at the red start pose lands at (57.924, 13.425, 14.25) in pedro', () => {
  const f = poiToField(camera, redStart, pedroCtx);
  near(f.xIn, 57.924, 1e-9, 'x');
  near(f.yIn, 13.425, 1e-9, 'y');
  near(f.zIn, 14.25, 1e-12, 'z');
  near(f.yawDeg, 90, 1e-9, 'field yaw (-90 + 180)');
  near(f.pitchDeg, 40, 1e-9, 'pitch');
  near(f.rollDeg, 0, 1e-9, 'roll');
  // It looks along +y (toward the goal) and up: (0, cos 40, sin 40).
  nearVec(f.direction, [0, Math.cos(40 * D), Math.sin(40 * D)], 1e-9, 'direction');
  // The plain point helper agrees.
  nearVec(robotPointToField([camera.xIn, camera.yIn, camera.zIn], redStart, pedroCtx), [57.924, 13.425, 14.25], 1e-9);
});

test('hand case in the ftc frame (C13): the same pose given in ftc lands on the same pedro point', () => {
  // pedro (57.924, 9.77, -90 deg) in ftc with S = 144: x = 72 - 9.77 = 62.23, y = 57.924 - 72 = -14.076, heading 0.
  const ftcPose = { x: 62.23, y: -14.076, headingRad: 0 };
  const [px, py] = routePlan.pedroPointToFrame('ftc', S, 57.924, 9.77);
  near(px, 62.23, 1e-9);
  near(py, -14.076, 1e-9);
  const ftcCtx = { frame: 'ftc', fieldSizeIn: S, helpers };
  const inPedro = poiToField(camera, ftcPose, ftcCtx);
  near(inPedro.xIn, 57.924, 1e-9);
  near(inPedro.yIn, 13.425, 1e-9);
  near(inPedro.yawDeg, 90, 1e-9);
  // Results in ftc: heading 0 faces +x, so the camera 3.655 in behind sits at x 62.23 - 3.655 = 58.575, and it faces
  // -x (yaw 180); its direction is (-cos 40, 0, sin 40).
  const inFtc = poiToField(camera, ftcPose, { ...ftcCtx, outFrame: 'ftc' });
  near(inFtc.xIn, 58.575, 1e-9, 'ftc x');
  near(inFtc.yIn, -14.076, 1e-9, 'ftc y');
  near(inFtc.zIn, 14.25, 1e-12, 'ftc z');
  near(Math.abs(inFtc.yawDeg), 180, 1e-9, 'ftc yaw');
  nearVec(inFtc.direction, [-Math.cos(40 * D), 0, Math.sin(40 * D)], 1e-9, 'ftc direction');
  // And a pedro pose with an ftc output matches too.
  const pedroToFtc = poiToField(camera, redStart, { ...pedroCtx, outFrame: 'ftc' });
  nearVec([pedroToFtc.xIn, pedroToFtc.yIn, pedroToFtc.zIn], [58.575, -14.076, 14.25], 1e-9);
});

test('fieldPointToRobot inverts robotPointToField in both frames', () => {
  const p = [5.5, -2.25, 9];
  for (const outFrame of ['pedro', 'ftc']) {
    const ctx = { ...pedroCtx, outFrame };
    const field = robotPointToField(p, redStart, ctx);
    nearVec(fieldPointToRobot(field, redStart, ctx), p, 1e-9, outFrame);
  }
});

test('robotToPedroMatrix: translation and heading only, z stays on the floor', () => {
  const m = robotToPedroMatrix({ x: 10, y: 20, headingRad: 90 * D }, pedroCtx);
  nearVec(mat4TransformPoint(m, [1, 0, 0]), [10, 21, 0], 1e-12);
  nearVec(mat4TransformPoint(m, [0, 1, 3]), [9, 20, 3], 1e-12);
});

test('mechanism point = POI + trackingOffset (C10), heading = POI yaw, and back', () => {
  // A tracking point 1.5 in ahead of and 0.75 in right of the frame center.
  const offset = { xIn: 1.5, yIn: -0.75 };
  const m = poiToMechanism({ name: 'Intake', xIn: 8, yIn: 2, yawDeg: 370 }, offset);
  assert.deepEqual(m, { name: 'Intake', xIn: 9.5, yIn: 1.25, headingDeg: 10 });
  assert.deepEqual(mechanismToPoi(m, offset), { xIn: 8, yIn: 2, yawDeg: 10 });
  // The back camera with no offset is unchanged.
  assert.deepEqual(poiToMechanism(camera, { xIn: 0, yIn: 0 }), { name: 'Camera', xIn: -3.655, yIn: 0, headingDeg: 180 });
});

test('directions: yaw and pitch to a vector and back; an explicit direction wins', () => {
  nearVec(directionFromYawPitch(0, 0), [1, 0, 0], 1e-12);
  nearVec(directionFromYawPitch(90, 0), [0, 1, 0], 1e-12);
  nearVec(directionFromYawPitch(0, 90), [0, 0, 1], 1e-12);
  nearVec(directionFromYawPitch(180, 40), [-Math.cos(40 * D), 0, Math.sin(40 * D)], 1e-12);
  for (const [yaw, pitch] of [[0, 0], [45, 10], [-135, -30], [180, 40], [90, 89]]) {
    const back = yawPitchFromDirection(directionFromYawPitch(yaw, pitch));
    near(back.pitchDeg, pitch, 1e-9);
    near(wrapDeg(back.yawDeg - yaw), 0, 1e-9);
  }
  assert.deepEqual(yawPitchFromDirection([0, 0, 2]), { yawDeg: 0, pitchDeg: 90 });
  nearVec(poiDirection({ yawDeg: 0, pitchDeg: 0, direction: [0, 0, -3] }), [0, 0, -1], 1e-12);
  nearVec(poiDirection({ yawDeg: 90, pitchDeg: 0 }), [0, 1, 0], 1e-12);
  // The rotation matrix's forward column is the same direction, and roll does not move it.
  nearVec(mat4TransformDirection(mat4FromYawPitchRoll(30, 20, 70), [1, 0, 0]), directionFromYawPitch(30, 20), 1e-12);
});

test('orientation convention: pitch up positive, roll right-hand about forward, yaw left positive', () => {
  nearVec(mat4TransformDirection(mat4FromYawPitchRoll(0, 30, 0), [1, 0, 0]), [Math.cos(30 * D), 0, Math.sin(30 * D)], 1e-12);
  // Roll +90: the left axis (+Y) turns to point up.
  nearVec(mat4TransformDirection(mat4FromYawPitchRoll(0, 0, 90), [0, 1, 0]), [0, 0, 1], 1e-12);
  // Yaw +90: forward turns to the left.
  nearVec(mat4TransformDirection(mat4FromYawPitchRoll(90, 0, 0), [1, 0, 0]), [0, 1, 0], 1e-12);
});

test('yawPitchRollOf round-trips, including the straight-up case', () => {
  for (const [y, p, r] of [[0, 0, 0], [30, 20, 10], [-120, -45, 170], [179, 89, -90], [45, -10, -179]]) {
    const back = yawPitchRollOf(mat4FromYawPitchRoll(y, p, r));
    near(wrapDeg(back.yawDeg - y), 0, 1e-7, 'yaw');
    near(back.pitchDeg, p, 1e-7, 'pitch');
    near(wrapDeg(back.rollDeg - r), 0, 1e-7, 'roll');
  }
  // Straight up: roll folds into yaw, and the matrix rebuilt from the result is the same rotation.
  const m = mat4FromYawPitchRoll(30, 90, 20);
  const ypr = yawPitchRollOf(m);
  assert.equal(ypr.rollDeg, 0);
  near(ypr.pitchDeg, 90, 1e-9);
  const again = mat4FromYawPitchRoll(ypr.yawDeg, ypr.pitchDeg, ypr.rollDeg);
  for (let i = 0; i < 16; i++) near(again[i], m[i], 1e-9, `entry ${i}`);
});

test('4 x 4 helpers: column-major layout, multiply order, inverse, and axis rotation', () => {
  const t = mat4Translation(1, 2, 3);
  assert.deepEqual([t[12], t[13], t[14]], [1, 2, 3]);
  assert.deepEqual([mat4Get(t, 0, 3), mat4Get(t, 1, 3), mat4Get(t, 2, 3), mat4Get(t, 3, 3)], [1, 2, 3, 1]);
  // a * b applies b first: rotate 90 about z, then translate.
  nearVec(mat4TransformPoint(mat4Multiply(t, mat4RotationZ(90 * D)), [1, 0, 0]), [1, 3, 3], 1e-12);
  nearVec(mat4TransformPoint(mat4Chain(t, mat4RotationZ(90 * D), mat4Scale(2)), [1, 0, 0]), [1, 4, 3], 1e-12);
  nearVec(mat4TransformDirection(t, [1, 0, 0]), [1, 0, 0], 1e-12);
  nearVec(mat4TransformPoint(mat4RotationX(90 * D), [0, 1, 0]), [0, 0, 1], 1e-12);
  nearVec(mat4TransformPoint(mat4RotationY(90 * D), [0, 0, 1]), [1, 0, 0], 1e-12);
  // Axis rotation agrees with the named rotations.
  for (const [axis, named] of [[[1, 0, 0], mat4RotationX], [[0, 2, 0], mat4RotationY], [[0, 0, 5], mat4RotationZ]]) {
    const a = mat4RotationAxis(axis, 0.7);
    const b = named(0.7);
    for (let i = 0; i < 16; i++) near(a[i], b[i], 1e-12);
  }
  const m = mat4Chain(mat4Translation(4, -2, 7), mat4FromYawPitchRoll(33, -12, 81), mat4Scale(INCHES_PER.mm));
  const inv = mat4Invert(m);
  const id = mat4Multiply(m, inv);
  const I = mat4Identity();
  for (let i = 0; i < 16; i++) near(id[i], I[i], 1e-9, `entry ${i}`);
  assert.equal(mat4Invert(mat4Scale(0)), null);
  // Pose round trip.
  const pose = { xIn: 1, yIn: -2, zIn: 3, yawDeg: 45, pitchDeg: 15, rollDeg: -30 };
  const back = poseOf(mat4FromPose(pose));
  for (const k of Object.keys(pose)) near(back[k], pose[k], 1e-9, k);
});

test('units and angle wrapping', () => {
  near(toInches(25.4, 'mm'), 1, 1e-12);
  near(toInches(1, 'm'), 39.37007874015748, 1e-9);
  assert.equal(toInches(3, 'in'), 3);
  assert.equal(wrapDeg(180), 180);
  assert.equal(wrapDeg(-180), 180);
  assert.equal(wrapDeg(540), 180);
  assert.equal(wrapDeg(-90), -90);
  assert.ok(Object.is(wrapDeg(-360), 0));
});
