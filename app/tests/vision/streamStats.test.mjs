// Unit tests for pages/vision/streamStats.ts, the Vision page cards' pure math (VISION-TOOLS-SPEC §4.5; item 7c plan
// S17, correction C11): the /api/info camera list with caps and live counters, the kbps total and its 2 Mbps warning
// (the edge does not warn), missing counters, the one-viewer advice, the det/ rows (the cluster id and the range), and
// the USB and exposure hints at their edges.  Synthetic values only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const S = await import('../../src/pages/vision/streamStats.ts');

const cam = (name, live, stream) => ({ name, url: `/camera/${name.toLowerCase()}`, ...(live ? { live } : {}), ...(stream ? { stream } : {}) });

// ------------------------------------------------------------------------------------------------ cameras and kbps

test('totalKbps adds every camera that reports counters and skips the rest', () => {
  const list = [cam('Front', { fps: 10, kbps: 800.5, viewers: 1 }), cam('Back', { fps: 5, kbps: 400, viewers: 2 }), cam('Limelight')];
  assert.equal(S.totalKbps(list), 1200.5);
  assert.equal(S.totalKbps([cam('Front', { fps: 0, kbps: 0, viewers: 0 })]), 0, 'zero is a reported total');
});

test('missing or broken counters read as not reported (null)', () => {
  assert.equal(S.totalKbps([]), null);
  assert.equal(S.totalKbps([cam('Limelight'), cam('Webcam 1')]), null);
  assert.equal(S.liveCounters(cam('A', { fps: 10, kbps: 'x', viewers: 1 })), null, 'a counter that is not a number');
  assert.equal(S.liveCounters(cam('A', { fps: 10, kbps: 5 })), null, 'a missing counter');
  assert.equal(S.liveCounters(undefined), null);
  assert.deepEqual(S.liveCounters(cam('A', { fps: 9.5, kbps: 12, viewers: 1.6 })), { fps: 9.5, kbps: 12, viewers: 2 });
  assert.equal(S.totalKbps([cam('A', { fps: 1, kbps: Number.NaN, viewers: 1 })]), null);
});

test('the bandwidth warning starts above 2 Mbps: 2000 kbps does not warn, 2000.1 does', () => {
  assert.equal(S.BANDWIDTH_WARN_KBPS, 2000);
  assert.equal(S.bandwidthWarning(2000), false);
  assert.equal(S.bandwidthWarning(2000.1), true);
  assert.equal(S.bandwidthWarning(1999), false);
  assert.equal(S.bandwidthWarning(null), false, 'an unknown total never warns');
  const two = [cam('A', { fps: 10, kbps: 1000, viewers: 1 }), cam('B', { fps: 10, kbps: 1000, viewers: 1 })];
  assert.equal(S.bandwidthWarning(S.totalKbps(two)), false);
  two[1].live.kbps = 1000.5;
  assert.equal(S.bandwidthWarning(S.totalKbps(two)), true);
});

test('kbpsText: kbps below 1000, Mbps from 1000', () => {
  assert.equal(S.kbpsText(850.4), '850 kbps');
  assert.equal(S.kbpsText(2000), '2.0 Mbps');
  assert.equal(S.kbpsText(2412), '2.4 Mbps');
  assert.equal(S.kbpsText(Number.NaN), '–');
});

test('parseCameraList keeps the caps and counters that are numbers and skips bad entries', () => {
  const list = S.parseCameraList([
    { name: 'Front', url: '/camera/front', stream: { maxFps: 10, maxWidthPx: 640, quality: 50 }, live: { fps: 9.8, kbps: 700, viewers: 1 } },
    { name: 'Limelight', url: 'http://192.0.2.1:5800/stream.mjpg', stream: { maxFps: 'fast' }, live: { fps: 1 } },
    { name: 7, url: '/x' },
    null,
  ]);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], { name: 'Front', url: '/camera/front', stream: { maxFps: 10, maxWidthPx: 640, quality: 50 }, live: { fps: 9.8, kbps: 700, viewers: 1 } });
  assert.deepEqual(list[1], { name: 'Limelight', url: 'http://192.0.2.1:5800/stream.mjpg' });
  assert.deepEqual(S.parseCameraList(undefined), []);
});

test('camerasChanged: a counter, a cap, a name, or an address change counts; the same answer again does not', () => {
  const base = [cam('Front', { fps: 9, kbps: 900, viewers: 1 }, { maxFps: 10 }), cam('Limelight')];
  assert.equal(S.camerasChanged(base, S.parseCameraList(structuredClone(base))), false, 'the same answer');
  assert.equal(S.camerasChanged(base, [cam('Front', { fps: 9, kbps: 901, viewers: 1 }, { maxFps: 10 }), cam('Limelight')]), true, 'kbps');
  assert.equal(S.camerasChanged(base, [cam('Front', { fps: 9, kbps: 900, viewers: 2 }, { maxFps: 10 }), cam('Limelight')]), true, 'viewers');
  assert.equal(S.camerasChanged(base, [cam('Front', { fps: 9, kbps: 900, viewers: 1 }, { maxFps: 5 }), cam('Limelight')]), true, 'a cap');
  assert.equal(S.camerasChanged(base, [base[0]]), true, 'a camera gone');
  assert.equal(S.camerasChanged(base, [base[0], { ...base[1], url: '/camera/ll' }]), true, 'an address');
  // broken counters read as none, so they are no change from none
  assert.equal(S.camerasChanged([cam('A')], [cam('A', { fps: 1 })]), false);
});

test('a newer answer that lists a camera without counters drops its older ones (never shown as live)', () => {
  const hello = [cam('Front', { fps: 9, kbps: 900, viewers: 3 }, { maxFps: 10 })];
  const newer = S.parseCameraList([{ name: 'Front', url: '/camera/front' }]);
  assert.equal(S.camerasChanged(hello, newer), true, 'the poller takes the newer answer');
  assert.equal(newer[0].live, undefined);
  assert.equal(newer[0].stream, undefined);
  assert.equal(S.totalKbps(newer), null);
  assert.deepEqual(hello[0].live, { fps: 9, kbps: 900, viewers: 3 }, 'the input is not changed');
});

test('withoutCounters drops the live counters (competition mode) and keeps the caps', () => {
  const list = [cam('Front', { fps: 9, kbps: 900, viewers: 1 }, { maxFps: 10 }), cam('Limelight')];
  const off = S.withoutCounters(list);
  assert.equal(off[0].live, undefined);
  assert.deepEqual(off[0].stream, { maxFps: 10 });
  assert.equal(off[1], list[1]);
  assert.equal(S.totalKbps(off), null);
  assert.ok(list[0].live, 'the input is not changed');
});

test('the one-viewer advice names FTC Dashboard and Panels from hello.coexist, once each', () => {
  assert.deepEqual(S.viewerTools([{ id: 'panels' }, { id: 'nextFtc' }, { id: 'ftcDashboard' }, { id: 'panels' }]), ['FTC Dashboard', 'Panels']);
  assert.deepEqual(S.viewerTools([{ id: 'ftcDashboardLimelight' }]), []);
  assert.deepEqual(S.viewerTools(undefined), []);
  assert.equal(S.oneViewerLine([]), '');
  assert.match(S.oneViewerLine(['FTC Dashboard']), /^FTC Dashboard is also in this robot code\. View each camera in one tool at a time/);
  assert.match(S.oneViewerLine(['FTC Dashboard', 'Panels']), /^FTC Dashboard and Panels are also/);
});

// ------------------------------------------------------------------------------------------------ detections

test('readDetectionRows: parallel det/ arrays, the range, the cluster id, and skipped entries', () => {
  const v = {
    'Cam/det/id': [7, -1, 9, 11],
    'Cam/det/x': [3, 0, 'bad', 1],
    'Cam/det/y': [4, 10, 1, 1],
    'Cam/det/z': [0, 0, 1, 1],
    'Cam/det/yaw': [5],
    'Cam/det/margin': [40.5, null],
  };
  const rows = S.readDetectionRows(v, 'Cam');
  assert.equal(rows.length, 3, 'the entry whose x is not a number is skipped');
  assert.equal(rows[0].id, 7);
  assert.equal(rows[0].range, 5);
  assert.equal(rows[0].yaw, 5);
  assert.ok(Number.isNaN(rows[0].pitch), 'a missing angle array reads NaN');
  assert.equal(rows[0].margin, 40.5);
  assert.equal(rows[1].cluster, true);
  assert.equal(rows[1].id, S.CLUSTER_DET_ID);
  assert.ok(Number.isNaN(rows[1].margin));
  assert.equal(rows[2].id, 11);
  assert.deepEqual(S.readDetectionRows({ 'Cam/det/id': [1] }, 'Cam'), [], 'no position arrays: no rows');
});

test('detectionSources lists the names with det/id, once each', () => {
  assert.deepEqual(S.detectionSources(['Limelight/det/id', 'Limelight/det/x', 'Front/det/id', 'front/det/id', 'Blobs/box/cx']), ['Front', 'Limelight']);
});

// ------------------------------------------------------------------------------------------------ hints

test('USB hints: YUY2 above about 640 x 360, MJPEG below about 432 x 240, none at or between the edges', () => {
  const ids = (w, h) => S.usbHints(w, h).map((x) => x.id);
  assert.deepEqual(ids(640, 360), [], '640 x 360 is not above the edge');
  assert.deepEqual(ids(641, 360), ['yuy2Large']);
  assert.deepEqual(ids(1280, 720), ['yuy2Large']);
  assert.deepEqual(ids(432, 240), [], '432 x 240 is not below the edge');
  assert.deepEqual(ids(431, 240), ['mjpegSmall']);
  assert.deepEqual(ids(320, 240), ['mjpegSmall']);
  assert.deepEqual(ids(480, 270), []);
  assert.deepEqual(ids(undefined, 240), [], 'no size, no hint');
  assert.deepEqual(ids(0, 0), []);
  assert.match(S.usbHints(1280, 720)[0].text, /^At 1280 x 720, a YUY2/);
});

test('exposure hints: low fps under 20 when known, and the motion blur hint always', () => {
  const ids = (fps) => S.exposureHints(fps).map((x) => x.id);
  assert.deepEqual(ids(19.9), ['lowFps', 'motionBlur']);
  assert.deepEqual(ids(20), ['motionBlur']);
  assert.deepEqual(ids(undefined), ['motionBlur']);
  assert.deepEqual(ids(0), ['motionBlur'], 'zero fps is not a measurement');
});
