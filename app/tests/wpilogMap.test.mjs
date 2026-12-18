// Kinetic topics and recordings to WPILOG and back (lib/wpilogMap.ts; INTEROP-SPEC §6.6, item 10 S15): entry names,
// types, metadata (kind, role, group, units, and frame), poses in meters (default) and inches, loop-rate samples, the
// Kinetic/Marks round trip, and the import of other tools' entries (kept, skipped, and why).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WpilogWriter, parseWpilogMetadata, readWpilog } from '../src/lib/wpilog.ts';
import {
  METERS_PER_INCH,
  WPILOG_MARKS_ENTRY,
  entryName,
  markFromText,
  markToText,
  poseFromEntry,
  poseToEntry,
  recordingToWpilog,
  topicMetadata,
  topicName,
  wpilogToKinetic,
} from '../src/lib/wpilogMap.ts';
import { parseRecording } from '../src/pages/logs/recording.ts';

const near = (a, b, msg) => {
  assert.equal(a.length, b.length, msg);
  a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-9, `${msg}: ${a} vs ${b}`));
};

const TOPICS = [
  { name: 'Shooter/Velocity', type: 'double', writable: false, meta: { role: 'measured', group: 'Shooter', units: 'ticks/s' } },
  { name: 'Shooter/AtSpeed', type: 'boolean', writable: false, meta: { role: 'atTarget', group: 'Shooter' } },
  { name: 'Telemetry/Status', type: 'string', writable: false, kind: 'telemetry' },
  { name: 'Drive/Wheels', type: 'double[]', writable: false },
  { name: 'Limelight/tags', type: 'string[]', writable: false },
  { name: 'Hub/Flags', type: 'boolean[]', writable: false },
  { name: 'Field/Overlay', type: 'json', writable: false, kind: 'field', meta: { frame: 'ftc' } },
  { name: 'Robot/Pose', type: 'double[]', writable: false, kind: 'pose', meta: { frame: 'pedro', robot: { w: 18, l: 18 } } },
];

/** A recording's JSONL text: hello, topics, values batches (one with loop-rate samples), and marks. */
function recordingText() {
  const line = (o) => JSON.stringify(o);
  const lines = [
    line({ lt: 1000, m: { t: 'hello', protocol: 1, server: 'kinetic-robot/test', ts: 0, robot: { name: 'Fixture' }, build: null, cameras: [], features: {} } }),
    line({ lt: 1000, m: { t: 'topics', topics: TOPICS } }),
    line({
      lt: 1100,
      m: {
        t: 'values',
        ts: 50100,
        v: {
          'Shooter/Velocity': 1200,
          'Shooter/AtSpeed': false,
          'Telemetry/Status': 'Ready',
          'Drive/Wheels': [0.5, -0.5, 0.25, -0.25],
          'Limelight/tags': ['7', '12'],
          'Hub/Flags': [true, false],
          'Field/Overlay': { ops: [{ op: 'circle', x: 1, y: 2, r: 3 }] },
          'Robot/Pose': [72, 36, Math.PI / 2, 1],
        },
      },
    }),
    // loop-rate samples: three samples 10 ms apart, the latest also in v
    line({ lt: 1200, m: { t: 'values', ts: 50200, v: { 'Shooter/Velocity': 1500, 'Shooter/AtSpeed': true }, h: { 'Shooter/Velocity': [[50180, 1300], [50190, 1400], [50200, 1500]] } } }),
    // a topic that was never announced, and text arriving on a number topic (left out)
    line({ lt: 1300, m: { t: 'values', ts: 50300, v: { 'Extra/Count': 3, 'Shooter/Velocity': 'oops', 'Robot/Pose': [0, 0, 0] } } }),
    line({ lt: 1150, mark: { kind: 'practice', label: 'AUTO', data: { phase: 'auto' } } }),
    line({ lt: 1250, mark: { kind: 'gain', label: 'kP 0.010 → 0.020' } }),
    line({ lt: 1300, m: { t: 'log', level: 'info', src: 'mark', msg: 'Intake jam' } }),
  ];
  return lines.join('\n') + '\n';
}

test('entry name is "/" + topic, and back', () => {
  assert.equal(entryName('Shooter/Velocity'), '/Shooter/Velocity');
  assert.equal(topicName('/Shooter/Velocity'), 'Shooter/Velocity');
  assert.equal(topicName('DS:enabled'), 'DS:enabled');
  assert.equal(topicName(entryName('/odd')), '/odd', 'only one slash is added and removed');
});

test('topic metadata carries source, kind, role, group, units, and frame (only the keys that are set)', () => {
  assert.deepEqual(topicMetadata(TOPICS[0]), { source: 'kinetic', role: 'measured', group: 'Shooter', units: 'ticks/s' });
  assert.deepEqual(topicMetadata(TOPICS[3]), { source: 'kinetic' });
  assert.deepEqual(topicMetadata(TOPICS[6]), { source: 'kinetic', kind: 'field', frame: 'ftc' });
  assert.deepEqual(topicMetadata(TOPICS[7]), { source: 'kinetic', kind: 'pose', units: 'm', frame: 'pedro' });
  assert.deepEqual(topicMetadata(TOPICS[7], 'in'), { source: 'kinetic', kind: 'pose', units: 'in', frame: 'pedro' });
  assert.deepEqual(topicMetadata(undefined), { source: 'kinetic' });
  // a frame on a plain value topic is not exported
  assert.deepEqual(topicMetadata({ name: 'x', type: 'double', writable: false, meta: { frame: 'ftc' } }), { source: 'kinetic' });
});

test('poses: [x, y, θ] in meters and radians by default, inches as an option, and back', () => {
  near(poseToEntry([72, 36, 1.5, 2]), [72 * 0.0254, 36 * 0.0254, 1.5], 'meters');
  near(poseToEntry([72, 36, 1.5], 'in'), [72, 36, 1.5], 'inches');
  near(poseFromEntry(poseToEntry([72, -36, -3])), [72, -36, -3], 'round trip in meters');
  near(poseFromEntry([1, 2, 3], 'in'), [1, 2, 3], 'inches back');
  assert.equal(METERS_PER_INCH, 0.0254);
  assert.equal(poseToEntry([1, 2]), null);
  assert.equal(poseToEntry('pose'), null);
  assert.equal(poseFromEntry([1, 'x', 3]), null);
});

test('a recording exports every topic type with "/" names, Kinetic metadata, and microsecond times', () => {
  const rec = parseRecording('fixture.jsonl', recordingText());
  const out = recordingToWpilog(rec);
  assert.deepEqual(out.entries, [...TOPICS.map((t) => '/' + t.name), '/Extra/Count', WPILOG_MARKS_ENTRY]);
  assert.deepEqual(out.skipped, []);
  assert.equal(out.skippedValues, 1, 'the text on the number topic');
  assert.equal(out.baseLt, 1000);
  const f = readWpilog(out.bytes);
  assert.equal(f.extraHeader, 'Kinetic');
  assert.equal(f.badRecords, 0);
  const byName = Object.fromEntries(f.entries.map((e) => [e.name, e]));
  assert.deepEqual(
    f.entries.map((e) => [e.name, e.type]),
    [
      ['/Shooter/Velocity', 'double'],
      ['/Shooter/AtSpeed', 'boolean'],
      ['/Telemetry/Status', 'string'],
      ['/Drive/Wheels', 'double[]'],
      ['/Limelight/tags', 'string[]'],
      ['/Hub/Flags', 'boolean[]'],
      ['/Field/Overlay', 'json'],
      ['/Robot/Pose', 'double[]'],
      ['/Extra/Count', 'double'],
      [WPILOG_MARKS_ENTRY, 'string'],
    ],
  );
  assert.deepEqual(parseWpilogMetadata(byName['/Shooter/Velocity'].metadata), { source: 'kinetic', role: 'measured', group: 'Shooter', units: 'ticks/s' });
  assert.deepEqual(parseWpilogMetadata(byName['/Robot/Pose'].metadata), { source: 'kinetic', kind: 'pose', units: 'm', frame: 'pedro' });
  // loop-rate samples one record each, timed like extractSeries (lt + ts offset), then the v-only value
  assert.deepEqual(byName['/Shooter/Velocity'].records, [
    { us: 100000, value: 1200 },
    { us: 180000, value: 1300 },
    { us: 190000, value: 1400 },
    { us: 200000, value: 1500 },
  ]);
  assert.deepEqual(byName['/Shooter/AtSpeed'].records, [{ us: 100000, value: false }, { us: 200000, value: true }]);
  assert.deepEqual(byName['/Limelight/tags'].records, [{ us: 100000, value: ['7', '12'] }]);
  assert.deepEqual(byName['/Hub/Flags'].records, [{ us: 100000, value: [true, false] }]);
  assert.deepEqual(JSON.parse(byName['/Field/Overlay'].records[0].value), { ops: [{ op: 'circle', x: 1, y: 2, r: 3 }] });
  near(byName['/Robot/Pose'].records[0].value, [72 * 0.0254, 36 * 0.0254, Math.PI / 2], 'pose in meters, no tags element');
  assert.deepEqual(byName['/Extra/Count'].records, [{ us: 300000, value: 3 }]);
  // every record was written: 14 values (8 + 4 + 2; the text on the number topic left out) and 3 marks
  assert.equal(f.entries.reduce((n, e) => n + e.records.length, 0), out.records);
  assert.equal(out.records, 17);
});

test('the export and import round trip every topic, its metadata, and its values', () => {
  const rec = parseRecording('fixture.jsonl', recordingText());
  const imp = wpilogToKinetic(readWpilog(recordingToWpilog(rec).bytes));
  assert.deepEqual(imp.skipped, []);
  assert.equal(imp.skippedRecords, 0);
  assert.equal(imp.truncated, false);
  assert.deepEqual(imp.kept, [...TOPICS.map((t) => '/' + t.name), '/Extra/Count', WPILOG_MARKS_ENTRY]);
  const byName = Object.fromEntries(imp.topics.map((t) => [t.topic.name, t]));
  assert.deepEqual(byName['Shooter/Velocity'].topic, { name: 'Shooter/Velocity', type: 'double', writable: false, meta: { role: 'measured', group: 'Shooter', units: 'ticks/s' } });
  assert.deepEqual(byName['Shooter/AtSpeed'].topic.meta, { role: 'atTarget', group: 'Shooter' });
  assert.equal(byName['Telemetry/Status'].topic.kind, 'telemetry');
  assert.deepEqual(byName['Field/Overlay'].topic, { name: 'Field/Overlay', type: 'json', writable: false, kind: 'field', meta: { frame: 'ftc' } });
  assert.deepEqual(byName['Robot/Pose'].topic, { name: 'Robot/Pose', type: 'double[]', writable: false, kind: 'pose', meta: { frame: 'pedro' } });
  assert.deepEqual(byName['Drive/Wheels'].topic, { name: 'Drive/Wheels', type: 'double[]', writable: false });
  assert.deepEqual(byName['Shooter/Velocity'].samples.map((s) => s.value), [1200, 1300, 1400, 1500]);
  assert.deepEqual(byName['Telemetry/Status'].samples, [{ us: 100000, value: 'Ready' }]);
  assert.deepEqual(byName['Drive/Wheels'].samples[0].value, [0.5, -0.5, 0.25, -0.25]);
  assert.deepEqual(byName['Limelight/tags'].samples[0].value, ['7', '12']);
  assert.deepEqual(byName['Hub/Flags'].samples[0].value, [true, false]);
  assert.deepEqual(byName['Field/Overlay'].samples[0].value, { ops: [{ op: 'circle', x: 1, y: 2, r: 3 }] }, 'json parsed back');
  near(byName['Robot/Pose'].samples[0].value, [72, 36, Math.PI / 2], 'pose back in inches');
  near(byName['Robot/Pose'].samples[1].value, [0, 0, 0], 'second pose');
});

test('a null in a number array (the robot sends NaN as null) exports as NaN and imports back as null', () => {
  const line = (o) => JSON.stringify(o);
  const text = [
    line({ lt: 1000, m: { t: 'topics', topics: [{ name: 'Limelight/det/rx', type: 'double[]', writable: false }] } }),
    line({ lt: 1100, m: { t: 'values', ts: 100, v: { 'Limelight/det/rx': [60.5, null, 62] } } }),
  ].join('\n') + '\n';
  const out = recordingToWpilog(parseRecording('nan.jsonl', text));
  assert.equal(out.skippedValues, 0, 'the record is kept');
  const imp = wpilogToKinetic(readWpilog(out.bytes));
  assert.deepEqual(imp.topics[0].samples[0].value, [60.5, null, 62]);
});

test('poses in inches export and import as inches', () => {
  const rec = parseRecording('fixture.jsonl', recordingText());
  const out = recordingToWpilog(rec, { poseUnits: 'in', extraHeader: 'Team 12345' });
  const f = readWpilog(out.bytes);
  assert.equal(f.extraHeader, 'Team 12345');
  const pose = f.entries.find((e) => e.name === '/Robot/Pose');
  assert.equal(parseWpilogMetadata(pose.metadata).units, 'in');
  assert.deepEqual(pose.records[0].value, [72, 36, Math.PI / 2]);
  const imp = wpilogToKinetic(f);
  assert.deepEqual(imp.topics.find((t) => t.topic.name === 'Robot/Pose').samples[0].value, [72, 36, Math.PI / 2]);
});

test('recording marks round trip through the one Kinetic/Marks string entry', () => {
  const rec = parseRecording('fixture.jsonl', recordingText());
  assert.equal(rec.marks.length, 3, 'two mark lines and one Kinetic.mark log message');
  const out = recordingToWpilog(rec);
  const f = readWpilog(out.bytes);
  const marksEntry = f.entries.filter((e) => e.name === WPILOG_MARKS_ENTRY);
  assert.equal(marksEntry.length, 1, 'one entry');
  assert.equal(marksEntry[0].type, 'string');
  assert.deepEqual(parseWpilogMetadata(marksEntry[0].metadata), { source: 'kinetic', format: 'mark' });
  assert.equal(marksEntry[0].records.length, 3, 'one record per mark');
  assert.deepEqual(JSON.parse(marksEntry[0].records[0].value), { kind: 'practice', label: 'AUTO', data: { phase: 'auto' } });

  const imp = wpilogToKinetic(f);
  assert.deepEqual(
    imp.marks,
    rec.marks.map((m) => {
      const back = { kind: m.kind, label: m.label, us: Math.round((m.lt - out.baseLt) * 1000) };
      if (m.data !== undefined) back.data = m.data;
      return back;
    }),
  );
  assert.deepEqual(imp.marks.map((m) => [m.us, m.kind, m.label]), [
    [150000, 'practice', 'AUTO'],
    [250000, 'gain', 'kP 0.010 → 0.020'],
    [300000, 'robot', 'Intake jam'],
  ]);
  // back on the recording's time axis: t from the first message is the same
  for (let i = 0; i < rec.marks.length; i++) {
    const t = (imp.marks[i].us / 1000 + out.baseLt - rec.entries[0].lt) / 1000;
    assert.ok(Math.abs(t - rec.marks[i].t) < 1e-9);
  }
});

test('a recording with marks only, or with nothing, still exports', () => {
  const marksOnly = recordingToWpilog({ entries: [], marks: [{ kind: 'note', label: 'Hello', lt: 500, t: 0 }] });
  assert.deepEqual(marksOnly.entries, [WPILOG_MARKS_ENTRY]);
  assert.equal(marksOnly.baseLt, 500);
  assert.deepEqual(wpilogToKinetic(readWpilog(marksOnly.bytes)).marks, [{ kind: 'note', label: 'Hello', us: 0 }]);
  const empty = recordingToWpilog({ entries: [] });
  assert.deepEqual([empty.entries, empty.records], [[], 0]);
  assert.deepEqual(readWpilog(empty.bytes).entries, []);
});

test('mark text: JSON of a known kind, plain text as a note, and unknown kinds skipped', () => {
  assert.equal(markToText({ kind: 'shot', label: 'Shot 3' }), '{"kind":"shot","label":"Shot 3"}');
  assert.deepEqual(markFromText(markToText({ kind: 'cue', label: 'Cue: 0:20 left', data: { s: 20 } })), { kind: 'cue', label: 'Cue: 0:20 left', data: { s: 20 } });
  assert.deepEqual(markFromText('Robot tipped'), { kind: 'note', label: 'Robot tipped' });
  assert.equal(markFromText(''), null);
  assert.equal(markFromText('{"kind":"future","label":"x"}'), null);
  assert.equal(markFromText('42'), null);
});

test("an import keeps other tools' supported entries and skips the rest, with reasons", () => {
  const w = new WpilogWriter('other tool');
  const ids = {
    nt: w.start('NT:/SmartDashboard/Speed', 'double'),
    ds: w.start('DS:enabled', 'boolean'),
    raw: w.start('/Camera/Frame', 'json'),
    marks: w.start(WPILOG_MARKS_ENTRY, 'string'),
    pose: w.start('/Odometry', 'double[]', { kind: 'pose', units: 'm' }),
    blank: w.start('/', 'double'),
  };
  w.append(ids.nt, 2.5, 10);
  w.append(ids.ds, true, 20);
  w.append(ids.raw, 'not json {', 30);
  w.append(ids.marks, 'Plain note', 40);
  w.append(ids.marks, '{"kind":"future","label":"later"}', 50);
  w.append(ids.pose, [1, 2, 3], 60);
  w.append(ids.blank, 1, 70);
  // The writer writes Kinetic's types only, so the other tools' types (float, int64, raw, struct) are added as bytes.
  const bytes = w.toBytes();
  const extra = [];
  const u32 = (n) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
  const lenStr = (s) => [...u32(Buffer.byteLength(s)), ...Buffer.from(s)];
  const f32 = Buffer.alloc(4);
  f32.writeFloatLE(0.25);
  const i64 = Buffer.alloc(8);
  i64.writeBigInt64LE(-7n);
  for (const [id, name, type, payload] of [
    [48, '/Gyro', 'float', [...f32]],
    [49, '/Ticks', 'int64', [...i64]],
    [50, '/Blob', 'raw', [1, 2]],
    // a struct Kinetic does not decode (WPILib geometry structs are imported: tests/lib/wpilogStruct.test.mjs)
    [51, '/Module', 'struct:SwerveModuleState', [1, 2]],
  ]) {
    const p = [0x00, ...u32(id), ...lenStr(name), ...lenStr(type), ...lenStr('')];
    extra.push(0x00, 0x00, p.length, 0, ...p, 0x00, id, payload.length, 80, ...payload);
  }
  const f = readWpilog(new Uint8Array([...bytes, ...extra]));
  const imp = wpilogToKinetic(f);
  assert.equal(imp.extraHeader, 'other tool');
  assert.deepEqual(imp.kept, ['NT:/SmartDashboard/Speed', 'DS:enabled', '/Camera/Frame', WPILOG_MARKS_ENTRY, '/Odometry', '/Gyro', '/Ticks']);
  assert.deepEqual(imp.skipped, [
    { name: '/', reason: 'it has no name' },
    { name: '/Blob', reason: 'Kinetic does not read type raw' },
    { name: '/Module', reason: 'Kinetic does not read type struct:SwerveModuleState' },
  ]);
  const byName = Object.fromEntries(imp.topics.map((t) => [t.topic.name, t]));
  assert.deepEqual(byName['NT:/SmartDashboard/Speed'].samples, [{ us: 10, value: 2.5 }]);
  assert.deepEqual(byName['DS:enabled'].samples, [{ us: 20, value: true }]);
  assert.deepEqual(byName['Camera/Frame'].samples, [{ us: 30, value: 'not json {' }], 'json that does not parse stays text');
  // not Kinetic's pose (no source): the values are left as written, and the units kept
  assert.deepEqual(byName.Odometry.samples, [{ us: 60, value: [1, 2, 3] }]);
  assert.deepEqual(byName.Odometry.topic.meta, { units: 'm' });
  assert.deepEqual(byName.Gyro, { topic: { name: 'Gyro', type: 'double', writable: false }, samples: [{ us: 80, value: 0.25 }] });
  assert.deepEqual(byName.Ticks, { topic: { name: 'Ticks', type: 'double', writable: false }, samples: [{ us: 80, value: -7 }] });
  assert.deepEqual(imp.marks, [{ kind: 'note', label: 'Plain note', us: 40 }]);
  assert.equal(imp.skippedRecords, 1, 'the unknown mark kind');
});

test('an entry started again under the same name merges, and a different type is skipped', () => {
  const w = new WpilogWriter();
  const a = w.start('/A', 'double');
  w.append(a, 2, 200);
  w.finish(a, 250);
  const b = w.start('/A', 'double');
  w.append(b, 1, 100);
  w.append(b, 3, 300);
  const c = w.start('/A', 'string');
  w.append(c, 'x', 400);
  const imp = wpilogToKinetic(readWpilog(w.toBytes()));
  assert.equal(imp.topics.length, 1);
  assert.deepEqual(imp.topics[0].samples.map((s) => [s.us, s.value]), [[100, 1], [200, 2], [300, 3]], 'merged in time order');
  assert.deepEqual(imp.skipped, [{ name: '/A', reason: 'it was started again as string, a different type' }]);
});

test('a Kinetic pose in meters comes back in inches, and a pose record that is not [x, y, θ] is counted', () => {
  const w = new WpilogWriter();
  const p = w.start('/Robot/Pose', 'double[]', { source: 'kinetic', kind: 'pose', units: 'm' });
  w.append(p, [0.0254, 0, 0], 1);
  w.append(p, [1], 2);
  const imp = wpilogToKinetic(readWpilog(w.toBytes()));
  near(imp.topics[0].samples[0].value, [1, 0, 0], 'meters to inches');
  assert.equal(imp.topics[0].samples.length, 1);
  assert.equal(imp.skippedRecords, 1);
});
