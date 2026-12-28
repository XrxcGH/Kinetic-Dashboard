// The robot model store of the 3D Field page (amendment W16-f): app/src/field/3d/modelStore.ts.
// - The align math twin (the renderer cannot import shared/cad/align.ts, whose GLB writer starts WebAssembly at load)
//   gives align.ts's results on many inputs, and the shared constants match their sources.
// - Save paths: the project's TeamCode/src/main/assets/kinetic/robot with a project folder, <userData>/robot3d without
//   one (or when the folder has no TeamCode), through cad.export with the align step's choices; a change to robot3d.json
//   alone writes robot3d.json alone; other units export again; without a cache key the GLB held is written.
// - The dirty state, reload from the saved sidecar (openSaved), and the model an import just showed (adoptPreview).
// - POIs in the sidecar (poiStore.ts with a model the store holds): loaded from it, one-time import from localStorage,
//   kept in localStorage until the first save, then written into the saved robot3d.json by themselves.
// - The model's shape read from the demo robot's GLB, tiny parts, the size text and the 5 MB warning.
// - The panel's wiring: one panels.ts line, its audit states (gated, made-up model), and its own stylesheet.
// Fake files only (an in-memory folder tree); no real project is touched. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as A from '../../shared/cad/align.ts';
import { GLB_WARN_BYTES, metersPerUnit } from '../../shared/cad/glbWrite.ts';
import { readZip } from '../../electron/lib/zip.ts';
import { emptyRobot3d, newPoi, parseRobot3d, robot3dToJson } from '../../shared/robot3d.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8').replace(/\r\n/g, '\n');

// localStorage stand-in (poiStore reads and writes it)
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
  clear: () => storage.clear(),
  key: (i) => [...storage.keys()][i] ?? null,
  get length() {
    return storage.size;
  },
};

const M = await import('../../src/field/3d/modelStore.ts');
const Twin = await import('../../src/field/3d/alignTwin.ts');
const P = await import('../../src/field/3d/poiStore.ts');
const ms = () => M.useModelStore.getState();
const ps = () => P.usePoiStore.getState();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------------------------------------ fake files

/** An in-memory folder tree with the desktop calls the store uses, and a cad.export that writes like the worker. */
function fakeIo({ project = '', teamCode = true, userData = '/data', geometryBBox } = {}) {
  const files = new Map();
  const dirs = new Set([userData]);
  if (project) {
    dirs.add(project);
    if (teamCode) dirs.add(`${project}/TeamCode`);
  }
  const calls = { cadExport: [], writeText: [], writeBinary: [], mkdir: [] };
  const io = {
    files,
    dirs,
    calls,
    projectDir: async () => project,
    userDataDir: async () => userData,
    exists: async (p) => files.has(p) || dirs.has(p),
    mkdir: async (p) => {
      calls.mkdir.push(p);
      dirs.add(p);
    },
    readText: async (p) => {
      if (!files.has(p)) throw new Error('This file was not found.');
      return String(files.get(p));
    },
    readBinary: async (p) => {
      const v = files.get(p);
      if (!(v instanceof Uint8Array)) throw new Error('This file was not found.');
      return v;
    },
    writeText: async (p, t) => {
      calls.writeText.push(p);
      files.set(p, t);
    },
    writeBinary: async (p, b) => {
      calls.writeBinary.push(p);
      files.set(p, b);
    },
    cacheInfo: async () => ({ entries: [] }),
    // the worker: GLB bytes by units, robot3d.json with align.ts's alignment, an existing file's name and POIs kept
    cadExport: async (key, options, destDir) => {
      if (!dirs.has(destDir)) throw new Error('This folder was not found. Choose another folder to save the model in.');
      calls.cadExport.push({ key, options, destDir });
      const a = options.alignment ?? {};
      const units = a.units ?? 'mm';
      const { alignment } = A.alignModel({ bbox: geometryBBox, units, upAxis: a.upAxis ?? 'z', forward: a.forward, floorOffsetIn: a.floorOffsetIn, trackingOffset: a.trackingOffset });
      const jsonPath = `${destDir}/robot3d.json`;
      const existing = files.has(jsonPath) ? parseRobot3d(String(files.get(jsonPath))).value : null;
      const glb = new Uint8Array(units === 'in' ? 2048 : 1024).fill(7);
      const sidecar = {
        ...(existing ?? emptyRobot3d('Arm bot')),
        model: options.fileName ?? 'robot.glb',
        alignment,
        quality: { preset: options.quality ?? 'medium', triangles: 900, originalTriangles: 5000 },
        parts: [
          { name: 'Frame', color: '#808080', triangles: 600, hidden: false, noSimplify: false },
          { name: 'Arm', color: '#2f80ed', triangles: 300, hidden: false, noSimplify: true },
        ],
      };
      files.set(`${destDir}/${options.fileName ?? 'robot.glb'}`, glb);
      files.set(jsonPath, robot3dToJson(sidecar));
      return { status: 'ok', glbPath: `${destDir}/${options.fileName ?? 'robot.glb'}`, jsonPath, bytes: glb.byteLength };
    },
  };
  return io;
}

/** A made-up model: a 400 x 300 x 200 mm box (8 corners) in two parts. */
const BOX_MM = { min: [0, 0, 0], max: [400, 300, 200] };
function boxGeometry() {
  const corners = [];
  for (const x of [0, 400]) for (const y of [0, 300]) for (const z of [0, 200]) corners.push(x, y, z);
  return { bbox: BOX_MM, positions: [new Float32Array(corners)], parts: [{ name: 'Frame', size: 400 }, { name: 'Arm', size: 12 }] };
}

function previewSidecar(name = 'Arm bot') {
  return {
    ...emptyRobot3d(name),
    model: 'preview.glb',
    alignment: A.alignModel({ bbox: BOX_MM, units: 'mm', upAxis: 'z' }).alignment,
    parts: [
      { name: 'Frame', color: '#808080', triangles: 600, hidden: false, noSimplify: false },
      { name: 'Arm', color: '#2f80ed', triangles: 300, hidden: false, noSimplify: true },
    ],
  };
}

const KEY = 'a'.repeat(64);

// ------------------------------------------------------------------------------------------------ the twin and constants

test('the align math twin gives align.ts\'s results (guessUnits, alignModel, sizeCheck, forward from a face, axes)', () => {
  const T = Twin.alignTwin;
  const boxes = [
    { min: [0, 0, 0], max: [457, 457, 300] },
    { min: [-9, -9, 0], max: [9, 9, 12] },
    { min: [0, 0, 0], max: [0.45, 0.4, 0.3] },
    { min: [0, 0, 0], max: [3, 2.5, 2] },
    { min: [-200, 0, -50], max: [300, 120, 400] },
    { min: [0, 0, 0], max: [0, 0, 0] },
    { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] },
  ];
  const frames = [null, { w: 18, l: 18 }, { w: 14, l: 16 }, { w: 0, l: 18 }];
  for (const b of boxes) {
    for (const f of frames) {
      for (const upAxis of ['z', 'y']) {
        for (const known of [undefined, 'mm']) assert.deepEqual(T.guessUnits(b, f, { upAxis, known }), A.guessUnits(b, f, { upAxis, known }));
      }
    }
  }
  const positions = [new Float32Array([0, 0, 0, 400, 0, 0, 400, 300, 0, 0, 300, 0, 0, 0, 200, 400, 300, 200, 37, 51, -3])];
  const forwards = [undefined, '+x', '-x', '+y', '-y', '+z', [0.6, 0.8, 0], [0.2, 0.1, 0.97], [0, 0, 1], [1, 1, 0.3]];
  for (const units of ['in', 'mm', 'm']) {
    for (const upAxis of ['z', 'y']) {
      for (const forward of forwards) {
        for (const extra of [{}, { floorOffsetIn: 0.75, trackingOffset: { xIn: 2, yIn: -1.5 } }, { centerIn: { xIn: 1, yIn: 2 }, positions }]) {
          const input = { bbox: { min: [0, 0, -3], max: [400, 300, 200] }, units, upAxis, forward, ...extra };
          assert.deepEqual(T.alignModel(input), A.alignModel(input), JSON.stringify({ units, upAxis, forward, extra: Object.keys(extra) }));
        }
      }
    }
  }
  for (const n of [[1, 0, 0], [0, 1, 0.1], [0, 0, 1], [0.05, 0, 1], [0, 0, 0], [1, NaN, 0], [3, -4, 2]]) {
    for (const upAxis of ['z', 'y']) assert.deepEqual(T.forwardFromFaceNormal(n, upAxis), A.forwardFromFaceNormal(n, upAxis));
  }
  for (const upAxis of ['z', 'y']) assert.deepEqual(T.forwardAxesFor(upAxis), A.forwardAxesFor(upAxis));
  for (const s of [null, undefined, 'y', 'z']) assert.equal(T.resolveUpAxis(s), A.resolveUpAxis(s));
  const sizes = [[18, 18], [18.5, 17.6], [20, 18], [18, 20], [457, 457], [0.5, 0.4], [30, 24], [24, 30], [22, 22]];
  for (const [l, w] of sizes) {
    const b = { min: [-l / 2, -w / 2, 0], max: [l / 2, w / 2, 10] };
    for (const frame of [null, { w: 18, l: 18 }, { w: 16, l: 20 }, { w: 0, l: 18 }]) {
      for (const bumper of [0, 2, null, -1]) assert.equal(T.sizeCheck(b, frame, bumper), A.sizeCheck(b, frame, bumper), JSON.stringify({ l, w, frame, bumper }));
    }
  }
  assert.equal(Twin.UNIT_GUESS_SURE_FACTOR, A.UNIT_GUESS_SURE_FACTOR);
});

test('constants match their sources: meters per unit, the 5 MB warning, the project folder, and the preview files', () => {
  for (const u of ['in', 'mm', 'm']) assert.equal(M.METERS_PER_UNIT[u], metersPerUnit(u));
  assert.equal(M.MODEL_WARN_BYTES, GLB_WARN_BYTES);
  assert.equal(`${M.MODEL_PROJECT_FOLDER}/${M.MODEL_SIDECAR_NAME}`, P.POI_EXPORT_PLACES.project);
  assert.equal(M.MODEL_SIDECAR_NAME, P.ROBOT3D_FILE_NAME);
  const client = read('src/field/3d/import/importClient.ts');
  assert.ok(client.includes(`export const PREVIEW_FOLDER = '${M.MODEL_PREVIEW_FOLDER}';`));
  assert.ok(client.includes(`export const PREVIEW_GLB = '${M.MODEL_PREVIEW_GLB}';`));
});

// ------------------------------------------------------------------------------------------------ paths

test('save paths: the project assets folder with a TeamCode project, else <userData>/robot3d, in the folder\'s own separator', async () => {
  assert.deepEqual(M.saveFolderFor('/teams/ftc', true, '/data'), { place: 'project', dir: '/teams/ftc/TeamCode/src/main/assets/kinetic/robot', projectWithoutTeamCode: false });
  assert.deepEqual(M.saveFolderFor('', false, '/data'), { place: 'app', dir: '/data/robot3d', projectWithoutTeamCode: false });
  assert.deepEqual(M.saveFolderFor('/somewhere', false, '/data'), { place: 'app', dir: '/data/robot3d', projectWithoutTeamCode: true });
  assert.equal(M.saveFolderFor('C:\\Robots\\Project', true, 'C:\\Data').dir, 'C:\\Robots\\Project\\TeamCode\\src\\main\\assets\\kinetic\\robot');
  assert.equal(M.saveFolderFor('', false, 'C:\\Users\\a\\AppData\\Roaming\\Kinetic\\').dir, 'C:\\Users\\a\\AppData\\Roaming\\Kinetic\\robot3d');
  assert.deepEqual(await M.resolveSaveTarget(fakeIo({ project: '/p' })), { place: 'project', dir: '/p/TeamCode/src/main/assets/kinetic/robot', projectWithoutTeamCode: false });
  assert.deepEqual(await M.resolveSaveTarget(fakeIo({ project: '/p', teamCode: false })), { place: 'app', dir: '/data/robot3d', projectWithoutTeamCode: true });
  assert.deepEqual(await M.resolveSaveTarget(fakeIo()), { place: 'app', dir: '/data/robot3d', projectWithoutTeamCode: false });
});

test('the cache key of the model just shown: the newest entry with its name', () => {
  const entries = [
    { key: 'old', name: 'Arm bot.step', modified: 10 },
    { key: 'new', name: 'Arm bot.step', modified: 30 },
    { key: 'other', name: 'Drive base.stl', modified: 50 },
    { key: 'nameless', modified: 99 },
  ];
  assert.equal(M.pickCacheKey(entries, 'Arm bot'), 'new');
  assert.equal(M.pickCacheKey(entries, 'Drive base'), 'other');
  assert.equal(M.pickCacheKey(entries, 'Lift'), null);
});

// ------------------------------------------------------------------------------------------------ save and dirty

test('a fresh import: origin at the tracking point, dirty until saved, saved through cad.export with the choices', async () => {
  const io = fakeIo({ project: '/team', geometryBBox: BOX_MM });
  M.setModelStoreIo(io);
  ms().setTracking({ xIn: 2, yIn: 0 });
  ms().setModel({ name: 'Arm bot', bytes: new Uint8Array(512), sidecar: previewSidecar(), key: KEY, origin: 'import' });
  assert.equal(ms().dirty, true, 'never saved');
  assert.equal(ms().saved, null);
  assert.equal(ms().choices.origin, 'tracking');
  assert.equal(ms().choices.unitsConfirmed, false);
  const id = ms().modelId;
  ms().setGeometry(id - 1, boxGeometry());
  assert.equal(ms().geometry, null, 'a shape for another model is ignored');
  ms().setGeometry(id, boxGeometry());
  const want = A.alignModel({ bbox: BOX_MM, positions: boxGeometry().positions, units: 'mm', upAxis: 'z', forward: '+x', floorOffsetIn: 0, trackingOffset: { xIn: 2, yIn: 0 } });
  assert.deepEqual(ms().sidecar.alignment.matrix, want.alignment.matrix, 'the default origin is the tracking point');
  assert.ok(ms().robotBBox, 'the box in the robot frame');
  assert.ok(Math.abs((ms().robotBBox.min[0] + ms().robotBBox.max[0]) / 2 + 2) < 1e-9, 'the frame center sits at -trackingOffset');

  ms().setChoices({ forward: '-y', floorOffsetIn: 0.25 });
  ms().setPartsHidden(['Arm'], true);
  assert.equal(ms().sidecar.parts.find((p) => p.name === 'Arm').hidden, true);

  assert.equal(await ms().save(), true, ms().saveError);
  const dir = '/team/TeamCode/src/main/assets/kinetic/robot';
  assert.deepEqual(io.calls.mkdir, [dir], 'the folder is made first (cad.export needs it)');
  assert.equal(io.calls.cadExport.length, 1);
  const call = io.calls.cadExport[0];
  assert.equal(call.key, KEY);
  assert.equal(call.destDir, dir);
  assert.equal(call.options.fileName, 'robot.glb');
  assert.equal(call.options.quality, 'medium');
  assert.deepEqual(call.options.alignment, { units: 'mm', upAxis: 'z', forward: '-y', floorOffsetIn: 0.25, trackingOffset: { xIn: 2, yIn: 0 } });
  const onDisk = parseRobot3d(io.files.get(`${dir}/robot3d.json`)).value;
  assert.equal(onDisk.model, 'robot.glb');
  assert.deepEqual(onDisk.parts.map((p) => [p.name, p.hidden]), [['Frame', false], ['Arm', true]], 'hidden parts go into the saved file');
  assert.deepEqual(onDisk.alignment.forward, [0, -1, 0]);
  assert.equal(ms().dirty, false);
  assert.equal(ms().saving, false);
  assert.equal(ms().saved.dir, dir);
  assert.equal(ms().saved.place, 'project');
  assert.equal(ms().saved.bytes, 1024);
  assert.equal(ms().alignSource, 'file', 'the saved alignment is the worker\'s until a choice changes');
  assert.equal(ms().model.bytes.byteLength, 1024, 'the view gets the saved GLB');

  // a change to robot3d.json alone: dirty, then robot3d.json alone is written
  ms().setPartsHidden(['Arm'], false);
  assert.equal(ms().dirty, true);
  const exports = io.calls.cadExport.length;
  const binaries = io.calls.writeBinary.length;
  assert.equal(await ms().save(), true);
  assert.equal(io.calls.cadExport.length, exports, 'no new GLB');
  assert.equal(io.calls.writeBinary.length, binaries);
  assert.equal(parseRobot3d(io.files.get(`${dir}/robot3d.json`)).value.parts[1].hidden, false);
  assert.equal(ms().dirty, false);

  // other units: the GLB's meters change, so it exports again
  ms().setChoices({ units: 'in' });
  assert.equal(ms().dirty, true);
  assert.equal(await ms().save(), true);
  assert.equal(io.calls.cadExport.length, exports + 1);
  assert.equal(io.calls.cadExport.at(-1).options.alignment.units, 'in');
  assert.equal(ms().saved.glbUnits, 'in');
  assert.equal(ms().model.glbUnits, 'in');
  assert.equal(ms().saved.bytes, 2048);
});

test('no project folder: <userData>/robot3d; no cache key: the GLB held is written, and other units need the import', async () => {
  const io = fakeIo({ geometryBBox: BOX_MM });
  M.setModelStoreIo(io);
  ms().setModel({ name: 'Arm bot', bytes: new Uint8Array(300).fill(3), sidecar: previewSidecar(), key: null, origin: 'import' });
  assert.equal(await ms().save(), true, ms().saveError);
  assert.deepEqual(io.calls.writeBinary, ['/data/robot3d/robot.glb']);
  assert.ok(io.files.has('/data/robot3d/robot3d.json'));
  assert.equal(io.calls.cadExport.length, 0);
  assert.equal(ms().saved.place, 'app');
  assert.equal(ms().saved.bytes, 300);

  ms().setChoices({ units: 'in' });
  assert.equal(await ms().save(), false);
  assert.match(ms().saveError, /needs the original CAD file to save the model in other units/);
  assert.equal(ms().dirty, true);

  // no desktop calls (a browser): refused in words
  M.setModelStoreIo(null);
  assert.equal(await ms().save(), false);
  assert.equal(ms().saveError, M.MODEL_TEXT.noDesktop);
  assert.equal(M.modelSaveAvailable(), false);
});

test('reload from the sidecar: openSaved reads the save folder, keeps its alignment, and is not dirty', async () => {
  const io = fakeIo({ project: '/team', geometryBBox: BOX_MM });
  M.setModelStoreIo(io);
  assert.deepEqual(await M.savedModelInfo(), { target: { place: 'project', dir: '/team/TeamCode/src/main/assets/kinetic/robot', projectWithoutTeamCode: false }, exists: false });
  assert.equal(await ms().openSaved(), false);
  assert.equal(ms().saveError, M.MODEL_TEXT.savedMissing);

  const dir = '/team/TeamCode/src/main/assets/kinetic/robot';
  io.dirs.add(dir);
  const saved = { ...previewSidecar('Arm bot'), model: 'robot.glb', alignment: A.alignModel({ bbox: BOX_MM, units: 'mm', upAxis: 'z', forward: [0.6, 0.8, 0] }).alignment, pois: [newPoi('cam', 'camera', 'Camera')] };
  saved.parts[1].hidden = true;
  io.files.set(`${dir}/robot.glb`, new Uint8Array(4096));
  io.files.set(`${dir}/robot3d.json`, robot3dToJson(saved));
  assert.equal((await M.savedModelInfo()).exists, true);

  assert.equal(await ms().openSaved(), true);
  assert.equal(ms().model.origin, 'saved');
  assert.equal(ms().model.key, null);
  assert.equal(ms().dirty, false);
  assert.equal(ms().alignSource, 'file');
  assert.equal(ms().choices.unitsConfirmed, true);
  assert.deepEqual(ms().choices.forward, [0.6, 0.8, 0], 'a picked direction stays a direction');
  assert.equal(ms().saved.bytes, 4096);
  assert.deepEqual(ms().sidecar.pois.map((p) => p.name), ['Camera']);
  assert.deepEqual(ms().sidecar.parts.map((p) => p.hidden), [false, true]);
  // the shape arriving does not move a saved alignment
  ms().setGeometry(ms().modelId, boxGeometry());
  assert.equal(ms().dirty, false);
  assert.deepEqual(ms().sidecar.alignment.matrix, saved.alignment.matrix);
  // a choice does
  ms().setChoices({ floorOffsetIn: 1 });
  assert.equal(ms().dirty, true);
  assert.equal(ms().sidecar.alignment.floorOffsetIn, 1);
  assert.equal(M.choicesFromAlignment(A.alignModel({ bbox: BOX_MM, units: 'm', upAxis: 'y', forward: '-x' }).alignment, false).forward, '-x');
});

test('the model an import just showed: read from <userData>/cad-preview with its cache key', async () => {
  const io = fakeIo({ geometryBBox: BOX_MM });
  io.cacheInfo = async () => ({ entries: [{ key: KEY, name: 'Lift bot.stl', modified: 5, bytes: 1 }] });
  M.setModelStoreIo(io);
  assert.equal(await ms().adoptPreview('Lift bot'), false);
  assert.equal(ms().saveError, M.MODEL_TEXT.previewMissing);
  io.files.set('/data/cad-preview/preview.glb', new Uint8Array(64));
  io.files.set('/data/cad-preview/robot3d.json', robot3dToJson(previewSidecar('Lift bot')));
  assert.equal(await ms().adoptPreview('Lift bot'), true);
  assert.equal(ms().model.name, 'Lift bot');
  assert.equal(ms().model.key, KEY);
  assert.equal(ms().model.origin, 'import');
  assert.equal(ms().model.glbUnits, 'mm');
  assert.equal(ms().dirty, true);
});

// ------------------------------------------------------------------------------------------------ POIs in the sidecar

test('POIs live in the sidecar of the model the store holds; localStorage once; then the saved robot3d.json', async () => {
  const io = fakeIo({ project: '/team', geometryBBox: BOX_MM });
  M.setModelStoreIo(io);
  storage.clear();
  // points this model kept in localStorage before: they come into the sidecar once
  const old = [newPoi('intake', 'intake', 'Intake')];
  storage.set('kinetic.robot3d.pois.model:Claw bot', JSON.stringify({ format: 'kinetic.robot3d/1', pois: old }));
  ms().setModel({ name: 'Claw bot', bytes: new Uint8Array(100), sidecar: previewSidecar('Claw bot'), key: KEY, origin: 'import' });
  ps().loadModel({ kind: 'model', name: 'Claw bot' }, 'Claw bot');
  assert.deepEqual(ps().pois.map((p) => p.name), ['Intake']);
  assert.deepEqual(ms().sidecar.pois.map((p) => p.name), ['Intake'], 'imported into the sidecar');

  // an edit goes into the sidecar, and into localStorage until the first save
  ps().add('camera');
  assert.deepEqual(ms().sidecar.pois.map((p) => p.name), ['Intake', 'Camera']);
  assert.equal(JSON.parse(storage.get('kinetic.robot3d.pois.model:Claw bot')).pois.length, 2);
  assert.equal(ms().dirty, true);

  // save: the points are in robot3d.json and leave localStorage
  assert.equal(await ms().save(), true, ms().saveError);
  const json = '/team/TeamCode/src/main/assets/kinetic/robot/robot3d.json';
  assert.deepEqual(parseRobot3d(io.files.get(json)).value.pois.map((p) => p.name), ['Intake', 'Camera']);
  assert.equal(storage.has('kinetic.robot3d.pois.model:Claw bot'), false, 'the localStorage copy goes once saved');
  assert.deepEqual(ps().pois.map((p) => p.name), ['Intake', 'Camera']);

  // a saved model's point edits are written into robot3d.json by themselves
  const writes = io.calls.writeText.length;
  ps().updatePoi('Camera', { zIn: 9 });
  assert.equal(ms().dirty, true);
  await sleep(M.POI_AUTOSAVE_MS + 150);
  assert.equal(io.calls.writeText.length, writes + 1);
  assert.equal(parseRobot3d(io.files.get(json)).value.pois.find((p) => p.name === 'Camera').zIn, 9);
  assert.equal(ms().dirty, false);
  assert.equal(storage.has('kinetic.robot3d.pois.model:Claw bot'), false);
  assert.equal(ps().past.length, 2, 'undo keeps its steps across the save (the add and the move)');
  ps().undo();
  assert.equal(ms().sidecar.pois.find((p) => p.name === 'Camera').zIn, 0);

  // the box and the demo robot keep localStorage
  ps().loadModel({ kind: 'box', name: '' }, '');
  ps().add('wheel');
  assert.ok(storage.has('kinetic.robot3d.pois.box'));
  assert.deepEqual(ms().sidecar.pois.map((p) => p.name), ['Intake', 'Camera'], 'the box never touches the model');
  // back to the model: its sidecar's points
  ps().loadModel({ kind: 'model', name: 'Claw bot' }, 'Claw bot');
  assert.deepEqual(ps().pois.map((p) => p.name), ['Intake', 'Camera']);

  // a model the store does not hold keeps localStorage as before
  ps().loadModel({ kind: 'model', name: 'Someone else' }, 'Someone else');
  ps().add('sensor');
  assert.ok(storage.has('kinetic.robot3d.pois.model:Someone else'));

  // a sidecar with points wins over an old localStorage copy (it stays untouched)
  storage.set('kinetic.robot3d.pois.model:Pick bot', JSON.stringify({ format: 'kinetic.robot3d/1', pois: old }));
  ps().loadModel({ kind: 'model', name: 'Pick bot' }, 'Pick bot');
  assert.deepEqual(ps().pois.map((p) => p.name), ['Intake'], 'from localStorage before the store holds it');
  ms().setModel({ name: 'Pick bot', bytes: new Uint8Array(10), sidecar: { ...previewSidecar('Pick bot'), pois: [newPoi('cam', 'camera', 'Front camera')] }, key: null, origin: 'import' });
  assert.deepEqual(ps().pois.map((p) => p.name), ['Front camera'], 'the shown model\'s sidecar once the store holds it');
  assert.ok(storage.has('kinetic.robot3d.pois.model:Pick bot'));
  ms().clear();
  assert.deepEqual(ps().pois.map((p) => p.name), ['Intake'], 'the store let go: back to localStorage');
});

test('a point changed while the first save runs is written into the saved robot3d.json by itself', async () => {
  const io = fakeIo({ project: '/team', geometryBBox: BOX_MM });
  M.setModelStoreIo(io);
  storage.clear();
  ms().setModel({ name: 'Rush bot', bytes: new Uint8Array(100), sidecar: previewSidecar('Rush bot'), key: KEY, origin: 'import' });
  ps().loadModel({ kind: 'model', name: 'Rush bot' }, 'Rush bot');
  ps().add('camera');
  const name = ps().pois[0].name;
  const saving = ms().save();
  ps().updatePoi(name, { zIn: 7 });
  assert.equal(await saving, true, ms().saveError);
  assert.equal(storage.has('kinetic.robot3d.pois.model:Rush bot'), false, 'localStorage lets go once saved');
  await sleep(M.POI_AUTOSAVE_MS + 150);
  const json = '/team/TeamCode/src/main/assets/kinetic/robot/robot3d.json';
  assert.equal(parseRobot3d(io.files.get(json)).value.pois.find((p) => p.name === name).zIn, 7, 'the change is on disk');
  assert.equal(parseRobot3d(io.files.get(json)).value.name, 'Rush bot');
  assert.equal(ms().dirty, false);
});

// ------------------------------------------------------------------------------------------------ shape, parts, size

test('the demo robot GLB: its shape in its own numbers, each part\'s size, and tiny parts', async () => {
  const bytes = new Uint8Array(fs.readFileSync(path.join(APP, 'src/assets/robot3d/demo-robot.glb')));
  const sidecar = JSON.parse(read('src/assets/robot3d/demo-robot3d.json'));
  const names = sidecar.parts.map((p) => p.name);
  const g = await M.decodeModelGeometry(bytes, sidecar.alignment.units, names);
  assert.ok(g.positions.length > 0);
  const [l, w, h] = [0, 1, 2].map((k) => g.bbox.max[k] - g.bbox.min[k]);
  assert.ok(l > 10 && l < 30 && w > 10 && w < 30 && h > 1 && h < 30, `a robot-sized box in inches: ${l} x ${w} x ${h}`);
  for (const p of g.parts) assert.ok(names.includes(p.name), `part ${p.name} is in the sidecar`);
  const tiny = M.tinyPartNames(g, 'in', 3);
  assert.ok(tiny.every((n) => g.parts.find((p) => p.name === n).size < 3));
  assert.deepEqual(M.tinyPartNames(g, 'in', 0), []);
  assert.ok(M.tinyPartNames(g, 'mm', 1).length === g.parts.length, 'in millimeters every part is tiny');
  // in other units: the same GLB read for mm is 25.4 times larger in its own numbers
  const gmm = await M.decodeModelGeometry(bytes, 'mm', names);
  assert.ok(Math.abs((gmm.bbox.max[0] - gmm.bbox.min[0]) / l - 25.4) < 1e-3);
});

test('the GLB size in words and the warning above 5 MB; the view\'s sidecar uses the GLB\'s units', () => {
  assert.equal(M.sizeText(500), '1 KB');
  assert.equal(M.sizeText(820 * 1024), '820 KB');
  assert.equal(M.sizeText(3.44 * 1024 * 1024), '3.4 MB');
  assert.equal(M.glbTooBig(5 * 1024 * 1024), false);
  assert.equal(M.glbTooBig(5 * 1024 * 1024 + 1), true);
  assert.equal(M.glbTooBig(null), false);
  const s = { ...previewSidecar(), alignment: { ...previewSidecar().alignment, units: 'in' } };
  const shown = M.displaySidecar(s, 'mm');
  assert.equal(shown.alignment.units, 'mm');
  assert.deepEqual(shown.alignment.matrix, s.alignment.matrix);
  assert.equal(s.alignment.units, 'in', 'the store\'s own sidecar is not changed');
  const merged = M.mergeSaved(
    { ...previewSidecar('Old name'), pois: [newPoi('a', 'sensor', 'Old')] },
    { ...previewSidecar('New'), parts: previewSidecar().parts.map((p) => ({ ...p, hidden: p.name === 'Frame' })), pois: [] },
  );
  assert.equal(merged.name, 'New', 'the model just imported names the file');
  assert.deepEqual(merged.pois, [], 'never the points of the model saved there before');
  assert.deepEqual(merged.parts.map((p) => p.hidden), [true, false]);
});

// ------------------------------------------------------------------------------------------------ wiring

test('the panel: one panels.ts line last, its audit states gated with a made-up model, its own stylesheet, no other writer', () => {
  const panels = read('src/pages/field3d/panels.ts');
  assert.match(panels, /^import AlignSavePanel from '\.\/AlignStep';$/m);
  const entries = panels.match(/^ {2}\{ id: '[^']+'.*\},$/gm);
  assert.equal(entries.at(-1), "  { id: 'advantageScope', title: 'AdvantageScope', icon: 'folder', component: AdvantageScopePanel },");
  const src = read('src/pages/field3d/AlignStep.tsx');
  assert.match(src, /if \(!started \|\| !canvasAuditOn\(\)\) return;/);
  assert.match(src, /addField3dAuditStates\('s16-align', states\)/);
  for (const n of ['idle', 'units asked', 'size warning', 'parts hidden', 'saved']) assert.ok(src.includes(`'Align and save: ${n}'`), n);
  const audit = src.slice(src.indexOf('function alignAuditStates'));
  assert.match(audit, /closeOfficialFieldDialog\(\);/, 'the official field dialog closes first (G8 note)');
  assert.doesNotMatch(audit, /native\.|\.save\(\)|openSaved|adoptPreview/, 'no real file in the audit states');
  assert.match(src, /import '\.\/align\.css';/);
  assert.doesNotMatch(read('scripts/ui-audit/visits/field3d.mjs'), /Align and save/, 'the audit never changes for them');
  // the renderer never loads align.ts or the GLB writer at run time (their WebAssembly; type imports only)
  for (const f of ['src/pages/field3d/AlignStep.tsx', 'src/pages/field3d/PartsPanel.tsx', 'src/field/3d/modelStore.ts', 'src/field/3d/alignTwin.ts', 'src/field/3d/poiStore.ts']) {
    assert.doesNotMatch(read(f), /^import (?!type )[^;]*from '[^']*shared\/cad\/(align|glbWrite)(\.ts)?';$/m, f);
  }
});

test('the first save in a new project replaces only its example points and asks nothing; points of the team ask', async () => {
  const dir = '/p/TeamCode/src/main/assets/kinetic/robot';
  const zip = readZip(fs.readFileSync(path.join(APP, 'resources', 'template', 'kinetic-ftc-template.zip')));
  const starter = zip.find((e) => e.name.endsWith('assets/kinetic/robot/robot3d.json')).read().toString('utf8');
  const io = fakeIo({ project: '/p', geometryBBox: BOX_MM });
  M.setModelStoreIo(io);
  ms().setModel({ name: 'Arm bot', bytes: new Uint8Array(300), sidecar: previewSidecar(), key: null, origin: 'import' });
  const withFile = (text) => (io.files.set(`${dir}/robot3d.json`, text), M.otherModelIn());
  assert.equal(await withFile(starter), null, 'the starter of a new project');
  const own = JSON.parse(starter);
  own.pois[1].xIn = 7;
  assert.deepEqual(await withFile(JSON.stringify(own)), { dir, has: 'points', points: own.pois.length, components: 0 }, 'a point was moved');
  assert.equal(await withFile(JSON.stringify({ ...own, pois: [] })), null, 'nothing in it');
  assert.equal(await withFile('{'), null, 'damaged: Save does not replace it, so there is nothing to ask');
  io.files.set(`${dir}/robot.glb`, new Uint8Array(3));
  assert.equal(await withFile('{'), null, 'also beside a model');
  assert.deepEqual(await withFile(starter), { dir, has: 'model', points: own.pois.length, components: 0 });
  M.setModelStoreIo(null);
});

test('a save that would replace another model is known before it, and the panel asks', async () => {
  const dir = '/data/robot3d';
  const io = fakeIo({ geometryBBox: BOX_MM });
  M.setModelStoreIo(io);
  const load = () => ms().setModel({ name: 'Arm bot', bytes: new Uint8Array(300), sidecar: previewSidecar(), key: null, origin: 'import' });
  load();
  assert.equal(await M.otherModelIn(), null, 'an empty folder');
  assert.equal(await ms().save(), true);
  assert.equal(await M.otherModelIn(), null, 'its own files');
  load();
  assert.deepEqual(await M.otherModelIn(), { dir, has: 'model', points: 0, components: 0 }, 'a new import over the saved model');
  io.files.delete(`${dir}/robot3d.json`);
  assert.deepEqual(await M.otherModelIn(), { dir, has: 'model', points: 0, components: 0 }, 'also when only the GLB is there');
  io.files.set(`${dir}/robot3d.json`, robot3dToJson(previewSidecar()));
  assert.equal(await ms().openSaved(), true);
  assert.equal(await M.otherModelIn(), null, 'the saved model, opened');
  load();
  io.exists = async () => { throw new Error('denied'); };
  assert.deepEqual(await M.otherModelIn(), { dir, has: 'model', points: 0, components: 0 }, 'a folder that cannot be checked');
  M.setModelStoreIo(null);
});

test('a save over another model takes nothing of the old one, unless it is told to keep it', async () => {
  const dir = '/data/robot3d';
  const old = {
    ...previewSidecar('Old bot'),
    pois: [newPoi('cam', 'camera', 'Old camera')],
    components: [{ id: 'lift', name: 'Lift', parts: ['Arm'], motion: { type: 'prismatic', axis: [0, 0, 1], origin: [0, 0, 0] } }],
  };
  const oldText = robot3dToJson(old);
  const io = fakeIo({ geometryBBox: BOX_MM });
  M.setModelStoreIo(io);
  const saved = () => parseRobot3d(io.files.get(`${dir}/robot3d.json`)).value;
  assert.equal(parseRobot3d(oldText).value.components.length, 1, 'the made-up component is valid');
  for (const key of [KEY, null]) {
    const over = async (pois, opts) => {
      io.files.set(`${dir}/robot.glb`, new Uint8Array(3));
      io.files.set(`${dir}/robot3d.json`, oldText);
      ms().setModel({ name: 'New bot', bytes: new Uint8Array(300), sidecar: { ...previewSidecar('New bot'), pois }, key, origin: 'import' });
      assert.deepEqual(await M.otherModelIn(), { dir, has: 'model', points: 1, components: 1 });
      assert.equal(await ms().save(opts), true, ms().saveError);
      return [saved().pois.map((p) => p.name), saved().components.map((c) => c.name)];
    };
    io.dirs.add(dir);
    assert.deepEqual(await over([]), [[], []], `replaced (key ${!!key})`);
    assert.deepEqual(await over([], { keep: true }), [['Old camera'], ['Lift']]);
    assert.deepEqual(ms().sidecar.pois.map((p) => p.name), ['Old camera'], 'and the view has them');
    assert.deepEqual(await over([newPoi('in', 'intake', 'Mine')], { keep: true }), [['Mine'], ['Lift']]);
  }
  // hiding a part while the save runs does not drop the kept points
  io.files.set(`${dir}/robot3d.json`, oldText);
  ms().setModel({ name: 'New bot', bytes: new Uint8Array(300), sidecar: previewSidecar('New bot'), key: KEY, origin: 'import' });
  const saving = ms().save({ keep: true });
  ms().setPartsHidden(['Arm'], true);
  await saving;
  await sleep(M.POI_AUTOSAVE_MS + 150);
  assert.deepEqual(saved().pois.map((p) => p.name), ['Old camera']);
  // the points a person removed from the saved model do not come back
  ms().setPois([]);
  assert.equal(await ms().save(), true);
  assert.deepEqual(saved().pois, []);
  M.setModelStoreIo(null);
});
