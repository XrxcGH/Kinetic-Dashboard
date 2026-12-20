// Recorded-frame runs (VISION-TOOLS-SPEC §4.6 and V27; item 11 plan S31): src/lib/visionColor.ts.  Blob stats as the
// SDK's ColorBlobLocatorProcessor reads them from OpenCV (outer contours through pixel centers, contour area, hull
// density, box-fit aspect, and circularity 4πA/P²) on hand-checked masks, and whole runs (threshold, opening and
// closing, region of interest, blobs) pinned on the synthetic frames in tests/fixtures/vision/frames.  Synthetic only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const C = await import('../../src/lib/visionColor.ts');

const FRAMES = new URL('../fixtures/vision/frames/', import.meta.url);
const near = (a, b, msg, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

/** A w x h mask with the listed pixels set. */
function maskOf(w, h, pixels) {
  const m = new Uint8Array(w * h);
  for (const [x, y] of pixels) m[y * w + x] = 1;
  return m;
}
/** A filled rectangle of pixels. */
function rect(x0, y0, w, h) {
  const out = [];
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) out.push([x, y]);
  return out;
}
/** A fixture's rows and palette as an RGBA image. */
function imageOf(f) {
  const h = f.rows.length;
  const w = f.rows[0].length;
  const data = new Uint8ClampedArray(w * h * 4);
  f.rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      assert.ok(f.palette[ch], `palette has ${ch}`);
      data.set([...f.palette[ch], 255], (y * w + x) * 4);
    }),
  );
  return { data, width: w, height: h };
}

test('a filled rectangle: contour area (w - 1)(h - 1), perimeter 2(w - 1) + 2(h - 1), density 1, and aspect from the box fit', () => {
  const [b, ...rest] = C.findBlobs(maskOf(12, 8, rect(2, 1, 6, 4)), 12, 8);
  assert.equal(rest.length, 0);
  assert.equal(b.pixels, 24);
  assert.equal(b.area, 15);
  assert.equal(b.hullArea, 15);
  assert.equal(b.perimeter, 16);
  assert.equal(b.density, 1);
  near(b.aspect, 5 / 3, 'aspect');
  near(b.circularity, (4 * Math.PI * 15) / 256, 'circularity');
  assert.deepEqual(b.box, { cx: 4.5, cy: 2.5, long: 5, short: 3, angleDeg: 0 });
  assert.deepEqual(b.bounds, { x: 2, y: 1, width: 6, height: 4 });
  assert.equal(b.contour.length, 16, 'every border pixel once, as findContours with no approximation');
  assert.deepEqual(b.contour[0], { x: 2, y: 1 }, 'the trace starts at the top-left pixel');
});

test('a 2 x 2 square traces its four pixels and a tall bar turns its box fit to 90 degrees', () => {
  const [sq] = C.findBlobs(maskOf(4, 4, rect(1, 1, 2, 2)), 4, 4);
  assert.deepEqual(sq.contour, [
    { x: 1, y: 1 },
    { x: 1, y: 2 },
    { x: 2, y: 2 },
    { x: 2, y: 1 },
  ]);
  assert.equal(sq.area, 1);
  assert.equal(sq.aspect, 1);
  const [bar] = C.findBlobs(maskOf(5, 9, rect(1, 1, 3, 7)), 5, 9);
  assert.equal(bar.box.long, 6);
  assert.equal(bar.box.short, 2);
  near(bar.box.angleDeg, 90, 'long side runs down the image');
  near(bar.aspect, 3, 'aspect');
});

test('degenerate blobs: a single pixel and a one-pixel-wide line have no area, so density and circularity are 0', () => {
  const blobs = C.findBlobs(maskOf(10, 4, [[8, 3], ...rect(1, 1, 4, 1)]), 10, 4);
  assert.equal(blobs.length, 2);
  const [line, dot] = blobs;
  assert.equal(line.pixels, 4);
  assert.equal(line.area, 0);
  assert.equal(line.perimeter, 6, 'out along the line and back');
  assert.equal(line.density, 0);
  assert.equal(line.circularity, 0);
  assert.equal(line.box.long, 3);
  assert.equal(line.aspect, Infinity);
  assert.deepEqual(dot.contour, [{ x: 8, y: 3 }]);
  assert.equal(dot.perimeter, 0);
  assert.equal(dot.aspect, 1);
  assert.equal(dot.circularity, 0);
});

test('an L shape: the hull is larger than the contour, so density is under 1', () => {
  const [b] = C.findBlobs(maskOf(8, 8, [...rect(1, 1, 2, 6), ...rect(3, 5, 4, 2)]), 8, 8);
  assert.equal(b.pixels, 20);
  // the contour runs through pixel centers and cuts the inside corner diagonally, from (2, 4) to (3, 5):
  // (1,1) (1,6) (6,6) (6,5) (3,5) (2,4) (2,1), area 9.5; hull (1,1) (1,6) (6,6) (6,5) (2,1), area 17
  assert.equal(b.area, 9.5);
  assert.equal(b.hullArea, 17);
  near(b.density, 9.5 / 17, 'density');
});

test('a disk is nearly circular and a thin diagonal bar is not', () => {
  const pts = [];
  for (let y = 0; y < 41; y++) for (let x = 0; x < 41; x++) if ((x - 20) ** 2 + (y - 20) ** 2 <= 18 * 18) pts.push([x, y]);
  const [disk] = C.findBlobs(maskOf(41, 41, pts), 41, 41);
  assert.ok(disk.circularity > 0.8 && disk.circularity <= 1, `disk circularity ${disk.circularity}`);
  assert.ok(disk.aspect < 1.05, `disk aspect ${disk.aspect}`);
  assert.ok(disk.density > 0.95, `disk density ${disk.density}`);
  const bar = [];
  for (let i = 0; i < 12; i++) bar.push([i + 1, i + 1], [i + 2, i + 1]);
  const [b] = C.findBlobs(maskOf(16, 16, bar), 16, 16);
  assert.ok(b.circularity < 0.3, `bar circularity ${b.circularity}`);
  near(b.box.angleDeg, 45, 'bar angle');
  assert.ok(b.aspect > 10, `bar aspect ${b.aspect}`);
});

test('outer contours only: a blob inside a ring is left out, holes are not taken off the area, and blobs touching corners join', () => {
  const ring = [...rect(0, 0, 9, 1), ...rect(0, 8, 9, 1), ...rect(0, 1, 1, 7), ...rect(8, 1, 1, 7)];
  const blobs = C.findBlobs(maskOf(9, 9, [...ring, [4, 4]]), 9, 9);
  assert.equal(blobs.length, 1, 'the dot in the hole is not a blob');
  assert.equal(blobs[0].pixels, 32);
  assert.equal(blobs[0].area, 64, 'the hole is not taken off');
  const diag = C.findBlobs(maskOf(4, 4, [[0, 0], [1, 1], [2, 2]]), 4, 4);
  assert.equal(diag.length, 1, '8-connected');
  // a gap in the ring opens the hole to the outside: the dot is a blob again
  const open = C.findBlobs(maskOf(9, 9, [...ring.filter(([x, y]) => !(x === 8 && y === 4)), [4, 4]]), 9, 9);
  assert.equal(open.length, 2);
});

test('blobs come largest contour area first', () => {
  const blobs = C.findBlobs(maskOf(20, 10, [...rect(1, 1, 3, 3), ...rect(8, 1, 6, 5), ...rect(16, 6, 3, 2)]), 20, 10);
  assert.deepEqual(
    blobs.map((b) => b.area),
    [20, 4, 2],
  );
});

test('the hull drops collinear points and the box fit of a turned square is the square', () => {
  const hull = C.convexHull([
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: 2 },
    { x: 0, y: 2 },
    { x: 1, y: 1 },
  ]);
  assert.equal(hull.length, 4);
  const box = C.minAreaBox([
    { x: 2, y: 0 },
    { x: 4, y: 2 },
    { x: 2, y: 4 },
    { x: 0, y: 2 },
  ]);
  near(box.long, Math.SQRT2 * 2, 'side');
  near(box.short, Math.SQRT2 * 2, 'side');
  near(box.cx, 2, 'cx');
  near(box.cy, 2, 'cy');
  assert.equal(C.polygonArea([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }]), 6);
  assert.equal(C.closedLength([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }]), 12);
});

test('the region of interest: the mask is 0 outside it, morphology treats its edge as the image edge, and blobs keep frame pixels', () => {
  // a solid 4 x 4 yellow square in a 10 x 10 frame; the region is exactly the square
  const rows = Array.from({ length: 10 }, (_, y) => Array.from({ length: 10 }, (_, x) => (x >= 3 && x < 7 && y >= 2 && y < 6 ? 'Y' : '.')).join(''));
  const f = { rows, palette: { '.': [60, 60, 60], Y: [230, 200, 40] } };
  const ranges = [{ lower: [20, 100, 100], upper: [35, 255, 255] }];
  const roi = { x: 3, y: 2, width: 4, height: 4 };
  const opened = C.runFrame(imageOf(f), { space: 'HSV', ranges, roi, open: true });
  assert.equal(opened.maskPixels, 16, 'erosion does not eat the region edge (the SDK crops first)');
  const closed = C.runFrame(imageOf(f), { space: 'HSV', ranges, roi, close: true });
  assert.equal(closed.maskPixels, 16, 'dilation does not spread past the region');
  const roomy = C.runFrame(imageOf(f), { space: 'HSV', ranges, roi: { x: 1, y: 0, width: 8, height: 8 }, open: true, close: true });
  assert.equal(roomy.maskPixels, 16, 'a solid square away from the region edge survives opening and closing');
  assert.deepEqual(opened.blobs[0].bounds, { x: 3, y: 2, width: 4, height: 4 });
  assert.deepEqual(opened.blobs[0].contour[0], { x: 3, y: 2 });
  near(opened.blobs[0].box.cx, 4.5, 'box center in frame pixels');
  const outside = C.runFrame(imageOf(f), { space: 'HSV', ranges, roi: { x: 0, y: 7, width: 10, height: 3 } });
  assert.equal(outside.maskPixels, 0);
  assert.deepEqual(outside.blobs, []);
  const none = C.runFrame(imageOf(f), { space: 'HSV', ranges: [] });
  assert.equal(none.maskPixels, 0, 'no ranges, no mask');
  for (const empty of [{ x: 2, y: 4, width: 5, height: 0 }, { x: 4, y: 2, width: 0, height: 5 }, { x: 20, y: 20, width: 3, height: 3 }]) {
    const run = C.runFrame(imageOf(f), { space: 'HSV', ranges, roi: empty, open: true, close: true });
    assert.equal(run.maskPixels, 0, 'an empty region has no mask');
    assert.deepEqual(run.blobs, [], 'and no blobs');
  }
  assert.deepEqual(C.findBlobs(new Uint8Array(0), 5, 0), [], 'a mask with no rows');
});

const files = readdirSync(FRAMES).filter((n) => n.endsWith('.json'));
test('the synthetic frames are present', () => {
  assert.ok(files.length >= 4, `${files.length} frames`);
});

for (const name of files) {
  test(`frame ${name}: the run matches its pinned mask and blob stats`, () => {
    const f = JSON.parse(readFileSync(new URL(name, FRAMES), 'utf8'));
    const run = C.runFrame(imageOf(f), f.settings);
    assert.equal(run.maskPixels, f.expected.maskPixels, 'mask pixels');
    assert.equal(run.blobs.length, f.expected.blobs.length, 'blob count');
    run.blobs.forEach((b, i) => {
      const e = f.expected.blobs[i];
      assert.equal(b.pixels, e.pixels, `blob ${i} pixels`);
      for (const k of ['area', 'hullArea', 'perimeter', 'density', 'aspect', 'circularity']) near(b[k], e[k], `blob ${i} ${k}`);
      for (const k of ['cx', 'cy', 'long', 'short', 'angleDeg']) near(b.box[k], e.box[k], `blob ${i} box ${k}`);
      assert.deepEqual(b.bounds, e.bounds, `blob ${i} bounds`);
    });
  });
}
