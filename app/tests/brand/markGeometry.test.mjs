// The Kinetic mark's geometry and the loader's motion (src/components/brand/markGeometry.ts): the logo is the curve
// family's logo frame, every frame keeps round bends, the trace meets the dot in round joins (no sharp notch), the
// oscillator settles within 4.5 s once the work is done (snapping as tightly as the approved reference), a swing
// that comes back grows over about a period, and reduced motion draws the still logo.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  H_MAX,
  H_MIN,
  LOGO_H,
  MARK_DOT,
  MARK_JOINS_PATH,
  MARK_JOIN_RADII,
  MARK_LOADER,
  MARK_PATH,
  MARK_STROKE,
  WAITING_OPACITY,
  curvePath,
  flatten,
  loaderFrame,
  loaderStart,
  loaderStep,
  markJoins,
  minVisibleBend,
  parsePath,
} from '../../src/components/brand/markGeometry.ts';

const HS = [];
for (let h = H_MIN; h <= H_MAX + 1e-9; h += 0.5) HS.push(h);
const W = MARK_STROKE / 2;

function segDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
function traceDist(p, pts) {
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(p, pts[i - 1], pts[i]));
  return d;
}

test('the logo is the family frame at LOGO_H, exactly', () => {
  assert.equal(curvePath(LOGO_H), MARK_PATH);
  assert.equal(parsePath(MARK_PATH).length, 3);
});

test('every frame from h 4 to 66 keeps its visible bends at a radius of at least 38', () => {
  for (const h of HS) {
    const r = minVisibleBend(curvePath(h));
    assert.ok(r >= 38, `h ${h}: tightest visible bend ${r.toFixed(1)}`);
  }
});

test('the trace meets the dot in two round joins at every h (no sharp notch under or over the rise)', () => {
  for (const h of HS) {
    const d = curvePath(h);
    const { joins } = markJoins(d);
    assert.equal(joins.length, 2, `h ${h}: both joins`);
    const pts = flatten(parsePath(d), 256);
    for (const j of joins) {
      // The join's circle touches the dot and rests on the trace's edge without cutting into the trace anywhere.
      assert.ok(Math.abs(Math.hypot(j.center[0] - MARK_DOT.cx, j.center[1] - MARK_DOT.cy) - (MARK_DOT.r + j.radius)) < 0.01, `h ${h}: touches the dot`);
      assert.ok(traceDist(j.center, pts) >= W + j.radius - 0.05, `h ${h}: clear of the trace`);
      assert.ok(Math.abs(Math.hypot(j.onTrace[0] - j.foot[0], j.onTrace[1] - j.foot[1]) - W) < 1e-6);
      // The filled sliver closes through the inside of the mark (foot to the dot's center).
      for (let k = 0; k <= 20; k++) {
        const p = [j.foot[0] + ((MARK_DOT.cx - j.foot[0]) * k) / 20, j.foot[1] + ((MARK_DOT.cy - j.foot[1]) * k) / 20];
        const inside = traceDist(p, pts) <= W + 1e-6 || Math.hypot(p[0] - MARK_DOT.cx, p[1] - MARK_DOT.cy) <= MARK_DOT.r;
        assert.ok(inside, `h ${h}: closing edge inside the mark`);
      }
    }
    assert.deepEqual(
      joins.map((j) => j.radius),
      [MARK_JOIN_RADII.under, MARK_JOIN_RADII.over],
    );
  }
  assert.equal(markJoins().d, MARK_JOINS_PATH);
  assert.match(MARK_JOINS_PATH, /^M [\d. ]+ A 40 40 0 0 [01] [\d. ]+ L [\d. ]+ L 44 183 Z M [\d. ]+ A 12 12 0 0 [01] [\d. ]+ L [\d. ]+ L 44 183 Z$/);
});

/** Runs the loader undamped for `waitS`, then done; returns the seconds from done to settled (Infinity if not in 10 s). */
function settleTime(waitS, dt = 1 / 60) {
  let s = loaderStart();
  for (let t = 0; t < waitS; t += dt) s = loaderStep(s, dt, false);
  for (let t = 0; t < 10; t += dt) {
    s = loaderStep(s, dt, true);
    if (s.settled) return t + dt;
  }
  return Infinity;
}

test('while waiting the overshoot swings undamped at the amplitude, and the trace draws in over 1.1 s', () => {
  const W0 = (2 * Math.PI) / MARK_LOADER.periodS;
  let s = loaderStart();
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < 60 * 20; i++) {
    s = loaderStep(s, 1 / 60, false);
    if (i === Math.round(60 * MARK_LOADER.drawS) - 2) assert.ok(s.reveal < 1);
    lo = Math.min(lo, s.e);
    hi = Math.max(hi, s.e);
  }
  assert.equal(s.reveal, 1);
  assert.equal(s.settled, false);
  assert.ok(Math.abs(Math.hypot(s.e, s.v / W0) - MARK_LOADER.amp) < 1e-9);
  assert.ok(hi > MARK_LOADER.amp - 0.5 && lo < -MARK_LOADER.amp + 0.5, `swing ${lo.toFixed(1)}..${hi.toFixed(1)}`);
  // The family keeps every swing frame in range.
  assert.ok(LOGO_H + lo >= H_MIN - 1e-9 && LOGO_H + hi <= H_MAX + 1e-9);
});

test('once done, damping 0.32 settles it onto the logo within 4.5 s from any point of the swing', () => {
  assert.equal(MARK_LOADER.zeta, 0.32);
  // The approved reference snaps at |e| < 0.15 and |v| < 0.6.
  assert.equal(MARK_LOADER.settleE, 0.15);
  assert.equal(MARK_LOADER.settleV, 0.6);
  for (let k = 0; k < 30; k++) {
    const t = settleTime(1.1 + (k * MARK_LOADER.periodS) / 30);
    assert.ok(t <= 4.5, `done at phase ${k}/30: settled after ${t.toFixed(2)} s`);
  }
  // Done before the draw-in finished: it still draws in, then settles.
  assert.ok(settleTime(0) <= 4.5);
  let s = loaderStart();
  while (!s.settled) s = loaderStep(s, 1 / 60, true);
  const f = loaderFrame(s, { reduced: false, done: true });
  assert.deepEqual(f, { d: MARK_PATH, joins: MARK_JOINS_PATH, reveal: 1, opacity: 1, still: true });
  assert.equal(loaderStep(s, 1 / 60, true), s, 'a settled loader stays put');
});

test('waiting again before it settled grows the swing back over about a period, never in one frame', () => {
  const W0 = (2 * Math.PI) / MARK_LOADER.periodS;
  const energy = (s) => Math.hypot(s.e, s.v / W0);
  let s = loaderStart();
  for (let i = 0; i < 120; i++) s = loaderStep(s, 1 / 60, false);
  for (let i = 0; i < 90; i++) s = loaderStep(s, 1 / 60, true);
  const low = energy(s);
  assert.ok(low < MARK_LOADER.amp / 2, `damped to ${low.toFixed(1)}`);
  s = loaderStep(s, 1 / 60, false);
  assert.ok(energy(s) < low + 1, `one frame grows it by ${(energy(s) - low).toFixed(2)}, not to the amplitude`);
  for (let i = 0; i < 60 * 4; i++) s = loaderStep(s, 1 / 60, false);
  assert.ok(Math.abs(energy(s) - MARK_LOADER.amp) < 1e-9, 'back at the amplitude');
});

test('reduced motion: no drawing or swinging, the still logo at 45% while waiting and 100% when done', () => {
  const mid = loaderStep(loaderStep(loaderStart(), 0.05, false), 0.05, false);
  for (const s of [loaderStart(), mid]) {
    assert.deepEqual(loaderFrame(s, { reduced: true, done: false }), { d: MARK_PATH, joins: MARK_JOINS_PATH, reveal: 1, opacity: WAITING_OPACITY, still: true });
    assert.deepEqual(loaderFrame(s, { reduced: true, done: true }), { d: MARK_PATH, joins: MARK_JOINS_PATH, reveal: 1, opacity: 1, still: true });
  }
  assert.equal(WAITING_OPACITY, 0.45);
});

test('a drawing frame shows the joins only once the trace has reached them', () => {
  const f0 = loaderFrame(loaderStart(), { reduced: false, done: false });
  assert.equal(f0.joins, '');
  assert.equal(f0.reveal, 0);
  let s = loaderStart();
  for (let i = 0; i < 90; i++) s = loaderStep(s, 1 / 60, false);
  const f1 = loaderFrame(s, { reduced: false, done: false });
  assert.equal(f1.d, curvePath(LOGO_H + s.e));
  assert.equal(f1.joins, markJoins(f1.d).d);
});

test('the logo is centered in its square box: equal margins left and right, and top and bottom', async () => {
  const g = await import('../../src/components/brand/markGeometry.ts');
  const w = g.MARK_STROKE / 2;
  let x0 = g.MARK_DOT.cx - g.MARK_DOT.r, x1 = g.MARK_DOT.cx + g.MARK_DOT.r, y0 = g.MARK_DOT.cy - g.MARK_DOT.r, y1 = g.MARK_DOT.cy + g.MARK_DOT.r;
  for (const [x, y] of g.flatten(g.parsePath(g.MARK_PATH), 512)) {
    x0 = Math.min(x0, x - w); x1 = Math.max(x1, x + w); y0 = Math.min(y0, y - w); y1 = Math.max(y1, y + w);
  }
  // the measured outer edges match the recorded bounds
  for (const [k, v] of Object.entries({ x0, x1, y0, y1 })) assert.ok(Math.abs(v - g.MARK_BOUNDS[k]) < 0.6, `${k} ${v}`);
  const [vx, vy, vw, vh] = g.MARK_SQUARE_VIEWBOX.split(' ').map(Number);
  assert.ok(Math.abs((x0 - vx) - (vx + vw - x1)) < 1, `left ${x0 - vx} vs right ${vx + vw - x1}`);
  assert.ok(Math.abs((y0 - vy) - (vy + vh - y1)) < 1, `top ${y0 - vy} vs bottom ${vy + vh - y1}`);
  const [tx, ty, tw, th] = g.MARK_TIGHT_VIEWBOX.split(' ').map(Number);
  assert.ok(Math.abs((x0 - tx) - (tx + tw - x1)) < 1 && Math.abs((y0 - ty) - (ty + th - y1)) < 1, 'tight box centered');
});
