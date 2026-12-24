// The label rules of the field drawing: steps at one place share one badge (field/routeDraw.ts), and the legend gets
// its room beside the field, not on it (field/fieldView.ts). The modules are bundled with esbuild into a fresh OS temp
// folder, as in fieldPlacerCover.test.mjs.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let R;
let V;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-labels-'));
  await build({
    entryPoints: { route: path.join(APP, 'src/field/routeDraw.ts'), view: path.join(APP, 'src/field/fieldView.ts') },
    bundle: true,
    format: 'esm',
    platform: 'node',
    outdir: tmp,
    outExtension: { '.js': '.mjs' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env': '{"DEV":false,"PROD":true}' },
    logLevel: 'error',
  });
  const inert = () => new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : inert()), apply: () => inert(), set: () => true });
  globalThis.window ??= globalThis;
  globalThis.document ??= inert();
  R = await import(pathToFileURL(path.join(tmp, 'route.mjs')).href);
  V = await import(pathToFileURL(path.join(tmp, 'view.mjs')).href);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const step = (number, kind = 'score') => ({ number, kind });

test('steps at one place share one badge with their numbers in order', () => {
  const items = [2, 5, 9].map((n) => ({ x: 100 + n / 10, y: 50, step: step(n) }));
  const groups = R.byPlace([...items, { x: 160, y: 50, step: step(3) }]);
  assert.deepEqual(groups.map((g) => g.map((i) => i.step.number)), [[2, 5, 9], [3]]);
  assert.equal(R.badgeText(groups[0].map((i) => i.step)), '2, 5, 9');
  assert.equal(R.badgeText([step(1, 'start')]), 'S');
  assert.equal(R.badgeText([2, 5, 9, 12, 15].map((n) => step(n))), '2, 5, 9, 12…', 'a crowded place stays readable');
});

test('the field moves aside for the legend when there is room, and stays when there is none', () => {
  const v = V.makeView(560, 390, 144, 0, false, 10);
  const free = (u) => 560 - (V.fieldRect(u).x + V.fieldRect(u).w);
  const moved = V.legendAside(v, 560);
  assert.ok(free(moved) >= 118, `${free(moved)} px beside the field`);
  assert.ok(V.fieldRect(moved).x >= 10, 'the field stays inside');
  const tight = V.makeView(400, 400, 144, 0, false, 10);
  assert.equal(V.fieldRect(V.legendAside(tight, 400)).x, V.fieldRect(tight).x);
});
