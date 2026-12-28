// Recording marks: the mark line format, the reader in
// pages/logs/recording.ts (every kind, robot marks from Kinetic.mark log messages, mark lines and unknown line kinds not
// counted as bad lines, time order, old recordings unchanged), marksToCsv, recordingEvents, and the pure helpers in
// robot/events.ts (phaseBands, layoutMarkLabels, live mark sources, and the replay marks).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { marksToCsv, parseRecording, recordingEvents, summarize } from '../src/pages/logs/recording.ts';
import {
  MARK_KINDS, MARK_KIND_LABELS, createMarkSource, isMarkKind, liveMarks, phaseBands, phaseMark, registerMarkSource,
  subscribeLiveMarks, toMark,
} from '../src/robot/events.ts';
import { clearReplayMarks, getReplayMarks, setReplayMarks } from '../src/robot/replayMarks.ts';
import { layoutMarkLabels } from '../src/robot/markPlot.ts';

const line = (o) => JSON.stringify(o);
const hello = (lt) => line({ lt, m: { t: 'hello', protocol: 1, server: 'kinetic-robot/test', ts: 0, robot: { name: 'Marks fixture', sim: true }, build: null, cameras: [], features: {} } });
const values = (lt, v) => line({ lt, m: { t: 'values', ts: lt, v } });
const mark = (lt, kind, label, data) => line({ lt, mark: data === undefined ? { kind, label } : { kind, label, data } });
const log = (lt, src, msg) => line({ lt, m: { t: 'log', ts: lt, level: 'info', src, msg } });

test('the kinds are the eight of PRACTICE-MATCH-SPEC §4.9, each with a plain label', () => {
  assert.deepEqual([...MARK_KINDS], ['practice', 'cue', 'shot', 'note', 'gain', 'test', 'robot', 'diag']);
  for (const k of MARK_KINDS) {
    assert.equal(isMarkKind(k), true);
    assert.ok(MARK_KIND_LABELS[k].length > 0);
  }
  assert.equal(isMarkKind('lap'), false);
  assert.equal(isMarkKind(3), false);
});

test('addMark writes the §4.9 line format through the recorder buffer', () => {
  const src = readFileSync(new URL('../src/robot/recorder.ts', import.meta.url), 'utf8');
  assert.match(src, /export function addMark\(mark: Mark, lt: number = performance\.now\(\)\): boolean/);
  assert.match(src, /JSON\.stringify\(\{ lt, mark: body \}\)/);
  // A no-op unless a recording is running; testSamples stay out of recordings.
  assert.match(src, /if \(!useRecorder\.getState\(\)\.recording \|\| unsubscribe == null\) return false;/);
  assert.match(src, /if \(msg\.t !== 'testSamples'\) capture\(lt, msg\);/);
});

test('every mark kind is read, with its data, and none counts as a bad line', () => {
  const text = [
    hello(1000),
    ...MARK_KINDS.map((k, i) => mark(1100 + i * 10, k, `${k} mark`, i % 2 ? { n: i } : undefined)),
    values(1200, { 'Robot/Battery': 12.5 }),
  ].join('\n');
  const rec = parseRecording('marks', text);
  assert.equal(rec.badLines, 0);
  assert.equal(rec.entries.length, 2);
  assert.deepEqual(rec.marks.map((m) => m.kind), [...MARK_KINDS]);
  assert.deepEqual(rec.marks.map((m) => m.label), MARK_KINDS.map((k) => `${k} mark`));
  assert.deepEqual(rec.marks[1].data, { n: 1 });
  assert.equal(rec.marks[0].data, undefined);
  assert.equal(rec.marks[0].lt, 1100);
  assert.equal(rec.marks[0].t, 0.1);
  assert.equal(rec.durationMs, 200);
});

test('Kinetic.mark log messages (source mark) are robot marks; other logs are not', () => {
  const rec = parseRecording('robot', [hello(0), log(500, 'mark', 'Intake jammed'), log(600, 'notify', 'Hello'), log(700, 'telemetry', 'x')].join('\n'));
  assert.equal(rec.badLines, 0);
  assert.equal(rec.entries.length, 4, 'the log message still replays');
  assert.deepEqual(rec.marks.map((m) => [m.kind, m.label, m.t]), [['robot', 'Intake jammed', 0.5]]);
  assert.equal(summarize(rec).logs, 3);
});

test('a robot mark resent in the reconnect backlog (same robot time and label) is kept once, at its first time', () => {
  const again = (lt, ts, msg) => line({ lt, m: { t: 'log', ts, level: 'info', src: 'mark', msg } });
  const rec = parseRecording('robot', [hello(0), again(500, 500, 'Lift up'), again(900, 900, 'Lift up'), again(3000, 500, 'Lift up'), again(3000, 900, 'Lift up')].join('\n'));
  assert.deepEqual(rec.marks.map((m) => [m.label, m.t]), [['Lift up', 0.5], ['Lift up', 0.9]]);
  assert.equal(rec.entries.length, 5, 'the log messages still replay');
});

test('summarize still lists the OpModes that ran and the build, skipping the idle OpMode', () => {
  const opm = (lt, name, state) => line({ lt, m: { t: 'opmodeState', name, state, ts: lt } });
  const helloBuild = line({ lt: 0, m: { t: 'hello', protocol: 1, server: 'x', ts: 0, robot: { name: 'R', sim: true }, build: { commit: '0123456789abc', branch: 'main', dirty: true }, cameras: [], features: {} } });
  const rec = parseRecording('opmodes', [helloBuild, opm(1, '$Stop$Robot$', 'STOPPED'), opm(2, 'Teleop', 'RUNNING'), opm(3, null, 'STOPPED'), mark(4, 'note', 'n')].join('\n'));
  const s = summarize(rec);
  assert.deepEqual(s.opModes, ['Teleop']);
  assert.equal(s.build, 'main@0123456*');
  assert.equal(s.messages, 4, 'mark lines are not messages');
});

test('unknown mark kinds and unknown line kinds are skipped, not bad; broken lines still are', () => {
  const text = [
    hello(0),
    mark(10, 'lap', 'Lap 3'),
    line({ lt: 20, mark: { kind: 'note' } }),
    line({ lt: 30, app: { latencyMs: 12 } }),
    line({ lt: 40, future: { anything: true } }),
    mark(50, 'note', 'Kept'),
    'not json',
    line({ lt: 60 }),
    line({ m: { t: 'values', ts: 0, v: {} } }),
    line({ lt: 70, m: { v: {} } }),
    line([1, 2]),
    'null',
  ].join('\n');
  const rec = parseRecording('mixed', text);
  assert.deepEqual(rec.marks.map((m) => m.label), ['Kept']);
  assert.equal(rec.entries.length, 1);
  assert.equal(rec.badLines, 6);
});

test('marks come out in time order with t from the first message, whatever the line order', () => {
  const text = [values(3000, { a: 1 }), mark(2500, 'cue', 'Cue: 0:20 left'), hello(2000), mark(2100, 'practice', 'AUTO'), log(2300, 'mark', 'Robot says hi')].join('\n');
  const rec = parseRecording('order', text);
  assert.deepEqual(rec.marks.map((m) => [m.label, m.t]), [['AUTO', 0.1], ['Robot says hi', 0.3], ['Cue: 0:20 left', 0.5]]);
  // Equal times keep file order.
  const same = parseRecording('ties', [hello(0), mark(5, 'note', 'first'), mark(5, 'note', 'second')].join('\n'));
  assert.deepEqual(same.marks.map((m) => m.label), ['first', 'second']);
  // A file with marks only still times them from the first mark.
  const only = parseRecording('only', [mark(900, 'note', 'b'), mark(400, 'note', 'a')].join('\n'));
  assert.deepEqual(only.marks.map((m) => [m.label, m.t]), [['a', 0], ['b', 0.5]]);
  assert.equal(only.durationMs, 0);
});

test('old recordings (message lines only) load exactly as before, with no marks', () => {
  const text = readFileSync(new URL('./fixtures/practice/robot-events.jsonl', import.meta.url), 'utf8');
  const rec = parseRecording('robot-events', text);
  assert.equal(rec.badLines, 0);
  assert.ok(rec.entries.length > 5);
  assert.deepEqual(rec.marks, []);
  assert.deepEqual(recordingEvents(rec), []);
  assert.equal(rec.durationMs, rec.entries[rec.entries.length - 1].lt - rec.entries[0].lt);
  const lines = text.split('\n').filter((l) => l.trim()).length;
  assert.equal(rec.entries.length, lines);
  // A broken line in an old file is still counted.
  assert.equal(parseRecording('broken', `${text}\n{"lt":`).badLines, 1);
});

test('marksToCsv: time, kind, label, and data as JSON, quoted when needed', () => {
  const rec = parseRecording('csv', [hello(0), mark(1234, 'shot', 'Shot, high', { x: 1, note: 'a "b"' }), mark(2000, 'note', 'Plain')].join('\n'));
  assert.equal(marksToCsv(rec.marks), 'time_s,kind,label,data\n1.234,shot,"Shot, high","{""x"":1,""note"":""a \\""b\\""""}"\n2.000,note,Plain,\n');
  assert.equal(marksToCsv([]), 'time_s,kind,label,data\n');
  // A carriage return inside a label is quoted too, so it cannot split the row.
  assert.equal(marksToCsv([{ t: 0, lt: 0, kind: 'robot', label: 'a\rb' }]), 'time_s,kind,label,data\n0.000,robot,"a\rb",\n');
});

test('recordingEvents lists every mark kind in time order', () => {
  const text = [hello(0), ...[...MARK_KINDS].reverse().map((k, i) => mark(100 + i * 100, k, k)), log(50, 'mark', 'From the robot')].join('\n');
  const rec = parseRecording('events', text);
  const ev = recordingEvents(rec);
  assert.equal(ev.length, MARK_KINDS.length + 1);
  assert.deepEqual(ev.map((e) => e.label), ['From the robot', ...[...MARK_KINDS].reverse()]);
  assert.deepEqual(new Set(ev.map((e) => e.kind)), new Set(MARK_KINDS));
  for (let i = 1; i < ev.length; i++) assert.ok(ev[i].t >= ev[i - 1].t);
  assert.equal(ev[1].mark, rec.marks[1]);
});

test('toMark keeps known kinds only and wraps non-object data', () => {
  assert.deepEqual(toMark({ kind: 'note', label: 'a', data: 3 }), { kind: 'note', label: 'a', data: { value: 3 } });
  assert.deepEqual(toMark({ kind: 'note', label: 'a', data: null }), { kind: 'note', label: 'a' });
  assert.equal(toMark({ kind: 'note', label: 5 }), null);
  assert.equal(toMark({ kind: 'other', label: 'a' }), null);
  assert.equal(toMark(['note', 'a']), null);
  assert.equal(toMark(null), null);
});

// ------------------------------------------------------------------------------------------------ phase bands

const at = (t, m) => ({ ...m, t });

test('phaseBands: AUTO, transition, and TELEOP from practice phase marks, with text labels', () => {
  const marks = [
    at(1, phaseMark('auto', 'AUTO')),
    at(5, { kind: 'practice', label: '+1 LEAVE', data: { achievement: 'leave' } }),
    at(10, { kind: 'cue', label: 'Cue: 0:10 left', data: { phase: 'auto' } }),
    at(31, phaseMark('transition', 'Transition')),
    at(39, phaseMark('teleop', 'TELEOP')),
    at(100, phaseMark('teleop', 'TELEOP')),
    at(159, phaseMark('ended', 'Match ended')),
  ];
  assert.deepEqual(phaseBands(marks, 200), [
    { phase: 'auto', label: 'AUTO', start: 1, end: 31, open: false },
    { phase: 'transition', label: 'Transition', start: 31, end: 39, open: false },
    { phase: 'teleop', label: 'TELEOP', start: 39, end: 159, open: false },
  ]);
});

test('phaseBands: an open band runs to the end given, an abort closes it, and input order does not matter', () => {
  const marks = [at(39, phaseMark('teleop', 'TELEOP')), at(1, phaseMark('auto', 'AUTO')), at(31, phaseMark('transition', 'Transition'))];
  const open = phaseBands(marks, 80);
  assert.deepEqual(open.map((b) => [b.phase, b.start, b.end, b.open]), [['auto', 1, 31, false], ['transition', 31, 39, false], ['teleop', 39, 80, true]]);
  assert.deepEqual(phaseBands(marks).at(-1), { phase: 'teleop', label: 'TELEOP', start: 39, end: 39, open: true });
  const aborted = phaseBands([at(1, phaseMark('auto', 'AUTO')), at(12, phaseMark('aborted', 'Match aborted')), at(20, phaseMark('auto', 'AUTO'))], 50);
  assert.deepEqual(aborted.map((b) => [b.start, b.end, b.open]), [[1, 12, false], [20, 50, true]]);
  assert.deepEqual(phaseBands([]), []);
  assert.deepEqual(phaseBands([at(3, { kind: 'note', label: 'AUTO' })]), []);
});

test('phaseBands works on marks parsed from a recording', () => {
  const text = [hello(0), mark(1000, 'practice', 'AUTO', { phase: 'auto' }), mark(31000, 'practice', 'Transition', { phase: 'transition' }), mark(39000, 'practice', 'TELEOP', { phase: 'teleop' }), values(60000, { a: 1 })].join('\n');
  const rec = parseRecording('match', text);
  const bands = phaseBands(rec.marks, rec.durationMs / 1000);
  assert.deepEqual(bands.map((b) => `${b.label} ${b.start}-${b.end}`), ['AUTO 1-31', 'Transition 31-39', 'TELEOP 39-60']);
});

// ------------------------------------------------------------------------------------------------ label layout

function assertNoOverlap(inputs, out, gap) {
  for (let i = 0; i < out.length; i++) {
    if (!out[i].shown) continue;
    for (let j = i + 1; j < out.length; j++) {
      if (!out[j].shown || out[i].row !== out[j].row) continue;
      const a = [out[i].left, out[i].left + inputs[i].width];
      const b = [out[j].left, out[j].left + inputs[j].width];
      assert.ok(a[1] + gap <= b[0] || b[1] + gap <= a[0], `labels ${i} and ${j} overlap in row ${out[i].row}`);
    }
  }
}

test('layoutMarkLabels: no two shown labels overlap, and all stay inside the area', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let round = 0; round < 20; round++) {
    const inputs = Array.from({ length: 60 }, () => ({ x: rnd() * 600, width: 20 + rnd() * 60, priority: rnd() < 0.2 ? 1 : 0 }));
    const opts = { left: 0, right: 600, rows: 1 + (round % 3), gap: 4 };
    const out = layoutMarkLabels(inputs, opts);
    assert.equal(out.length, inputs.length);
    assertNoOverlap(inputs, out, 4);
    for (let i = 0; i < out.length; i++) {
      if (!out[i].shown) continue;
      assert.ok(out[i].left >= 0 && out[i].left + inputs[i].width <= 600 + 1e-9);
      assert.ok(out[i].row >= 0 && out[i].row < opts.rows);
    }
    assert.ok(out.some((p) => p.shown));
  }
});

test('layoutMarkLabels: centered labels, end labels hug the ends, crowded ones stack then hide', () => {
  const out = layoutMarkLabels([{ x: 300, width: 40 }, { x: 2, width: 40 }, { x: 598, width: 40 }], { left: 0, right: 600 });
  assert.deepEqual(out, [{ shown: true, left: 280, row: 0 }, { shown: true, left: 0, row: 0 }, { shown: true, left: 560, row: 0 }]);
  const crowd = layoutMarkLabels([{ x: 100, width: 50 }, { x: 110, width: 50 }, { x: 120, width: 50 }], { left: 0, right: 600, rows: 2 });
  assert.deepEqual(crowd.map((p) => [p.shown, p.row]), [[true, 0], [true, 1], [false, 0]]);
  // Priority wins the first row.
  const prio = layoutMarkLabels([{ x: 100, width: 50 }, { x: 110, width: 50, priority: 2 }], { left: 0, right: 600, rows: 1 });
  assert.deepEqual(prio.map((p) => p.shown), [false, true]);
  // Too wide for the area, or not a number: hidden.
  assert.deepEqual(layoutMarkLabels([{ x: 10, width: 700 }, { x: NaN, width: 5 }], { left: 0, right: 600 }).map((p) => p.shown), [false, false]);
  assert.deepEqual(layoutMarkLabels([], { left: 0, right: 10 }), []);
});

// ------------------------------------------------------------------------------------------------ live and replay

test('live mark sources: merged in time order, replaced by id, removed on unregister', () => {
  const clock = createMarkSource('practice-clock');
  const tuning = createMarkSource('mechanism-tuning', 2);
  let calls = 0;
  const unsub = subscribeLiveMarks(() => calls++);
  const offClock = registerMarkSource(clock);
  const offTuning = registerMarkSource(tuning);
  assert.deepEqual(liveMarks(), []);
  clock.add(phaseMark('auto', 'AUTO'), 100);
  tuning.add({ kind: 'gain', label: 'kP 0.010 → 0.020' }, 50);
  clock.add({ kind: 'cue', label: 'Cue' }, 150);
  const snap = liveMarks();
  assert.deepEqual(snap.map((m) => m.lt), [50, 100, 150]);
  assert.equal(liveMarks(), snap, 'the snapshot is stable until something changes');
  // The owned source keeps only its newest `limit` marks.
  tuning.add({ kind: 'test', label: 'Test start' }, 60);
  tuning.add({ kind: 'test', label: 'Test stop' }, 70);
  assert.deepEqual(tuning.getMarks().map((m) => m.label), ['Test start', 'Test stop']);
  // The same id again replaces the older source.
  const clock2 = createMarkSource('practice-clock');
  const offClock2 = registerMarkSource(clock2);
  offClock(); // the replaced registration's remover does nothing now
  assert.deepEqual(liveMarks().map((m) => m.label), ['Test start', 'Test stop']);
  clock.add({ kind: 'note', label: 'ignored' }, 1);
  assert.equal(liveMarks().length, 2, 'the replaced source is no longer heard');
  clock2.add({ kind: 'note', label: 'heard' }, 80);
  assert.deepEqual(liveMarks().map((m) => m.label), ['Test start', 'Test stop', 'heard'], 'the replacement still is');
  offTuning();
  assert.deepEqual(liveMarks().map((m) => m.label), ['heard']);
  offClock2();
  assert.deepEqual(liveMarks(), []);
  assert.ok(calls >= 8);
  unsub();
});

test('replay marks: set before startReplay, cleared after', () => {
  const rec = parseRecording('replay', [hello(0), mark(1000, 'practice', 'AUTO', { phase: 'auto' })].join('\n'));
  assert.deepEqual(getReplayMarks(), []);
  setReplayMarks(rec.marks);
  assert.equal(getReplayMarks(), rec.marks);
  clearReplayMarks();
  assert.deepEqual(getReplayMarks(), []);
  setReplayMarks([]);
  assert.deepEqual(getReplayMarks(), []);
});
