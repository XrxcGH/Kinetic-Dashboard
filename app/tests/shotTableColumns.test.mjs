// A shot table with more than two columns (such as a hood angle) keeps them through every edit and send.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle } from './fix19/bundle.mjs';
import { applyTunablesToSource } from '../electron/lib/javaSource.ts';

const { mod: T, cleanup } = await bundle('shot-table-columns', [
  `export * from './src/tuning/shotTable.ts';`,
  `export { toMarkdown } from './src/pages/shooter/ShotSession.tsx';`,
  `export { withMeta } from './src/widgets/special/ShotTableWidget.tsx';`,
]);
after(cleanup);
const TABLE = [[24, 1000, 0.21], [36, 1150, 0.34], [48, 1300, 0.47]];

test('an edited row keeps its other columns', () => {
  const rows = T.parseRows(TABLE).map((r, i) => (i === 1 ? { ...r, v: 1160 } : r));
  assert.deepEqual(T.rowsToValue(T.sortRows(rows)), [[24, 1000, 0.21], [36, 1160, 0.34], [48, 1300, 0.47]]);
});

test('a two-column table stays two columns', () => {
  const t = [[24, 1000], [36, 1150]];
  assert.deepEqual(T.rowsToValue(T.parseRows(t)), t);
  assert.deepEqual(T.rowsToValue(T.recordRow(T.parseRows(t), 30, 1100, 1).rows), [[24, 1000], [30, 1100], [36, 1150]]);
});

test('a recorded row takes the values between its neighbors, and a replaced row keeps its own', () => {
  const rows = T.parseRows(TABLE);
  const added = T.recordRow(rows, 30, 1080, 1);
  assert.equal(added.replaced, false);
  assert.ok(Math.abs(added.rows[1].out[0] - 0.275) < 1e-9);
  const replaced = T.recordRow(rows, 36.4, 1170, 1);
  assert.deepEqual(T.rowsToValue(replaced.rows)[1], [36.4, 1170, 0.34]);
});

test('a draft saved by an older version gets the columns back', () => {
  const old = [{ d: 24, v: 1010 }, { d: 36, v: 1150 }, { d: 48, v: 1300 }];
  assert.deepEqual(T.rowsToValue(T.fillOutputs(old, T.parseRows(TABLE))), [[24, 1010, 0.21], [36, 1150, 0.34], [48, 1300, 0.47]]);
});

test('Java source keeps the exact extra values, and a bad one is an error', () => {
  assert.equal(T.rowsToJava(T.parseRows([[24, 1000, 0.215]])), '{24.0, 1000.0, 0.215}');
  assert.equal(T.checkRows(T.parseRows([[24, 1000, 'x']]), 200, 2800)[0].level, 'err');
});

const FOUR = [[24, 1000, 0.21, 5], [36, 1150, 0.34, 7], [48, 1300, 0.47, 9]];

test('a taped distance keeps the other columns of a replaced row, and fills them for a new row', () => {
  for (const [table, own, between] of [[TABLE, [0.34], [0.275]], [FOUR, [0.34, 7], [0.275, 6]]]) {
    const rows = T.parseRows(table);
    const replaced = T.tapeRow(rows, { tapedIn: 37, rangeIn: 36, targetTps: 1150 });
    assert.deepEqual(T.rowsToValue(replaced.rows)[1], [37, 1150, ...own]);
    assert.equal(replaced.index, 1);
    const added = T.tapeRow(rows, { tapedIn: 30, rangeIn: 31, targetTps: 1080 });
    const row = T.rowsToValue(added.rows)[added.index];
    assert.deepEqual(row.slice(0, 2), [30, 1080]);
    assert.equal(row.length, table[0].length);
    between.forEach((x, i) => assert.ok(Math.abs(row[i + 2] - x) < 1e-9));
    assert.equal(T.checkRows(added.rows, 200, 2800).some((p) => p.level === 'err'), false);
  }
  const two = T.tapeRow(T.parseRows([[24, 1000], [36, 1150]]), { tapedIn: 30, rangeIn: 31, targetTps: 1080 });
  assert.deepEqual(T.rowsToValue(two.rows), [[24, 1000], [30, 1080], [36, 1150]]);
});

test('a row with fewer columns than the others is an error, so it is never sent', () => {
  for (const table of [[[24, 1000, 0.21], [36, 1150]], [[24, 1000, 0.21, 5], [36, 1150, 0.34]]]) {
    const errs = T.checkRows(T.parseRows(table), 200, 2800).filter((p) => p.level === 'err');
    assert.deepEqual(errs.map((p) => p.row), [1]);
    assert.match(errs[0].text, /fewer columns/);
  }
});

test("the session export's Java rows and the rows with their app-side extras keep the other columns", () => {
  const rows = T.parseRows(FOUR);
  const shot = { id: 1, time: 1, rangeIn: 36, tapedIn: null, targetTps: 1160, actualTps: null, dipPct: null, result: 'score', note: '' };
  assert.match(T.toMarkdown([shot], 'SHOT_TABLE', null, undefined, rows), /\{36\.0, 1160\.0, 0\.34, 7\},/);
  assert.match(T.toMarkdown([shot], 'SHOT_TABLE'), /\{36\.0, 1160\.0\},/);
  assert.deepEqual(T.withMeta(rows, undefined), rows);
});

test('Write to code puts every column of added, changed, and removed rows in the Java source', () => {
  const src = 'package a;\npublic class K {\n    public static double[][] SHOT_TABLE = {{24.0, 1000.0, 0.21, 5.0}, {36.0, 1150.0, 0.34, 7.0}, {48.0, 1300.0, 0.47, 9.0}};\n}\n';
  const rows = T.recordRow(T.parseRows(FOUR).slice(1), 42, 1230, 1).rows.map((r) => (r.d === 48 ? { ...r, v: 1310 } : r));
  const r = applyTunablesToSource(src, 'K.java', [{ className: 'a.K', field: 'SHOT_TABLE', type: 'double[][]', value: T.rowsToValue(rows) }]);
  const nums = [...r.text.matchAll(/\{\s*([\d.]+(?:,\s*[\d.]+)+)\s*\}/g)].map((m) => m[1].split(',').map(Number));
  assert.equal(nums.length, 3);
  nums.flat().forEach((x, i) => assert.ok(Math.abs(x - [36, 1150, 0.34, 7, 42, 1230, 0.405, 8, 48, 1310, 0.47, 9][i]) < 1e-9, `${nums}`));
});

test('speeds in rev/s keep a decimal, and the ticks/s limits do not count for them', () => {
  const rows = T.parseRows([[24, 40.5], [36, 48.2]]);
  assert.deepEqual(T.rowsToValue(T.recordRow(rows, 30, 44.37, 1, 1).rows)[1], [30, 44.4]);
  assert.deepEqual(T.rowsToValue(T.recordRow(rows, 30, 1080.4, 1).rows)[1], [30, 1080]);
  assert.match(T.checkRows(rows, 50, 90, 'rev/s')[0].text, /50 to 90 rev\/s/);
  const shot = { id: 1, time: 1, rangeIn: 36, tapedIn: null, targetTps: 48.25, actualTps: null, dipPct: null, result: 'score', note: '' };
  assert.match(T.toMarkdown([shot], 'SHOT_TABLE', null, undefined, [], 'rpm'), /Target \(rpm\)/);
});
