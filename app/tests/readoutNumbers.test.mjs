// Pose readouts and chart labels: no "-180.0", no "-0.0" (M-20), and no two y labels of a graph read the same (M-21).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import './practice/seasonHooks.mjs';

const { fixed, fx, shownDeg, signed } = await import('../src/lib/num.ts');
const { formatNumber } = await import('../src/lib/format.ts');
const { fieldComponentReadout } = await import('../src/field/3d/fieldComponents.ts');
const { poseText } = await import('../src/pages/shooter/shotStatus.ts');
const { fieldStatusLine, ghostReadoutText } = await import('../src/widgets/special/fieldConfig.ts');
const { fusedReadoutRow } = await import('../src/widgets/special/fusedTrace.ts');
const { estimateErrorShort } = await import('../src/field/poseStyle.ts');
const { fitRange, yScaleLabels } = await import('../src/widgets/basic/chartScale.ts');

test('a number that rounds to zero has no sign', () => {
  assert.deepEqual([fx(-0.03), fx(-0.04, 0), fixed(-0.004, 2), fx(-0)], ['0.0', '0', '0.00', '0.0']);
  assert.deepEqual([fx(-0.05), fx(-0.3), fx(-10), fx(0)], [(-0.05).toFixed(1), '-0.3', '-10.0', '0.0']);
});

test('a heading is rounded before the wrap, in every pose readout', () => {
  const texts = [[180.02, '180.0'], [-179.98, '180.0'], [-180, '180.0'], [-0.02, '0.0'], [359.97, '0.0'], [-90, '-90.0'], [540, '180.0']];
  for (const [d, t] of texts) assert.equal(fx(shownDeg(d)), t, String(d));
  assert.equal(fieldStatusLine({ x: 10, y: -0.03, heading: shownDeg(180.02) }, '', 'Robot', ''), 'x 10.0, y 0.0 in, 180.0° · Robot');
  assert.equal(ghostReadoutText('Camera', { main: 'Robot', d: 0, dh: -179.98 }), 'Camera vs. Robot: 0.0 in, 180.0°');
  assert.match(estimateErrorShort({ d: 1, dh: -179.98 }), /180\.0°$/);
  assert.doesNotMatch(estimateErrorShort({ d: 1, dh: -179.98 }), /-/);
  const h = (180.02 * Math.PI) / 180;
  assert.match(fusedReadoutRow('Fused', { x: 10, y: -0.03, h }, 'pedro', 144), /y 0\.0 in, heading 180\.0°/);
});

test('the sign is chosen after the rounding (P-20)', () => {
  assert.deepEqual([signed(-0.02, 1), signed(0.02, 1), signed(-0.06, 1), signed(12.34, 1), signed(-3, 0)], ['0.0', '0.0', '−0.1', '+12.3', '−3']);
  assert.deepEqual([signed(12.34, 1, false), signed(-12.34, 1, false), signed(-0.02, 1, false)], ['12.3', '−12.3', '0.0']);
  assert.deepEqual([formatNumber(-0.02, 1), formatNumber(-0.06, 1), formatNumber(-0, 2), formatNumber(2e9, 1)], ['0.0', '-0.1', '0.00', '2000000000.0']);
  const turn = (value) => fieldComponentReadout({ kind: 'rotate', units: 'deg' }, { kind: 'value', value: { value } });
  assert.deepEqual([turn(-0.02), turn(-20)], ['0.0°', '−20.0°']);
  assert.equal(poseText({ pose: [-0.03, 72, -179.8] }), '0.0, 72.0 · 180°');
});

const ctx = { measureText: (t) => ({ width: t.length * 6.6 }) };
const labels = (lo, hi, h = 200) => yScaleLabels(ctx, ...fitRange(lo, hi), 0, h).labels.map((l) => l.text);

test('the y labels of small values differ, in the form of the legend', () => {
  assert.deepEqual(labels(-0.0001, 0.0001), ['-1e-4', '-5e-5', '0', '5e-5', '1e-4']);
  for (const [lo, hi] of [[0, 3e-9], [-1e-6, 2e-6], [0.0002, 0.00025], [0, 0.002], [5, 5.0001], [0.0095, 0.0105], [0, 0.04]])
    for (const h of [60, 120, 200, 400]) {
      const t = labels(lo, hi, h);
      assert.equal(new Set(t).size, t.length, `${lo} to ${hi} at ${h}: ${t}`);
      for (const s of t) assert.doesNotMatch(s, /^-0(\.0+)?$/);
    }
});

test('the y labels of other values stay as they were', () => {
  assert.deepEqual(labels(0, 10), ['0', '2', '4', '6', '8', '10']);
  assert.deepEqual(labels(-0.01, 0.01), ['-0.010', '-0.005', '0.000', '0.005', '0.010']);
});

test('the Measure tool of the Field card shows its angle through shownDeg (P-20)', () => {
  const src = fs.readFileSync(new URL('../src/widgets/special/fieldMarks.ts', import.meta.url), 'utf8');
  assert.match(src, /fixed\(shownDeg\(ang, 0\), 0\)/);
  assert.match(src, /fixed\(shownDeg\(ang\), 1\)/);
});
