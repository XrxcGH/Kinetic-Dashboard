// Shot heat map (item 11 S27, PRACTICE-MATCH-SPEC T25): shots binned by position in the pedro frame (either stored
// frame), and the field ops that draw makes and misses as distinct shapes with text, never color alone.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_HEAT_CELL_IN, DEFAULT_HEAT_FIELD_IN, HEAT_MAKE_COLOR, HEAT_MISS_COLOR, heatBins, heatOps } from '../../src/practice/shotHeat.ts';
import { contrast, parseHex } from '../../shared/colorMath.ts';
import { validateSeason } from '../../shared/season.ts';

const biobuzz = validateSeason(JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'))).pack;

test('defaults are 12 in cells on a 144 in field', () => {
  assert.equal(DEFAULT_HEAT_CELL_IN, 12);
  assert.equal(DEFAULT_HEAT_FIELD_IN, 144);
});

test('shots bin by where the robot stood; makes, misses, and penalized makes per cell', () => {
  const m = heatBins([
    { result: 'score', pose: [30, 40, 90] },
    { result: 'score', pose: [35.9, 47.99, 0], legal: false },
    { result: 'miss', pose: [24, 36, 0] },
    { result: 'high', pose: [100, 20, 0] },
    { result: '', pose: [30, 40, 0] },
    { result: 'nope', pose: [30, 40, 0] },
    { result: 'score' },
    { result: 'score', pose: null },
    { result: 'score', pose: [NaN, 3, 0] },
  ]);
  assert.equal(m.cellIn, 12);
  assert.deepEqual(
    m.cells.map((c) => [c.col, c.row, c.x0, c.y0, c.cx, c.cy, c.n, c.makes, c.misses, c.penalized, c.label]),
    [
      [8, 1, 96, 12, 102, 18, 1, 0, 1, 0, '0 of 1'],
      [2, 3, 24, 36, 30, 42, 3, 2, 1, 1, '2 of 3'],
    ],
  );
  assert.equal(m.cells[1].rate, 2 / 3);
  assert.deepEqual([m.placed, m.noPose, m.offField, m.unrated, m.unknown], [4, 3, 0, 1, 1]);
});

test('FTC-frame poses land in the same cells as pedro poses', () => {
  // pedro = (y_ftc + S/2, S/2 - x_ftc)
  const m = heatBins([
    { result: 'score', pose: [0, 0, 0], frame: 'ftc' },
    { result: 'score', pose: [72, 72, 0], frame: 'pedro' },
    { result: 'miss', pose: [-60, 30, 0], frame: 'ftc' },
    { result: 'miss', pose: [102, 132, 0] },
  ]);
  assert.deepEqual(m.cells.map((c) => [c.col, c.row, c.makes, c.misses]), [[6, 6, 2, 0], [8, 11, 0, 2]]);
});

test('the field edges: the far wall is the last cell, off the field is counted apart', () => {
  const m = heatBins([
    { result: 'score', pose: [144, 144, 0] },
    { result: 'score', pose: [0, 0, 0] },
    { result: 'score', pose: [-3, 10, 0] },
    { result: 'score', pose: [10, 150, 0] },
  ]);
  assert.deepEqual(m.cells.map((c) => [c.col, c.row]), [[0, 0], [11, 11]]);
  assert.equal(m.offField, 2);
});

test('other cell sizes, field sizes, and bad options', () => {
  const m = heatBins([{ result: 'score', pose: [130, 5, 0] }], { cellIn: 24, fieldIn: 141 });
  assert.deepEqual(m.cells.map((c) => [c.col, c.row, c.x0, c.cx]), [[5, 0, 120, 130.5]]);
  const d = heatBins([{ result: 'score', pose: [5, 5, 0] }], { cellIn: 0, fieldIn: -1 });
  assert.deepEqual([d.cellIn, d.fieldIn], [12, 144]);
});

test('with a pack: its result words decide makes and misses, and old generic ids still count', () => {
  const m = heatBins(
    [
      { result: 'intoCell', pose: [70, 70, 0] },
      { result: 'bouncedOut', pose: [70, 70, 0] },
      { result: 'score', pose: [70, 70, 0] },
    ],
    { pack: biobuzz },
  );
  assert.deepEqual(m.cells.map((c) => [c.makes, c.misses]), [[2, 1]]);
});

test('ops: a filled circle for makes, a cross for misses, and the count as text in every cell', () => {
  const m = heatBins([
    { result: 'score', pose: [30, 40, 0] },
    { result: 'miss', pose: [30, 40, 0] },
    { result: 'score', pose: [100, 100, 0] },
    { result: 'miss', pose: [10, 130, 0] },
  ]);
  const ops = heatOps(m);
  // cell (2, 3): both shapes and "1/2"
  const at = (cx, cy) => ops.filter((o) => (o.op === 'circle' ? Math.abs(o.x - cx) < 6 : o.op === 'line' ? Math.abs(o.pts[0] - cx) < 6 : o.x === cx) && (o.y ?? o.pts[1]) <= cy + 6 && (o.y ?? o.pts[1]) >= cy - 6);
  const both = at(30, 42);
  assert.deepEqual(both.map((o) => o.op).sort(), ['circle', 'line', 'line', 'text']);
  const circle = both.find((o) => o.op === 'circle');
  assert.equal(circle.color, HEAT_MAKE_COLOR);
  assert.equal(circle.fill, HEAT_MAKE_COLOR);
  const lines = both.filter((o) => o.op === 'line');
  assert.ok(lines.every((l) => l.color === HEAT_MISS_COLOR && l.pts.length === 4 && !l.dash));
  // the two strokes cross at the miss mark's center, right of the make mark
  const mid = (l) => [(l.pts[0] + l.pts[2]) / 2, (l.pts[1] + l.pts[3]) / 2];
  assert.deepEqual(mid(lines[0]), mid(lines[1]));
  assert.ok(mid(lines[0])[0] > circle.x);
  assert.equal(both.find((o) => o.op === 'text').text, '1/2');
  // a cell with only makes has no cross, and one with only misses has no circle
  assert.deepEqual(at(102, 102).map((o) => o.op).sort(), ['circle', 'text']);
  assert.deepEqual(at(6, 126).map((o) => o.op).sort(), ['line', 'line', 'text']);
  // every op stays inside its cell
  for (const o of ops) {
    const xs = o.op === 'line' ? [o.pts[0], o.pts[2]] : o.op === 'circle' ? [o.x - o.r, o.x + o.r] : [o.x];
    const cell = m.cells.find((c) => xs.every((x) => x >= c.x0 && x <= c.x0 + m.cellIn));
    assert.ok(cell, `op outside every cell: ${JSON.stringify(o)}`);
  }
  assert.deepEqual(heatOps(heatBins([])), []);
});

test('the make and miss colors hold 3:1 on the field in both themes', () => {
  const css = readFileSync(new URL('../../src/styles/brand.css', import.meta.url), 'utf8');
  for (const theme of ['dark', 'light']) {
    const block = css.split(`:root[data-theme='${theme}'] {`)[1].split('}')[0];
    const token = (name) => {
      const m = new RegExp(`\\s${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block);
      assert.ok(m, `${name} in the ${theme} theme`);
      return parseHex(m[1]);
    };
    for (const ink of [HEAT_MAKE_COLOR, HEAT_MISS_COLOR]) {
      for (const bg of ['--field-tile', '--field-bg']) {
        const c = contrast(token(ink), token(bg));
        assert.ok(c >= 3, `${ink} on ${bg} (${theme}): ${c.toFixed(2)}`);
      }
    }
  }
});
