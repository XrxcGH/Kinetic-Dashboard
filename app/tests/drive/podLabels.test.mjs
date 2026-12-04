// RAMP_ANGULAR card labels: "pod" for Pinpoint and OTOS-style pods, "wheel" for dead wheels, sentence case.
// The analysis labels must match the rr1 profile's target labels. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';
import { rr1Map } from '../../src/tuning/drive/profiles/rr1.ts';

const KS = 0.05, KV = 0.0002, IPT = 0.002;
function spinRamp(par, perp) {
  const pods = [...par.map((y) => ({ y })), ...perp.map((x) => ({ x }))];
  const columns = ['t', 'p0', 'p1', 'p2', 'p3', 'vbatt', 'gz', ...pods.map((_, i) => `podv${i}`)];
  const rows = [];
  for (let i = 0; i < 120; i++) {
    const p = 0.05 + 0.005 * i;
    const w = Math.max(0, (12 * p - KS) / KV) / 9;
    rows.push([i * 0.02, -p, p, -p, p, 12, w, ...pods.map((q) => ('y' in q ? (-q.y / IPT) * w : (q.x / IPT) * w))]);
  }
  return { test: 'RAMP_ANGULAR', ok: true, message: null, values: {}, columns, rows };
}
const labels = (localizer, run) =>
  analyzeRun(run, { profile: 'rr1', drive: 'mecanum', localizer, known: { 'kS.V': KS, 'kV.Vin': KV, inPerTick: IPT } })
    .values.filter((v) => /Ticks$/.test(v.key) && v.key !== 'trackWidthTicks')
    .map((v) => v.label);

test('Pinpoint RAMP_ANGULAR cards say pod, not wheel', () => {
  assert.deepEqual(labels('pinpoint', spinRamp([4.25], [-2.5])), ['Parallel pod y', 'Perpendicular pod x']);
});

test('dead-wheel RAMP_ANGULAR cards say wheel', () => {
  assert.deepEqual(labels('deadWheels2', spinRamp([5], [-3])), ['Parallel wheel y', 'Perpendicular wheel x']);
  assert.deepEqual(labels('deadWheels3', spinRamp([3.5, -4], [-3])), ['Parallel wheel 0 y', 'Parallel wheel 1 y', 'Perpendicular wheel x']);
});

test('analysis labels match the rr1 profile labels for Pinpoint', () => {
  const profile = rr1Map.targets
    .filter((t) => t.id === 'PinpointLocalizer.parYTicks' || t.id === 'PinpointLocalizer.perpXTicks')
    .map((t) => t.label);
  assert.deepEqual(profile, labels('pinpoint', spinRamp([4.25], [-2.5])));
});
