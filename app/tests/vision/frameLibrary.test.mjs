// Frame library and sidecar playback tests (item 7c S33, VISION-TOOLS-SPEC §4.7): the pure parts in
// src/pages/vision/frameLibraryModel.ts.  The nearest frame with the sync offset (clamped to ±500 ms), an index of mixed
// sources in time order, the telemetry snapshot at a time in a recording, no frames, the replay's start time, the
// recording file of a replay, which recorded camera a view plays, evenly spaced frames, the store's cap, and the JSON
// export.  Synthetic fixtures only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../practice/seasonHooks.mjs';

const M = await import('../../src/pages/vision/frameLibraryModel.ts');

const index = [
  { lt: 1000, off: 0, len: 10 },
  { lt: 1200, off: 10, len: 10 },
  { lt: 1400, off: 20, len: 10 },
  { lt: 3000, off: 30, len: 10 },
];

test('nearest frame: exact, between (the nearer one), and a tie takes the earlier', () => {
  assert.equal(M.nearestFrameIndex(index, 1200), 1);
  assert.equal(M.nearestFrameIndex(index, 1290), 1);
  assert.equal(M.nearestFrameIndex(index, 1310), 2);
  assert.equal(M.nearestFrameIndex(index, 1300), 1);
  assert.equal(M.nearestFrameIndex(index, -50), 0);
  assert.equal(M.nearestFrameIndex(index, 99999), 3);
});

test('nearest frame with the sync offset: positive shows a later frame, and the offset is clamped to ±500 ms', () => {
  assert.equal(M.nearestFrame(index, 1000, 0).entry.lt, 1000);
  assert.equal(M.nearestFrame(index, 1000, 200).entry.lt, 1200);
  assert.equal(M.nearestFrame(index, 1400, -200).entry.lt, 1200);
  // 2000 is past the limit: 1000 + 500 = 1500, nearest 1400
  const f = M.nearestFrame(index, 1000, 2000);
  assert.equal(f.entry.lt, 1400);
  assert.equal(f.gapMs, -100);
  assert.equal(M.clampOffset(-777), -500);
  assert.equal(M.clampOffset(123), 120);
  assert.equal(M.clampOffset(Number.NaN), 0);
  assert.equal(M.offsetText(120), '+120 ms');
  assert.equal(M.offsetText(0), '0 ms');
  assert.match(M.offsetText(-40), /^.40 ms$/);
});

test('a far frame reports its gap, so the viewer can say no frame is near', () => {
  const f = M.nearestFrame(index, 2200);
  assert.equal(f.entry.lt, 1400);
  assert.ok(Math.abs(f.gapMs) > M.FRAME_GAP_NOTE_MS - 300);
  const g = M.nearestFrame(index, 1700, 0);
  assert.equal(g.entry.lt, 1400);
  assert.equal(g.gapMs, -300);
});

test('no frames: nothing to show, nothing spaced, and an empty library exports no frames', () => {
  assert.equal(M.nearestFrameIndex([], 1000), -1);
  assert.equal(M.nearestFrame([], 1000, 100), null);
  assert.deepEqual(M.evenlySpaced([], 10), []);
  assert.equal(M.pickSidecarCamera([], 'Webcam'), null);
  const j = JSON.parse(M.frameLibraryJson([], 0));
  assert.equal(j.kind, M.FRAME_LIBRARY_FILE_KIND);
  assert.deepEqual(j.frames, []);
});

test('an index of mixed sources is sorted by time (then id), and the counts add up', () => {
  const mk = (id, source, wallMs) => ({ id, source, wallMs, telemetry: {} });
  const sorted = M.buildFrameIndex([mk('c', 'sidecar', 3000), mk('a', 'app', 1000), mk('l', 'limelight', 2000), mk('b', 'app', 1000)]);
  assert.deepEqual(
    sorted.map((e) => e.id),
    ['a', 'b', 'l', 'c'],
  );
  assert.deepEqual(M.frameCounts(sorted), { app: 2, limelight: 1, sidecar: 1 });
});

const lines = [
  { lt: 500, m: { t: 'hello', robot: { name: 'Demo' } } },
  { lt: 600, m: { t: 'values', ts: 1, v: { 'Limelight/tx': 1.5, 'Limelight/valid': true, 'Drive/pose': [1, 2, 3] } } },
  { lt: 800, mark: { kind: 'note', label: 'x' } },
  { lt: 900, m: { t: 'values', ts: 2, v: { 'Limelight/tx': 2.25, Big: { nested: 1 } } } },
  { lt: 1500, m: { t: 'values', ts: 3, v: { 'Limelight/tx': 9 } } },
];

test('the telemetry snapshot at a time: the latest value of each topic at or before it, objects left out', () => {
  assert.deepEqual(M.telemetryAt(lines, 550), {});
  assert.deepEqual(M.telemetryAt(lines, 700), { 'Drive/pose': [1, 2, 3], 'Limelight/tx': 1.5, 'Limelight/valid': true });
  const at1000 = M.telemetryAt(lines, 1000);
  assert.equal(at1000['Limelight/tx'], 2.25);
  assert.equal('Big' in at1000, false);
  // out of order lines (a file opened as it is): the later lt still wins
  assert.equal(M.telemetryAt([...lines].reverse(), 1000)['Limelight/tx'], 2.25);
  const keys = M.keyTelemetry(at1000, 2).map(([k]) => k);
  assert.deepEqual(keys, ['Limelight/tx', 'Limelight/valid']);
  assert.equal(M.telemetryText([1.23456, 2, 3, 4, 5]), '[1.235, 2, 3, 4, …]');
  assert.equal(M.telemetryText(null), '–');
});

test('a live snapshot keeps numbers, booleans, text, and plain arrays, by name, capped', () => {
  const snap = M.snapshotTelemetry({ b: true, a: 1, c: 'x'.repeat(500), d: [1, 'mixed'], e: { o: 1 }, f: Number.POSITIVE_INFINITY });
  assert.deepEqual(Object.keys(snap), ['a', 'b', 'c', 'f']);
  assert.equal(snap.f, null);
  assert.ok(snap.c.length <= M.TELEMETRY_MAX_TEXT);
  const many = Object.fromEntries(Array.from({ length: M.TELEMETRY_MAX_TOPICS + 20 }, (_, i) => [`t${String(i).padStart(4, '0')}`, i]));
  assert.equal(Object.keys(M.snapshotTelemetry(many)).length, M.TELEMETRY_MAX_TOPICS);
});

test('the replay start time: the earliest replayed line, from entries or from the JSONL text', () => {
  assert.equal(M.replayStartLt(lines), 500);
  assert.equal(M.replayStartLt([{ lt: 5, mark: {} }]), null);
  const text = [JSON.stringify({ lt: 40, mark: { kind: 'note' } }), JSON.stringify(lines[1]), '{"lt": 7, "m": {"t":', JSON.stringify(lines[0]), ''].join('\n');
  assert.equal(M.startLtOfRecordingText(text), 500);
  assert.equal(M.startLtOfRecordingText(''), null);
});

test('the recording file of a replay or a viewer, and which recorded camera a view plays', () => {
  const listed = [
    { name: 'recording-2026-01-10_14-00-27', file: 'C:/u/recordings/recording-2026-01-10_14-00-27.jsonl' },
    { name: 'practice', file: 'C:/u/recordings/practice.jsonl' },
  ];
  assert.equal(M.recordingFileFor('practice', listed), listed[1].file);
  assert.equal(M.recordingFileFor('D:/elsewhere/practice.jsonl', listed), listed[1].file);
  assert.equal(M.recordingFileFor('missing', listed), null);
  assert.equal(M.recordingDisplayName('C:\\a\\b\\take.jsonl'), 'take');
  assert.equal(M.pickSidecarCamera(['Limelight', 'Webcam'], 'Webcam'), 'Webcam');
  // a robot camera name is matched by its file-name part ("Front.cam" was recorded as "Front_cam")
  assert.equal(M.pickSidecarCamera(['Limelight', 'Front_cam'], 'Front.cam'), 'Front_cam');
  assert.equal(M.pickSidecarCamera(['Limelight', 'Webcam'], undefined, ['Webcam', 'Limelight']), 'Webcam');
  assert.equal(M.pickSidecarCamera(['Webcam', 'Limelight'], undefined, [], true), 'Limelight');
  assert.equal(M.pickSidecarCamera(['Webcam'], 'Other'), 'Webcam');
});

test('evenly spaced frames include both ends, and the store keeps the newest frames in time order', () => {
  const idx = Array.from({ length: 11 }, (_, i) => i);
  assert.deepEqual(M.evenlySpaced(idx, 3), [0, 5, 10]);
  assert.deepEqual(M.evenlySpaced(idx, 1), [5]);
  assert.equal(M.evenlySpaced(idx, 50).length, 11);
  const lib = M.createFrameLibrary(3);
  let calls = 0;
  const off = lib.subscribe(() => calls++);
  lib.add([{ source: 'app', wallMs: 30, telemetry: {} }, { source: 'sidecar', wallMs: 10, telemetry: {} }]);
  const r = lib.add([{ source: 'limelight', wallMs: 20, telemetry: {} }, { source: 'app', wallMs: 40, telemetry: {} }]);
  assert.equal(r.dropped, 1);
  assert.deepEqual(
    lib.list().map((e) => e.wallMs),
    [20, 30, 40],
  );
  lib.remove(lib.list()[0].id);
  assert.equal(lib.list().length, 2);
  lib.clear();
  assert.equal(lib.list().length, 0);
  off();
  assert.equal(calls, 4);
});

test('the export keeps the telemetry and the picture as a data URL; a sidecar frame gets its wall time from the name', () => {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const j = JSON.parse(
    M.frameLibraryJson([
      { id: 'x', source: 'app', wallMs: Date.UTC(2026, 0, 10), camera: 'Webcam', image: { bytes, mime: 'image/png', width: 2, height: 1 }, telemetry: { a: 1 } },
      { id: 'y', source: 'limelight', wallMs: Date.UTC(2026, 0, 9), telemetry: {}, note: 'kept on the Limelight' },
    ]),
  );
  assert.deepEqual(
    j.frames.map((f) => f.id),
    ['y', 'x'],
  );
  assert.equal(j.frames[1].image.dataUrl, `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`);
  assert.deepEqual(j.frames[1].telemetry, { a: 1 });
  assert.equal('image' in j.frames[0], false);
  const start = M.stampWallMs('recording-2026-01-10_14-00-27');
  assert.equal(start, new Date(2026, 0, 10, 14, 0, 27).getTime());
  assert.equal(M.sidecarWallMs('recording-2026-01-10_14-00-27', 1000, 3500), start + 2500);
  assert.equal(M.sidecarWallMs('practice', 1000, 3500, 42), 42);
  assert.equal(M.sidecarWallMs('practice', 1000, 3500), null);
  assert.equal(M.imageExtension('image/jpeg'), 'jpg');
});
