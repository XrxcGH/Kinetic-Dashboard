// Calibration check math (VISION-TOOLS-SPEC §4.6 and V28; item 11 plan S33): src/tuning/calibrationCheck.ts.  Reading
// the synthetic MRCAL, SDK XML, and 3DF Zephyr files in tests/fixtures/vision/calibration, the checks (reprojection
// error, field of view against a datasheet, principal point, aspect, and the SDK's default fx = fy = 578.272), and the
// SDK XML entry, pinned in sdk-entry-expected.xml and read back.  Synthetic values only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const K = await import('../../src/tuning/calibrationCheck.ts');
const M = await import('../../src/field/cameraModel.ts');

const read = (name) => readFileSync(new URL(`../fixtures/vision/calibration/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const near = (a, b, msg, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const only = (r) => {
  assert.equal(r.ok, true, r.error);
  assert.equal(r.calibrations.length, 1);
  return r.calibrations[0];
};
const statusOf = (check, id) => check.items.find((i) => i.id === id).status;
/** A plain calibration, for the checks. */
const cal = (over = {}) => ({
  source: 'sdk',
  widthPx: 640,
  heightPx: 480,
  fx: 600,
  fy: 600,
  cx: 320,
  cy: 240,
  distortion: [],
  reprojectionErrorPx: null,
  camera: null,
  lensModel: null,
  notes: [],
  ...over,
});

test('MRCAL OPENCV8: intrinsics, size, and all 8 distortion terms in OpenCV order; comments skipped', () => {
  const text = read('mrcal-opencv8.cameramodel');
  assert.equal(K.detectCalibrationFormat(text, 'cam.cameramodel'), 'mrcal');
  const c = only(K.parseCalibration(text, 'cam.cameramodel'));
  assert.equal(c.source, 'mrcal');
  assert.equal(c.lensModel, 'LENSMODEL_OPENCV8');
  assert.deepEqual([c.widthPx, c.heightPx, c.fx, c.fy, c.cx, c.cy], [640, 480, 612.5, 611.9, 322.4, 238.7]);
  assert.deepEqual(c.distortion, [0.0812, -0.1934, 0.00042, -0.00031, 0.0571, 0.0012, -0.0021, 0.0034]);
  assert.equal(c.reprojectionErrorPx, null, 'a camera model holds no reprojection error');
  assert.deepEqual(c.notes, []);
});

test('MRCAL: OPENCV12 drops its thin-prism terms with a note, a splined model is refused, and a wrong count is caught', () => {
  const c = only(K.parseCalibration(read('mrcal-opencv12.cameramodel')));
  assert.deepEqual(c.distortion, [0.11, -0.22, 0.001, 0.002, 0.05, 0.01, -0.02, 0.03]);
  assert.equal(c.notes.length, 1);
  assert.match(c.notes[0], /last 4/);
  const s = K.parseCalibration(read('mrcal-splined.cameramodel'));
  assert.equal(s.ok, false);
  assert.match(s.error, /LENSMODEL_SPLINED_STEREOGRAPHIC/);
  assert.match(s.error, /OPENCV8/);
  const bad = K.parseMrcal("{ 'lensmodel': 'LENSMODEL_OPENCV5', 'intrinsics': [ 600, 600, 320, 240, 0.1,], 'imagersize': [640, 480] }");
  assert.equal(bad.ok, false);
  assert.match(bad.error, /9 numbers, but the file has 5/);
  const pin = only(K.parseMrcal("{ 'lensmodel': 'LENSMODEL_PINHOLE', 'intrinsics': [ 600, 601, 320, 240,], 'imagersize': [640, 480] }"));
  assert.deepEqual(pin.distortion, []);
});

test('MRCAL: the reprojection error comes from pasted mrcal-calibrate-cameras output, or from the caller', () => {
  const text = `${read('mrcal-opencv8.cameramodel')}\n## RMS reprojection error: 0.41 pixels\n`;
  assert.equal(only(K.parseCalibration(text)).reprojectionErrorPx, 0.41);
  assert.equal(only(K.parseCalibration(read('mrcal-opencv8.cameramodel'), '', { reprojectionErrorPx: 0.7 })).reprojectionErrorPx, 0.7);
});

test('SDK XML: every camera and size, camelCase or underscore names, the f suffix, and comments and removals skipped', () => {
  const r = K.parseCalibration(read('sdk-team.xml'), 'teamwebcamcalibrations.xml');
  assert.equal(r.ok, true);
  assert.equal(r.calibrations.length, 3, 'the commented-out camera and the remove="true" entry are skipped');
  const [a, b, d] = r.calibrations;
  assert.deepEqual(a.camera, { vid: '0x1234', pid: '0x0ABC' });
  assert.deepEqual([a.widthPx, a.heightPx, a.fx, a.fy, a.cx, a.cy], [640, 480, 655.25, 654.75, 318.5, 243.25]);
  assert.deepEqual(a.distortion, [0.0521, -0.1478, 0, 0, 0.0913, 0, 0, 0]);
  assert.deepEqual([b.widthPx, b.heightPx, b.fx, b.fy, b.cx, b.cy], [1280, 720, 980.5, 980.1, 642.2, 357.6]);
  assert.deepEqual(b.distortion, [0.06, -0.15, 0.001, -0.002, 0.09]);
  assert.deepEqual(d.camera, { vid: 'Generic', pid: '0x0042' });
  assert.ok(K.isDefaultFocal(d));
});

test('SDK XML: a file with every entry commented out, or an entry missing a value, gives a clear error', () => {
  const empty = K.parseCalibration("<?xml version='1.0'?>\n<Calibrations>\n<!-- <Camera vid=\"1\" pid=\"2\"><Calibration size=\"640 480\" focalLength=\"1, 1\" principalPoint=\"1, 1\"/></Camera> -->\n</Calibrations>\n");
  assert.equal(empty.ok, false);
  assert.match(empty.error, /no calibration entries/);
  const missing = K.parseSdkXml('<Calibrations><Camera vid="1" pid="2"><Calibration size="640 480" focalLength="600, 600"/></Camera></Calibrations>');
  assert.equal(missing.ok, false);
  assert.match(missing.error, /principalPoint/);
});

test('3DF Zephyr: fx, fy, cx, cy, and k1 to k3, p1, p2 from XML elements or value lines; the size from the file or the caller', () => {
  const x = only(K.parseCalibration(read('zephyr-calibration.xml'), 'calibration.xml'));
  assert.equal(x.source, 'zephyr');
  assert.deepEqual([x.widthPx, x.heightPx, x.fx, x.fy, x.cx, x.cy], [800, 600, 702.4, 703.1, 398.6, 302.9]);
  assert.deepEqual(x.distortion, [-0.0185, 1.0398, 0, 0, -2.9045], 'k1, k2, p1, p2, k3');
  const noSize = K.parseCalibration(read('zephyr-values.txt'));
  assert.equal(noSize.ok, false);
  assert.match(noSize.error, /image size/);
  const t = only(K.parseCalibration(read('zephyr-values.txt'), '', { sizePx: { width: 800, height: 600 } }));
  assert.deepEqual([t.fx, t.fy, t.cx, t.cy, t.widthPx, t.heightPx], [x.fx, x.fy, x.cx, x.cy, 800, 600]);
  assert.deepEqual(t.distortion, x.distortion);
  const attrs = only(K.parseZephyr('<Camera fx="500" fy="501" cx="320" cy="240" width="640" height="480"/>'));
  assert.deepEqual([attrs.fx, attrs.fy, attrs.cx, attrs.cy], [500, 501, 320, 240]);
  const missing = K.parseZephyr('fx = 500\nfy = 500\ncx = 320\n', { sizePx: { width: 640, height: 480 } });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /cy/);
});

test('an empty or unknown file is refused with words a team can act on', () => {
  assert.equal(K.parseCalibration('   ').ok, false);
  const u = K.parseCalibration('hello');
  assert.equal(u.ok, false);
  assert.match(u.error, /MRCAL/);
  assert.equal(K.detectCalibrationFormat('hello'), null);
});

test('number lists: commas or spaces, an f suffix, and a bad number rejects the list', () => {
  assert.deepEqual(K.parseNumberList('622.001f, 622.001f'), [622.001, 622.001]);
  assert.deepEqual(K.parseNumberList(' 640 480 '), [640, 480]);
  assert.deepEqual(K.parseNumberList('1e-3, -2'), [0.001, -2]);
  assert.equal(K.parseNumberList('1, x'), null);
});

test('field of view: the same as the shared camera model, plus the diagonal', () => {
  const c = cal({ fx: 500, fy: 500 });
  const f = K.calibrationFov(c);
  const m = M.fovFromIntrinsics(K.toIntrinsics(c));
  near(f.hfovDeg, (m.hfovRad * 180) / Math.PI, 'hfov');
  near(f.vfovDeg, (m.vfovRad * 180) / Math.PI, 'vfov');
  near(f.hfovDeg, (2 * Math.atan(320 / 500) * 180) / Math.PI, 'hfov by hand');
  near(f.dfovDeg, (2 * Math.atan(400 / 500) * 180) / Math.PI, 'dfov by hand (half diagonal 400 px)');
});

test('a good calibration passes every check it can make, and skips the ones it has no data for', () => {
  const c = K.checkCalibration(cal());
  assert.deepEqual(
    c.items.map((i) => [i.id, i.status]),
    [
      ['values', 'pass'],
      ['reprojection', 'skip'],
      ['fov', 'skip'],
      ['principalPoint', 'pass'],
      ['aspect', 'pass'],
      ['defaultFocal', 'pass'],
    ],
  );
  assert.equal(c.worst, 'pass');
  for (const i of c.items) assert.ok(i.text.length > 0, `${i.id} has words`);
});

test('reprojection error: under 1 px passes, 1 px or more is flagged', () => {
  assert.equal(statusOf(K.checkCalibration(cal({ reprojectionErrorPx: 0.35 })), 'reprojection'), 'pass');
  assert.equal(statusOf(K.checkCalibration(cal({ reprojectionErrorPx: 0.999 })), 'reprojection'), 'pass');
  const high = K.checkCalibration(cal({ reprojectionErrorPx: 1.4 }));
  assert.equal(statusOf(high, 'reprojection'), 'warn');
  assert.equal(high.worst, 'warn');
  assert.match(high.items.find((i) => i.id === 'reprojection').text, /1\.40 px/);
  assert.equal(statusOf(K.checkCalibration(cal({ reprojectionErrorPx: -0.2 })), 'reprojection'), 'skip', 'a negative error is not a measurement');
});

test('field of view: within 10 degrees of the datasheet passes; 10 or more off is flagged, naming the axis', () => {
  // fx 600 at 640 wide: horizontal 56.1 degrees, vertical 43.6, diagonal 67.4
  const f = K.calibrationFov(cal());
  assert.equal(statusOf(K.checkCalibration(cal(), { hfovDeg: f.hfovDeg + 9.9 }), 'fov'), 'pass');
  const off = K.checkCalibration(cal(), { hfovDeg: f.hfovDeg - 1, dfovDeg: f.dfovDeg + 10 });
  assert.equal(statusOf(off, 'fov'), 'warn');
  const text = off.items.find((i) => i.id === 'fov').text;
  assert.match(text, /diagonal/);
  assert.doesNotMatch(text, /horizontal/, 'only the axis that is off is named');
  assert.equal(statusOf(K.checkCalibration(cal(), { vfovDeg: 78 }), 'fov'), 'warn');
  assert.equal(statusOf(K.checkCalibration(cal(), { hfovDeg: null, vfovDeg: 0 }), 'fov'), 'skip', 'no datasheet values');
});

test('principal point: within 5% of the width and height of the center passes; farther is flagged', () => {
  assert.equal(statusOf(K.checkCalibration(cal({ cx: 320 + 32, cy: 240 - 24 })), 'principalPoint'), 'pass');
  const off = K.checkCalibration(cal({ cx: 320 + 40 }));
  assert.equal(statusOf(off, 'principalPoint'), 'warn');
  assert.match(off.items.find((i) => i.id === 'principalPoint').text, /40\.0 px right and 0\.0 px down/);
  assert.equal(statusOf(K.checkCalibration(cal({ cy: 240 - 25 })), 'principalPoint'), 'warn');
});

test('aspect: fx / fy from 0.99 to 1.01 passes; outside is flagged', () => {
  assert.equal(statusOf(K.checkCalibration(cal({ fx: 605.9, fy: 600 })), 'aspect'), 'pass');
  assert.equal(statusOf(K.checkCalibration(cal({ fx: 594.1, fy: 600 })), 'aspect'), 'pass');
  assert.equal(statusOf(K.checkCalibration(cal({ fx: 607, fy: 600 })), 'aspect'), 'warn');
  assert.equal(statusOf(K.checkCalibration(cal({ fx: 593, fy: 600 })), 'aspect'), 'warn');
});

test('the SDK default fx = fy = 578.272 is flagged as uncalibrated', () => {
  assert.equal(K.CALIBRATION_LIMITS.defaultFocalPx, 578.272);
  const d = K.checkCalibration(cal({ fx: 578.272, fy: 578.272 }));
  assert.equal(statusOf(d, 'defaultFocal'), 'warn');
  assert.match(d.items.find((i) => i.id === 'defaultFocal').text, /578\.272/);
  assert.equal(statusOf(K.checkCalibration(cal({ fx: 578.272, fy: 590 })), 'defaultFocal'), 'pass');
});

test('values that cannot be used fail and skip the rest', () => {
  for (const over of [{ fx: 0 }, { fy: -5 }, { cx: 700 }, { cy: 0 }, { widthPx: 0 }, { fx: Number.NaN }]) {
    const c = K.checkCalibration(cal(over));
    assert.equal(c.worst, 'fail', JSON.stringify(over));
    assert.equal(statusOf(c, 'values'), 'fail');
    assert.ok(c.items.slice(1).every((i) => i.status === 'skip'));
    assert.equal(c.fov, null);
  }
});

test('SDK XML entry: pinned to the SDK file layout and read back to the same values', () => {
  const c = only(K.parseCalibration(read('mrcal-opencv8.cameramodel')));
  const entry = K.sdkCalibrationEntry(c, { vid: '0x1234', pid: '0x0ABC' }, 'Synthetic camera, calibrated with MRCAL');
  const file = K.sdkCalibrationFile([entry]);
  assert.equal(file, read('sdk-entry-expected.xml'));
  const back = only(K.parseCalibration(file));
  assert.equal(back.source, 'sdk');
  assert.deepEqual(back.camera, { vid: '0x1234', pid: '0x0ABC' });
  assert.deepEqual([back.widthPx, back.heightPx, back.fx, back.fy, back.cx, back.cy], [c.widthPx, c.heightPx, c.fx, c.fy, c.cx, c.cy]);
  assert.deepEqual(back.distortion, c.distortion);
});

test('SDK XML entry: 8 distortion terms always, attributes escaped, and USB ids checked', () => {
  const z = only(K.parseCalibration(read('zephyr-calibration.xml')));
  const entry = K.sdkCalibrationEntry(z, { vid: 'A"B', pid: '0x0001' });
  assert.match(entry, /distortionCoefficients="-0\.0185, 1\.0398, 0, 0, -2\.9045, 0, 0, 0"/);
  assert.match(entry, /vid="A&quot;B"/);
  assert.deepEqual(K.sdkDistortion({ distortion: [1, 2, 3, 4, 5, 6, 7, 8, 9] }), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.doesNotMatch(K.sdkCalibrationEntry(z, { vid: '1', pid: '2' }), /<!--/, 'no comment line when none is given');
  for (const c of ['a -- b --- c', 'ends in a dash -', 'x----']) {
    const line = K.sdkCalibrationEntry(z, { vid: '1', pid: '2' }, c).split('\n')[0];
    const inner = /^<!-- (.*) -->$/.exec(line)?.[1] ?? '';
    assert.ok(inner && !inner.includes('--') && !inner.endsWith('-'), `a well-formed comment: ${line}`);
  }
  for (const ok of ['0x046D', '0x82d', '1133', 'Logitech']) assert.ok(K.usbIdOk(ok), ok);
  for (const bad of ['', '0x12345', 'Logi<tech', '12-34']) assert.ok(!K.usbIdOk(bad), bad);
});
