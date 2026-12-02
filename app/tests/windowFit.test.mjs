// Unit tests for shared/windowFit.ts: "Fit beside the Driver Station" window bounds (Settings > Appearance > Window).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DS_SIZE_DEFAULT,
  DS_SIZE_MAX,
  DS_SIZE_MIN,
  WINDOW_MIN,
  fitBesideDsBounds,
  sanitizeDsFit,
} from '../shared/windowFit.ts';

const FHD = { x: 0, y: 0, width: 1920, height: 1040 }; // 1920 x 1080 with a 40 px taskbar

test('constants', () => {
  assert.deepEqual(DS_SIZE_DEFAULT, { right: 480, left: 480, bottom: 260 });
  assert.equal(DS_SIZE_MIN, 200);
  assert.equal(DS_SIZE_MAX, 1200);
  assert.deepEqual(WINDOW_MIN, { width: 1000, height: 640 });
});

test('right, left, and bottom on a 1920 x 1040 work area', () => {
  assert.deepEqual(fitBesideDsBounds(FHD, 'right', 480), {
    bounds: { x: 0, y: 0, width: 1440, height: 1040 },
    reserve: 480,
    clamped: false,
    tooSmall: false,
  });
  assert.deepEqual(fitBesideDsBounds(FHD, 'left', 480), {
    bounds: { x: 480, y: 0, width: 1440, height: 1040 },
    reserve: 480,
    clamped: false,
    tooSmall: false,
  });
  assert.deepEqual(fitBesideDsBounds(FHD, 'bottom', 260), {
    bounds: { x: 0, y: 0, width: 1920, height: 780 },
    reserve: 260,
    clamped: false,
    tooSmall: false,
  });
});

test('1366 x 728: the space shrinks so Kinetic keeps its minimum width', () => {
  const r = fitBesideDsBounds({ x: 0, y: 0, width: 1366, height: 728 }, 'right', 480);
  assert.equal(r.reserve, 366);
  assert.equal(r.clamped, true);
  assert.equal(r.tooSmall, false);
  assert.deepEqual(r.bounds, { x: 0, y: 0, width: 1000, height: 728 });
});

test('1280 x 680: no useful room below (tooSmall, the window fills the work area); room beside is clamped', () => {
  const work = { x: 0, y: 0, width: 1280, height: 680 };
  const below = fitBesideDsBounds(work, 'bottom', 260);
  assert.equal(below.tooSmall, true);
  assert.equal(below.reserve, 0);
  assert.deepEqual(below.bounds, work);
  const beside = fitBesideDsBounds(work, 'right', 480);
  assert.equal(beside.tooSmall, false);
  assert.equal(beside.clamped, true);
  assert.equal(beside.reserve, 280);
  // a work area smaller than Kinetic's minimum
  const tiny = fitBesideDsBounds({ x: 0, y: 0, width: 900, height: 600 }, 'left', 480);
  assert.equal(tiny.tooSmall, true);
  assert.deepEqual(tiny.bounds, { x: 0, y: 0, width: 900, height: 600 });
});

test('work areas that do not start at 0, 0 (taskbar on the left or top; a second monitor at a negative x)', () => {
  assert.deepEqual(fitBesideDsBounds({ x: 48, y: 0, width: 1872, height: 1080 }, 'right', 480).bounds, {
    x: 48,
    y: 0,
    width: 1392,
    height: 1080,
  });
  assert.deepEqual(fitBesideDsBounds({ x: 0, y: 40, width: 1920, height: 1040 }, 'bottom', 300).bounds, {
    x: 0,
    y: 40,
    width: 1920,
    height: 740,
  });
  assert.deepEqual(fitBesideDsBounds({ x: -2560, y: 0, width: 2560, height: 1400 }, 'left', 600).bounds, {
    x: -1960,
    y: 0,
    width: 1960,
    height: 1400,
  });
});

test('sanitizeDsFit: a bad side is right; a bad size is the side default; sizes are rounded and clamped', () => {
  assert.deepEqual(sanitizeDsFit({ side: 'top', size: 300 }), { side: 'right', size: 300 });
  assert.deepEqual(sanitizeDsFit(null), { side: 'right', size: 480 });
  assert.deepEqual(sanitizeDsFit('left'), { side: 'right', size: 480 });
  assert.deepEqual(sanitizeDsFit({ side: 'bottom' }), { side: 'bottom', size: 260 });
  assert.deepEqual(sanitizeDsFit({ side: 'bottom', size: NaN }), { side: 'bottom', size: 260 });
  assert.deepEqual(sanitizeDsFit({ side: 'left', size: '500' }), { side: 'left', size: 480 });
  assert.deepEqual(sanitizeDsFit({ side: 'left', size: Infinity }), { side: 'left', size: 480 });
  assert.deepEqual(sanitizeDsFit({ side: 'left', size: 50 }), { side: 'left', size: 200 });
  assert.deepEqual(sanitizeDsFit({ side: 'left', size: 5000 }), { side: 'left', size: 1200 });
  assert.deepEqual(sanitizeDsFit({ side: 'right', size: 333.6 }), { side: 'right', size: 334 });
});

test('fitBesideDsBounds sanitizes its own side and size', () => {
  assert.equal(fitBesideDsBounds(FHD, 'top', 480).bounds.width, 1440, 'a bad side fits on the right');
  assert.equal(fitBesideDsBounds(FHD, 'right', NaN).reserve, 480, 'a bad size is the default');
  assert.equal(fitBesideDsBounds(FHD, 'right', 50).reserve, 200, 'the minimum space');
});
