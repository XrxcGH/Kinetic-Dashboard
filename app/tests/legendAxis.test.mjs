// The field's legend and the letters of its axes (x and y) never lie on each other, in whichever corner the legend goes
// (src/field/routeLegend.ts, src/field/fieldDraw.ts).  The real drawing code on a canvas that only measures.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('legendaxis', [
    `export { drawField } from './src/field/fieldDraw.ts';`,
    `export { drawLegend } from './src/field/routeLegend.ts';`,
    `export { makeView, cornerAnchor, LEGEND_SIDE_INSET } from './src/field/fieldView.ts';`,
    `export { Placer } from './src/field/placer.ts';`,
  ], { dev: true });
  M = D.M;
});
after(() => D?.cleanup());

const ctx = (w, h) =>
  new Proxy({ canvas: { width: w, height: h, clientWidth: w, clientHeight: h } }, {
    get: (t, k) => (k in t ? t[k] : k === 'measureText' ? (s) => ({ width: String(s).length * 6.5, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }) : () => ({ addColorStop() {} })),
    set: (t, k, v) => ((t[k] = v), true),
  });
const colors = new Proxy({}, { get: (_t, k) => (k === 'radius' ? 8 : '#888888') });
const meet = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const KINDS = new Set(['drive', 'start', 'intake', 'score', 'end']);

test('the legend keeps clear of the axis letters in every corner, view, and size', () => {
  let near = 0;
  for (const [w, h] of [[420, 420], [560, 500], [620, 520], [760, 640]])
    for (const rot of [0, 90, 180, 270])
      for (const frame of ['pedro', 'ftc'])
        for (const band of [0, 20])
          for (let corner = 0; corner < 4; corner++) {
            const c = ctx(w, h);
            const v = M.makeView(w, h, 144, rot, false, 10, band);
            const placer = new M.Placer(w, h, { deferred: true });
            M.drawField(c, v, 6, colors, frame, placer);
            // robots and boxes in the other corners leave only this one
            const taken = [[0, 0], [0, h - 60], [w - 60, 0], [w - 60, h - 60]].filter((_, i) => i !== corner).map(([x, y]) => ({ x, y, w: 60, h: 60 }));
            const box = M.drawLegend(c, KINDS, '#888888', colors, colors, w, h, taken, { placer, view: v });
            placer.flush();
            if (!box) continue;
            const letters = placer.placedBoxes().filter((b) => b.text === 'x' || b.text === 'y');
            assert.equal(letters.length, 2);
            for (const l of letters) assert.equal(meet(box, l), false, JSON.stringify({ w, h, rot, frame, band, corner, box, l }));
            assert.ok(box.x >= 4 && box.y >= 4 && box.x + box.w <= w - 4 && box.y + box.h <= h - 4, 'whole');
            if (letters.some((l) => Math.abs(l.x - box.x) < box.w + 20 && Math.abs(l.y - box.y) < box.h + 20)) near++;
          }
  assert.ok(near > 10, `the legend was beside the letters in ${near} cases`);
});
