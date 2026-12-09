// The color tuner's pure math (item 7c S30, VISION-TOOLS-SPEC V23): src/lib/visionColor.ts.  RGB to HSV on OpenCV's
// 8-bit scale (hue 0 to 180) on hand values, red's hue wrap, RGB to YCrCb (OpenCV's formula), bounds from picked colors
// with a margin, the mask inside a region, opening and closing on a small mask, the region-of-interest round trips
// (Rect pixels and unity-center), and the tunable helpers.  Synthetic values only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const C = await import('../../src/lib/visionColor.ts');

test('RGB to HSV: hue 0 to 180, saturation and value 0 to 255 (OpenCV 8-bit)', () => {
  assert.deepEqual(C.rgbToHsv(255, 0, 0), [0, 255, 255]);
  assert.deepEqual(C.rgbToHsv(255, 255, 0), [30, 255, 255]);
  assert.deepEqual(C.rgbToHsv(0, 255, 0), [60, 255, 255]);
  assert.deepEqual(C.rgbToHsv(0, 255, 255), [90, 255, 255]);
  assert.deepEqual(C.rgbToHsv(0, 0, 255), [120, 255, 255]);
  assert.deepEqual(C.rgbToHsv(255, 0, 255), [150, 255, 255]);
  assert.deepEqual(C.rgbToHsv(200, 100, 50), [10, 191, 200]);
  assert.deepEqual(C.rgbToHsv(128, 128, 128), [0, 0, 128], 'gray has hue 0 and no saturation');
  assert.deepEqual(C.rgbToHsv(0, 0, 0), [0, 0, 0], 'black');
  assert.deepEqual(C.rgbToHsv(255, 255, 255), [0, 0, 255], 'white');
});

test('RGB to HSV: hues just below red wrap to 179, and a hue that rounds to 180 is 0', () => {
  assert.deepEqual(C.rgbToHsv(255, 0, 10), [179, 255, 255]);
  assert.equal(C.rgbToHsv(255, 0, 2)[0], 0);
  for (let b = 0; b < 256; b += 5) {
    const h = C.rgbToHsv(255, 0, b)[0];
    assert.ok(h >= 0 && h < 180, `hue ${h} for blue ${b}`);
  }
});

test('RGB to YCrCb: OpenCV formula, Cr and Cb centered on 128', () => {
  assert.deepEqual(C.rgbToYCrCb(255, 0, 0), [76, 255, 85]);
  assert.deepEqual(C.rgbToYCrCb(0, 0, 255), [29, 107, 255]);
  assert.deepEqual(C.rgbToYCrCb(0, 255, 0), [150, 21, 44]);
  assert.deepEqual(C.rgbToYCrCb(128, 128, 128), [128, 128, 128]);
  assert.deepEqual(C.rgbToYCrCb(255, 255, 255), [255, 128, 128]);
  assert.deepEqual(C.convert('YCrCb', 0, 0, 0), [0, 128, 128]);
  assert.deepEqual(C.convert('HSV', 0, 255, 0), [60, 255, 255]);
});

test('bounds from picks: min and max with the margin, kept inside each scale', () => {
  const r = C.boundsFromPicks(
    [
      [20, 150, 200],
      [25, 180, 220],
    ],
    'HSV',
    [5, 40, 40],
  );
  assert.deepEqual(r, [{ lower: [15, 110, 160], upper: [30, 220, 255] }]);
  const y = C.boundsFromPicks([[100, 130, 90]], 'YCrCb', [30, 12, 12]);
  assert.deepEqual(y, [{ lower: [70, 118, 78], upper: [130, 142, 102] }]);
  assert.deepEqual(C.boundsFromPicks([], 'HSV'), [], 'no picks, no ranges');
  assert.deepEqual(C.boundsFromPicks([[0, 0, 0]], 'YCrCb', [10, 10, 10]), [{ lower: [0, 0, 0], upper: [10, 10, 10] }]);
});

test('red wrap: picks straddling hue 0/180 give two ranges, high hues up to 180 and low hues from 0', () => {
  const picks = [
    [176, 200, 180],
    [178, 210, 190],
    [2, 205, 185],
    [3, 220, 170],
  ];
  assert.deepEqual(C.hueArc(picks.map((p) => p[0])), { start: 176, end: 3, wraps: true });
  const r = C.boundsFromPicks(picks, 'HSV', [5, 20, 20]);
  assert.deepEqual(r, [
    { lower: [171, 180, 150], upper: [180, 240, 210] },
    { lower: [0, 180, 150], upper: [8, 240, 210] },
  ]);
  // a margin that crosses 0 from low hues, or 180 from high hues, wraps too
  assert.deepEqual(
    C.boundsFromPicks([[2, 100, 100], [4, 100, 100]], 'HSV', [5, 0, 0]).map((x) => [x.lower[0], x.upper[0]]),
    [
      [177, 180],
      [0, 9],
    ],
  );
  assert.deepEqual(
    C.boundsFromPicks([[176, 100, 100], [178, 100, 100]], 'HSV', [5, 0, 0]).map((x) => [x.lower[0], x.upper[0]]),
    [
      [171, 180],
      [0, 3],
    ],
  );
  // hues on one side only: one range
  assert.equal(C.boundsFromPicks([[90, 100, 100], [100, 100, 100]], 'HSV').length, 1);
  // a margin wide enough to cover the whole circle: one full range
  assert.deepEqual(C.boundsFromPicks([[10, 0, 0], [170, 0, 0]], 'HSV', [90, 0, 0]).map((x) => [x.lower[0], x.upper[0]]), [[0, 180]]);
  // every pick passes one of the two ranges; a green hue passes neither
  const pass = (v) => r.some((range) => C.inRange(v, range));
  for (const p of picks) assert.ok(pass(p), `pick ${p} passes`);
  assert.equal(pass([90, 210, 180]), false);
});

test('pick patch: the 3 x 3 colors around a point, inside the image', () => {
  const w = 4;
  const h = 3;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([i, 10 * i, 255 - i, 255], i * 4);
  const img = { data, width: w, height: h };
  assert.equal(C.pickPatch(img, 1, 1).length, 9);
  assert.equal(C.pickPatch(img, 0, 0).length, 4, 'a corner keeps the pixels inside');
  assert.deepEqual(C.pickPatch(img, 2, 1, 0), [[6, 60, 249]]);
});

/** An RGBA image from rows of 'R', 'G', or '.' (red, green, and black). */
function image(rows) {
  const h = rows.length;
  const w = rows[0].length;
  const data = new Uint8ClampedArray(w * h * 4);
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      const rgb = ch === 'R' ? [230, 20, 20] : ch === 'G' ? [20, 200, 40] : [0, 0, 0];
      data.set([...rgb, 255], (y * w + x) * 4);
    }),
  );
  return { data, width: w, height: h };
}
const asRows = (m, w) => Array.from({ length: m.length / w }, (_, y) => [...m.slice(y * w, (y + 1) * w)].join(''));

test('mask: pixels inside any range pass, and only inside the region', () => {
  const img = image(['RG..', 'GR..', '..RR']);
  const red = [
    { lower: [170, 100, 100], upper: [180, 255, 255] },
    { lower: [0, 100, 100], upper: [10, 255, 255] },
  ];
  assert.deepEqual(asRows(C.maskFromImage(img, 'HSV', red), 4), ['1000', '0100', '0011']);
  assert.deepEqual(asRows(C.maskFromImage(img, 'HSV', red, { x: 0, y: 0, width: 2, height: 2 }), 4), ['1000', '0100', '0000']);
  assert.deepEqual(asRows(C.maskFromImage(img, 'HSV', []), 4), ['0000', '0000', '0000'], 'no ranges, nothing passes');
  const green = [{ lower: [50, 100, 100], upper: [70, 255, 255] }];
  assert.equal(C.maskCount(C.maskFromImage(img, 'HSV', green)), 2);
});

test('opening removes a speck and keeps a block; closing fills a hole', () => {
  const w = 7;
  const m = Uint8Array.from(
    ['0000001', '0000000', '0011100', '0011100', '0011100', '0000000', '0000000'].join('').split('').map(Number),
  );
  assert.deepEqual(asRows(C.openMask(m, w, 7), w), ['0000000', '0000000', '0011100', '0011100', '0011100', '0000000', '0000000']);
  assert.deepEqual(asRows(C.erode3(m, w, 7), w), ['0000000', '0000000', '0000000', '0001000', '0000000', '0000000', '0000000']);
  const ring = Uint8Array.from(['11111', '11111', '11011', '11111', '11111'].join('').split('').map(Number));
  assert.deepEqual(asRows(C.closeMask(ring, 5, 5), 5), ['11111', '11111', '11111', '11111', '11111']);
  assert.equal(C.maskCount(C.dilate3(Uint8Array.from([0, 0, 0, 0, 1, 0, 0, 0, 0]), 3, 3)), 9);
  // a full mask stays full through both (neighbors outside the image are left out, as OpenCV's default border)
  const full = new Uint8Array(12).fill(1);
  assert.equal(C.maskCount(C.openMask(full, 4, 3)), 12);
  assert.equal(C.maskCount(C.closeMask(full, 4, 3)), 12);
});

test('region of interest: Rect pixels and unity-center values round trip through image pixels', () => {
  assert.deepEqual(C.unityToPixels([-1, 1, 1, -1], 640, 480), { x: 0, y: 0, width: 640, height: 480 });
  assert.deepEqual(C.unityToPixels([-0.5, 0.5, 0.5, -0.5], 640, 480), { x: 160, y: 120, width: 320, height: 240 });
  assert.deepEqual(C.pixelsToUnity({ x: 160, y: 120, width: 320, height: 240 }, 640, 480), [-0.5, 0.5, 0.5, -0.5]);
  assert.deepEqual(C.pixelsToUnity({ x: 0, y: 0, width: 640, height: 480 }, 640, 480), [-1, 1, 1, -1], 'y up: top is 1, bottom is -1');
  for (const v of [
    [-0.25, 0.75, 0.5, -0.125],
    [0, 1, 1, 0],
  ]) {
    assert.deepEqual(C.pixelsToUnity(C.unityToPixels(v, 640, 480), 640, 480), v);
  }
  assert.deepEqual(C.rectToPixels([10, 20, 100, 50], 640, 480), { x: 10, y: 20, width: 100, height: 50 });
  assert.deepEqual(C.pixelsToRect(C.rectToPixels([10, 20, 100, 50], 640, 480)), [10, 20, 100, 50]);
  assert.deepEqual(C.rectToPixels([600, 400, 100, 100], 640, 480), { x: 600, y: 400, width: 40, height: 80 }, 'kept inside the image');
  assert.deepEqual(C.roiFromPixels('rect', C.roiToPixels('rect', [5, 6, 7, 8], 320, 240), 320, 240), [5, 6, 7, 8]);
  assert.deepEqual(C.roiFromPixels('unity', C.roiToPixels('unity', [-1, 0.5, 0.5, -1], 320, 240), 320, 240), [-1, 0.5, 0.5, -1]);
  assert.deepEqual(C.rectFromCorners(50, 40, 10, 5, 320, 240), { x: 10, y: 5, width: 40, height: 35 }, 'any corner order');
  assert.deepEqual(C.shownToImage(50, 25, 100, 50, 640, 480), { x: 320, y: 240 });
  assert.deepEqual(C.shownToImage(100, 50, 100, 50, 640, 480), { x: 639, y: 479 }, 'the far edge stays inside');
  assert.deepEqual(C.scaleRect({ x: 10, y: 20, width: 30, height: 40 }, 2, 0.5), { x: 20, y: 10, width: 60, height: 20 });
});

test('tunables: bound and region candidates, a Rect from whole numbers, and a Scalar keeps its fourth value', () => {
  const f = (id, type, value, extra = {}) => ({ id, type, value, ...extra });
  const fields = [
    f('A.lower', 'double[]', [1, 2, 3], { fixedLength: 3 }),
    f('A.scalar', 'double[]', [1, 2, 3, 9], { fixedLength: 4 }),
    f('A.rect', 'int[]', [0, 0, 10, 10], { fixedLength: 4 }),
    f('A.two', 'double[]', [1, 2]),
    f('A.ro', 'double[]', [1, 2, 3], { readOnly: true }),
    f('A.name', 'String', 'x'),
    f('A.table', 'double[][]', [[1, 2, 3]]),
  ];
  assert.deepEqual(C.boundCandidates(fields).map((x) => x.id), ['A.lower', 'A.scalar', 'A.rect']);
  assert.deepEqual(C.roiCandidates(fields).map((x) => x.id), ['A.scalar', 'A.rect']);
  assert.equal(C.roiKindOf(fields[2]), 'rect');
  assert.equal(C.roiKindOf(fields[1]), 'unity');
  assert.deepEqual(C.boundToValue([10, 20, 30], fields[1]), [10, 20, 30, 9]);
  assert.deepEqual(C.boundToValue([10.4, 20.6, 30], fields[0], true), [10, 21, 30]);
  assert.deepEqual(C.boundFromValue([4, 5, 6, 7]), [4, 5, 6]);
  assert.deepEqual(C.boundFromValue('nope'), [0, 0, 0]);
  assert.equal(C.channelMax('HSV', 0), 180);
  assert.equal(C.channelMax('YCrCb', 0), 255);
});
