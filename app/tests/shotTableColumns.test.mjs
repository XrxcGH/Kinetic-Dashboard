// A shot table with more than two columns (such as a hood angle) keeps them through every edit and send.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle } from './fix19/bundle.mjs';

const { mod: T, cleanup } = await bundle('shot-table-columns', [`export * from './src/tuning/shotTable.ts';`]);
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
