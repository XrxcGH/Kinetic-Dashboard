// Unit tests for the CAD import worker's protocol: electron/cad/cadWorker.ts runCadJob in the
// test's own process (the utility process runs the same function). The STEP box of fixtures/boxStep.mjs goes through
// import (staged progress, the cache, the bbox in inches, the color), a second import (from the cache), reprocess, and
// export (the GLB and robot3d.json, keeping an existing sidecar's POIs); a fine STL goes through the simplifier (one
// progress event per try); OBJ side files reach the reader; and the pure rules are checked: the memory check, the 200 MB
// refusal, the reading estimate, the format, the options, the file name, and error sentences. Temp folders only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boxStep, BOX_COLOR_HEX } from './fixtures/boxStep.mjs';
import { binaryStl, cylinder, mtlFile, objFile } from '../fixtures/cad/makeMeshes.mjs';
import {
  cadFormatOf,
  CAD_IMPORTER_VERSION,
  checkGlbName,
  checkJobOptions,
  DEFAULT_GLB_NAME,
  jobErrorMessage,
  MEMORY_FACTOR,
  memoryCheck,
  readEstimateMs,
  runCadJob,
  sizeRefusal,
  STEP_MAX_BYTES,
} from '../../electron/cad/cadWorker.ts';
import { hasCacheEntry } from '../../electron/cad/cadCache.ts';
import { isGlb } from '../../shared/cad/formats/gltf.ts';
import { MeshFormatError } from '../../shared/cad/meshDoc.ts';
import { newPoi, parseRobot3d, robot3dToJson, emptyRobot3d } from '../../shared/robot3d.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-cadworker-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Runs a job and collects its progress events. */
async function run(request, ctx = {}) {
  const events = [];
  const result = await runCadJob(request, { post: (r) => events.push(r), ...ctx });
  for (const e of events) assert.equal(e.type, 'progress');
  return { result, events: events.map((e) => e.event) };
}

/** A temp folder with the box STEP, a cache folder, and an export folder. */
function boxSetup(t) {
  const dir = tempDir(t);
  const file = path.join(dir, 'Test box.step');
  fs.writeFileSync(file, boxStep());
  const cacheDir = path.join(dir, 'cad-cache');
  const out = path.join(dir, 'export');
  fs.mkdirSync(out);
  return { dir, file, cacheDir, out };
}

test('importing the STEP box reads, builds, caches, and answers the summary in inches', async (t) => {
  const { file, cacheDir } = boxSetup(t);
  const { result, events } = await run({ type: 'import', jobId: 'job-1', path: file, options: { jobId: 'job-1' }, cacheDir });
  assert.equal(result.status, 'ok');
  assert.equal(result.fromCache, false);
  assert.match(result.key, /^[0-9a-f]{64}$/);
  assert.ok(hasCacheEntry(cacheDir, result.key));
  assert.deepEqual(result.parts.map((p) => [p.name, p.color]), [['Box', BOX_COLOR_HEX]]);
  assert.ok(result.triangles > 0 && result.triangles === result.originalTriangles, 'a box is under every budget');
  result.bbox.forEach((v, i) => assert.ok(Math.abs(v - [0, 0, 0, 4, 3, 2][i]) < 1e-4, `bbox[${i}] = ${v}`));
  assert.deepEqual(events.map((e) => e.stage), ['reading', 'building', 'done']);
  for (const e of events) {
    assert.equal(e.jobId, 'job-1');
    assert.ok(e.elapsedMs >= 0);
  }
  assert.equal(typeof events[0].estimateMs, 'number', 'Reading carries the estimate');

  // The same file again: from the cache, same key, no Reading stage.
  const again = await run({ type: 'import', jobId: 'job-2', path: file, options: { jobId: 'job-2' }, cacheDir });
  assert.equal(again.result.fromCache, true);
  assert.equal(again.result.key, result.key);
  assert.deepEqual(again.events.map((e) => e.stage), ['building', 'done']);

  // Reprocess: the cached raw mesh with new options.
  const re = await run({ type: 'reprocess', jobId: 'job-3', key: result.key, options: { jobId: 'job-3', quality: 'low' }, cacheDir });
  assert.equal(re.result.status, 'ok');
  assert.equal(re.result.fromCache, true);
  assert.equal(re.result.key, result.key);
});

test('export writes the GLB and robot3d.json into the folder, and keeps an existing sidecar\'s POIs', async (t) => {
  const { file, cacheDir, out } = boxSetup(t);
  const { result } = await run({ type: 'import', jobId: 'i', path: file, options: { jobId: 'i' }, cacheDir });
  const { result: exp, events } = await run({ type: 'export', jobId: 'e', key: result.key, options: { jobId: 'e' }, destDir: out, cacheDir });
  assert.equal(exp.status, 'ok');
  assert.equal(exp.glbPath, path.join(out, DEFAULT_GLB_NAME));
  assert.equal(exp.jsonPath, path.join(out, 'robot3d.json'));
  const glb = fs.readFileSync(exp.glbPath);
  assert.ok(isGlb(glb));
  assert.equal(exp.bytes, glb.length);
  assert.ok(glb.toString('latin1').includes('EXT_meshopt_compression'), 'compressed by default (C8)');
  assert.deepEqual(events.map((e) => e.stage), ['building', 'writing', 'done']);
  const sidecar = parseRobot3d(fs.readFileSync(exp.jsonPath, 'utf8'));
  assert.deepEqual(sidecar.errors, []);
  assert.equal(sidecar.value.model, 'robot.glb');
  assert.equal(sidecar.value.name, 'Test box');
  assert.equal(sidecar.value.alignment.units, 'in');
  assert.equal(sidecar.value.quality.preset, 'medium');
  assert.ok(sidecar.value.quality.triangles > 0);
  assert.deepEqual(sidecar.value.parts.map((p) => [p.name, p.color]), [['Box', BOX_COLOR_HEX]]);

  // A sidecar with POIs already there: they stay; the model, quality, and parts are replaced.
  const existing = { ...emptyRobot3d('Team robot'), pois: [newPoi('cam', 'camera')] };
  fs.writeFileSync(exp.jsonPath, robot3dToJson(existing));
  const { result: exp2 } = await run({
    type: 'export',
    jobId: 'e2',
    key: result.key,
    options: { jobId: 'e2', compression: 'none', fileName: 'plain.glb' },
    destDir: out,
    cacheDir,
  });
  const kept = parseRobot3d(fs.readFileSync(exp2.jsonPath, 'utf8')).value;
  assert.equal(kept.name, 'Team robot');
  assert.deepEqual(kept.pois.map((p) => p.id), ['cam']);
  assert.equal(kept.model, 'plain.glb');
  assert.ok(!fs.readFileSync(exp2.glbPath).toString('latin1').includes('EXT_meshopt_compression'), 'compression none: a plain GLB');

  // A damaged sidecar is never overwritten.
  fs.writeFileSync(exp.jsonPath, '{ not json');
  await assert.rejects(
    run({ type: 'export', jobId: 'e3', key: result.key, options: { jobId: 'e3' }, destDir: out, cacheDir }),
    /could not be read, so it was not replaced/,
  );
  assert.equal(fs.readFileSync(exp.jsonPath, 'utf8'), '{ not json');
});

test('a robot3d.json that cannot be replaced leaves the old model as it was, and the message names the file', async (t) => {
  const { file, cacheDir, out } = boxSetup(t);
  const { result } = await run({ type: 'import', jobId: 'i', path: file, options: { jobId: 'i' }, cacheDir });
  const save = () => run({ type: 'export', jobId: 'e', key: result.key, options: { jobId: 'e' }, destDir: out, cacheDir });
  const glb = path.join(out, DEFAULT_GLB_NAME);
  const real = fs.promises.rename;
  t.after(() => (fs.promises.rename = real));
  const lock = () => (fs.promises.rename = (from, to) => (path.basename(to) === 'robot3d.json' ? Promise.reject(Object.assign(new Error('EPERM'), { code: 'EPERM' })) : real(from, to)));
  lock();
  await assert.rejects(save(), /^Error: robot3d\.json could not be replaced: another program has it open, or it is read-only\./);
  assert.deepEqual(fs.readdirSync(out), [], 'the first save leaves nothing');
  fs.writeFileSync(glb, 'old model');
  await assert.rejects(save(), (e) => jobErrorMessage(e, 'export').startsWith('robot3d.json could not be replaced:'));
  assert.equal(fs.readFileSync(glb, 'utf8'), 'old model');
  fs.promises.rename = real;
  await save();
  assert.ok(isGlb(fs.readFileSync(glb)));
});

test('export and reprocess refuse a key that is not cached, and export refuses a folder that is not a folder', async (t) => {
  const { file, cacheDir, out } = boxSetup(t);
  const missing = 'f'.repeat(64);
  await assert.rejects(run({ type: 'reprocess', jobId: 'r', key: missing, options: { jobId: 'r' }, cacheDir }), /no longer in the cache/);
  await assert.rejects(run({ type: 'export', jobId: 'x', key: missing, options: { jobId: 'x' }, destDir: out, cacheDir }), /no longer in the cache/);
  await assert.rejects(run({ type: 'reprocess', jobId: 'r', key: '../escape', options: { jobId: 'r' }, cacheDir }), /not in the cache/);
  await assert.rejects(run({ type: 'export', jobId: 'x', key: missing, options: { jobId: 'x' }, destDir: file, cacheDir }), /not a folder/);
});

test('a big STEP asks first: confirmMemory reads nothing until allowLowMemory', async (t) => {
  const { file, cacheDir } = boxSetup(t);
  const size = fs.statSync(file).size;
  const { result, events } = await run({ type: 'import', jobId: 'm', path: file, options: { jobId: 'm' }, cacheDir }, { freemem: () => 100 });
  assert.deepEqual(result, { status: 'confirmMemory', estimateBytes: size * MEMORY_FACTOR, freeBytes: 100 });
  assert.deepEqual(events.map((e) => e.stage), ['done']);
  assert.ok(!fs.existsSync(cacheDir) || fs.readdirSync(cacheDir).length === 0, 'nothing was cached');
  const go = await run({ type: 'import', jobId: 'm2', path: file, options: { jobId: 'm2', allowLowMemory: true }, cacheDir }, { freemem: () => 100 });
  assert.equal(go.result.status, 'ok');
});

test('the memory check, the 200 MB refusal, and the reading estimate follow C1 and C3', () => {
  const free = 10 * 1024 ** 3;
  assert.equal(memoryCheck(100 * 1024 ** 2, free), null, '6 GB estimate under 7 GB (70 percent of 10 GB)');
  assert.deepEqual(memoryCheck(150 * 1024 ** 2, free), { status: 'confirmMemory', estimateBytes: 150 * 1024 ** 2 * 60, freeBytes: free });
  assert.equal(memoryCheck(150 * 1024 ** 2, free, true), null, 'accepted');
  assert.equal(sizeRefusal('step', STEP_MAX_BYTES), null);
  assert.match(sizeRefusal('step', STEP_MAX_BYTES + 1), /over 200 MB.*without fasteners.*STL/);
  assert.match(sizeRefusal('iges', STEP_MAX_BYTES + 1), /over 200 MB/);
  assert.equal(sizeRefusal('stl', STEP_MAX_BYTES * 2), null, 'only the occt formats');
  assert.equal(readEstimateMs('step', 1024 * 1024), 2500);
  assert.equal(readEstimateMs('stl', 1024 * 1024), undefined);
  assert.match(CAD_IMPORTER_VERSION, /occt-0\.0\.23/);
});

test('a fine STL goes through the simplifier with one progress event per try', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'tube.stl');
  fs.writeFileSync(file, binaryStl(cylinder({ segments: 1200 })));
  const { result, events } = await run({ type: 'import', jobId: 's', path: file, options: { jobId: 's', triangles: 1000 }, cacheDir: path.join(dir, 'c') });
  assert.equal(result.status, 'ok');
  assert.equal(result.originalTriangles, 4800);
  assert.ok(result.triangles < 1500, `simplified to ${result.triangles}`);
  const tries = events.filter((e) => e.stage === 'simplifying');
  assert.ok(tries.length >= 1);
  assert.deepEqual(tries.map((e) => e.attempt), tries.map((_, i) => i + 1));
  assert.deepEqual([...new Set(events.map((e) => e.stage))], ['reading', 'building', 'simplifying', 'done']);
  assert.equal(events[0].estimateMs, undefined, 'no STEP estimate for an STL');
});

test('an OBJ reads its material file from the same folder, and the material is part of the cache key', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'arm.obj');
  fs.writeFileSync(file, objFile([{ object: 'Arm', material: 'orange', mesh: cylinder() }], { mtllib: 'arm.mtl' }));
  fs.writeFileSync(path.join(dir, 'arm.mtl'), mtlFile({ orange: [1, 0.5, 0] }));
  const cacheDir = path.join(dir, 'c');
  const first = await run({ type: 'import', jobId: 'o', path: file, options: { jobId: 'o' }, cacheDir });
  assert.deepEqual(first.result.parts.map((p) => [p.name, p.color]), [['Arm', '#ff8000']]);
  assert.deepEqual(first.result.warnings, []);
  fs.writeFileSync(path.join(dir, 'arm.mtl'), mtlFile({ orange: [0, 0, 1] }));
  const second = await run({ type: 'import', jobId: 'o2', path: file, options: { jobId: 'o2' }, cacheDir });
  assert.notEqual(second.result.key, first.result.key, 'a changed material file is a new import');
  assert.equal(second.result.parts[0].color, '#0000ff');
  fs.rmSync(path.join(dir, 'arm.mtl'));
  for (let i = 0; i < 2; i++) {
    const gone = await run({ type: 'import', jobId: 'o3', path: file, options: { jobId: 'o3' }, cacheDir });
    assert.deepEqual(gone.result.warnings, ['A material file was not found, so its parts are gray: arm.mtl.'], 'also from the cache');
  }
});

test('a folder, a missing file, and a file Kinetic cannot read are refused with a sentence', async (t) => {
  const dir = tempDir(t);
  const cacheDir = path.join(dir, 'c');
  await assert.rejects(run({ type: 'import', jobId: 'f', path: dir, options: { jobId: 'f' }, cacheDir }), /not a file/);
  await assert.rejects(run({ type: 'import', jobId: 'f', path: path.join(dir, 'gone.step'), options: { jobId: 'f' }, cacheDir }), /not found/);
  const notes = path.join(dir, 'notes.txt');
  fs.writeFileSync(notes, 'shopping list');
  await assert.rejects(run({ type: 'import', jobId: 'f', path: notes, options: { jobId: 'f' }, cacheDir }), /STEP, IGES, STL, OBJ, glTF, and 3MF/);
  const fake = path.join(dir, 'fake.step');
  fs.writeFileSync(fake, 'ISO-10303-21;\nHEADER;\nnot really\n');
  await assert.rejects(run({ type: 'import', jobId: 'f', path: fake, options: { jobId: 'f' }, cacheDir }), /could not be read/);
});

test('formats come from the extension, else from the first bytes', () => {
  const head = (s) => new TextEncoder().encode(s);
  assert.equal(cadFormatOf('C:/m/Robot.STEP'), 'step');
  assert.equal(cadFormatOf('/m/robot.stp'), 'step');
  assert.equal(cadFormatOf('/m/robot.igs'), 'iges');
  assert.equal(cadFormatOf('/m/robot.glb'), 'gltf');
  assert.equal(cadFormatOf('/m/robot.3mf'), '3mf');
  assert.equal(cadFormatOf('/m/robot.obj'), 'obj');
  assert.equal(cadFormatOf('/m/robot'), null);
  assert.equal(cadFormatOf('/m/robot', head('ISO-10303-21;\nHEADER;')), 'step');
  assert.equal(cadFormatOf('/m/robot', head('solid part\nfacet normal 0 0 1\n')), 'stl');
  assert.equal(cadFormatOf('/m/robot.bin', head('hello')), null);
});

test('job options, the GLB file name, and error sentences are checked', () => {
  assert.deepEqual(checkJobOptions({ jobId: 'a' }), { jobId: 'a', quality: 'medium', triangles: undefined, allowLowMemory: false });
  assert.equal(checkJobOptions({ jobId: 'a', quality: 'original', triangles: 5000, allowLowMemory: true }).triangles, 5000);
  assert.throws(() => checkJobOptions({ quality: 'ultra' }), /Low, Medium, High, or Original/);
  assert.throws(() => checkJobOptions({ triangles: 10 }), /at least 1,000/);
  assert.throws(() => checkJobOptions({ triangles: 2500.5 }), /whole number/);
  assert.equal(checkGlbName(undefined), 'robot.glb');
  assert.equal(checkGlbName('arm.GLB'), 'arm.GLB');
  for (const bad of ['../x.glb', 'a/b.glb', 'C:\\x.glb', 'robot.gltf', '.glb', 42]) assert.throws(() => checkGlbName(bad), /end in \.glb/, String(bad));
  assert.match(jobErrorMessage(new RangeError('WebAssembly.Memory(): could not allocate memory')), /ran out of memory/);
  assert.match(jobErrorMessage(new Error('Aborted(OOM)')), /ran out of memory/);
  assert.equal(jobErrorMessage(new MeshFormatError('This file has no triangles to import.', 'empty')), 'This file has no triangles to import.');
  assert.match(jobErrorMessage(new Error('ENOENT: no such file')), /could not import this file/);
});

/** Bundles the worker the way scripts/build-main.mjs does, into a temp folder. */
async function bundleWorker(dir) {
  const { build } = await import('esbuild');
  const outfile = path.join(dir, 'cadWorker.js');
  await build({
    entryPoints: [path.join(APP, 'electron', 'cad', 'cadWorker.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    external: ['electron', 'occt-import-js'],
    logLevel: 'silent',
    logOverride: { 'empty-import-meta': 'silent' },
  });
  return outfile;
}

test('the bundled worker keeps occt external and answers an import over a stand-in parentPort', async (t) => {
  const dir = tempDir(t);
  const outfile = await bundleWorker(dir);
  const text = fs.readFileSync(outfile, 'utf8');
  assert.match(text, /\("occt-import-js"\)/, 'occt-import-js is required at run time');
  assert.ok(!text.includes('var occtimportjs'), 'occt-import-js is not inlined');
  // glTF Transform's functions pull in sharp (through ndarray-pixels), whose node build cannot load in a CommonJS
  // bundle: the worker loads them only for an export, so import and reprocess never touch them.
  const file = path.join(dir, 'Box.step');
  fs.writeFileSync(file, boxStep());
  const runner = path.join(dir, 'run.cjs');
  fs.writeFileSync(
    runner,
    `const listeners = [];
process.parentPort = { on: (ev, fn) => listeners.push(fn), postMessage: (m) => process.stdout.write(JSON.stringify(m) + String.fromCharCode(10)) };
require(${JSON.stringify(outfile)});
for (const fn of listeners) fn({ data: ${JSON.stringify({ type: 'import', jobId: 'b1', path: file, options: { jobId: 'b1' }, cacheDir: path.join(dir, 'cache') })} });
`,
  );
  const r = spawnSync(process.execPath, [runner], { encoding: 'utf8', env: { ...process.env, NODE_PATH: path.join(APP, 'node_modules') }, timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const replies = r.stdout.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
  assert.deepEqual(replies.map((m) => m.type), ['progress', 'progress', 'progress', 'result']);
  const result = replies.at(-1).result;
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.parts.map((p) => p.color), [BOX_COLOR_HEX]);
  assert.deepEqual(result.bbox.map((v) => Math.round(v * 1000) / 1000), [0, 0, 0, 4, 3, 2]);
});
