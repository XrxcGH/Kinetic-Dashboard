// Unit tests for src/widgets/basic/ticks.ts: tick scale labels never touch (number bar, voltage, slider, gauge).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LABEL_GAP_X,
  LABEL_GAP_Y,
  boxesClear,
  centeredTextBox,
  fittingScaleLabels,
  gaugeLabels,
  gaugeValueSize,
  pickLabelSet,
  placeScaleLabels,
  scaleRun,
  tickLabel,
  tickLabels,
} from '../src/widgets/basic/ticks.ts';

const RANGES = [
  [4, 13], // battery volts: "4", "6.25", "8.5", "10.75", "13"
  [0, 100],
  [-1000, 1000],
  [0, 2800],
  [-1, 1],
  [-180, 180],
  [0, 360],
  [-3000, 3000],
  [0, 1],
  [-0.5, 0.25],
  [-12.5, -2.5],
  [0.001, 0.009],
  [0, 6000],
];
// 0: plain scale, 1: inside a track border (bars), 8.25: half a slider thumb.
const INSETS = [0, 1, 8.25];

/** What TickScale draws: the labels it shows for this scale, or null when it draws no scale at all. */
function drawn(min, max, length, vertical, inset) {
  if (!(scaleRun(length, inset) >= 10)) return null;
  const texts = tickLabels(min, max);
  const geo = { length, vertical, inset };
  const placed = placeScaleLabels(texts, geo);
  const shown = fittingScaleLabels(texts, geo);
  return { texts, placed, shown };
}

test('tickLabels uses as few decimals as the five values need', () => {
  assert.deepEqual(tickLabels(4, 13), ['4', '6.25', '8.5', '10.75', '13']);
  assert.deepEqual(tickLabels(0, 100), ['0', '25', '50', '75', '100']);
  assert.deepEqual(tickLabels(-1, 1), ['-1', '-0.5', '0', '0.5', '1']);
  assert.deepEqual(tickLabels(-1000, 1000), ['-1000', '-500', '0', '500', '1000']);
  assert.equal(tickLabel(-0.0001), '0');
  assert.equal(tickLabel(2800.4), '2800');
});

for (const vertical of [false, true]) {
  test(`${vertical ? 'vertical' : 'horizontal'} scales: shown labels keep their gap and stay on the scale`, () => {
    for (const [min, max] of RANGES)
      for (const inset of INSETS)
        for (let length = 12; length <= 420; length += 1) {
          const d = drawn(min, max, length, vertical, inset);
          if (!d) continue;
          const boxes = d.shown.map((i) => d.placed[i].box);
          for (let k = 1; k < boxes.length; k++) {
            const a = boxes[k - 1];
            const b = boxes[k];
            const where = `${min}..${max} at ${length} px (inset ${inset}): "${d.texts[d.shown[k - 1]]}" and "${d.texts[d.shown[k]]}"`;
            if (vertical) assert.ok(Math.abs(b.y0 - a.y1) >= LABEL_GAP_Y - 1e-9 || Math.abs(a.y0 - b.y1) >= LABEL_GAP_Y - 1e-9, `stacked labels touch, ${where}`);
            else assert.ok(b.x0 - a.x1 >= LABEL_GAP_X - 1e-9, `labels closer than ${LABEL_GAP_X} px, ${where}: gap ${(b.x0 - a.x1).toFixed(1)}`);
          }
          for (const b of boxes) {
            if (vertical) assert.ok(b.y0 >= -1e-9 && b.y1 <= length + 1e-9, `label leaves a vertical scale, ${min}..${max} at ${length} px`);
            else assert.ok(b.x0 >= -1e-9 && b.x1 <= length + 1e-9, `label leaves the scale, ${min}..${max} at ${length} px`);
          }
        }
  });
}

test('the ranges that used to collide now drop to three or two labels', () => {
  // -1000..1000 on a 148 to 180 px bar: five labels need about 210 px once the end labels hug the ends.
  for (let length = 148; length <= 180; length += 2) {
    const d = drawn(-1000, 1000, length, false, 1);
    assert.notEqual(d.shown.length, 5, `five labels at ${length} px`);
    assert.ok(d.shown.length >= 2, `no labels at ${length} px`);
  }
  // A slider from -180 to 180: the summed widths fit, the centered labels do not.
  const s = drawn(-180, 180, 140, false, 8.25);
  assert.ok(s.shown.length < 5);
});

test('wide scales still show all five labels', () => {
  assert.deepEqual(drawn(0, 100, 240, false, 1).shown, [0, 1, 2, 3, 4]);
  assert.deepEqual(drawn(4, 13, 260, false, 1).shown, [0, 1, 2, 3, 4]);
  assert.deepEqual(drawn(-1000, 1000, 300, false, 1).shown, [0, 1, 2, 3, 4]);
  assert.deepEqual(drawn(0, 100, 120, true, 1).shown, [0, 1, 2, 3, 4]);
});

test('end labels hug the ends; inner labels are centered on their tick', () => {
  const d = drawn(-1000, 1000, 300, false, 1);
  assert.equal(d.placed[0].anchor, 'start');
  assert.equal(d.placed[4].anchor, 'end');
  assert.equal(d.placed[2].anchor, 'middle');
  assert.ok(Math.abs((d.placed[2].box.x0 + d.placed[2].box.x1) / 2 - 150) < 0.01);
});

test('pickLabelSet falls back to fewer labels, then none', () => {
  const box = (x0, x1) => ({ x0, x1, y0: 0, y1: 11 });
  assert.deepEqual(pickLabelSet([box(0, 10), box(18, 28), box(36, 46), box(54, 64), box(72, 82)]), [0, 1, 2, 3, 4]);
  assert.deepEqual(pickLabelSet([box(0, 10), box(12, 28), box(36, 46), box(50, 64), box(72, 82)]), [0, 2, 4]);
  assert.deepEqual(pickLabelSet([box(0, 20), box(10, 30), box(22, 40), box(30, 50), box(45, 60)]), [0, 4]);
  assert.deepEqual(pickLabelSet([box(0, 30), box(10, 30), box(20, 40), box(30, 50), box(26, 50)]), []);
  assert.ok(boxesClear(box(0, 10), { x0: 0, x1: 10, y0: 15, y1: 26 }));
});

test('gauge labels never touch, at any dial size', () => {
  const START = Math.PI * 0.8;
  const SWEEP = Math.PI * 1.4;
  for (const [min, max] of RANGES)
    for (let r = 46; r <= 260; r += 2) {
      // The same geometry as the Gauge widget in graphs.tsx.
      const sw = Math.max(5, r * 0.17);
      const tickLen = Math.max(4, r * 0.08);
      const font = Math.min(15, Math.max(11, r * 0.13));
      const lr = r - sw / 2 - 3 - tickLen - font * 0.95;
      const { placed, shown } = gaugeLabels(min, max, { cx: 0, cy: 0, lr, start: START, sweep: SWEEP, font });
      for (let k = 1; k < shown.length; k++)
        assert.ok(boxesClear(placed[shown[k - 1]].box, placed[shown[k]].box, LABEL_GAP_X, 2), `gauge ${min}..${max} at r ${r}`);
      if (r >= 120 && String(max).length <= 3) assert.equal(shown.length, 5, `a large dial drops labels for ${min}..${max}`);
    }
});

test('the gauge value number and the dial labels never touch', () => {
  const START = Math.PI * 0.8;
  const SWEEP = Math.PI * 1.4;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  for (const [min, max] of RANGES)
    for (const text of ['12.2', '12.210', '-1000.25', '2800'])
      for (let r = 46; r <= 260; r += 3) {
        // The same geometry as the Gauge widget in graphs.tsx (no units).
        const sw = Math.max(5, r * 0.17);
        const tickLen = Math.max(4, r * 0.08);
        const font = clamp(r * 0.13, 11, 15);
        const cx = 0;
        const cy = 0;
        const geo = { cx, cy, lr: r - sw / 2 - 3 - tickLen - font * 0.95, start: START, sweep: SWEEP, font };
        const valueY = cy + r * 0.58;
        const ring = gaugeLabels(min, max, geo);
        const natural = clamp(Math.min(r * 0.36, (r * 1.25) / (text.length * 0.6)), 11, 64);
        const size = gaugeValueSize(ring, cx, valueY, text.length, natural, Math.max(11, natural * 0.5));
        assert.ok(size >= Math.max(11, natural * 0.5) - 1e-9 && size <= natural + 1e-9);
        const value = centeredTextBox(cx, valueY, text.length, size);
        const { placed, shown } = gaugeLabels(min, max, geo, [value]);
        for (const i of shown) assert.ok(boxesClear(placed[i].box, value, 4, 4), `label "${placed[i].text}" touches "${text}" (${min}..${max}, r ${r})`);
        // The end labels stay whenever the number can shrink to fit between them.
        if (ring.shown.includes(0) && size < natural) assert.ok(shown.includes(0) && shown.includes(4), `ends dropped although the number shrank (${min}..${max}, r ${r})`);
      }
});
