// The line between the samples of a recorded topic (src/pages/logs/holdLine.ts), and that the drawing leaves the
// samples and the CSV as recorded.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldAt, holdRules, traceHeld } from '../../src/pages/logs/holdLine.ts';
import { extractSeries, parseRecording, seriesToCsv } from '../../src/pages/logs/recording.ts';

const trace = (times, column, rule, i0 = 0, i1 = times.length - 1) => {
  const out = [];
  traceHeld(times, column, i0, i1, { ends: [], ...rule }, (t, v, start) => out.push(start ? [t, v, 'start'] : [t, v]));
  return out;
};

test('a gap over half a second is level, then a step; closer samples are joined straight', () => {
  assert.deepEqual(trace([0, 0.4, 3], [1, 2, 5], { until: 4 }), [[0, 1, 'start'], [0.4, 2], [3, 2], [3, 5], [4, 5]]);
  assert.deepEqual(trace([0, 0.5], [1, 2], { until: 0.5 }), [[0, 1, 'start'], [0.5, 2]]);
  // rows of another topic are not samples of this one
  assert.deepEqual(trace([0, 1, 2], [1, null, 4], { until: 2 }), [[0, 1, 'start'], [2, 1], [2, 4]]);
});

test('a lost link or a removed topic ends the level line', () => {
  assert.deepEqual(trace([0, 5], [1, 2], { until: 9, ends: [2, 7] }), [[0, 1, 'start'], [2, 1], [5, 2, 'start'], [7, 2]]);
});

test('only the last sample is held to the end: a zoomed window stops at its outer row', () => {
  assert.deepEqual(trace([0, 1, 2], [1, 2, 3], { until: 9 }, 0, 1), [[0, 1, 'start'], [1, 1], [1, 2]]);
});

test('heldAt: the level value at a time, and null where no level line passes', () => {
  const rule = { until: 9, ends: [7] };
  const t = [0, 5, 5.2];
  const v = [1, null, 3];
  assert.equal(heldAt(t, v, 4, rule), 1);
  assert.equal(heldAt(t, v, 6, rule), 3);
  assert.equal(heldAt(t, v, 8, rule), null, 'the link was lost at 7 s');
  assert.equal(heldAt(t, v, -1, rule), null);
  assert.equal(heldAt([0, 0.3], [1, 2], 0.2, rule), null, 'a straight join');
});

const line = (lt, m) => JSON.stringify({ lt, m });
const FILE = [
  line(1000, { t: 'hello', robot: 'R' }),
  line(1000, { t: 'values', ts: 0, v: { A: 1, B: 1 } }),
  JSON.stringify({ lt: 2000, app: { latencyMs: 4 } }),
  line(3000, { t: 'values', ts: 2000, v: { A: 2 } }),
  line(6000, { t: 'hello', robot: 'R' }),
  line(6500, { t: 'values', ts: 5500, v: { A: 3 } }),
  line(8000, { t: 'unannounce', names: ['A'] }),
  line(10000, { t: 'log', ts: 9000, level: 'info', msg: 'end' }),
].join('\n');

test('holdRules: to the end of the recording, broken by a reconnect and by a removed topic, never for the laptop', () => {
  const rec = parseRecording('x.jsonl', FILE);
  assert.deepEqual(holdRules(rec, ['A', 'B', '$link/latencyMs']), [{ until: 9, ends: [2, 7] }, { until: 9, ends: [2] }, null]);
});

test('the samples and the CSV hold only what was recorded', () => {
  const rec = parseRecording('x.jsonl', FILE);
  const data = extractSeries(rec, ['A']);
  assert.deepEqual(data, { times: [0, 2, 5.5], columns: [[1, 2, 3]] });
  assert.equal(seriesToCsv(['A'], data), 'time_s,A\n0.000,1\n2.000,2\n5.500,3\n');
});
