// The 3D pose source in the scene (r3-posesrc): robot/poseRank.ts setPoseSource3d and poseSource3d (the rank
// stays the default and the 2D main pose never changes), field/3d/poseObjects.ts drawing the second pose as a dimmed
// copy of the robot shown (shared geometry, its own see-through materials, colors that follow the robot, freed without
// touching the robot), and the page wiring: one mount line in Field3dView.tsx, the control and legend files, and their
// words. Synthetic generic names only.
// Run through the lane guard (memguard.ps1), never the whole suite at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';

const here = dirname(fileURLToPath(import.meta.url));
const APP = join(here, '..', '..');
const read = (rel) => readFileSync(join(APP, rel), 'utf8').replace(/\r\n/g, '\n');

const R = await import('../../src/robot/poseRank.ts');
const P = await import('../../src/field/3d/poseObjects.ts');
const M = await import('../../src/field/3d/robotMesh.ts');
const { poseMatrix } = await import('../../src/field/3d/sceneFrame.ts');

const S = 141.348;
const topic = (name, meta) => ({ name, type: 'double[]', writable: false, kind: 'pose', ...(meta ? { meta } : {}) });
const TOPICS = {
  'Field/Robot': topic('Field/Robot'),
  'Field/Truth': topic('Field/Truth'),
  'Field/Vision': topic('Field/Vision', { role: 'visionPose', frame: 'ftc' }),
};
const COLORS = M.robotColorsFrom({ aluminum: '#808080', structure: '#404040', neutral: '#101010', red: '#cc2222', blue: '#2255cc' });
const POSE_COLORS = P.poseColorsFrom({ accent: '#7744aa', alt: '#2288aa', warn: '#cc8800', muted: '#888888' });

test('poseRank: no chooser pairs the actual pose and its estimate (f-pose), else keeps the rank; a chooser names the 3D main and ghost; unknown or equal topics are dropped', () => {
  R.setPoseSource3d(null);
  // f-pose: the 3D card pairs them without the 3D page (its chooser) open
  assert.deepEqual(R.poseSource3d(TOPICS), { main: 'Field/Truth', ghost: 'Field/Robot', paired: true });
  const noTruth = { 'Field/Robot': TOPICS['Field/Robot'], 'Field/Vision': TOPICS['Field/Vision'] };
  assert.deepEqual(R.poseSource3d(noTruth), { main: R.mainPoseTopic(noTruth) });
  R.setPoseSource3d(() => ({ main: 'Field/Truth', ghost: 'Field/Robot' }));
  try {
    assert.deepEqual(R.poseSource3d(TOPICS), { main: 'Field/Truth', ghost: 'Field/Robot' });
    // the 2D main pose (the Field widget, the Odometry view, the cards) never follows the 3D choice
    assert.equal(R.mainPoseTopic(TOPICS), 'Field/Robot');
    R.setPoseSource3d(() => ({ main: 'Gone', ghost: 'Field/Robot' }));
    assert.deepEqual(R.poseSource3d(TOPICS), { main: 'Field/Robot' }, 'a main that is not there: the rank; a ghost equal to the main: none');
  } finally {
    R.setPoseSource3d(null);
  }
});

test('poseTopicsOf: the chooser drives the main and the ghost; a dashed ghost never repeats the robot copy', () => {
  R.setPoseSource3d(() => ({ main: 'Field/Truth', ghost: 'Field/Vision' }));
  try {
    assert.deepEqual(P.poseTopicsOf(TOPICS), { main: 'Field/Truth', vision: undefined, target: undefined, ghost: 'Field/Vision' });
    // an override (a pose picker) still wins
    assert.deepEqual(P.poseTopicsOf(TOPICS, { main: 'Field/Robot', ghost: 'Field/Truth' }), { main: 'Field/Robot', vision: 'Field/Vision', target: undefined, ghost: 'Field/Truth' });
  } finally {
    R.setPoseSource3d(null);
  }
  // no chooser and no actual pose: the shape is as before (no ghost key)
  assert.deepEqual(P.poseTopicsOf({ 'Field/Robot': TOPICS['Field/Robot'], 'Field/Vision': TOPICS['Field/Vision'] }), { main: 'Field/Robot', vision: 'Field/Vision', target: undefined });
  // no chooser with an actual pose: the automatic pairing (f-pose)
  assert.deepEqual(P.poseTopicsOf(TOPICS), { main: 'Field/Truth', vision: 'Field/Vision', target: undefined, ghost: 'Field/Robot', paired: true });
  // an override breaks the pairing
  assert.equal(P.poseTopicsOf(TOPICS, { main: 'Field/Robot' }).paired, undefined);
});

test('specs: the ghost pose comes after the dashed ghosts, with its label', () => {
  R.setPoseSource3d(() => ({ main: 'Field/Truth', ghost: 'Field/Robot' }));
  try {
    const values = { 'Field/Robot': [10, 20, 0], 'Field/Truth': [12, 20, 0.1], 'Field/Vision': [0, 0, 0] };
    const specs = P.poseObjectSpecs({ topics: TOPICS, values, S });
    assert.deepEqual(specs.map((s) => [s.id, s.topic]), [['robot', 'Field/Truth'], ['vision', 'Field/Vision'], ['ghost', 'Field/Robot']]);
    assert.equal(specs[2].label, P.POSE_OBJECT_LABEL.ghost);
    assert.equal(specs[2].label, 'Ghost');
    // no value: no ghost
    assert.deepEqual(P.poseObjectSpecs({ topics: TOPICS, values: { 'Field/Truth': [1, 2, 0] }, S }).map((s) => s.id), ['robot']);
  } finally {
    R.setPoseSource3d(null);
  }
});

test('dimmedRobotCopy: same tree on the same geometry, cloned see-through materials, freed without the geometry', () => {
  const src = new Group();
  const geo = new BoxGeometry(1, 1, 1);
  const mat = new MeshStandardMaterial({ color: '#ff0000', opacity: 0.8 });
  const a = new Mesh(geo, mat);
  a.name = 'part.a';
  a.position.set(1, 2, 3);
  const b = new Mesh(geo, mat);
  b.visible = false;
  src.add(a);
  a.add(b);
  src.userData = { cycle: src }; // a robot's userData may hold scene nodes: the copy never clones it
  const copy = P.dimmedRobotCopy(src, 0.5);
  const ca = copy.root.children[0];
  assert.equal(ca.name, 'part.a');
  assert.equal(ca.geometry === geo, true, 'the geometry is shared');
  assert.equal(ca.material === mat, false, 'the material is cloned');
  assert.equal(ca.children[0].material === ca.material, true, 'one clone per source material');
  assert.equal(ca.material.transparent, true);
  assert.equal(ca.material.depthWrite, false);
  assert.ok(Math.abs(ca.material.opacity - 0.4) < 1e-12);
  assert.deepEqual(ca.position.toArray(), [1, 2, 3]);
  assert.equal(ca.children[0].visible, false);
  assert.equal(copy.materials.length, 1);
  let geoFreed = false;
  let matFreed = false;
  let copyFreed = false;
  geo.addEventListener('dispose', () => (geoFreed = true));
  mat.addEventListener('dispose', () => (matFreed = true));
  ca.material.addEventListener('dispose', () => (copyFreed = true));
  const parent = new Group();
  parent.add(copy.root);
  P.freeDimmedCopy(copy);
  assert.equal(copyFreed, true);
  assert.equal(geoFreed, false, 'the robot keeps its geometry');
  assert.equal(matFreed, false, 'the robot keeps its materials');
  assert.equal(copy.root.parent, null);
});

test('PoseObjects: the ghost pose draws the dimmed robot copy, follows the robot\'s colors, hides, and is freed', () => {
  const dims = M.robotBoxDims({ robot: { w: 18, l: 18 } });
  const objects = new P.PoseObjects({ dims, colors: POSE_COLORS, robot: M.buildRobotBox(dims, COLORS, 'red') });
  assert.equal(objects.modelGhost, null, 'built only when needed');
  R.setPoseSource3d(() => ({ main: 'Field/Truth', ghost: 'Field/Robot' }));
  try {
    const values = { 'Field/Robot': [10, 20, 0.5], 'Field/Truth': [12, 20, 0] };
    const specs = objects.update({ topics: TOPICS, values, S });
    assert.deepEqual(specs.map((s) => s.id), ['robot', 'ghost']);
    const g = objects.modelGhost;
    assert.ok(g);
    assert.equal(g.visible, true);
    assert.equal(g.parent === objects.ghostGroup, true, 'the Ghosts layer shows and hides it');
    assert.deepEqual(g.matrix.toArray(), poseMatrix('pedro', S, { x: 10, y: 20, heading: 0.5 }));
    assert.equal(g.userData.topic, 'Field/Robot');
    let meshes = 0;
    g.traverse((o) => {
      if (!o.material) return;
      meshes++;
      assert.equal(o.material.transparent, true);
      assert.ok(o.material.opacity <= P.MODEL_GHOST_OPACITY + 1e-12);
    });
    assert.ok(meshes > 0);
    // the robot's alliance recolors the box in place: the copy follows on the next update
    objects.robot.setAlliance('blue');
    objects.update({ topics: TOPICS, values, S });
    const colorsOf = (root) => {
      const out = [];
      root.traverse((o) => o.material?.color && out.push(o.material.color.getHexString()));
      return out.sort();
    };
    assert.deepEqual(colorsOf(g), colorsOf(objects.robot.root));
    // the ghost pose goes away: the copy hides; the same copy comes back
    objects.update({ topics: TOPICS, values: { 'Field/Truth': [12, 20, 0] }, S });
    assert.equal(g.visible, false);
    objects.update({ topics: TOPICS, values, S });
    assert.equal(objects.modelGhost === g, true);
    // a new robot: the old copy is freed and a new one is made from the new robot
    const freed = [];
    g.traverse((o) => o.material && o.material.addEventListener('dispose', () => freed.push(true)));
    objects.setRobot(M.buildRobotBox(dims, COLORS, 'red'));
    assert.ok(freed.length > 0);
    assert.equal(g.parent, null);
    objects.update({ topics: TOPICS, values, S });
    assert.notEqual(objects.modelGhost, g);
  } finally {
    R.setPoseSource3d(null);
  }
  objects.dispose();
  assert.equal(objects.modelGhost, null);
});

// ------------------------------------------------------------------------------------------------ the page

test('the page: one PoseSourceControl mount in Field3dView.tsx, the control and legend in their own files', () => {
  const view = read('src/pages/field3d/Field3dView.tsx');
  assert.match(view, /^import PoseSourceControl from '\.\/PoseSourceControl';$/m);
  assert.equal((view.match(/<PoseSourceControl /g) || []).length, 1);
  assert.match(view, /<PoseSourceControl scene=\{scene\} viewRef=\{viewRef\} \/>/);
  // the widget builds the same scene without the control (its pose source is the rank's when the page is closed)
  for (const f of ['src/widgets/special/Field3dWidget.tsx', 'src/pages/field3d/Field3dScene.ts']) assert.doesNotMatch(read(f), /PoseSourceControl|autoBind/, f);
  const ctl = read('src/pages/field3d/PoseSourceControl.tsx');
  assert.match(ctl, /setPoseSource3d\(null\)/, 'the chooser is cleared on unmount');
  assert.match(ctl, /import PoseLegend from '\.\/PoseLegend';/);
  assert.match(ctl, /import '\.\/poseSource\.css';/);
  assert.match(ctl, /addField3dAuditStates\('r3-posesrc'/);
  assert.match(ctl, /aria-haspopup="menu"/);
  assert.match(ctl, /aria-label=\{POSE_SOURCE_TEXT\.dismiss\}/);
  assert.doesNotMatch(ctl, /writeJSON|localStorage/, 'no binding is saved; the choice is an app setting per project');
  // f-pose: the page's legend is the one every field card shares
  assert.match(read('src/pages/field3d/PoseLegend.tsx'), /^export \{ default \} from '\.\.\/\.\.\/field\/poseLegend';$/m);
  const legend = read('src/field/poseLegend.tsx');
  assert.match(legend, /role="group"/);
  assert.match(legend, /import '\.\/poseLegend\.css';/);
  const style = read('src/field/poseStyle.ts');
  assert.match(style, /main: 'Main'/);
  assert.match(style, /ghost: 'Ghost'/);
  for (const f of ['src/pages/field3d/poseSource.css', 'src/field/poseLegend.css']) assert.doesNotMatch(read(f), /#[0-9a-f]{3,6}\b/i, `${f}: theme tokens only`);
  for (const f of ['src/pages/field3d/PoseSourceControl.tsx', 'src/pages/field3d/PoseLegend.tsx', 'src/pages/field3d/poseSource.css', 'src/field/poseLegend.tsx', 'src/field/poseLegend.css', 'src/field/poseStyle.ts']) {
    assert.doesNotMatch(read(f), /AScope|pollen|nectar|biobuzz/i, f);
  }
});
