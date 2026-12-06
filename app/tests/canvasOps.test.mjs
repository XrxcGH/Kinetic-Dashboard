// Unit tests for src/field/canvasOps.ts: the FTC Dashboard canvas state machine behind drawCanvasOps (INTEROP-SPEC
// §6.3, §9.2): the transform (each part replaces its component, never composes), the page-frame mapping, spline
// sampling, stroke: false fills, the state carried between ops, skipped ops, and the color parsing.  Synthetic ops only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CANVAS_SPLINE_SAMPLES,
  CANVAS_TEXT_MAX_PX,
  CANVAS_TEXT_PX,
  MAX_CANVAS_OPS,
  PAGE_HALF,
  applyCanvasState,
  blendOver,
  canvasFontPx,
  canvasInitialState,
  canvasPoint,
  pageToField,
  parseCanvasColor,
  resolveCanvasOps,
  splineSamples,
} from '../src/field/canvasOps.ts';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const closeAll = (a, b, eps = 1e-9) => {
  assert.equal(a.length, b.length, `length ${a.length} != ${b.length}`);
  a.forEach((x, i) => close(x, b[i], eps));
};
const circle = (x, y, radius = 1, stroke = true) => ({ type: 'circle', x, y, radius, stroke });

// ------------------------------------------------------------------------------------------------ transform

test('translate replaces the origin: a second translate does not add to the first', () => {
  const { prims } = resolveCanvasOps([{ type: 'translate', x: 10, y: 5 }, { type: 'translate', x: 3, y: -2 }, circle(1, 1)]);
  assert.equal(prims.length, 1);
  close(prims[0].x, 4);
  close(prims[0].y, -1);
});

test('rotation replaces the angle: two quarter turns stay one quarter turn', () => {
  const q = Math.PI / 2;
  const { prims } = resolveCanvasOps([{ type: 'rotation', rotation: q }, { type: 'rotation', rotation: q }, circle(1, 0)]);
  close(prims[0].x, 0);
  close(prims[0].y, 1);
});

test('scale replaces the scale: 2 then 3 is 3, not 6', () => {
  const { prims } = resolveCanvasOps([{ type: 'scale', scaleX: 2, scaleY: 2 }, { type: 'scale', scaleX: 3, scaleY: 3 }, circle(1, 1, 2)]);
  close(prims[0].x, 3);
  close(prims[0].y, 3);
  close(prims[0].r, 6);
});

test('each part replaces only its own component: translate after rotation keeps the rotation', () => {
  const ops = [{ type: 'rotation', rotation: Math.PI / 2 }, { type: 'scale', scaleX: 2, scaleY: 1 }, { type: 'translate', x: 10, y: 20 }, circle(1, 0)];
  const { prims } = resolveCanvasOps(ops);
  // origin + R·(S·p) = (10, 20) + R90·(2, 0) = (10, 22)
  close(prims[0].x, 10);
  close(prims[0].y, 22);
});

test('a point maps as origin + R·(S·p): scale first, then rotation, then the origin', () => {
  const s = { tx: 1, ty: 2, rot: Math.PI / 2, sx: 2, sy: 3 };
  const [x, y] = canvasPoint(s, 1, 1);
  // S·p = (2, 3); R90 = (-3, 2); + origin = (-2, 4)
  close(x, -2);
  close(y, 4);
  // the identity leaves a point alone
  assert.deepEqual(canvasPoint(canvasInitialState(), 7, -3), [7, -3]);
});

test('a non-uniform scale makes a circle the mean of the two radii', () => {
  const { prims } = resolveCanvasOps([{ type: 'scale', scaleX: 1, scaleY: 3 }, circle(0, 0, 2)]);
  close(prims[0].r, 4);
});

test('a transform with numbers missing is ignored (the last good value stays)', () => {
  const { prims } = resolveCanvasOps([{ type: 'translate', x: 5, y: 5 }, { type: 'translate', x: Number.NaN, y: 1 }, circle(0, 0)]);
  close(prims[0].x, 5);
  close(prims[0].y, 5);
});

// ------------------------------------------------------------------------------------------------ page frame

test('page frame: field x = 72 − page y, field y = 72 − page x', () => {
  assert.deepEqual(pageToField(0, 0), [72, 72]);
  assert.deepEqual(pageToField(144, 144), [-72, -72]);
  assert.deepEqual(pageToField(72, 72), [0, 0]);
  assert.deepEqual(pageToField(10, 30), [42, 62]);
  assert.equal(PAGE_HALF, 72);
});

test('page-frame text ignores the transform and is marked as FTC frame', () => {
  const ops = [
    { type: 'translate', x: 50, y: 50 },
    { type: 'rotation', rotation: 1 },
    { type: 'text', text: 'Page', x: 10, y: 30, font: '16px sans-serif', theta: 0, stroke: false, usePageFrame: true },
    { type: 'text', text: 'Field', x: 1, y: 0, font: '16px sans-serif', theta: 0, stroke: false, usePageFrame: false },
  ];
  const { prims } = resolveCanvasOps(ops);
  assert.equal(prims[0].kind, 'text');
  assert.equal(prims[0].page, true);
  closeAll([prims[0].x, prims[0].y], [42, 62]);
  assert.equal(prims[1].page, false);
  closeAll([prims[1].x, prims[1].y], [50 + Math.cos(1), 50 + Math.sin(1)]);
});

test('a page-frame grid draws numTicks lines each way, mapped into the field', () => {
  const grid = { type: 'grid', x: 0, y: 0, width: 144, height: 144, numTicksX: 7, numTicksY: 7, theta: 0, pivotX: 0, pivotY: 0, usePageFrame: true };
  const { prims } = resolveCanvasOps([grid]);
  assert.equal(prims.length, 14);
  assert.ok(prims.every((p) => p.kind === 'path' && p.page && !p.closed && !p.fill));
  // the first line across x runs at page x = 0 from page y 0 to 144: field y = 72, field x from 72 to -72
  closeAll(prims[0].pts, [72, 72, -72, 72]);
  // the last line across y runs at page y = 144
  closeAll(prims[13].pts, [-72, 72, -72, -72]);
});

test('a grid with fewer than two ticks is skipped', () => {
  const grid = { type: 'grid', x: 0, y: 0, width: 10, height: 10, numTicksX: 1, numTicksY: 3, theta: 0, pivotX: 0, pivotY: 0, usePageFrame: false };
  const r = resolveCanvasOps([grid]);
  assert.equal(r.prims.length, 0);
  assert.equal(r.skipped, 1);
});

// ------------------------------------------------------------------------------------------------ splines

test('a spline is sampled at 32 points from t = 0 to t = 1', () => {
  assert.equal(CANVAS_SPLINE_SAMPLES, 32);
  const sp = { type: 'spline', ax: 0, bx: 0, cx: 0, dx: 0, ex: 10, fx: 1, ay: 1, by: 0, cy: 0, dy: 0, ey: 0, fy: 2 };
  const pts = splineSamples(sp);
  assert.equal(pts.length, 64);
  closeAll(pts.slice(0, 2), [1, 2]);
  // t = 1: x = 10 + 1, y = 1 + 2
  closeAll(pts.slice(-2), [11, 3]);
  // t = 1/31 on the line x = 10 t + 1
  close(pts[2], 10 / 31 + 1);
  // a quintic: y = t⁵ + 2 at the middle sample
  const t = 15 / 31;
  close(pts[31], t ** 5 + 2);
});

test('a spline goes through the transform and is an open stroke', () => {
  const sp = { type: 'spline', ax: 0, bx: 0, cx: 0, dx: 0, ex: 1, fx: 0, ay: 0, by: 0, cy: 0, dy: 0, ey: 0, fy: 0 };
  const { prims } = resolveCanvasOps([{ type: 'stroke', color: '#123456' }, { type: 'translate', x: 5, y: 0 }, sp]);
  assert.equal(prims[0].kind, 'path');
  assert.equal(prims[0].pts.length, CANVAS_SPLINE_SAMPLES * 2);
  assert.equal(prims[0].closed, false);
  assert.equal(prims[0].fill, false);
  assert.equal(prims[0].color, '#123456');
  closeAll(prims[0].pts.slice(0, 2), [5, 0]);
  closeAll(prims[0].pts.slice(-2), [6, 0]);
});

// ------------------------------------------------------------------------------------------------ stroke and fill

test('stroke: false fills a circle or polygon with the fill color; stroke: true outlines with the stroke color', () => {
  const ops = [
    { type: 'stroke', color: '#3F51B5' },
    { type: 'fill', color: '#4CAF50' },
    circle(0, 0, 2, false),
    circle(0, 0, 2, true),
    { type: 'polygon', xPoints: [0, 1, 1], yPoints: [0, 0, 1], stroke: false },
    { type: 'polygon', xPoints: [0, 1, 1], yPoints: [0, 0, 1], stroke: true },
    { type: 'polyline', xPoints: [0, 1, 2], yPoints: [0, 1, 0] },
  ];
  const { prims } = resolveCanvasOps(ops);
  assert.deepEqual(prims.map((p) => [p.kind, p.fill, p.color]), [
    ['circle', true, '#4CAF50'],
    ['circle', false, '#3F51B5'],
    ['path', true, '#4CAF50'],
    ['path', false, '#3F51B5'],
    ['path', false, '#3F51B5'],
  ]);
  assert.equal(prims[2].closed, true);
  assert.equal(prims[4].closed, false);
});

test('state ops change only the ops after them', () => {
  const ops = [circle(0, 0), { type: 'stroke', color: 'red' }, { type: 'strokeWidth', width: 3 }, { type: 'alpha', alpha: 0.4 }, circle(0, 0)];
  const { prims } = resolveCanvasOps(ops);
  assert.deepEqual([prims[0].color, prims[0].width, prims[0].alpha], ['#000000', 1, 1]);
  assert.deepEqual([prims[1].color, prims[1].width, prims[1].alpha], ['red', 3, 0.4]);
});

test('applyCanvasState: state ops return true, shapes false; alpha is clamped', () => {
  const s = canvasInitialState();
  assert.equal(applyCanvasState(s, { type: 'alpha', alpha: 4 }), true);
  assert.equal(s.alpha, 1);
  assert.equal(applyCanvasState(s, { type: 'alpha', alpha: -1 }), true);
  assert.equal(s.alpha, 0);
  assert.equal(applyCanvasState(s, circle(0, 0)), false);
  assert.equal(applyCanvasState(s, { type: 'stroke', color: '  ' }), true);
  assert.equal(s.stroke, '#000000');
});

test('polygon points: the shorter array decides, and a bad number skips the op', () => {
  const r1 = resolveCanvasOps([{ type: 'polyline', xPoints: [0, 1, 2, 3], yPoints: [0, 1] }]);
  assert.deepEqual(r1.prims[0].pts, [0, 0, 1, 1]);
  const r2 = resolveCanvasOps([{ type: 'polyline', xPoints: [0, 'a'], yPoints: [0, 1] }]);
  assert.equal(r2.prims.length, 0);
  assert.equal(r2.skipped, 1);
});

// ------------------------------------------------------------------------------------------------ text, skips, input

test('text: color by its stroke flag, size from its font within readable limits, empty text skipped', () => {
  const ops = [
    { type: 'stroke', color: '#111111' },
    { type: 'fill', color: '#222222' },
    { type: 'text', text: 'A', x: 0, y: 0, font: '8px Arial', theta: 0, stroke: true, usePageFrame: false },
    { type: 'text', text: 'B', x: 0, y: 0, font: '40px Arial', theta: 0, stroke: false, usePageFrame: false },
    { type: 'text', text: '   ', x: 0, y: 0, font: '12px Arial', theta: 0, stroke: false, usePageFrame: false },
  ];
  const r = resolveCanvasOps(ops, { minTextPx: 11 });
  assert.equal(r.prims.length, 2);
  assert.deepEqual([r.prims[0].color, r.prims[0].size], ['#111111', 11]);
  assert.deepEqual([r.prims[1].color, r.prims[1].size], ['#222222', CANVAS_TEXT_MAX_PX]);
  assert.equal(r.skipped, 1);
  assert.equal(canvasFontPx('bold 14.5px Roboto'), 14.5);
  assert.equal(canvasFontPx(undefined), CANVAS_TEXT_PX);
});

test('images and unknown op types are skipped and counted; the ops list is not changed', () => {
  const ops = [
    { type: 'image', path: '/field.png', x: 0, y: 0, width: 144, height: 144, theta: 0, pivotX: 0, pivotY: 0, usePageFrame: true },
    { type: 'sparkle' },
    null,
    circle(1, 2),
  ];
  const copy = JSON.stringify(ops);
  const r = resolveCanvasOps(ops);
  assert.equal(r.prims.length, 1);
  assert.equal(r.skipped, 3);
  assert.equal(JSON.stringify(ops), copy);
});

test('at most MAX_CANVAS_OPS ops are read', () => {
  const ops = Array.from({ length: MAX_CANVAS_OPS + 5 }, (_, i) => circle(i, 0));
  const r = resolveCanvasOps(ops);
  assert.equal(r.prims.length, MAX_CANVAS_OPS);
  assert.equal(r.skipped, 5);
});

test('no ops or not a list: nothing drawn', () => {
  assert.deepEqual(resolveCanvasOps(undefined), { prims: [], skipped: 0 });
  assert.deepEqual(resolveCanvasOps([]), { prims: [], skipped: 0 });
  assert.deepEqual(resolveCanvasOps({}), { prims: [], skipped: 0 });
});

test('a Road Runner style robot drawing: translate and rotation set per robot, never accumulated', () => {
  // the same robot drawn twice at two poses: each draw sets its own translate and rotation
  const robot = (x, y, h) => [
    { type: 'translate', x, y },
    { type: 'rotation', rotation: h },
    circle(0, 0, 9),
    { type: 'polyline', xPoints: [0, 9], yPoints: [0, 0] },
  ];
  const { prims } = resolveCanvasOps([...robot(10, 0, 0), ...robot(-20, 30, Math.PI / 2)]);
  closeAll([prims[0].x, prims[0].y], [10, 0]);
  closeAll(prims[1].pts, [10, 0, 19, 0]);
  closeAll([prims[2].x, prims[2].y], [-20, 30]);
  closeAll(prims[3].pts, [-20, 30, -20, 39]);
});

// ------------------------------------------------------------------------------------------------ colors

test('parseCanvasColor: hex with and without alpha, rgb(), and rgba()', () => {
  assert.deepEqual(parseCanvasColor('#4CAF50'), [76, 175, 80, 1]);
  const a = parseCanvasColor('#4CAF507A');
  assert.deepEqual(a.slice(0, 3), [76, 175, 80]);
  close(a[3], 0x7a / 255);
  assert.deepEqual(parseCanvasColor('#f00'), [255, 0, 0, 1]);
  const b = parseCanvasColor('#f008');
  assert.deepEqual(b.slice(0, 3), [255, 0, 0]);
  close(b[3], 0x88 / 255);
  assert.deepEqual(parseCanvasColor('rgb(1, 2, 3)'), [1, 2, 3, 1]);
  assert.deepEqual(parseCanvasColor('rgba(1,2,3,0.5)'), [1, 2, 3, 0.5]);
  assert.deepEqual(parseCanvasColor('rgb(1 2 3 / 25%)'), [1, 2, 3, 0.25]);
  assert.equal(parseCanvasColor('goldenrod'), null);
  assert.equal(parseCanvasColor('#12345'), null);
  assert.equal(parseCanvasColor(42), null);
});

test('blendOver lays a color over a background at an opacity', () => {
  assert.equal(blendOver([255, 255, 255], [0, 0, 0], 1), '#ffffff');
  assert.equal(blendOver([255, 255, 255], [0, 0, 0], 0), '#000000');
  assert.equal(blendOver([255, 0, 0], [0, 0, 255], 0.5), '#800080');
  assert.equal(blendOver([255, 0, 0], [0, 0, 0], 3), '#ff0000');
});
