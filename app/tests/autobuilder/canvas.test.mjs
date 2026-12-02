// Auto Builder field canvas: the pure geometry and hit-testing helpers (canvas/geometry.ts, canvas/hitTest.ts).
// Run: npm test (node --test; the .ts modules run with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  circleFromDrag, clampInteriorT, clampT, closesPolygon, curvePolyline, curveRange, flipDisp, flipDispRotation, flipShape,
  keepOutFromShape, nearestOnCurve, nextKeepOutId, nextName, pointOnPath, rectFromCorners, roundShape, setKeepOutShape, snapT,
} from '../../src/autobuilder/canvas/geometry.ts';
import { cursorFor, emptyScene, hitRadius, nearestOnScreenCurve, pickAt, polyOutlineDist, PRIORITY, sameItem } from '../../src/autobuilder/canvas/hitTest.ts';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { bezierPoint, segmentControls } from '../../src/autobuilder/math/trajectory.ts';

const S = 141.348;
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

function samplePathDoc() {
  const p = newPath('t', defaultProject(), { x: 24, y: 24 }, { x: 72, y: 24 });
  p.waypoints = [
    { anchor: { x: 20, y: 20 }, prevControl: null, nextControl: { x: 40, y: 20 } },
    { anchor: { x: 60, y: 60 }, prevControl: { x: 60, y: 40 }, nextControl: { x: 60, y: 80 } },
    { anchor: { x: 100, y: 100 }, prevControl: { x: 80, y: 100 }, nextControl: null },
  ];
  return p;
}

test('pointOnPath follows the Bezier at t = segment + u, with a heading', () => {
  const p = samplePathDoc();
  for (const t of [0, 0.25, 1, 1.5, 2]) {
    const i = Math.min(Math.floor(t), 1);
    const q = bezierPoint(segmentControls(p, i), t - i);
    const r = pointOnPath(p, t);
    assert.ok(near(r.x, q.x) && near(r.y, q.y), `t ${t}`);
  }
  assert.ok(near(pointOnPath(p, 0).headingDeg, 0));
  assert.ok(near(pointOnPath(p, 1).headingDeg, 90));
  // clamped outside the path, and no throw on NaN
  assert.deepEqual(pointOnPath(p, 9).x, pointOnPath(p, 2).x);
  assert.ok(Number.isFinite(pointOnPath(p, NaN).x));
  // zero-length controls at the ends fall back to the chord direction
  const flat = { ...p, waypoints: [{ anchor: { x: 0, y: 0 }, prevControl: null, nextControl: null }, { anchor: { x: 0, y: 10 }, prevControl: null, nextControl: null }] };
  assert.ok(near(pointOnPath(flat, 0).headingDeg, 90));
});

test('curvePolyline: t increases from 0 to n − 1 with exact waypoint ends; nearestOnCurve finds t', () => {
  const p = samplePathDoc();
  const c = curvePolyline(p, 40);
  assert.equal(c.length, 81);
  assert.equal(c[0].t, 0);
  assert.equal(c[c.length - 1].t, 2);
  for (let k = 1; k < c.length; k++) assert.ok(c[k].t > c[k - 1].t);
  assert.deepEqual([c[40].x, c[40].y], [60, 60]);
  const mid = pointOnPath(p, 1.3);
  const n = nearestOnCurve(c, mid.x, mid.y);
  assert.ok(Math.abs(n.t - 1.3) < 0.01, String(n.t));
  assert.ok(n.dist < 0.05);
  assert.equal(nearestOnCurve([], 1, 1), null);
  assert.equal(curvePolyline({ ...p, waypoints: [p.waypoints[0]] }).length, 1);
});

test('curveRange cuts the polyline at interpolated ends', () => {
  const c = curvePolyline(samplePathDoc(), 40);
  const r = curveRange(c, 0.5, 1.25);
  assert.ok(near(r[0].t, 0.5) && near(r[r.length - 1].t, 1.25));
  for (let k = 1; k < r.length; k++) assert.ok(r[k].t >= r[k - 1].t);
  // reversed bounds and clamping
  const r2 = curveRange(c, 1.25, 0.5);
  assert.equal(r2.length, r.length);
  const r3 = curveRange(c, -1, 5);
  assert.ok(near(r3[0].t, 0) && near(r3[r3.length - 1].t, 2));
  assert.equal(curveRange(c, 1, 1).length, 1);
});

test('t helpers: clamps and Shift-snap', () => {
  assert.equal(clampT(-1, 3), 0);
  assert.equal(clampT(7, 3), 2);
  assert.ok(clampInteriorT(0, 3) > 0 && clampInteriorT(2, 3) < 2);
  assert.equal(snapT(1.2731), 1.25);
  assert.equal(snapT(0.024), 0);
});

test('display flip is its own inverse (points and rotations)', () => {
  for (const flip of ['mirrorX', 'mirrorY', 'rotate180']) {
    for (const frame of ['pedro', 'ftc']) {
      const d = { flip, frame, S };
      const a = flipDisp(d, 12.5, -3.25);
      const b = flipDisp(d, a.x, a.y);
      assert.ok(near(b.x, 12.5, 1e-9) && near(b.y, -3.25, 1e-9), `${flip} ${frame}`);
      const r = flipDispRotation(d, flipDispRotation(d, 37));
      assert.ok(near(((r - 37 + 540) % 360) - 180, 0, 1e-9), `${flip} ${frame} rotation`);
    }
  }
  assert.deepEqual(flipDisp({ flip: null, frame: 'pedro', S }, 3, 4), { x: 3, y: 4 });
});

test('flipShape mirrors rects, circles, and polygons; setKeepOutShape keeps mirror partners in sync', () => {
  const rect = { type: 'rect', cx: 30, cy: 40, w: 10, h: 4, rotationDeg: 20 };
  const fr = flipShape(rect, 'mirrorX', 'pedro', S);
  assert.ok(near(fr.cx, S - 30, 1e-9) && fr.cy === 40 && fr.rotationDeg === 160);
  const circ = flipShape({ type: 'circle', cx: 10, cy: 20, r: 3 }, 'rotate180', 'pedro', S);
  assert.ok(near(circ.cx, S - 10, 1e-9) && near(circ.cy, S - 20, 1e-9) && circ.r === 3);
  const poly = flipShape({ type: 'polygon', points: [{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 1 }] }, 'mirrorY', 'pedro', S);
  assert.deepEqual(poly.points[1], { x: 3, y: Math.round((S - 4) * 1000) / 1000 });
  assert.equal(flipShape(rect, 'none', 'pedro', S), rect);

  const list = [
    { id: 'a', name: 'A', shape: rect, marginIn: 0, alliance: 'red', autoOnly: false, enabled: true },
    { id: 'b', name: 'B', shape: fr, marginIn: 0, alliance: 'blue', autoOnly: false, enabled: true, mirrorOf: 'a' },
    { id: 'c', name: 'C', shape: { type: 'circle', cx: 5, cy: 5, r: 1 }, marginIn: 0, alliance: 'both', autoOnly: false, enabled: true },
  ];
  const moved = { ...rect, cx: 50 };
  const out = setKeepOutShape(list, 'a', moved, 'mirrorX', 'pedro', S);
  assert.equal(out[0].shape.cx, 50);
  assert.ok(near(out[1].shape.cx, S - 50, 1e-3));
  assert.equal(out[2], list[2]);
  // editing the mirror updates the original
  const back = setKeepOutShape(out, 'b', { ...out[1].shape, cy: 70 }, 'mirrorX', 'pedro', S);
  assert.equal(back[0].shape.cy, 70);
  // no change -> same list
  assert.equal(setKeepOutShape(out, 'a', moved, 'mirrorX', 'pedro', S), out);
  assert.equal(setKeepOutShape(out, 'zzz', moved, 'mirrorX', 'pedro', S), out);
});

test('draw-tool shapes and names', () => {
  assert.deepEqual(rectFromCorners({ x: 10, y: 30 }, { x: 30, y: 20 }), { type: 'rect', cx: 20, cy: 25, w: 20, h: 10, rotationDeg: 0 });
  // a click (no drag) makes a 12 in square at the point
  assert.deepEqual(rectFromCorners({ x: 10, y: 10 }, { x: 10.2, y: 10.1 }), { type: 'rect', cx: 10, cy: 10, w: 12, h: 12, rotationDeg: 0 });
  assert.deepEqual(circleFromDrag({ x: 5, y: 5 }, { x: 8, y: 9 }), { type: 'circle', cx: 5, cy: 5, r: 5 });
  assert.equal(circleFromDrag({ x: 5, y: 5 }, { x: 5, y: 5 }).r, 6);
  assert.equal(closesPolygon([{ x: 0, y: 0 }, { x: 10, y: 0 }], { x: 0, y: 0 }, 1), false);
  assert.equal(closesPolygon([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 5 }], { x: 0.5, y: 0.5 }, 1), true);
  assert.deepEqual(roundShape({ type: 'circle', cx: 1.23456, cy: 2, r: 3.00049 }), { type: 'circle', cx: 1.235, cy: 2, r: 3 });
  assert.equal(nextName(['Marker 1', 'Marker 3'], 'Marker'), 'Marker 2');
  const k1 = keepOutFromShape([], { type: 'circle', cx: 1, cy: 1, r: 1 });
  assert.equal(k1.id, 'area-1');
  assert.equal(k1.name, 'No-go area 1');
  assert.match(k1.id, /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(nextKeepOutId([k1]), 'area-2');
  assert.equal(k1.alliance, 'both');
  assert.equal(k1.enabled, true);
});

test('pickAt: priorities, radii, touch, bodies, outlines, and curves', () => {
  const sc = emptyScene();
  sc.points.push({ item: { kind: 'anchor', index: 0 }, x: 100, y: 100, r: 11, priority: PRIORITY.anchor });
  sc.points.push({ item: { kind: 'control', index: 0, which: 'next' }, x: 106, y: 100, r: 9, priority: PRIORITY.control });
  sc.points.push({ item: { kind: 'marker', index: 2, end: false }, x: 200, y: 100, r: 10, priority: PRIORITY.marker });
  sc.bodies.push({ item: { kind: 'keepOut', id: 'big' }, priority: PRIORITY.keepOutOutline, poly: [0, 0, 400, 0, 400, 400, 0, 400], outline: 5 });
  sc.bodies.push({ item: { kind: 'keepOut', id: 'edit' }, priority: PRIORITY.keepOutBody, circle: { x: 300, y: 300, r: 20 } });
  sc.curves.push({ pts: [{ x: 0, y: 200, t: 0 }, { x: 400, y: 200, t: 2 }], r: 6, priority: PRIORITY.curve, make: (t) => ({ kind: 'curve', t }) });

  // the control handle beats the anchor even when the anchor is nearer
  assert.deepEqual(pickAt(sc, 101, 100).item, { kind: 'control', index: 0, which: 'next' });
  // outside the control's radius only the anchor hits
  assert.deepEqual(pickAt(sc, 92, 100).item, { kind: 'anchor', index: 0 });
  // touch widens the marker's radius
  assert.equal(pickAt(sc, 200, 116), null);
  assert.deepEqual(pickAt(sc, 200, 116, true).item, { kind: 'marker', index: 2, end: false });
  assert.ok(hitRadius(10, true) >= 18 && hitRadius(10, false) === 10);
  // the curve reports the interpolated t
  const c = pickAt(sc, 100, 203);
  assert.equal(c.item.kind, 'curve');
  assert.ok(near(c.item.t, 0.5));
  // an outline-only body: the inside does not hit, the edge does (and loses to the curve)
  assert.equal(pickAt(sc, 150, 150), null);
  assert.deepEqual(pickAt(sc, 2, 150).item, { kind: 'keepOut', id: 'big' });
  assert.equal(pickAt(sc, 2, 200).item.kind, 'curve');
  // a body being edited hits inside
  assert.deepEqual(pickAt(sc, 305, 305).item, { kind: 'keepOut', id: 'edit' });
  // a label box hits like a body
  sc.bodies[0].box = { x: 150, y: 140, w: 40, h: 16 };
  assert.deepEqual(pickAt(sc, 160, 148).item, { kind: 'keepOut', id: 'big' });
});

test('hit helpers: outline distance, screen curve, cursors, item identity', () => {
  assert.ok(near(polyOutlineDist([0, 0, 10, 0, 10, 10, 0, 10], 5, 5), 5));
  assert.ok(near(polyOutlineDist([0, 0, 10, 0, 10, 10, 0, 10], 12, 5), 2));
  const n = nearestOnScreenCurve([{ x: 0, y: 0, t: 0 }, { x: 10, y: 0, t: 1 }, { x: 10, y: 10, t: 2 }], 12, 5);
  assert.ok(near(n.dist, 2) && near(n.t, 1.5));
  assert.equal(cursorFor(null), 'default');
  assert.equal(cursorFor({ kind: 'anchor', index: 0 }, { locked: true }), 'not-allowed');
  assert.equal(cursorFor({ kind: 'anchor', index: 0 }), 'grab');
  assert.equal(cursorFor({ kind: 'curve', t: 1 }), 'copy');
  assert.equal(cursorFor({ kind: 'keepOut', id: 'x' }), 'move');
  assert.ok(sameItem({ kind: 'curve', t: 1 }, { kind: 'curve', t: 1.4 }));
  assert.ok(!sameItem({ kind: 'anchor', index: 0 }, { kind: 'anchor', index: 1 }));
  assert.ok(sameItem({ kind: 'keepOutHandle', id: 'a', handle: { kind: 'vertex', index: 2, x: 1, y: 1 } }, { kind: 'keepOutHandle', id: 'a', handle: { kind: 'vertex', index: 2, x: 5, y: 5 } }));
  assert.ok(!sameItem({ kind: 'keepOutHandle', id: 'a', handle: { kind: 'vertex', index: 2, x: 1, y: 1 } }, { kind: 'keepOutHandle', id: 'a', handle: { kind: 'vertex', index: 1, x: 1, y: 1 } }));
  assert.ok(sameItem(null, null));
  assert.ok(!sameItem(null, { kind: 'anchor', index: 0 }));
});
