// Unit tests for src/tuning/drive/metrics.ts (validation-run metrics, DRIVE-TUNING-SPEC §3.7). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  agreement,
  compareMetric,
  compareValidation,
  endError,
  errorStats,
  pathLengths,
  projectOnPath,
  rmsError,
  turnMetrics,
  validationMetrics,
} from '../../src/tuning/drive/metrics.ts';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a} (tol ${tol})`);
const deg = Math.PI / 180;

/** Sample a trace from a function of time s in [0, dur]. */
function trace(fn, dur = 2, dt = 0.02) {
  const t = [];
  const x = [];
  const y = [];
  const heading = [];
  for (let s = 0; s <= dur + 1e-9; s += dt) {
    const p = fn(s);
    t.push(s);
    x.push(p.x);
    y.push(p.y);
    heading.push(p.h ?? 0);
  }
  return { t, x, y, heading };
}

test('errorStats and rmsError', () => {
  const s = errorStats([3, -4, NaN]);
  assert.equal(s.peak, 4);
  close(s.rms, Math.sqrt(12.5), 1e-12);
  assert.equal(s.n, 2);
  assert.ok(Number.isNaN(errorStats([]).rms));
  close(rmsError([1, 2, 3], [1, 2, 5]), Math.sqrt(4 / 3), 1e-12);
  assert.throws(() => rmsError([1], [1, 2]), RangeError);
});

test('endError wraps the heading error', () => {
  const e = endError({ x: 49, y: -1, heading: 179 * deg }, { x: 48, y: 0, heading: -179 * deg });
  assert.equal(e.dx, 1);
  assert.equal(e.dy, -1);
  close(e.distance, Math.SQRT2, 1e-12);
  close(e.heading, -2 * deg, 1e-12);
});

test('projectOnPath: signed cross-track (left positive) and along-track progress', () => {
  const path = [{ x: 0, y: 0 }, { x: 48, y: 0 }, { x: 48, y: 48 }];
  assert.deepEqual(pathLengths(path), [0, 48, 96]);
  const left = projectOnPath({ x: 10, y: 2 }, path);
  close(left.cross, 2, 1e-12);
  close(left.along, 10, 1e-12);
  const right = projectOnPath({ x: 10, y: -2 }, path);
  close(right.cross, -2, 1e-12);
  // On the second leg (heading +y), a point at x = 46 is left of the path.
  const leg2 = projectOnPath({ x: 46, y: 20 }, path);
  close(leg2.cross, 2, 1e-12);
  close(leg2.along, 68, 1e-12);
  // Past the end the error is along-track (extended last segment).
  const past = projectOnPath({ x: 48.5, y: 51 }, path);
  close(past.along, 99, 1e-12);
  close(past.cross, -0.5, 1e-12);
});

test('Line run: cross-track, overshoot past the end, settling, and duration', () => {
  const path = [{ x: 0, y: 0 }, { x: 48, y: 0 }];
  // Goes to 50 in at t = 1.5 s with a 1 in drift left, comes back to 48 by t = 2.0 and stays.
  const tr = trace((s) => {
    const x = s < 1.5 ? (50 * s) / 1.5 : s < 2 ? 50 - (2 * (s - 1.5)) / 0.5 : 48;
    const y = s < 1 ? s : 1 - Math.min(1, s - 1);
    return { x, y };
  }, 3);
  const m = validationMetrics(tr, path);
  close(m.overshoot, 2, 0.05, 'overshoot');
  close(m.crossPeak, 1, 0.02, 'peak cross-track');
  assert.ok(m.crossRms > 0 && m.crossRms < 1);
  close(m.duration, 3, 1e-9);
  close(m.end.distance, 0, 1e-9);
  // It passes through the 1 in band on the way out, leaves it past x = 49, and is back in it for good near t = 1.75 s.
  close(m.settlingTime, 1.75, 0.03, 'settling');
});

test('interior vertices: running past a turnaround is not cross-track error; outside a corner reads the perpendicular offset', () => {
  const outAndBack = [{ x: 0, y: 0 }, { x: 48, y: 0 }, { x: 0, y: 0 }];
  const past = projectOnPath({ x: 50, y: 0 }, outAndBack);
  close(past.cross, 0, 1e-12, 'turnaround overshoot');
  const pastRight = projectOnPath({ x: 50, y: -0.5 }, outAndBack);
  close(Math.abs(pastRight.cross), 0.5, 1e-12, 'only the sideways part counts');
  const corner = [{ x: 0, y: 0 }, { x: 48, y: 0 }, { x: 48, y: 48 }];
  close(projectOnPath({ x: 49, y: -1 }, corner).cross, -1, 1e-12, 'outside the corner, right of both legs');
  // A Line run (out and back) that overshoots the turnaround by 2 in keeps its cross-track peak at the real drift.
  const tr = trace((s) => ({ x: s < 1 ? 50 * s : 50 - 50 * (s - 1), y: 0.25 }), 2);
  const m = validationMetrics(tr, outAndBack);
  close(m.crossPeak, 0.25, 1e-9, 'cross-track peak is the drift, not the overshoot');
});

test('closed Square path does not read its first samples as overshoot', () => {
  const path = [
    { x: 0, y: 0 },
    { x: 24, y: 0 },
    { x: 24, y: 24 },
    { x: 0, y: 24 },
    { x: 0, y: 0 },
  ];
  const tr = trace((s) => {
    const d = Math.min(96, s * 32);
    if (d <= 24) return { x: d, y: -0.3 };
    if (d <= 48) return { x: 24, y: d - 24 };
    if (d <= 72) return { x: 24 - (d - 48), y: 24 };
    return { x: 0, y: 24 - (d - 72) };
  }, 3.5);
  const m = validationMetrics(tr, path);
  close(m.overshoot, 0, 1e-9, 'no overshoot');
  close(m.crossPeak, 0.3, 1e-9);
});

test('turnMetrics: overshoot past the goal in the turning direction', () => {
  const t = [];
  const h = [];
  for (let s = 0; s <= 2; s += 0.01) {
    t.push(s);
    h.push(s < 1 ? (95 * deg * s) : s < 1.5 ? 95 * deg - (5 * deg * (s - 1)) / 0.5 : 90 * deg);
  }
  const m = turnMetrics(t, h, 90 * deg);
  close(m.overshoot, 5 * deg, 1e-6);
  close(m.endError, 0, 1e-9);
  close(m.settlingTime, 1.3, 0.02);
  // Clockwise turn: overshoot measured the other way.
  const cw = turnMetrics(t, h.map((x) => -x), -90 * deg);
  close(cw.overshoot, 5 * deg, 1e-6);
});

test('before vs after table and the 5% agreement check', () => {
  const c = compareMetric(2, 1);
  assert.equal(c.improved, true);
  close(c.relative, -0.5, 1e-12);
  assert.equal(compareMetric(1, 2).improved, false);
  const path = [{ x: 0, y: 0 }, { x: 48, y: 0 }];
  const before = validationMetrics(trace((s) => ({ x: 24 * s, y: Math.sin(s * 3) })), path);
  const after = validationMetrics(trace((s) => ({ x: 24 * s, y: 0.2 * Math.sin(s * 3) })), path);
  const table = compareValidation(before, after);
  assert.equal(table.crossPeak.improved, true);
  assert.equal(table.crossRms.improved, true);
  assert.equal(agreement(100, 104).flag, false);
  assert.equal(agreement(100, 106).flag, true);
  assert.ok(Number.isNaN(agreement(0, 0).diff));
});
