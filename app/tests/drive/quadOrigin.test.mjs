// Unit tests for src/tuning/characterize/quadOrigin.ts (through-origin quadratic and coast-down, DRIVE-TUNING-SPEC §3.5
// HEADING_BRAKE, BRAKE, PREDICTIVE_BRAKE; MECHANISM-TOOLS-SPEC §4.4.4 COAST). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  quadOriginFit,
  quadOriginPredict,
  coastDownFit,
  coastTime,
  coastDistance,
} from '../../src/tuning/characterize/quadOrigin.ts';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a} (tol ${tol})`);

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('recovers a and b exactly from braking distance against speed', () => {
  const a = 0.08;
  const b = 0.0021;
  const speed = [12, 20, 28, 35, 41, 47, 52, 58];
  const dist = speed.map((v) => quadOriginPredict(a, b, v));
  const f = quadOriginFit(speed, dist);
  assert.ok(f.ok, f.reason ?? '');
  close(f.a, a, 1e-12, 'a');
  close(f.b, b, 1e-14, 'b');
  close(f.r2, 1, 1e-12, 'r2');
  assert.equal(f.intercept, 0);
  assert.equal(f.params, 2);
});

test('equals the closed-form 2x2 normal equations (Σx², Σx³, Σx⁴)', () => {
  const r = rng(17);
  const x = [];
  const y = [];
  for (let i = 0; i < 12; i++) {
    const v = 0.2 + 5 * r();
    x.push(v);
    y.push(0.3 * v + 0.05 * v * v + 0.02 * (r() - 0.5));
  }
  let s2 = 0;
  let s3 = 0;
  let s4 = 0;
  let sxy = 0;
  let sx2y = 0;
  for (let i = 0; i < x.length; i++) {
    s2 += x[i] ** 2;
    s3 += x[i] ** 3;
    s4 += x[i] ** 4;
    sxy += x[i] * y[i];
    sx2y += x[i] ** 2 * y[i];
  }
  const det = s2 * s4 - s3 * s3;
  const a = (sxy * s4 - s3 * sx2y) / det;
  const b = (s2 * sx2y - s3 * sxy) / det;
  const f = quadOriginFit(x, y);
  assert.ok(f.ok);
  close(f.a, a, 1e-9, 'a');
  close(f.b, b, 1e-9, 'b');
});

test('exclusion and the data-sufficiency check carry through', () => {
  const x = [1, 2, 3, 4, 5, 6];
  const y = x.map((v) => 2 * v + 0.5 * v * v);
  y[2] = 100;
  const f = quadOriginFit(x, y, { exclude: x.map((_, i) => i === 2) });
  assert.ok(f.ok);
  close(f.a, 2, 1e-10);
  close(f.b, 0.5, 1e-10);
  // One speed repeated: a and b cannot be told apart.
  const g = quadOriginFit([3, 3, 3, 3], [1, 1.1, 0.9, 1]);
  assert.equal(g.ok, false);
  assert.equal(g.code, 'insufficient');
  assert.ok(Number.isNaN(g.a) && Number.isNaN(g.b));
});

/** Exact coast-down speed under dv/dt = −(a·v + b·v²): v(t) = a / ((a/v0 + b)·e^(a·t) − b). */
function coastSpeed(a, b, v0, t) {
  return a / ((a / v0 + b) * Math.exp(a * t) - b);
}

function coastRun(a, b, v0, minDt, maxDt, seed) {
  const r = rng(seed);
  const t = [];
  const v = [];
  for (let x = 0; x <= 4; x += minDt + (maxDt - minDt) * r()) {
    t.push(x);
    v.push(coastSpeed(a, b, v0, x));
  }
  return { t, v };
}

test('coast-down fit recovers a and b from jittered samples', () => {
  const a = 0.6; // 1/s
  const b = 0.0009; // 1/(rpm·s)
  const v0 = 3000; // rpm
  // Worst FTC jitter (5 to 50 ms loops) on a fast spin-down: the derivative's own error stays within 2%.
  const { t, v } = coastRun(a, b, v0, 0.005, 0.05, 29);
  const f = coastDownFit(t, v);
  assert.ok(f.ok, f.reason ?? '');
  close(f.a, a, 0.02 * a, 'a');
  close(f.b, b, 0.02 * b, 'b');
  assert.equal(f.used[0], false);
  assert.equal(f.used[t.length - 1], false);
  assert.equal(f.speed.length, t.length);
  assert.ok(f.decel[5] > 0, 'deceleration is positive while slowing down');
  // Faster loops (5 to 20 ms): within 0.5%.
  const fast = coastRun(a, b, v0, 0.005, 0.02, 3);
  const h = coastDownFit(fast.t, fast.v);
  close(h.a, a, 0.005 * a, 'a, fast loop');
  close(h.b, b, 0.005 * b, 'b, fast loop');
  // Reversed direction gives the same model.
  const g = coastDownFit(
    t,
    v.map((x) => -x),
  );
  close(g.a, f.a, 1e-9);
  close(g.b, f.b, 1e-12);
});

test('coast-down leaves out samples at or below the minimum speed', () => {
  const t = [];
  const v = [];
  for (let i = 0; i <= 200; i++) {
    t.push(i * 0.02);
    v.push(Math.max(0, coastSpeed(0.6, 0.0009, 3000, i * 0.02) - 300));
  }
  const f = coastDownFit(t, v, { minSpeed: 50 });
  for (let i = 0; i < t.length; i++) if (f.speed[i] <= 50) assert.equal(f.used[i], false);
  // A user exclusion (box select) is kept on top of the automatic ones.
  assert.equal(f.used[10], true);
  const g = coastDownFit(t, v, { minSpeed: 50, exclude: t.map((_, i) => i === 10) });
  assert.equal(g.used[10], false);
  assert.equal(g.n, f.n - 1);
});

test('coastTime and coastDistance match the exact solution', () => {
  const a = 0.6;
  const b = 0.0009;
  const v0 = 3000;
  const T = 2.5;
  const v1 = coastSpeed(a, b, v0, T);
  close(coastTime(a, b, v0, v1), T, 1e-9, 'time');
  // Distance by trapezoids over the exact v(t).
  let d = 0;
  const steps = 200000;
  for (let i = 0; i < steps; i++) {
    const t0 = (T * i) / steps;
    const t1 = (T * (i + 1)) / steps;
    d += 0.5 * (coastSpeed(a, b, v0, t0) + coastSpeed(a, b, v0, t1)) * (t1 - t0);
  }
  close(coastDistance(a, b, v0, v1), d, 1e-4 * d, 'distance');
});

test('coast helpers: special cases and invalid models', () => {
  // b = 0: pure exponential decay.
  close(coastTime(2, 0, 10, 5), Math.log(2) / 2, 1e-12);
  close(coastDistance(2, 0, 10, 0), 5, 1e-12);
  // a = 0: pure quadratic drag, 1/v grows linearly.
  close(coastTime(0, 0.5, 4, 2), (1 / 2 - 1 / 4) / 0.5, 1e-12);
  close(coastDistance(0, 0.5, 4, 2), Math.log(2) / 0.5, 1e-12);
  assert.equal(coastTime(0.6, 0.001, 100, 0), Infinity, 'never quite stops');
  assert.ok(Number.isFinite(coastDistance(0.6, 0.001, 100, 0)));
  // Pure quadratic drag to a stop, or a deceleration that vanishes at v1: the speed only creeps toward v1.
  assert.equal(coastTime(0, 0.5, 4, 0), Infinity);
  assert.equal(coastDistance(0, 0.5, 4, 0), Infinity);
  assert.equal(coastTime(-1, 0.5, 4, 2), Infinity);
  assert.equal(coastDistance(-1, 0.5, 4, 2), Infinity);
  assert.equal(coastTime(1, 1, 5, 5), 0);
  assert.ok(Number.isNaN(coastTime(-1, 0, 5, 1)), 'speeds up: no coast time');
  assert.ok(Number.isNaN(coastDistance(1, -1, 5, 0.5)), 'deceleration turns negative inside the range');
  assert.ok(Number.isNaN(coastTime(1, 0, 1, 5)), 'v1 above v0');
  assert.ok(Number.isNaN(coastDistance(1, 0, 5, -1)), 'negative speed');
  assert.throws(() => coastDownFit([0, 1], [0]), RangeError);
  assert.throws(() => coastDownFit([0, 1, 2], [3, 2, 1], { exclude: [true] }), RangeError);
});
