// Calibration check view tests (VISION-TOOLS-SPEC §4.6 and V28; item 11 plan S34): the pure parts in
// src/pages/vision/calibrationCheckModel.ts.  The words for every check and status, the typed boxes read into the
// math's options, a synthetic SDK file with several entries picked one at a time, Kinetic's calls from the S33 review
// (only unusable values fail; the principal point past 5% of the width or height, and every other problem, warns), and
// the output: the SDK entry pinned in tests/fixtures/vision/calibration/sdk-entry-expected.xml's layout, a whole file,
// and the reasons it is refused.  Synthetic only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const V = await import('../../src/pages/vision/calibrationCheckModel.ts');
const K = await import('../../src/tuning/calibrationCheck.ts');

const read = (name) => readFileSync(new URL(`../fixtures/vision/calibration/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const statusOf = (check, id) => check.items.find((i) => i.id === id).status;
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

test('every check and status has words, so no status is shown by color alone', () => {
  const c = K.checkCalibration(cal(), { hfovDeg: 56 });
  for (const it of c.items) assert.ok(V.CHECK_LABELS[it.id], `a label for ${it.id}`);
  assert.deepEqual(Object.keys(V.CHECK_LABELS).sort(), ['aspect', 'defaultFocal', 'fov', 'principalPoint', 'reprojection', 'values']);
  assert.deepEqual(V.STATUS_WORDS, { pass: 'Pass', warn: 'Warning', fail: 'Fail', skip: 'Not checked' });
  assert.deepEqual(Object.keys(V.SOURCE_LABELS).sort(), ['mrcal', 'sdk', 'zephyr']);
});

test('typed boxes: empty is not given, a bad box is named and left out, the size needs both boxes', () => {
  assert.equal(V.readPositive(''), null);
  assert.equal(V.readPositive('  '), null);
  assert.equal(V.readPositive('1.25'), 1.25);
  assert.ok(Number.isNaN(V.readPositive('0')));
  assert.ok(Number.isNaN(V.readPositive('-3')));
  assert.ok(Number.isNaN(V.readPositive('abc')));

  const none = V.readInputs(V.EMPTY_INPUTS);
  assert.deepEqual(none, { options: { sizePx: null, reprojectionErrorPx: null }, datasheet: { hfovDeg: null, vfovDeg: null, dfovDeg: null }, bad: [] });

  const all = V.readInputs({ widthPx: '640', heightPx: '480', reprojectionPx: '0.4', hfovDeg: '70.4', vfovDeg: '43.3', dfovDeg: '78' });
  assert.deepEqual(all.options, { sizePx: { width: 640, height: 480 }, reprojectionErrorPx: 0.4 });
  assert.deepEqual(all.datasheet, { hfovDeg: 70.4, vfovDeg: 43.3, dfovDeg: 78 });
  assert.deepEqual(all.bad, []);

  const half = V.readInputs({ ...V.EMPTY_INPUTS, widthPx: '640' });
  assert.equal(half.options.sizePx, null, 'a width without a height is not a size');

  const wrong = V.readInputs({ widthPx: '640.5', heightPx: 'x', reprojectionPx: '-1', hfovDeg: '200', vfovDeg: '0', dfovDeg: '179' });
  assert.deepEqual(wrong.bad, ['widthPx', 'heightPx', 'reprojectionPx', 'hfovDeg', 'vfovDeg']);
  assert.equal(wrong.options.sizePx, null);
  assert.equal(wrong.options.reprojectionErrorPx, null);
  assert.deepEqual(wrong.datasheet, { hfovDeg: null, vfovDeg: null, dfovDeg: V.MAX_FOV_DEG });
});

test('an SDK file with several entries: each one picked, labeled by its camera and size; a bad index falls back to the first', () => {
  const text = read('sdk-team.xml');
  const first = V.viewCalibration(text, 'sdk-team.xml', V.EMPTY_INPUTS);
  assert.equal(first.parse.ok, true);
  assert.equal(first.parse.calibrations.length, 3);
  assert.deepEqual(first.parse.calibrations.map(V.calibrationOptionLabel), ['0x1234 0x0ABC, 640 × 480', '0x1234 0x0ABC, 1280 × 720', 'Generic 0x0042, 640 × 480']);
  assert.equal(first.index, 0);
  assert.equal(first.calibration.widthPx, 640);
  const third = V.viewCalibration(text, 'sdk-team.xml', V.EMPTY_INPUTS, 2);
  assert.equal(third.index, 2);
  assert.equal(statusOf(third.check, 'defaultFocal'), 'warn', 'the SDK default fx = fy = 578.272 is flagged');
  assert.equal(V.viewCalibration(text, '', V.EMPTY_INPUTS, 9).index, 0);
  assert.equal(V.calibrationOptionLabel(cal()), '640 × 480');
});

test('the typed boxes reach the math: a typed reprojection error and the datasheet field of view are checked', () => {
  const text = read('sdk-team.xml');
  const v = V.viewCalibration(text, '', { ...V.EMPTY_INPUTS, reprojectionPx: '0.35', hfovDeg: '52.1' });
  assert.equal(v.calibration.reprojectionErrorPx, 0.35);
  assert.equal(statusOf(v.check, 'reprojection'), 'pass');
  assert.equal(statusOf(v.check, 'fov'), 'pass');
  const off = V.viewCalibration(text, '', { ...V.EMPTY_INPUTS, reprojectionPx: '1.4', hfovDeg: '78' });
  assert.equal(statusOf(off.check, 'reprojection'), 'warn');
  assert.equal(statusOf(off.check, 'fov'), 'warn');
});

test('a file the math cannot read gives its words, the size boxes fill in a missing size, and empty text is no view', () => {
  const unknown = V.viewCalibration('hello', '', V.EMPTY_INPUTS);
  assert.equal(unknown.parse.ok, false);
  assert.equal(unknown.parse.error, K.CALIBRATION_CHECK_TEXT.unknownFormat);
  assert.equal(unknown.calibration, null);
  assert.equal(unknown.check, null);
  const z = 'fx = 600\nfy = 600\ncx = 320\ncy = 240\n';
  const noSize = V.viewCalibration(z, 'zephyr.txt', V.EMPTY_INPUTS);
  assert.equal(noSize.parse.ok, false);
  assert.equal(noSize.parse.error, K.CALIBRATION_CHECK_TEXT.noSize, 'the view shows the size boxes on this error');
  const sized = V.viewCalibration(z, 'zephyr.txt', { ...V.EMPTY_INPUTS, widthPx: '640', heightPx: '480' });
  assert.equal(sized.parse.ok, true);
  assert.equal(sized.calibration.source, 'zephyr');
  assert.equal(sized.check.worst, 'pass');
});

test("Kinetic's calls (S33 review): only unusable values fail; the principal point past 5% and every other problem warn", () => {
  // the principal point 6% of the width right of the center, and 6% of the height down
  const pp = K.checkCalibration(cal({ cx: 320 + 0.06 * 640, cy: 240 + 0.06 * 480 }));
  assert.equal(statusOf(pp, 'principalPoint'), 'warn');
  assert.equal(pp.worst, 'warn');
  // just inside 5% on both axes passes
  assert.equal(statusOf(K.checkCalibration(cal({ cx: 320 + 0.049 * 640, cy: 240 - 0.049 * 480 })), 'principalPoint'), 'pass');
  // every other problem at once: still only warnings
  const many = K.checkCalibration(cal({ fx: 578.272, fy: 578.272, cx: 380, reprojectionErrorPx: 2.5 }), { hfovDeg: 90 });
  const many2 = K.checkCalibration(cal({ fx: 640, fy: 600, reprojectionErrorPx: 3 }), { hfovDeg: 90 });
  for (const c of [many, many2]) {
    assert.equal(c.worst, 'warn');
    assert.ok(!c.items.some((i) => i.status === 'fail'));
  }
  assert.equal(statusOf(many2, 'aspect'), 'warn');
  // values that cannot be used fail, and the rest are not checked
  for (const bad of [cal({ fx: 0 }), cal({ fy: -1 }), cal({ cx: 700 }), cal({ cy: 0 }), cal({ widthPx: 0 })]) {
    const c = K.checkCalibration(bad);
    assert.equal(c.worst, 'fail');
    assert.equal(statusOf(c, 'values'), 'fail');
    assert.ok(c.items.filter((i) => i.id !== 'values').every((i) => i.status === 'skip'));
    assert.equal(V.verdictText(c), 'These values cannot be used.');
  }
});

test('the verdict line counts warnings and the checks that need more information', () => {
  assert.equal(V.verdictText(K.checkCalibration(cal({ reprojectionErrorPx: 0.3 }), { hfovDeg: 56 })), 'Every check that ran passed.');
  assert.equal(V.verdictText(K.checkCalibration(cal())), 'Every check that ran passed. 2 checks need more information.');
  assert.equal(
    V.verdictText(K.checkCalibration(cal({ cx: 380, reprojectionErrorPx: 0.3 }), { hfovDeg: 56 })),
    '1 warning: read it before you use this calibration.',
  );
  assert.equal(
    V.verdictText(K.checkCalibration(cal({ cx: 380, fx: 640 }), { hfovDeg: 56 })),
    '2 warnings: read them before you use this calibration. 1 check needs more information.',
  );
});

test('values as text: the field of view, a value as the SDK writes it, and the distortion terms', () => {
  assert.equal(V.fovText({ hfovDeg: 61.94, vfovDeg: 48.05, dfovDeg: 74.44 }), '61.9° wide, 48.1° tall, 74.4° diagonal');
  assert.equal(V.valueText(622.0010004), '622.001');
  assert.equal(V.valueText(-0), '0');
  assert.equal(V.valueText(-0.0000001), '0');
  assert.equal(V.distortionText(cal()), 'None (a pinhole model)');
  assert.equal(V.distortionText(cal({ distortion: [0.05, -0.1, 0, 0, 0.02] })), '0.05, -0.1, 0, 0, 0.02');
});

test('output: the SDK file keeps its ids, other sources start empty, and the entry matches the pinned SDK layout', () => {
  const sdk = V.viewCalibration(read('sdk-team.xml'), '', V.EMPTY_INPUTS);
  assert.deepEqual(V.startingIds(sdk.calibration), { vid: '0x1234', pid: '0x0ABC' });
  assert.deepEqual(V.startingIds(null), { vid: '', pid: '' });
  const mrcal = V.viewCalibration(read('mrcal-opencv8.cameramodel'), 'cam.cameramodel', V.EMPTY_INPUTS);
  assert.deepEqual(V.startingIds(mrcal.calibration), { vid: '', pid: '' });

  const ids = { vid: '0x1234', pid: '0x0ABC' };
  const out = V.calibrationOutput(sdk.calibration, sdk.check, ids);
  assert.equal(out.ok, true);
  assert.equal(out.entry, K.sdkCalibrationEntry(sdk.calibration, ids, 'From an SDK calibration file'));
  assert.equal(
    out.entry,
    [
      '<!-- From an SDK calibration file -->',
      '<Camera vid="0x1234" pid="0x0ABC">',
      '    <Calibration',
      '        size="640 480"',
      '        focalLength="655.25f, 654.75f"',
      '        principalPoint="318.5f, 243.25f"',
      '        distortionCoefficients="0.0521, -0.1478, 0, 0, 0.0913, 0, 0, 0"',
      '        />',
      '</Camera>',
    ].join('\n'),
  );
  assert.equal(out.file, K.sdkCalibrationFile([out.entry]));
  assert.ok(out.file.startsWith("<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n<Calibrations>\n    <!-- From an SDK"));
  assert.equal(out.fileName, 'webcam-calibration-0x1234-0x0abc-640x480.xml');
  // the written file reads back as the same calibration
  const back = K.parseCalibration(out.file, out.fileName);
  assert.equal(back.ok, true);
  const b = back.calibrations[0];
  assert.deepEqual([b.widthPx, b.heightPx, b.fx, b.fy, b.cx, b.cy], [640, 480, 655.25, 654.75, 318.5, 243.25]);
  assert.deepEqual(b.camera, ids);
});

test('output comments name the source, and the file name keeps only letters, digits, and dashes', () => {
  assert.equal(V.entryComment(cal({ source: 'mrcal', lensModel: 'LENSMODEL_OPENCV8' })), 'From an MRCAL camera model (LENSMODEL_OPENCV8)');
  assert.equal(V.entryComment(cal({ source: 'mrcal' })), 'From an MRCAL camera model');
  assert.equal(V.entryComment(cal({ source: 'zephyr' })), 'From a 3DF Zephyr calibration');
  assert.equal(V.calibrationFileName(cal(), { vid: 'Some Vendor', pid: '0x0825' }), 'webcam-calibration-some-vendor-0x0825-640x480.xml');
  assert.equal(V.calibrationFileName(cal({ widthPx: 1280, heightPx: 720 }), { vid: '', pid: '..' }), 'webcam-calibration-camera-camera-1280x720.xml');
});

test('output is refused with its reason: no calibration, unusable values, or ids the SDK does not read', () => {
  assert.deepEqual(V.calibrationOutput(null, null, { vid: '0x1', pid: '0x2' }), { ok: false, why: 'Open a calibration first.' });
  const bad = cal({ fx: 0 });
  const r = V.calibrationOutput(bad, K.checkCalibration(bad), { vid: '0x1', pid: '0x2' });
  assert.equal(r.ok, false);
  assert.match(r.why, /cannot be used/);
  const good = cal();
  const check = K.checkCalibration(good);
  assert.match(V.calibrationOutput(good, check, { vid: '', pid: '' }).why, /^Enter the vendor id and the product id:/);
  assert.match(V.calibrationOutput(good, check, { vid: '0xZZ', pid: '0x0825' }).why, /^Enter the vendor id:/);
  assert.match(V.calibrationOutput(good, check, { vid: '0x046D', pid: 'pid?' }).why, /^Enter the product id:/);
  // warnings do not block the output
  const warned = cal({ cx: 380 });
  assert.equal(V.calibrationOutput(warned, K.checkCalibration(warned), { vid: '0x046D', pid: '0x0825' }).ok, true);
});
