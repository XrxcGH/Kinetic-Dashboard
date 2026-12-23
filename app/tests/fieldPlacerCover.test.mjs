// Unit test for field/fieldView.ts's label placer: a label that is never dropped (keep) and finds no free spot goes
// where it covers only marks or lines, not onto a label placed before it.  The audit's recurring "Field/Robot · tags 4"
// finding (canvas-label-hidden, canvas-label-on-line) was the vision pose's "Limelight" chip forced onto the robot's own
// label next to it.  fieldView.ts imports extensionless modules, so it is bundled with esbuild into a fresh OS temp
// folder first (as the camera overlay test does); nothing is written inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-placer-'));
  const out = path.join(tmp, 'fieldView.mjs');
  await build({
    entryPoints: [path.join(APP, 'src/field/fieldView.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: out,
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env': '{"DEV":false,"PROD":true}' },
    logLevel: 'error',
  });
  // The bundle pulls in browser-only modules that touch window and document at load (the desktop bridge, the UI
  // scale); the placer itself uses neither, so inert stand-ins are enough here.
  const inert = () => new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : inert()), apply: () => inert(), set: () => true });
  globalThis.window ??= globalThis;
  globalThis.document ??= inert();
  M = await import(pathToFileURL(out).href);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('a kept label with no free spot covers a dot before it covers a label placed before it', () => {
  const pl = new M.Placer(400, 300, { deferred: true });
  const boxes = {};
  const spec = (name, prio, cands) => ({ prio, w: 100, h: 18, cands, keep: true, draw: () => {}, placed: (b) => (boxes[name] = b) });
  // the robot's label first (priority 100), then the vision pose's (80) with two spots: on the robot label, or on a dot
  pl.block(260, 59, 3);
  pl.label(spec('robot', 100, [[100, 50]]));
  pl.label(spec('vision', 80, [[150, 52], [200, 50]]));
  pl.flush();
  assert.deepEqual([boxes.robot.x, boxes.robot.y], [100, 50]);
  assert.deepEqual([boxes.vision.x, boxes.vision.y], [200, 50], 'on the dot, not on the robot label');
  assert.ok(!overlap(boxes.robot, boxes.vision));
});

test('with only spots that cover labels, a kept label is still shown (the least crowded one)', () => {
  const pl = new M.Placer(400, 300, { deferred: true });
  const boxes = {};
  const spec = (name, prio, cands) => ({ prio, w: 100, h: 18, cands, keep: true, draw: () => {}, placed: (b) => (boxes[name] = b) });
  pl.label(spec('a', 100, [[100, 50]]));
  pl.label(spec('b', 100, [[100, 100]]));
  pl.label(spec('c', 80, [[100, 60], [100, 105]]));
  pl.flush();
  assert.ok(boxes.c, 'never dropped');
});

test('a legend corner with a name under it is more crowded than one with four dots', () => {
  const pl = new M.Placer(400, 300, { deferred: true });
  pl.label({ prio: 1, w: 40, h: 14, cands: [[10, 10]], keep: true, draw: () => {} });
  for (const y of [10, 20, 30, 40]) pl.block(350, y, 3);
  pl.flush();
  assert.ok(pl.areaCost({ x: 0, y: 0, w: 80, h: 100 }) > pl.areaCost({ x: 320, y: 0, w: 80, h: 100 }));
});
