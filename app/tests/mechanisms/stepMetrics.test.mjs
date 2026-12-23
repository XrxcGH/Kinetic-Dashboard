// Step metrics: the new optional StepStats fields (10-to-90% rise time,
// dead time, peak time, settling time to 2% and 5%, ITAE, and the per-cycle table for repeated steps) against analytic
// first-order (with dead time) and second-order (underdamped) responses, with the existing fields keeping their meaning.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeStepStats,
  DEAD_TIME_FRAC,
  findSteps,
  stepCycles,
  stepMetrics,
  knownAt,
  plotTimes,
} from '../../src/tuning/stepResponse.ts';
import { clearHistory, endValues, getSeries, pushSample } from '../../src/robot/history.ts';

const DT = 0.001;

/** A sampled series from f(t) over [t0, t1]. */
function sample(f, t0, t1, dt = DT) {
  const t = [];
  const v = [];
  for (let k = 0; t0 + k * dt <= t1 + 1e-12; k++) {
    const x = t0 + k * dt;
    t.push(x);
    v.push(f(x));
  }
  return { t, v };
}

/** First order with dead time L: from + A·(1 − e^(−(t − step − L)/τ)) after step + L. */
const firstOrder = ({ from, to, step, L, tau }) => (t) =>
  t < step + L ? from : from + (to - from) * (1 - Math.exp(-(t - step - L) / tau));

/** Underdamped second order (ζ < 1, natural frequency w), unit gain from `from` to `to`. */
const secondOrder = ({ from, to, step, zeta, w }) => {
  const wd = w * Math.sqrt(1 - zeta * zeta);
  const phi = Math.acos(zeta);
  return (t) => {
    if (t < step) return from;
    const x = t - step;
    return from + (to - from) * (1 - (Math.exp(-zeta * w * x) / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * x + phi));
  };
};

const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b} (tolerance ${tol})`);

test('first order with dead time: rise 10-90, dead time, settling 2% and 5%, ITAE, and no peak', () => {
  const p = { from: 100, to: 1100, step: 1, L: 0.04, tau: 0.25 };
  const meas = sample(firstOrder(p), 0, 6);
  const m = stepMetrics(meas, p.step, p.from, p.to, 6);
  near(m.riseTime, p.L + p.tau * Math.log(10), 2 * DT, 'rise to 90%');
  near(m.rise1090, p.tau * Math.log(9), 2 * DT, 'rise 10-90%');
  near(m.deadTime, p.L - p.tau * Math.log(1 - DEAD_TIME_FRAC), 2 * DT, 'dead time');
  near(m.settling2, p.L + p.tau * Math.log(50), 2 * DT, 'settling 2%');
  near(m.settling5, p.L + p.tau * Math.log(20), 2 * DT, 'settling 5%');
  assert.equal(m.peakTime, null);
  assert.equal(m.overshootPct, 0);
  // ITAE = A·(L²/2 + τ·L + τ²) for a long window
  const A = p.to - p.from;
  near(m.itae, A * (p.L ** 2 / 2 + p.tau * p.L + p.tau ** 2), 0.002 * A, 'ITAE');
  near(m.steadyErr, 0, 1e-3, 'steady error');
});

test('first order going down: the same times', () => {
  const p = { from: 30, to: 5, step: 0.5, L: 0, tau: 0.1 };
  const m = stepMetrics(sample(firstOrder(p), 0, 3), p.step, p.from, p.to, 3);
  near(m.rise1090, p.tau * Math.log(9), 2 * DT, 'rise 10-90%');
  near(m.settling5, p.tau * Math.log(20), 2 * DT, 'settling 5%');
  assert.equal(m.peakTime, null);
});

test('second order: peak time π/ωd, overshoot e^(−ζπ/√(1−ζ²)), and settling from the true response', () => {
  const p = { from: 0, to: 20, step: 0.2, zeta: 0.3, w: 12 };
  const f = secondOrder(p);
  const meas = sample(f, 0, 4);
  const m = stepMetrics(meas, p.step, p.from, p.to, 4);
  const wd = p.w * Math.sqrt(1 - p.zeta ** 2);
  near(m.peakTime, Math.PI / wd, 2 * DT, 'peak time');
  near(m.overshootPct, 100 * Math.exp((-p.zeta * Math.PI) / Math.sqrt(1 - p.zeta ** 2)), 0.05, 'overshoot');
  // references on a fine grid of the analytic response
  const fine = sample(f, p.step, 4, 1e-5);
  const first = (lvl) => fine.t[fine.v.findIndex((v) => v >= lvl)] - p.step;
  near(m.rise1090, first(0.9 * p.to) - first(0.1 * p.to), 2 * DT, 'rise 10-90%');
  const lastOut = (frac) => {
    let last = 0;
    fine.v.forEach((v, i) => {
      if (Math.abs(v - p.to) > frac * p.to) last = fine.t[i];
    });
    return last - p.step;
  };
  near(m.settling2, lastOut(0.02), 2 * DT, 'settling 2%');
  near(m.settling5, lastOut(0.05), 2 * DT, 'settling 5%');
  assert.ok(m.settling2 > m.settling5);
  assert.ok(m.deadTime < 0.02, `no delay: ${m.deadTime}`);
});

test('a response that never settles or never rises leaves those fields null', () => {
  const slow = sample((t) => (t < 1 ? 0 : 0.5 * (t - 1)), 0, 2);
  const m = stepMetrics(slow, 1, 0, 10, 2);
  assert.equal(m.riseTime, null);
  assert.equal(m.rise1090, null);
  assert.equal(m.settling2, null);
  assert.equal(m.settling5, null);
  assert.ok(m.deadTime !== null);
  const flat = stepMetrics(slow, 1, 5, 5, 2);
  assert.equal(flat.itae, null);
});

test('computeStepStats keeps the existing fields and adds the new ones', () => {
  const p = { from: 0, to: 1000, step: 2, L: 0.02, tau: 0.2 };
  const meas = sample(firstOrder(p), 0, 6, 0.01);
  const setpoint = { t: [0, 2], v: [0, 1000] };
  const s = computeStepStats(setpoint, meas, { bandFrac: 0.05, bandFloor: 10, minStep: 50, lookbackS: 10, now: 6 });
  // existing meaning: rise to 90% from the step, settling to the band with a 0.3 s hold, no overshoot
  assert.equal(s.stepAt, 2);
  assert.equal(s.from, 0);
  assert.equal(s.to, 1000);
  assert.equal(s.band, 50);
  near(s.riseTime, p.L + p.tau * Math.log(10), 0.011, 'riseTime');
  assert.equal(s.overshootPct, 0);
  near(s.settlingTime, p.L + p.tau * Math.log(20), 0.011, 'settlingTime');
  assert.equal(s.dips, 0);
  // new optional fields
  near(s.rise1090, p.tau * Math.log(9), 0.01, 'rise1090');
  near(s.settling2, p.L + p.tau * Math.log(50), 0.01, 'settling2');
  assert.equal(s.peakTime, null);
  assert.ok(s.itae > 0);
  assert.equal(s.cycles, undefined, 'one step: no per-cycle table');
});

test('no step in the lookback: the new fields stay unset', () => {
  const meas = sample(() => 5, 0, 3, 0.01);
  const s = computeStepStats({ t: [0], v: [5] }, meas, { bandFrac: 0.05, bandFloor: 1, minStep: 1, lookbackS: 2, now: 3 });
  assert.equal(s.stepAt, null);
  assert.equal(s.rise1090, undefined);
  assert.equal(s.cycles, undefined);
});

test('repeated steps get a per-cycle table, oldest first, each window ending at the next step', () => {
  const tau = 0.15;
  // square wave 0 → 800 → 200 → 800 every 1.5 s, first-order response
  const sp = { t: [0, 1, 2.5, 4], v: [0, 800, 200, 800] };
  const meas = { t: [], v: [] };
  let y = 0;
  for (let t = 0; t <= 5.5 + 1e-9; t += DT) {
    let target = 0;
    for (let i = 0; i < sp.t.length; i++) if (sp.t[i] <= t + 1e-12) target = sp.v[i];
    y += (target - y) * (1 - Math.exp(-DT / tau));
    meas.t.push(t);
    meas.v.push(y);
  }
  assert.deepEqual(findSteps(sp, { minStep: 50 }), [1, 2, 3]);
  const cycles = stepCycles(sp, meas, { minStep: 50 });
  assert.equal(cycles.length, 3);
  assert.deepEqual(cycles.map((c) => c.stepAt), [1, 2.5, 4]);
  assert.deepEqual(cycles.map((c) => c.endAt), [2.5, 4, meas.t[meas.t.length - 1]]);
  for (const c of cycles) near(c.rise1090, tau * Math.log(9), 3 * DT, `rise at ${c.stepAt}`);
  assert.equal(cycles[1].from, 800);
  assert.equal(cycles[1].to, 200);
  const s = computeStepStats(sp, meas, { bandFrac: 0.05, bandFloor: 10, minStep: 50, lookbackS: 10, now: 5.5 });
  assert.equal(s.cycles.length, 3);
  assert.equal(s.stepAt, 4);
  // a lookback that holds only the last step has no table
  const last = computeStepStats(sp, meas, { bandFrac: 0.05, bandFloor: 10, minStep: 50, lookbackS: 1, now: 5.5 });
  assert.equal(last.cycles, undefined);
});

test('a flywheel running in reverse: a dip is a loss of speed, for a negative target too', () => {
  const run = (dir) => {
    const t = Array.from({ length: 60 }, (_, i) => i * 0.05);
    const v = t.map((x) => dir * (x > 2 && x < 2.3 ? 600 : 800));
    return computeStepStats({ t: [0], v: [dir * 800] }, { t, v }, { bandFrac: 0.05, bandFloor: 10, minStep: 50, lookbackS: 10, now: 3 });
  };
  const back = run(-1);
  const forward = run(1);
  assert.equal(forward.dips, 1);
  assert.equal(back.dips, 1);
  assert.equal(Math.round(back.dipPct), 25);
  assert.deepEqual([back.dipPct, back.dipRecovery], [forward.dipPct, forward.dipRecovery]);
});

// ------------------------------------------------------------------------------------------------ the response graph

test('the response graph draws a held value level, its change as a step, and nothing across a lost link', () => {
  clearHistory();
  for (const [t, v] of [[10, 0], [15, 100], [15.02, 200]]) pushSample('m', t, v);
  pushSample('other', 16, 1);
  endValues();
  pushSample('m', 20, 200);
  const s = getSeries('m');
  const drawn = plotTimes(s, 8, 21).map((t) => [t, knownAt(s, t)]);
  assert.deepEqual(drawn, [[10, 0], [15 - 0.001, 0], [15, 100], [15.02, 200], [16, 200], [16 + 0.001, NaN], [20, 200], [21, 200]]);
  assert.deepEqual(s.v, [0, 100, 200, 200], 'no sample was added for the statistics');
});

test('the response graph thins a fast signal and adds nothing to it', () => {
  clearHistory();
  for (let i = 0; i < 6000; i++) pushSample('m', i * 0.02, i);
  assert.equal(plotTimes(getSeries('m'), 0, 119.98).length, 1501);
});
