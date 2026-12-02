// Unit tests for src/tuning/characterize/firstOrder.ts (first-order system ID with Pedro's guards, DRIVE-TUNING-SPEC
// §3.5 HEADING_ID and TRANSLATIONAL_ID, MECHANISM-TOOLS-SPEC §4.4.4). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstOrderId, firstOrderKp, firstOrderPredict } from '../../src/tuning/characterize/firstOrder.ts';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a} (tol ${tol})`);

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A step of `input` held for `dur` s into K·(1 − e^(−(t − delay)/τ)), sampled with jittered 5 to 25 ms loops. */
function stepRun({ K, tau, input, dur = 1.2, delay = 0, noise = 0, seed = 1 }) {
  const r = rng(seed);
  const t = [];
  const v = [];
  for (let x = 0; x <= dur; x += 0.005 + 0.02 * r()) {
    const e = x > delay ? 1 - Math.exp(-(x - delay) / tau) : 0;
    t.push(x);
    v.push(input * K * e + noise * (r() - 0.5));
  }
  return { t, v };
}

test('recovers K and tau from a clean heading step (Pedro HEADING_ID shape)', () => {
  const K = 7.5; // rad/s per unit power
  const tau = 0.14;
  const { t, v } = stepRun({ K, tau, input: 0.4 });
  const f = firstOrderId(t, v, { input: 0.4, alpha: 18.25 });
  assert.ok(f.ok, f.reason ?? '');
  close(f.K, K, K * 0.001, 'K');
  close(f.tau, tau, tau * 0.005, 'tau');
  close(f.kP, (tau * 18.25 ** 2) / K, 0.01 * f.kP, 'kP');
  close(f.kP, firstOrderKp(f.tau, f.K, 18.25), 1e-12, 'kP helper');
  close(f.kV, 1 / f.K, 1e-12, 'kV');
  close(f.kA, f.tau / f.K, 1e-12, 'kA');
  assert.ok(f.window.length >= 2);
  for (const i of f.window) assert.ok(v[i] / 0.4 >= 0.1 * f.K && v[i] / 0.4 <= 0.8 * f.K);
  assert.ok(f.logR2 > 0.9999);
  assert.ok(f.modelR2 > 0.9999);
  assert.equal(f.code, null);
  assert.equal(f.reason, null);
});

test('dead time is absorbed by the intercept, not the time constant', () => {
  const { t, v } = stepRun({ K: 50, tau: 0.2, input: 0.4, dur: 2.5, delay: 0.06, seed: 4 });
  const f = firstOrderId(t, v, { input: 0.4 });
  assert.ok(f.ok, f.reason ?? '');
  close(f.tau, 0.2, 0.002, 'tau');
  assert.ok(Number.isNaN(f.kP), 'no alpha, no kP');
  // The fitted exponential tracks the data after the delay.
  close(firstOrderPredict(f, 0.4, 1.0), 0.4 * 50 * (1 - Math.exp(-(1.0 - 0.06) / 0.2)), 0.05);
  assert.equal(firstOrderPredict(f, 0.4, 0), 0, 'never below zero before the step takes hold');
});

test('negative input and reversed speed give the same answer with abs (default)', () => {
  const a = stepRun({ K: 30, tau: 0.25, input: 0.4, dur: 3, seed: 8 });
  const b = { t: a.t, v: a.v.map((x) => -x) };
  const fa = firstOrderId(a.t, a.v, { input: 0.4 });
  const fb = firstOrderId(b.t, b.v, { input: -0.4 });
  assert.ok(fa.ok && fb.ok);
  close(fb.K, fa.K, 1e-12);
  close(fb.tau, fa.tau, 1e-12);
});

test('flywheel volts step with noise: K within 1%, tau within 5%', () => {
  const K = 520 / 12; // rpm per volt
  const { t, v } = stepRun({ K, tau: 0.35, input: 12, dur: 3.5, noise: 4, seed: 12 });
  const f = firstOrderId(t, v, { input: 12 });
  assert.ok(f.ok, f.reason ?? '');
  close(f.K, K, 0.01 * K, 'K');
  close(f.tau, 0.35, 0.05 * 0.35, 'tau');
});

test('guard: fewer than 2 samples in the 10 to 80% window is refused', () => {
  // Slow logging: the speed jumps from 0 straight past 80%.
  const t = [];
  const v = [];
  for (let i = 0; i < 20; i++) {
    t.push(i * 0.2);
    v.push(i === 0 ? 0 : i === 1 ? 0.5 * 0.4 * 10 : 0.4 * 10);
  }
  const f = firstOrderId(t, v, { input: 0.4 });
  assert.equal(f.ok, false);
  assert.equal(f.code, 'window');
  assert.match(f.reason, /10% and 80%/);
  close(f.K, 10, 1e-12);
  assert.equal(f.window.length, 1);
});

test('guard: a non-negative slope is refused', () => {
  // Inside the window the speed falls over time, so ln(K − v) rises.
  const t = [0, 0.1, 0.2];
  const v = [0.7, 0.2, 1];
  for (let i = 0; i < 15; i++) {
    t.push(0.3 + i * 0.1);
    v.push(1);
  }
  const f = firstOrderId(t, v, { input: 1 });
  assert.equal(f.ok, false);
  assert.equal(f.code, 'slope');
  assert.ok(f.slope > 0);
});

test('guard: kP must be finite and positive', () => {
  const { t, v } = stepRun({ K: 7.5, tau: 0.14, input: 0.4 });
  const f = firstOrderId(t, v, { input: 0.4, alpha: 0 });
  assert.equal(f.ok, false);
  assert.equal(f.code, 'kp');
  assert.ok(Number.isFinite(f.tau), 'tau is still reported');
  const g = firstOrderId(t, v, { input: 0.4, alpha: NaN });
  assert.equal(g.code, 'kp');
});

test('guards: NaN, no motion, too few samples, and a zero input are refused with messages', () => {
  const { t, v } = stepRun({ K: 7.5, tau: 0.14, input: 0.4 });
  const nanTail = v.slice();
  nanTail[nanTail.length - 1] = NaN;
  const a = firstOrderId(t, nanTail, { input: 0.4 });
  assert.equal(a.code, 'no-motion');
  const b = firstOrderId(t, v.map(() => 0), { input: 0.4 });
  assert.equal(b.code, 'no-motion');
  const c = firstOrderId(t.slice(0, 10), v.slice(0, 10), { input: 0.4 });
  assert.equal(c.code, 'too-few-samples');
  assert.match(c.reason, /at least 15/);
  const d = firstOrderId(t, v, { input: 0 });
  assert.equal(d.code, 'bad-input');
  for (const r of [a, b, c, d]) {
    assert.equal(r.ok, false);
    assert.ok(r.reason.length > 0);
    assert.ok(Number.isNaN(r.tau));
  }
  assert.throws(() => firstOrderId([0, 1], [0], { input: 1 }), RangeError);
});

test('tail length and window are adjustable', () => {
  const { t, v } = stepRun({ K: 7.5, tau: 0.14, input: 0.4, seed: 2 });
  const f = firstOrderId(t, v, { input: 0.4, tail: 5, lo: 0.2, hi: 0.6 });
  assert.ok(f.ok);
  close(f.tau, 0.14, 0.14 * 0.005);
  for (const i of f.window) assert.ok(v[i] / 0.4 >= 0.2 * f.K && v[i] / 0.4 <= 0.6 * f.K);
});
