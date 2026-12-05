// The 3D scene frame (item 8 S10; ROBOT3D-SPEC §3, §3b; plan C13): Pedro and FTC inches (z up) to the three.js world
// (meters, y up, origin at the field center) and back. One pose per frame against hand values, round trips of points,
// directions, and poses in both frames, and the matrices against the point functions.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fieldWorldBounds, frameDirToWorld, frameToWorld, frameToWorldMatrix, inToWorld, pedroDirToWorld, pedroToWorld,
  pedroToWorldMatrix, poseMatrix, poseToWorld, transformDirection, transformPoint, worldDirToFrame, worldDirToPedro,
  worldToFrame, worldToIn, worldToPedro, worldToPose, worldYawOf, wrapRad, yawQuaternion, WORLD_PER_INCH,
} from '../../src/field/3d/sceneFrame.ts';
import { pedroHeadingToFrame, pedroPointToFrame } from '../../src/field/routePlan.ts';

const S = 141.348; // BIOBUZZ, wall face to wall face (field/presets/biobuzz2026.3d.ts)
const EPS = 1e-9;
const near = (a, b, tol = EPS, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
const nearVec = (a, b, tol = EPS, msg = '') => {
  assert.equal(a.length, b.length, `${msg} length`);
  a.forEach((v, i) => near(v, b[i], tol, `${msg}[${i}]`));
};
const angleNear = (a, b, tol = EPS, msg = '') => near(wrapRad(a - b), 0, tol, msg);

// Hand values: the red start pose of verified.md (Pedro 57.924, 9.77, heading -90 deg), as also used by frames.test.mjs.
// World X = (57.924 - 70.674) * 0.0254 = -0.32385; Z = -(9.77 - 70.674) * 0.0254 = 1.5469616; yaw = -pi/2.
// The same pose in the ftc frame: (S/2 - y, x - S/2) = (60.904, -12.75), heading -90 + 90 = 0 deg.
const RED_START_PEDRO = { x: 57.924, y: 9.77, heading: -Math.PI / 2 };
const RED_START_FTC = { x: 60.904, y: -12.75, heading: 0 };
const RED_START_WORLD = [-0.32385, 0, 1.5469616];

test('units: inches to meters and back', () => {
  assert.equal(WORLD_PER_INCH, 0.0254);
  near(inToWorld(100), 2.54);
  near(worldToIn(2.54), 100);
});

test('wrapRad keeps angles in (-pi, pi] and never returns -0', () => {
  near(wrapRad(Math.PI), Math.PI);
  near(wrapRad(-Math.PI), Math.PI);
  near(wrapRad(3 * Math.PI / 2), -Math.PI / 2);
  near(wrapRad(-5 * Math.PI / 2), -Math.PI / 2);
  assert.ok(!Object.is(wrapRad(-0), -0));
  assert.ok(!Object.is(wrapRad(-2 * Math.PI), -0));
});

test('pedro frame: the red start pose lands at its hand-computed world pose', () => {
  const w = poseToWorld('pedro', S, RED_START_PEDRO);
  nearVec(w.position, RED_START_WORLD, 1e-9, 'position');
  near(w.yaw, -Math.PI / 2, 1e-12, 'yaw');
  nearVec(w.quaternion, [0, Math.sin(-Math.PI / 4), 0, Math.cos(-Math.PI / 4)], 1e-12, 'quaternion');
});

test('ftc frame: the same physical pose, given in ftc numbers, lands at the same world pose', () => {
  // The ftc numbers come from routePlan's own conversion (C13), and match the hand values above.
  const [fx, fy] = pedroPointToFrame('ftc', S, RED_START_PEDRO.x, RED_START_PEDRO.y);
  near(fx, RED_START_FTC.x, 1e-9, 'ftc x');
  near(fy, RED_START_FTC.y, 1e-9, 'ftc y');
  angleNear(pedroHeadingToFrame('ftc', RED_START_PEDRO.heading), RED_START_FTC.heading, 1e-12, 'ftc heading');
  const w = poseToWorld('ftc', S, RED_START_FTC);
  nearVec(w.position, RED_START_WORLD, 1e-9, 'position');
  near(w.yaw, -Math.PI / 2, 1e-12, 'yaw');
});

test('a raised point: the camera of frames.test.mjs (Pedro 57.924, 13.425, 14.25) in the world', () => {
  // X = -12.75 * 0.0254; Y = 14.25 * 0.0254 = 0.36195; Z = 57.249 * 0.0254 = 1.4541246.
  nearVec(pedroToWorld(S, [57.924, 13.425, 14.25]), [-0.32385, 0.36195, 1.4541246], 1e-9);
  const [fx, fy] = pedroPointToFrame('ftc', S, 57.924, 13.425);
  nearVec(frameToWorld('ftc', S, [fx, fy, 14.25]), [-0.32385, 0.36195, 1.4541246], 1e-9);
});

test('axes: Pedro +x is world +X, Pedro +y is world -Z (away from the audience), z is world +Y', () => {
  nearVec(pedroDirToWorld([1, 0, 0], 1), [1, 0, 0]);
  nearVec(pedroDirToWorld([0, 1, 0], 1), [0, 0, -1]);
  nearVec(pedroDirToWorld([0, 0, 1], 1), [0, 1, 0]);
  // ftc +x points toward the audience (routePlan.ts), so it is world +Z; ftc +y runs from red toward blue, world +X.
  nearVec(frameDirToWorld('ftc', [1, 0, 0], 1), [0, 0, 1]);
  nearVec(frameDirToWorld('ftc', [0, 1, 0], 1), [1, 0, 0]);
  // The field center is the world origin in both frames.
  nearVec(pedroToWorld(S, [S / 2, S / 2, 0]), [0, 0, 0]);
  nearVec(frameToWorld('ftc', S, [0, 0, 0]), [0, 0, 0]);
  const b = fieldWorldBounds(S);
  near(b.halfSize, (S / 2) * 0.0254);
  nearVec(b.min, [-b.halfSize, 0, -b.halfSize]);
});

test('a heading of h in Pedro faces world (cos h, 0, -sin h); worldYawOf reads it back', () => {
  for (const h of [0, 0.3, Math.PI / 2, 2.5, -1.2, Math.PI]) {
    const m = poseMatrix('pedro', S, { x: 10, y: 20, heading: h });
    const fwd = transformDirection(m, [1, 0, 0]);
    nearVec(fwd, [Math.cos(h) * WORLD_PER_INCH, 0, -Math.sin(h) * WORLD_PER_INCH], 1e-12, `forward at ${h}`);
    angleNear(worldYawOf(fwd), h, 1e-12, `yaw at ${h}`);
  }
  assert.equal(worldYawOf([0, 1, 0]), 0);
});

// Deterministic sample poses and points (no Math.random, so a failure always reproduces).
const SAMPLES = [
  { x: 0, y: 0, heading: 0, z: 0 },
  { x: 57.924, y: 9.77, heading: -Math.PI / 2, z: 0 },
  { x: 120.5, y: 33.25, heading: 2.75, z: 14.25 },
  { x: -40.1, y: 61.3, heading: -3.1, z: 4 },
  { x: 70.674, y: 70.674, heading: Math.PI, z: 43.95 },
  { x: 141.348, y: 141.348, heading: 1e-3, z: -0.589 },
];

for (const frame of ['pedro', 'ftc']) {
  test(`${frame} frame: points, directions, and poses round trip through the world`, () => {
    for (const s of SAMPLES) {
      const p = [s.x, s.y, s.z];
      nearVec(worldToFrame(frame, S, frameToWorld(frame, S, p)), p, 1e-9, `point ${p}`);
      nearVec(worldDirToFrame(frame, frameDirToWorld(frame, p)), p, 1e-9, `direction ${p}`);
      nearVec(worldDirToFrame(frame, frameDirToWorld(frame, p, 1), 1), p, 1e-12, `unit-free direction ${p}`);
      const w = poseToWorld(frame, S, s);
      const back = worldToPose(frame, S, w.position, w.yaw);
      near(back.x, s.x, 1e-9, 'x');
      near(back.y, s.y, 1e-9, 'y');
      near(back.z, s.z, 1e-9, 'z');
      angleNear(back.heading, s.heading, 1e-12, 'heading');
      // The quaternion is the yaw about +Y.
      nearVec(w.quaternion, yawQuaternion(w.yaw), 0, 'quaternion');
    }
  });

  test(`${frame} frame: the matrices agree with the point functions`, () => {
    const fm = frameToWorldMatrix(frame, S);
    for (const s of SAMPLES) {
      const p = [s.x, s.y, s.z];
      nearVec(transformPoint(fm, p), frameToWorld(frame, S, p), 1e-12, `frame matrix ${p}`);
      nearVec(transformDirection(fm, p), frameDirToWorld(frame, p), 1e-12, `frame matrix direction ${p}`);
      // The pose matrix puts the robot origin at the pose and keeps the robot's +Z as world up.
      const pm = poseMatrix(frame, S, s);
      const w = poseToWorld(frame, S, s);
      nearVec(transformPoint(pm, [0, 0, 0]), w.position, 1e-12, 'robot origin');
      nearVec(transformDirection(pm, [0, 0, 1]), [0, WORLD_PER_INCH, 0], 1e-15, 'robot up');
      angleNear(worldYawOf(transformDirection(pm, [1, 0, 0])), w.yaw, 1e-12, 'robot forward');
      // A point 10 in ahead of and 5 in left of the robot, through the matrix and through the heading by hand.
      const h = s.heading;
      const ahead = [s.x + 10 * Math.cos(h) - 5 * Math.sin(h), s.y + 10 * Math.sin(h) + 5 * Math.cos(h), s.z + 2];
      if (frame === 'pedro') nearVec(transformPoint(pm, [10, 5, 2]), frameToWorld(frame, S, ahead), 1e-12, 'robot point');
    }
  });
}

test('ftc frame: a robot point through the pose matrix matches the Pedro pose of the same robot', () => {
  const pedroPose = { x: 30, y: 100, heading: 0.7, z: 1 };
  const [fx, fy] = pedroPointToFrame('ftc', S, pedroPose.x, pedroPose.y);
  const ftcPose = { x: fx, y: fy, heading: pedroHeadingToFrame('ftc', pedroPose.heading), z: 1 };
  const a = poseMatrix('pedro', S, pedroPose);
  const b = poseMatrix('ftc', S, ftcPose);
  a.forEach((v, i) => near(v, b[i], 1e-12, `element ${i}`));
});

test('the Pedro matrix is a proper rotation (determinant +k^3), so normals and winding survive', () => {
  for (const m of [pedroToWorldMatrix(S), frameToWorldMatrix('ftc', S)]) {
    const det =
      m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
    near(det, WORLD_PER_INCH ** 3, 1e-15);
  }
});

test('worldToPedro inverts pedroToWorld, worldDirToPedro inverts pedroDirToWorld', () => {
  for (const p of [[0, 0, 0], [12.5, 130, 7.25], [-3, 200, -1]]) {
    nearVec(worldToPedro(S, pedroToWorld(S, p)), p, 1e-9);
    nearVec(worldDirToPedro(pedroDirToWorld(p)), p, 1e-9);
  }
});
