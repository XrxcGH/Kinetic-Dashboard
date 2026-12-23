// 1.9.9 UI audit (run 50623321401): on Autos & Field at 3840x2160, a robot footprint at the field's edge ran through
// the tile letter "C" in its band under the field.  A tile label in its band is placed before the other layers and
// painted at the placer's flush, over them, with a halo in the stage color; the halo keeps a line off the glyphs, but
// the line still ran under the letter.  Now a band label that a registered line or footprint (Placer.runsUnder) runs
// under goes on a chip in the stage color (P.bg2), like a crossed label on the field goes on a --panel chip.  A band
// label with nothing under it keeps the halo only.  The field's files import extensionless modules, so they are
// bundled with esbuild into a fresh OS temp folder first (as tests/fieldPlacerCover.test.mjs does); nothing is written inside the
// repository.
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-tileband-'));
  const out = path.join(tmp, 'field.mjs');
  await build({
    stdin: { contents: ['fieldView', 'placer', 'fieldDraw'].map((f) => `export * from './${f}';`).join('\n'), resolveDir: path.join(APP, 'src/field'), loader: 'ts' },
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: out,
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env': '{"DEV":false,"PROD":true}' },
    logLevel: 'error',
  });
  // browser-only modules touch window and document at load; inert stand-ins are enough for drawing into a recorder
  const inert = () => new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : inert()), apply: () => inert(), set: () => true });
  globalThis.window ??= globalThis;
  globalThis.document ??= inert();
  globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => '' }); // the label font (lib/canvas.ts uiFont)
  M = await import(pathToFileURL(out).href);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const W = 640;
const BG2 = '#010203';
/** The palette: every color a distinct hex, the stage color BG2. */
const P = new Proxy({}, { get: (_t, k) => (k === 'radius' ? 8 : k === 'bg2' ? BG2 : '#808080') });

/** A 2D context that records fills (with their style and last rounded rect) and text, in order. */
function recorder() {
  const log = [];
  let rr = null;
  const ctx = {
    canvas: { width: W, height: W },
    font: '600 11px sans-serif',
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
    lineJoin: 'miter',
    lineCap: 'butt',
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    measureText: (t) => ({ width: 7 * t.length, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 7 * t.length, fontBoundingBoxAscent: 9, fontBoundingBoxDescent: 3 }),
    roundRect: (x, y, w, h) => (rr = { x, y, w, h }),
    beginPath: () => (rr = null),
    fill: () => log.push({ op: 'fill', style: ctx.fillStyle, rect: rr }),
    fillText: (text, x, y) => log.push({ op: 'text', text, x, y }),
    setLineDash: () => {},
  };
  return {
    log,
    ctx: new Proxy(ctx, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => ((t[k] = v), true) }),
  };
}

/** Draws the field with tile bands into a fresh recorder; `layers(placer, v)` registers what later layers draw. */
function frame(layers) {
  const v = M.makeView(W, W, 144, 0, false, 10, M.FIELD_TILE_BAND);
  assert.ok(v.tileBand, 'the view has tile bands');
  const pl = new M.Placer(W, W, { deferred: true });
  const { ctx, log } = recorder();
  M.drawField(ctx, v, 6, P, 'pedro', pl);
  layers?.(pl, v);
  pl.flush();
  return log;
}

/** The fill drawn right before the tile letter `text` (its chip), or null. */
function chipOf(log, text) {
  const i = log.findIndex((e) => e.op === 'text' && e.text === text);
  assert.ok(i >= 0, `"${text}" is drawn`);
  const prev = log[i - 1];
  return prev && prev.op === 'fill' && prev.rect ? prev : null;
}

test('Placer.runsUnder: a registered line through the box or a footprint reaching it, not one beside it', () => {
  const pl = new M.Placer(200, 200, { deferred: true });
  const box = { x: 50, y: 50, w: 20, h: 14 };
  assert.equal(pl.runsUnder(box), false, 'nothing registered');
  pl.line(0, 40, 200, 40, 1);
  assert.equal(pl.runsUnder(box), false, 'a line above the box');
  pl.line(0, 57, 200, 58, 1);
  assert.equal(pl.runsUnder(box), true, 'a line through it');
  const pl2 = new M.Placer(200, 200, { deferred: true });
  pl2.soft(60, 100, 30, 5);
  assert.equal(pl2.runsUnder(box), false, 'a footprint that stops short');
  pl2.soft(60, 90, 30, 5);
  assert.equal(pl2.runsUnder(box), true, 'a footprint that reaches in');
});

test('a band tile letter with nothing under it keeps its halo and no chip', () => {
  const log = frame();
  for (const t of ['A', 'C', '1', '3']) assert.equal(chipOf(log, t), null, `"${t}" has no chip`);
});

test('a band tile letter that a later line runs under goes on a chip in the stage color', () => {
  const plain = frame();
  const c = plain.find((e) => e.op === 'text' && e.text === 'C');
  // a nearly flat line through the letter, like the robot side in the audit's flagged frame
  const log = frame((pl) => pl.line(c.x - 60, c.y - 4, c.x + 70, c.y - 3, 1));
  const chip = chipOf(log, 'C');
  assert.ok(chip, '"C" is on a chip');
  assert.match(chip.style, /^rgba\(1, ?2, ?3, ?0\.92\)$/, 'the chip is the stage color (P.bg2), opaque enough to hide the line');
  assert.ok(chip.rect.x <= c.x && chip.rect.y <= c.y - 9 && chip.rect.y + chip.rect.h >= c.y, 'the chip covers the letter');
  // the other letters stay as they were
  assert.equal(chipOf(log, 'A'), null);
  assert.equal(chipOf(log, 'F'), null);
});

test('a robot footprint reaching into the band puts the letter under it on a chip', () => {
  const plain = frame();
  const c = plain.find((e) => e.op === 'text' && e.text === 'C');
  const log = frame((pl) => pl.soft(c.x + 3, c.y - 30, 32, 5));
  assert.ok(chipOf(log, 'C'), '"C" is on a chip');
  assert.equal(chipOf(log, 'F'), null);
});
