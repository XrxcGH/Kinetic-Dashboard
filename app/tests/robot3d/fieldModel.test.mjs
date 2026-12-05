// The 3D field model (item 8 S4; ROBOT3D-SPEC §3, §3c; plan C6, C7): every 3D footprint equals its 2D op within 0.01 in,
// wall and HIVE heights, sticker plate centers and tag poses, the field's half-turn symmetry (red1 maps to blue2), the
// official-CAD-to-Pedro map, the 'ftc' frame, and a plain field with no structures.
// Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BIOBUZZ_2026 } from '../../src/field/presets/biobuzz2026.ts';
import { BIOBUZZ_2026_3D } from '../../src/field/presets/biobuzz2026.3d.ts';
import { FIELD_PRESETS } from '../../src/field/presets/index.ts';
import {
  fieldScene3d, field3dPreset, officialCadToPedro, officialCadDirToPedro, primitiveToFrame, stickerTags, stickerRightAxis,
  PLAIN_FIELD_SIZE_IN,
} from '../../src/field/3d/fieldModel.ts';

const TOL = 0.01 + 1e-9;
const S = 141.348;
const RED = '#c8553d';
const BLUE = '#4a78b5';
const HIVE = '#8a8378';
const FLOWER = '#b89a2e';

const scene = fieldScene3d('biobuzz-2026');
const byId = new Map(scene.primitives.map((p) => [p.id, p]));
const prim = (id) => {
  const p = byId.get(id);
  assert.ok(p, `primitive ${id} exists`);
  return p;
};
const near = (a, b, tol = TOL, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
const nearVec = (a, b, tol = TOL, msg = '') => a.forEach((v, i) => near(v, b[i], tol, `${msg}[${i}]`));

/** The xy bounds of a 2D op: [x0, y0, x1, y1]. */
function bounds2d(op) {
  if (op.op === 'rect') return [op.x, op.y, op.x + op.w, op.y + op.h];
  if (op.op === 'circle') return [op.x - op.r, op.y - op.r, op.x + op.r, op.y + op.r];
  const xs = op.pts.filter((_, i) => i % 2 === 0);
  const ys = op.pts.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
/** The xy footprint of a 3D primitive: [x0, y0, x1, y1]. */
function footprint(p) {
  if (p.kind === 'box') return [p.min[0], p.min[1], p.max[0], p.max[1]];
  if (p.kind === 'cylinder') return [p.base[0] - p.r, p.base[1] - p.r, p.base[0] + p.r, p.base[1] + p.r];
  if (p.kind === 'plate' && p.normal[2] === 1) {
    const ax = p.widthAxis[0] === 1;
    const hx = (ax ? p.widthIn : p.heightIn) / 2;
    const hy = (ax ? p.heightIn : p.widthIn) / 2;
    return [p.center[0] - hx, p.center[1] - hy, p.center[0] + hx, p.center[1] + hy];
  }
  throw new Error(`no footprint for ${p.id}`);
}
/** The 2D op of a kind and color (and optional filter) whose bounds are closest to `fp`; returns the worst edge error. */
function closestOp(fp, kind, color, filter = () => true, edges = [0, 1, 2, 3]) {
  const ops = BIOBUZZ_2026.ops.filter((o) => o.op === kind && o.color === color && filter(o));
  assert.ok(ops.length > 0, `2D ops of kind ${kind} and color ${color}`);
  let best = { err: Infinity, op: null };
  for (const op of ops) {
    const b = bounds2d(op);
    const err = Math.max(...edges.map((i) => Math.abs(b[i] - fp[i])));
    if (err < best.err) best = { err, op };
  }
  return best;
}

test('the 3D preset belongs to a 2D preset, and the scene has its size and tiles', () => {
  assert.ok(FIELD_PRESETS.some((p) => p.id === BIOBUZZ_2026_3D.presetId));
  assert.equal(field3dPreset('biobuzz-2026'), BIOBUZZ_2026_3D);
  assert.equal(field3dPreset(undefined), BIOBUZZ_2026_3D, 'undefined means the current season field');
  assert.equal(field3dPreset('plain'), undefined);
  assert.equal(scene.presetId, 'biobuzz-2026');
  near(scene.size, BIOBUZZ_2026.size, TOL, 'field size');
  assert.equal(scene.tiles, BIOBUZZ_2026.tiles);
  assert.equal(fieldScene3d(undefined).presetId, 'biobuzz-2026');
});

test('every primitive has a unique id, a citation, and a known kind', () => {
  const ids = scene.primitives.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  for (const p of scene.primitives) {
    assert.ok(['box', 'prism', 'cylinder', 'plate', 'tag'].includes(p.kind), p.id);
    assert.ok(typeof p.source === 'string' && p.source.length > 0, `${p.id} cites its source`);
    if (p.kind === 'box') for (let i = 0; i < 3; i++) assert.ok(p.min[i] < p.max[i], `${p.id} min < max on axis ${i}`);
  }
});

test('HIVE cell footprints equal the 2D cells within 0.01 in (blue x: the 2D drawing is 0.13 in narrower)', () => {
  const upRect = (o) => typeof o.fill === 'string' && o.fill.endsWith('0.28)');
  const downLine = (o) => o.dash === true;
  const red1 = closestOp(footprint(prim('cell.red1')), 'rect', RED, upRect);
  assert.ok(red1.err <= TOL, `red1 ${red1.err}`);
  const red2 = closestOp(footprint(prim('cell.red2')), 'line', RED, downLine);
  assert.ok(red2.err <= TOL, `red2 ${red2.err}`);
  // y edges within 0.01. x edges: verified.md "Cell widths: red 21.061, blue 21.191 (blue is 0.13 wider)", while the 2D
  // drawing uses 21.06 for both, so blue x differs by up to 0.074. The 3D model follows the CAD; the 2D file is not
  // changed here (plan C7). Drop this allowance when the 2D preset takes the measured blue width.
  const BLUE_X_ALLOWANCE = 0.08;
  const blue1y = closestOp(footprint(prim('cell.blue1')), 'line', BLUE, downLine, [1, 3]);
  assert.ok(blue1y.err <= TOL, `blue1 y ${blue1y.err}`);
  const blue1x = closestOp(footprint(prim('cell.blue1')), 'line', BLUE, downLine, [0, 2]);
  assert.ok(blue1x.err <= BLUE_X_ALLOWANCE, `blue1 x ${blue1x.err}`);
  const blue2y = closestOp(footprint(prim('cell.blue2')), 'rect', BLUE, upRect, [1, 3]);
  assert.ok(blue2y.err <= TOL, `blue2 y ${blue2y.err}`);
  const blue2x = closestOp(footprint(prim('cell.blue2')), 'rect', BLUE, upRect, [0, 2]);
  assert.ok(blue2x.err <= BLUE_X_ALLOWANCE, `blue2 x ${blue2x.err}`);
});

test('HIVE foot bars equal the 2D foot bars, and together the 2D HIVE outline', () => {
  for (const id of ['hive.foot.red', 'hive.foot.blue']) {
    const m = closestOp(footprint(prim(id)), 'poly', HIVE);
    assert.ok(m.err <= TOL, `${id} ${m.err}`);
  }
  const a = footprint(prim('hive.foot.red'));
  const b = footprint(prim('hive.foot.blue'));
  const union = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  const outline = closestOp(union, 'rect', HIVE);
  assert.ok(outline.err <= TOL, `HIVE outline ${outline.err}`);
});

test('flower pipe stacks sit on the 2D flower circles', () => {
  const flowers = scene.primitives.filter((p) => p.part === 'flower');
  assert.equal(flowers.length, 4);
  for (const f of flowers) {
    const m = closestOp(footprint(f), 'circle', FLOWER);
    assert.ok(m.err <= TOL, `${f.id} ${m.err}`);
    near(f.r, m.op.r, TOL, `${f.id} radius`);
  }
});

test('GARDEN and LOADING ZONE tape equal the 2D zones within 0.01 in', () => {
  const gardenFill = (o) => typeof o.fill === 'string' && o.fill.endsWith('0.35)');
  near(closestOp(footprint(prim('tape.garden.red')), 'rect', RED, gardenFill).err, 0, TOL, 'red garden');
  near(closestOp(footprint(prim('tape.garden.blue')), 'rect', BLUE, gardenFill).err, 0, TOL, 'blue garden');
  // The 2D LOADING ZONE runs to the wall, so its wall-side edge is not tape; compare the three taped edges.
  const loadFill = (o) => typeof o.fill === 'string' && o.fill.endsWith('0.12)');
  const outer = (ids) => {
    const fps = ids.map((id) => footprint(prim(id)));
    return [Math.min(...fps.map((f) => f[0])), Math.min(...fps.map((f) => f[1])), Math.max(...fps.map((f) => f[2])), Math.max(...fps.map((f) => f[3]))];
  };
  const red = outer(['tape.loading.red.near', 'tape.loading.red.side', 'tape.loading.red.far']);
  assert.ok(closestOp(red, 'rect', RED, loadFill, [1, 2, 3]).err <= TOL, 'red loading zone');
  const blue = outer(['tape.loading.blue.near', 'tape.loading.blue.side', 'tape.loading.blue.far']);
  assert.ok(closestOp(blue, 'rect', BLUE, loadFill, [0, 1, 3]).err <= TOL, 'blue loading zone');
  for (const p of scene.primitives.filter((x) => x.part === 'tape')) assert.ok(p.heightIn === 1 || p.heightIn === 2, `${p.id} is 1 or 2 in wide`);
});

test('tile seams equal the 2D seam lines within 0.01 in', () => {
  const lines = BIOBUZZ_2026.ops.filter((o) => o.op === 'line' && o.color === 'rgba(122,117,108,0.45)');
  const xs = [...new Set(lines.filter((o) => o.pts[0] === o.pts[2]).map((o) => o.pts[0]))].sort((a, b) => a - b);
  assert.equal(scene.tileSeams.length, xs.length);
  scene.tileSeams.forEach((s, i) => near(s, xs[i], TOL, `seam ${i}`));
  const tiles = prim('tiles');
  near(tiles.max[2], 0, TOL, 'tile top');
  near(tiles.min[2], -0.589, TOL, 'tile bottom');
});

test('wall heights and the perimeter edge', () => {
  near(prim('wall.red.panel').min[2], 0.09, TOL, 'polycarbonate bottom');
  near(prim('wall.red.panel').max[2], 10.965, TOL, 'polycarbonate top');
  near(prim('wall.blue.topRail').max[2], 11.644, TOL, 'top rail');
  near(prim('wall.audience.bottomRail').min[2], -0.589, TOL, 'floor');
  near(prim('wall.red.panel').max[0], 0, TOL, 'red polycarbonate face');
  near(prim('wall.blue.panel').min[0], S, TOL, 'blue polycarbonate face');
  near(prim('wall.red.bottomRail').max[0], 0.089, TOL, 'red rail face');
  near(prim('wall.far.topRail').min[1], S - 0.089, TOL, 'far rail face');
  near(prim('wall.red.panel').min[0], -1.08, TOL, 'outer edge');
  near(prim('wall.far.panel').max[1], 142.428, TOL, 'outer edge far');
  assert.equal(scene.primitives.filter((p) => p.part === 'wall').length, 12);
});

test('HIVE heights: foot bars, top bar, and cells in their match-start state', () => {
  near(prim('hive.foot.red').max[2], 2.148, TOL, 'foot bar top');
  near(prim('hive.topBar').min[2], 40.95, TOL, 'top bar bottom');
  near(prim('hive.topBar').max[2], 41.95, TOL, 'top bar top');
  for (const id of ['red1', 'blue2']) {
    const c = prim(`cell.${id}`);
    assert.equal(c.state, 'up', id);
    near(c.min[2], 43.955, TOL, `${id} bottom`);
    near(c.max[2], 66.012, TOL, `${id} top`);
  }
  for (const id of ['red2', 'blue1']) {
    const c = prim(`cell.${id}`);
    assert.equal(c.state, 'down', id);
    near(c.min[2], 30.652, TOL, `${id} bottom`);
    near(c.max[2], 50.564, TOL, `${id} top`);
  }
  assert.deepEqual(prim('cell.red1').tagIds, [34, 35, 36, 37]);
  assert.deepEqual(prim('cell.red2').tagIds, [30, 31, 32, 33]);
  assert.deepEqual(prim('cell.blue1').tagIds, [38, 39, 40, 41]);
  assert.deepEqual(prim('cell.blue2').tagIds, [42, 43, 44, 45]);
  for (const a of BIOBUZZ_2026_3D.hive.axles) near(a.at[2], 43.95, TOL, `${a.alliance} axle`);
  for (const f of scene.primitives.filter((p) => p.part === 'flower')) {
    near(f.base[2], 4.254, TOL, `${f.id} bottom`);
    near(f.base[2] + f.length, 21.254, TOL, `${f.id} top`);
  }
});

test('sticker plates: centers, normals, and 17 x 5 in', () => {
  const want = {
    red1: { c: [57.932, 57.787, 49.666], n: [0, -0.5, -0.866] },
    red2: { c: [57.932, 82.068, 35.647], n: [0, -0.5, -0.866] },
    blue1: { c: [83.432, 59.28, 35.647], n: [0, 0.5, -0.866] },
    blue2: { c: [83.432, 83.561, 49.666], n: [0, 0.5, -0.866] },
  };
  const plates = scene.primitives.filter((p) => p.part === 'plate');
  assert.equal(plates.length, 4);
  for (const [id, w] of Object.entries(want)) {
    const p = prim(`plate.${id}`);
    nearVec(p.center, w.c, TOL, `${id} center`);
    nearVec(p.normal, w.n, 1e-3, `${id} normal`);
    near(Math.hypot(...p.normal), 1, 1e-9, `${id} normal is a unit vector`);
    assert.equal(p.widthIn, 17);
    assert.equal(p.heightIn, 5);
    // The plate sits inside its cell's box (verified.md: "Each plate lies inside the box of the cell").
    const c = prim(`cell.${id}`);
    for (let i = 0; i < 3; i++) assert.ok(p.center[i] >= c.min[i] && p.center[i] <= c.max[i], `${id} plate inside its cell (axis ${i})`);
  }
});

test('tags: four per sticker at the SDK offsets, left to right facing the opening, with the order note', () => {
  const tags = scene.primitives.filter((p) => p.kind === 'tag');
  assert.equal(tags.length, 16);
  assert.deepEqual(tags.map((t) => t.tagId).sort((a, b) => a - b), Array.from({ length: 16 }, (_, i) => 30 + i));
  for (const t of tags) {
    assert.equal(t.note, 'The tag order on the sticker has not been checked on a real field yet');
    assert.equal(t.sizeIn, 3.25);
  }
  // The axis follows the opening, so an UP and a DOWN opening on the same side give the same axis: +x facing an
  // audience-side opening, -x facing a far-side one. The sticker normal is not used:
  // red2's DOWN sticker faces the audience like red1's, yet its ids must not flip with the see-saw.
  const r6 = (v) => v.map((x) => Math.round(x * 1e6) / 1e6);
  assert.deepEqual(r6(stickerRightAxis([0, -0.866, 0.5])), [1, 0, 0], 'audience opening, UP');
  assert.deepEqual(r6(stickerRightAxis([0, -0.866, -0.5])), [1, 0, 0], 'audience opening, DOWN');
  assert.deepEqual(r6(stickerRightAxis([0, 0.866, 0.5])), [-1, 0, 0], 'far opening, UP');
  assert.deepEqual(r6(stickerRightAxis([0, 0.866, -0.5])), [-1, 0, 0], 'far opening, DOWN');
  const want = {
    red1: { x: 57.932, sign: 1, c: [57.787, 49.666], first: 34 },
    red2: { x: 57.932, sign: -1, c: [82.068, 35.647], first: 30 },
    blue1: { x: 83.432, sign: 1, c: [59.28, 35.647], first: 38 },
    blue2: { x: 83.432, sign: -1, c: [83.561, 49.666], first: 42 },
  };
  for (const [cell, w] of Object.entries(want)) {
    const ts = stickerTags(BIOBUZZ_2026_3D, cell);
    assert.deepEqual(ts.map((t) => t.tagId), [0, 1, 2, 3].map((i) => w.first + i), `${cell} ids`);
    [-6.5, -2.75, 2.75, 6.5].forEach((dx, i) => nearVec(ts[i].center, [w.x + w.sign * dx, ...w.c], TOL, `tag ${w.first + i}`));
    nearVec(prim(`plate.${cell}`).widthAxis, [w.sign, 0, 0], 1e-9, `${cell} plate width axis`);
  }
  // Every tag lies on its sticker (within half the sticker width along it, and on its plane).
  for (const t of tags) {
    const plate = prim(`plate.${t.cell}`);
    const d = t.center.map((v, i) => v - plate.center[i]);
    near(d[0] * plate.normal[0] + d[1] * plate.normal[1] + d[2] * plate.normal[2], 0, 1e-9, `${t.id} on the plate plane`);
    assert.ok(Math.hypot(...d) + t.sizeIn / 2 <= plate.widthIn / 2 + 1e-9, `${t.id} within the sticker`);
  }
  assert.deepEqual(stickerTags(BIOBUZZ_2026_3D, 'nope'), []);
});

test('the half turn about the field center maps red1 to blue2 and red2 to blue1', () => {
  const turn = ([x, y, z]) => [S - x, S - y, z];
  const turnDir = ([x, y, z]) => [-x, -y, z];
  for (const [r, b] of [['red1', 'blue2'], ['red2', 'blue1']]) {
    const rc = prim(`cell.${r}`);
    const bc = prim(`cell.${b}`);
    assert.equal(rc.state, bc.state, `${r} and ${b} share a state`);
    // y and z match within 0.01; x within 0.1 (blue cells are 0.13 in wider, and the HIVE sits 0.007 in off center).
    const rmin = turn(rc.max);
    const rmax = turn(rc.min);
    near(rmin[1], bc.min[1], TOL, `${r}->${b} y0`);
    near(rmax[1], bc.max[1], TOL, `${r}->${b} y1`);
    near(rc.min[2], bc.min[2], TOL, `${r}->${b} z0`);
    near(rc.max[2], bc.max[2], TOL, `${r}->${b} z1`);
    near(rmin[0], bc.min[0], 0.1, `${r}->${b} x0`);
    near(rmax[0], bc.max[0], 0.1, `${r}->${b} x1`);
    // Plates: centers within 0.02 (the HIVE's 0.007 in offset doubles under the turn), normals exactly turned.
    nearVec(turn(prim(`plate.${r}`).center), prim(`plate.${b}`).center, 0.02, `${r}->${b} plate`);
    nearVec(turnDir(prim(`plate.${r}`).normal), prim(`plate.${b}`).normal, 1e-9, `${r}->${b} normal`);
    // Tags map in order (the "left to right facing the opening" rule is turn-symmetric).
    const rt = stickerTags(BIOBUZZ_2026_3D, r);
    const bt = stickerTags(BIOBUZZ_2026_3D, b);
    rt.forEach((t, i) => nearVec(turn(t.center), bt[i].center, 0.02, `tag ${t.tagId}->${bt[i].tagId}`));
  }
  // Opening centroids: red1 -> blue2 measured; blue1 is derived from red2 by the same turn.
  const cells = Object.fromEntries(BIOBUZZ_2026_3D.cells.map((c) => [c.id, c]));
  const off = (c) => c.openingCentroid.map((v, i) => v - c.plate.center[i]);
  nearVec(turnDir(off(cells.red1)), off(cells.blue2), 0.01, 'red1->blue2 centroid offset');
  nearVec(turnDir(off(cells.red2)), off(cells.blue1), 1e-9, 'red2->blue1 centroid offset');
  // Flowers map onto flowers (verified.md: (2.632, 47.282) -> (138.716, 94.066)).
  const flowers = scene.primitives.filter((p) => p.part === 'flower');
  for (const f of flowers) {
    const t = turn(f.base);
    assert.ok(flowers.some((g) => Math.abs(g.base[0] - t[0]) <= TOL && Math.abs(g.base[1] - t[1]) <= TOL), `${f.id} has a turned twin`);
  }
});

test('official CAD to Pedro (frame.md): plate centers and directions', () => {
  nearVec(officialCadToPedro(BIOBUZZ_2026_3D, [-12.742, 49.666, 12.887]), prim('plate.red1').center, TOL, 'red1 plate');
  nearVec(officialCadToPedro(BIOBUZZ_2026_3D, [12.758, 49.666, -12.887]), prim('plate.blue2').center, TOL, 'blue2 plate');
  nearVec(officialCadDirToPedro([0, 1, 0]), [0, 0, 1], 0, 'CAD up is Pedro up');
  nearVec(officialCadDirToPedro([0, 0, 1]), [0, -1, 0], 0, 'CAD toward the audience is Pedro -y');
  const cad = BIOBUZZ_2026_3D.officialCad;
  assert.equal(cad.downloadUrl, 'https://ftc-resources.firstinspires.org/ftc/field/field-cad-step');
  assert.equal(cad.halfSize * 2, S);
});

test("the 'ftc' frame: a quarter turn about the center, z unchanged", () => {
  const ftc = fieldScene3d('biobuzz-2026', 'ftc');
  assert.equal(ftc.frame, 'ftc');
  assert.equal(ftc.primitives.length, scene.primitives.length);
  const f = new Map(ftc.primitives.map((p) => [p.id, p]));
  // In the FTC frame the red1 plate is at (Z_cad, X_cad) of the CAD frame: (12.887, -12.742).
  nearVec(f.get('plate.red1').center, [12.887, -12.742, 49.666], TOL, 'red1 plate (ftc)');
  nearVec(f.get('plate.red1').normal, [0.5, 0, -0.866], 1e-3, 'red1 normal (ftc)');
  const c = f.get('cell.red1');
  for (let i = 0; i < 3; i++) assert.ok(c.min[i] < c.max[i], `ftc box min < max on axis ${i}`);
  near(c.max[0] - c.min[0], 69.052 - 50.61, TOL, 'cell depth becomes its ftc x extent');
  ftc.tileSeams.forEach((s, i) => near(s, scene.tileSeams[i] - S / 2, TOL, `ftc seam ${i}`));
  const prism = { kind: 'prism', id: 'p', part: 'hive', material: 'structure', alliance: null, source: 'test', points: [[0, 0], [S, 0], [S, S]], z0: 0, z1: 1 };
  assert.deepEqual(primitiveToFrame(prism, 'ftc', S).points, [[S / 2, -S / 2], [S / 2, S / 2], [-S / 2, S / 2]]);
  assert.equal(primitiveToFrame(prism, 'pedro', S), prism);
});

test('a plain field has tiles and walls only', () => {
  for (const [id, size] of [['plain', PLAIN_FIELD_SIZE_IN], ['no-such-field', PLAIN_FIELD_SIZE_IN]]) {
    const plain = fieldScene3d(id);
    assert.equal(plain.presetId, 'plain', id);
    assert.equal(plain.size, size);
    assert.equal(plain.tiles, 6);
    assert.deepEqual(plain.tileSeams, [24, 48, 72, 96, 120]);
    assert.ok(plain.primitives.length > 0);
    for (const p of plain.primitives) assert.ok(p.part === 'tile' || p.part === 'wall', `${id}: ${p.id} is a tile or wall`);
    assert.equal(plain.primitives.filter((p) => p.part === 'wall').length, 12);
    assert.deepEqual(plain.notes, []);
  }
  const big = fieldScene3d('plain', 'pedro', { plainSizeIn: 150 });
  assert.equal(big.size, 150);
  for (const bad of [0, -12, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(fieldScene3d('plain', 'pedro', { plainSizeIn: bad }).size, PLAIN_FIELD_SIZE_IN, `plainSizeIn ${bad} falls back`);
  }
  const blueWall = big.primitives.find((p) => p.id === 'wall.blue.panel');
  near(blueWall.min[0], 150, TOL, 'plain blue wall at the size');
  const ftc = fieldScene3d('plain', 'ftc');
  assert.deepEqual(ftc.tileSeams, [-48, -24, 0, 24, 48]);
});

test('the BIOBUZZ scene lists the parts it leaves out', () => {
  assert.ok(scene.notes.some((n) => n.includes('The tag order on the sticker has not been checked on a real field yet')));
  assert.ok(scene.notes.some((n) => n.startsWith('HIVE uprights')));
});
