// Unit tests for src/tuning/characterize/derivative.ts (position-derived velocity and nonuniform central differences,
// MECHANISM-TOOLS-SPEC §4.4.2(b)). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_VELOCITY_WINDOW_S,
  differenceWindow,
  velocityFromPosition,
  centralDifference,
  uniformCentralDifference,
} from '../../src/tuning/characterize/derivative.ts';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a} (tol ${tol})`);

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Jittered FTC loop times: each dt between 5 and 50 ms. */
function jitteredTimes(n, seed) {
  const r = rng(seed);
  const t = [0];
  for (let i = 1; i < n; i++) t.push(t[i - 1] + 0.005 + 0.045 * r());
  return t;
}

function uniformTimes(n, dt) {
  return Array.from({ length: n }, (_, i) => i * dt);
}

test('the default velocity window is 50 ms', () => {
  assert.equal(MIN_VELOCITY_WINDOW_S, 0.05);
});

test('every velocity window spans at least the minimum and holds two samples', () => {
  const t = jitteredTimes(200, 5);
  for (let i = 0; i < t.length; i++) {
    const w = differenceWindow(t, i);
    assert.ok(w, `window at ${i}`);
    const [j, k] = w;
    assert.ok(k > j);
    assert.ok(t[k] - t[j] >= 0.05, `span at ${i}: ${t[k] - t[j]}`);
    assert.ok(j <= i && i <= k);
  }
  // Uniform 10 ms loop: symmetric in the interior (3 samples each side for 60 ms), one-sided at the start.
  const u = uniformTimes(50, 0.01);
  assert.deepEqual(differenceWindow(u, 20), [17, 23]);
  const w0 = differenceWindow(u, 0);
  assert.equal(w0[0], 0);
  assert.ok(u[w0[1]] - u[w0[0]] >= 0.05 - 1e-12);
  // Series shorter than the window: no velocity.
  assert.equal(differenceWindow([0, 0.01, 0.02], 1), null);
  assert.ok(velocityFromPosition([0, 0.01, 0.02], [0, 1, 2]).every(Number.isNaN));
});

test('position-derived velocity is exact for linear motion on jittered dt', () => {
  const t = jitteredTimes(150, 9);
  const pos = t.map((x) => 3 + 42.5 * x);
  for (const v of velocityFromPosition(t, pos)) close(v, 42.5, 1e-9);
});

test('position-derived velocity is exact for constant acceleration where the window is centered', () => {
  const t = uniformTimes(100, 0.01);
  const pos = t.map((x) => 5 * x * x);
  const v = velocityFromPosition(t, pos);
  for (let i = 3; i < 97; i++) close(v[i], 10 * t[i], 1e-9, `i=${i}`);
});

test('nonuniform central difference is exact for quadratics on jittered dt', () => {
  const t = jitteredTimes(120, 21);
  const v = t.map((x) => 1.5 - 2 * x + 7 * x * x);
  const a = centralDifference(t, v);
  for (let i = 1; i < t.length - 1; i++) close(a[i], -2 + 14 * t[i], 1e-8, `i=${i}`);
  // Ends are one-sided and finite.
  assert.ok(Number.isFinite(a[0]) && Number.isFinite(a[a.length - 1]));
});

test('both derivatives agree on uniform-dt data', () => {
  const t = uniformTimes(200, 0.02);
  const v = t.map((x) => Math.sin(3 * x) + 0.3 * x);
  const non = centralDifference(t, v);
  const uni = uniformCentralDifference(t, v);
  assert.ok(Number.isNaN(uni[0]) && Number.isNaN(uni[uni.length - 1]));
  for (let i = 1; i < t.length - 1; i++) close(non[i], uni[i], 1e-9, `i=${i}`);
  // Position-derived velocity with a one-step window is the same central difference.
  const pos = t.map((x) => -Math.cos(3 * x) / 3 + 0.15 * x * x);
  const vp = velocityFromPosition(t, pos, 0.02);
  const cd = centralDifference(t, pos);
  for (let i = 1; i < t.length - 1; i++) close(vp[i], cd[i], 1e-9, `i=${i}`);
});

test('on jittered dt the nonuniform difference beats one mean dt', () => {
  const t = jitteredTimes(300, 33);
  const v = t.map((x) => 4 * Math.sin(2 * x));
  const truth = t.map((x) => 8 * Math.cos(2 * x));
  const non = centralDifference(t, v);
  const uni = uniformCentralDifference(t, v);
  let eNon = 0;
  let eUni = 0;
  for (let i = 1; i < t.length - 1; i++) {
    eNon += (non[i] - truth[i]) ** 2;
    eUni += (uni[i] - truth[i]) ** 2;
  }
  assert.ok(eNon * 100 < eUni, `nonuniform ${eNon} vs uniform ${eUni}`);
});

test('repeated timestamps and short series do not produce Infinity', () => {
  const t = [0, 0.01, 0.01, 0.03];
  const v = [0, 1, 1, 3];
  const a = centralDifference(t, v);
  for (const x of a) assert.ok(Number.isFinite(x));
  assert.deepEqual(centralDifference([0], [1]).map(Number.isNaN), [true]);
  assert.ok(uniformCentralDifference([0, 1], [0, 1]).every(Number.isNaN));
  assert.throws(() => centralDifference([0, 1], [0]), RangeError);
  assert.throws(() => velocityFromPosition([0, 1], [0]), RangeError);
});
