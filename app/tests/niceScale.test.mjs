// Unit tests for src/widgets/basic/niceScale.ts: the voltage bar's scale on round numbers (4, 6, 8, 10, 12 for the
// 4-13 V default, not 4, 6.25, 8.5, 10.75, 13), for any range, with labels that never touch or leave the scale.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_MINOR_GAP, niceLabelSets, niceScale, niceScaleWidth, placeLabelAt } from '../src/widgets/basic/niceScale.ts';
import { LABEL_GAP_X, LABEL_GAP_Y, boxesClear, niceTicks } from '../src/widgets/basic/ticks.ts';

const RANGES = [
  [4, 13],
  [0, 100],
  [0, 50],
  [-1, 1],
  [0, 2800],
  [-1000, 1000],
  [0, 0.05],
  [11, 14],
  [13, 4], // reversed in the settings
  [-0.5, 0.25],
  [1e6, 3e6],
];
const LENGTHS = [20, 40, 70, 100, 160, 240, 400, 800];

const shownText = (s) => s.shown.map((i) => s.labels[i].text);

test('4-13 V labels 4, 6, 8, 10, and 12 on a card wide enough for them', () => {
  const s = niceScale(4, 13, { length: 300, inset: 1 });
  assert.deepEqual(shownText(s), ['4', '6', '8', '10', '12']);
  // Majors at every 2 V, a minor at every odd volt, and 13 V still gets its tick (the end of the bar).
  assert.equal(s.ticks.filter((t) => t.major).length, 5);
  assert.equal(s.ticks.length, 10);
  const last = s.ticks[s.ticks.length - 1];
  assert.ok(Math.abs(last.p - (300 - 1 - 0.75)) < 1e-9, 'the last tick is at the end of the scale');
});

test('a narrow 4-13 V bar drops to every other label, then to the first and last', () => {
  const sets = LENGTHS.map((len) => shownText(niceScale(4, 13, { length: len, inset: 1 })).join(','));
  assert.ok(sets.includes('4,8,12') || sets.includes('4,12'), `got ${sets.join(' | ')}`);
  for (const set of sets) assert.ok(['', '4,12', '4,8,12', '4,6,8,10,12'].includes(set), `unexpected label set "${set}"`);
  // Wider never shows fewer labels.
  const counts = sets.map((s) => (s ? s.split(',').length : 0));
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i] >= counts[i - 1], `labels fell from ${counts[i - 1]} to ${counts[i]}`);
});

test('every label of every range sits on a 1-2-5 step', () => {
  for (const [min, max] of RANGES) {
    const { majors, step } = niceTicks(min, max);
    const s = niceScale(min, max, { length: 800 });
    assert.deepEqual(
      s.labels.map((l) => Number(l.text)),
      majors,
      `${min}-${max}`,
    );
    const mant = step / 10 ** Math.floor(Math.log10(step) + 1e-9);
    assert.ok(
      [1, 2, 5].some((m) => Math.abs(mant - m) < 1e-6),
      `${min}-${max}: step ${step}`,
    );
  }
});

for (const vertical of [false, true]) {
  test(`${vertical ? 'vertical' : 'horizontal'}: labels never touch and stay on the scale, for any range and length`, () => {
    for (const [min, max] of RANGES)
      for (const length of LENGTHS)
        for (const reverse of [false, true]) {
          const g = { length, vertical, reverse, inset: 1 };
          const s = niceScale(min, max, g);
          const where = `${min}-${max} at ${length} px${reverse ? ' reversed' : ''}`;
          for (const t of s.ticks) assert.ok(t.p >= 0 && t.p <= length, `${where}: tick at ${t.p}`);
          for (let k = 1; k < s.shown.length; k++) {
            const a = s.labels[s.shown[k - 1]].box;
            const b = s.labels[s.shown[k]].box;
            assert.ok(boxesClear(a, b, LABEL_GAP_X, LABEL_GAP_Y), `${where}: ${s.labels[s.shown[k - 1]].text} touches ${s.labels[s.shown[k]].text}`);
          }
          for (const i of s.shown) {
            const b = s.labels[i].box;
            if (vertical) assert.ok(b.y0 >= -1e-9 && b.y1 <= length + 1e-9, `${where}: label ${s.labels[i].text} leaves the scale`);
            else assert.ok(b.x0 >= -1e-9 && b.x1 <= length + 1e-9, `${where}: label ${s.labels[i].text} leaves the scale`);
          }
          // Minor ticks keep their gap, or are left out.
          const ps = s.ticks.map((t) => t.p).sort((x, y) => x - y);
          if (s.ticks.some((t) => !t.major))
            for (let k = 1; k < ps.length; k++) assert.ok(ps[k] - ps[k - 1] >= MIN_MINOR_GAP - 1e-9, `${where}: ticks ${ps[k] - ps[k - 1]} px apart`);
        }
  });
}

test('reverse puts the first label at the other end', () => {
  const fwd = niceScale(4, 13, { length: 300 });
  const rev = niceScale(4, 13, { length: 300, reverse: true });
  assert.equal(fwd.labels[0].anchor, 'start');
  assert.ok(rev.labels[0].box.x0 > fwd.labels[0].box.x0);
  // Vertical: the minimum is at the bottom.
  const v = niceScale(4, 13, { length: 200, vertical: true });
  assert.ok(v.labels[0].y > v.labels[v.labels.length - 1].y);
});

test('labels off shows ticks only; a range that is not finite or a scale too short shows nothing', () => {
  const off = niceScale(4, 13, { length: 300 }, false);
  assert.equal(off.shown.length, 0);
  assert.ok(off.ticks.length > 0);
  assert.deepEqual(niceScale(NaN, 13, { length: 300 }), {
    ticks: [],
    labels: [],
    shown: [],
  });
  assert.deepEqual(niceScale(0, Infinity, { length: 300 }), {
    ticks: [],
    labels: [],
    shown: [],
  });
  assert.deepEqual(niceScale(4, 13, { length: 8 }), {
    ticks: [],
    labels: [],
    shown: [],
  });
});

test('a range of zero width shows its one value', () => {
  const s = niceScale(5, 5, { length: 200 });
  assert.deepEqual(shownText(s), ['5']);
  assert.equal(s.ticks.length, 1);
});

test('label sets: all, every other one, the two ends', () => {
  assert.deepEqual(niceLabelSets(5), [
    [0, 1, 2, 3, 4],
    [0, 2, 4],
    [0, 4],
  ]);
  assert.deepEqual(niceLabelSets(4), [
    [0, 1, 2, 3],
    [0, 2],
    [0, 3],
  ]);
  assert.deepEqual(niceLabelSets(2), [[0, 1], [0]]);
  assert.deepEqual(niceLabelSets(1), [[0]]);
  assert.deepEqual(niceLabelSets(0), []);
});

test('placeLabelAt hugs the ends of a horizontal scale and centers inside', () => {
  assert.equal(placeLabelAt('4', 0, { length: 100 }).anchor, 'start');
  assert.equal(placeLabelAt('13', 1, { length: 100 }).anchor, 'end');
  assert.equal(placeLabelAt('8', 0.5, { length: 100 }).anchor, 'middle');
});

test('niceScaleWidth fits the widest major label', () => {
  assert.ok(niceScaleWidth(4, 13) >= 6 + 4 + 2 * 6.6 - 1e-9); // "10", "12"
  assert.ok(niceScaleWidth(-1000, 1000) > niceScaleWidth(4, 13));
  assert.equal(niceScaleWidth(4, 13, false), 6);
});
