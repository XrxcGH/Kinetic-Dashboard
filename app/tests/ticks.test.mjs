// Unit tests for src/widgets/basic/ticks.ts: tick scale labels never touch (number bar, voltage, slider, gauge), nice
// 1-2-5 gauge scales, and gauge threshold bands.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LABEL_GAP_X,
  LABEL_GAP_Y,
  boxesClear,
  centeredTextBox,
  fittingScaleLabels,
  gaugeBands,
  gaugeLabelSets,
  gaugeLabels,
  gaugeLabelsAt,
  gaugeStatus,
  gaugeValueSize,
  hasLimits,
  niceTickMarks,
  niceTicks,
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

// ------------------------------------------------------------------------------------------------ nice scales (U3)

const START = Math.PI * 0.8;
const SWEEP = Math.PI * 1.4;

/** The label geometry of the Gauge widget in graphs.tsx (no target notch). */
function dialGeo(r) {
  const sw = Math.max(5, r * 0.17);
  const tickLen = Math.max(4, r * 0.08);
  const font = Math.min(15, Math.max(11, r * 0.13));
  return { cx: 0, cy: 0, lr: r - sw / 2 - 3 - tickLen - font * 0.95, start: START, sweep: SWEEP, font };
}

const NICE_RANGES = [...RANGES, [0, 50], [0, 2750], [3, 3.0004], [-0.002, -0.001], [-5, -1], [13, 4], [0, 12000]];

test('niceTicks puts majors at 1-2-5 steps (the spec examples)', () => {
  assert.deepEqual(niceTicks(4, 13), { majors: [4, 6, 8, 10, 12], minorPerMajor: 1, step: 2 });
  assert.deepEqual(niceTicks(0, 50).majors, [0, 10, 20, 30, 40, 50]);
  assert.equal(niceTicks(0, 50).step, 10);
  assert.equal(niceTicks(0, 2800).step, 500);
  assert.deepEqual(niceTicks(0, 2800).majors, [0, 500, 1000, 1500, 2000, 2500]);
  assert.deepEqual(niceTicks(-1000, 1000).majors, [-1000, -500, 0, 500, 1000]);
  assert.deepEqual(niceTicks(0, 1).majors, [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.deepEqual(niceTicks(0.001, 0.009).majors, [0.002, 0.004, 0.006, 0.008]);
  assert.deepEqual(niceTicks(-12.5, -2.5).majors, [-12, -10, -8, -6, -4]);
  assert.deepEqual(niceTicks(13, 4).majors, [4, 6, 8, 10, 12], 'a reversed range gives the same majors');
  assert.equal(niceTicks(0, 2800).minorPerMajor, 4, 'a step of 5 x 10^n has a minor at every 10^n');
  assert.deepEqual(niceTicks(7, 7).majors, [7]);
  assert.deepEqual(niceTicks(0, Infinity).majors, []);
  assert.deepEqual(niceTicks(NaN, 1).majors, []);
  assert.ok(!niceTicks(-1, 1).majors.some((v) => Object.is(v, -0)), 'no -0 major');
});

test('niceTicks: every range gets evenly spaced round majors inside it, at most maxMajors', () => {
  for (const [a, b] of NICE_RANGES)
    for (const cap of [3, 4, 5, 6, 8]) {
      const { majors, step } = niceTicks(a, b, cap);
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const where = `${a}..${b} (max ${cap})`;
      // At least two majors from a cap of 5 up (a 1-2-5 step is at most 2.5 times the one before it).
      assert.ok(majors.length >= (cap >= 5 ? 2 : 1) && majors.length <= cap, `${majors.length} majors, ${where}`);
      const m = step / 10 ** Math.floor(Math.log10(step) + 1e-9);
      assert.ok([1, 2, 5].some((x) => Math.abs(m - x) < 1e-6), `step ${step} is not 1, 2, or 5 x 10^n, ${where}`);
      for (const v of majors) assert.ok(v >= lo - step * 1e-6 && v <= hi + step * 1e-6, `major ${v} outside, ${where}`);
      for (let k = 1; k < majors.length; k++) assert.ok(Math.abs(majors[k] - majors[k - 1] - step) < step * 1e-6, `uneven majors, ${where}`);
    }
});

test('niceTickMarks: majors, minors, and end ticks (4-13 V: a minor every 1 V, the scale ending at 13)', () => {
  const marks = niceTickMarks(4, 13);
  assert.deepEqual(marks.filter((m) => m.kind === 'major').map((m) => m.v), [4, 6, 8, 10, 12]);
  assert.deepEqual(marks.filter((m) => m.kind === 'minor').map((m) => m.v), [5, 7, 9, 11, 13]);
  assert.equal(marks[0].f, 0);
  assert.equal(marks[marks.length - 1].f, 1, 'the scale ends with a tick at 13');
  const odd = niceTickMarks(0, 2750);
  assert.deepEqual(odd[odd.length - 1], { v: 2750, f: 1, kind: 'end' }, 'an end tick where no tick falls');
  const reversed = niceTickMarks(13, 4);
  assert.equal(reversed.find((m) => m.v === 4).f, 1, 'a reversed range keeps min at f 0');
  for (const [a, b] of NICE_RANGES) {
    const ms = niceTickMarks(a, b);
    for (let k = 1; k < ms.length; k++) assert.ok(ms[k].v > ms[k - 1].v, `marks out of order or doubled, ${a}..${b}`);
    for (const m of ms) assert.ok(m.f >= -1e-9 && m.f <= 1 + 1e-9, `mark off the dial, ${a}..${b}`);
  }
});

test('gaugeLabelsAt never returns touching labels (r 30 to 120 px, nice majors)', () => {
  for (const [min, max] of NICE_RANGES) {
    const majors = niceTicks(min, max).majors;
    for (let r = 30; r <= 120; r += 1) {
      const geo = dialGeo(r);
      const { placed, shown } = gaugeLabelsAt(majors, min, max, geo);
      assert.equal(placed.length, majors.length);
      for (let k = 1; k < shown.length; k++)
        assert.ok(boxesClear(placed[shown[k - 1]].box, placed[shown[k]].box, LABEL_GAP_X, 2), `nice gauge ${min}..${max} at r ${r}: "${placed[shown[k - 1]].text}" and "${placed[shown[k]].text}"`);
      // With the value number as a keep-out box, no label touches it either.
      const value = centeredTextBox(0, r * 0.58, 6, Math.max(11, r * 0.3));
      const kept = gaugeLabelsAt(majors, min, max, geo, [value]);
      for (const i of kept.shown) assert.ok(boxesClear(kept.placed[i].box, value, 4, 4), `nice label touches the value, ${min}..${max} at r ${r}`);
      for (let k = 1; k < kept.shown.length; k++) assert.ok(boxesClear(kept.placed[kept.shown[k - 1]].box, kept.placed[kept.shown[k]].box, LABEL_GAP_X, 2));
    }
  }
  // 4-13 V on a mid-size dial shows all five majors.
  assert.deepEqual(gaugeLabelsAt([4, 6, 8, 10, 12], 4, 13, dialGeo(110)).shown, [0, 1, 2, 3, 4]);
});

test('gaugeLabelSets: five labels try the sets the even scale always used', () => {
  assert.deepEqual(gaugeLabelSets(5), [[0, 1, 2, 3, 4], [0, 2, 4], [0, 4], [1, 2, 3], [2]]);
  assert.deepEqual(gaugeLabelSets(2), [[0, 1], [0]]);
  assert.deepEqual(gaugeLabelSets(1), [[0]]);
  assert.deepEqual(gaugeLabelSets(0), []);
});

test("scale 'even': gauge label sets are unchanged from before nice scales", () => {
  // The gaugeLabels of v1.1.0, kept here as the reference.
  const OLD_SETS = [[0, 1, 2, 3, 4], [0, 2, 4], [0, 4], [1, 2, 3], [2]];
  const before = (min, max, geo, keepOut = []) => {
    const texts = [0, 0.25, 0.5, 0.75, 1].map((f) => tickLabel(min + (max - min) * f));
    const placed = texts.map((text, i) => {
      const a = geo.start + (geo.sweep * i) / 4;
      const x = geo.cx + geo.lr * Math.cos(a);
      const y = geo.cy + geo.lr * Math.sin(a);
      const w = text.length * geo.font * 0.6;
      return { text, x, y, anchor: 'middle', box: { x0: x - w / 2, x1: x + w / 2, y0: y - geo.font / 2, y1: y + geo.font / 2 } };
    });
    return { placed, shown: pickLabelSet(placed.map((l) => l.box), LABEL_GAP_X, 2, OLD_SETS, keepOut) };
  };
  for (const [min, max] of RANGES)
    for (let r = 30; r <= 260; r += 2) {
      const geo = dialGeo(r);
      assert.deepEqual(gaugeLabels(min, max, geo), before(min, max, geo), `${min}..${max} at r ${r}`);
      const value = centeredTextBox(0, r * 0.58, 5, Math.max(11, r * 0.3));
      assert.deepEqual(gaugeLabels(min, max, geo, [value]), before(min, max, geo, [value]), `${min}..${max} at r ${r} with the value`);
    }
});

test('gaugeBands colors the track below and above the limits, cut to the range', () => {
  assert.deepEqual(gaugeBands(4, 13, { warnBelow: 12.6, errBelow: 12 }), [
    { f0: 0, f1: 8 / 9, level: 'err' },
    { f0: 8 / 9, f1: (12.6 - 4) / 9, level: 'warn' },
  ]);
  assert.deepEqual(gaugeBands(0, 100, { warnAbove: 80, errAbove: 90 }), [
    { f0: 0.9, f1: 1, level: 'err' },
    { f0: 0.8, f1: 0.9, level: 'warn' },
  ]);
  assert.deepEqual(gaugeBands(0, 100, { warnBelow: -5 }), [], 'a limit outside the range draws nothing');
  assert.deepEqual(gaugeBands(0, 100, { warnBelow: 150 }), [{ f0: 0, f1: 1, level: 'warn' }]);
  assert.deepEqual(gaugeBands(100, 0, { errBelow: 20 }), [{ f0: 0.8, f1: 1, level: 'err' }], 'a reversed dial');
  assert.deepEqual(gaugeBands(5, 5, { errBelow: 20 }), []);
  assert.deepEqual(gaugeBands(0, 100, {}), []);
  assert.equal(hasLimits({}), false);
  assert.equal(hasLimits({ errAbove: 0 }), true);
});

test('gaugeStatus: red before amber, with the words a screen reader hears', () => {
  const lim = { warnBelow: 12.6, errBelow: 12, warnAbove: 14, errAbove: 15 };
  assert.deepEqual(gaugeStatus(11.5, lim), { level: 'err', words: 'too low' });
  assert.deepEqual(gaugeStatus(12.3, lim), { level: 'warn', words: 'low' });
  assert.deepEqual(gaugeStatus(13, lim), { level: 'ok', words: '' });
  assert.deepEqual(gaugeStatus(14.5, lim), { level: 'warn', words: 'high' });
  assert.deepEqual(gaugeStatus(16, lim), { level: 'err', words: 'too high' });
  assert.deepEqual(gaugeStatus(NaN, lim), { level: 'ok', words: '' });
});

test('gaugeValueSize works with any number of labels (a nice scale)', () => {
  for (const r of [60, 90, 120]) {
    const ring = gaugeLabelsAt(niceTicks(0, 2800).majors, 0, 2800, dialGeo(r));
    const natural = Math.min(64, Math.max(11, r * 0.36));
    const size = gaugeValueSize(ring, 0, r * 0.58, 8, natural, Math.max(11, natural * 0.5));
    assert.ok(size <= natural + 1e-9 && size >= Math.max(11, natural * 0.5) - 1e-9);
  }
});
