// Frame runs view and VisionBench export tests (VISION-TOOLS-SPEC §4.6 and V27; item 11 plan S32): the pure parts in
// src/pages/vision/frameRunsModel.ts.  The region as fractions of the frame (one region for frames of different sizes),
// the settings a run takes, the synthetic frames of tests/fixtures/vision/frames run through the view's path (their
// pinned stats), "n/a" and null for an aspect of Infinity, the robot's tunables guessed and read, the tunable values and
// Java fields written, and the export's JSON and README.  Synthetic only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import '../practice/seasonHooks.mjs';

const M = await import('../../src/pages/vision/frameRunsModel.ts');
const C = await import('../../src/lib/visionColor.ts');

const FRAMES = new URL('../fixtures/vision/frames/', import.meta.url);
const near = (a, b, msg, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

/** A fixture's rows and palette as an RGBA image. */
function imageOf(f) {
  const h = f.rows.length;
  const w = f.rows[0].length;
  const data = new Uint8ClampedArray(w * h * 4);
  f.rows.forEach((row, y) => [...row].forEach((ch, x) => data.set([...f.palette[ch], 255], (y * w + x) * 4)));
  return { data, width: w, height: h };
}

/** The view's settings for a fixture's runFrame settings (its region as fractions of the frame). */
function viewSettings(f) {
  const w = f.rows[0].length;
  const h = f.rows.length;
  const s = f.settings;
  return { space: s.space, ranges: s.ranges, region: s.roi ? M.regionFromPixels(s.roi, w, h) : null, open: !!s.open, close: !!s.close };
}

/** A tunable field as the protocol sends it (the parts the model reads). */
const field = (id, type, value) => ({ id, type, value, fixedLength: value.length });

test('the region: fractions of the frame, back to the same pixels, and the same share of a frame of another size', () => {
  const f = M.regionFromPixels({ x: 32, y: 96, width: 256, height: 144 }, 320, 240);
  assert.deepEqual(f, { x: 0.1, y: 0.4, w: 0.8, h: 0.6 });
  assert.deepEqual(M.regionToPixels(f, 320, 240), { x: 32, y: 96, width: 256, height: 144 });
  assert.deepEqual(M.regionToPixels(f, 640, 480), { x: 64, y: 192, width: 512, height: 288 });
  assert.deepEqual(M.regionToPixels(null, 640, 480), { x: 0, y: 0, width: 640, height: 480 }, 'null is the whole frame');
  const kept = M.regionFromPixels({ x: -10, y: 200, width: 400, height: 100 }, 320, 240);
  for (const [k, v] of Object.entries({ x: 0, y: 200 / 240, w: 1, h: 40 / 240 })) near(kept[k], v, `kept inside the frame: ${k}`);
  assert.deepEqual(M.regionToPixels(kept, 320, 240), { x: 0, y: 200, width: 320, height: 40 });
  assert.deepEqual(M.regionFromPixels({ x: 0, y: 0, width: 5, height: 5 }, 0, 0), { x: 0, y: 0, w: 1, h: 1 }, 'no frame size: the whole frame');
});

test('the run settings: both ranges in HSV, the first in YCrCb, and the region in the frame’s pixels', () => {
  const two = [
    { lower: [170, 100, 100], upper: [180, 255, 255] },
    { lower: [0, 100, 100], upper: [10, 255, 255] },
  ];
  const hsv = M.runSettingsFor({ space: 'HSV', ranges: two, region: { x: 0.5, y: 0, w: 0.5, h: 1 }, open: true, close: false }, 200, 100);
  assert.equal(hsv.ranges.length, 2);
  assert.deepEqual(hsv.roi, { x: 100, y: 0, width: 100, height: 100 });
  assert.equal(hsv.open, true);
  const ycc = M.runSettingsFor({ space: 'YCrCb', ranges: two, region: null, open: false, close: true }, 200, 100);
  assert.equal(ycc.ranges.length, 1);
  assert.equal(ycc.roi, null);
  assert.notEqual(M.settingsKey({ space: 'HSV', ranges: two, region: null, open: false, close: false }), M.settingsKey({ space: 'HSV', ranges: two, region: null, open: true, close: false }), 'the key changes with the morphology');
  assert.equal(M.settingsKey({ space: 'YCrCb', ranges: two, region: null, open: false, close: false }), M.settingsKey({ space: 'YCrCb', ranges: two.slice(0, 1), region: null, open: false, close: false }), 'a range YCrCb does not use does not change the key');
});

const files = readdirSync(FRAMES).filter((n) => n.endsWith('.json'));
for (const name of files) {
  test(`frame ${name}: the view's run (region as fractions) matches the pinned stats`, () => {
    const f = JSON.parse(readFileSync(new URL(name, FRAMES), 'utf8'));
    const img = imageOf(f);
    const run = C.runFrame(img, M.runSettingsFor(viewSettings(f), img.width, img.height));
    const sum = M.summarizeRun(run);
    assert.equal(sum.maskPixels, f.expected.maskPixels, 'mask pixels');
    assert.equal(sum.blobCount, f.expected.blobs.length, 'blob count');
    sum.blobs.forEach((b, i) => {
      const e = f.expected.blobs[i];
      assert.equal(b.pixels, e.pixels, `blob ${i} pixels`);
      for (const k of ['area', 'density', 'aspect', 'circularity']) near(b[k], e[k], `blob ${i} ${k}`);
      near(b.cx, e.box.cx, `blob ${i} cx`);
      near(b.cy, e.box.cy, `blob ${i} cy`);
      assert.deepEqual(b.bounds, e.bounds, `blob ${i} bounds`);
      assert.equal('contour' in b, false, 'rows carry no contour');
    });
  });
}

test('an aspect of Infinity (a line one pixel high) is "n/a" as text and null in a row', () => {
  const w = 12;
  const mask = new Uint8Array(w * 3);
  for (let x = 2; x < 10; x++) mask[w + x] = 1;
  const [line] = C.findBlobs(mask, w, 3);
  assert.equal(line.aspect, Infinity);
  const row = M.blobRow(line);
  assert.equal(row.aspect, null);
  assert.equal(M.aspectText(line.aspect), 'n/a');
  assert.equal(M.aspectText(row.aspect), 'n/a');
  assert.equal(M.aspectText(5 / 3), '1.67');
  assert.equal(M.statText(14.5, 1), '14.5');
  assert.equal(M.statText(15, 1), '15');
  assert.equal(M.statText(0.780751), '0.78');
  assert.equal(M.statText(Infinity), 'n/a');
  assert.equal(M.blobCountText(0), 'No blobs');
  assert.equal(M.blobCountText(1), '1 blob');
  assert.equal(M.blobCountText(3), '3 blobs');
  near(M.maskPercent(24, { x: 0, y: 0, width: 8, height: 3 }), 100, 'percent');
  assert.equal(M.maskPercent(5, { x: 0, y: 0, width: 0, height: 3 }), 0, 'an empty region');
});

test('summarizeRun keeps the largest MAX_BLOB_ROWS blobs and counts them all', () => {
  const w = 200;
  const mask = new Uint8Array(w * 3);
  for (let x = 0; x < w; x += 2) mask[w + x] = 1; // 100 single pixels
  const sum = M.summarizeRun({ mask, maskPixels: 100, blobs: C.findBlobs(mask, w, 3) });
  assert.equal(sum.blobCount, 100);
  assert.equal(sum.blobs.length, M.MAX_BLOB_ROWS);
  assert.equal(sum.blobs[0].aspect, 1, 'a single pixel has aspect 1');
});

const ROBOT = [
  field('Pipe.lower', 'double[]', [170, 120, 70, 0]),
  field('Pipe.upper', 'double[]', [180, 255, 255, 0]),
  field('Pipe.lowerRed', 'double[]', [0, 120, 70]),
  field('Pipe.upperRed', 'double[]', [10, 255, 255]),
  field('Pipe.roi', 'int[]', [64, 192, 512, 288]),
  field('Pipe.gain', 'double', 1.5),
];

test('the robot’s tunables: guessed by name and read into the settings (two ranges; a Rect at the robot’s image size)', () => {
  const ids = M.guessTunables(ROBOT);
  assert.deepEqual(ids, { lower: ['Pipe.lower', 'Pipe.lowerRed'], upper: ['Pipe.upper', 'Pipe.upperRed'], roi: 'Pipe.roi' });
  assert.deepEqual(M.tunableIdList(ids), ['Pipe.lower', 'Pipe.upper', 'Pipe.lowerRed', 'Pipe.upperRed', 'Pipe.roi']);
  const start = { space: 'YCrCb', ranges: [{ lower: [0, 0, 0], upper: [255, 255, 255] }], region: null, open: false, close: true };
  const r = M.readTunables(start, ROBOT, ids, 640, 480);
  assert.equal(r.settings.space, 'HSV', 'two ranges switch to HSV');
  assert.deepEqual(r.settings.ranges, [
    { lower: [170, 120, 70], upper: [180, 255, 255] },
    { lower: [0, 120, 70], upper: [10, 255, 255] },
  ]);
  assert.deepEqual(r.settings.region, { x: 0.1, y: 0.4, w: 0.8, h: 0.6 });
  assert.equal(r.settings.close, true, 'the morphology is kept');
  const gone = M.readTunables(start, ROBOT, { lower: ['Pipe.nope', ''], upper: ['', ''], roi: '' }, 640, 480);
  assert.deepEqual(gone.ids, M.NO_TUNABLES, 'an id that names no field is dropped');
  assert.deepEqual(gone.settings, start, 'and nothing changes');
  assert.deepEqual(M.guessTunables([]), M.NO_TUNABLES);
  const unity = M.readTunables(start, [field('Cam.region', 'double[]', [-1, 1, 0, 0])], M.guessTunables([field('Cam.region', 'double[]', [-1, 1, 0, 0])]), 320, 240);
  assert.deepEqual(unity.settings.region, { x: 0, y: 0, w: 0.5, h: 0.5 }, 'unity-center: the top-left quarter');
});

const SETTINGS = {
  space: 'HSV',
  ranges: [
    { lower: [170, 120, 70], upper: [180, 255, 255] },
    { lower: [0, 120, 70], upper: [10, 255, 255] },
  ],
  region: { x: 0.1, y: 0.4, w: 0.8, h: 0.6 },
  open: true,
  close: true,
};

test('tunable values: the robot’s ids with the values to write, or plain names in the frames’ pixels', () => {
  const ids = M.guessTunables(ROBOT);
  const read = M.tunableValues(SETTINGS, ids, ROBOT, { w: 640, h: 480 }, { w: 320, h: 240 });
  assert.deepEqual(
    read.map((t) => [t.id, t.type, t.value]),
    [
      ['Pipe.lower', 'double[]', [170, 120, 70, 0]],
      ['Pipe.upper', 'double[]', [180, 255, 255, 0]],
      ['Pipe.lowerRed', 'double[]', [0, 120, 70]],
      ['Pipe.upperRed', 'double[]', [10, 255, 255]],
      ['Pipe.roi', 'int[]', [64, 192, 512, 288]],
    ],
  );
  assert.equal(read[0].what, 'Lower bound of range 1 (Hue, Saturation, Value)');
  const plain = M.tunableValues({ ...SETTINGS, space: 'YCrCb' }, M.NO_TUNABLES, [], { w: 640, h: 480 }, { w: 320, h: 240 });
  assert.deepEqual(
    plain.map((t) => [t.id, t.type, t.value]),
    [
      ['lower', 'Scalar', [170, 120, 70]],
      ['upper', 'Scalar', [180, 255, 255]],
      ['roi', 'Rect', [32, 96, 256, 144]],
    ],
  );
  assert.equal(plain[2].what, 'Region of interest (x, y, width, height in 320 by 240 pixels)');
  assert.equal(M.tunableValues({ ...SETTINGS, region: null }, M.NO_TUNABLES, [], { w: 1, h: 1 }, { w: 1, h: 1 }).length, 4, 'no region, no region value');
});

test('Java fields: a Scalar per bound and a Rect in the frames’ pixels, named after the tunables when they are plain names', () => {
  assert.deepEqual(M.javaFieldLines(SETTINGS, M.guessTunables(ROBOT), { w: 320, h: 240 }), [
    'public Scalar lower = new Scalar(170, 120, 70);',
    'public Scalar upper = new Scalar(180, 255, 255);',
    'public Scalar lowerRed = new Scalar(0, 120, 70);',
    'public Scalar upperRed = new Scalar(10, 255, 255);',
    'public Rect roi = new Rect(32, 96, 256, 144);',
  ]);
  assert.deepEqual(M.javaFieldLines({ ...SETTINGS, ranges: SETTINGS.ranges.slice(0, 1), region: null }, M.NO_TUNABLES, { w: 320, h: 240 }), [
    'public Scalar lower = new Scalar(170, 120, 70);',
    'public Scalar upper = new Scalar(180, 255, 255);',
  ]);
  assert.equal(M.javaFieldName('Sim/Color.lower', 'x'), 'lower');
  assert.equal(M.javaFieldName('Vision/2lower', 'lower'), 'lower', 'not an identifier: the fallback');
  assert.equal(M.javaFieldName('Vision.class', 'roi'), 'roi', 'a Java word: the fallback');
  assert.deepEqual(M.javaFieldLines({ ...SETTINGS, ranges: SETTINGS.ranges.slice(0, 1), region: null }, { lower: ['A.value', ''], upper: ['B.value', ''], roi: '' }, { w: 1, h: 1 }), [
    'public Scalar value = new Scalar(170, 120, 70);',
    'public Scalar value2 = new Scalar(180, 255, 255);',
  ], 'names stay unique');
});

test('export: file names, kinetic-frame-run.json (pinned shape, null aspect), and README.txt', () => {
  assert.equal(M.frameFileName(0, 'image/png'), 'frame-001.png');
  assert.equal(M.frameFileName(41, 'image/jpeg'), 'frame-042.jpg');
  const w = 12;
  const mask = new Uint8Array(w * 3);
  for (let x = 2; x < 10; x++) mask[w + x] = 1;
  const run = M.summarizeRun({ mask, maskPixels: 8, blobs: C.findBlobs(mask, w, 3) });
  const ids = M.guessTunables(ROBOT);
  const frame = { w: 320, h: 240 };
  const data = {
    settings: SETTINGS,
    tunables: M.tunableValues(SETTINGS, ids, ROBOT, { w: 640, h: 480 }, frame),
    javaLines: M.javaFieldLines(SETTINGS, ids, frame),
    frames: [
      { file: 'frame-001.png', source: 'app', camera: 'Webcam', wallMs: Date.UTC(2026, 0, 10, 14), width: 320, height: 240, run },
      { file: 'frame-002.jpg', source: 'sidecar', camera: 'Webcam', recording: 'recording-2026-01-10_14-00-00', t: 4, wallMs: Date.UTC(2026, 0, 10, 14, 0, 4), width: 320, height: 240, run },
    ],
  };
  const at = Date.UTC(2026, 0, 10, 15);
  const json = JSON.parse(M.frameRunJson(data, at));
  assert.equal(json.kind, M.FRAME_RUN_FILE_KIND);
  assert.equal(json.kind, 'kinetic-frame-run');
  assert.equal(json.version, 1);
  assert.equal(json.exportedAt, '2026-01-10T15:00:00.000Z');
  assert.deepEqual(json.settings, {
    colorSpace: 'HSV',
    channels: ['Hue', 'Saturation', 'Value'],
    ranges: SETTINGS.ranges,
    region: { fraction: { x: 0.1, y: 0.4, width: 0.8, height: 0.6 }, pixels: { x: 32, y: 96, width: 256, height: 144, frameWidth: 320, frameHeight: 240 } },
    morphology: { opening: true, closing: true, kernel: '3x3 square' },
  });
  assert.equal(json.tunables.length, 5);
  assert.deepEqual(json.javaFields, data.javaLines);
  assert.deepEqual(
    json.frames.map((f) => [f.file, f.source, f.camera, f.recording ?? null, f.t ?? null, f.width, f.height, f.maskPixels, f.blobCount]),
    [
      ['frame-001.png', 'app', 'Webcam', null, null, 320, 240, 8, 1],
      ['frame-002.jpg', 'sidecar', 'Webcam', 'recording-2026-01-10_14-00-00', 4, 320, 240, 8, 1],
    ],
  );
  assert.equal(json.frames[0].blobs[0].aspect, null, 'Infinity is null in JSON');
  assert.equal(json.frames[0].time, '2026-01-10T14:00:00.000Z');
  const readme = M.frameRunReadme(data, at);
  assert.match(readme, /^Kinetic frame run\n/);
  assert.match(readme, /- 2 frames \(frame-001\.png to frame-002\.jpg\), as they were recorded, 320 by 240 pixels\./);
  assert.match(readme, /kinetic-frame-run\.json: the threshold/);
  assert.match(readme, /Color space: HSV \(Hue, Saturation, Value; hue 0 to 180, OpenCV scale\)\./);
  assert.match(readme, /Morphology: opening, then closing \(3 by 3 square\)\./);
  assert.match(readme, /- Pipe\.roi \(int\[\]\): 64, 192, 512, 288\. Region of interest\./);
  for (const l of data.javaLines) assert.ok(readme.includes(`    ${l}`), `README has ${l}`);
  assert.ok(!/\r/.test(readme), 'LF line endings');
});
