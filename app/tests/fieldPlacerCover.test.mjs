// Unit test for field/placer.ts's label placer: a label that is never dropped (keep) and finds no free spot goes
// where it covers only marks or lines, not onto a label placed before it.  The audit's recurring "Field/Robot · tags 4"
// finding (canvas-label-hidden, canvas-label-on-line) was the vision pose's "Limelight" chip forced onto the robot's own
// label next to it.  placer.ts reads import.meta.env, so it is bundled with esbuild into a fresh OS temp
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
  const out = path.join(tmp, 'placer.mjs');
  await build({
    entryPoints: [path.join(APP, 'src/field/placer.ts')],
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

test('the line from a far label to its robot does not run through a tile letter', () => {
  const pl = new M.Placer(400, 300, { deferred: true });
  let at;
  const robot = (leaderFrom) => {
    pl.reset(400, 300);
    pl.label({ prio: 10, w: 8, h: 12, cands: [[146, 94]], keep: true, draw: () => {} }); // the letter beside the field
    pl.moving = true;
    pl.label({ prio: 100, w: 60, h: 18, keep: true, leader: [100, 100], leaderFrom, cands: [[180, 91], [180, 140]], draw: () => {}, placed: (b) => (at = b.y) });
    pl.flush();
  };
  robot(30);
  assert.equal(at, 140, 'the spot straight behind the letter would draw the line through it');
  robot(90);
  assert.equal(at, 91, 'near enough for no line: nothing to cross');
});

test('a label near its robot, which gets no line, takes no room for one from the next label', () => {
  const pl = new M.Placer(400, 300, { deferred: true });
  const next = (leaderFrom) => {
    let at;
    pl.reset(400, 300);
    pl.label({ prio: 100, w: 60, h: 18, keep: true, leader: [100, 100], leaderFrom, cands: [[180, 91]], draw: () => {} });
    pl.label({ prio: 50, w: 20, h: 12, keep: true, lineCost: 5, cands: [[130, 94], [130, 150]], draw: () => {}, placed: (b) => (at = b.y) });
    pl.flush();
    return at;
  };
  assert.equal(next(30), 150, 'the drawn line keeps its room');
  assert.equal(next(90), 94, 'no line is drawn, so the first spot is free');
});

test('a legend corner with a name under it is more crowded than one with four dots', () => {
  const pl = new M.Placer(400, 300, { deferred: true });
  pl.label({ prio: 1, w: 40, h: 14, cands: [[10, 10]], keep: true, draw: () => {} });
  for (const y of [10, 20, 30, 40]) pl.block(350, y, 3);
  pl.flush();
  assert.ok(pl.areaCost({ x: 0, y: 0, w: 80, h: 100 }) > pl.areaCost({ x: 320, y: 0, w: 80, h: 100 }));
});

test('what moves never pushes the label of what stands still, and finds its own room around it', () => {
  const pl = new M.Placer(400, 300, { deferred: true });
  const at = {};
  const spec = (name, prio, cands) => ({ prio, w: 60, h: 18, cands, key: name, keep: true, draw: () => {}, placed: (b) => (at[name] = [b.x, b.y]) });
  for (let x = 0; x <= 300; x += 5) {
    pl.reset(400, 300);
    pl.label(spec('zone', 30, [[150, 100], [150, 130]]));
    // the robot drives along the zone's name; its own label has the higher priority
    pl.moving = true;
    pl.soft(x + 30, 110, 20);
    pl.block(x + 30, 110, 3);
    pl.label(spec('robot', 100, [[x, 100], [x, 60]]));
    pl.flush();
    assert.deepEqual(at.zone, [150, 100], `robot at ${x}`);
    assert.ok(Math.abs(at.robot[0] - 150) >= 60 || at.robot[1] === 60, `the robot label is off the zone name at ${x}`);
  }
});

test('a label with a key keeps its side of the robot until that spot is taken', () => {
  const pl = new M.Placer(400, 300, { deferred: true });
  let at;
  const frame = (x, extra = () => {}) => {
    pl.reset(400, 300);
    extra();
    pl.moving = true;
    pl.label({ prio: 100, w: 60, h: 18, key: 'robot', keep: true, cands: [[x, 60], [x, 120]], draw: () => {}, placed: (b) => (at = b.y) });
    pl.flush();
  };
  frame(100);
  assert.equal(at, 60);
  const sign = () => pl.box({ x: 150, y: 55, w: 40, h: 30 });
  frame(120, sign);
  assert.equal(at, 120, 'the box takes the first spot');
  frame(20, sign);
  assert.equal(at, 120, 'and it stays below when the first spot is free again');
  frame(30, () => pl.block(40, 128, 4));
  assert.equal(at, 120, 'it drives over a small mark without jumping');
});
