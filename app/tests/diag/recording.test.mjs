// Recordings with laptop-side lines and diagnostics marks (DIAGNOSTICS plan T8, src/pages/logs/recording.ts): `app`
// lines become the "Laptop link (ms)" series (a known kind, never a bad line; unknown fields skipped), `diag` marks are
// read like every other mark kind, unknown line and mark kinds are skipped, files with only message lines parse as
// before, summarize lists the laptop series after the robot's topics, and extractSeries plots it by its reserved key.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractSeries, parseRecording, recordingEvents, summarize } from '../../src/pages/logs/recording.ts';
import { LINK_LATENCY_KEY, LINK_LATENCY_LABEL } from '../../src/robot/linkStats.ts';

const line = (o) => JSON.stringify(o);
const hello = (lt) => line({ lt, m: { t: 'hello', protocol: 1, server: 'kinetic-robot/test', ts: 0, robot: { name: 'Link fixture', sim: true }, build: null, cameras: [], features: {} } });
const values = (lt, v) => line({ lt, m: { t: 'values', ts: lt, v } });
const app = (lt, body) => line({ lt, app: body });
const mark = (lt, kind, label, data) => line({ lt, mark: data === undefined ? { kind, label } : { kind, label, data } });

test('app lines become the Laptop link (ms) series; they are neither messages nor bad lines', () => {
  const text = [
    hello(1000),
    values(1100, { 'Robot/Battery': 12.6 }),
    app(1500, { latencyMs: 4 }),
    app(2500, { latencyMs: 6.5 }),
    values(2600, { 'Robot/Battery': 12.5 }),
    app(3500, { latencyMs: 250 }),
  ].join('\n');
  const rec = parseRecording('link', text);
  assert.equal(rec.entries.length, 3);
  assert.equal(rec.badLines, 0);
  assert.equal(rec.appSeries.length, 1);
  const s = rec.appSeries[0];
  assert.equal(s.name, LINK_LATENCY_KEY);
  assert.equal(s.label, LINK_LATENCY_LABEL);
  assert.equal(s.units, 'ms');
  assert.deepEqual(s.lt, [1500, 2500, 3500]);
  assert.deepEqual(s.v, [4, 6.5, 250]);
});

test('app lines: unknown fields, malformed bodies, and non-numbers are skipped, never counted as bad', () => {
  const text = [
    hello(0),
    app(10, { latencyMs: 'fast' }),
    app(20, { latencyMs: null }),
    app(30, { somethingNewer: 3 }),
    app(40, [1, 2]),
    app(50, 'text'),
    app(60, { latencyMs: 9, somethingNewer: 1 }),
    line({ app: { latencyMs: 3 } }), // no time: a bad line
  ].join('\n');
  const rec = parseRecording('odd', text);
  assert.equal(rec.badLines, 1);
  assert.deepEqual(rec.appSeries[0].v, [9]);
});

test('app lines out of order come out in time order', () => {
  const rec = parseRecording('order', [hello(0), app(300, { latencyMs: 3 }), app(100, { latencyMs: 1 }), app(200, { latencyMs: 2 })].join('\n'));
  assert.deepEqual(rec.appSeries[0].v, [1, 2, 3]);
});

test('diag marks are parsed (link lost and back, faults); an unknown mark kind is skipped', () => {
  const text = [
    hello(0),
    values(100, { a: 1 }),
    mark(1000, 'diag', 'Link lost', { event: 'linkLost', wallMs: 5 }),
    mark(4200, 'diag', 'Link back after 3.2 s', { event: 'linkBack', downMs: 3200 }),
    mark(5000, 'diag', 'Possible brownout: Control Hub', { event: 'fault', fault: 'brownout', what: 'Control Hub', value: 8.7 }),
    mark(6000, 'lightning', 'Not a kind'),
  ].join('\n');
  const rec = parseRecording('diag', text);
  assert.equal(rec.badLines, 0);
  assert.deepEqual(rec.marks.map((m) => [m.kind, m.label, m.t]), [
    ['diag', 'Link lost', 1],
    ['diag', 'Link back after 3.2 s', 4.2],
    ['diag', 'Possible brownout: Control Hub', 5],
  ]);
  assert.equal(rec.marks[2].data.fault, 'brownout');
  assert.deepEqual(recordingEvents(rec).map((e) => e.kind), ['diag', 'diag', 'diag']);
});

test('a file with only message lines parses as before (no app series, no marks)', () => {
  const text = [hello(0), values(100, { 'Robot/Battery': 12.4, x: 1 }), values(200, { 'Robot/Battery': 12.3 })].join('\n');
  const rec = parseRecording('plain', text);
  assert.equal(rec.entries.length, 3);
  assert.deepEqual(rec.appSeries, []);
  assert.deepEqual(rec.marks, []);
  assert.equal(rec.badLines, 0);
  assert.equal(rec.durationMs, 200);
  const sum = summarize(rec);
  assert.deepEqual(sum.topics.map((t) => t.name), ['Robot/Battery', 'x']);
  assert.ok(sum.topics.every((t) => t.label === undefined));
});

test('summarize lists the laptop series after the robot topics, with its plain name', () => {
  const text = [hello(0), values(100, { 'Robot/Battery': 12.4 }), app(500, { latencyMs: 4 }), app(1500, { latencyMs: 5 })].join('\n');
  const sum = summarize(parseRecording('sum', text));
  assert.deepEqual(sum.topics.map((t) => t.name), ['Robot/Battery', LINK_LATENCY_KEY]);
  const t = sum.topics[1];
  assert.equal(t.label, LINK_LATENCY_LABEL);
  assert.equal(t.units, 'ms');
  assert.equal(t.samples, 2);
  assert.equal(t.numeric, 2);
  assert.equal(sum.messages, 2, 'app lines are not messages');
});

test('extractSeries plots the laptop series by its key, on the same time axis as the topics', () => {
  const text = [hello(1000), values(1100, { 'Robot/Battery': 12.6 }), app(1500, { latencyMs: 4 }), values(2100, { 'Robot/Battery': 12.5 }), app(2500, { latencyMs: 7 })].join('\n');
  const rec = parseRecording('plot', text);
  const data = extractSeries(rec, ['Robot/Battery', LINK_LATENCY_KEY]);
  assert.deepEqual(data.times, [0.1, 0.5, 1.1, 1.5]);
  assert.deepEqual(data.columns[0], [12.6, null, 12.5, null]);
  assert.deepEqual(data.columns[1], [null, 4, null, 7]);
  // alone, too
  assert.deepEqual(extractSeries(rec, [LINK_LATENCY_KEY]).columns[0], [4, 7]);
});
