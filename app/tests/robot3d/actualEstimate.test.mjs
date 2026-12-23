// Actual vs. estimated position (f-pose, five features decision 1, 2026-12-18): one look on every field card.
// field/poseStyle.ts (the shared style, words, error readout, and legend entries), robot/poseRank.ts (the actual pose,
// its estimate, the rank, and the automatic 3D pairing that lets the 3D card pair them without the 3D page), the 2D
// pair (widgets/special/fieldConfig.ts fieldPosePair), field/3d/poseObjects.ts (Actual and Estimate labels, the
// estimate's dashed outline), and the wiring in the 2D field, the 3D page and card, and the Auto Builder live view.
// Synthetic generic names only. Run through the lane guard (memguard.ps1), never the whole suite at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// fieldConfig.ts reaches modules whose relative imports leave out ".ts" (Vite resolves them; plain Node does not)
const hook = [
  'export async function resolve(spec, ctx, next) {',
  '  try { return await next(spec, ctx); } catch (e) {',
  "    if (/^[.][.]?[/]/.test(spec) && !/[.][a-z]+$/.test(spec)) return next(spec + '.ts', ctx);",
  '    throw e;',
  '  }',
  '}',
].join('\n');
register('data:text/javascript,' + encodeURIComponent(hook));

const here = dirname(fileURLToPath(import.meta.url));
const APP = join(here, '..', '..');
const read = (rel) => readFileSync(join(APP, rel), 'utf8').replace(/\r\n/g, '\n');

const St = await import('../../src/field/poseStyle.ts');
const R = await import('../../src/robot/poseRank.ts');
const F = await import('../../src/widgets/special/fieldConfig.ts');
const P = await import('../../src/field/3d/poseObjects.ts');
const M = await import('../../src/field/3d/robotMesh.ts');

const pose = (name, meta) => ({ name, type: 'double[]', writable: false, kind: 'pose', ...(meta ? { meta } : {}) });
const map = (...list) => Object.fromEntries(list.map((t) => [t.name, t]));
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

// ------------------------------------------------------------------------------------------------ the style

test('poseStyle: the estimate is see-through and dashed, the words are sentence case, and the 3D copy uses the same opacity', () => {
  assert.equal(St.ESTIMATE_OPACITY, 0.35);
  assert.ok(St.ESTIMATE_LINE_OPACITY > St.ESTIMATE_OPACITY && St.ESTIMATE_LINE_OPACITY < 1, 'the outline is lighter than solid, heavier than the body');
  assert.deepEqual([...St.ESTIMATE_DASH], [6, 4]);
  assert.deepEqual(St.POSE_KIND_WORD, { actual: 'Actual', estimate: 'Estimate', measured: 'Measured' });
  assert.equal(P.MODEL_GHOST_OPACITY, St.ESTIMATE_OPACITY, 'one style for 2D and 3D');
});

test('poseStyle: the error is distance and wrapped heading (estimate minus actual), in words with no-break spaces', () => {
  const e = St.poseErrorOf({ x: 13, y: 24, h: Math.PI - 0.01 }, { x: 10, y: 20, h: -Math.PI + 0.01 });
  near(e.d, 5);
  near(e.dh, (-0.02 * 180) / Math.PI, 1e-9);
  assert.equal(St.estimateErrorShort({ d: 2.345, dh: -1.5 }), '2.3 in, -1.5°');
  assert.equal(St.estimateErrorText({ d: 2.345, dh: 1.55 }), 'Estimate vs. actual: 2.3 in, 1.6°');
});

test('poseStyle: posePairError reads each topic in its own frame, and is null while either has no pose', () => {
  const S = 144;
  // FTC (0, 0) heading pi/2 is Pedro (72, 72) heading 0
  const topics = map(pose('Field/Truth', { frame: 'ftc' }), pose('Field/Robot'));
  const e = St.posePairError(topics, { 'Field/Truth': [0, 0, Math.PI / 2], 'Field/Robot': [75, 76, 0.1] }, 'Field/Truth', 'Field/Robot', S);
  near(e.d, 5, 1e-9);
  near(e.dh, (0.1 * 180) / Math.PI, 1e-9);
  assert.equal(St.posePairError(topics, { 'Field/Truth': [0, 0, 0] }, 'Field/Truth', 'Field/Robot', S), null);
  assert.equal(St.posePairError(topics, { 'Field/Truth': [0, 0, 0], 'Field/Robot': [Number.NaN, 1] }, 'Field/Truth', 'Field/Robot', S), null);
  // the fallback frame for topics without meta.frame
  const plain = map(pose('A'), pose('B'));
  near(St.posePairError(plain, { A: [0, 0], B: [3, 4] }, 'A', 'B', S, 'ftc').d, 5);
});

test('poseStyle: the legend entries are Actual and Estimate, with Measured only while the vision pose shows', () => {
  assert.deepEqual(St.actualEstimateLegend('Field/Truth', 'Field/Robot'), [
    { kind: 'actual', word: 'Actual', topic: 'Field/Truth' },
    { kind: 'estimate', word: 'Estimate', topic: 'Field/Robot' },
  ]);
  assert.deepEqual(St.actualEstimateLegend('T', 'E', 'V').map((i) => [i.kind, i.word]), [['actual', 'Actual'], ['estimate', 'Estimate'], ['measured', 'Measured']]);
});

// ------------------------------------------------------------------------------------------------ the actual pose

test('poseRank: the actual pose is the truthPose role first, then a Field/Truth name under any log folder, never a vision pose', () => {
  assert.equal(R.truthPoseTopic(map(pose('Field/Robot'))), undefined);
  assert.equal(R.truthPoseTopic(map(pose('Field/Robot'), pose('Field/Truth'))), 'Field/Truth');
  assert.equal(R.truthPoseTopic(map(pose('Logs/Field/Robot'), pose('Logs/Field/Truth'))), 'Logs/Field/Truth');
  assert.equal(R.truthPoseTopic(map(pose('Field/Truth'), pose('Sim/TruePose', { role: 'truthPose' }))), 'Sim/TruePose', 'the role wins over the name');
  assert.equal(R.truthPoseTopic(map(pose('Field/Truth', { role: 'visionPose' }))), undefined, 'a vision pose is measured, not actual');
  assert.equal(R.truthPoseTopic(map(pose('Field/Untruth'), pose('MyField/Truth'))), undefined, 'only Field/Truth or .../Field/Truth');
  assert.equal(R.truthPoseTopic({ 'Field/Truth': { name: 'Field/Truth', type: 'double', writable: false, kind: 'value' } }), undefined, 'kind pose only');
});

test('poseRank: the actual pose ranks after the other robot poses, so the ranked main pose is the estimate', () => {
  // an actual pose in an odometry group would otherwise rank first
  const topics = map(
    pose('Field/Truth', { group: 'Drive' }),
    pose('Field/Other'),
    pose('Field/Cam', { role: 'visionPose' }),
    { name: 'Drive/HeadingDeg', type: 'double', writable: false, kind: 'value', meta: { role: 'heading', group: 'Drive' } },
  );
  assert.deepEqual(R.rankPoseTopics(topics), ['Field/Other', 'Field/Truth', 'Field/Cam']);
  assert.equal(R.mainPoseTopic(topics), 'Field/Other');
  // alone, it is still the main pose (drawn solid, as today)
  assert.equal(R.mainPoseTopic(map(pose('Field/Truth'))), 'Field/Truth');
});

test('poseRank: the estimate is Field/Robot beside Field/Truth (same folder), else the best ranked robot pose', () => {
  assert.equal(R.estimatePoseTopic(map(pose('Logs/Field/Truth'), pose('Logs/Field/Robot'), pose('Field/Robot')), 'Logs/Field/Truth'), 'Logs/Field/Robot');
  assert.equal(R.estimatePoseTopic(map(pose('Sim/TruePose', { role: 'truthPose' }), pose('Field/Odo'), pose('Field/Cam', { role: 'visionPose' })), 'Sim/TruePose'), 'Field/Odo');
  assert.equal(R.estimatePoseTopic(map(pose('Field/Truth'), pose('Field/Cam', { role: 'visionPose' })), 'Field/Truth'), undefined, 'never the vision pose');
});

test('poseRank: the automatic 3D pose source pairs them by itself, once per topics object', () => {
  const topics = map(pose('Field/Robot'), pose('Field/Truth'));
  assert.deepEqual(R.autoPoseSource3d(topics), { main: 'Field/Truth', ghost: 'Field/Robot', paired: true });
  assert.deepEqual(R.autoPoseSource3d(map(pose('Field/Truth'))), { main: 'Field/Truth' });
  assert.deepEqual(R.autoPoseSource3d(map(pose('Field/Robot'))), { main: 'Field/Robot' });
  assert.deepEqual(R.autoPoseSource3d({}), {});
  R.setPoseSource3d(null);
  assert.deepEqual(R.poseSource3d(topics), { main: 'Field/Truth', ghost: 'Field/Robot', paired: true });
  // a chooser (the 3D page) wins, and its pairing is kept only with its own main
  R.setPoseSource3d(() => ({ main: 'Field/Truth', ghost: 'Field/Robot', paired: true }));
  try {
    assert.deepEqual(R.poseSource3d(topics), { main: 'Field/Truth', ghost: 'Field/Robot', paired: true });
    R.setPoseSource3d(() => ({ main: 'Gone', ghost: 'Field/Truth', paired: true }));
    assert.deepEqual(R.poseSource3d(topics), { main: 'Field/Robot', ghost: 'Field/Truth' });
  } finally {
    R.setPoseSource3d(null);
  }
});

// ------------------------------------------------------------------------------------------------ 2D

test('fieldPosePair: the actual pose in the drawn list and the first other pose as its estimate', () => {
  assert.deepEqual(F.fieldPosePair(['Field/Robot', 'Field/Truth'], 'Field/Truth'), { truth: 'Field/Truth', estimate: 'Field/Robot' });
  assert.deepEqual(F.fieldPosePair(['Field/Truth', 'Field/Odo'], 'Field/Truth'), { truth: 'Field/Truth', estimate: 'Field/Odo' }, 'a typed list keeps its order');
  assert.equal(F.fieldPosePair(['Field/Robot'], 'Field/Truth'), null, 'a list without the actual pose');
  assert.equal(F.fieldPosePair(['Field/Truth'], 'Field/Truth'), null, 'nothing beside it: drawn solid');
  assert.equal(F.fieldPosePair(['Field/Robot', 'Field/Truth'], undefined), null);
});

test('the 2D field: the estimate drawn see-through and dashed, the actual pose solid, the legend under the field, and the error everywhere', () => {
  const view = read('src/field/fieldView.ts');
  assert.match(view, /estimate\?: boolean;/);
  assert.match(view, /if \(st\.estimate\) ctx\.globalAlpha = base \* ESTIMATE_OPACITY;/);
  assert.match(view, /ctx\.setLineDash\(st\.dash \?\? \(ESTIMATE_DASH as number\[\]\)\)/);
  const w = ['FieldWidget.tsx', 'fieldRobots.ts', 'fieldReadout.ts', 'FieldFoot.tsx'].map((f) => read(`src/widgets/special/${f}`)).join('\n');
  assert.match(w, /const posePair = fieldPosePair\(poseTopics, truthTopic\);/);
  assert.match(w, /if \(pair\?\.truth === name\) \{/);
  assert.equal((w.match(/\bestimate,\n/g) || []).length + (w.match(/center, estimate, label/g) || []).length, 2, 'the main robot and any other pose take the estimate look');
  assert.match(w, /info\.push\(\{ text: estimateErrorText\(err\), color: P\.text \}\)/, 'the info box');
  assert.match(w, /if \(pairError\) full\.push\(pairError\);/, 'the accessible name');
  assert.match(w, /<PoseLegend items=\{actualEstimateLegend\(posePair\.truth, posePair\.estimate, readout\.pair\.measured \|\| undefined\)\} error=\{readout\.pair\.error\} \/>/, 'under the field');
});

// ------------------------------------------------------------------------------------------------ 3D

test('poseObjects: a paired source labels the robot Actual and the copy Estimate; the copy has a dashed outline beside it', () => {
  const topics = map(pose('Field/Robot'), pose('Field/Truth'));
  const values = { 'Field/Robot': [10, 20, 0.5], 'Field/Truth': [12, 20, 0] };
  R.setPoseSource3d(null);
  const specs = P.poseObjectSpecs({ topics, values, S: 144 });
  assert.deepEqual(specs.map((s) => [s.id, s.topic, s.label]), [['robot', 'Field/Truth', 'Actual'], ['ghost', 'Field/Robot', 'Estimate']]);
  const dims = M.robotBoxDims({ robot: { w: 18, l: 18 } });
  const colors = P.poseColorsFrom({ accent: '#7744aa', alt: '#2288aa', warn: '#cc8800', muted: '#888888' });
  const robotColors = M.robotColorsFrom({ aluminum: '#808080', structure: '#404040', neutral: '#101010', red: '#cc2222', blue: '#2255cc' });
  const objects = new P.PoseObjects({ dims, colors, robot: M.buildRobotBox(dims, robotColors, 'red') });
  assert.equal(objects.modelGhostOutline, null, 'built only when needed');
  objects.update({ topics, values, S: 144 });
  const line = objects.modelGhostOutline;
  assert.ok(line);
  assert.equal(line.visible, true);
  assert.equal(line.parent === objects.ghostGroup, true, 'the Ghosts layer shows and hides it');
  assert.equal(line.parent === objects.modelGhost, false, 'beside the copy, so the copy keeps the robot\'s colors only');
  assert.deepEqual(line.matrix.toArray(), objects.modelGhost.matrix.toArray());
  line.traverse((o) => {
    if (!o.material) return;
    assert.equal(o.material.isLineDashedMaterial, true);
    near(o.material.opacity, St.ESTIMATE_LINE_OPACITY);
    assert.equal(o.material.color.getHexString(), '7744aa');
  });
  objects.setColors({ ...colors, trail: '#00ff00' });
  line.traverse((o) => o.material && assert.equal(o.material.color.getHexString(), '00ff00'));
  // the estimate goes away: the outline hides with the copy
  objects.update({ topics, values: { 'Field/Truth': [12, 20, 0] }, S: 144 });
  assert.equal(line.visible, false);
  // a new box size rebuilds it
  objects.setDims(M.robotBoxDims({ robot: { w: 16, l: 16 } }));
  assert.equal(objects.modelGhostOutline, null);
  objects.update({ topics, values, S: 144 });
  assert.ok(objects.modelGhostOutline);
  objects.dispose();
  assert.equal(objects.modelGhostOutline, null);
});

test('the 3D page and card: the shared legend with the error; the card pairs by itself, without the page', () => {
  const ctl = read('src/pages/field3d/PoseSourceControl.tsx');
  assert.match(ctl, /r\.mainRole === 'truth' \? \{ main: r\.main, ghost: r\.ghost, paired: true \}/, 'the page\'s chooser says when it pairs');
  assert.match(ctl, /<PoseLegend items=\{legend\} error=\{legendError \|\| undefined\} chip \/>/);
  const card = read('src/widgets/special/Field3dWidget.tsx');
  assert.match(card, /import PoseLegend from '\.\.\/\.\.\/field\/poseLegend';/);
  assert.match(card, /const src = poseSource3d\(s\.topics\);/);
  assert.match(card, /\{showLegend && <PoseLegend items=\{actualEstimateLegend\(pairMain, pairGhost\)\} error=\{pairError\} chip \/>\}/);
  assert.match(card, /layerOn\('robot'\) && layerOn\('ghosts'\)/, 'only while both are drawn');
  assert.doesNotMatch(card, /PoseSourceControl|autoBind|field\/3d\/poseObjects/);
});

test('the Auto Builder live view: with an actual pose, the runner\'s pose is its estimate and the actual pose is solid, each named', () => {
  const ed = read('src/autobuilder/canvas/hudLayer.ts');
  const live = ed.slice(ed.indexOf('function drawLive('), ed.indexOf('function hudNotes('));
  assert.match(live, /const truth = truthPoseTopic\(r\.topics\);/);
  assert.match(live, /draw\(AUTO_TOPICS\.pose, `\$\{POSE_KIND_WORD\.estimate\} \(live\)`, false, true\);/);
  assert.match(live, /draw\(truth, POSE_KIND_WORD\.actual, false\);/);
  assert.match(live, /else draw\(AUTO_TOPICS\.pose, 'Robot \(live\)', false\);/, 'no actual pose: as before');
});

test('the shared files: theme tokens only, LF endings, no team or season words', () => {
  for (const f of ['src/field/poseStyle.ts', 'src/field/poseLegend.tsx', 'src/field/poseLegend.css']) {
    const raw = readFileSync(join(APP, f), 'utf8');
    assert.ok(!raw.includes('\r'), `${f} has LF line endings`);
    assert.doesNotMatch(raw, /AScope|pollen|nectar|biobuzz|queen bee/i, f);
  }
  assert.doesNotMatch(read('src/field/poseLegend.css'), /#[0-9a-f]{3,6}\b/i);
  const css = read('src/field/poseLegend.css');
  for (const k of ['actual', 'estimate', 'measured']) assert.match(css, new RegExp(`\\.pose-legend-swatch\\.${k} \\{`), k);
});
