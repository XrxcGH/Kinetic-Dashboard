// The robot, pose objects, and layer registry of the 3D field (item 8 S12; ROBOT3D-SPEC §3; plan C11, C12):
// src/field/3d/{robotMesh, poseObjects, layers}.ts. The box size from the robot configuration with and without
// bumpers, the model placement matrix, a meshopt-compressed GLB read through GLTFLoader (and the box fallback), the
// ghost transforms per frame against hand values, the trail, the layer ids with the reserved expansion box, and
// disposal of everything built.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import { makeDoc, makePart } from '../../shared/cad/meshDoc.ts';
import { writeGlb } from '../../shared/cad/glbWrite.ts';
import {
  bumperColor, buildRobotBox, createRobotMesh, frontMarkerPoints, loadRobotModel, modelToRobotMatrix, robotBoxDims,
  robotBoxPieces, robotColorsFrom, ROBOT_BOX_HEIGHT_IN, ROBOT_MESH_MESSAGES,
} from '../../src/field/3d/robotMesh.ts';
import {
  GHOST_KINDS, POSE_OBJECT_LABEL, PoseObjects, poseColorsFrom, poseLayerImpls, poseObjectSpecs, poseTopicsOf, readPose,
  topicFrame, trailWorldPositions,
} from '../../src/field/3d/poseObjects.ts';
import {
  defaultLayerVisibility, isLayerId, LAYER_IDS, LAYERS, LayerRegistry, layerOrder, parseLayerVisibility, RESERVED_LAYER_IDS,
} from '../../src/field/3d/layers.ts';
import { pedroToWorld, poseMatrix, transformPoint, WORLD_PER_INCH } from '../../src/field/3d/sceneFrame.ts';

const S = 141.348;
const EPS = 1e-9;
const near = (a, b, tol = EPS, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
const nearVec = (a, b, tol = EPS, msg = '') => {
  assert.equal(a.length, b.length, `${msg} length`);
  a.forEach((v, i) => near(v, b[i], tol, `${msg}[${i}]`));
};

const FIELD_COLORS = { aluminum: '#808080', structure: '#404040', neutral: '#101010', red: '#cc2222', blue: '#2255cc' };
const COLORS = robotColorsFrom(FIELD_COLORS);
const POSE_COLORS = poseColorsFrom({ accent: '#7744aa', alt: '#2288aa', warn: '#cc8800', muted: '#888888' });

/** Every geometry and material under `root`, with a flag set when three's 'dispose' event fires on it. */
function watchDisposal(root) {
  const seen = new Map();
  root.traverse((o) => {
    const items = [o.geometry, ...(Array.isArray(o.material) ? o.material : [o.material])].filter(Boolean);
    for (const it of items) {
      if (seen.has(it)) continue;
      seen.set(it, false);
      it.addEventListener('dispose', () => seen.set(it, true));
    }
  });
  return () => [...seen.values()];
}

// ------------------------------------------------------------------------------------------------ box dimensions

test('box size: frame plus bumpers from the project fields (C11)', () => {
  const d = robotBoxDims({ robot: { w: 17.5, l: 19 }, frameIn: { w: 15, l: 16.5 }, bumperIn: 1.25, trackingOffset: { xIn: 2, yIn: -1 } });
  assert.equal(d.source, 'project');
  assert.deepEqual(d.frame, { w: 15, l: 16.5 });
  assert.equal(d.bumperIn, 1.25);
  assert.deepEqual(d.outer, { w: 17.5, l: 19 });
  // the frame center sits at -trackingOffset in the robot frame (origin = the pose point)
  assert.deepEqual(d.center, { x: -2, y: 1 });
  assert.equal(d.heightIn, ROBOT_BOX_HEIGHT_IN);

  const pieces = robotBoxPieces(d);
  assert.deepEqual(pieces.map((p) => p.part), ['frame', 'bumperFront', 'bumperBack', 'bumperLeft', 'bumperRight']);
  const frame = pieces[0];
  assert.deepEqual(frame.size.slice(0, 2), [16.5, 15]); // x = length (forward), y = width (left)
  assert.deepEqual(frame.center.slice(0, 2), [-2, 1]);
  const [, front, back, left, right] = pieces;
  // front and back span the full outer width; left and right run along the frame (corners covered once)
  assert.deepEqual(front.size.slice(0, 2), [1.25, 17.5]);
  assert.deepEqual(left.size.slice(0, 2), [16.5, 1.25]);
  near(front.center[0], -2 + 16.5 / 2 + 0.625);
  near(back.center[0], -2 - 16.5 / 2 - 0.625);
  near(left.center[1], 1 + 15 / 2 + 0.625);
  near(right.center[1], 1 - 15 / 2 - 0.625);
  // the outer extent along x is the outer length
  near(front.center[0] + front.size[0] / 2 - (back.center[0] - back.size[0] / 2), 19);
});

test('box size without bumpers: the frame only, no bumper pieces', () => {
  const d = robotBoxDims({ robot: { w: 18, l: 16 }, frameIn: { w: 18, l: 16 }, bumperIn: 0 });
  assert.equal(d.bumperIn, 0);
  assert.deepEqual(d.outer, { w: 18, l: 16 });
  assert.deepEqual(d.center, { x: 0, y: 0 });
  assert.deepEqual(robotBoxPieces(d).map((p) => p.part), ['frame']);
});

test('box size from an older project (robot only, bumpers included): the frame is robot less the bumpers', () => {
  assert.deepEqual(robotBoxDims({ robot: { w: 17.5, l: 19 }, bumperIn: 1.25 }).frame, { w: 15, l: 16.5 });
  // no bumper field: robot is the frame
  const old = robotBoxDims({ robot: { w: 17.5, l: 19 } });
  assert.deepEqual(old.frame, { w: 17.5, l: 19 });
  assert.equal(old.bumperIn, 0);
  // bumpers thicker than the robot: the outline is drawn as the frame
  assert.deepEqual(robotBoxDims({ robot: { w: 4, l: 4 }, bumperIn: 3 }).frame, { w: 4, l: 4 });
});

test('box size with no project or a bad size: the 18 in default, no bumpers', () => {
  for (const p of [null, undefined, { robot: { w: 0, l: 18 } }, { robot: { w: Number.NaN, l: 18 } }]) {
    const d = robotBoxDims(p);
    assert.equal(d.source, 'default');
    assert.deepEqual(d.frame, { w: 18, l: 18 });
    assert.equal(d.bumperIn, 0);
  }
  assert.deepEqual(robotBoxDims(null, { defaultSizeIn: 16, heightIn: 10 }).frame, { w: 16, l: 16 });
  assert.equal(robotBoxDims(null, { heightIn: 10 }).heightIn, 10);
});

test('the front marker points forward (+X) on top of the frame', () => {
  const d = robotBoxDims({ robot: { w: 18, l: 18 }, frameIn: { w: 18, l: 18 }, bumperIn: 0, trackingOffset: { xIn: 0, yIn: 3 } });
  const [tip, a, b] = frontMarkerPoints(d);
  assert.ok(tip[0] > a[0] && tip[0] > b[0], 'the tip is the front-most point');
  near(tip[1], d.center.y);
  assert.ok(tip[0] <= d.center.x + d.frame.l / 2, 'inside the frame');
  assert.ok(tip[2] > d.heightIn);
});

// ------------------------------------------------------------------------------------------------ the robot mesh

test('the box robot: alliance-colored bumpers, recolor in place, pose matrix, full dispose', () => {
  const d = robotBoxDims({ robot: { w: 17.5, l: 19 }, frameIn: { w: 15, l: 16.5 }, bumperIn: 1.25 });
  const robot = buildRobotBox(d, COLORS, 'red');
  assert.equal(robot.kind, 'box');
  const bumpers = [];
  robot.root.traverse((o) => o.userData.part?.startsWith('bumper') && bumpers.push(o));
  assert.equal(bumpers.length, 4);
  assert.equal(`#${bumpers[0].material.color.getHexString()}`, FIELD_COLORS.red);
  assert.ok(bumpers.every((b) => b.userData.alliance === 'red'), 'the alliance is in userData too (never color alone)');
  robot.setAlliance('blue');
  assert.equal(`#${bumpers[0].material.color.getHexString()}`, FIELD_COLORS.blue);
  assert.ok(bumpers.every((b) => b.userData.alliance === 'blue'));
  robot.setAlliance(null);
  assert.equal(`#${bumpers[0].material.color.getHexString()}`, FIELD_COLORS.structure);
  assert.equal(bumperColor(COLORS, 'red'), FIELD_COLORS.red);

  const pose = { x: 30, y: 40, heading: Math.PI / 4 };
  robot.setPose('pedro', S, pose);
  assert.deepEqual(robot.root.matrix.toArray(), poseMatrix('pedro', S, pose));

  const parent = new Group();
  parent.add(robot.root);
  const disposed = watchDisposal(robot.root);
  robot.dispose();
  assert.equal(robot.root.parent, null);
  assert.ok(disposed().length >= 4 && disposed().every(Boolean), 'every geometry and material freed');
});

test('model placement: meters to the sidecar units, then the alignment matrix', () => {
  // no alignment: meters to inches
  const m0 = modelToRobotMatrix(null);
  nearVec(transformPoint(m0, [1, 0, 0]), [1 / WORLD_PER_INCH, 0, 0], 1e-9);
  // identity alignment in mm: 1 m of model = 1000 mm = 1000 robot inches (the matrix maps mm to inches as given)
  const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  nearVec(transformPoint(modelToRobotMatrix({ matrix: id, units: 'mm' }), [1, 0, 0]), [1000, 0, 0], 1e-6);
  // a mm model scaled to inches and moved 2 in up: 25.4 mm (0.0254 m) lands at 1 in forward, 2 in up
  const mmToIn = [1 / 25.4, 0, 0, 0, 0, 1 / 25.4, 0, 0, 0, 0, 1 / 25.4, 0, 0, 0, 2, 1];
  nearVec(transformPoint(modelToRobotMatrix({ matrix: mmToIn, units: 'mm' }), [0.0254, 0, 0]), [1, 0, 2], 1e-9);
  // a broken matrix is ignored
  nearVec(transformPoint(modelToRobotMatrix({ matrix: [1, 2], units: 'in' }), [1, 0, 0]), [1 / WORLD_PER_INCH, 0, 0], 1e-9);
});

/** A 1 in tetrahedron written by the import's GLB writer (meshopt compressed and quantized by default). */
async function tinyGlb(compress = true) {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const indices = new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
  const doc = makeDoc('stl', [makePart('Chassis', positions, indices, { color: [0.5, 0.5, 0.5] }), makePart('Lift arm', positions.map((v) => v + 2), indices, { color: [0.8, 0.1, 0.1] })], { units: 'in' });
  return (await writeGlb(doc, { compress, components: ['Lift arm'] })).bytes;
}

for (const compress of [true, false]) {
  test(`a robot GLB reads through GLTFLoader${compress ? ' with MeshoptDecoder (EXT_meshopt_compression)' : ' (plain)'}`, async () => {
    const dims = robotBoxDims(null);
    const robot = await loadRobotModel({ bytes: await tinyGlb(compress), alignment: { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], units: 'in' }, hidden: ['Lift arm'] }, dims);
    assert.equal(robot.kind, 'model');
    assert.equal(robot.dims, dims);
    const meshes = [];
    robot.root.traverse((o) => o.isMesh && meshes.push(o));
    assert.equal(meshes.length, 2);
    // hidden parts stay in the file but are not drawn, matched by the part name as written (GLTFLoader renames the node
    // "Lift_arm" and keeps "Lift arm" in userData.name)
    let arm = null;
    robot.root.traverse((o) => (o.userData.name === 'Lift arm' ? (arm = o) : null));
    assert.ok(arm && arm.visible === false);
    assert.equal(arm.name, 'Lift_arm');
    // the model's 1 in vertex lands 1 in forward in the robot frame (meters back to inches)
    robot.root.updateMatrixWorld(true);
    const chassis = meshes.find((m) => m.visible && m.parent?.visible !== false && m.name !== 'Lift_arm');
    const pos = chassis.geometry.getAttribute('position');
    let maxX = -Infinity;
    const v = chassis.position.clone();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(chassis.matrixWorld);
      maxX = Math.max(maxX, v.x);
    }
    near(maxX, 1, 0.01, 'robot-frame inches');
    const disposed = watchDisposal(robot.root);
    robot.dispose();
    assert.ok(disposed().every(Boolean));
  });
}

test('createRobotMesh: the box when there is no model, and the box with a message when the model cannot be read', async () => {
  const dims = robotBoxDims({ robot: { w: 18, l: 18 } });
  const plain = await createRobotMesh({ dims, colors: COLORS, alliance: 'blue' });
  assert.equal(plain.mesh.kind, 'box');
  assert.equal(plain.fallback, null);
  plain.mesh.dispose();
  const bad = await createRobotMesh({ model: { bytes: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) }, dims, colors: COLORS });
  assert.equal(bad.mesh.kind, 'box');
  assert.equal(bad.fallback, ROBOT_MESH_MESSAGES.modelUnreadable);
  assert.match(bad.fallback, /^[A-Z][^!]*\.$/);
  bad.mesh.dispose();
  const good = await createRobotMesh({ model: { bytes: await tinyGlb() }, dims, colors: COLORS });
  assert.equal(good.mesh.kind, 'model');
  assert.equal(good.fallback, null);
  good.mesh.dispose();
});

// ------------------------------------------------------------------------------------------------ poses

const topic = (name, meta, kind = 'pose') => ({ name, type: 'number[]', writable: false, kind, meta });
const TOPICS = {
  'Field/Robot': topic('Field/Robot', { frame: 'pedro' }),
  'Field/Vision': topic('Field/Vision', { role: 'visionPose', frame: 'ftc' }),
  'Field/Target': topic('Field/Target', undefined),
};

// Hand values (sceneFrame.test.mjs): the red start pose, Pedro (57.924, 9.77, -90 deg) = FTC (60.904, -12.75, 0 deg),
// world (-0.32385, 0, 1.5469616), yaw -pi/2.
const RED_START_PEDRO = [57.924, 9.77, -Math.PI / 2];
const RED_START_FTC = [60.904, -12.75, 0];
const RED_START_WORLD = [-0.32385, 0, 1.5469616];

test('pose topics: main by poseRank, the vision ghost by role, the target by Field/Target; a ghost is never the main', () => {
  assert.deepEqual(poseTopicsOf(TOPICS), { main: 'Field/Robot', vision: 'Field/Vision', target: 'Field/Target' });
  // a robot whose only pose is the vision pose draws it as the robot, with no vision ghost
  assert.deepEqual(poseTopicsOf({ 'Field/Vision': TOPICS['Field/Vision'] }), { main: 'Field/Vision', vision: undefined, target: undefined });
  // the targetPose role wins over the Field/Target name
  const withRole = { ...TOPICS, 'Follower/Goal': topic('Follower/Goal', { role: 'targetPose' }) };
  assert.equal(poseTopicsOf(withRole).target, 'Follower/Goal');
  // overrides
  assert.deepEqual(poseTopicsOf(TOPICS, { main: 'Field/Target' }), { main: 'Field/Target', vision: 'Field/Vision', target: undefined });
});

test('readPose and topicFrame', () => {
  assert.deepEqual(readPose([1, 2, 0.5]), { x: 1, y: 2, heading: 0.5 });
  assert.deepEqual(readPose([1, 2]), { x: 1, y: 2, heading: 0 });
  assert.equal(readPose([1]), null);
  assert.equal(readPose(['1', 2]), null);
  assert.equal(readPose([Number.NaN, 2, 0]), null);
  assert.equal(readPose(null), null);
  assert.equal(topicFrame(TOPICS['Field/Vision']), 'ftc');
  assert.equal(topicFrame(TOPICS['Field/Target']), 'pedro');
  assert.equal(topicFrame(TOPICS['Field/Target'], 'ftc'), 'ftc');
});

test('ghost transforms per frame: the same physical pose lands on the same world pose (hand values)', () => {
  const trails = { getTrail: () => [], getStartPose: (n) => (n === 'Field/Robot' ? { t: 0, x: 10, y: 20, h: Math.PI / 2 } : undefined) };
  const values = { 'Field/Robot': RED_START_PEDRO, 'Field/Vision': RED_START_FTC, 'Field/Target': [70.674, 70.674, Math.PI] };
  const specs = poseObjectSpecs({ topics: TOPICS, values, S }, trails);
  assert.deepEqual(specs.map((s) => s.id), ['robot', 'vision', 'target', 'start']);
  const by = Object.fromEntries(specs.map((s) => [s.id, s]));
  assert.equal(by.vision.frame, 'ftc');
  assert.equal(by.robot.frame, 'pedro');
  for (const id of ['robot', 'vision']) {
    nearVec(by[id].world.position, RED_START_WORLD, 1e-9, id);
    near(by[id].world.yaw, -Math.PI / 2, 1e-12, `${id} yaw`);
    // the matrix's origin is the pose point, and robot +X (forward) points along the heading (Pedro -y = world +Z)
    nearVec(transformPoint(by[id].matrix, [0, 0, 0]), RED_START_WORLD, 1e-9);
    nearVec(transformPoint(by[id].matrix, [10, 0, 0]), pedroToWorld(S, [57.924, -0.23, 0]), 1e-9, `${id} forward`);
  }
  // the field center, facing -x: world origin, robot forward is world -X
  nearVec(by.target.world.position, [0, 0, 0], 1e-12);
  nearVec(transformPoint(by.target.matrix, [1, 0, 0]), [-WORLD_PER_INCH, 0, 0], 1e-12);
  // the start ghost is the main pose at the OpMode start, in the main pose's frame
  nearVec(by.start.world.position, pedroToWorld(S, [10, 20, 0]), 1e-12);
  assert.equal(by.start.label, POSE_OBJECT_LABEL.start);
  for (const s of specs) assert.equal(s.label, POSE_OBJECT_LABEL[s.id]);
});

test('the ftc frame fallback, ghost fades, and hidden ghosts', () => {
  const topics = { 'Field/Robot': topic('Field/Robot', undefined), 'Field/Vision': topic('Field/Vision', { role: 'visionPose' }) };
  const values = { 'Field/Robot': RED_START_FTC, 'Field/Vision': RED_START_FTC };
  // no meta.frame: the frame given (the app's Field frame)
  const ftc = poseObjectSpecs({ topics, values, S, frame: 'ftc', ghostState: () => ({ show: true, alpha: 0.4 }) });
  nearVec(ftc[0].world.position, RED_START_WORLD, 1e-9);
  assert.equal(ftc[1].alpha, 0.4);
  const hidden = poseObjectSpecs({ topics, values, S, ghostState: (kind) => ({ show: kind !== 'vision', alpha: 1 }) });
  assert.deepEqual(hidden.map((s) => s.id), ['robot']);
  // no pose value: nothing drawn
  assert.deepEqual(poseObjectSpecs({ topics, values: {}, S }), []);
});

test('trail: the last seconds in world meters, lifted, thinned to the cap', () => {
  const pts = Array.from({ length: 101 }, (_, i) => ({ t: i * 100, x: i, y: 0, h: 0 }));
  const all = trailWorldPositions(pts, 'pedro', S, { seconds: 0, liftIn: 1 });
  assert.equal(all.length, 101 * 3);
  nearVec([...all.slice(0, 3)], pedroToWorld(S, [0, 0, 1]), 1e-6);
  // 10 s window: t from 0 to 10000 covers every point; a 2 s window keeps t >= 8000 (21 points)
  assert.equal(trailWorldPositions(pts, 'pedro', S, { seconds: 2 }).length / 3, 21);
  const thin = trailWorldPositions(pts, 'pedro', S, { seconds: 0, maxPoints: 11 });
  assert.equal(thin.length / 3, 11);
  nearVec([...thin.slice(-3)], pedroToWorld(S, [100, 0, 0.3]), 1e-6, 'the last point is kept');
  assert.equal(trailWorldPositions(pts.slice(0, 1), 'pedro', S).length, 0);
  // the same trail in the ftc frame lands where the ftc points are
  const ftc = trailWorldPositions([{ t: 0, x: 60.904, y: -12.75, h: 0 }, { t: 1, x: 60.904, y: -12.75, h: 0 }], 'ftc', S, { liftIn: 0 });
  nearVec([...ftc.slice(0, 3)], RED_START_WORLD, 1e-6);
});

test('PoseObjects: places the robot and ghosts, draws the trail, hides what has no pose, and frees everything', () => {
  const dims = robotBoxDims({ robot: { w: 18, l: 18 } });
  const objects = new PoseObjects({ dims, colors: POSE_COLORS, robot: buildRobotBox(dims, COLORS, 'red') });
  const trailPts = Array.from({ length: 30 }, (_, i) => ({ t: i * 50, x: 20 + i, y: 30, h: 0 }));
  const trails = { getTrail: (n) => (n === 'Field/Robot' ? trailPts : []), getStartPose: () => ({ t: 0, x: 20, y: 30, h: 0 }) };
  const values = { 'Field/Robot': RED_START_PEDRO, 'Field/Vision': RED_START_FTC };
  const specs = objects.update({ topics: TOPICS, values, S, ghostState: (k) => ({ show: true, alpha: k === 'vision' ? 0.5 : 1 }) }, trails);
  assert.deepEqual(specs.map((s) => s.id), ['robot', 'vision', 'start']);
  assert.equal(objects.robot.root.visible, true);
  assert.deepEqual(objects.robot.root.matrix.toArray(), poseMatrix('pedro', S, { x: RED_START_PEDRO[0], y: RED_START_PEDRO[1], heading: RED_START_PEDRO[2] }));
  assert.equal(objects.ghost('vision').visible, true);
  assert.equal(objects.ghost('target').visible, false, 'Field/Target has no value');
  assert.equal(objects.ghost('vision').userData.label, 'Vision pose');
  assert.equal(objects.ghost('vision').userData.topic, 'Field/Vision');
  objects.ghost('vision').traverse((o) => o.material && assert.equal(o.material.opacity, 0.5));
  assert.equal(objects.trail.visible, true);
  assert.equal(objects.trail.geometry.drawRange.count, 30);

  // recolor in place
  objects.setColors({ ...POSE_COLORS, vision: '#00ff00' });
  objects.ghost('vision').traverse((o) => o.material && assert.equal(o.material.color.getHexString(), '00ff00'));

  // the poses go away: the robot, the vision ghost, and the trail hide; the start ghost stays where the OpMode started
  objects.update({ topics: TOPICS, values: {}, S }, trails);
  assert.equal(objects.robot.root.visible, false);
  assert.equal(objects.ghost('vision').visible, false);
  assert.equal(objects.ghost('start').visible, true);
  assert.equal(objects.trail.visible, false);
  // no start pose either: every ghost hides
  objects.update({ topics: TOPICS, values: {}, S }, { getTrail: () => [], getStartPose: () => undefined });
  for (const k of GHOST_KINDS) assert.equal(objects.ghost(k).visible, false);

  // a new robot replaces (and frees) the old one; new dims rebuild the ghosts
  const old = objects.robot;
  const oldDisposed = watchDisposal(old.root);
  objects.setRobot(buildRobotBox(dims, COLORS, 'blue'));
  assert.ok(oldDisposed().every(Boolean));
  const oldGhost = objects.ghost('start');
  const ghostDisposed = watchDisposal(oldGhost);
  objects.setDims(robotBoxDims({ robot: { w: 12, l: 12 } }));
  assert.notEqual(objects.ghost('start'), oldGhost);
  assert.ok(ghostDisposed().every(Boolean));

  const disposed = watchDisposal(objects.root);
  objects.dispose();
  objects.dispose(); // twice is safe
  assert.ok(disposed().length > 0 && disposed().every(Boolean));
  assert.deepEqual(objects.update({ topics: TOPICS, values, S }, trails), []);
});

// ------------------------------------------------------------------------------------------------ layers

test('layer registry ids, order, labels, and the reserved expansion box (C12)', () => {
  assert.deepEqual([...LAYER_IDS], ['field', 'robot', 'ghosts', 'trails', 'trajectories', 'keepOuts', 'pois', 'measurements', 'labels', 'expansionBox']);
  assert.deepEqual([...RESERVED_LAYER_IDS], ['expansionBox']);
  for (const l of LAYERS) {
    assert.match(l.label, /^[A-Z][a-z]+(?:[ -][a-z]+)*$/, `${l.id} label is sentence case`);
    assert.equal(typeof l.defaultOn, 'boolean');
  }
  assert.equal(LAYERS.find((l) => l.id === 'expansionBox').defaultOn, false);
  assert.equal(isLayerId('robot'), true);
  assert.equal(isLayerId('Robot'), false);
  assert.deepEqual(layerOrder(['labels', 'nope', 'field', 'labels', 'robot']), ['field', 'robot', 'labels']);
  const vis = parseLayerVisibility({ trails: false, robot: 'no', bogus: true, expansionBox: true });
  assert.equal(vis.trails, false);
  assert.equal(vis.robot, true);
  assert.equal(vis.expansionBox, true);
  assert.equal('bogus' in vis, false);
  assert.deepEqual(parseLayerVisibility(null), defaultLayerVisibility());
  assert.deepEqual(parseLayerVisibility([1, 2]), defaultLayerVisibility());
});

test('layer registry: builds when shown, hides when off, updates shown layers, and frees on dispose', () => {
  const builds = [];
  const updates = [];
  const box = (id) => ({
    build: (ctx) => {
      builds.push(id);
      const m = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
      m.name = `${id}:${ctx.n}`;
      return m;
    },
    update: (o, ctx, tick) => {
      updates.push(`${id}@${tick}`);
      return ctx.n > 0;
    },
  });
  const reg = new LayerRegistry({ n: 0 }, { visibility: { trails: false }, impls: { field: box('field'), trails: box('trails') } });
  assert.deepEqual(builds, ['field'], 'a switched-off layer is not built yet');
  assert.equal(reg.isOn('field'), true);
  assert.equal(reg.isOn('trails'), false);
  assert.equal(reg.isAvailable('expansionBox'), false);
  assert.equal(reg.isOn('expansionBox'), false, 'the reserved layer draws nothing');
  const rows = reg.list();
  assert.deepEqual(rows.map((r) => r.id), [...LAYER_IDS]);
  assert.deepEqual(rows.find((r) => r.id === 'expansionBox'), { id: 'expansionBox', label: 'Expansion box', on: false, available: false });

  assert.equal(reg.setOn('trails', true), true);
  assert.deepEqual(builds, ['field', 'trails']);
  assert.deepEqual(updates, ['trails@1'], 'a layer built when shown is brought up to date at once');
  assert.deepEqual(reg.root.children.map((c) => c.userData.layerId), ['field', 'trails'], 'children in panel order');
  assert.equal(reg.update({ n: 1 }), true);
  assert.deepEqual(updates.slice(1), ['field@2', 'trails@2']);
  reg.setOn('field', false);
  assert.equal(reg.object('field').visible, false, 'hidden, not rebuilt');
  assert.equal(reg.update(), true);
  assert.deepEqual(updates.slice(3), ['trails@3']);
  reg.setOn('field', true);
  assert.deepEqual(builds, ['field', 'trails'], 'shown again without a rebuild');
  // switching a reserved layer on changes nothing drawn, until a builder arrives (PRACTICE T17)
  assert.equal(reg.setOn('expansionBox', true), false);
  assert.equal(reg.object('expansionBox'), null);
  reg.register('expansionBox', box('expansionBox'));
  assert.equal(reg.isOn('expansionBox'), true);
  assert.deepEqual(reg.root.children.map((c) => c.userData.layerId), ['field', 'trails', 'expansionBox']);

  // replacing a builder frees the old objects
  const oldField = reg.object('field');
  const oldDisposed = watchDisposal(oldField);
  reg.register('field', box('field'));
  assert.ok(oldDisposed().every(Boolean));
  assert.equal(oldField.parent, null);

  const scene = new Group();
  scene.add(reg.root);
  const disposed = watchDisposal(reg.root);
  reg.dispose();
  reg.dispose();
  assert.ok(disposed().length >= 6 && disposed().every(Boolean));
  assert.equal(reg.root.parent, null);
  assert.equal(reg.root.children.length, 0);
  assert.equal(reg.update(), false);
});

test('pose layers: robot, ghosts, and trails share one PoseObjects, placed once per registry update', () => {
  const dims = robotBoxDims(null);
  const objects = new PoseObjects({ dims, colors: POSE_COLORS, robot: buildRobotBox(dims, COLORS, null) });
  let calls = 0;
  const update = objects.update.bind(objects);
  objects.update = (...a) => {
    calls++;
    return update(...a);
  };
  const ctx = { pose: { topics: TOPICS, values: { 'Field/Robot': RED_START_PEDRO }, S }, trails: null };
  const reg = new LayerRegistry(ctx, { impls: poseLayerImpls(objects) });
  assert.equal(reg.object('robot'), objects.robotGroup);
  assert.equal(reg.object('ghosts'), objects.ghostGroup);
  assert.equal(reg.object('trails'), objects.trailGroup);
  assert.equal(reg.update(), true);
  assert.equal(calls, 1);
  assert.equal(objects.robot.root.visible, true);
  reg.update();
  assert.equal(calls, 2);
  // the registry does not free PoseObjects' groups; PoseObjects.dispose does, wherever they sit
  const disposed = watchDisposal(reg.root);
  reg.dispose();
  assert.ok(disposed().some((d) => !d));
  objects.dispose();
  assert.ok(disposed().every(Boolean));
});

test('layer registry: a builder with nothing to draw yet is asked again on the next update', () => {
  let ready = false;
  let builds = 0;
  const reg = new LayerRegistry({}, {
    impls: {
      trajectories: {
        build: () => {
          builds++;
          return ready ? new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()) : null;
        },
      },
    },
  });
  assert.equal(builds, 1);
  assert.equal(reg.object('trajectories'), null);
  assert.equal(reg.update(), false, 'still nothing to draw');
  assert.equal(builds, 2);
  ready = true;
  assert.equal(reg.update(), true, 'built on the update after it has something');
  assert.ok(reg.object('trajectories'));
  assert.equal(reg.object('trajectories').parent, reg.root);
  reg.update();
  assert.equal(builds, 3, 'not rebuilt once it has objects');
  // switched off while it had nothing: no build until shown again
  const reg2 = new LayerRegistry({}, { visibility: { pois: false }, impls: { pois: { build: () => { builds++; return null; } } } });
  reg2.update();
  assert.equal(builds, 3);
  reg.dispose();
  reg2.dispose();
});
