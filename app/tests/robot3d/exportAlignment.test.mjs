// The export's alignment option (item 8 S16, amendment W16-e): app/shared/ipc.ts CadExportOptions.alignment, used by
// electron/cad/cadWorker.ts. Without the option the export writes alignModel's default alignment as before (the file's
// units or the size guess, its up axis, +X forward, the lowest point as the floor, the frame center at the origin); with
// it, the align step's choices (units, up axis, forward as an axis or a picked direction, the floor offset, and the
// tracking point) go into alignModel, and robot3d.json records the result. The option is checked like every value from
// the renderer: a bad one is refused in words and nothing is written. The pure parts (checkExportAlignment and
// exportAlignInput) and a whole export job (runCadJob in this process, a synthetic STL in a temp folder) are both run.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { binaryStl, cylinder } from '../fixtures/cad/makeMeshes.mjs';
import { checkExportAlignment, exportAlignInput, MAX_ALIGN_SHIFT_IN, runCadJob } from '../../electron/cad/cadWorker.ts';
import * as A from '../../shared/cad/align.ts';
import { docBBox, makeDoc, makePart } from '../../shared/cad/meshDoc.ts';
import { parseRobot3d } from '../../shared/robot3d.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8').replace(/\r\n/g, '\n');
const HELPERS = { guessUnits: A.guessUnits, resolveUpAxis: A.resolveUpAxis };

/** A long shape (two cylinders side by side) in millimeters: 700 long (x), 300 wide (y), 250 tall. */
function longShape() {
  const a = cylinder({ radius: 150, height: 250, center: [0, 0] });
  const b = cylinder({ radius: 150, height: 250, center: [400, 0] });
  const positions = new Float32Array(a.positions.length + b.positions.length);
  positions.set(a.positions, 0);
  positions.set(b.positions, a.positions.length);
  const shift = a.positions.length / 3;
  const indices = new Uint32Array(a.indices.length + b.indices.length);
  indices.set(a.indices, 0);
  indices.set(b.indices.map((i) => i + shift), a.indices.length);
  return { positions, indices };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-exportalign-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function run(request) {
  return runCadJob(request, { post: () => {} });
}

const near = (a, b, tol = 1e-6) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol);

// ------------------------------------------------------------------------------------------------ the option's check

test('checkExportAlignment: none stays none; the known choices are copied; anything else is refused in words', () => {
  assert.equal(checkExportAlignment(undefined), undefined);
  assert.equal(checkExportAlignment(null), undefined);
  const full = { units: 'mm', upAxis: 'y', forward: '-x', floorOffsetIn: 0.5, trackingOffset: { xIn: 2, yIn: -1 }, centerIn: null, extra: 'dropped' };
  assert.deepEqual(checkExportAlignment(full), { units: 'mm', upAxis: 'y', forward: '-x', floorOffsetIn: 0.5, trackingOffset: { xIn: 2, yIn: -1 }, centerIn: null });
  assert.deepEqual(checkExportAlignment({ forward: [0.6, 0.8, 0] }), { forward: [0.6, 0.8, 0] });
  assert.deepEqual(checkExportAlignment({}), {});
  const bad = [
    'mm',
    [1, 0, 0],
    { units: 'ft' },
    { upAxis: 'x' },
    { forward: 'x' },
    { forward: '+w' },
    { forward: [0, 0, 0] },
    { forward: [1, 0] },
    { forward: [1, NaN, 0] },
    { floorOffsetIn: '1' },
    { floorOffsetIn: Infinity },
    { floorOffsetIn: MAX_ALIGN_SHIFT_IN + 1 },
    { trackingOffset: { xIn: 1 } },
    { trackingOffset: 'front' },
    { centerIn: { xIn: 0, yIn: -MAX_ALIGN_SHIFT_IN - 1 } },
  ];
  for (const b of bad) assert.throws(() => checkExportAlignment(b), /^Error: The model alignment has a value Kinetic cannot use\. Set the alignment again, then save\.$/, JSON.stringify(b));
});

test('exportAlignInput: no choices is the old default; each choice given replaces its default; a picked direction brings the vertices', () => {
  const doc = makeDoc('stl', [makePart('Body', longShape().positions, longShape().indices)]);
  const bbox = docBBox(doc);
  // the old default: the file's units, else the guess against an 18 in frame; the file's up axis, else Z
  const plain = exportAlignInput(doc, undefined, HELPERS);
  assert.deepEqual(plain, { bbox, units: A.guessUnits(bbox, null, { upAxis: 'z' }).units, upAxis: 'z' });
  assert.equal(plain.units, 'mm');
  assert.deepEqual(exportAlignInput({ ...doc, units: 'in', upAxis: 'y' }, undefined, HELPERS), { bbox, units: 'in', upAxis: 'y' });

  const choice = { units: 'm', upAxis: 'y', forward: '-y', floorOffsetIn: 1.5, trackingOffset: { xIn: 3, yIn: 0 }, centerIn: { xIn: 1, yIn: 2 } };
  const withChoice = exportAlignInput(doc, choice, HELPERS);
  assert.deepEqual(withChoice, { bbox, ...choice });
  assert.equal(withChoice.positions, undefined, 'an axis turn is exact on the box');

  const picked = exportAlignInput(doc, { forward: [0.6, 0.8, 0] }, HELPERS);
  assert.equal(picked.units, 'mm', 'units and up axis keep their defaults when not chosen');
  assert.equal(picked.upAxis, 'z');
  assert.deepEqual(picked.positions, doc.parts.map((p) => p.positions), 'a picked direction measures the turned vertices');
});

// ------------------------------------------------------------------------------------------------ a whole export

test('export without the option writes the default alignment; with it, the chosen one; a bad one writes nothing', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'Long robot.stl');
  fs.writeFileSync(file, binaryStl(longShape()));
  const cacheDir = path.join(dir, 'cad-cache');
  const out = path.join(dir, 'out');
  fs.mkdirSync(out);
  const imported = await run({ type: 'import', jobId: 'i', path: file, options: { jobId: 'i' }, cacheDir });
  assert.equal(imported.status, 'ok');
  const [x0, y0, z0, x1, y1, z1] = imported.bbox; // the file's own numbers (an STL states no units)
  const bbox = { min: [x0, y0, z0], max: [x1, y1, z1] };

  // no option: as before W16-e
  const plain = await run({ type: 'export', jobId: 'e1', key: imported.key, options: { jobId: 'e1' }, destDir: out, cacheDir });
  assert.equal(plain.status, 'ok');
  const a1 = parseRobot3d(fs.readFileSync(plain.jsonPath, 'utf8')).value.alignment;
  const want1 = A.alignModel({ bbox, units: 'mm', upAxis: 'z' }).alignment;
  assert.equal(a1.units, 'mm');
  assert.equal(a1.upAxis, 'z');
  assert.deepEqual(a1.forward, [1, 0, 0]);
  assert.equal(a1.floorOffsetIn, 0);
  assert.ok(near(a1.matrix, want1.matrix), `default matrix ${a1.matrix}`);
  // the frame center at the origin, the lowest point on the floor
  const box1 = A.alignedBBox(a1, bbox);
  assert.ok(Math.abs(box1.min[0] + box1.max[0]) < 1e-6 && Math.abs(box1.min[1] + box1.max[1]) < 1e-6 && Math.abs(box1.min[2]) < 1e-6);

  // the align step's choices: forward along the model's -y, the floor 0.5 in up, the tracking point 2 in forward
  const choice = { units: 'mm', upAxis: 'z', forward: '-y', floorOffsetIn: 0.5, trackingOffset: { xIn: 2, yIn: -1 } };
  const chosen = await run({ type: 'export', jobId: 'e2', key: imported.key, options: { jobId: 'e2', alignment: choice }, destDir: out, cacheDir });
  const a2 = parseRobot3d(fs.readFileSync(chosen.jsonPath, 'utf8')).value.alignment;
  const want2 = A.alignModel({ bbox, ...choice });
  assert.deepEqual(a2.forward, [0, -1, 0]);
  assert.equal(a2.floorOffsetIn, 0.5);
  assert.ok(near(a2.matrix, want2.alignment.matrix), `chosen matrix ${a2.matrix}`);
  const box2 = A.alignedBBox(a2, bbox);
  // turned a quarter: 300 mm long (x) and 700 mm wide (y); the frame center at -trackingOffset; the floor 0.5 in up
  assert.ok(Math.abs(box2.max[0] - box2.min[0] - 300 / 25.4) < 1e-4 && Math.abs(box2.max[1] - box2.min[1] - 700 / 25.4) < 1e-4);
  assert.ok(Math.abs((box2.min[0] + box2.max[0]) / 2 + 2) < 1e-6 && Math.abs((box2.min[1] + box2.max[1]) / 2 - 1) < 1e-6);
  assert.ok(Math.abs(box2.min[2] + 0.5) < 1e-6);

  // other units: the GLB's meters follow them (the sidecar records the units the GLB was written for)
  const inches = await run({ type: 'export', jobId: 'e3', key: imported.key, options: { jobId: 'e3', alignment: { units: 'in' } }, destDir: out, cacheDir });
  const a3 = parseRobot3d(fs.readFileSync(inches.jsonPath, 'utf8')).value.alignment;
  assert.equal(a3.units, 'in');
  assert.ok(near(a3.matrix, A.alignModel({ bbox, units: 'in', upAxis: 'z' }).alignment.matrix));
  assert.notEqual(inches.bytes, 0);

  // a picked face: the exact box from the vertices
  const face = { forward: [0.6, 0.8, 0] };
  const picked = await run({ type: 'export', jobId: 'e4', key: imported.key, options: { jobId: 'e4', alignment: face }, destDir: out, cacheDir });
  const a4 = parseRobot3d(fs.readFileSync(picked.jsonPath, 'utf8')).value.alignment;
  assert.ok(near(a4.forward, [0.6, 0.8, 0]));
  assert.ok(Math.abs(A.transformPositionsBBox(a4.matrix, [longShape().positions]).min[2]) < 1e-6, 'the lowest vertex is on the floor');

  // a bad option: refused before anything is written
  const before = fs.readFileSync(picked.jsonPath, 'utf8');
  await assert.rejects(
    run({ type: 'export', jobId: 'e5', key: imported.key, options: { jobId: 'e5', alignment: { forward: 'sideways' } }, destDir: out, cacheDir }),
    /The model alignment has a value Kinetic cannot use/,
  );
  assert.equal(fs.readFileSync(picked.jsonPath, 'utf8'), before);
});

// ------------------------------------------------------------------------------------------------ the contract

test('ipc.ts: CadExportOptions has the optional alignment, typed with align.ts AlignInput, in the cad block', () => {
  const src = read('shared/ipc.ts');
  const opts = src.slice(src.indexOf('export interface CadExportOptions {'), src.indexOf('export interface CadExportResult {'));
  assert.match(opts, /\n {2}alignment\?: CadExportAlignment;\n/);
  assert.match(opts, /export type CadExportAlignment = Partial<Pick<import\('\.\/cad\/align'\)\.AlignInput, 'units' \| 'upAxis'>> &/);
  const worker = read('electron/cad/cadWorker.ts');
  assert.match(worker, /const alignChoice = checkExportAlignment\(exportOptions\.alignment\);/);
  assert.match(worker, /alignModel\(exportAlignInput\(raw, alignChoice, \{ guessUnits, resolveUpAxis \}\)\)/);
  assert.doesNotMatch(worker, /^import \{[^}]*\} from '\.\.\/\.\.\/shared\/cad\/align\.ts';$/m, 'align.ts still loads only for an export');
});
