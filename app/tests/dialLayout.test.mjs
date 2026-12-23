// Unit tests for src/widgets/basic/dialLayout.ts: a small gauge's end labels outside the arc, beside its round caps
// (review M3: the Speed card's 0 and 60 dropped because the value number needs the room between them inside).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { END_LABEL_GAP, outsideEndLabels, needleReach, needleUnder, NEEDLE_LABEL_GAP } from '../src/widgets/basic/dialLayout.ts';
import { boxesClear } from '../src/widgets/basic/ticks.ts';

const START = Math.PI * 0.8; // GaugeDial: 252 degrees with the gap at the bottom
const END = START + Math.PI * 1.4;

/** The dial GaugeDial draws in a width x height box; with a target notch it gives up the notch's room. */
function dial(width, height, font = 11, withTarget = false) {
  const r0 = Math.max(10, Math.min(width / 2.2, height / 1.92));
  const notch = withTarget ? Math.min(9, Math.max(5, r0 * 0.09)) : 0;
  const reserve = withTarget ? notch + 3 : 0;
  const r = withTarget ? Math.max(10, Math.min((width - 2 * reserve) / 2.2, (height - reserve) / 1.92)) : r0;
  const sw = Math.max(5, r * 0.17);
  const cy = reserve + (height - reserve - r * 1.92) / 2 + r * 1.09;
  return {
    cx: width / 2,
    cy,
    r,
    sw,
    start: START,
    end: END,
    width,
    height,
    font,
    notch,
    clear: notch * 1.2,
  };
}

/** Distance from a point to the arc's stroke (center line at radius r, round caps at both ends) less half its width. */
function clearOfStroke(box, d) {
  // Sample the box's edge and check every point is outside the stroke (the arc plus its caps).
  const pts = [];
  for (let k = 0; k <= 10; k++) {
    const x = box.x0 + ((box.x1 - box.x0) * k) / 10;
    const y = box.y0 + ((box.y1 - box.y0) * k) / 10;
    pts.push([x, box.y0], [x, box.y1], [box.x0, y], [box.x1, y]);
  }
  const caps = [d.start, d.end].map((a) => [d.cx + d.r * Math.cos(a), d.cy + d.r * Math.sin(a)]);
  for (const [x, y] of pts) {
    for (const [px, py] of caps) if (Math.hypot(x - px, y - py) < d.sw / 2 + END_LABEL_GAP - 1e-6) return false;
    let a = Math.atan2(y - d.cy, x - d.cx);
    if (a < d.start) a += 2 * Math.PI;
    const onArc = a >= d.start && a <= d.end;
    if (onArc && Math.abs(Math.hypot(x - d.cx, y - d.cy) - d.r) < d.sw / 2 + END_LABEL_GAP - 1e-6) return false;
  }
  return true;
}

test('the Speed card dial (156 x 100) gets its 0 and 60 outside the arc, inside the card', () => {
  const d = { ...dial(156, 100), clear: 0 };
  const ends = outsideEndLabels('0', '60', d);
  assert.ok(ends, 'the end labels fit outside');
  const [a, b] = ends;
  assert.ok(
    a.box.x1 < d.cx + d.r * Math.cos(START) && b.box.x0 > d.cx + d.r * Math.cos(END),
    'left label left of the left cap, right label right of the right cap',
  );
  assert.ok(a.box.y0 > d.cy && b.box.y0 > d.cy, 'both sit low, beside the caps');
  for (const l of ends) {
    assert.ok(l.box.x0 >= 0 && l.box.x1 <= d.width && l.box.y0 >= 0 && l.box.y1 <= d.height, `${l.text} stays in the card`);
    assert.ok(clearOfStroke(l.box, d), `${l.text} keeps clear of the arc`);
    assert.equal(l.anchor, 'middle');
    assert.ok(Math.abs(l.x - (l.box.x0 + l.box.x1) / 2) < 1e-9);
  }
});

test('outside labels never leave the card or touch the arc, at any size, or are not offered', () => {
  for (let w = 40; w <= 400; w += 7)
    for (let h = 40; h <= 400; h += 9)
      for (const [first, last] of [
        ['0', '60'],
        ['4', '13'],
        ['-1000', '1000'],
        ['0', '0.05'],
      ]) {
        for (const withTarget of [false, true]) {
          const d = dial(w, h, 11, withTarget);
          const ends = outsideEndLabels(first, last, d);
          if (!ends) continue;
          for (const l of ends) {
            assert.ok(l.box.x0 >= -1e-9 && l.box.x1 <= w + 1e-9 && l.box.y0 >= -1e-9 && l.box.y1 <= h + 1e-9, `${w}x${h} ${l.text} leaves the card`);
            assert.ok(clearOfStroke(l.box, d), `${w}x${h} ${l.text} touches the arc`);
          }
          assert.ok(boxesClear(ends[0].box, ends[1].box), `${w}x${h}: the two ends touch`);
        }
      }
});

test('a square dial too narrow for a wide label gives no outside labels', () => {
  assert.equal(outsideEndLabels('-1000', '1000', dial(120, 120)), null);
});

test('a keep-out box (the value number) next to a label refuses the placement', () => {
  const d = dial(156, 100);
  const ends = outsideEndLabels('0', '60', d);
  assert.ok(ends);
  const near = { ...ends[0].box };
  assert.equal(outsideEndLabels('0', '60', d, [near]), null);
  // A box far away does not matter.
  assert.ok(outsideEndLabels('0', '60', d, [{ x0: d.cx - 5, x1: d.cx + 5, y0: 0, y1: 4 }]));
});

test('clear keeps extra room past the stroke (a target notch at the ends)', () => {
  // A Mechanisms card's dial (156 x 98, with a target notch).
  const d = dial(156, 98, 11, true);
  const plain = outsideEndLabels('0', '100', { ...d, clear: 0 });
  const notched = outsideEndLabels('0', '100', d);
  assert.ok(plain && notched, 'both fit');
  assert.ok(notched[0].box.x1 <= plain[0].box.x1 - d.notch, 'the left label moves out');
  assert.ok(notched[1].box.x0 >= plain[1].box.x0 + d.notch, 'the right label moves out');
  // The notch's triangle at the very end of the range (the worst case) stays clear of the label.
  const r1 = d.r + d.sw / 2;
  const r2 = r1 + d.notch;
  const hw = d.notch * 0.6;
  const [c, s] = [Math.cos(START), Math.sin(START)];
  for (const [x, y] of [
    [d.cx + r1 * c, d.cy + r1 * s],
    [d.cx + r2 * c - hw * s, d.cy + r2 * s + hw * c],
    [d.cx + r2 * c + hw * s, d.cy + r2 * s - hw * c],
  ]) {
    const b = notched[0].box;
    assert.ok(x > b.x1 || x < b.x0 || y < b.y0 || y > b.y1, 'a notch corner falls inside the label');
  }
});

test('bad geometry gives nothing', () => {
  assert.equal(outsideEndLabels('0', '1', { ...dial(156, 100), r: NaN }), null);
  assert.equal(outsideEndLabels('0', '1', { ...dial(156, 100), font: 0 }), null);
});

test('needleReach: a needle that long never comes near a label, at any angle', () => {
  assert.equal(needleReach(50, 50, []), Infinity);
  const boxes = [
    { x0: 10, x1: 20, y0: 70, y1: 80 },
    { x0: 44, x1: 56, y0: 5, y1: 15 },
  ];
  const reach = needleReach(50, 50, boxes);
  assert.equal(reach, 35 - NEEDLE_LABEL_GAP, 'the label above the hub is nearest');
  assert.equal(needleReach(50, 50, [{ x0: 40, x1: 60, y0: 45, y1: 55 }]), -NEEDLE_LABEL_GAP, 'a label over the hub');
});
test('needleUnder: no stub of the needle beside the number, and its full length everywhere else', () => {
  const number = { x0: 30, x1: 70, y0: 60, y1: 80 }; // under a hub at 50, 50
  const down = Math.PI / 2;
  assert.equal(needleUnder(50, 50, -down, 60, number, 10), 60, 'pointing up, away from the number');
  assert.equal(needleUnder(50, 50, down, 60, number, 10), 60, 'well past the number');
  assert.equal(needleUnder(50, 50, down, 35, number, 10), 20, 'a stub of 5 px ends under the number instead');
  assert.equal(needleUnder(50, 50, down, 8, number, 10), 8, 'too short to reach it');
  assert.equal(needleUnder(50, 50, 0, 60, number, 10), 60, 'level, above the number');
});