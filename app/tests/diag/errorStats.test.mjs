// tuning/errorStats.ts: the Statistics view's math (PS3-AMENDMENT R25, K12-27). A known offset gives that mean, a sine
// error gives RMS A/√2, the angle wrap turns 179 against -179 into 2 degrees, samples in a Wi-Fi gap are left out, the
// reference is held from its last sample, and the histogram counts sum to n. Synthetic series only.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  angleOf,
  defaultPair,
  errorStatistics,
  histogram,
  MAX_BINS,
  percentile,
  summarizeErrors,
  wrapDifference,
} from '../../src/tuning/errorStats.ts';
import { linkGaps } from '../../src/tuning/plant.ts';

const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

/** Times 0, dt, ... and both columns sampled on every row. */
function columns(n, dt, f, g) {
  const times = [];
  const measured = [];
  const reference = [];
  for (let i = 0; i < n; i++) {
    const t = i * dt;
    times.push(t);
    measured.push(f(t, i));
    reference.push(g(t, i));
  }
  return { times, measured, reference };
}

test('a known offset gives that mean, RMS, and peak, with no spread', () => {
  const c = columns(200, 0.02, (t) => 10 * Math.sin(t) + 1.5, (t) => 10 * Math.sin(t));
  const r = errorStatistics(c.times, c.measured, c.reference);
  assert.equal(r.n, 200);
  assert.equal(r.aligned, 200);
  close(r.mean, 1.5);
  close(r.rms, 1.5);
  close(r.peak, 1.5);
  close(r.std, 0, 1e-9);
  close(r.p50, 1.5);
  close(r.p95, 1.5);
  const neg = errorStatistics(c.times, c.reference, c.measured);
  close(neg.mean, -1.5);
  const abs = errorStatistics(c.times, c.reference, c.measured, { mode: 'abs' });
  close(abs.mean, 1.5);
  assert.ok(abs.error.every((e) => e >= 0));
});

test('a sine error gives RMS A/√2, mean 0, and std dev equal to the RMS', () => {
  const A = 3;
  // whole periods: 1 Hz for 10 s at 1 kHz
  const c = columns(10000, 0.001, (t) => A * Math.sin(2 * Math.PI * t), () => 0);
  const r = errorStatistics(c.times, c.measured, c.reference);
  close(r.rms, A / Math.SQRT2, 1e-6);
  close(r.mean, 0, 1e-9);
  close(r.std, A / Math.SQRT2, 1e-6);
  close(r.peak, A, 1e-6);
  close(r.p50, 0, 1e-3);
  // A sine is above A·sin(0.9·π/2) for 5% of a period, so that is its 95th percentile
  close(r.p95, A * Math.sin(0.9 * (Math.PI / 2)), 1e-2);
  const abs = errorStatistics(c.times, c.measured, c.reference, { mode: 'abs' });
  close(abs.mean, (2 * A) / Math.PI, 1e-4);
  close(abs.rms, A / Math.SQRT2, 1e-6);
});

test('the angle wrap turns 179 against -179 into 2 degrees (and π radians alike)', () => {
  assert.equal(wrapDifference(179 - -179, 'deg'), -2);
  assert.equal(wrapDifference(-179 - 179, 'deg'), 2);
  assert.equal(wrapDifference(180, 'deg'), 180);
  assert.equal(wrapDifference(-180, 'deg'), 180);
  assert.equal(wrapDifference(720 + 10, 'deg'), 10);
  close(wrapDifference(2 * Math.PI - 0.1, 'rad'), -0.1, 1e-12);
  const deg = errorStatistics([0, 1], [179, -179], [-179, 179], { wrap: 'deg', mode: 'abs' });
  assert.deepEqual(deg.error, [2, 2]);
  close(deg.peak, 2);
  const signed = errorStatistics([0, 1], [179, -179], [-179, 179], { wrap: 'deg' });
  assert.deepEqual(signed.error, [-2, 2]);
  close(signed.mean, 0);
  const unwrapped = errorStatistics([0, 1], [179, -179], [-179, 179], { mode: 'abs' });
  assert.deepEqual(unwrapped.error, [358, 358]);
  const rad = errorStatistics([0], [Math.PI - 0.01], [-Math.PI + 0.01], { wrap: 'rad', mode: 'abs' });
  close(rad.error[0], 0.02, 1e-12);
});

test('samples inside a Wi-Fi gap are left out, and idle stretches are reported', () => {
  // error 1 everywhere except 100 inside the link loss from 1.0 s to 2.0 s
  const c = columns(301, 0.01, (t) => (t >= 1 && t <= 2 ? 100 : 1), () => 0);
  const gaps = linkGaps({ marks: [{ t: 1.0, data: { event: 'linkLost' } }, { t: 2.0, data: { event: 'linkBack' } }], endS: 3 });
  const r = errorStatistics(c.times, c.measured, c.reference, { gaps });
  assert.equal(r.aligned, 301);
  assert.equal(r.gapSamples, 101);
  assert.equal(r.n, 200);
  close(r.mean, 1);
  close(r.peak, 1);
  assert.equal(r.gaps.length, 1);
  assert.equal(r.gaps[0].why, 'link');
  assert.ok(r.t.every((t) => t < 1 || t > 2));
  // without the gaps every sample counts
  assert.equal(errorStatistics(c.times, c.measured, c.reference).n, 301);
  // a stretch with no measured samples is a 'samples' gap, but its edge samples still count
  const idle = errorStatistics([0, 0.1, 5, 5.1], [1, 1, 1, 1], [0, 0, 0, 0]);
  assert.equal(idle.n, 4);
  assert.deepEqual(idle.gaps.map((g) => g.why), ['samples']);
});

test('the reference is held from its last sample, and there is nothing before its first', () => {
  // reference 5 at t = 0.5, then 7 at t = 2; measured 6 at every row
  const times = [0, 0.25, 0.5, 1, 1.5, 2, 2.5];
  const measured = [6, 6, 6, 6, 6, 6, 6];
  const reference = [null, null, 5, null, null, 7, null];
  const r = errorStatistics(times, measured, reference);
  assert.equal(r.aligned, 5);
  assert.deepEqual(r.error, [1, 1, 1, -1, -1]);
  // no overlap: every measured sample is before the first reference sample
  const none = errorStatistics([0, 1, 2, 3], [1, 2, null, null], [null, null, 4, 5]);
  assert.equal(none.aligned, 0);
  assert.equal(none.n, 0);
  assert.ok(Number.isNaN(none.mean) && Number.isNaN(none.rms));
  assert.deepEqual(none.histogram, { edges: [], counts: [], width: 0 });
});

test('the histogram follows Sturges\u2019 rule and its counts sum to n', () => {
  const c = columns(1000, 0.01, (t, i) => Math.sin(i * 0.37) * 4 + (i % 7) * 0.1, () => 0);
  const r = errorStatistics(c.times, c.measured, c.reference);
  const h = r.histogram;
  assert.equal(h.counts.length, Math.ceil(Math.log2(1000)) + 1);
  assert.equal(h.edges.length, h.counts.length + 1);
  assert.equal(h.counts.reduce((a, b) => a + b, 0), r.n);
  close(h.edges[0], Math.min(...r.error));
  assert.equal(h.edges[h.edges.length - 1], Math.max(...r.error));
  // deterministic: values on an edge go to the bin on the right; the largest goes to the last bin
  assert.deepEqual(histogram([0, 1, 2, 3]).counts, [1, 1, 2]);
  assert.deepEqual(histogram([0, 1, 2, 3]).edges, [0, 1, 2, 3]);
  // every value the same: one bin of width 0
  assert.deepEqual(histogram([2, 2, 2]), { edges: [2, 2], counts: [3], width: 0 });
  // the cap
  const many = Array.from({ length: 1 << 20 }, (_, i) => i);
  assert.ok(histogram(many, 8).counts.length === 8);
  assert.ok(histogram(many).counts.length <= MAX_BINS);
  assert.equal(histogram(many).counts.reduce((a, b) => a + b, 0), many.length);
  // non-finite values are skipped
  assert.equal(histogram([1, NaN, Infinity, 2]).counts.reduce((a, b) => a + b, 0), 2);
});

test('percentiles interpolate between the closest ranks; summaries skip non-finite values', () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2.5);
  assert.equal(percentile([1, 2, 3, 4], 0), 1);
  assert.equal(percentile([1, 2, 3, 4], 100), 4);
  close(percentile([0, 10], 95), 9.5);
  assert.ok(Number.isNaN(percentile([], 50)));
  const s = summarizeErrors([1, NaN, 3]);
  assert.equal(s.n, 2);
  assert.equal(s.mean, 2);
  assert.equal(s.std, 1);
  close(s.rms, Math.sqrt(5));
  assert.equal(s.peak, 3);
});

test('angles are found by units or by role, and the default pair is a measured topic with its setpoint', () => {
  assert.deepEqual(angleOf({ units: 'deg' }), { angle: true, unit: 'deg' });
  assert.deepEqual(angleOf({ units: 'Radians', role: 'measured' }), { angle: true, unit: 'rad' });
  assert.deepEqual(angleOf({ role: 'heading' }), { angle: true, unit: null });
  assert.deepEqual(angleOf({ units: 'in', role: 'heading' }), { angle: false, unit: null });
  assert.deepEqual(angleOf({ role: 'measured' }), { angle: false, unit: null });
  const topics = [
    { name: 'Battery', role: 'batteryVolts' },
    { name: 'Lift/Setpoint', role: 'setpoint', group: 'Lift' },
    { name: 'Lift/Measured', role: 'measured', group: 'Lift' },
  ];
  assert.deepEqual(defaultPair(topics), ['Lift/Measured', 'Lift/Setpoint']);
  assert.deepEqual(defaultPair([{ name: 'a' }, { name: 'b' }, { name: 'c' }]), ['a', 'b']);
  assert.equal(defaultPair([{ name: 'a' }]), null);
});
