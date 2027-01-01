// CSV exports: text a person typed never opens as a formula in a spreadsheet, numbers stay numbers, and quotes, commas,
// and line breaks stay inside their cell.  Kinetic reads none of these files back, so there is no import to round-trip.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { csvCell } from '../src/lib/csv.ts';
import { bindingsCsv } from '../src/controllers/bindingsIO.ts';
import { marksToCsv, seriesToCsv } from '../src/pages/logs/recording.ts';
import { samplesCsv } from '../src/pages/drivetuning/analyze.ts';
import { accuracyCsv } from '../src/tuning/visionAccuracy.ts';
import { bundle } from './fix19/bundle.mjs';

const app = await bundle('csv-safety', [
  "export { toCsv } from './src/pages/shooter/shotExport';",
  "export { characterizationCsv } from './src/pages/mechanisms/CharacterizePanel';",
]);
after(app.cleanup);

/** RFC 4180 reader, as a spreadsheet splits the file. */
function read(text) {
  const rows = [[]];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '').replace(/\r?\n$/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') cell += s[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') (rows.at(-1).push(cell), (cell = ''));
    else if (c === '\n') (rows.at(-1).push(cell.replace(/\r$/, '')), rows.push([]), (cell = ''));
    else cell += c;
  }
  rows.at(-1).push(cell);
  return rows;
}

const TYPED = '=HYPERLINK("x"),\nsecond line';
const SAFE = `'${TYPED}`;

test('csvCell guards text and leaves numbers alone', () => {
  for (const s of ['=1+1', '+5', '-a', '@x', '\tx', '\rx', '-1+2']) assert.equal(read(csvCell(s))[0][0], `'${s}`);
  for (const v of [-3, -1.5e-7, -Infinity, '-12.50', '-1.00e+9', 'a-b', '']) assert.equal(csvCell(v), String(v));
  assert.equal(csvCell(null), '');
  for (const s of ['a,b', 'say "hi"', 'two\nlines', ' padded ']) assert.deepEqual(read(csvCell(s)), [[s]]);
});

test('controller labels', () => {
  const binding = { control: 'a', action: TYPED, mode: 'press', note: '-hold', source: 'user', confirmed: true };
  const map = { pads: { 1: { role: '@driver', bindings: [binding] }, 2: { role: 'operator', bindings: [] } } };
  const row = read(bindingsCsv(map, () => ({ id: 'xbox', controls: {}, names: {} })))[1];
  assert.equal(row[1], "'@driver");
  assert.equal(row[5], SAFE);
  assert.equal(row[8], "'-hold");
});

test('recording series and marks', () => {
  const series = read(seriesToCsv(['=topic'], { times: [0], columns: [[-2.5]] }));
  assert.deepEqual(series, [['time_s', "'=topic"], ['0.000', '-2.5']]);
  const marks = read(marksToCsv([{ t: 1, kind: 'note', label: TYPED, data: -4 }]));
  assert.deepEqual(marks[1], ['1.000', 'note', SAFE, '-4']);
});

test('tuning samples', () => {
  assert.deepEqual(read(samplesCsv(['=col'], [[-1e-7]])), [["'=col"], ['-1e-7']]);
});

test('measured samples', () => {
  const s = { index: 0, part: '=part', t: 0, position: -1e-7, velocity: NaN, volts: -3, id: 'a' };
  const row = read(app.mod.characterizationCsv([{ id: '=run', samples: [s] }], 'in'))[1];
  assert.deepEqual(row.slice(0, 8), ["'=run", '0', "'=part", '0', '-1e-7', '', '', '-3']);
});

test('shot session notes', () => {
  const shot = { id: 1, time: 0, rangeIn: 50, targetTps: 100, tapedIn: -2, result: 'made', note: TYPED, pose: [-1, -2, 0] };
  const [head, row] = read(app.mod.toCsv([shot]));
  assert.equal(row.length, head.length);
  assert.equal(row[head.indexOf('note')], SAFE);
  assert.equal(row[head.indexOf('taped_in')], '-2');
  assert.equal(row[head.indexOf('x')], '-1.00');
});

test('vision accuracy layout name', () => {
  const mark = { id: 'm', distanceIn: 24, angleDeg: -30, x: -1, y: -2, headingRad: 0 };
  const row = read(accuracyCsv(TYPED, 20, [mark], {}, null))[1];
  assert.equal(row[0], SAFE);
  assert.equal(row[3], '-30');
});
