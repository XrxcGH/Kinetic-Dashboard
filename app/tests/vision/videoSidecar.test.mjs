// Camera video sidecar tests (item 7c S32, VISION-TOOLS-SPEC §4.7): the pure parts of src/robot/videoSidecar.ts (camera
// file-name parts, the fps and width limits, the capture loop with fake sources and a fake clock, the capped note) and
// the loop writing through the real recorderVideo handlers (electron/ipc/video.ts, loaded through
// ../practice/seasonHooks.mjs with its stub 'electron'): index lines and offsets, and the cap across two cameras.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../practice/seasonHooks.mjs';

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-sidecar-'));
globalThis.__kineticUserData = userData;

const S = await import('../../src/robot/videoSidecar.ts');
const { videoHandlers: h, shutdownVideo } = await import('../../electron/ipc/video.ts');
const { VIDEO_SIDECAR_MAX_BYTES, VIDEO_SIDECAR_MAX_FPS, VIDEO_SIDECAR_MAX_WIDTH } = await import('../../shared/ipc.ts');

after(async () => {
  await shutdownVideo();
  fs.rmSync(userData, { recursive: true, force: true });
});

const dir = path.join(userData, 'recordings');
fs.mkdirSync(dir, { recursive: true });

/** A fake JPEG of n bytes. */
function jpeg(n, fill = 7) {
  const b = new Uint8Array(n).fill(fill);
  b[0] = 0xff;
  b[1] = 0xd8;
  return b;
}

/** A fake camera: grab returns a JPEG of `size` bytes (or what `grab` says), counting grabs and closes. */
function fakeSource(camera, { fps = VIDEO_SIDECAR_MAX_FPS, size = 100, grab } = {}) {
  const s = {
    camera,
    fps,
    grabs: 0,
    closed: 0,
    async grab() {
      s.grabs++;
      return grab ? grab(s.grabs) : jpeg(size);
    },
    close() {
      s.closed++;
    },
  };
  return s;
}

/** Runs the loop on a fake clock: a tick every `step` ms for `ms` ms, each tick's grabs and appends finished first. */
async function run(sidecar, clock, ms, step = 10) {
  for (let t = 0; t < ms; t += step) {
    sidecar.tick();
    await sidecar.idle();
    clock.t += step;
  }
}

/** Sidecar deps around a fake clock; append defaults to an in-memory store. */
function deps(clock, append) {
  const notes = [];
  const appended = [];
  const changes = [];
  return {
    notes,
    appended,
    changes,
    d: {
      now: () => clock.t,
      note: (label, lt) => notes.push({ label, lt }),
      onChange: (s) => changes.push(s),
      append:
        append ??
        (async (camera, lt, data) => {
          appended.push({ camera, lt, len: data.byteLength });
          return { entry: { lt, off: 0, len: data.byteLength }, bytes: appended.reduce((n, a) => n + a.len, 0), capped: false };
        }),
    },
  };
}

test('camera names become plain file-name parts, unique per recording', () => {
  assert.equal(S.sidecarCameraName('Webcam'), 'Webcam');
  assert.equal(S.sidecarCameraName('Front cam 2'), 'Front cam 2');
  assert.equal(S.sidecarCameraName('../evil'), '___evil');
  assert.equal(S.sidecarCameraName('a/b\\c.d'), 'a_b_c_d');
  assert.equal(S.sidecarCameraName('   '), 'camera');
  assert.equal(S.sidecarCameraName(''), 'camera');
  assert.equal(S.sidecarCameraName('x'.repeat(90)).length, 64);
  assert.deepEqual(S.uniqueCameraNames(['Cam.1', 'Cam/1', 'cam_1', 'Other']), ['Cam_1', 'Cam_1_2', 'cam_1_3', 'Other']);
  // Every cleaned name passes the main process's check.
  for (const n of ['..', '.', 'é', ' lead', 'x'.repeat(70), 'a:b']) assert.match(S.sidecarCameraName(n), /^[A-Za-z0-9_-][A-Za-z0-9 _-]{0,63}$/, n);
});

test('the fps and width limits', () => {
  assert.equal(VIDEO_SIDECAR_MAX_FPS, 5);
  assert.equal(VIDEO_SIDECAR_MAX_WIDTH, 640);
  assert.equal(S.captureFps(), 5);
  assert.equal(S.captureFps(30), 5);
  assert.equal(S.captureFps(2), 2);
  assert.equal(S.captureFps(0), 5);
  assert.equal(S.captureFps(Number.NaN), 5);
  assert.equal(S.frameIntervalMs(30), 200);
  assert.equal(S.frameIntervalMs(2), 500);
  assert.deepEqual(S.scaledSize(1280, 720), { width: 640, height: 360 });
  assert.deepEqual(S.scaledSize(1920, 1080), { width: 640, height: 360 });
  assert.deepEqual(S.scaledSize(320, 240), { width: 320, height: 240 });
  assert.deepEqual(S.scaledSize(640, 480), { width: 640, height: 480 });
  assert.deepEqual(S.scaledSize(1000, 1, 2000), { width: 640, height: 1 }, 'a larger max never passes the limit');
  assert.equal(S.scaledSize(0, 480), null);
  assert.equal(S.scaledSize(640, 0), null);
});

test('the loop records each camera at most at its frame rate, with lt from the recording clock', async () => {
  const clock = { t: 5000 };
  const fast = fakeSource('Fast', { fps: 30 });
  const slow = fakeSource('Slow', { fps: 2 });
  const x = deps(clock);
  const side = new S.VideoSidecar([fast, slow], x.d);
  await run(side, clock, 2000);
  const fastFrames = x.appended.filter((a) => a.camera === 'Fast');
  const slowFrames = x.appended.filter((a) => a.camera === 'Slow');
  // 2 s at 5 fps (the limit, not 30) and at 2 fps: one frame at the start of each interval.
  assert.equal(fastFrames.length, 10);
  assert.equal(slowFrames.length, 4);
  for (const list of [fastFrames, slowFrames]) {
    for (let i = 1; i < list.length; i++) assert.ok(list[i].lt - list[i - 1].lt >= (list === fastFrames ? 200 : 500));
  }
  assert.equal(fastFrames[0].lt, 5000, 'lt is the clock when the frame was grabbed');
  assert.equal(side.status.frames, 14);
  assert.deepEqual(side.status.cameras, ['Fast', 'Slow']);
  await side.stop();
  assert.equal(side.status.stopped, true);
  assert.equal(fast.closed, 1);
  assert.equal(slow.closed, 1);
  assert.deepEqual(x.notes, [], 'a normal stop writes no note');
  // Nothing more after stop.
  side.tick();
  await side.idle();
  assert.equal(x.appended.length, 14);
});

test('a camera with no picture yet is tried again next interval and not counted', async () => {
  const clock = { t: 0 };
  const src = fakeSource('Webcam', { grab: (n) => (n < 3 ? null : jpeg(50)) });
  const x = deps(clock);
  const side = new S.VideoSidecar([src], x.d);
  await run(side, clock, 1000);
  assert.equal(src.grabs, 5);
  assert.equal(x.appended.length, 3);
  assert.equal(x.appended[0].lt, 400);
  await side.stop();
});

test('appended frames get index lines with running offsets per camera (real handlers)', async () => {
  const rec = path.join(dir, 'rec-index.jsonl');
  fs.writeFileSync(rec, '');
  const clock = { t: 1000 };
  const a = fakeSource('Webcam', { size: 120 });
  const b = fakeSource('Limelight', { size: 70 });
  const x = deps(clock, (camera, lt, data) => h['recorderVideo.append'](rec, camera, lt, data));
  const side = new S.VideoSidecar([a, b], x.d);
  await run(side, clock, 1000);
  await side.stop();
  await h['recorderVideo.close'](rec);
  const web = await h['recorderVideo.readIndex'](rec, 'Webcam');
  const ll = await h['recorderVideo.readIndex'](rec, 'Limelight');
  assert.deepEqual(web, [0, 1, 2, 3, 4].map((i) => ({ lt: 1000 + i * 200, off: i * 120, len: 120 })));
  assert.deepEqual(ll, [0, 1, 2, 3, 4].map((i) => ({ lt: 1000 + i * 200, off: i * 70, len: 70 })));
  // One index line per frame, in the .frames.jsonl next to the recording.
  const lines = fs.readFileSync(path.join(dir, 'rec-index.Webcam.frames.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 5);
  assert.deepEqual(JSON.parse(lines[1]), { lt: 1200, off: 120, len: 120 });
  assert.equal(fs.statSync(path.join(dir, 'rec-index.Webcam.mjpeg')).size, 600);
  const list = await h['recorderVideo.list'](rec);
  assert.equal(side.status.bytes, list.reduce((n, v) => n + v.bytes, 0));
});

test('at the cap across two cameras the video stops quietly with one note (real handlers)', async () => {
  const rec = path.join(dir, 'rec-cap.jsonl');
  fs.writeFileSync(rec, '');
  // Leave room for a few frames: earlier video of this recording takes the rest (a sparse file).
  const earlier = path.join(dir, 'rec-cap.Earlier.mjpeg');
  fs.writeFileSync(earlier, '');
  fs.truncateSync(earlier, VIDEO_SIDECAR_MAX_BYTES - 1000);
  const clock = { t: 0 };
  const a = fakeSource('Webcam', { size: 400 });
  const b = fakeSource('Limelight', { size: 400 });
  const x = deps(clock, (camera, lt, data) => h['recorderVideo.append'](rec, camera, lt, data));
  const side = new S.VideoSidecar([a, b], x.d);
  await run(side, clock, 2000);
  // Two 400-byte frames (plus their index lines) fit in the last 1000 bytes, one per camera; the third reaches the cap.
  assert.equal(side.status.frames, 2);
  assert.equal(side.status.capped, true);
  assert.equal(side.status.stopped, true);
  assert.deepEqual(side.status.cameras, []);
  assert.ok(side.status.bytes <= VIDEO_SIDECAR_MAX_BYTES);
  assert.deepEqual(x.notes, [{ label: S.VIDEO_CAP_NOTE, lt: 200 }]);
  assert.equal(S.VIDEO_CAP_NOTE, 'Camera video stopped at the 200 MB size cap. The recording went on without video.');
  assert.equal(a.closed, 1);
  assert.equal(b.closed, 1);
  // Quiet: no more grabs after the cap.
  const grabs = a.grabs + b.grabs;
  await run(side, clock, 1000);
  assert.equal(a.grabs + b.grabs, grabs);
  await side.stop();
  assert.equal(x.notes.length, 1, 'stop after the cap adds no second note');
  await h['recorderVideo.close'](rec);
  assert.ok(S.sidecarAtCap(side.status.bytes), 'a saved sidecar this full reads as capped in the list');
});

test('the capped note is written once even when both cameras hear capped', async () => {
  const clock = { t: 0 };
  let calls = 0;
  const x = deps(clock, async () => {
    calls++;
    return { bytes: 42, capped: true };
  });
  const side = new S.VideoSidecar([fakeSource('A'), fakeSource('B')], x.d);
  side.tick();
  await side.idle();
  assert.equal(calls, 2, 'both cameras were in flight');
  assert.equal(x.notes.length, 1);
  assert.equal(x.notes[0].label, S.VIDEO_CAP_NOTE);
  assert.equal(side.status.capped, true);
  assert.equal(side.status.bytes, 42);
});

test('a camera that cannot be grabbed is dropped with a note; an append error stops the video with a note', async () => {
  const clock = { t: 0 };
  const bad = fakeSource('Bad', {
    grab: () => {
      throw new Error('no CORS header');
    },
  });
  const good = fakeSource('Good');
  const x = deps(clock);
  const side = new S.VideoSidecar([bad, good], x.d);
  await run(side, clock, 600);
  assert.deepEqual(x.notes.map((n) => n.label), ['Camera video of Bad stopped: no CORS header']);
  assert.deepEqual(side.status.cameras, ['Good']);
  assert.equal(side.status.stopped, false);
  assert.equal(bad.closed, 1);
  assert.equal(x.appended.length, 3);
  await side.stop();

  const y = deps(clock, async () => {
    throw new Error('disk full');
  });
  const side2 = new S.VideoSidecar([fakeSource('Webcam')], y.d);
  await run(side2, clock, 600);
  assert.deepEqual(y.notes.map((n) => n.label), ['Camera video stopped: disk full']);
  assert.equal(side2.status.stopped, true);
  assert.equal(side2.status.error, 'Camera video stopped: disk full');
});

test('a sidecar with no camera is stopped from the start', () => {
  const side = new S.VideoSidecar([], deps({ t: 0 }).d);
  assert.equal(side.status.stopped, true);
});

test('sidecar index files are told apart from recordings in the list', () => {
  const names = new Set(['rec-1', 'rec-1.Webcam.frames', 'rec-1.Front cam.frames', 'notes.frames', 'other.Webcam.frames']);
  assert.equal(S.isSidecarIndexName('rec-1.Webcam.frames', names), true);
  assert.equal(S.isSidecarIndexName('rec-1.Front cam.frames', names), true);
  assert.equal(S.isSidecarIndexName('rec-1', names), false);
  assert.equal(S.isSidecarIndexName('notes.frames', names), false, 'a recording named like an index with no recording beside it stays');
  assert.equal(S.isSidecarIndexName('other.Webcam.frames', names), false);
  assert.equal(S.sidecarAtCap(VIDEO_SIDECAR_MAX_BYTES - 1024), true);
  assert.equal(S.sidecarAtCap(VIDEO_SIDECAR_MAX_BYTES / 2), false);
  assert.equal(S.VIDEO_CAP_MB, 200);
});

test('stop() takes effect at once: a frame in flight that hears capped or fails adds no note', async () => {
  const clock = { t: 0 };
  for (const outcome of ['capped', 'error']) {
    let release;
    const gate = new Promise((r) => (release = r));
    const x = deps(clock, async () => {
      await gate;
      if (outcome === 'error') throw new Error('closed');
      return { bytes: 1, capped: true };
    });
    const side = new S.VideoSidecar([fakeSource('Webcam')], x.d);
    side.tick();
    const stopped = side.stop();
    assert.equal(side.status.stopped, true, 'stopped before the frame in flight finishes');
    release();
    await stopped;
    assert.deepEqual(x.notes, [], outcome);
    assert.equal(side.status.capped, false);
  }
});

test('halt() stops the video early with one note and the reason in the status (competition mode)', async () => {
  const clock = { t: 700 };
  const src = fakeSource('Webcam');
  const x = deps(clock);
  const side = new S.VideoSidecar([src], x.d);
  await run(side, clock, 400);
  const frames = side.status.frames;
  side.halt(S.VIDEO_COMPETITION_NOTE);
  side.halt(S.VIDEO_COMPETITION_NOTE);
  assert.deepEqual(x.notes, [{ label: S.VIDEO_COMPETITION_NOTE, lt: clock.t }], 'one note, at the recording clock');
  assert.equal(side.status.stopped, true);
  assert.equal(side.status.error, S.VIDEO_COMPETITION_NOTE);
  assert.equal(side.status.capped, false);
  assert.equal(src.closed, 1);
  await run(side, clock, 400);
  assert.equal(side.status.frames, frames, 'no frame after halt');
  await side.stop();
  assert.equal(x.notes.length, 1, 'stop after halt adds no note');
});
