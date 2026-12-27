// The 3D view's DOM labels: app/src/field/3d/labels.ts. Projection against hand-computed
// values and against three.js's own camera matrices, labels behind the camera hidden, and no two placed label boxes
// overlapping when laid out with the real field/placer.ts Placer and field/fieldInk.ts readableInk. placer.ts reads
// import.meta.env, so node cannot import it: the Placer class and its helpers are taken from the file's text,
// the types stripped (node:module stripTypeScriptTypes), and run (the tests/targetLegend.test.mjs way).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PerspectiveCamera } from 'three';
import {
  boxCircle, boxesOverlap, candidatesAround, layoutLabels, lookAtViewMatrix, mat4Mul, perspectiveMatrix, placedKey, poleCandidates, poseLabels, POSE_LABEL_LIFT_IN,
  POSE_LABEL_PRIO, projectPoint, shortName, viewProjection,
} from '../../src/field/3d/labels.ts';
import { readableInk } from '../../src/field/fieldInk.ts';
import { WORLD_PER_INCH } from '../../src/field/3d/sceneFrame.ts';

const here = dirname(fileURLToPath(import.meta.url));
const PLACER = readFileSync(join(here, '..', '..', 'src', 'field', 'placer.ts'), 'utf8').replace(/\r\n/g, '\n');

/** The Placer class (with the obstacle helpers it uses) from placer.ts, as runnable JS. */
function loadPlacer() {
  const between = (from, to) => {
    const a = PLACER.indexOf(from);
    const b = PLACER.indexOf(to, a);
    assert.ok(a >= 0 && b > a, `placer.ts has ${from.slice(0, 30)}`);
    return PLACER.slice(a, b);
  };
  const cls = PLACER.slice(PLACER.indexOf('export class Placer'), PLACER.indexOf('\n}\n', PLACER.indexOf('export class Placer')) + 3);
  const text = [
    between('const OB_BOX = 0;', 'export class Placer'),
    cls,
  ]
    .join('\n')
    .replace(/import\.meta\.env\.DEV/g, 'false')
    .replace(/^export /gm, '');
  return new Function(`${stripTypeScriptTypes(text)}\nreturn Placer;`)();
}

const Placer = loadPlacer();
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

/** A 90 degree camera at (0, 0, 5) looking at the origin, square view. */
function camera90(w = 400, h = 400) {
  const proj = perspectiveMatrix(90, w / h, 0.1, 100);
  const view = lookAtViewMatrix([0, 0, 5], [0, 0, 0], [0, 1, 0]);
  return { vp: viewProjection(proj, view), w, h };
}

test('projection: hand-computed points of a 90 degree camera', () => {
  const { vp, w, h } = camera90();
  const c = projectPoint(vp, [0, 0, 0], w, h);
  assert.ok(c && near(c.x, 200) && near(c.y, 200), 'the target lands in the middle');
  // 1 m in front of the camera (z = 4), half a meter right and up: tan 45 = 1, so x = 0.5 of the half width
  const p = projectPoint(vp, [0.5, 0.5, 4], w, h);
  assert.ok(p && near(p.x, 300) && near(p.y, 100), `right and up of the middle (${p?.x}, ${p?.y})`);
  // the left edge of the view at 2 m: x = -2 at z = 3
  const e = projectPoint(vp, [-2, 0, 3], w, h);
  assert.ok(e && near(e.x, 0) && near(e.y, 200));
  // a wider view keeps the vertical scale and shrinks x by the aspect
  const wide = viewProjection(perspectiveMatrix(90, 2, 0.1, 100), lookAtViewMatrix([0, 0, 5], [0, 0, 0]));
  const q = projectPoint(wide, [0.5, 0.5, 4], 800, 400);
  assert.ok(q && near(q.x, 400 + 0.25 * 400) && near(q.y, 100));
});

test('projection: the matrices match a three.js PerspectiveCamera', () => {
  const cam = new PerspectiveCamera(50, 1.6, 0.05, 100);
  cam.position.set(-0.6, 2.6, 4.4);
  cam.lookAt(0, 0.2, -0.3);
  cam.updateMatrixWorld();
  const ours = viewProjection(perspectiveMatrix(50, 1.6, 0.05, 100), lookAtViewMatrix([-0.6, 2.6, 4.4], [0, 0.2, -0.3], [0, 1, 0]));
  const theirs = mat4Mul(cam.projectionMatrix.elements, cam.matrixWorldInverse.elements);
  ours.forEach((v, i) => assert.ok(near(v, theirs[i], 1e-9), `element ${i}: ${v} vs ${theirs[i]}`));
});

test('a point behind the camera, or past its far plane, is hidden', () => {
  const { vp, w, h } = camera90();
  assert.equal(projectPoint(vp, [0, 0, 6], w, h), null, 'behind the eye');
  assert.equal(projectPoint(vp, [0, 0, 5], w, h), null, 'on the eye plane');
  assert.equal(projectPoint(vp, [0, 0, -200], w, h), null, 'past the far plane');
  assert.equal(projectPoint(vp, [30, 0, 0], w, h), null, 'far off the view');
  // a label at such a point is never asked for
  const asked = [];
  const placer = { label: (s) => asked.push(s) };
  const out = layoutLabels(
    [
      { id: 'behind', kind: 'pose', text: 'Behind', at: [0, 0, 6], color: '#3e63dd', prio: 100 },
      { id: 'front', kind: 'pose', text: 'Front', at: [0, 0, 0], color: '#3e63dd', prio: 100 },
    ],
    vp,
    w,
    h,
    { placer, readableInk: (c) => c, measure: (t) => ({ w: t.length * 7, h: 18 }), bg: '#111111', ink: '#eeeeee' },
  );
  assert.deepEqual(asked.map((s) => s.group), ['field3d:pose']);
  assert.equal(out.length, 0, 'the stub placer drew nothing');
});

test('labels laid out with the real Placer never overlap and stay inside the view', () => {
  const { vp, w, h } = camera90(420, 300);
  const labels = [];
  // twelve labels crowded around the middle of the view, and one in a far corner
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    labels.push({ id: `l${i}`, kind: i % 2 ? 'route' : 'pose', text: `Label number ${i + 1}`, at: [0.05 * Math.cos(a), 0.05 * Math.sin(a), 0], color: i % 3 ? '#e5484d' : '#3e63dd', prio: 100 - i, keep: i === 0 });
  }
  labels.push({ id: 'far', kind: 'keepOut', text: 'Far corner', at: [-5, 3.5, 0], color: '#888888', prio: 35 });
  const placer = new Placer(w, h);
  const out = layoutLabels(labels, vp, w, h, { placer, readableInk, measure: (t) => ({ w: t.length * 6.5 + 14, h: 22 }), bg: '#ffffff', ink: '#111111', em: 12 });
  assert.ok(out.length >= 3, `some labels are placed (${out.length})`);
  assert.ok(out.length < labels.length, "the crowded ones that do not fit are dropped");
  assert.ok(out.some((p) => p.id === 'l0'), 'the kept label is placed');
  assert.ok(out.some((p) => p.id === 'far'), 'a label with room of its own is placed');
  for (let i = 0; i < out.length; i++) {
    const a = out[i];
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= w && a.y + a.h <= h, `${a.id} is inside the view`);
    for (let j = i + 1; j < out.length; j++) assert.equal(boxesOverlap(a, out[j]), false, `${a.id} and ${out[j].id} overlap`);
  }
  // each text reads at 4.5:1 on the chip
  for (const p of out) assert.match(p.ink, /^rgb\(/);
  // the same frame again gives the same key; a moved camera changes it
  const again = layoutLabels(labels, vp, w, h, { placer: placer.reset(w, h), readableInk, measure: (t) => ({ w: t.length * 6.5 + 14, h: 22 }), bg: '#ffffff', ink: '#111111', em: 12 });
  const key = placedKey(again);
  assert.equal(key, placedKey(out));
  const moved = viewProjection(perspectiveMatrix(90, w / h, 0.1, 100), lookAtViewMatrix([1, 0, 5], [1, 0, 0]));
  const shifted = layoutLabels(labels, moved, w, h, { placer: placer.reset(w, h), readableInk, measure: (t) => ({ w: t.length * 6.5 + 14, h: 22 }), bg: '#ffffff', ink: '#111111', em: 12 }, []);
  assert.notEqual(placedKey(shifted), key);
});

test('the names of a route, a step, and a ghost keep off the robot; its own name stays by it', () => {
  const { vp, w, h } = camera90(600, 500);
  // a box robot of 18 x 18 x 14 in the middle of the view: robot inches, x to the right, z up
  const k = 0.04;
  const m = [k, 0, 0, 0, 0, 0, -k, 0, 0, k, 0, 0, 0, 0, 0, 1];
  const robot = boxCircle(vp, m, [-9, -9, 0], [9, 9, 14], w, h);
  assert.ok(near(robot.x, 300) && robot.r > 15 && robot.r < 60, JSON.stringify(robot));
  assert.equal(boxCircle(vp, m, [-9, -200, 0], [9, 9, 14], w, h), null, 'behind the camera');
  const label = (id, kind, text, y, prio) => ({ id, kind, text, at: [0, y, 0], color: '#e5484d', prio, keep: id === 'pose:robot' });
  const labels = [label('pose:robot', 'pose', 'Actual', 17 * k, 100), label('route:a', 'route', 'Wait, shoot four, take three, shoot three', 0, 50), label('pose:start', 'pose', 'Start pose', 17 * k, 80), label('step:a:7', 'step', 'Step 8 · End here', 0, 95)];
  const covers = (p) => Math.hypot(Math.max(p.x, Math.min(robot.x, p.x + p.w)) - robot.x, Math.max(p.y, Math.min(robot.y, p.y + p.h)) - robot.y) < robot.r;
  const lay = (more) => layoutLabels(labels, vp, w, h, { placer: new Placer(w, h), readableInk, measure: (t) => ({ w: t.length * 6.5 + 14, h: 22 }), bg: '#ffffff', ink: '#111111', em: 12, ...more });
  assert.ok(lay({}).some((p) => p.id !== 'pose:robot' && covers(p)), 'they cover it when nobody says where it is');
  const out = lay({ robot });
  assert.equal(out.length, 4, 'every name is still shown');
  assert.deepEqual(out.filter((p) => p.id !== 'pose:robot' && covers(p)).map((p) => p.id), []);
});

test('a small window: the route name and its end stay on the view, off the robot, while it drives through a crowd', () => {
  // the places of a 1366 x 768 window (view px), with a view matrix that maps a world point (x, y) to that pixel
  const [w, h] = [1100, 630];
  const flat = [2 / w, 0, 0, 0, 0, -2 / h, 0, 0, 0, 0, 1, 0, -1, 1, 0, 1];
  const placer = new Placer(w, h);
  const wide = { 'route:a': 276, 'step:a:7': 168, 'poi:aim': 141 };
  const lay = (x, y) =>
    layoutLabels(
      [
        ...[[404, 487, 'HIVE'], [277, 518, 'FLOWER'], [361, 447, 'FLOWER'], [500, 464, 'FLOWER'], [481, 558, 'FLOWER']].map(([ex, ey, text], i) => ({ id: `keepOut:${i}`, kind: 'keepOut', text, at: [ex, ey, 0], color: '#888888', prio: 35 })),
        { id: 'pose:robot', kind: 'pose', text: 'Actual', at: [x, y - 16, 0], color: '#111111', prio: 100, keep: true },
        { id: 'route:a', kind: 'route', text: 'Route', at: [395, 570, 0], color: '#e5484d', prio: 50, keep: true },
        { id: 'step:a:7', kind: 'step', text: 'Step 8 · End', at: [395, 564, 0], color: '#e5484d', prio: 95, keep: true },
        { id: 'poi:aim', kind: 'poi', text: 'Aim', at: [x + 12, y - 30, 0], color: '#111111', prio: 60 },
      ],
      flat,
      w,
      h,
      { placer: placer.reset(w, h), robot: { x, y, r: 20 }, readableInk, measure: (s) => ({ w: { Route: 276, 'Step 8 · End': wide['step:a:7'], Aim: 141, Actual: 56, HIVE: 47 }[s] ?? 68, h: 24 }), bg: '#ffffff', ink: '#111111', em: 12 },
    ).map((p) => ({ ...p }));
  const missing = new Set();
  const onRobot = new Set();
  // from the start to a FLOWER and back, then parked at the end
  for (let i = 0; i <= 400; i++) {
    const k = i <= 150 ? i / 150 : i <= 300 ? (300 - i) / 150 : 0;
    const [x, y] = [395 - 90 * k, 565 - 40 * k];
    const out = lay(x, y);
    for (const id of ['pose:robot', 'route:a', 'step:a:7']) if (!out.some((p) => p.id === id)) missing.add(id);
    for (const p of out) if (/^(route|step)/.test(p.id) && Math.hypot(Math.max(p.x, Math.min(x, p.x + p.w)) - x, Math.max(p.y, Math.min(y, p.y + p.h)) - y) < 20) onRobot.add(`${p.id} ${i}`);
    for (let a = 0; a < out.length; a++) for (let b = a + 1; b < out.length; b++) assert.equal(boxesOverlap(out[a], out[b]), false, `frame ${i}: ${out[a].id} and ${out[b].id} overlap`);
  }
  assert.deepEqual([...missing], [], 'dropped in some frame');
  assert.deepEqual([...onRobot], [], 'on the robot in some frame');
});

test('candidates: above, below, right, and left of the anchor first', () => {
  const c = candidatesAround(100, 50, 40, 20, 6);
  assert.deepEqual(c.slice(0, 4), [
    [80, 24],
    [80, 56],
    [106, 40],
    [54, 40],
  ]);
});

test('pose labels: a ghost within 2 in and 3 degrees of the robot has no label of its own', () => {
  const rad = (d) => (d * Math.PI) / 180;
  const at = (inches, deg) => ({ position: [1 + inches * WORLD_PER_INCH, 0, 1], yaw: rad(deg) });
  const ids = (ghost, robotDeg = 0) =>
    poseLabels([{ id: 'vision', label: 'Vision pose', world: ghost }, { id: 'robot', label: 'Robot', world: at(0, robotDeg) }], 6, () => '#fff').map((l) => l.id);
  assert.deepEqual(ids(at(1.9, 2.9)), ['pose:robot']);
  assert.deepEqual(ids(at(2.1, 0)), ['pose:vision', 'pose:robot'], 'farther away');
  assert.deepEqual(ids(at(0, 3.1)), ['pose:vision', 'pose:robot'], 'turned');
  assert.deepEqual(ids(at(0, -179), 179), ['pose:robot'], 'the heading wraps');
  assert.equal(poseLabels([{ id: 'vision', label: 'Vision pose', world: at(0, 0) }], 6, () => '#fff').length, 1, 'no robot drawn: the ghost keeps its label');
});

test('pose labels: the name above the box top, the robot first and kept, faded ghosts left out', () => {
  const specs = [
    { id: 'robot', label: 'Robot', world: { position: [0.1, 0, -0.2], yaw: 0 } },
    { id: 'vision', label: 'Vision pose', world: { position: [0.5, 0, 0.5], yaw: 0 }, alpha: 0.6 },
    { id: 'start', label: 'Start pose', world: { position: [1, 0, 1], yaw: 0 }, alpha: 0 },
  ];
  const out = poseLabels(specs, 6, (id) => `color:${id}`);
  assert.equal(out.length, 2);
  const [robot, vision] = out;
  assert.equal(robot.text, 'Robot');
  assert.equal(robot.prio, POSE_LABEL_PRIO.robot);
  assert.equal(robot.keep, true);
  assert.equal(robot.color, 'color:robot');
  assert.ok(near(robot.at[1], (6 + POSE_LABEL_LIFT_IN) * WORLD_PER_INCH, 1e-12));
  assert.deepEqual([robot.at[0], robot.at[2]], [0.1, -0.2]);
  assert.equal(vision.prio, POSE_LABEL_PRIO.ghost);
  assert.equal(vision.keep, false);
  assert.equal(vision.kind, 'pose');
});

test('a chip stands on a pole over what it names, and its name drops the note in parentheses', () => {
  const [w, h] = [90, 22];
  for (const [x, y] of poleCandidates(200, 200, w, h, false)) {
    assert.ok(y + h <= 200 - 8, 'at least 8 px over the anchor');
    assert.ok(x < 200 && x + w > 200, 'the pole meets the chip');
  }
  assert.deepEqual(poleCandidates(200, 20, w, h, false).at(-1), [155, 26], 'below it only at the top edge of the view');
  assert.equal(shortName('FLOWER (far wall)'), 'FLOWER');
  assert.equal(shortName('(a)'), '(a)');
});
