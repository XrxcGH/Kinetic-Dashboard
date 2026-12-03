// Unit tests for src/tuning/drive/estimators.ts (Pedro Pathing parity estimators, DRIVE-TUNING-SPEC §3.5 and §3.6), on
// synthetic runs with known answers. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PEDRO_BRAKE_KV_RATIO,
  PEDRO_HEADING_ALPHA,
  PEDRO_PRIMARY_ALPHA,
  PEDRO_SECONDARY_ALPHA,
  brakingCurve,
  brakingCurveR2,
  brakingDistance,
  foresightHeadingId,
  foresightTranslationalId,
  maxVelocity,
  naturalDeceleration,
  piecewiseKp,
  toRobotFrame,
  trialStats,
} from '../../src/tuning/drive/estimators.ts';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a} (tol ${tol})`);
const rel = (a, b, frac, msg) => close(a, b, Math.abs(b) * frac, msg);

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** speed = input·K·(1 − e^(−t/τ)), position integrated in closed form, jittered 5 to 25 ms loops. */
function firstOrderRun({ K, tau, input = 1, dur, seed = 1, sign = 1 }) {
  const r = rng(seed);
  const t = [];
  const v = [];
  const pos = [];
  for (let x = 0; x <= dur; x += 0.005 + 0.02 * r()) {
    t.push(x);
    v.push(sign * input * K * (1 - Math.exp(-x / tau)));
    pos.push(sign * input * K * (x - tau * (1 - Math.exp(-x / tau))));
  }
  return { t, v, pos };
}

test('trialStats: mean, sample deviation, and spread', () => {
  const s = trialStats([10, 11, 12, NaN]);
  assert.equal(s.n, 3);
  assert.equal(s.mean, 11);
  close(s.sd, 1, 1e-12);
  close(s.spread, 2 / 11, 1e-12);
  assert.ok(Number.isNaN(trialStats([]).mean));
  assert.ok(Number.isNaN(trialStats([5]).sd));
});

test('toRobotFrame rotates field velocity by the heading', () => {
  const r = toRobotFrame(0, 10, Math.PI / 2);
  close(r.forward, 10, 1e-12);
  close(r.lateral, 0, 1e-12);
  const l = toRobotFrame(10, 0, Math.PI / 2);
  close(l.lateral, -10, 1e-12);
});

test('VMAX: mean of the last 10 abs(v) before the distance, with the plateau check', () => {
  const K = 62;
  const run = firstOrderRun({ K, tau: 0.25, dur: 3, seed: 2 });
  const res = maxVelocity({ ...run, distance: 120 });
  assert.ok(res.ok, res.reason ?? '');
  const end = run.pos.findIndex((p) => p >= 120);
  const idx = [];
  for (let i = Math.max(0, end - 10); i < end; i++) idx.push(i);
  assert.deepEqual(res.window, idx);
  close(res.value, idx.reduce((a, i) => a + run.v[i], 0) / 10, 1e-9, 'exact last-10 mean');
  assert.ok(res.plateau, 'a long run reaches its plateau');
  assert.deepEqual(res.warnings, []);
  assert.ok(res.model.ok && res.model.modelR2 > 0.99);

  // Driving backward gives the same speed (abs).
  const back = maxVelocity({ ...firstOrderRun({ K, tau: 0.25, dur: 3, seed: 2, sign: -1 }), distance: 120 });
  close(back.value, res.value, 1e-9, 'abs');
});

test('VMAX warns without a plateau and refuses fewer than 10 samples', () => {
  const run = firstOrderRun({ K: 62, tau: 0.6, dur: 3, seed: 3 });
  const short = maxVelocity({ ...run, distance: 20 });
  assert.ok(short.ok);
  assert.equal(short.plateau, false);
  assert.match(short.warnings[0], /longer lane/);
  const few = maxVelocity({ t: run.t.slice(0, 9), v: run.v.slice(0, 9), pos: run.pos.slice(0, 9) });
  assert.equal(few.ok, false);
  assert.match(few.reason, /at least 10/);
  assert.throws(() => maxVelocity({ t: [0], v: [], pos: [0] }), RangeError);
});

test('DECEL: mean finite-difference deceleration (Foresight absolute, Pedro 2 signed)', () => {
  const r = rng(4);
  const t = [];
  const v = [];
  // Full power to 45 in/s, cut at index 20, then a constant −30 in/s² coast to 0.
  for (let i = 0; i < 20; i++) {
    t.push(i * 0.02);
    v.push(45);
  }
  let x = t[t.length - 1];
  for (let s = 45; s > -5; ) {
    x += 0.008 + 0.02 * r();
    s = 45 - 30 * (x - t[19]);
    t.push(x);
    v.push(s);
  }
  const fore = naturalDeceleration({ t, v, cutIndex: 19 });
  assert.ok(fore.ok, fore.reason ?? '');
  close(fore.value, 30, 1e-6, 'Foresight');
  assert.ok(Math.abs(v[fore.window[fore.window.length - 1]]) <= 1, 'stops at 1 in/s');
  assert.ok(Math.abs(v[fore.window[fore.window.length - 2]]) > 1);
  close(fore.lineSlope, -30, 1e-6, 'check slope');
  assert.ok(fore.lineR2 > 0.999999);
  const p2 = naturalDeceleration({ t, v, cutIndex: 19, mode: 'pedro2', stopSpeed: 10 });
  close(p2.value, -30, 1e-6, 'Pedro 2 signed');

  const flat = naturalDeceleration({ t: [0, 0.1, 0.2, 0.3], v: [30, 30, 30, 30] });
  assert.equal(flat.ok, false);
  assert.match(flat.reason, /did not slow down/);
  assert.equal(naturalDeceleration({ t: [0, 0.1], v: [30, 0] }).ok, false);
});

test('braking curve through the origin recovers a and b; distance is the start-to-end vector length', () => {
  assert.equal(brakingDistance({ x: 1, y: 1 }, { x: 4, y: 5 }), 5);
  const a = 0.06;
  const b = 0.0021;
  const r = rng(5);
  const trials = [];
  for (const speed of [20, 28, 35, 41, 48, 55, 60]) {
    trials.push({ speed: speed * (r() > 0.5 ? 1 : -1), distance: a * speed + b * speed * speed });
  }
  const res = brakingCurve(trials);
  assert.ok(res.ok, res.reason ?? '');
  rel(res.linear, a, 1e-8, 'a');
  rel(res.quadratic, b, 1e-8, 'b');
  close(brakingCurveR2(trials, res.linear, res.quadratic), 1, 1e-12);

  const tooFew = brakingCurve([{ speed: 30, distance: 3 }]);
  assert.equal(tooFew.ok, false);
});

test('HEADING_ID: heading kP = τ·18.25² / K from a 0.4 power step', () => {
  const K = 9.5;
  const tau = 0.12;
  const run = firstOrderRun({ K, tau, input: 0.4, dur: 1.2, seed: 6 });
  const res = foresightHeadingId(run.t, run.v);
  assert.ok(res.ok, res.reason ?? '');
  assert.equal(res.alpha, PEDRO_HEADING_ALPHA);
  rel(res.K, K, 0.001, 'K');
  rel(res.tau, tau, 0.005, 'tau');
  rel(res.headingKp, (res.tau * 18.25 ** 2) / res.K, 1e-12, 'kP formula');
});

test('TRANSLATIONAL_ID: primary and secondary kP, coast and brake kV (forward only)', () => {
  const K = 70;
  const tau = 0.18;
  const run = firstOrderRun({ K, tau, input: 0.4, dur: 1.2, seed: 7 });
  const fwd = foresightTranslationalId(run.t, run.v, { axis: 'forward' });
  assert.ok(fwd.ok, fwd.reason ?? '');
  rel(fwd.primaryKp, (fwd.primary.tau * PEDRO_PRIMARY_ALPHA ** 2) / fwd.primary.K, 1e-12, 'primary');
  rel(fwd.secondaryKp, (fwd.primary.tau * PEDRO_SECONDARY_ALPHA ** 2) / fwd.primary.K, 1e-12, 'secondary');
  rel(fwd.coastKv, 1 / K, 0.005, 'coast kV (K from the last 15 samples reads slightly low, as in Pedro)');
  rel(fwd.brakeKv, PEDRO_BRAKE_KV_RATIO * fwd.coastKv, 1e-12, 'brake kV');
  assert.equal(fwd.breakpointIn, 2.5);

  const strafe = foresightTranslationalId(run.t, run.v, { axis: 'strafe' });
  assert.ok(strafe.ok);
  assert.ok(Number.isNaN(strafe.coastKv) && Number.isNaN(strafe.brakeKv), 'strafe gives only kPs');
});

test('first-order guards refuse: a falling speed (positive slope) and NaN data', () => {
  const t = [];
  const v = [];
  for (let x = 0; x <= 1.2; x += 0.01) {
    t.push(x);
    v.push(28 * Math.exp(-x / 0.2) + 2);
  }
  const res = foresightTranslationalId(t, v, { axis: 'forward' });
  assert.equal(res.ok, false);
  assert.ok(Number.isNaN(res.primaryKp) && Number.isNaN(res.coastKv));
  const nan = foresightHeadingId(t, t.map(() => NaN));
  assert.equal(nan.ok, false);
  assert.ok(Number.isNaN(nan.headingKp));
});

test('piecewise kP: secondary below 2.5 in of error, primary from 2.5 in up', () => {
  assert.equal(piecewiseKp(1, 0.3, 0.1), 0.1);
  assert.equal(piecewiseKp(-2.49, 0.3, 0.1), 0.1);
  assert.equal(piecewiseKp(2.5, 0.3, 0.1), 0.3);
  assert.equal(piecewiseKp(-8, 0.3, 0.1), 0.3);
});
