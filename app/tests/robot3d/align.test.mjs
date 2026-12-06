// Unit tests for the alignment math (item 8 S7): shared/cad/align.ts.
// Hand cases per axis convention (Z up and Y up, forward along each plan axis and a picked face normal), the unit guess
// (an 18 x 18 in robot drawn in mm guessed as mm, a meters model, stated units skip the guess), the tracking point origin
// (C10), the floor offset, the GLB meters round trip, and the 1 in edge of sizeCheck.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  alignedBBox,
  alignModel,
  DEFAULT_FRAME_IN,
  FACE_MIN_HORIZONTAL,
  forwardAxesFor,
  forwardFromFaceNormal,
  forwardYawRad,
  glbScaleFor,
  guessUnits,
  planSides,
  resolveUpAxis,
  sizeCheck,
  SIZE_TOLERANCE_IN,
  transformBBox,
  transformPositionsBBox,
} from '../../shared/cad/align.ts';
import { metersPerUnit } from '../../shared/cad/glbWrite.ts';
import { parseRobot3d, emptyRobot3d } from '../../shared/robot3d.ts';
import { INCHES_PER, mat4Multiply, mat4Scale, mat4TransformPoint, poiToMechanism } from '../../shared/robot3dFrames.ts';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
const nearVec = (a, b, tol = 1e-9, msg = '') => b.forEach((v, i) => near(a[i], v, tol, `${msg}[${i}]`));
const box = (min, max) => ({ min, max });

// A synthetic robot body (not any real team's robot): 18 in front to back along the model's forward axis, 14 in side to
// side, 12 in tall, sitting 2 in above the model origin, with a nose marker at the front center at mid height.
// Expressed in each convention below; robot-frame expectations are the same for every one.
const L = 18, W = 14, H = 12;

test('Z up, forward +X (inches): identity turn, center to origin, floor to z = 0', () => {
  const { alignment, robotBBox } = alignModel({ bbox: box([10, -7, 2], [28, 7, 14]), units: 'in', upAxis: 'z', forward: '+x' });
  nearVec(robotBBox.min, [-L / 2, -W / 2, 0]);
  nearVec(robotBBox.max, [L / 2, W / 2, H]);
  // The nose (front center, mid height) lands on +X.
  nearVec(mat4TransformPoint(alignment.matrix, [28, 0, 8]), [L / 2, 0, H / 2]);
  assert.deepEqual(alignment.forward, [1, 0, 0]);
  assert.equal(alignment.units, 'in');
  assert.equal(alignment.upAxis, 'z');
  assert.equal(alignment.floorOffsetIn, 0);
  assert.deepEqual([alignment.matrix[3], alignment.matrix[7], alignment.matrix[11], alignment.matrix[15]], [0, 0, 0, 1]);
});

test('Z up, forward -X: a half turn', () => {
  // The model faces -X: its nose is at x = -9.
  const { alignment, robotBBox } = alignModel({ bbox: box([-9, -7, 0], [9, 7, 12]), units: 'in', upAxis: 'z', forward: '-x' });
  nearVec(mat4TransformPoint(alignment.matrix, [-9, 0, 6]), [9, 0, 6]);
  // The model's +Y (its right, facing -X) becomes robot -Y.
  nearVec(mat4TransformPoint(alignment.matrix, [0, 7, 0]), [0, -7, 0]);
  nearVec(robotBBox.min, [-9, -7, 0]);
  nearVec(robotBBox.max, [9, 7, 12]);
});

test('Z up, forward +Y and -Y: quarter turns, length and width swap', () => {
  // Facing +Y: 18 long along Y, 14 wide along X.
  const plus = alignModel({ bbox: box([-7, -9, 0], [7, 9, 12]), units: 'in', upAxis: 'z', forward: '+y' });
  nearVec(mat4TransformPoint(plus.alignment.matrix, [0, 9, 6]), [9, 0, 6]);
  nearVec(mat4TransformPoint(plus.alignment.matrix, [-7, 0, 0]), [0, 7, 0]); // facing +Y, -X is the model's left
  nearVec(plus.robotBBox.min, [-9, -7, 0]);
  nearVec(plus.robotBBox.max, [9, 7, 12]);
  near(forwardYawRad([0, 1, 0], 'z'), -Math.PI / 2);

  const minus = alignModel({ bbox: box([-7, -9, 0], [7, 9, 12]), units: 'in', upAxis: 'z', forward: '-y' });
  nearVec(mat4TransformPoint(minus.alignment.matrix, [0, -9, 6]), [9, 0, 6]);
  nearVec(mat4TransformPoint(minus.alignment.matrix, [7, 0, 0]), [0, 7, 0]);
  near(forwardYawRad([0, -1, 0], 'z'), Math.PI / 2);
});

test('Y up: up becomes +Z, forward along -Z and +X', () => {
  // glTF style: Y up, the model faces -Z. Height along Y (2 to 14), length along Z, width along X.
  const a = alignModel({ bbox: box([-7, 2, -9], [7, 14, 9]), units: 'in', upAxis: 'y', forward: '-z' });
  nearVec(a.robotBBox.min, [-9, -7, 0]);
  nearVec(a.robotBBox.max, [9, 7, 12]);
  nearVec(mat4TransformPoint(a.alignment.matrix, [0, 8, -9]), [9, 0, 6]); // the nose
  nearVec(mat4TransformPoint(a.alignment.matrix, [0, 14, 0]), [0, 0, 12]); // the top
  nearVec(mat4TransformPoint(a.alignment.matrix, [-7, 8, 0]), [0, 7, 6]); // facing -Z with Y up, -X is the left

  // Y up, facing +X: length along X, width along Z.
  const b = alignModel({ bbox: box([-9, 0, -7], [9, 12, 7]), units: 'in', upAxis: 'y', forward: '+x' });
  nearVec(mat4TransformPoint(b.alignment.matrix, [9, 6, 0]), [9, 0, 6]);
  nearVec(mat4TransformPoint(b.alignment.matrix, [0, 0, -7]), [0, 7, 0]); // Y up: model -Z is robot +Y
  nearVec(b.robotBBox.min, [-9, -7, 0]);
  nearVec(b.robotBBox.max, [9, 7, 12]);
});

test('forward axis choices exclude the up axis; resolveUpAxis defaults to Z', () => {
  assert.deepEqual(forwardAxesFor('z'), ['+x', '-x', '+y', '-y']);
  assert.deepEqual(forwardAxesFor('y'), ['+x', '-x', '+z', '-z']);
  assert.equal(resolveUpAxis(null), 'z');
  assert.equal(resolveUpAxis(undefined), 'z');
  assert.equal(resolveUpAxis('y'), 'y');
  // An up axis as forward has no plan part: the model's +X is kept.
  const a = alignModel({ bbox: box([-9, -7, 0], [9, 7, 12]), units: 'in', upAxis: 'z', forward: '+z' });
  assert.deepEqual(a.alignment.forward, [1, 0, 0]);
  nearVec(mat4TransformPoint(a.alignment.matrix, [9, 0, 6]), [9, 0, 6]);
});

test('a picked face normal: flattened into the plan, rejected near flat, and turned onto +X', () => {
  // A front face tilted back 30 degrees, facing 45 degrees between +X and +Y (Z up).
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  const normal = [c * Math.SQRT1_2 * 3, c * Math.SQRT1_2 * 3, s * 3]; // any length
  const f = forwardFromFaceNormal(normal, 'z');
  nearVec(f, [Math.SQRT1_2, Math.SQRT1_2, 0]);
  near(forwardYawRad(f, 'z'), -Math.PI / 4);
  // A top face, and one 5 degrees off flat, say nothing about forward; 15 degrees off flat does.
  assert.equal(forwardFromFaceNormal([0, 0, 1], 'z'), null);
  assert.equal(forwardFromFaceNormal([Math.sin(5 * Math.PI / 180), 0, Math.cos(5 * Math.PI / 180)], 'z'), null);
  assert.ok(forwardFromFaceNormal([Math.sin(15 * Math.PI / 180), 0, Math.cos(15 * Math.PI / 180)], 'z'));
  near(FACE_MIN_HORIZONTAL, Math.sin(10 * Math.PI / 180));
  assert.equal(forwardFromFaceNormal([0, 0, 0], 'z'), null);
  // Y up: the up part is Y.
  nearVec(forwardFromFaceNormal([0, 5, -1], 'y'), [0, 0, -1]);

  // A square plate 10 x 10 turned 45 degrees in the model, picked face toward (+1, +1): the vertices give the exact box,
  // a 10 x 10 square in the robot frame, and the plate's front edge midpoint lands on +X.
  const h = 5 * Math.SQRT2;
  const verts = new Float32Array([h, 0, 0, 0, h, 0, -h, 0, 0, 0, -h, 0, h, 0, 1, 0, h, 1, -h, 0, 1, 0, -h, 1]);
  const bbox = box([-h, -h, 0], [h, h, 1]);
  const exact = alignModel({ bbox, positions: [verts], units: 'in', upAxis: 'z', forward: f });
  nearVec(exact.robotBBox.min, [-5, -5, 0], 1e-5);
  nearVec(exact.robotBBox.max, [5, 5, 1], 1e-5);
  nearVec(mat4TransformPoint(exact.alignment.matrix, [h / 2, h / 2, 0]), [5, 0, 0], 1e-5);
  nearVec(exact.alignment.forward, [Math.SQRT1_2, Math.SQRT1_2, 0]);
  // Without vertices the box of the turned box is larger (the corner at (h, h) turns to (h * sqrt 2, 0): 20 on a side), never smaller.
  const loose = alignModel({ bbox, units: 'in', upAxis: 'z', forward: f });
  near(loose.robotBBox.max[0] - loose.robotBBox.min[0], 2 * h * Math.SQRT2, 1e-6);
  assert.ok(loose.robotBBox.max[0] - loose.robotBBox.min[0] > 10);
  // A raw tilted normal passed as forward is stored flattened, as the matrix uses it.
  const raw = alignModel({ bbox, units: 'in', upAxis: 'z', forward: normal });
  nearVec(raw.alignment.forward, [Math.SQRT1_2, Math.SQRT1_2, 0]);
  nearVec(raw.alignment.matrix, loose.alignment.matrix);
});

test('origin = the tracking point (C10): the frame center lands at -trackingOffset', () => {
  const trackingOffset = { xIn: 2, yIn: -1.5 };
  const { alignment, robotBBox } = alignModel({ bbox: box([-9, -7, 0], [9, 7, 12]), units: 'in', upAxis: 'z', trackingOffset });
  nearVec(mat4TransformPoint(alignment.matrix, [0, 0, 0]), [-2, 1.5, 0]);
  nearVec(robotBBox.min, [-11, -5.5, 0]);
  nearVec(robotBBox.max, [7, 8.5, 12]);
  // A model point read as a POI converts back to the frame center with mechanism point = POI + trackingOffset.
  const nose = mat4TransformPoint(alignment.matrix, [9, 0, 6]);
  const mech = poiToMechanism({ name: 'Nose', xIn: nose[0], yIn: nose[1], yawDeg: 0 }, trackingOffset);
  near(mech.xIn, 9);
  near(mech.yIn, 0);
  // centerIn overrides the box center (an arm out to one side).
  const arm = alignModel({ bbox: box([-9, -7, 0], [9, 13, 12]), units: 'in', upAxis: 'z', centerIn: { xIn: 0, yIn: 0 } });
  nearVec(mat4TransformPoint(arm.alignment.matrix, [0, 0, 0]), [0, 0, 0]);
});

test('floor = the lowest point plus the offset', () => {
  const { alignment, robotBBox } = alignModel({ bbox: box([-9, -7, -3], [9, 7, 9]), units: 'in', upAxis: 'z', floorOffsetIn: 0.5 });
  near(robotBBox.min[2], -0.5);
  near(robotBBox.max[2], 11.5);
  near(mat4TransformPoint(alignment.matrix, [0, 0, -2.5])[2], 0);
  assert.equal(alignment.floorOffsetIn, 0.5);
});

test('an 18 x 18 in robot modeled in mm is guessed as mm and aligned in inches', () => {
  const mm = 18 * 25.4; // 457.2
  const bbox = box([0, 0, 0], [mm, mm, 300]);
  const g = guessUnits(bbox, { w: 18, l: 18 });
  assert.equal(g.units, 'mm');
  assert.equal(g.guessed, true);
  assert.equal(g.sure, true);
  near(g.ratio, 1, 1e-9);
  // The same with no frame configured (the 18 in default) and with a bumpered model on a 16 in frame.
  assert.equal(guessUnits(bbox, null).units, 'mm');
  assert.equal(DEFAULT_FRAME_IN, 18);
  assert.equal(guessUnits(box([0, 0, 0], [mm, mm, 300]), { w: 16, l: 16 }).units, 'mm');

  const { alignment, robotBBox } = alignModel({ bbox, units: g.units, upAxis: 'z' });
  nearVec(robotBBox.min, [-9, -9, 0], 1e-9);
  nearVec(robotBBox.max, [9, 9, 300 / 25.4], 1e-9);
  near(alignment.matrix[0], INCHES_PER.mm);
  assert.equal(sizeCheck(robotBBox, { w: 18, l: 18 }, 0), null);
});

test('a meters model is guessed as m; inches as in; stated units skip the guess', () => {
  const m = box([-0.2, -0.2, 0], [0.2, 0.2, 0.35]); // about 15.7 in square
  const g = guessUnits(m, { w: 18, l: 18 });
  assert.equal(g.units, 'm');
  assert.equal(g.sure, true);
  near(g.ratio, (0.4 * 1000 / 25.4) / 18, 1e-9);
  assert.equal(guessUnits(box([0, 0, 0], [17.5, 16, 14]), { w: 18, l: 18 }).units, 'in');
  // Y up: the plan is X and Z (a tall model must not decide by its height).
  assert.deepEqual(planSides(box([0, 0, 0], [1, 2, 3]), 'y'), [1, 3]);
  assert.deepEqual(planSides(box([0, 0, 0], [1, 2, 3]), 'z'), [1, 2]);
  // STEP is exact: a stated unit is kept even when the size looks wrong.
  const stated = guessUnits(box([0, 0, 0], [457.2, 457.2, 300]), { w: 18, l: 18 }, { known: 'in' });
  assert.equal(stated.units, 'in');
  assert.equal(stated.guessed, false);
  assert.equal(stated.sure, true);
  // A box far from any robot size is guessed but not sure (the import asks); an empty box falls back to inches.
  const odd = guessUnits(box([0, 0, 0], [2000, 2000, 10]), { w: 18, l: 18 });
  assert.equal(odd.units, 'mm');
  assert.equal(odd.sure, false);
  const empty = guessUnits({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }, { w: 18, l: 18 });
  assert.deepEqual(empty, { units: 'in', guessed: true, sure: false, ratio: null });
});

test('the GLB holds meters: glbScaleFor and the renderer scale round trip to the same robot point', () => {
  for (const units of ['in', 'mm', 'm']) {
    const s = INCHES_PER[units];
    const half = 9 / s;
    const { alignment } = alignModel({ bbox: box([-half, -half, 0], [half, half, 12 / s]), units, upAxis: 'z' });
    assert.equal(glbScaleFor(alignment), metersPerUnit(units));
    const modelPoint = [half, 0, 6 / s];
    const glbPoint = modelPoint.map((v) => v * glbScaleFor(alignment)); // what glbWrite stores
    // field/3d/robotMesh.ts modelToRobotMatrix: meters to the alignment's units, then its matrix.
    const glbToRobot = mat4Multiply(alignment.matrix, mat4Scale(1 / metersPerUnit(units)));
    nearVec(mat4TransformPoint(glbToRobot, glbPoint), [9, 0, 6], 1e-9, units);
  }
});

test('the alignment parses back from the sidecar unchanged', () => {
  const { alignment } = alignModel({ bbox: box([-7, 2, -9], [7, 14, 9]), units: 'mm', upAxis: 'y', forward: '-z', floorOffsetIn: 0.25, trackingOffset: { xIn: 1, yIn: 0 } });
  const r = { ...emptyRobot3d('Test'), alignment };
  const back = parseRobot3d(JSON.parse(JSON.stringify(r)));
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.value.alignment, alignment);
  // alignedBBox from the stored matrix agrees with the result box (quarter turns are exact).
  const { robotBBox } = alignModel({ bbox: box([-7, 2, -9], [7, 14, 9]), units: 'mm', upAxis: 'y', forward: '-z', floorOffsetIn: 0.25, trackingOffset: { xIn: 1, yIn: 0 } });
  const again = alignedBBox(alignment, box([-7, 2, -9], [7, 14, 9]));
  nearVec(again.min, robotBBox.min, 1e-9);
  nearVec(again.max, robotBBox.max, 1e-9);
});

test('transformBBox and transformPositionsBBox agree for an axis turn', () => {
  const { alignment } = alignModel({ bbox: box([0, 0, 0], [4, 2, 1]), units: 'in', upAxis: 'z', forward: '+y' });
  const verts = new Float32Array([0, 0, 0, 4, 2, 1, 4, 0, 0, 0, 2, 1]);
  const a = transformBBox(alignment.matrix, box([0, 0, 0], [4, 2, 1]));
  const b = transformPositionsBBox(alignment.matrix, [verts]);
  nearVec(a.min, b.min);
  nearVec(a.max, b.max);
});

test('sizeCheck: fits within 1 in, the 1 in edge, and a plain sentence with units past it', () => {
  const frame = { w: 18, l: 18 };
  const robot = (len, wid) => box([-len / 2, -wid / 2, 0], [len / 2, wid / 2, 12]);
  assert.equal(SIZE_TOLERANCE_IN, 1);
  assert.equal(sizeCheck(robot(18, 18), frame, 0), null);
  // Exactly 1 in off on either side still fits (off by more than 1 in warns).
  assert.equal(sizeCheck(robot(19, 17), frame, 0), null);
  assert.equal(sizeCheck(robot(17, 19), frame, 0), null);
  const over = sizeCheck(robot(19.05, 18), frame, 0);
  assert.equal(over, 'The model is 19.05 in long and 18 in wide, but the robot configuration says 18 in long and 18 in wide. Check the units, or update the frame size in the robot configuration.');
  assert.ok(sizeCheck(robot(18, 16.9), frame, 0));
  // Two decimals keep the difference visible: 19.04 in does not read as 19 in.
  assert.match(sizeCheck(robot(19.04, 18), frame, 0), /^The model is 19\.04 in long and 18 in wide,/);
});

test('sizeCheck: bumpers, a model drawn without them, sideways, and wrong units', () => {
  const frame = { w: 16, l: 17 };
  const robot = (len, wid) => box([-len / 2, -wid / 2, 0], [len / 2, wid / 2, 12]);
  // Frame plus 1 in bumpers on every side: 19 long and 18 wide.
  assert.equal(sizeCheck(robot(19, 18), frame, 1), null);
  // The same model without its bumpers fits the frame.
  assert.equal(sizeCheck(robot(17.5, 16), frame, 1), null);
  assert.equal(
    sizeCheck(robot(22, 18), frame, 1),
    'The model is 22 in long and 18 in wide, but the robot configuration says 19 in long and 18 in wide with bumpers. Check the units, or update the frame size in the robot configuration.',
  );
  // Length and width swapped: the forward direction is a quarter turn off.
  assert.equal(
    sizeCheck(robot(14, 18), { w: 14, l: 18 }, 0),
    'The model is 14 in long and 18 in wide, but the robot configuration says 18 in long and 14 in wide. It looks turned sideways, so check the forward direction.',
  );
  // An inch model read as mm: tiny.
  assert.equal(
    sizeCheck(robot(17 / 25.4, 16 / 25.4), frame, 0),
    'The model is 0.67 in long and 0.63 in wide, but the robot configuration says 17 in long and 16 in wide. Check the units.',
  );
  // Nothing to compare: no frame size or an empty box.
  assert.equal(sizeCheck(robot(30, 30), null, 0), null);
  assert.equal(sizeCheck(robot(30, 30), { w: 0, l: 18 }, 0), null);
  assert.equal(sizeCheck({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }, frame, 0), null);
});
