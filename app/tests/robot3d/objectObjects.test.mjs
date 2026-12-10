// The three.js objects of the 3D Field page's Objects list (item 8 plan S26): app/src/field/3d/objectObjects.ts. One
// object per shown entry in the scene frame (Pedro and FTC exactly like the pose layers: sceneFrame.ts poseMatrix and
// planObjects.ts's ribbon), hidden entries skipped, an object freed when its entry is deleted or hidden and rebuilt only
// when what it is built from changes, a component set under its robot, the robot's shape from the box or a model, the
// DOM labels (C14: no WebGL text), and the label ink in the light and dark themes with the real field/fieldView.ts
// readableInk (taken from the file's text, the poiStore.test.mjs way). Synthetic topics only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import {
  COMPONENT_BOX_IN, DEFAULT_ROBOT_SHAPE, layoutObjectLabels, objectLabelCandidates, OBJECT_LABEL_LIFT_IN, OBJECT_LABEL_PRIO, OBJECT_RIBBON, ObjectList, entryPoseMatrix, registerObjectDrawer, robotShapeOf,
  trajectoryGeometry, OBJECT_DRAWERS,
} from '../../src/field/3d/objectObjects.ts';
import { OBJECT_LABEL_THEMES, OBJECT_PALETTE } from '../../src/field/3d/objectStore.ts';
import { candidatesAround, layoutLabels } from '../../src/field/3d/labels.ts';
import { ribbonArrowHead, ribbonVertices } from '../../src/field/3d/planObjects.ts';
import { buildRobotBox, robotBoxDims, robotColorsFrom } from '../../src/field/3d/robotMesh.ts';
import { frameToWorld, poseMatrix, transformPoint } from '../../src/field/3d/sceneFrame.ts';
import { contrast, parseHex } from '../../shared/colorMath.ts';

const here = dirname(fileURLToPath(import.meta.url));
const APP = join(here, '..', '..');
const read = (rel) => readFileSync(join(APP, rel), 'utf8').replace(/\r\n/g, '\n');
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
const nearVec = (a, b, tol = 1e-9, msg = '') => {
  assert.equal(a.length, b.length, `${msg} length`);
  for (let i = 0; i < a.length; i++) near(a[i], b[i], tol, `${msg}[${i}]`);
};

const S = 144;
const TOPICS = {
  'Field/Robot': { name: 'Field/Robot', type: 'double[]', writable: false, kind: 'pose' },
  'Field/Other': { name: 'Field/Other', type: 'double[]', writable: false, kind: 'pose', meta: { frame: 'ftc' } },
  'Field/Path': { name: 'Field/Path', type: 'double[]', writable: false, kind: 'path' },
  'Field/Auto': { name: 'Field/Auto', type: 'json', writable: false, kind: 'route', meta: { frame: 'ftc' } },
  'Arm/Parts': { name: 'Arm/Parts', type: 'double[]', writable: false },
};
const values = () => ({
  'Field/Robot': [40, 30, Math.PI / 2],
  // FTC (0, 0) facing +x is the field center in Pedro, facing -y (Pedro heading -pi/2)
  'Field/Other': [0, 0, 0],
  'Field/Path': [10, 10, 40, 10, 40, 50],
  'Field/Auto': { steps: [{ kind: 'start', pose: [-40, -40, 0] }, { kind: 'drive', path: [-40, -40, 0, -40, 0, 20] }, { kind: 'park', pose: [0, 20, 0] }] },
  'Arm/Parts': [5, 0, 10, 0, -4, 2, 14, 1.2],
});
const input = (v = values(), extra = {}) => ({ topics: TOPICS, values: v, S, frame: 'pedro', main: { pose: { x: 72, y: 72, heading: 0 }, frame: 'pedro' }, ...extra });
const entry = (id, type, topic, more = {}) => ({ id, type, topic, label: `${type} ${id}`, color: OBJECT_PALETTE[0].hex, icon: 'robot', visible: true, robotId: null, ...more });
const LIST = [
  entry('obj-1', 'robot', 'Field/Robot'),
  entry('obj-2', 'ghost', 'Field/Other', { color: OBJECT_PALETTE[1].hex }),
  entry('obj-3', 'trajectory', 'Field/Path', { color: OBJECT_PALETTE[2].hex }),
  entry('obj-4', 'componentSet', 'Arm/Parts', { robotId: 'obj-1' }),
];

/** Every geometry and material under an object, with a flag set when it is disposed. */
function watchDisposal(obj) {
  const seen = [];
  obj.traverse((o) => {
    for (const r of [o.geometry, ...(Array.isArray(o.material) ? o.material : [o.material])]) {
      if (!r) continue;
      const rec = { r, disposed: false };
      r.addEventListener('dispose', () => (rec.disposed = true));
      seen.push(rec);
    }
  });
  return seen;
}

test('one three.js object per shown entry, in list order under the root; a hidden entry gets none', () => {
  const list = new ObjectList();
  list.sync(LIST, input());
  assert.equal(list.size, 4);
  assert.equal(list.root.name, 'field3d.objects');
  assert.deepEqual(list.root.children.map((c) => c.name), LIST.map((e) => `field3d.object.${e.id}`));
  for (const e of LIST) assert.equal(list.objectOf(e.id).visible, true, e.id);
  const ghostRes = watchDisposal(list.objectOf('obj-2'));
  const hidden = LIST.map((e) => (e.id === 'obj-2' ? { ...e, visible: false } : e));
  list.sync(hidden, input());
  assert.equal(list.size, 3);
  assert.equal(list.objectOf('obj-2'), undefined);
  assert.ok(ghostRes.length > 0 && ghostRes.every((r) => r.disposed), 'the object of a hidden entry is freed');
  assert.deepEqual(list.labels().map((l) => l.id), ['obj:obj-1', 'obj:obj-3', 'obj:obj-4']);
  // an entry of an unknown type draws nothing
  list.sync([...LIST, entry('obj-9', 'teapot', 'Field/Robot')], input());
  assert.equal(list.size, 4);
  list.dispose();
});

test('robots and ghosts: the pose matrix of their topic\'s frame (Pedro, or FTC from meta.frame), like the pose layers', () => {
  const list = new ObjectList();
  list.sync(LIST, input());
  const robot = list.objectOf('obj-1');
  nearVec(robot.matrix.elements, poseMatrix('pedro', S, { x: 40, y: 30, heading: Math.PI / 2 }), 1e-12, 'robot');
  const ghost = list.objectOf('obj-2');
  nearVec(ghost.matrix.elements, poseMatrix('ftc', S, { x: 0, y: 0, heading: 0 }), 1e-12, 'ghost');
  // the FTC origin is the field center: the ghost stands at the world origin, turned like a Pedro heading of -pi/2
  nearVec(transformPoint(ghost.matrix.elements, [0, 0, 0]), [0, 0, 0], 1e-12, 'ghost at the center');
  nearVec(transformPoint(ghost.matrix.elements, [1, 0, 0]), transformPoint(poseMatrix('pedro', S, { x: 72, y: 72, heading: -Math.PI / 2 }), [1, 0, 0]), 1e-12, 'same heading');
  // the app's Field frame applies to a topic with no meta.frame
  list.sync(LIST, input(values(), { frame: 'ftc' }));
  nearVec(list.objectOf('obj-1').matrix.elements, poseMatrix('ftc', S, { x: 40, y: 30, heading: Math.PI / 2 }), 1e-12, 'Field frame');
  assert.deepEqual(entryPoseMatrix(LIST[0], input({ 'Field/Robot': ['x'] })), null);
  // a pose that goes away hides the object and its label
  list.sync(LIST, input({ ...values(), 'Field/Robot': undefined }));
  assert.equal(list.objectOf('obj-1').visible, false);
  assert.ok(!list.labels().some((l) => l.id === 'obj:obj-1'));
  list.dispose();
});

test('a robot is a solid box with edges and a front marker; a ghost is see-through with no marker; both the robot shape', () => {
  const list = new ObjectList();
  const shape = { min: [-8, -7, 0], max: [10, 7, 12] };
  list.sync(LIST.slice(0, 2), input(), shape);
  const robot = list.objectOf('obj-1');
  assert.deepEqual(robot.children.map((c) => c.name.split('.').at(-1)), ['fill', 'edges', 'front']);
  const fill = robot.children[0];
  fill.geometry.computeBoundingBox();
  const bb = fill.geometry.boundingBox;
  nearVec([bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z], [18, 14, 12], 1e-9, 'size');
  nearVec([fill.position.x, fill.position.y, fill.position.z], [1, 0, 6], 1e-9, 'center');
  assert.equal(fill.material.color.getHexString(), OBJECT_PALETTE[0].hex.slice(1));
  const ghost = list.objectOf('obj-2');
  assert.deepEqual(ghost.children.map((c) => c.name.split('.').at(-1)), ['fill', 'edges']);
  assert.ok(ghost.children[0].material.opacity < fill.material.opacity, 'see-through');
  assert.equal(ghost.children[0].material.depthWrite, false);
  // the label sits above the top of the box, at its center
  const label = list.labels().find((l) => l.id === 'obj:obj-1');
  nearVec(label.at, transformPoint(robot.matrix.elements, [1, 0, 12 + OBJECT_LABEL_LIFT_IN]), 1e-12, 'anchor');
  assert.deepEqual([label.kind, label.text, label.color, label.prio], ['object', 'robot obj-1', OBJECT_PALETTE[0].hex, OBJECT_LABEL_PRIO]);
  list.dispose();
});

test('trajectories: planObjects.ts ribbons above the planned routes, from a path or a route plan\'s drive steps, in its frame', () => {
  const list = new ObjectList();
  const route = entry('obj-5', 'trajectory', 'Field/Auto');
  list.sync([LIST[2], route], input());
  const path = list.objectOf('obj-3');
  const ribbon = path.children.find((c) => c.name.endsWith('.ribbon.0'));
  const want = ribbonVertices(values()['Field/Path'], 'pedro', S, OBJECT_RIBBON);
  assert.deepEqual([...ribbon.geometry.getAttribute('position').array], [...want.positions]);
  assert.deepEqual([...ribbon.geometry.index.array], want.indices);
  const arrow = path.children.find((c) => c.name.endsWith('.arrow.0'));
  assert.deepEqual([...arrow.geometry.getAttribute('position').array], [...ribbonArrowHead(values()['Field/Path'], 'pedro', S, OBJECT_RIBBON)]);
  assert.ok(OBJECT_RIBBON.liftIn > 0.3, 'above the trail (0.3 in) and the planned routes (0.15 in)');
  // the route plan: its one drive step, in its topic's FTC frame
  const r = list.objectOf('obj-5').children.find((c) => c.name.endsWith('.ribbon.0'));
  assert.deepEqual([...r.geometry.getAttribute('position').array], [...ribbonVertices([-40, -40, 0, -40, 0, 20], 'ftc', S, OBJECT_RIBBON).positions]);
  const label = list.labels().find((l) => l.id === 'obj:obj-5');
  nearVec(label.at, frameToWorld('ftc', S, [0, 20, OBJECT_RIBBON.liftIn + OBJECT_LABEL_LIFT_IN]), 1e-12, 'the label at its end');
  // no value yet: nothing drawn, no label
  assert.equal(trajectoryGeometry(LIST[2], input({})), null);
  list.sync([LIST[2]], input({}));
  assert.equal(list.objectOf('obj-3').visible, false);
  assert.deepEqual(list.labels(), []);
  list.dispose();
});

test('a component set: a small box per part under its robot object, else the main robot pose; hidden with no robot pose', () => {
  const list = new ObjectList();
  list.sync(LIST, input());
  const set = list.objectOf('obj-4');
  assert.equal(set.children.length, 2);
  nearVec(set.matrix.elements, list.objectOf('obj-1').matrix.elements, 0, 'the robot object\'s matrix');
  nearVec([set.children[1].position.x, set.children[1].position.y, set.children[1].position.z], [-4, 2, 14], 0, 'part 2 in robot inches');
  near(set.children[1].rotation.z, 1.2, 1e-12, 'yaw');
  const part = set.children[0].children[0];
  part.geometry.computeBoundingBox();
  near(part.geometry.boundingBox.max.x - part.geometry.boundingBox.min.x, COMPONENT_BOX_IN, 1e-9, 'part size');
  // with no robot object: the main robot pose
  const free = [{ ...LIST[3], robotId: null }];
  list.sync(free, input());
  nearVec(list.objectOf('obj-4').matrix.elements, poseMatrix('pedro', S, { x: 72, y: 72, heading: 0 }), 1e-12, 'main pose');
  list.sync(free, input(values(), { main: null }));
  assert.equal(list.objectOf('obj-4').visible, false, 'no main pose: hidden');
  // a hidden robot object takes its parts with it
  list.sync([{ ...LIST[0], visible: false }, LIST[3]], input());
  assert.equal(list.objectOf('obj-4').visible, false);
  list.dispose();
});

test('freed on delete and on hide; rebuilt only when its color, the robot shape, or its value changes; a pose only moves it', () => {
  const list = new ObjectList();
  list.sync(LIST, input());
  const robot = list.objectOf('obj-1');
  const robotRes = watchDisposal(robot);
  const path = list.objectOf('obj-3');
  const pathRes = watchDisposal(path);
  assert.ok(robotRes.length >= 5 && pathRes.length >= 2);
  // a new pose: the same object, moved
  list.sync(LIST, input({ ...values(), 'Field/Robot': [50, 60, 0] }));
  assert.equal(list.objectOf('obj-1'), robot);
  nearVec(robot.matrix.elements, poseMatrix('pedro', S, { x: 50, y: 60, heading: 0 }), 1e-12);
  assert.ok(robotRes.every((r) => !r.disposed));
  // a new color: rebuilt, the old one freed
  const recolored = LIST.map((e) => (e.id === 'obj-1' ? { ...e, color: '#123456' } : e));
  list.sync(recolored, input());
  assert.notEqual(list.objectOf('obj-1'), robot);
  assert.ok(robotRes.every((r) => r.disposed), 'every geometry and material freed');
  assert.equal(robot.parent, null);
  // a new robot shape rebuilds the robots and ghosts
  const before = list.objectOf('obj-2');
  list.sync(recolored, input(), { min: [-5, -5, 0], max: [5, 5, 5] });
  assert.notEqual(list.objectOf('obj-2'), before);
  // a new path value rebuilds the trajectory
  list.sync(recolored, input({ ...values(), 'Field/Path': [0, 0, 20, 20] }));
  assert.ok(pathRes.every((r) => r.disposed));
  // delete: freed and gone from the root
  const last = list.objectOf('obj-3');
  const lastRes = watchDisposal(last);
  list.sync(recolored.filter((e) => e.id !== 'obj-3'), input());
  assert.equal(list.objectOf('obj-3'), undefined);
  assert.equal(last.parent, null);
  assert.ok(lastRes.every((r) => r.disposed));
  // dispose: everything freed, twice is safe
  const all = list.root.children.flatMap((c) => watchDisposal(c));
  const parent = new Group();
  parent.add(list.root);
  list.dispose();
  list.dispose();
  assert.ok(all.every((r) => r.disposed));
  assert.equal(list.root.parent, null);
  assert.equal(list.size, 0);
});

test('the robot shape: the box robot\'s or a model\'s bounds in robot inches, whatever its pose; hidden parts left out', () => {
  const dims = robotBoxDims({ robot: { w: 16, l: 18 }, bumperIn: 1 });
  const box = buildRobotBox(dims, robotColorsFrom({ aluminum: '#999999', structure: '#666666', neutral: '#444444', red: '#ff0000', blue: '#0000ff' }));
  box.setPose('pedro', S, { x: 30, y: 100, heading: 1 });
  const shape = robotShapeOf(box.root);
  nearVec(shape.min.slice(0, 2), [-9, -8], 1e-6, 'min');
  nearVec(shape.max.slice(0, 2), [9, 8], 1e-6, 'max');
  near(shape.min[2], 0, 1, 'on the floor');
  near(shape.max[2], dims.heightIn, 0.2, 'top');
  box.dispose();
  // a model: its meshes, a hidden one left out
  const root = new Group();
  root.matrixAutoUpdate = false;
  root.matrix.fromArray(poseMatrix('ftc', S, { x: 10, y: -20, heading: 2 }));
  const a = new Mesh(new BoxGeometry(10, 6, 4), new MeshBasicMaterial());
  a.position.set(2, 0, 2);
  const hidden = new Mesh(new BoxGeometry(100, 100, 100), new MeshBasicMaterial());
  hidden.visible = false;
  root.add(a, hidden);
  const m = robotShapeOf(root);
  nearVec([...m.min, ...m.max], [-3, -3, 0, 7, 3, 4], 1e-6);
  assert.equal(robotShapeOf(null), null);
  assert.equal(robotShapeOf(new Group()), null);
  assert.deepEqual(DEFAULT_ROBOT_SHAPE, { min: [-9, -9, 0], max: [9, 9, 6] });
});

// ------------------------------------------------------------------------------------------------ labels and ink

const VIEW = read('src/field/fieldView.ts');
function loadReadableInk() {
  const a = VIEW.indexOf('export function rgbOf(');
  const b = VIEW.indexOf('// ----', a);
  assert.ok(a >= 0 && b > a, 'fieldView.ts has rgbOf and readableInk');
  const js = stripTypeScriptTypes(VIEW.slice(a, b)).replace(/^export /gm, '');
  return new Function(`${js}\nreturn readableInk;`)();
}

test('label ink: every object label reads at 4.5:1 or better in both themes, laid out through labels.ts', () => {
  const readableInk = loadReadableInk();
  const list = new ObjectList();
  const colors = [...OBJECT_PALETTE.map((c) => c.hex), '#ffffff', '#000000', '#777777', '#ffff00'];
  const entries = colors.map((c, i) => entry(`obj-${i + 1}`, 'robot', 'Field/Robot', { color: c, label: `Object ${i + 1}` }));
  list.sync(entries, input());
  // a camera at a height looking at the robot: every anchor projects on the view
  const vp = lookDown();
  for (const theme of ['light', 'dark']) {
    const { bg, ink } = OBJECT_LABEL_THEMES[theme];
    const drawn = [];
    const placer = { label: (s) => s.draw({ x: 0, y: 0, w: s.w, h: s.h }) };
    const placed = layoutLabels(list.labels(), vp, 800, 600, { placer, readableInk, measure: (t) => ({ w: t.length * 8, h: 20 }), bg, ink, em: 12 }, drawn);
    assert.equal(placed.length, colors.length, `${theme}: every label laid out`);
    for (const p of placed) {
      const ratio = contrast(parseHex(rgbHex(p.ink)), parseHex(bg));
      assert.ok(ratio >= 4.5 - 1e-6, `${theme}: ${p.border} gives ${p.ink} at ${ratio.toFixed(2)}:1`);
      assert.equal(p.kind, 'object');
      assert.ok(p.text.startsWith('Object '), 'a name, never color alone');
    }
  }
  list.dispose();
});

/** A view-projection that sees the field from 4 m above its center, looking down. */
function lookDown() {
  // perspective 60 deg, eye 4 m above the center looking down (-Y), up = -Z
  const f = 1 / Math.tan(Math.PI / 6);
  const aspect = 800 / 600;
  const near_ = 0.1;
  const far_ = 100;
  const P = [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far_ + near_) / (near_ - far_), -1, 0, 0, (2 * far_ * near_) / (near_ - far_), 0];
  // view: world (x, y, z) -> camera (x, -z, y - 4): right is +X, up is -Z, and the camera looks down -Y
  const V = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, -4, 1];
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += P[k * 4 + r] * V[c * 4 + k];
  return out;
}
/** `#rrggbb` or `rgb(r, g, b)` as #rrggbb. */
function rgbHex(c) {
  if (c.startsWith('#')) return c;
  const m = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(c);
  return `#${[m[1], m[2], m[3]].map((v) => Math.round(Number(v)).toString(16).padStart(2, '0')).join('')}`;
}

test('the object labels: the labels.ts spots around the anchor first, then two rings farther out where the robot labels already sit', () => {
  const near8 = candidatesAround(100, 100, 60, 20);
  const all = objectLabelCandidates(100, 100, 60, 20);
  assert.deepEqual(all.slice(0, 8), near8);
  assert.equal(all.length, 24);
  assert.ok(all.slice(8).every(([x, y]) => Math.hypot(x + 30 - 100, y + 10 - 100) > Math.min(...near8.map(([a, b]) => Math.hypot(a + 30 - 100, b + 10 - 100)))), 'farther out');
  // a placer that takes the first spot clear of the taken boxes, else drops the label
  const taken = near8.map(([x, y]) => ({ x, y, w: 60, h: 20 }));
  const free = (s) => (x, y) => taken.every((b) => !(x < b.x + b.w && x + s.w > b.x && y < b.y + b.h && y + s.h > b.y));
  const placer = { label: (s) => { const c = s.cands.find(([x, y]) => free(s)(x, y)); if (c) s.draw({ x: c[0], y: c[1], w: s.w, h: s.h }); } };
  const tools = { placer, readableInk: (c) => c, measure: () => ({ w: 60, h: 20 }), bg: '#ffffff', ink: '#000000' };
  const label = { id: 'obj:a', kind: 'object', text: 'Object A', at: [0, 0, 0], color: '#2f80ed', prio: OBJECT_LABEL_PRIO };
  // an identity view-projection: world (0, 0) is the middle of a 200 x 200 view (100, 100)
  const vp = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  assert.deepEqual(layoutLabels([label], vp, 200, 200, tools), [], 'labels.ts alone drops it');
  const placed = layoutObjectLabels([label], vp, 200, 200, tools);
  assert.equal(placed.length, 1);
  assert.ok(free({ w: 60, h: 20 })(placed[0].x, placed[0].y));
  assert.deepEqual(layoutObjectLabels([label], vp, 0, 200, tools), []);
});

test('no WebGL text, three.js only (node-loadable), and a registration point for 8 S27\'s drawers', () => {
  const src = read('src/field/3d/objectObjects.ts');
  assert.doesNotMatch(src, /TextGeometry|CanvasTexture|Sprite\b|document\.|window\./);
  assert.match(src, /import \{ disposeObject \} from '\.\/renderer\.ts';/);
  assert.match(src, /import \{ ribbonArrowHead, ribbonVertices \} from '\.\/planObjects\.ts';/);
  const drawer = { deps: () => [], build: () => new Group(), place: () => [0, 0, 0] };
  registerObjectDrawer('axesTest', drawer);
  assert.equal(OBJECT_DRAWERS.axesTest, drawer);
  delete OBJECT_DRAWERS.axesTest;
});
