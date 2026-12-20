// WPILOG import into a recording (pages/logs/recording.ts wpilogToRecording; INTEROP-SPEC §6.6, item 10 S16): the round
// trip recording -> WPILOG -> recording keeps every mapped entry (topics with their type and metadata, every sample at
// its time, poses in inches, and the marks), the in-memory recording is one Replay and the viewer can use, another tool's
// file keeps what Kinetic reads and lists the rest as skipped, and files that are not WPILOG are refused in words.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  extractSeries,
  isWpilogBytes,
  isWpilogName,
  parseRecording,
  recordingEvents,
  summarize,
  wpilogToRecording,
} from '../src/pages/logs/recording.ts';
import { WpilogError, WpilogWriter } from '../src/lib/wpilog.ts';
import { WPILOG_MARKS_ENTRY, entryName, recordingToWpilog } from '../src/lib/wpilogMap.ts';

const line = (o) => JSON.stringify(o);
const T0 = 50_000;

/** A recording with every topic type, metadata, loop-rate samples, a topic that only sent values, and marks. */
function richRecording() {
  const topics = [
    { name: 'Shooter/Velocity', type: 'double', writable: false, meta: { units: 'rpm', role: 'velocity', group: 'Shooter' } },
    { name: 'Shooter/Ready', type: 'boolean', writable: false },
    { name: 'Robot/State', type: 'string', writable: false },
    { name: 'Drive/Pose', type: 'double[]', kind: 'pose', writable: false, meta: { role: 'pose', frame: 'ftc', units: 'in' } },
    { name: 'Arm/Joints', type: 'double[]', writable: false, meta: { units: 'deg' } },
    { name: 'Vision/Tags', type: 'string[]', writable: false },
    { name: 'Intake/Beams', type: 'boolean[]', writable: false },
    { name: 'Field/Overlay', type: 'json', kind: 'field', writable: false, meta: { frame: 'pedro' } },
  ];
  const lines = [
    line({ lt: T0, m: { t: 'hello', protocol: 1, server: 'kinetic-robot/test', ts: 0, robot: { name: 'Round trip', sim: true }, build: null, cameras: [], features: {} } }),
    line({ lt: T0 + 5, m: { t: 'topics', topics } }),
    line({
      lt: T0 + 20,
      m: {
        t: 'values',
        ts: 1020,
        v: {
          'Shooter/Velocity': 1500,
          'Shooter/Ready': false,
          'Robot/State': 'INIT',
          'Drive/Pose': [10, 20, 0.5, 2],
          'Arm/Joints': [0, 45.5],
          'Vision/Tags': ['7', '12'],
          'Intake/Beams': [true, false],
          'Field/Overlay': [{ op: 'circle', x: 1, y: 2, r: 3 }],
          'Extra/Counter': 1,
        },
        // loop-rate samples: the batch's latest is the last pair (v repeats it)
        h: { 'Shooter/Velocity': [[1004, 1490], [1012, 1495], [1020, 1500]] },
      },
    }),
    line({ lt: T0 + 40, m: { t: 'values', ts: 1040, v: { 'Shooter/Velocity': 1600, 'Shooter/Ready': true, 'Drive/Pose': [12.25, 21, -1.25, 0], 'Extra/Counter': 2 } } }),
    line({ lt: T0 + 60, m: { t: 'values', ts: 1060, v: { 'Robot/State': 'RUNNING', 'Arm/Joints': [10, 50], 'Intake/Beams': [false, false] } } }),
    line({ lt: T0 + 70, m: { t: 'log', ts: 1070, level: 'info', src: 'mark', msg: 'Robot said hi' } }),
    line({ lt: T0 + 30, mark: { kind: 'practice', label: 'Practice match started', data: { matchId: 'x-1', source: 'manual' } } }),
    line({ lt: T0 + 55, mark: { kind: 'note', label: 'Intake jammed' } }),
    line({ lt: T0 + 80, mark: { kind: 'shot', label: 'Shot 1', data: { made: true } } }),
  ];
  return parseRecording('round-trip.jsonl', lines.join('\n'));
}

/** Every sample of every topic as [ms from `base`, value], the way the exporter times them (h first, else v). */
function samplesOf(rec, base) {
  const out = new Map();
  const put = (name, ms, v) => {
    if (!out.has(name)) out.set(name, []);
    out.get(name).push([ms - base, v]);
  };
  for (const { lt, m } of rec.entries) {
    if (m.t !== 'values') continue;
    const h = m.h ?? {};
    for (const [name, hist] of Object.entries(h)) for (const [ts, v] of hist) put(name, lt + (ts - m.ts), v);
    for (const [name, v] of Object.entries(m.v)) if (!(h[name] && h[name].length)) put(name, lt, v);
  }
  return out;
}

function topicsOf(rec) {
  const map = new Map();
  for (const { m } of rec.entries) if (m.t === 'topics' || m.t === 'announce') for (const t of m.topics) if (!map.has(t.name)) map.set(t.name, t);
  return map;
}

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test('recording -> WPILOG -> recording keeps every mapped entry, sample, and mark', () => {
  const rec = richRecording();
  const exp = recordingToWpilog({ entries: rec.entries, marks: rec.marks });
  assert.deepEqual(exp.skipped, []);
  const back = wpilogToRecording('round-trip.wpilog', exp.bytes);

  // every exported entry is kept, and nothing is skipped
  assert.deepEqual(back.wpilog.kept, exp.entries);
  assert.deepEqual(back.wpilog.skipped, []);
  assert.equal(back.wpilog.skippedRecords, 0);
  assert.equal(back.wpilog.truncated, false);
  assert.equal(back.wpilog.extraHeader, 'Kinetic');

  // topics: every one, with its type, kind, role, group, units, and frame
  const before = topicsOf(rec);
  const after = topicsOf(back);
  const names = exp.entries.filter((n) => n !== WPILOG_MARKS_ENTRY).map((n) => n.slice(1));
  assert.deepEqual([...after.keys()], names);
  assert.ok(after.has('Extra/Counter'), 'a topic that only sent values is kept');
  assert.equal(after.get('Extra/Counter').type, 'double');
  for (const [name, t] of before) {
    const u = after.get(name);
    assert.ok(u, `${name} kept`);
    assert.equal(u.type, t.type, `${name} type`);
    assert.equal(u.kind, t.kind, `${name} kind`);
    for (const k of ['role', 'group', 'frame']) assert.equal(u.meta?.[k], t.meta?.[k], `${name} meta.${k}`);
    // a pose comes back in inches, so its export units are not kept as topic units
    if (t.kind !== 'pose') assert.equal(u.meta?.units, t.meta?.units, `${name} meta.units`);
  }

  // samples: every one, at its time (µs resolution), with its value (poses as [x, y, θ] in inches)
  const want = samplesOf(rec, exp.baseLt);
  const got = samplesOf(back, 0);
  assert.deepEqual([...got.keys()].sort(), [...want.keys()].sort());
  for (const [name, list] of want) {
    const g = got.get(name);
    assert.equal(g.length, list.length, `${name} sample count`);
    list.forEach(([ms, v], i) => {
      assert.ok(near(g[i][0], ms, 0.001), `${name} sample ${i} time ${g[i][0]} vs ${ms}`);
      if (before.get(name)?.kind === 'pose') {
        assert.equal(g[i][1].length, 3);
        for (let k = 0; k < 3; k++) assert.ok(near(g[i][1][k], v[k]), `${name} sample ${i} element ${k}`);
      } else {
        assert.deepEqual(g[i][1], v, `${name} sample ${i} value`);
      }
    });
  }

  // marks: every one (the robot's Kinetic.mark message included), with its kind, label, data, and time
  assert.equal(back.marks.length, rec.marks.length);
  rec.marks.forEach((m, i) => {
    const b = back.marks[i];
    assert.equal(b.kind, m.kind);
    assert.equal(b.label, m.label);
    assert.deepEqual(b.data, m.data);
    assert.ok(near(b.lt, m.lt - exp.baseLt, 0.001), `mark ${i} time`);
  });
  assert.deepEqual(
    back.marks.map((m) => m.kind),
    ['practice', 'note', 'robot', 'shot'],
  );
});

test('the viewer reads an imported recording like a recorded one', () => {
  const rec = richRecording();
  const exp = recordingToWpilog({ entries: rec.entries, marks: rec.marks });
  const back = wpilogToRecording('x.wpilog', exp.bytes);
  const a = summarize(rec);
  const b = summarize(back);
  for (const t of b.topics) {
    const o = a.topics.find((x) => x.name === t.name);
    assert.ok(o, t.name);
    assert.equal(t.samples, o.samples, `${t.name} samples`);
    assert.equal(t.type, o.type, `${t.name} type`);
  }
  assert.equal(b.topics.length, a.topics.length);
  // the plot: the same numeric series at the same relative times
  const shift = (rec.entries[0].lt - exp.baseLt) / 1000; // 0: the export starts at the first message
  const sa = extractSeries(rec, ['Shooter/Velocity']);
  const sb = extractSeries(back, ['Shooter/Velocity']);
  assert.deepEqual(sb.columns, sa.columns);
  const offset = sa.times[0] - sb.times[0] - shift;
  sb.times.forEach((t, i) => assert.ok(near(t + offset, sa.times[i], 1e-6)));
  // marks become events, with their times from the start of the imported recording
  const ev = recordingEvents(back);
  assert.deepEqual(
    ev.map((e) => e.kind),
    ['practice', 'note', 'robot', 'shot'],
  );
  for (const m of back.marks) assert.ok(near(m.t, (m.lt - back.entries[0].lt) / 1000));
  assert.equal(back.badLines, 0);
  assert.deepEqual(back.appSeries, []);
});

test('an imported recording is one Replay plays: a topics message first, then values in time order', () => {
  const rec = richRecording();
  const back = wpilogToRecording('x.wpilog', recordingToWpilog({ entries: rec.entries, marks: rec.marks }).bytes);
  assert.ok(back.entries.length > 1);
  assert.equal(back.entries[0].m.t, 'topics');
  for (let i = 0; i < back.entries.length; i++) {
    const e = back.entries[i];
    // startReplay keeps entries with a finite lt and a message with a type
    assert.ok(Number.isFinite(e.lt) && typeof e.m.t === 'string');
    if (i) {
      assert.equal(e.m.t, 'values');
      assert.ok(e.lt >= back.entries[i - 1].lt, 'time order');
      assert.ok(Number.isFinite(e.m.ts));
    }
  }
  assert.ok(near(back.durationMs, back.entries.at(-1).lt - back.entries[0].lt));
  assert.ok(back.durationMs > 0);
  // the Recordings tab opens the import in the viewer, whose Replay button plays it (startReplay)
  const tab = readFileSync(new URL('../src/pages/logs/Recordings.tsx', import.meta.url), 'utf8');
  assert.match(tab, /const rec = wpilogToRecording\(f\.name, f\.bytes\);/);
  assert.match(tab, /useLogsUi\.setState\(\{ openRec: rec \}\);/);
  assert.match(tab, /useRobot\.getState\(\)\.startReplay\(displayName\(rec\.name\), rec\.entries\);/);
  assert.match(tab, /extensions: \['jsonl', 'json', 'txt', 'wpilog'\]/);
});

test('the practice match fixture survives the round trip, and exporting the import again writes the same entries', () => {
  const text = readFileSync(new URL('./fixtures/logs/practice-marks-recording.jsonl', import.meta.url), 'utf8');
  const rec = parseRecording('practice-marks-recording.jsonl', text);
  const exp = recordingToWpilog({ entries: rec.entries, marks: rec.marks });
  const back = wpilogToRecording('practice.wpilog', exp.bytes);
  const numeric = summarize(rec).topics.filter((t) => t.numeric > 0).map((t) => t.name);
  assert.ok(numeric.length >= 3);
  assert.deepEqual(extractSeries(back, numeric).columns, extractSeries(rec, numeric).columns);
  assert.deepEqual(
    back.marks.map((m) => [m.kind, m.label]),
    rec.marks.map((m) => [m.kind, m.label]),
  );
  const again = recordingToWpilog({ entries: back.entries, marks: back.marks });
  assert.deepEqual(again.entries, exp.entries);
  assert.equal(again.records, exp.records);
});

test('two values of one topic at the same time are both kept, in order', () => {
  const w = new WpilogWriter('test');
  const id = w.start(entryName('A/B'), 'double');
  w.append(id, 1, 1000);
  w.append(id, 2, 1000);
  w.append(id, 3, 2000);
  const rec = wpilogToRecording('same.wpilog', w.toBytes());
  const vals = rec.entries.filter((e) => e.m.t === 'values').map((e) => [e.lt, e.m.v['A/B']]);
  assert.deepEqual(vals, [
    [1, 1],
    [1, 2],
    [2, 3],
  ]);
});

/** One WPILOG record (1-byte id, 4-byte size, 4-byte timestamp). */
function rawRecord(id, us, payload) {
  const head = new Uint8Array(1 + 1 + 4 + 4);
  const dv = new DataView(head.buffer);
  head[0] = 0 | (3 << 2) | (3 << 4);
  head[1] = id;
  dv.setUint32(2, payload.length, true);
  dv.setUint32(6, us, true);
  const out = new Uint8Array(head.length + payload.length);
  out.set(head);
  out.set(payload, head.length);
  return out;
}

/** A Start control record for an entry of any type (the writer only writes the types Kinetic exports). */
function startRecord(id, name, type, metadata = '') {
  const enc = new TextEncoder();
  const parts = [name, type, metadata].map((s) => enc.encode(s));
  const p = new Uint8Array(1 + 4 + parts.reduce((n, b) => n + 4 + b.length, 0));
  const dv = new DataView(p.buffer);
  p[0] = 0;
  dv.setUint32(1, id, true);
  let at = 5;
  for (const b of parts) {
    dv.setUint32(at, b.length, true);
    p.set(b, at + 4);
    at += 4 + b.length;
  }
  return rawRecord(0, 0, p);
}

const concat = (...arrays) => {
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) {
    out.set(a, at);
    at += a.length;
  }
  return out;
};

test("another tool's file: the entries Kinetic reads are kept, the rest skipped with the reason", () => {
  const w = new WpilogWriter('AdvantageKit');
  const v = w.start('/RealOutputs/Flywheel/RPM', 'double', '');
  const s = w.start('DS:enabled', 'boolean', '');
  w.append(v, 3000, 2_000_000);
  w.append(s, true, 2_000_000);
  w.append(v, 3100, 2_020_000);
  const bytes = concat(
    w.toBytes(),
    startRecord(40, '/RealOutputs/Odometry/Robot', 'struct:Pose2d', ''),
    rawRecord(40, 2_000_000, new Uint8Array(24)),
    startRecord(41, '/Camera/Raw', 'raw', ''),
    startRecord(42, '/RealOutputs/Modules', 'struct:SwerveModuleState[]', ''),
  );
  const rec = wpilogToRecording('other.wpilog', bytes);
  // a WPILib Pose2d struct is imported as a Kinetic pose (G47); other structs and raw are still skipped
  assert.deepEqual(rec.wpilog.kept, ['/RealOutputs/Flywheel/RPM', 'DS:enabled', '/RealOutputs/Odometry/Robot']);
  assert.deepEqual(
    rec.wpilog.skipped.map((x) => x.name),
    ['/Camera/Raw', '/RealOutputs/Modules'],
  );
  for (const x of rec.wpilog.skipped) assert.match(x.reason, /Kinetic does not read type/);
  assert.equal(rec.wpilog.extraHeader, 'AdvantageKit');
  const topics = rec.entries[0].m.topics.map((t) => [t.name, t.type, t.kind]);
  assert.deepEqual(topics, [
    ['RealOutputs/Flywheel/RPM', 'double', undefined],
    ['DS:enabled', 'boolean', undefined],
    ['RealOutputs/Odometry/Robot', 'double[]', 'pose'],
  ]);
  // the recording starts at the first sample (2 s into the file), not at the file's 0
  assert.equal(rec.entries[0].lt, 2000);
  assert.ok(near(rec.durationMs, 20));
  const sum = summarize(rec);
  assert.equal(sum.topics.find((t) => t.name === 'RealOutputs/Flywheel/RPM').samples, 2);
});

test('a cut-off file keeps its whole records and says so', () => {
  const w = new WpilogWriter('');
  const id = w.start('/A', 'double');
  w.append(id, 1, 10);
  w.append(id, 2, 20);
  const full = w.toBytes();
  const rec = wpilogToRecording('cut.wpilog', full.subarray(0, full.length - 3));
  assert.equal(rec.wpilog.truncated, true);
  assert.equal(rec.entries.filter((e) => e.m.t === 'values').length, 1);
});

test('files that are not WPILOG, or another version, are refused in words', () => {
  const text = new TextEncoder().encode('{"lt":1,"m":{"t":"values","ts":1,"v":{}}}\n');
  assert.equal(isWpilogBytes(text), false);
  assert.throws(() => wpilogToRecording('x.wpilog', text), (e) => e instanceof WpilogError && /not a WPILOG file/.test(e.message));
  const v2 = new WpilogWriter('').toBytes();
  assert.equal(isWpilogBytes(v2), true);
  v2[7] = 2; // version 2.0
  assert.throws(() => wpilogToRecording('x.wpilog', v2), (e) => e instanceof WpilogError && /version 1\.0 only/.test(e.message));
  assert.equal(isWpilogName('C:/logs/Match 3.WPILOG'), true);
  assert.equal(isWpilogName('match.jsonl'), false);
  // an empty but valid file is an empty recording, not an error
  const empty = wpilogToRecording('empty.wpilog', new WpilogWriter('').toBytes());
  assert.equal(empty.entries.length, 0);
  assert.deepEqual(empty.wpilog.kept, []);
});
