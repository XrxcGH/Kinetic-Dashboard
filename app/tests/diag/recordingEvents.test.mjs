// Fault and link events in recordings (DIAGNOSTICS plan T7b, src/pages/logs/recording.ts): recordingEvents adds the
// diagnostics events read from the robot's topics (a new hub warning, a hub's minimum input at or below 9 V, a Device
// Tester trip) to the marks (the `diag` link and fault marks included), drops a topic event that a `diag` fault mark
// already reports, and keeps time order; eventZoomRange gives the plot's ±5 s window, kept inside the recording. Also
// checks the viewer's wiring: the Events list, zoomTo on the plot, and TopicStat.label in the topic list and legend.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DIAG_EVENT_KINDS,
  DIAG_EVENT_LABELS,
  DIAG_MARK_MATCH_S,
  EVENT_ZOOM_HALF_S,
  diagTopicEvents,
  eventZoomRange,
  parseRecording,
  recordingEvents,
} from '../../src/pages/logs/recording.ts';

const line = (o) => JSON.stringify(o);
const hello = (lt, robot = {}) => line({ lt, m: { t: 'hello', protocol: 1, server: 'kinetic-robot/test', ts: 0, robot: { name: 'Events', sim: true, ...robot }, build: null, cameras: [], features: { diag: true } } });
const values = (lt, v) => line({ lt, m: { t: 'values', ts: lt, v } });
const topics = (lt, list) => line({ lt, m: { t: 'topics', topics: list } });
const mark = (lt, kind, label, data) => line({ lt, mark: data === undefined ? { kind, label } : { kind, label, data } });
const parse = (...lines) => parseRecording('events', lines.join('\n'));
const brief = (ev) => ev.map((e) => [e.t, e.kind, e.label]);

test('every diagnostics kind has a plain label', () => {
  assert.deepEqual([...DIAG_EVENT_KINDS], ['hubWarning', 'lowInput', 'testerFault']);
  for (const k of DIAG_EVENT_KINDS) assert.ok(DIAG_EVENT_LABELS[k].length > 0);
});

test('a hub warning is an event when it appears, again only after it cleared; the fix is the detail', () => {
  const W = 'Robot/HubWarnings';
  const rec = parse(
    hello(0),
    values(1000, { [W]: [] }),
    values(2000, { [W]: ['Expansion Hub 2 is not responding'] }),
    values(3000, { [W]: ['Expansion Hub 2 is not responding'] }),
    values(4000, { [W]: ['Expansion Hub 2 is not responding', 'Something new'] }),
    values(5000, { [W]: [] }),
    values(6000, { [W]: ['  Expansion Hub 2 is not responding  '] }),
    values(7000, { other: 1 }), // the topic missing from a batch changes nothing
    values(8000, { [W]: ['Expansion Hub 2 is not responding'] }),
  );
  const ev = recordingEvents(rec);
  assert.deepEqual(brief(ev), [
    [2, 'hubWarning', 'Hub warning: Expansion Hub 2 is not responding'],
    [4, 'hubWarning', 'Hub warning: Something new'],
    [6, 'hubWarning', 'Hub warning: Expansion Hub 2 is not responding'],
  ]);
  assert.match(ev[0].detail, /stopped answering/);
  assert.equal(ev[1].detail, undefined, 'no keyword: no fix line, the SDK text alone');
});

test('any topic with role hubWarnings counts, not only Robot/HubWarnings', () => {
  const rec = parse(
    hello(0),
    topics(10, [{ name: 'Team/Warnings', type: 'string[]', writable: false, meta: { role: 'hubWarnings' } }]),
    values(1000, { 'Team/Warnings': ['Low battery'] }),
  );
  assert.deepEqual(brief(recordingEvents(rec)), [[1, 'hubWarning', 'Hub warning: Low battery']]);
});

test('a hub minimum input at or below 9 V is one event per dip, per hub; above, missing, and no battery are not', () => {
  const C = 'HW/Control Hub/minInputV';
  const E = 'HW/Expansion Hub 2/minInputV';
  const rec = parse(
    hello(0),
    values(1000, { [C]: 12.5, [E]: 12.4 }),
    values(2000, { [C]: 9.01, [E]: 0.2 }), // just above 9 V; 0.2 V = no battery (USB power), not a brownout
    values(3000, { [C]: 9, [E]: 0 }), // exactly 9 V counts
    values(4000, { [C]: 8.4 }), // lower in the same dip: no second event
    values(5000, { [C]: 12.6 }), // an OpMode INIT reset the minimum
    values(6000, { [C]: 8.74, [E]: 8.95 }),
    values(7000, { [C]: 'n/a' }),
  );
  const ev = recordingEvents(rec);
  assert.deepEqual(brief(ev), [
    [3, 'lowInput', 'Control Hub input fell to 9.0 V'],
    [6, 'lowInput', 'Control Hub input fell to 8.7 V'],
    [6, 'lowInput', 'Expansion Hub 2 input fell to 9.0 V'],
  ]);
  assert.equal(ev[0].what, 'Control Hub');
  assert.equal(ev[2].what, 'Expansion Hub 2');
  assert.match(ev[0].detail, /9 V or lower while code runs is a brownout sign/);
});

test('a Device Tester fault is an event when its message changes to a non-empty one', () => {
  const F = 'Tester/Fault';
  const rec = parse(
    hello(0),
    values(1000, { [F]: '' }),
    values(2000, { [F]: 'Stopped: lift drew 9.2 A, above the 8.0 A limit.' }),
    values(3000, { [F]: 'Stopped: lift drew 9.2 A, above the 8.0 A limit.' }),
    values(4000, { [F]: '' }),
    values(5000, { [F]: 'Stopped: lift drew 9.2 A, above the 8.0 A limit.' }),
    values(6000, { [F]: 'A hub reset.' }),
    values(7000, { [F]: 3 }),
  );
  assert.deepEqual(brief(recordingEvents(rec)), [
    [2, 'testerFault', 'Device Tester stopped: lift drew 9.2 A, above the 8.0 A limit.'],
    [5, 'testerFault', 'Device Tester stopped: lift drew 9.2 A, above the 8.0 A limit.'],
    [6, 'testerFault', 'Device Tester stopped: A hub reset.'],
  ]);
});

test('a reconnect (a second hello) does not report the same condition again', () => {
  const rec = parse(
    hello(0),
    values(1000, { 'HW/Control Hub/minInputV': 8.6, 'Robot/HubWarnings': ['Low battery'], 'Tester/Fault': 'Stopped: x' }),
    hello(2000),
    values(3000, { 'HW/Control Hub/minInputV': 8.6, 'Robot/HubWarnings': ['Low battery'], 'Tester/Fault': 'Stopped: x' }),
  );
  assert.equal(recordingEvents(rec).length, 3);
});

test('a diag fault mark near the same reading keeps the mark and drops the topic event', () => {
  const C = 'HW/Control Hub/minInputV';
  const rec = parse(
    hello(0),
    values(1000, { [C]: 12 }),
    values(10000, { [C]: 8.7 }),
    mark(10600, 'diag', 'Possible brownout: Control Hub', { event: 'fault', fault: 'brownout', what: 'Control Hub', value: 8.7 }),
    // a mark for another hub does not hide this hub's event
    values(20000, { [C]: 12.5, 'HW/Expansion Hub 2/minInputV': 12.5 }),
    values(30000, { [C]: 8.8, 'HW/Expansion Hub 2/minInputV': 8.8 }),
    mark(30200, 'diag', 'Possible brownout: Expansion Hub 2', { event: 'fault', fault: 'brownout', what: 'Expansion Hub 2', value: 8.8 }),
    // a tester fault and its testFault mark
    values(40000, { 'Tester/Fault': 'Stopped: arm stalled.' }),
    mark(40100, 'diag', 'Test stopped', { event: 'fault', fault: 'testFault', what: '', value: 0 }),
    // a mark too far away does not count
    values(60000, { [C]: 12.5 }),
    values(61000, { [C]: 8.5 }),
    mark(61000 + (DIAG_MARK_MATCH_S + 1) * 1000, 'diag', 'Possible brownout: Control Hub', { event: 'fault', fault: 'brownout', what: 'Control Hub', value: 8.5 }),
  );
  assert.equal(diagTopicEvents(rec).length, 5);
  assert.deepEqual(brief(recordingEvents(rec)), [
    [10.6, 'diag', 'Possible brownout: Control Hub'],
    [30, 'lowInput', 'Control Hub input fell to 8.8 V'],
    [30.2, 'diag', 'Possible brownout: Expansion Hub 2'],
    [40.1, 'diag', 'Test stopped'],
    [61, 'lowInput', 'Control Hub input fell to 8.5 V'],
    [65, 'diag', 'Possible brownout: Control Hub'],
  ]);
});

test('marks and topic events interleave in time order; link marks are listed as they are', () => {
  const rec = parse(
    hello(0),
    mark(500, 'note', 'Start'),
    values(1000, { 'Robot/HubWarnings': ['Low battery'] }),
    mark(1500, 'diag', 'Link lost', { event: 'linkLost' }),
    mark(4000, 'diag', 'Link back after 2.5 s', { event: 'linkBack', downMs: 2500 }),
    values(3000, { 'Tester/Fault': 'Stopped: x' }),
  );
  const ev = recordingEvents(rec);
  assert.deepEqual(ev.map((e) => e.label), ['Start', 'Hub warning: Low battery', 'Link lost', 'Device Tester stopped: x', 'Link back after 2.5 s']);
  for (let i = 1; i < ev.length; i++) assert.ok(ev[i].t >= ev[i - 1].t);
  assert.equal(ev[2].mark, rec.marks[1]);
  assert.equal(ev[1].mark, undefined);
});

test('a recording without diagnostics topics has only its marks', () => {
  const rec = parse(hello(0), values(100, { 'Robot/Battery': 12.4 }), mark(200, 'shot', 'Shot'));
  assert.deepEqual(diagTopicEvents(rec), []);
  assert.deepEqual(brief(recordingEvents(rec)), [[0.2, 'shot', 'Shot']]);
  assert.deepEqual(diagTopicEvents(parseRecording('empty', '')), []);
});

test('the fixture recording: every kind of event, in order, with the app-marked brownout listed once', () => {
  const text = readFileSync(new URL('../fixtures/logs/events-recording.jsonl', import.meta.url), 'utf8');
  const rec = parseRecording('events-recording.jsonl', text);
  assert.equal(rec.badLines, 0);
  const ev = recordingEvents(rec);
  assert.deepEqual(ev.map((e) => e.kind), ['robot', 'note', 'diag', 'diag', 'diag', 'hubWarning', 'lowInput', 'testerFault']);
  assert.equal(ev.filter((e) => /Control Hub/.test(e.label)).length, 1);
  assert.ok(rec.entries.some((e) => e.m.t === 'hello' && Number.isFinite(e.m.robot?.wallMs)), 'has the robot wall clock (Show in robot log)');
});

test('eventZoomRange: ±5 s, shifted inside the recording, the whole recording when it is short', () => {
  assert.equal(EVENT_ZOOM_HALF_S, 5);
  assert.deepEqual(eventZoomRange(30, 60), [25, 35]);
  assert.deepEqual(eventZoomRange(2, 60), [0, 10]);
  assert.deepEqual(eventZoomRange(58, 60), [50, 60]);
  assert.deepEqual(eventZoomRange(4, 8), [0, 8]);
  assert.deepEqual(eventZoomRange(70, 60), [60, 70], 'an event after the last message still shows');
  assert.deepEqual(eventZoomRange(-1, 60), [-1, 9], 'a mark before the first message still shows');
  assert.deepEqual(eventZoomRange(0, 0), [-5, 5], 'an empty recording: just the window');
  assert.deepEqual(eventZoomRange(30, 60, 2), [28, 32]);
  for (const [t, end] of [[0, 60], [30, 60], [60, 60], [1, 3]]) {
    const [lo, hi] = eventZoomRange(t, end);
    assert.ok(hi > lo && lo <= t && t <= hi);
  }
});

test('the viewer: an Events list under the plot, a click zooms the plot, labels instead of reserved keys', () => {
  const viewer = readFileSync(new URL('../../src/pages/logs/RecordingViewer.tsx', import.meta.url), 'utf8');
  const plot = readFileSync(new URL('../../src/pages/logs/RecordingPlot.tsx', import.meta.url), 'utf8');
  assert.match(viewer, /const events = useMemo\(\(\) => recordingEvents\(rec\), \[rec\]\);/);
  assert.match(viewer, /<RecordingPlot times=\{data\.times\} columns=\{data\.columns\} names=\{selected\} labels=\{plotLabels\} zoomTo=\{zoom\} marks=\{plotMarks\} hold=\{hold\} \/>/);
  assert.match(viewer, /const range = eventZoomRange\(e\.t, endS\);/);
  assert.match(viewer, /<h3 id=\{headId\}>Events<\/h3>/);
  // each row is a real button (keyboard reachable), with the time, an icon, and the text
  assert.match(viewer, /<button\s+type="button"\s+className="rec-event-btn"/);
  assert.match(viewer, /className="rec-event-time mono">\{eventTime\(e\.t\)\}/);
  assert.match(viewer, /<Icon name=\{eventIcon\(e\)\}/);
  // TopicStat.label ("Laptop link (ms)") instead of the reserved key ($link/latencyMs)
  assert.match(viewer, /<span className="truncate rec-topic-name">\{t\.label \?\? t\.name\}<\/span>/);
  // the plot: zoomTo through setScale; double-click is still uPlot's own reset (drag with setScale)
  assert.match(plot, /zoomTo\?: readonly \[number, number\] \| null;/);
  assert.match(plot, /u\.setScale\('x', \{ min: zoomTo\[0\], max: zoomTo\[1\] \}\)/);
  assert.match(plot, /cursor: \{ drag: \{ x: true, y: false, setScale: true \} \}/);
  assert.doesNotMatch(plot, /dblclick/);
});
