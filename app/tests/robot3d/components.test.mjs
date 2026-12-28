// Articulated components (item 8 S24, amendment R01: K12-03 parents, limits, and reverse; K12-04 one GLB node per
// component, the Parts list grouped by color, and "Smooth live motion"): shared/robot3d.ts (parent, min, max, the parent
// checks), src/field/3d/components.ts (values, poses, the chain, the smoother, the rig, the part rows),
// shared/cad/glbWrite.ts (componentGroups), and the panel's wiring. Synthetic components and parts only.
// Run through the lane memory guard (tests/robot3d/components.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { ROBOT3D_FORMAT, componentLoopText, componentParentLoop, parseRobot3d, robot3dToJson, uniqueComponentName } from '../../shared/robot3d.ts';
import { mat4Scale, mat4TransformPoint } from '../../shared/robot3dFrames.ts';
import { makeDoc, makePart } from '../../shared/cad/meshDoc.ts';
import { STATIC_GROUP, writeGlb } from '../../shared/cad/glbWrite.ts';
import {
  ComponentRig, ComponentSmoother, SMOOTH_FIRST_STEP_MS, SMOOTH_TIME_MS, clampComponentValue, componentAmount, componentDescendants, componentMatrix,
  componentModelValue, componentOrder, componentPlan, componentReversed, effectiveParents, parentChoices, partRows, poseComponents, smoothValue, withReversed,
} from '../../src/field/3d/components.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

const near = (a, e, what, eps = 1e-9) => assert.ok(Math.abs(a - e) < eps, `${what}: ${a} is about ${e}`);
const nearVec = (a, e, what, eps = 1e-9) => e.forEach((v, k) => near(a[k], v, `${what}[${k}]`, eps));

function comp(name, extra = {}) {
  return { name, parts: [name], kind: 'rotate', pivotIn: [0, 0, 0], axis: [0, 0, 1], topic: '', scale: 1, offset: 0, units: 'deg', ...extra };
}

function file(components) {
  return { format: ROBOT3D_FORMAT, components };
}

// ------------------------------------------------------------------------------------------------ legacy files

test('a legacy file with no parent, min, or max reads exactly as before and writes the same text', () => {
  const legacy = file([
    { name: 'Turret', parts: ['Turret ring'], kind: 'rotate', pivotIn: [0, 0, 10], axis: [0, 0, 1], topic: 'Turret/Angle', scale: 1, offset: 0, units: 'deg' },
    { name: 'Lift', parts: ['Stage 1'], kind: 'slide', pivotIn: [0, 0, 4], axis: [0, 0, 1], topic: 'Lift/Position', scale: 1, offset: 0, units: 'in' },
  ]);
  const { value, errors } = parseRobot3d(legacy);
  assert.deepEqual(errors, []);
  assert.deepEqual(value.components, legacy.components);
  for (const c of value.components) for (const k of ['parent', 'min', 'max']) assert.equal(k in c, false, `no ${k} key`);
  assert.equal(robot3dToJson(parseRobot3d(robot3dToJson(value)).value), robot3dToJson(value));
  // with no parents every component rides on the robot, in file order
  assert.deepEqual([...effectiveParents(value.components).values()], [null, null]);
  assert.deepEqual(componentOrder(value.components).map((c) => c.name), ['Turret', 'Lift']);
  // no value: each stands at its zero (the identity)
  const poses = poseComponents(value.components, () => null);
  for (const p of poses.values()) assert.deepEqual(p.matrix, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // the demo robot's file has no parents and parses with no errors
  const demo = parseRobot3d(read('src/assets/robot3d/demo-robot3d.json'));
  assert.deepEqual(demo.errors, []);
  assert.equal('parent' in demo.value.components[0], false);
});

test('parent, min, and max round-trip; bad values are listed with their paths', () => {
  const raw = file([comp('Turret', { min: -90, max: 90 }), comp('Arm', { parent: 'Turret', kind: 'rotate', axis: [0, 1, 0], min: 0 })]);
  const { value, errors } = parseRobot3d(raw);
  assert.deepEqual(errors, []);
  assert.deepEqual(value.components, raw.components);
  assert.deepEqual(parseRobot3d(robot3dToJson(value)).value, value);

  const bad = parseRobot3d(file([comp('A', { parent: 7, min: 'low', max: 5 }), comp('B', { min: 10, max: 2 }), comp('C', { parent: '  ' })]));
  assert.deepEqual(bad.errors.map((e) => e.path), ['components[0].parent', 'components[0].min', 'components[1].max']);
  assert.equal('parent' in bad.value.components[0], false);
  assert.equal('min' in bad.value.components[0], false);
  assert.equal(bad.value.components[0].max, 5);
  assert.equal(bad.value.components[1].min, 10);
  assert.equal('max' in bad.value.components[1], false, 'an upper limit below the lower one is left out');
  assert.match(bad.errors[2].message, /Expected 10 or more \(the lower limit\), found 2\. The upper limit was left out\./);
  assert.equal('parent' in bad.value.components[2], false, 'a blank parent means none');
});

// ------------------------------------------------------------------------------------------------ the chain

test('a chain of three: a slide on an arm on a turret moves with both parents', () => {
  // file order puts the child first: the order puts parents first
  const list = [
    comp('Wrist', { parent: 'Arm', kind: 'slide', pivotIn: [10, 0, 10], axis: [1, 0, 0], units: 'in', topic: 'Wrist/Position' }),
    comp('Arm', { parent: 'Turret', axis: [0, -1, 0], pivotIn: [2, 0, 10], topic: 'Arm/Angle' }),
    comp('Turret', { topic: 'Turret/Angle' }),
  ];
  const { value, errors } = parseRobot3d(file(list));
  assert.deepEqual(errors, []);
  assert.deepEqual(componentOrder(value.components).map((c) => c.name), ['Turret', 'Arm', 'Wrist']);
  assert.deepEqual(componentDescendants(value.components, 'Turret'), ['Wrist', 'Arm']);
  assert.deepEqual(parentChoices(value.components, 'Turret'), [], 'the turret cannot ride on its own children');
  assert.deepEqual(parentChoices(value.components, 'Wrist'), ['Arm', 'Turret']);

  const values = { 'Turret/Angle': 90, 'Arm/Angle': 90, 'Wrist/Position': 3 };
  const poses = poseComponents(value.components, (c) => componentModelValue(c, values[c.topic]));
  // a plan kept for the list (the view's per-frame path) gives the same poses
  const plan = componentPlan(value.components);
  assert.deepEqual(plan.order.map((c) => c.name), ['Turret', 'Arm', 'Wrist']);
  assert.deepEqual(poseComponents(value.components, (c) => componentModelValue(c, values[c.topic]), plan), poses);
  // the wrist's tip at (12, 0, 10): slide 3 in along +X -> (15, 0, 10); arm up 90 deg about the -Y axis through
  // (2, 0, 10) (nose up) -> (2, 0, 23); turret 90 deg left about Z -> (0, 2, 23)
  nearVec(mat4TransformPoint(poses.get('Wrist').matrix, [12, 0, 10]), [0, 2, 23], 'wrist tip');
  // the arm's own point moves with the turret only
  nearVec(mat4TransformPoint(poses.get('Arm').matrix, [12, 0, 10]), [0, 2, 20], 'arm tip');
  nearVec(mat4TransformPoint(poses.get('Turret').matrix, [12, 0, 10]), [0, 12, 10], 'turret point');
  // the local motion is the component's own
  nearVec(mat4TransformPoint(poses.get('Wrist').local, [12, 0, 10]), [15, 0, 10], 'wrist alone');
});

test('a loop of parents is rejected with a clear message; the rest still loads', () => {
  const r = parseRobot3d(file([comp('A', { parent: 'B' }), comp('B', { parent: 'C' }), comp('C', { parent: 'A' })]));
  assert.deepEqual(r.errors.map((e) => e.path), ['components[0].parent']);
  assert.equal(r.errors[0].message, 'The parents make a loop: "A" rides on "B", "B" rides on "C", and "C" rides on "A". This parent was left out.');
  assert.equal('parent' in r.value.components[0], false);
  assert.equal(r.value.components[1].parent, 'C');
  assert.equal(r.value.components[2].parent, 'A');
  assert.deepEqual(componentOrder(r.value.components).map((c) => c.name), ['A', 'C', 'B']);

  const self = parseRobot3d(file([comp('A', { parent: 'A' })]));
  assert.deepEqual(self.errors.map((e) => [e.path, e.message]), [['components[0].parent', '"A" cannot ride on itself. The parent was left out.']]);
  const two = parseRobot3d(file([comp('A', { parent: 'B' }), comp('B', { parent: 'A' })]));
  assert.equal(two.errors[0].message, 'The parents make a loop: "A" rides on "B" and "B" rides on "A". This parent was left out.');
  const missing = parseRobot3d(file([comp('A', { parent: 'Ghost' })]));
  assert.deepEqual(missing.errors.map((e) => [e.path, e.message]), [['components[0].parent', 'No component is named "Ghost". The parent was left out.']]);

  // the editor's check before a change, and the pose math never loops on a list that was not parsed
  const list = [comp('A', { parent: 'B' }), comp('B')];
  assert.deepEqual(componentParentLoop(list, 'B', 'A'), ['B', 'A', 'B']);
  assert.equal(componentParentLoop(list, 'B', null), null);
  assert.equal(componentLoopText(['B', 'A', 'B']), 'The parents make a loop: "B" rides on "A" and "A" rides on "B".');
  const looped = [comp('A', { parent: 'B' }), comp('B', { parent: 'A' })];
  assert.deepEqual([...effectiveParents(looped).values()], [null, null]);
  assert.equal(poseComponents(looped, () => 10).size, 2);
});

test('a repeated component name is renamed and listed, so parents stay unambiguous', () => {
  const r = parseRobot3d(file([comp('Arm'), comp('Arm'), comp('Claw', { parent: 'Arm' })]));
  assert.deepEqual(r.errors.map((e) => e.path), ['components[1].name']);
  assert.match(r.errors[0].message, /renamed "Arm 2"/);
  assert.deepEqual(r.value.components.map((c) => c.name), ['Arm', 'Arm 2', 'Claw']);
  assert.equal(r.value.components[2].parent, 'Arm', 'the parent means the first one');
  assert.equal(uniqueComponentName([{ name: 'Component' }, { name: 'Component 2' }], 'Component'), 'Component 3');
  assert.equal(uniqueComponentName([], '  '), 'Component');
});

// ------------------------------------------------------------------------------------------------ values

test('min and max hold the model value; scale and offset apply first', () => {
  const c = comp('Arm', { scale: 2, offset: 10, min: 0, max: 100 });
  assert.deepEqual(componentModelValue(c, 20), { value: 50, atLimit: null });
  assert.deepEqual(componentModelValue(c, 60), { value: 100, atLimit: 'max' });
  assert.deepEqual(componentModelValue(c, -30), { value: 0, atLimit: 'min' });
  assert.deepEqual(componentModelValue(c, 'x'), { value: null, atLimit: null });
  assert.deepEqual(componentModelValue(c, Number.NaN), { value: null, atLimit: null });
  assert.deepEqual(componentModelValue(comp('Free'), 1e6), { value: 1e6, atLimit: null }, 'no limits');
  assert.deepEqual(clampComponentValue({ max: 5 }, 9), { value: 5, atLimit: 'max' });
  // the pose uses the held value
  const pose = poseComponents([c], (x) => componentModelValue(x, 60)).get('Arm');
  assert.equal(pose.value, 100);
  assert.equal(pose.atLimit, 'max');
});

test('reverse direction is the sign of the scale', () => {
  const c = comp('Turret', { scale: 1.5 });
  assert.equal(componentReversed(c), false);
  const r = withReversed(c, true);
  assert.equal(r.scale, -1.5);
  assert.equal(componentReversed(r), true);
  assert.equal(withReversed(r, true), r, 'already reversed: unchanged');
  assert.equal(withReversed(r, false).scale, 1.5);
  assert.equal(withReversed(comp('Zero', { scale: 0 }), true).scale, 0);
  // a positive robot value turns the other way
  const point = (x) => mat4TransformPoint(poseComponents([x], (y) => componentModelValue(y, 90)).get('Turret').matrix, [1, 0, 0]);
  nearVec(point(comp('Turret')), [0, 1, 0], 'forward');
  nearVec(point(withReversed(comp('Turret'), true)), [0, -1, 0], 'reversed');
  // it is stored in the file as the scale (no separate key) and reads back the same
  const back = parseRobot3d(robot3dToJson({ ...parseRobot3d(file([r])).value })).value.components[0];
  assert.equal(back.scale, -1.5);
  assert.equal(Object.keys(back).some((k) => /revers/i.test(k)), false);
});

test('units: degrees and radians turn; inches, millimeters, and meters slide; the pivot holds still', () => {
  near(componentAmount({ kind: 'rotate', units: 'deg' }, 180), Math.PI, 'deg');
  near(componentAmount({ kind: 'rotate', units: 'rad' }, 1), 1, 'rad');
  near(componentAmount({ kind: 'slide', units: 'mm' }, 25.4), 1, 'mm');
  near(componentAmount({ kind: 'slide', units: 'm' }, 0.0254), 1, 'm');
  const lift = comp('Lift', { kind: 'slide', axis: [0, 0, 2], units: 'mm' });
  nearVec(mat4TransformPoint(componentMatrix(lift, 254), [1, 2, 3]), [1, 2, 13], 'slide 10 in up (the axis length does not matter)');
  const arm = comp('Arm', { pivotIn: [5, 0, 10], axis: [0, 1, 0], units: 'rad' });
  nearVec(mat4TransformPoint(componentMatrix(arm, Math.PI / 2), [5, 0, 10]), [5, 0, 10], 'pivot');
  nearVec(mat4TransformPoint(componentMatrix(arm, Math.PI / 2), [6, 0, 10]), [5, 0, 9], 'right-hand about +Y');
});

// ------------------------------------------------------------------------------------------------ smooth live motion

test('smooth live motion eases live values only; off and replay show each value as it is', () => {
  near(smoothValue(0, 10, SMOOTH_TIME_MS), 10 * (1 - Math.exp(-1)), 'one time constant');
  assert.equal(smoothValue(0, 10, 0), 0);
  assert.equal(smoothValue(9.9995, 10, 16), 10, 'close enough snaps');
  assert.equal(smoothValue(Number.NaN, 10, 16), 10);

  const s = new ComponentSmoother();
  const targets = (v) => new Map([['Turret', v]]);
  assert.equal(s.step(targets(0), 0, true).get('Turret'), 0, 'the first value shows as it is');
  const eased = s.step(targets(90), 16, true).get('Turret');
  assert.ok(eased > 0 && eased < 90, `eased ${eased}`);
  assert.equal(s.moving, true, 'asks for another frame');
  let v = eased;
  for (let t = 32; t <= 2000; t += 16) v = s.step(targets(90), t, true).get('Turret');
  assert.equal(v, 90);
  assert.equal(s.moving, false);

  // off (the default) or a replay: sample and hold, no easing
  const off = new ComponentSmoother();
  off.step(targets(0), 0, false);
  assert.equal(off.step(targets(90), 16, false).get('Turret'), 90);
  assert.equal(off.moving, false);
  // after the parts stood still, the first step toward a new value is one display frame, not the long wait since the
  // last drawn frame (which would make it a jump)
  const still = s.step(targets(0), 5000, true).get('Turret');
  near(still, 90 * Math.exp(-SMOOTH_FIRST_STEP_MS / SMOOTH_TIME_MS), 'one frame after a 3 s rest');
  assert.equal(s.moving, true);
  // while moving, the real time between frames counts
  const next = s.step(targets(0), 5100, true).get('Turret');
  near(next, still * Math.exp(-100 / SMOOTH_TIME_MS), '100 ms while moving');
  for (let t = 5116; t <= 7000; t += 16) s.step(targets(90), t, true);
  // no value: null, and the next value shows as it is
  assert.equal(s.step(targets(null), 7016, true).get('Turret'), null);
  assert.equal(s.step(targets(45), 7032, true).get('Turret'), 45);
  // the page's setting is off by default and smoothing is never used in a replay
  assert.match(read('src/pages/field3d/componentsView.ts'), /smooth: readJSON<unknown>\(SMOOTH_KEY, false\) === true/);
  assert.match(read('src/pages/field3d/componentsScene.ts'), /view\.smooth && st\.source === 'live'/);
});

// ------------------------------------------------------------------------------------------------ the rig

/** A plain node (the fields ComponentRig reads of a three.js Object3D). */
function node(name, children = [], matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], userData = {}) {
  return { name, userData, children, matrix: { elements: [...matrix] }, matrixAutoUpdate: true, matrixWorldNeedsUpdate: false };
}

test('the rig moves the named nodes in the GLB space under the model frame, and puts them back', () => {
  // the model frame takes GLB meters to robot inches; the turret node sits under the glTF scene
  const turret = node('Turret');
  const shooter = node('Shooter_barrel', [], undefined, { name: 'Shooter barrel' });
  const joined = node('Arm', [], undefined, { kineticComponent: 'Arm' });
  const chassis = node('Chassis');
  const frame = node('robot3d.modelFrame', [node('Scene', [node(STATIC_GROUP, [chassis]), turret, shooter, joined])], mat4Scale(1 / 0.0254));
  const list = [comp('Turret', { parts: ['Turret', 'Shooter barrel'], pivotIn: [0, 0, 0] }), comp('Arm', { parts: [], parent: 'Turret', axis: [0, 1, 0] })];
  const rig = new ComponentRig(frame, list);
  assert.deepEqual(rig.found().sort(), ['Arm', 'Turret']);
  rig.apply(poseComponents(list, (c) => (c.name === 'Turret' ? 90 : 0)));
  // a point 1 in forward on the turret (0.0254 m in the GLB) ends up 1 in to the left
  const glbPoint = [0.0254, 0, 0];
  const robotPoint = (n) => mat4TransformPoint(mat4Scale(1 / 0.0254), mat4TransformPoint(n.matrix.elements, glbPoint));
  nearVec(robotPoint(turret), [0, 1, 0], 'turret');
  nearVec(robotPoint(shooter), [0, 1, 0], 'found by the file name in userData.name');
  nearVec(robotPoint(joined), [0, 1, 0], 'a joined node (kineticComponent) rides on the turret');
  assert.equal(turret.matrixAutoUpdate, false);
  assert.equal(turret.matrixWorldNeedsUpdate, true);
  assert.equal(chassis.matrixAutoUpdate, true, 'a static part is left alone');
  rig.reset();
  nearVec(robotPoint(turret), [1, 0, 0], 'back where it was loaded');
  // no pose for a component: its zero
  rig.apply(new Map());
  nearVec(robotPoint(joined), [1, 0, 0], 'zero');
});

// ------------------------------------------------------------------------------------------------ the GLB

async function readGlb(bytes) {
  await MeshoptDecoder.ready;
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  return io.readBinary(bytes);
}

function box(name, x, color) {
  // one triangle is enough for the writer
  return makePart(name, new Float32Array([x, 0, 0, x + 1, 0, 0, x, 1, 0]), new Uint32Array([0, 1, 2]), { color });
}

test('GLB: each component is one node with vertex colors (or one primitive per color); static parts unchanged', async () => {
  const RED = [0.8, 0.1, 0.1];
  const BLUE = [0.2, 0.4, 0.8];
  const doc = makeDoc('gltf', [box('Base', 0, BLUE), box('Turret ring', 2, RED), box('Shooter', 4, BLUE), box('Arm', 6, RED), box('Plate', 8, BLUE)], { units: 'in' });
  const groups = [{ name: 'Turret', parts: ['Turret ring', 'Shooter'] }, { name: 'Lift', parts: ['Arm', 'Shooter'] }];
  for (const compress of [false, true]) {
    const out = await writeGlb(doc, { componentGroups: groups, compress });
    assert.deepEqual(out.nodes.map((n) => [n.name, n.kind, n.sources]), [
      ['Color #3366cc', 'static', ['Base', 'Plate']],
      ['Turret', 'component', ['Turret ring', 'Shooter']],
      ['Lift', 'component', ['Arm']],
    ], 'a part in two components belongs to the first');
    const gltf = await readGlb(out.bytes);
    const top = gltf.getRoot().getDefaultScene().listChildren();
    assert.deepEqual(top.map((n) => n.getName()), [STATIC_GROUP, 'Turret', 'Lift']);
    const turret = top[1];
    assert.deepEqual(turret.getExtras(), { kineticComponent: 'Turret', parts: ['Turret ring', 'Shooter'] });
    const prims = turret.getMesh().listPrimitives();
    assert.equal(prims.length, 1, 'one mesh, one primitive');
    assert.ok(prims[0].getAttribute('COLOR_0'), 'vertex colors');
    assert.deepEqual(prims[0].getMaterial().getBaseColorFactor(), [1, 1, 1, 1]);
    assert.equal(prims[0].getAttribute('POSITION').getCount(), 6);
  }
  const perColor = await writeGlb(doc, { componentGroups: groups, componentColors: 'perColor', compress: false });
  const turret = (await readGlb(perColor.bytes)).getRoot().getDefaultScene().listChildren()[1];
  const prims = turret.getMesh().listPrimitives();
  assert.equal(prims.length, 2, 'one primitive per color');
  assert.ok(prims.every((p) => !p.getAttribute('COLOR_0')));
  // the older option (each moving part its own node) is unchanged
  const legacy = await writeGlb(doc, { components: ['Arm'], compress: false });
  assert.deepEqual(legacy.nodes.map((n) => [n.name, n.kind]), [['Color #3366cc', 'static'], ['Turret ring', 'static'], ['Arm', 'component']]);
});

// ------------------------------------------------------------------------------------------------ the Parts list

test('the Parts list groups the static parts by color when it renders; moving parts stay one row each', () => {
  const part = (name, color, hidden = false, triangles = 10) => ({ name, color, triangles, hidden, noSimplify: false });
  const parts = [part('Rail L', '#4A5058'), part('Wheels', '#222428'), part('Rail R', '#4a5058', true), part('Turret', '#c9ccd1'), part('Shooter', '#b0503a')];
  const rows = partRows(parts, [{ name: 'Turret', parts: ['Turret', 'Shooter'] }]);
  assert.deepEqual(rows.map((r) => [r.label, r.names, r.hidden, r.component]), [
    ['Color #4a5058', ['Rail L', 'Rail R'], 1, null],
    ['Wheels', ['Wheels'], 0, null],
    ['Turret', ['Turret'], 0, 'Turret'],
    ['Shooter', ['Shooter'], 0, 'Turret'],
  ]);
  assert.equal(rows[0].triangles, 20);
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, 'unique keys');
  // with no components every part is static
  assert.equal(partRows(parts).length, 4);
  // a NOSIMPLIFY part (its own node, like a camera) keeps its own row and switch where it shows, even with a color
  // other parts share; the color row keeps the rest
  const kept = [part('Rail L', '#4a5058'), { ...part('Camera NOSIMPLIFY', '#4a5058'), noSimplify: true }, part('Rail R', '#4a5058'), part('Wheels', '#222428')];
  const keptRows = partRows(kept);
  assert.deepEqual(keptRows.map((r) => [r.label, r.names, r.noSimplify]), [
    ['Color #4a5058', ['Rail L', 'Rail R'], false],
    ['Camera NOSIMPLIFY', ['Camera NOSIMPLIFY'], true],
    ['Wheels', ['Wheels'], false],
  ]);
  assert.equal(new Set(keptRows.map((r) => r.key)).size, keptRows.length, 'unique keys');
});

test('a component name marks a Parts row only for its grouped node, never a static part of the same name', () => {
  const part = (name, color) => ({ name, color, triangles: 10, hidden: false, noSimplify: false });
  // the component's parts are listed: a static part named like the component stays static
  const listed = partRows([part('Chassis', '#4a5058'), part('Ring', '#c9ccd1')], [{ name: 'Chassis', parts: ['Ring'] }]);
  assert.deepEqual(listed.map((r) => [r.label, r.component]), [['Chassis', null], ['Ring', 'Chassis']]);
  // a grouped node (glbWrite componentGroups): its parts were joined into it, so only the component's name is listed
  const grouped = partRows([part('Color #4a5058', '#4a5058'), part('Turret', '#ffffff')], [{ name: 'Turret', parts: ['Ring', 'Shooter'] }]);
  assert.deepEqual(grouped.map((r) => [r.label, r.component]), [['Color #4a5058', null], ['Turret', 'Turret']]);
});

// ------------------------------------------------------------------------------------------------ wiring

test('the panel: one panels.ts line last, gated audit states, its own stylesheet, no GLB writer in the renderer', () => {
  const panels = read('src/pages/field3d/panels.ts');
  assert.match(panels, /^import ComponentsPanel from '\.\/ComponentsPanel';$/m);
  const entries = panels.match(/^ {2}\{ id: '[^']+'.*\},$/gm);
  assert.equal(entries.at(-1), "  { id: 'advantageScope', title: 'AdvantageScope', icon: 'folder', component: AdvantageScopePanel },");
  assert.equal(entries.filter((e) => e.includes('ComponentsPanel')).length, 1);
  const panel = read('src/pages/field3d/ComponentsPanel.tsx');
  assert.match(panel, /if \(!started \|\| !canvasAuditOn\(\)\) return;/);
  assert.match(panel, /addField3dAuditStates\('s24-components', states\)/);
  for (const n of ['list', 'editor']) assert.ok(panel.includes(`'Components: ${n}'`), n);
  assert.match(panel, /import '\.\/components\.css';/);
  // Test sits in the panel, outside the editor dialog, so the 3D view stays in plain sight; a later audit group can
  // close the editor
  const editor = read('src/pages/field3d/ComponentEditor.tsx');
  assert.ok(editor.includes('<Modal'));
  assert.equal(editor.includes('data-cmp-test-range'), false, 'no Test slider in the dialog');
  assert.match(panel, /<TestTool list=\{list\}/);
  assert.match(panel, /^export function closeComponentsEditor\(\): void \{$/m);
  // the panel owns a model only while the model store's model is the one shown (AlignStep.tsx `shown`)
  assert.match(panel, /name\.trim\(\) === modelName/);
  assert.doesNotMatch(read('src/pages/field3d/auditStates.ts'), /Components:/, 'auditStates.ts never changes for them');
  for (const f of ['src/pages/field3d/ComponentsPanel.tsx', 'src/pages/field3d/ComponentEditor.tsx', 'src/pages/field3d/componentsView.ts', 'src/pages/field3d/componentsScene.ts', 'src/pages/field3d/PartsPanel.tsx', 'src/field/3d/components.ts']) {
    assert.doesNotMatch(read(f), /^import (?!type )[^;]*from '[^']*shared\/cad\/(align|glbWrite)(\.ts)?';$/m, f);
  }
  // components.ts stays pure: no DOM and no three.js at run time
  assert.doesNotMatch(read('src/field/3d/components.ts'), /^import (?!type )[^;]*from '(three|react)/m);
});
