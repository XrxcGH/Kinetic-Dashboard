// recorderVideo.* IPC tests (item 7c S32, VISION-TOOLS-SPEC §4.7, 7c C13): electron/ipc/video.ts against a temp
// userData folder (loaded as it is through ../practice/seasonHooks.mjs with its stub 'electron' module).  Append,
// list, readIndex, and readFrame round trip; a recording outside the recordings folder and a camera name that is not a
// plain file-name part are refused; the cap counts every camera and answers capped; and the five channels are real
// handlers spread into electron/ipc/index.ts, none of them pending.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../practice/seasonHooks.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-video-'));
globalThis.__kineticUserData = userData;

const { videoHandlers: h, videoCameraName, videoRecordingFile, shutdownVideo, VIDEO_FRAME_MAX_BYTES } = await import('../../electron/ipc/video.ts');
const { PENDING_HANDLERS } = await import('../../electron/ipc/pending.ts');
const { VIDEO_SIDECAR_MAX_BYTES } = await import('../../shared/ipc.ts');

after(async () => {
  await shutdownVideo();
  fs.rmSync(userData, { recursive: true, force: true });
});

const dir = path.join(userData, 'recordings');
fs.mkdirSync(dir, { recursive: true });
/** A recording file as recorder.start makes it. */
function recording(name) {
  const file = path.join(dir, `${name}.jsonl`);
  fs.writeFileSync(file, '{"lt":0,"m":{"t":"values","ts":0,"v":{}}}\n');
  return file;
}
/** A fake JPEG of n bytes (SOI marker, then a fill byte, then EOI). */
function jpeg(n, fill = 7) {
  const b = new Uint8Array(n).fill(fill);
  b[0] = 0xff;
  b[1] = 0xd8;
  b[n - 2] = 0xff;
  b[n - 1] = 0xd9;
  return b;
}

test('append, list, readIndex, and readFrame round trip', async () => {
  const rec = recording('rec-roundtrip');
  const a = jpeg(100, 1);
  const b = jpeg(250, 2);
  const c = jpeg(80, 3);
  const r1 = await h['recorderVideo.append'](rec, 'Webcam', 1000.5, a);
  assert.deepEqual(r1.entry, { lt: 1000.5, off: 0, len: 100 });
  assert.equal(r1.capped, false);
  const r2 = await h['recorderVideo.append'](rec, 'Webcam', 1200, b);
  assert.deepEqual(r2.entry, { lt: 1200, off: 100, len: 250 });
  const r3 = await h['recorderVideo.append'](rec, 'Limelight', 1100, c);
  assert.deepEqual(r3.entry, { lt: 1100, off: 0, len: 80 });
  // bytes counts both files of every camera.
  const idxBytes = ['{"lt":1000.5,"off":0,"len":100}\n', '{"lt":1200,"off":100,"len":250}\n', '{"lt":1100,"off":0,"len":80}\n'].reduce((n, l) => n + l.length, 0);
  assert.equal(r3.bytes, 100 + 250 + 80 + idxBytes);

  // The files sit next to the recording: <recording>.<camera>.mjpeg and <recording>.<camera>.frames.jsonl.
  await h['recorderVideo.close'](rec);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith('rec-roundtrip.')).sort(), [
    'rec-roundtrip.Limelight.frames.jsonl',
    'rec-roundtrip.Limelight.mjpeg',
    'rec-roundtrip.Webcam.frames.jsonl',
    'rec-roundtrip.Webcam.mjpeg',
    'rec-roundtrip.jsonl',
  ]);
  assert.equal(fs.readFileSync(path.join(dir, 'rec-roundtrip.Webcam.frames.jsonl'), 'utf8'), '{"lt":1000.5,"off":0,"len":100}\n{"lt":1200,"off":100,"len":250}\n');

  const list = await h['recorderVideo.list'](rec);
  assert.deepEqual(
    list.map((v) => [v.camera, v.frames]),
    [
      ['Limelight', 1],
      ['Webcam', 2],
    ],
  );
  assert.equal(list[0].bytes, 80 + '{"lt":1100,"off":0,"len":80}\n'.length);
  const web = list.find((v) => v.camera === 'Webcam');
  assert.equal(web.file, path.join(dir, 'rec-roundtrip.Webcam.mjpeg'));
  assert.equal(web.indexFile, path.join(dir, 'rec-roundtrip.Webcam.frames.jsonl'));
  assert.equal(web.bytes, fs.statSync(web.file).size + fs.statSync(web.indexFile).size);
  assert.equal(list.reduce((n, v) => n + v.bytes, 0), r3.bytes);

  const index = await h['recorderVideo.readIndex'](rec, 'Webcam');
  assert.deepEqual(index, [
    { lt: 1000.5, off: 0, len: 100 },
    { lt: 1200, off: 100, len: 250 },
  ]);
  for (const [e, want] of [
    [index[0], a],
    [index[1], b],
  ]) {
    const got = await h['recorderVideo.readFrame'](rec, 'Webcam', e.off, e.len);
    assert.ok(got instanceof Uint8Array);
    assert.deepEqual(Buffer.from(got), Buffer.from(want));
  }

  // After close, a later append opens the files again and goes on at the end.
  const r4 = await h['recorderVideo.append'](rec, 'Webcam', 1400, jpeg(10));
  assert.deepEqual(r4.entry, { lt: 1400, off: 350, len: 10 });
  await h['recorderVideo.close'](rec);
  // A recording without video lists nothing, and a camera without frames has an empty index.
  const plain = recording('rec-plain');
  assert.deepEqual(await h['recorderVideo.list'](plain), []);
  assert.deepEqual(await h['recorderVideo.readIndex'](plain, 'Webcam'), []);
  await h['recorderVideo.close'](plain);
});

test('a torn last index line is skipped and the index comes back in lt order', async () => {
  const rec = recording('rec-torn');
  fs.writeFileSync(path.join(dir, 'rec-torn.Webcam.frames.jsonl'), '{"lt":300,"off":20,"len":10}\n{"lt":100,"off":0,"len":20}\n{"lt":4');
  assert.deepEqual(await h['recorderVideo.readIndex'](rec, 'Webcam'), [
    { lt: 100, off: 0, len: 20 },
    { lt: 300, off: 20, len: 10 },
  ]);
});

test('a recording outside the recordings folder is refused', async () => {
  const outside = [
    path.join(userData, 'elsewhere.jsonl'),
    path.join(userData, 'other', 'x.jsonl'),
    path.join(dir, '..', 'x.jsonl'),
    path.join(dir, 'sub', 'x.jsonl'),
    path.join(os.tmpdir(), 'x.jsonl'),
  ];
  for (const bad of outside) {
    assert.throws(() => videoRecordingFile(bad), /not in the recordings folder/, bad);
    await assert.rejects(async () => h['recorderVideo.append'](bad, 'Webcam', 1, jpeg(10)), /not in the recordings folder/, bad);
    await assert.rejects(async () => h['recorderVideo.list'](bad), /not in the recordings folder/, bad);
    await assert.rejects(async () => h['recorderVideo.readIndex'](bad, 'Webcam'), /not in the recordings folder/, bad);
    await assert.rejects(async () => h['recorderVideo.readFrame'](bad, 'Webcam', 0, 1), /not in the recordings folder/, bad);
    await assert.rejects(async () => h['recorderVideo.close'](bad), /not in the recordings folder/, bad);
  }
  // Not a recording: another extension, or a sidecar index.
  for (const bad of [path.join(dir, 'x.txt'), path.join(dir, 'x.Webcam.frames.jsonl'), path.join(dir, 'x.mjpeg')]) {
    assert.throws(() => videoRecordingFile(bad), /Not a recording file/, bad);
  }
  // Relative paths, NUL, and non-strings.
  assert.throws(() => videoRecordingFile('recordings/x.jsonl'), /absolute path/);
  assert.throws(() => videoRecordingFile(`${dir}${path.sep}x\0.jsonl`), /empty or invalid/);
  assert.throws(() => videoRecordingFile(42), /must be a string/);
  assert.equal(videoRecordingFile(path.join(dir, 'good.jsonl')), path.join(dir, 'good.jsonl'));
  // A name that only starts with two dots is a plain file in the folder, not a way up.
  assert.equal(videoRecordingFile(path.join(dir, '..take2.jsonl')), path.join(dir, '..take2.jsonl'));
  // Nothing was written outside the folder.
  assert.ok(!fs.existsSync(path.join(userData, 'elsewhere.Webcam.mjpeg')));
  assert.ok(!fs.existsSync(path.join(userData, 'other')));
});

test('a camera name must be a plain file-name part', async () => {
  const rec = recording('rec-names');
  for (const bad of ['../x', '..', '.', 'a/b', 'a\\b', 'a.b', '', ' lead', 'trail ', 'c:x', 'x'.repeat(65), 'a\0b', 'é']) {
    assert.throws(() => videoCameraName(bad), /Invalid camera name/, JSON.stringify(bad));
    await assert.rejects(async () => h['recorderVideo.append'](rec, bad, 1, jpeg(10)), /Invalid camera name/, JSON.stringify(bad));
    await assert.rejects(async () => h['recorderVideo.readIndex'](rec, bad), /Invalid camera name/);
    await assert.rejects(async () => h['recorderVideo.readFrame'](rec, bad, 0, 1), /Invalid camera name/);
  }
  assert.throws(() => videoCameraName(7), /must be a string/);
  for (const good of ['Webcam', 'Limelight', 'Front cam 2', 'arm_cam-1', 'x'.repeat(64)]) assert.equal(videoCameraName(good), good);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith('rec-names.')), ['rec-names.jsonl'], 'no file for a refused name');
});

test('frames must be JPEG bytes and reads stay inside the file', async () => {
  const rec = recording('rec-args');
  await assert.rejects(async () => h['recorderVideo.append'](rec, 'Webcam', 1, 'not bytes'), /must be bytes/);
  await assert.rejects(async () => h['recorderVideo.append'](rec, 'Webcam', 1, new Uint8Array([1, 2, 3, 4])), /not a JPEG/);
  await assert.rejects(async () => h['recorderVideo.append'](rec, 'Webcam', 1, jpeg(VIDEO_FRAME_MAX_BYTES + 1)), /larger than 4 MB/);
  await assert.rejects(async () => h['recorderVideo.append'](rec, 'Webcam', Number.NaN, jpeg(10)), /lt must be a number/);
  await h['recorderVideo.append'](rec, 'Webcam', 5, jpeg(40));
  await assert.rejects(async () => h['recorderVideo.readFrame'](rec, 'Webcam', 30, 20), /past the end/);
  await assert.rejects(async () => h['recorderVideo.readFrame'](rec, 'Webcam', 0, 0), /len must be/);
  await assert.rejects(async () => h['recorderVideo.readFrame'](rec, 'Webcam', -1, 4), /whole number/);
  await assert.rejects(async () => h['recorderVideo.readFrame'](rec, 'Webcam', 0, VIDEO_FRAME_MAX_BYTES + 1), /len must be/);
  await h['recorderVideo.close'](rec);
});

test('the cap counts every camera of the recording together and answers capped', async () => {
  const rec = recording('rec-cap');
  // A first camera's file already near the cap (a sparse file, so the test writes almost nothing).
  const front = path.join(dir, 'rec-cap.Front.mjpeg');
  fs.writeFileSync(front, '');
  fs.truncateSync(front, VIDEO_SIDECAR_MAX_BYTES - 1000);
  const ok = await h['recorderVideo.append'](rec, 'Back', 1, jpeg(400));
  assert.equal(ok.capped, false);
  assert.equal(ok.bytes, VIDEO_SIDECAR_MAX_BYTES - 1000 + 400 + '{"lt":1,"off":0,"len":400}\n'.length);
  // The next frame of the other camera would pass the cap: nothing is written and every later frame is capped too.
  const before = fs.statSync(front).size;
  const capped = await h['recorderVideo.append'](rec, 'Front', 2, jpeg(600));
  assert.deepEqual(capped, { bytes: ok.bytes, capped: true });
  assert.equal(fs.statSync(front).size, before, 'nothing appended at the cap');
  assert.ok(!fs.existsSync(path.join(dir, 'rec-cap.Front.frames.jsonl')), 'no index created at the cap');
  const later = await h['recorderVideo.append'](rec, 'Back', 3, jpeg(10));
  assert.equal(later.capped, true, 'a small frame after the cap is refused too');
  assert.deepEqual(await h['recorderVideo.readIndex'](rec, 'Back'), [{ lt: 1, off: 0, len: 400 }]);
  await h['recorderVideo.close'](rec);
});

test('the five recorderVideo channels are real handlers spread into index.ts, none pending', () => {
  const channels = ['recorderVideo.append', 'recorderVideo.close', 'recorderVideo.list', 'recorderVideo.readIndex', 'recorderVideo.readFrame'];
  assert.deepEqual(Object.keys(h).sort(), [...channels].sort());
  for (const ch of channels) {
    assert.equal(typeof h[ch], 'function', ch);
    assert.ok(!(ch in PENDING_HANDLERS), `${ch} is still pending`);
  }
  assert.ok(!Object.keys(PENDING_HANDLERS).some((ch) => ch.startsWith('recorderVideo.')));
  // The contract's recorderVideo block has exactly these methods.
  const ipc = fs.readFileSync(path.join(APP, 'shared/ipc.ts'), 'utf8');
  const block = ipc.slice(ipc.indexOf('  recorderVideo: {'), ipc.indexOf('\n  };', ipc.indexOf('  recorderVideo: {')));
  const methods = [...block.matchAll(/^ {4}(\w+)\(/gm)].map((m) => `recorderVideo.${m[1]}`);
  assert.deepEqual(methods.sort(), [...channels].sort());
  // electron/ipc/index.ts imports the handlers and spreads them before the pending stubs.
  const index = fs.readFileSync(path.join(APP, 'electron/ipc/index.ts'), 'utf8');
  assert.match(index, /^import \{ videoHandlers \} from '\.\/video';$/m);
  const spread = index.indexOf('  ...videoHandlers,\n');
  assert.ok(spread > 0, 'the ...videoHandlers spread line');
  assert.ok(spread < index.indexOf('  ...PENDING_HANDLERS,'), 'spread before ...PENDING_HANDLERS');
  // pending.ts no longer mentions the namespace.
  assert.ok(!fs.readFileSync(path.join(APP, 'electron/ipc/pending.ts'), 'utf8').includes('recorderVideo'));
});
