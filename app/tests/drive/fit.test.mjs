// Unit tests for src/tuning/characterize/fit.ts (shared least-squares fitter, MECHANISM-TOOLS-SPEC §4.4.3).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  KahanSum,
  kahanSum,
  rSquared,
  symmetricEigenvalues,
  olsFit,
  fitLine,
  fitThroughOrigin,
  pointsInBox,
  updateExclusion,
} from '../../src/tuning/characterize/fit.ts';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a} (tol ${tol})`);

// Deterministic pseudo-random numbers (no team data, no Math.random).
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function gauss(r) {
  return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
}

test('compensated sums survive cancellation that breaks a naive sum', () => {
  const xs = [1, 1e100, 1, -1e100];
  assert.equal(xs.reduce((a, b) => a + b, 0), 0); // the naive sum loses both ones
  assert.equal(kahanSum(xs), 2);
  const s = new KahanSum();
  for (let i = 0; i < 1e6; i++) s.add(0.1);
  let naive = 0;
  for (let i = 0; i < 1e6; i++) naive += 0.1;
  assert.ok(Math.abs(s.value - 1e5) < Math.abs(naive - 1e5));
  close(s.value, 1e5, 1e-9);
});

test('OLS with an intercept equals the closed form slope = Sxy / Sxx', () => {
  const r = rng(7);
  const x = [];
  const y = [];
  for (let i = 0; i < 200; i++) {
    const xi = r() * 40 - 5;
    x.push(xi);
    y.push(0.7 + 0.031 * xi + 0.05 * gauss(r));
  }
  const mx = x.reduce((a, b) => a + b, 0) / x.length;
  const my = y.reduce((a, b) => a + b, 0) / y.length;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < x.length; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  const slope = sxy / sxx;
  const icpt = my - slope * mx;
  const f = fitLine(x, y);
  assert.ok(f.ok);
  close(f.slope, slope, 1e-12 * Math.abs(slope) + 1e-15, 'slope');
  close(f.intercept, icpt, 1e-12, 'intercept');
  // R², sigma, and the slope's standard error from the textbook formulas.
  let ssRes = 0;
  for (let i = 0; i < x.length; i++) ssRes += (y[i] - icpt - slope * x[i]) ** 2;
  close(f.r2, 1 - ssRes / syy, 1e-10, 'r2');
  const sigma = Math.sqrt(ssRes / (x.length - 2));
  close(f.sigma, sigma, 1e-10, 'sigma');
  close(f.rmse, Math.sqrt(ssRes / x.length), 1e-10, 'rmse');
  close(f.stdErr[0], sigma / Math.sqrt(sxx), 1e-10, 'stdErr');
  close(f.adjR2, 1 - ((1 - f.r2) * (x.length - 1)) / (x.length - 2), 1e-12, 'adjR2');
  assert.equal(f.n, 200);
  assert.equal(f.params, 2);
});

test('centering and scaling keep a large offset accurate', () => {
  const x = [];
  const y = [];
  for (let i = 0; i < 100; i++) {
    x.push(1e7 + i * 0.5);
    y.push(12 + 0.25 * x[i]);
  }
  const f = fitLine(x, y);
  assert.ok(f.ok);
  close(f.slope, 0.25, 1e-9, 'slope');
  close(f.intercept, 12, 1e-2, 'intercept');
  assert.ok(f.r2 > 0.999999999);
});

test('multi-column OLS recovers characterization coefficients exactly', () => {
  // a = alpha·v + beta·V + gamma·sgn(v) + delta (MECH §4.4.3 lift form), with kA = 1/beta etc.
  const kS = 0.12;
  const kV = 0.9;
  const kA = 0.15;
  const kG = 0.4;
  const r = rng(3);
  const v = [];
  const V = [];
  const s = [];
  const a = [];
  for (let i = 0; i < 300; i++) {
    const vi = (r() - 0.5) * 8;
    const ai = (r() - 0.5) * 20;
    v.push(vi);
    a.push(ai);
    s.push(Math.sign(vi));
    V.push(kS * Math.sign(vi) + kV * vi + kA * ai + kG);
  }
  const f = olsFit([v, V, s], a);
  assert.ok(f.ok, f.reason ?? '');
  const [alpha, beta, gamma] = f.coef;
  close(1 / beta, kA, 1e-9, 'kA');
  close(-alpha / beta, kV, 1e-9, 'kV');
  close(-gamma / beta, kS, 1e-9, 'kS');
  close(-f.intercept / beta, kG, 1e-9, 'kG');
  close(f.r2, 1, 1e-12, 'r2');
  assert.ok(f.eigen.sufficient);
  assert.equal(f.eigen.values.length, 3);
  assert.ok(f.eigen.values[0] <= f.eigen.values[2]);
});

test('no intercept equals Σxy / Σx²', () => {
  const r = rng(11);
  const x = [];
  const y = [];
  for (let i = 0; i < 80; i++) {
    x.push(r() * 3000);
    y.push(0.0021 * x[i] + 0.2 * gauss(r));
  }
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < x.length; i++) {
    sxy += x[i] * y[i];
    sxx += x[i] * x[i];
  }
  const f = fitThroughOrigin(x, y);
  assert.ok(f.ok);
  close(f.slope, sxy / sxx, 1e-15, 'slope');
  assert.equal(f.intercept, 0);
  assert.equal(f.params, 1);
});

test('a wild point is flagged at 3 sigma, and excluding it restores the exact fit', () => {
  const x = [];
  const y = [];
  for (let i = 0; i < 50; i++) {
    x.push(i);
    y.push(2 + 3 * i + (i % 2 ? 0.01 : -0.01));
  }
  y[20] += 40;
  const f = fitLine(x, y);
  assert.ok(f.ok);
  assert.equal(f.outliers[20], true);
  assert.equal(f.outliers.filter(Boolean).length, 1);
  const exclude = x.map((_, i) => i === 20);
  const g = fitLine(x, y, { exclude });
  assert.ok(g.ok);
  close(g.slope, 3, 1e-3, 'slope');
  close(g.intercept, 2, 1e-2, 'intercept');
  assert.equal(g.n, 49);
  assert.equal(g.used[20], false);
  close(g.residuals[20], 40, 0.05, 'excluded rows still get a residual');
  assert.equal(g.outliers[20], false);
});

test('non-finite rows are dropped and get NaN residuals', () => {
  const x = [0, 1, 2, NaN, 4, 5];
  const y = [1, 3, 5, 7, Infinity, 11];
  const f = fitLine(x, y);
  assert.ok(f.ok);
  assert.equal(f.n, 4);
  close(f.slope, 2, 1e-12);
  close(f.intercept, 1, 1e-12);
  assert.ok(Number.isNaN(f.residuals[3]));
  assert.ok(Number.isNaN(f.residuals[4]));
  assert.deepEqual(f.used, [true, true, true, false, false, true]);
});

test('eigenvalue check refuses data that cannot separate the terms', () => {
  const x1 = [1, 2, 3, 4, 5, 6];
  const x2 = x1.map((v) => 2 * v); // collinear
  const y = x1.map((v) => 3 * v + 1);
  const f = olsFit([x1, x2], y);
  assert.equal(f.ok, false);
  assert.equal(f.code, 'insufficient');
  assert.ok(f.reason && f.reason.length > 0);
  assert.ok(f.coef.every(Number.isNaN));
  assert.ok(f.eigen.ratio < 1e-6);
  // A quasistatic run in one direction only: sgn(v) is constant, so it cannot be told apart from the intercept.
  const v = [0.5, 1, 1.5, 2, 2.5, 3];
  const sg = v.map(Math.sign);
  const g = olsFit([v, sg], v.map((q) => 0.1 + q));
  assert.equal(g.ok, false);
  assert.equal(g.code, 'insufficient');
  assert.equal(g.eigen.ratio, 0);
});

test('too few points is refused with a message; an exact fit has no spare degrees of freedom', () => {
  const f = fitLine([1], [2]);
  assert.equal(f.ok, false);
  assert.equal(f.code, 'too-few');
  assert.match(f.reason, /Not enough points/);
  const g = fitLine([1, 3], [2, 6]);
  assert.ok(g.ok);
  close(g.slope, 2, 1e-12);
  close(g.intercept, 0, 1e-12);
  assert.ok(Number.isNaN(g.sigma));
  assert.ok(Number.isNaN(g.stdErr[0]));
  assert.ok(Number.isNaN(g.adjR2));
});

test('intercept-only fit returns the mean; bad shapes throw', () => {
  const f = olsFit([], [2, 4, 6]);
  assert.ok(f.ok);
  close(f.intercept, 4, 1e-12);
  assert.throws(() => olsFit([], [1, 2], { intercept: false }), RangeError);
  assert.throws(() => olsFit([[1, 2, 3]], [1, 2]), RangeError);
  assert.throws(() => olsFit([[1, 2]], [1, 2], { exclude: [false] }), RangeError);
});

test('symmetric eigenvalues match known matrices', () => {
  const e = symmetricEigenvalues([
    [2, 1],
    [1, 2],
  ]);
  close(e[0], 1, 1e-12);
  close(e[1], 3, 1e-12);
  const m = [
    [4, 1, 0.5],
    [1, 3, 0.2],
    [0.5, 0.2, 1],
  ];
  const ev = symmetricEigenvalues(m);
  // Trace and determinant are preserved.
  close(ev[0] + ev[1] + ev[2], 8, 1e-10);
  const det = 4 * (3 * 1 - 0.04) - 1 * (1 * 1 - 0.2 * 0.5) + 0.5 * (1 * 0.2 - 3 * 0.5);
  close(ev[0] * ev[1] * ev[2], det, 1e-10);
  assert.deepEqual(m[0], [4, 1, 0.5]); // input untouched
});

test('rSquared helper', () => {
  close(rSquared([1, 2, 3], [1, 2, 3]), 1, 0);
  close(rSquared([1, 2, 3], [2, 2, 2]), 0, 1e-15);
  assert.ok(Number.isNaN(rSquared([5, 5, 5], [5, 5, 5])));
  close(rSquared([1, 2, 3, 100], [1, 2, 3, 0], [true, true, true, false]), 1, 0);
});

test('box selection excludes and includes points (keys E and I)', () => {
  const x = [0, 1, 2, 3, 4];
  const y = [0, 1, 2, 3, NaN];
  assert.deepEqual(pointsInBox(x, y, { x0: 3, y0: 3, x1: 1, y1: 0.5 }), [false, true, true, true, false]);
  const ex1 = updateExclusion(undefined, x, y, { x0: 0.5, y0: 0.5, x1: 2.5, y1: 2.5 }, 'exclude');
  assert.deepEqual(ex1, [false, true, true, false, false]);
  const ex2 = updateExclusion(ex1, x, y, { x0: 1.5, y0: 1.5, x1: 3.5, y1: 3.5 }, 'include');
  assert.deepEqual(ex2, [false, true, false, false, false]);
  // The fit reruns on the new mask.
  const f = fitLine(x.slice(0, 4), [0, 50, 2, 3], { exclude: ex2.slice(0, 4) });
  close(f.slope, 1, 1e-12);
});
