// Tests for the official field CAD import (item 8 S29, ROBOT3D-SPEC §3c, plan C9): FIRST's field CAD has no license, so
// Kinetic imports it on this computer only. electron/cad/officialField.ts: the cache file names, the refusal of a
// destination inside a robot project or a repository, and the whole pipeline (a zip holding Kinetic's own STEP box
// fixture, through the real worker function runCadJob in this process) into a temp app data folder. The CAD-to-Pedro map
// (field/3d/fieldModel.ts officialCadToPedro and field/3d/officialFieldMesh.ts's GLB-to-world matrix) on the four tag
// plate centers and the HIVE feet, as numbers only: the CAD frame numbers are the official CAD's part boxes and the
// Pedro numbers are the handoff's fieldcad/official-pedro.json (both measured in the read-only verification run; no CAD
// geometry is in this file). electron/ipc/cad.ts's cancel-time cleanup of the worker's temporary file (S3W15 W15-h).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Box3, Vector3 } from 'three';
import {
  checkOfficialFieldDestination, clearOfficialField, destinationProblem, importOfficialField, officialFieldDir, officialFieldFileNames,
  officialFieldFilePattern, officialFieldInfo, OFFICIAL_FIELD_FOLDER, OFFICIAL_FIELD_FORMAT, prepareSource, presetIdArg, sourceKind, stepEntryOf,
} from '../../electron/cad/officialField.ts';
import { runCadJob } from '../../electron/cad/cadWorker.ts';
import { readZip } from '../../electron/lib/zip.ts';
import { CAD_CACHE_FOLDER } from '../../electron/cad/cadCache.ts';
import { field3dPreset, officialCadToPedro } from '../../src/field/3d/fieldModel.ts';
import {
  bindOfficialField, officialCadToPedroMatrix, officialFieldAvailable, officialFieldObject, officialFieldState, officialGlbToWorldMatrix,
  patchOfficialField, setOfficialFieldOn, OFFICIAL_FIELD_MESSAGES,
} from '../../src/field/3d/officialFieldMesh.ts';
import { mat4TransformPoint as applyMatrix } from '../../shared/robot3dFrames.ts';
import { worldToPedro } from '../../src/field/3d/sceneFrame.ts';
import { makeDoc, makePart } from '../../shared/cad/meshDoc.ts';
import { writeGlb } from '../../shared/cad/glbWrite.ts';
import { boxStep } from './fixtures/boxStep.mjs';
import { writeZip } from '../helpers/zip.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO = path.resolve(APP, '..');
const PRESET = field3dPreset('biobuzz-2026');
const TOL = 0.2;

function tempDir(t, prefix = 'kinetic-officialfield-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function near(actual, expected, tol, what) {
  for (let i = 0; i < expected.length; i++) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= tol, `${what}[${i}]: ${actual[i]} vs ${expected[i]} (tolerance ${tol})`);
  }
}

// ------------------------------------------------------------------------------------------------ names and rules

test('cache file names: official-field-<presetId>-<sha8>.glb and .json in <userData>/field-cad', () => {
  assert.deepEqual(officialFieldFileNames('biobuzz-2026', '0123abcd'), {
    glb: 'official-field-biobuzz-2026-0123abcd.glb',
    json: 'official-field-biobuzz-2026-0123abcd.json',
  });
  assert.equal(OFFICIAL_FIELD_FOLDER, 'field-cad');
  assert.equal(officialFieldDir(path.join('U', 'data')), path.join('U', 'data', 'field-cad'));
  const re = officialFieldFilePattern('biobuzz-2026');
  assert.deepEqual([...re.exec('official-field-biobuzz-2026-0123abcd.glb')].slice(1), ['0123abcd', 'glb']);
  assert.equal(re.test('official-field-biobuzz-2026-0123abcd.json'), true);
  assert.equal(re.test('official-field-other-0123abcd.glb'), false, 'another preset');
  assert.equal(re.test('official-field-biobuzz-2026-0123ABCD.glb'), false);
  assert.throws(() => officialFieldFileNames('biobuzz-2026', 'xyz'), /could not save/);
  for (const bad of ['', 'Bio', '../x', 'a/b', 'a b', '-x', 'x-', 42, null]) assert.throws(() => presetIdArg(bad), /season field preset/, String(bad));
  assert.equal(presetIdArg('biobuzz-2026'), 'biobuzz-2026');
});

test('the cache names are caught by the repository ignore rules (official-field*, field-cad/, cad-cache/)', (t) => {
  const git = spawnSync('git', ['-C', REPO, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' });
  if (git.status !== 0) return t.skip('not a git checkout');
  for (const rel of [
    'app/official-field-biobuzz-2026-0123abcd.glb',
    'docs/official-field-biobuzz-2026-0123abcd.json',
    'app/field-cad/anything.glb',
    'robot/field-cad/x.json',
    'app/cad-cache/0123/meshes.json',
    'field.step',
    'app/x.STP',
    'field-cad-step.zip',
  ]) {
    const r = spawnSync('git', ['-C', REPO, 'check-ignore', '-q', '--no-index', rel]);
    assert.equal(r.status, 0, `${rel} is ignored`);
  }
});

test('a destination inside a robot project or a repository is refused', (t) => {
  const dir = tempDir(t);
  const clean = path.join(dir, 'clean', 'Kinetic');
  fs.mkdirSync(clean, { recursive: true });
  // This machine's own temp folder must be clean for the rest to mean anything.
  if (destinationProblem(clean)) return t.skip('the system temp folder sits inside a project or repository');
  assert.equal(destinationProblem(path.join(clean, 'field-cad')), null);
  assert.doesNotThrow(() => checkOfficialFieldDestination(clean));

  for (const marker of ['.git', 'settings.gradle', 'build.gradle', 'TeamCode', 'FtcRobotController', 'gradlew']) {
    const root = path.join(dir, `p-${marker.replace(/\W/g, '')}`);
    fs.mkdirSync(path.join(root, 'a', 'b'), { recursive: true });
    if (marker === 'TeamCode' || marker === 'FtcRobotController') fs.mkdirSync(path.join(root, marker));
    else if (marker === '.git') fs.mkdirSync(path.join(root, marker));
    else fs.writeFileSync(path.join(root, marker), '');
    assert.match(destinationProblem(path.join(root, 'a', 'b', 'field-cad')) ?? '', /robot project or a repository/, marker);
    assert.throws(() => checkOfficialFieldDestination(path.join(root, 'a')), /robot project or a repository/, marker);
  }
  // a .git file (a worktree) counts too
  const wt = path.join(dir, 'worktree');
  fs.mkdirSync(path.join(wt, 'app'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.git'), 'gitdir: elsewhere\n');
  assert.ok(destinationProblem(path.join(wt, 'app', 'field-cad')));
  // a known root (the app folder of a development copy) and anything under it
  assert.ok(destinationProblem(path.join(clean, 'x'), [clean]));
  assert.ok(destinationProblem(clean, [clean]));
  assert.equal(destinationProblem(path.join(dir, 'clean2'), [clean]), null);
  // this repository itself
  assert.ok(destinationProblem(path.join(APP, 'field-cad')), 'the Kinetic repository');
});

test('source files: the zip or the STEP inside it, nothing else; the zip\'s largest STEP entry, never its path', async (t) => {
  assert.equal(sourceKind('a/field-cad-step.zip'), 'zip');
  assert.equal(sourceKind('a/Field.STEP'), 'step');
  assert.equal(sourceKind('a/field.stp'), 'step');
  assert.equal(sourceKind('a/field', new Uint8Array([0x50, 0x4b, 3, 4])), 'zip');
  assert.equal(sourceKind('a/field', new TextEncoder().encode('ISO-10303-21;\nHEADER;')), 'step');
  assert.equal(sourceKind('a/field.stl', new TextEncoder().encode('solid x')), null);

  const entries = readZip(writeZip([
    { name: 'readme.txt', data: 'hi' },
    { name: 'small.step', data: 'ISO-10303-21;' },
    { name: '../../evil/Field.STP', data: boxStep() },
  ]));
  assert.equal(stepEntryOf(entries).name, '../../evil/Field.STP');
  assert.throws(() => stepEntryOf(readZip(writeZip([{ name: 'a.txt', data: 'x' }]))), /no STEP file/);

  const dir = tempDir(t);
  const zip = path.join(dir, 'field-cad-step.zip');
  fs.writeFileSync(zip, writeZip([{ name: '../../evil/Field.STP', data: boxStep() }]));
  const tmpRoot = path.join(dir, 'tmp');
  fs.mkdirSync(tmpRoot);
  const src = await prepareSource(zip, tmpRoot);
  assert.equal(path.dirname(path.dirname(src.stepPath)), tmpRoot, 'written inside a fresh folder of the temp root');
  assert.equal(path.basename(src.stepPath), 'field.stp', 'a fixed name, not the entry path');
  assert.equal(src.stepName, 'Field.STP');
  assert.match(src.sha8, /^[0-9a-f]{8}$/);
  assert.ok(!fs.existsSync(path.join(dir, 'evil')), 'nothing outside the temp folder');
  await src.cleanup();
  assert.deepEqual(fs.readdirSync(tmpRoot), [], 'the temp folder is removed');

  const txt = path.join(dir, 'notes.txt');
  fs.writeFileSync(txt, 'hello');
  await assert.rejects(prepareSource(txt, tmpRoot), /field CAD zip/);
  const badZip = path.join(dir, 'broken.zip');
  fs.writeFileSync(badZip, 'PK\u0003\u0004 not really');
  await assert.rejects(prepareSource(badZip, tmpRoot), /could not be read/);
});

// ------------------------------------------------------------------------------------------------ the pipeline

/** A temp app data folder outside every repository, and a zip holding the STEP box. */
function setup(t, stepText = boxStep()) {
  const dir = tempDir(t);
  const userData = path.join(dir, 'userData');
  const tmpRoot = path.join(dir, 'tmp');
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(tmpRoot);
  const zip = path.join(dir, 'downloads', 'field-cad-step.zip');
  fs.mkdirSync(path.dirname(zip));
  fs.writeFileSync(zip, writeZip([{ name: 'field-cad-step/Field.step', data: stepText }]));
  return { dir, userData, tmpRoot, zip, cacheDir: path.join(userData, CAD_CACHE_FOLDER) };
}

function request(s, extra = {}) {
  const events = [];
  const jobs = [];
  let canceled = false;
  const req = {
    source: s.zip,
    presetId: 'biobuzz-2026',
    userData: s.userData,
    cacheDir: s.cacheDir,
    tmpRoot: s.tmpRoot,
    isCanceled: () => canceled,
    progress: (stage) => events.push(stage),
    run: async (r) => {
      jobs.push(r);
      const result = await runCadJob({ ...r, jobId: 'of-test' }, { post: (m) => events.push(`worker:${m.event.stage}`) });
      if (extra.cancelAfter === r.type) canceled = true;
      return result;
    },
    ...extra.req,
  };
  return { req, events, jobs };
}

test('importing the zip: one worker import and one export, the GLB and .json in field-cad, temp folders gone', async (t) => {
  const s = setup(t);
  if (destinationProblem(s.userData)) return t.skip('the system temp folder sits inside a project or repository');
  const { req, events, jobs } = request(s);
  const r = await importOfficialField(req);
  assert.equal(r.status, 'ok');
  assert.deepEqual(jobs.map((j) => j.type), ['import', 'export']);
  assert.equal(jobs[0].options.quality, 'medium');
  assert.equal(events[0], 'reading');
  assert.equal(events.at(-1), 'done');

  const dir = officialFieldDir(s.userData);
  const sha8 = r.info.sha8;
  const names = officialFieldFileNames('biobuzz-2026', sha8);
  assert.deepEqual(fs.readdirSync(dir).sort(), [names.glb, names.json].sort(), 'only the GLB and its .json (no temp folder, no robot3d.json)');
  assert.deepEqual(fs.readdirSync(s.tmpRoot), [], 'the unzipped STEP is gone');
  assert.ok(fs.readdirSync(s.cacheDir).some((n) => /^[0-9a-f]{64}$/.test(n)), 'the raw mesh is in the CAD cache');
  const glb = fs.readFileSync(path.join(dir, names.glb));
  assert.equal(glb.readUInt32LE(0), 0x46546c67, 'a GLB');
  const meta = JSON.parse(fs.readFileSync(path.join(dir, names.json), 'utf8'));
  assert.equal(meta.format, OFFICIAL_FIELD_FORMAT);
  assert.equal(meta.presetId, 'biobuzz-2026');
  assert.equal(meta.glb, names.glb);
  assert.equal(meta.sourceName, 'field-cad-step.zip');
  assert.equal(meta.frame, 'official-cad');
  assert.equal(meta.units, 'm');
  assert.match(meta.note, /no license/);
  assert.ok(meta.triangles > 0);

  const info = await officialFieldInfo(s.userData, 'biobuzz-2026');
  assert.deepEqual(info, r.info);
  assert.equal(info.cached, true);
  assert.equal(info.glbPath, path.join(dir, names.glb));
  assert.equal(info.bytes, glb.length + fs.statSync(path.join(dir, names.json)).size);
  assert.equal((await officialFieldInfo(s.userData, 'other-preset')).cached, false);

  // The GLB holds the CAD frame in meters: the 4 x 3 x 2 in box from the origin.
  const object = await officialFieldObject(new Uint8Array(glb), PRESET, PRESET.size);
  object.updateMatrixWorld(true);
  const box = new Box3().setFromObject(object);
  const pedroMin = worldToPedro(PRESET.size, box.min.toArray());
  const pedroMax = worldToPedro(PRESET.size, box.max.toArray());
  // CAD (0..4, 0..3, 0..2) -> Pedro x 70.674..74.674, y 68.674..70.674, z 0..3
  near([Math.min(pedroMin[0], pedroMax[0]), Math.min(pedroMin[1], pedroMax[1]), Math.min(pedroMin[2], pedroMax[2])], [70.674, 68.674, 0], 0.01, 'min');
  near([Math.max(pedroMin[0], pedroMax[0]), Math.max(pedroMin[1], pedroMax[1]), Math.max(pedroMin[2], pedroMax[2])], [74.674, 70.674, 3], 0.01, 'max');

  // Another download replaces it; clear removes it.
  const s2 = { ...s, zip: path.join(s.dir, 'downloads', 'other.zip') };
  fs.writeFileSync(s2.zip, writeZip([{ name: 'Field.step', data: boxStep({ size: [5, 3, 2] }) }]));
  const r2 = await importOfficialField(request(s2).req);
  assert.equal(r2.status, 'ok');
  assert.notEqual(r2.info.sha8, sha8);
  assert.deepEqual(fs.readdirSync(dir).sort(), Object.values(officialFieldFileNames('biobuzz-2026', r2.info.sha8)).sort(), 'the older import is gone');
  fs.writeFileSync(path.join(dir, 'official-field-other-preset-0123abcd.json'), '{}');
  await clearOfficialField(s.userData, 'biobuzz-2026');
  assert.deepEqual(fs.readdirSync(dir), ['official-field-other-preset-0123abcd.json'], 'other presets stay');
  assert.equal((await officialFieldInfo(s.userData, 'biobuzz-2026')).cached, false);
});

test('a STEP file imports as it is (no copy), and a cancel between the jobs saves nothing', async (t) => {
  const s = setup(t);
  if (destinationProblem(s.userData)) return t.skip('the system temp folder sits inside a project or repository');
  const step = path.join(s.dir, 'downloads', 'Field.step');
  fs.writeFileSync(step, boxStep());
  const { req, jobs } = request(s, { cancelAfter: 'import', req: { source: step } });
  const r = await importOfficialField(req);
  assert.deepEqual(r, { status: 'canceled' });
  assert.equal(jobs[0].path, step, 'the STEP file itself goes to the worker');
  assert.deepEqual(jobs.map((j) => j.type), ['import'], 'no export after the cancel');
  const dir = officialFieldDir(s.userData);
  assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir) : [], [], 'nothing saved');
  assert.deepEqual(fs.readdirSync(s.tmpRoot), []);

  // A memory warning from the worker comes back as it is, with nothing saved.
  const ask = { status: 'confirmMemory', estimateBytes: 2e9, freeBytes: 1e9 };
  const r2 = await importOfficialField({ ...request(s).req, run: async () => ask });
  assert.deepEqual(r2, ask);
  assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir) : [], []);
});

test('an app data folder inside a project or repository is refused before anything is read or written', async (t) => {
  const s = setup(t);
  const project = path.join(s.dir, 'MyRobot');
  fs.mkdirSync(path.join(project, 'TeamCode'), { recursive: true });
  const userData = path.join(project, 'appdata');
  let ran = 0;
  await assert.rejects(
    importOfficialField({ ...request(s).req, userData, run: async () => (ran++, { status: 'canceled' }) }),
    /robot project or a repository/,
  );
  assert.equal(ran, 0);
  assert.ok(!fs.existsSync(path.join(userData)), 'nothing written');
  assert.deepEqual(fs.readdirSync(s.tmpRoot), []);
  // and the repository's own app folder (a development copy)
  await assert.rejects(importOfficialField({ ...request(s).req, userData: path.join(APP, 'userData-test') }), /robot project or a repository/);
  assert.ok(!fs.existsSync(path.join(APP, 'userData-test')));
});

// ------------------------------------------------------------------------------------------------ CAD to Pedro

// The four tag plate centers in the official CAD frame (inches; the plates' part boxes) and in Pedro inches
// (official-pedro.json cells[*].tagCluster.plateCenter).
const PLATES = [
  { id: 'red1', cad: [-12.7416, 49.6661, 12.8874], pedro: [57.932, 57.787, 49.666] },
  { id: 'red2', cad: [-12.7416, 35.647, -11.3943], pedro: [57.932, 82.068, 35.647] },
  { id: 'blue1', cad: [12.7584, 35.647, 11.3943], pedro: [83.432, 59.28, 35.647] },
  { id: 'blue2', cad: [12.7584, 49.6661, -12.8874], pedro: [83.432, 83.561, 49.666] },
];
// The HIVE frame feet (official-pedro.json hiveFrame.feet boxes) and the two foot bars (the S4 model's footBars).
const FEET = [
  { cad: [[22.7893, 0.0747, 17.1953], [24.6511, 2.1271, 19.476]], pedro: [[93.463, 51.198, 0.075], [95.325, 53.479, 2.127]] },
  { cad: [[22.7893, 0.0747, -19.476], [24.6511, 2.1271, -17.1953]], pedro: [[93.463, 87.869, 0.075], [95.325, 90.15, 2.127]] },
  { cad: [[-24.6362, 0.0747, 17.1953], [-22.7745, 2.1271, 19.476]], pedro: [[46.038, 51.198, 0.075], [47.9, 53.479, 2.127]] },
  { cad: [[-24.6362, 0.0747, -19.476], [-22.7745, 2.1271, -17.1953]], pedro: [[46.038, 87.869, 0.075], [47.9, 90.15, 2.127]] },
];
const FOOT_BARS = [
  { id: 'hive.foot.red', cad: [[-24.7334, 0, -19.4723], [-22.75, 2.1478, 19.4723]] },
  { id: 'hive.foot.blue', cad: [[22.75, 0, -19.4723], [24.7334, 2.1478, 19.4723]] },
];

/** A CAD box's corners mapped to Pedro, as a min/max box. */
function pedroBox(cad, map) {
  const a = map(cad[0]);
  const b = map(cad[1]);
  return [a.map((v, i) => Math.min(v, b[i])), a.map((v, i) => Math.max(v, b[i]))];
}

test('CAD to Pedro: the four plate centers land on official-pedro.json and on the S4 model within 0.2 in', () => {
  assert.ok(PRESET?.officialCad, 'the BIOBUZZ preset has an officialCad block');
  assert.equal(officialFieldAvailable('biobuzz-2026'), true);
  assert.equal(officialFieldAvailable('plain'), false);
  const m = officialCadToPedroMatrix(PRESET.officialCad.halfSize);
  const glbToWorld = officialGlbToWorldMatrix(PRESET, PRESET.size);
  for (const p of PLATES) {
    near(officialCadToPedro(PRESET, p.cad), p.pedro, TOL, `${p.id} (fieldModel)`);
    near(applyMatrix(m, p.cad), p.pedro, TOL, `${p.id} (matrix)`);
    // the GLB holds meters: GLB -> world -> Pedro is the same map
    const meters = p.cad.map((v) => v * 0.0254);
    near(worldToPedro(PRESET.size, applyMatrix(glbToWorld, meters)), p.pedro, TOL, `${p.id} (GLB to world)`);
    const cell = PRESET.cells.find((c) => c.id === p.id || c.id.endsWith(p.id));
    assert.ok(cell, `the S4 model has ${p.id}`);
    near(officialCadToPedro(PRESET, p.cad), cell.plate.center, TOL, `${p.id} (S4 model)`);
  }
});

test('CAD to Pedro: the HIVE feet and foot bars line up with official-pedro.json and the S4 model within 0.2 in', () => {
  const map = (p) => officialCadToPedro(PRESET, p);
  for (const f of FEET) {
    const [lo, hi] = pedroBox(f.cad, map);
    near(lo, f.pedro[0], TOL, 'foot min');
    near(hi, f.pedro[1], TOL, 'foot max');
  }
  for (const b of FOOT_BARS) {
    const bar = PRESET.hive.footBars.find((x) => x.id === b.id);
    assert.ok(bar, b.id);
    const [lo, hi] = pedroBox(b.cad, map);
    near(lo, bar.min, TOL, `${b.id} min`);
    near(hi, bar.max, TOL, `${b.id} max`);
  }
});

// ------------------------------------------------------------------------------------------------ the view's binding

test('the binding hands the view the official field only when it is on and imported, and its own field on a load error', async () => {
  const shown = [];
  const binding = bindOfficialField({ presetId: () => 'biobuzz-2026', size: () => PRESET.size, onObject: (o) => shown.push(o) });
  // off: nothing to load
  setOfficialFieldOn('biobuzz-2026', false);
  assert.deepEqual(shown, []);
  // on and imported, but the GLB cannot be read here (no desktop bridge): back to the field meshes, with a plain line
  patchOfficialField('biobuzz-2026', { checked: true, info: { presetId: 'biobuzz-2026', cached: true, glbPath: path.join(os.tmpdir(), 'missing.glb'), modified: 1 } });
  setOfficialFieldOn('biobuzz-2026', true);
  for (let i = 0; i < 50 && officialFieldState('biobuzz-2026').load !== 'error'; i++) await new Promise((r) => setTimeout(r, 10));
  const st = officialFieldState('biobuzz-2026');
  assert.equal(st.load, 'error');
  assert.equal(st.message, OFFICIAL_FIELD_MESSAGES.loadFailed);
  assert.ok(shown.every((o) => o === null), 'never a field object it could not read');
  binding.dispose();
  setOfficialFieldOn('biobuzz-2026', false);
});

test('a GLB written by the CAD pipeline lands where the matrix says (the plate centers as a small part)', async () => {
  // a tiny triangle at each plate center, in CAD inches, written as the export writes it (meters)
  const parts = PLATES.map((p, i) => {
    const [x, y, z] = p.cad;
    return makePart(`plate${i}`, new Float32Array([x, y, z, x + 0.01, y, z, x, y + 0.01, z]), new Uint32Array([0, 1, 2]));
  });
  const doc = makeDoc('step', parts, { units: 'in' });
  const glb = await writeGlb(doc, { compress: true, scale: 0.0254 });
  const object = await officialFieldObject(glb.bytes, PRESET, PRESET.size);
  object.updateMatrixWorld(true);
  const centers = [];
  object.traverse((o) => {
    if (!o.isMesh) return;
    const pos = o.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) centers.push(worldToPedro(PRESET.size, new Vector3().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).toArray()));
  });
  for (const p of PLATES) {
    assert.ok(centers.some((c) => Math.hypot(c[0] - p.pedro[0], c[1] - p.pedro[1], c[2] - p.pedro[2]) <= TOL), `${p.id} drawn at its Pedro center`);
  }
});

// ------------------------------------------------------------------------------------------------ cad.ts (W15-h)

test('a canceled export removes only its own worker temporary files (cad.ts removeWorkerTemps)', async (t) => {
  const dir = tempDir(t);
  // cad.ts imports electron: bundle it with a stub so its node-only helpers can run here.
  const out = path.join(dir, 'cad.mjs');
  await build({
    entryPoints: [path.join(APP, 'electron', 'ipc', 'cad.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: out,
    logLevel: 'silent',
    plugins: [
      {
        name: 'stub-electron',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const app = {}; export const utilityProcess = {}; export const BrowserWindow = { getAllWindows: () => [] }; export const webContents = { getAllWebContents: () => [] };', loader: 'js' }));
        },
      },
    ],
  });
  const { isWorkerTempFile, removeWorkerTemps } = await import(pathToFileURL(out).href);
  assert.equal(isWorkerTempFile('robot.glb.4242.k3j9x1.tmp', 4242), true);
  assert.equal(isWorkerTempFile('robot3d.json.4242.abc123.tmp', 4242), true);
  assert.equal(isWorkerTempFile('Arm v2.GLB.4242.abc123.tmp', 4242), true);
  assert.equal(isWorkerTempFile('robot.glb.4243.abc123.tmp', 4242), false, 'another process');
  assert.equal(isWorkerTempFile('notes.txt.4242.abc123.tmp', 4242), false, 'not an export file');
  assert.equal(isWorkerTempFile('robot.glb', 4242), false);
  const exp = path.join(dir, 'export');
  fs.mkdirSync(exp);
  for (const n of ['robot.glb.4242.k3j9x1.tmp', 'robot3d.json.4242.abc123.tmp', 'robot.glb.99.abc123.tmp', 'robot.glb', 'keep.tmp']) fs.writeFileSync(path.join(exp, n), 'x');
  await removeWorkerTemps(exp, 4242);
  assert.deepEqual(fs.readdirSync(exp).sort(), ['keep.tmp', 'robot.glb', 'robot.glb.99.abc123.tmp']);
  await removeWorkerTemps(path.join(dir, 'missing'), 4242);
});
