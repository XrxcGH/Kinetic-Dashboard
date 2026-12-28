// Unit tests for src/dashboard/layoutGeometry.ts: free spots and fitting widgets to their minimum sizes.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
  FIT_MAX_SCALE,
  FIT_MIN_EXTENTS,
  FIT_MIN_SCALE,
  cardScale,
  findFreeSpot,
  fitExtents,
  fitLayout,
  fitOffset,
  fitScale,
  fitToMinSizes,
  heightWithoutLane,
  isFree,
  layoutExtents,
  layoutWidgetCount,
  minCellsOf,
  scrollToShow,
  setMinSizeResolver,
  showFirst,
} from '../src/dashboard/layoutGeometry.ts';
import { CARD_MIN, DEFAULT_TAB_DEFS, FIRST_SLOTS, atSlotPlace } from '../src/dashboard/defaultTabDefs.ts';
import { UI_SCALES } from '../src/lib/uiScaleMath.ts';
import { readCss } from './helpers/css.mjs';

const w = (id, x, y, ww, h, type = 'value', extra = {}) => ({ id, type, title: id, x, y, w: ww, h, config: {}, ...extra });

/** Minimum sizes used by these tests: values 3 x 2, graphs 4 x 3, everything else none. */
function useMins() {
  setMinSizeResolver((type) => (type === 'value' ? { w: 3, h: 2 } : type === 'graph' ? { w: 4, h: 3 } : undefined));
}

test('isFree: overlap, touching edges, ignored id, and negative cells', () => {
  const ws = [w('a', 0, 0, 3, 2)];
  assert.equal(isFree(ws, { x: 2, y: 1, w: 2, h: 2 }), false);
  assert.equal(isFree(ws, { x: 3, y: 0, w: 2, h: 2 }), true, 'sharing an edge is not an overlap');
  assert.equal(isFree(ws, { x: 0, y: 2, w: 3, h: 1 }), true);
  assert.equal(isFree(ws, { x: 1, y: 1, w: 1, h: 1 }, 'a'), true, 'the ignored widget does not count');
  assert.equal(isFree([], { x: -1, y: 0, w: 1, h: 1 }), false);
  assert.equal(isFree([], { x: 0, y: -1, w: 1, h: 1 }), false);
});

test('findFreeSpot: row by row within the columns', () => {
  assert.deepEqual(findFreeSpot([], 3, 2, 10), { x: 0, y: 0 });
  const ws = [w('a', 0, 0, 4, 2), w('b', 6, 0, 4, 2)];
  assert.deepEqual(findFreeSpot(ws, 2, 2, 10), { x: 4, y: 0 }, 'fits in the gap');
  assert.deepEqual(findFreeSpot(ws, 3, 2, 10), { x: 0, y: 2 }, 'too wide for the gap: next free row');
  assert.deepEqual(findFreeSpot(ws, 3, 1, 10), { x: 0, y: 2 });
  // A widget wider than the grid still gets a spot (the search width grows to the widget).
  assert.deepEqual(findFreeSpot([], 12, 2, 10), { x: 0, y: 0 });
  assert.deepEqual(findFreeSpot(ws, 12, 2, 10), { x: 0, y: 2 });
});

test('minCellsOf: the resolver, or 1 x 1', () => {
  useMins();
  assert.deepEqual(minCellsOf('value'), { w: 3, h: 2 });
  assert.deepEqual(minCellsOf('unknown'), { w: 1, h: 1 });
});

test('fitToMinSizes: nothing to grow returns the input array', () => {
  useMins();
  const ws = [w('a', 0, 0, 3, 2), w('b', 3, 0, 4, 3, 'graph')];
  const r = fitToMinSizes(ws);
  assert.equal(r.widgets, ws);
  assert.equal(r.grown, 0);
  assert.equal(r.moved, 0);
});

test('fitToMinSizes: grows into free cells below and right, input unchanged', () => {
  useMins();
  const ws = [w('a', 0, 0, 2, 1)];
  const r = fitToMinSizes(ws);
  assert.deepEqual(
    r.widgets.map((x) => [x.id, x.x, x.y, x.w, x.h]),
    [['a', 0, 0, 3, 2]],
  );
  assert.equal(r.grown, 1);
  assert.equal(r.moved, 0);
  assert.deepEqual([ws[0].x, ws[0].y, ws[0].w, ws[0].h], [0, 0, 2, 1], 'the input is not changed');
});

test('fitToMinSizes: grows upward when below is taken and above is free', () => {
  useMins();
  const ws = [w('a', 0, 1, 3, 1), w('b', 0, 2, 3, 2)];
  const r = fitToMinSizes(ws);
  assert.deepEqual(
    r.widgets.map((x) => [x.id, x.x, x.y, x.w, x.h]),
    [
      ['a', 0, 0, 3, 2],
      ['b', 0, 2, 3, 2],
    ],
  );
  assert.equal(r.grown, 1);
  assert.equal(r.moved, 0);
});

test('fitToMinSizes: pushes the widgets in the way down and right', () => {
  useMins();
  const ws = [w('a', 0, 0, 3, 1), w('b', 0, 1, 3, 2), w('c', 0, 3, 3, 2), w('g', 3, 0, 2, 3, 'graph'), w('h', 5, 0, 3, 2)];
  const r = fitToMinSizes(ws);
  assert.deepEqual(
    r.widgets.map((x) => [x.id, x.x, x.y, x.w, x.h]),
    [
      ['a', 0, 0, 3, 2],
      ['b', 0, 2, 3, 2],
      ['c', 0, 4, 3, 2],
      ['g', 3, 0, 4, 3],
      ['h', 7, 0, 3, 2],
    ],
  );
  assert.equal(r.grown, 2);
  assert.equal(r.moved, 3);
});

test('fitToMinSizes: list children grow in height and their list grows with them', () => {
  useMins();
  const list = w('L', 0, 0, 4, 4, 'list-layout', { children: [w('c1', 0, 0, 4, 1), w('c2', 0, 0, 4, 2)] });
  const below = w('d', 0, 4, 4, 2);
  const r = fitToMinSizes([list, below]);
  const [L, d] = r.widgets;
  assert.deepEqual(
    L.children.map((c) => [c.id, c.h]),
    [
      ['c1', 2],
      ['c2', 2],
    ],
  );
  assert.deepEqual([L.x, L.y, L.w, L.h], [0, 0, 4, 5]);
  assert.deepEqual([d.x, d.y, d.w, d.h], [0, 5, 4, 2]);
  assert.equal(r.grown, 1, 'the child counts, the list does not count again');
  assert.equal(r.moved, 1);
  assert.equal(list.children[0].h, 1, 'the input is not changed');
});

test('fitLayout: same object when nothing grows, counts per layout otherwise', () => {
  useMins();
  const ok = { version: 1, tabs: [{ id: 't1', name: 'A', widgets: [w('a', 0, 0, 3, 2)] }] };
  const same = fitLayout(ok);
  assert.equal(same.layout, ok);
  assert.equal(same.grown, 0);
  const small = {
    version: 1,
    tabs: [ok.tabs[0], { id: 't2', name: 'B', widgets: [w('b', 0, 0, 1, 1), w('c', 0, 1, 3, 2)] }],
  };
  const r = fitLayout(small);
  assert.notEqual(r.layout, small);
  assert.equal(r.layout.tabs[0], small.tabs[0], 'an untouched tab is kept as is');
  assert.equal(r.grown, 1);
  assert.equal(r.moved, 1);
  assert.deepEqual(
    r.layout.tabs[1].widgets.map((x) => [x.id, x.x, x.y, x.w, x.h]),
    [
      ['b', 0, 0, 3, 2],
      ['c', 0, 2, 3, 2],
    ],
  );
});

test('layoutWidgetCount: top-level widgets plus list children, and tabs that hold any', () => {
  assert.deepEqual(layoutWidgetCount({ version: 1, tabs: [] }), { widgets: 0, tabs: 0 });
  const empty = { version: 1, tabs: [{ id: 't1', name: 'A', widgets: [] }, { id: 't2', name: 'B', widgets: [] }] };
  assert.deepEqual(layoutWidgetCount(empty), { widgets: 0, tabs: 0 }, 'empty tabs do not count');
  const list = w('L', 0, 0, 4, 4, 'list-layout', { children: [w('c1', 0, 0, 4, 1), w('c2', 0, 0, 4, 2)] });
  const emptyList = w('E', 4, 0, 4, 4, 'list-layout', { children: [] });
  const layout = {
    version: 1,
    tabs: [
      { id: 't1', name: 'A', widgets: [w('a', 0, 0, 3, 2), list] },
      { id: 't2', name: 'B', widgets: [] },
      { id: 't3', name: 'C', widgets: [emptyList] },
    ],
  };
  assert.deepEqual(layoutWidgetCount(layout), { widgets: 5, tabs: 2 }, 'a, L, c1, c2, and E on tabs A and C');
});

// ------------------------------------------------------------------------------------------------ fit to window (1.9.1 B6)

test('layoutExtents: the widest and the tallest tab, counted separately', () => {
  const layout = {
    version: 1,
    tabs: [
      { id: 't1', name: 'Wide', widgets: [w('a', 0, 0, 4, 2), w('b', 16, 1, 4, 3)] },
      { id: 't2', name: 'Tall', widgets: [w('c', 0, 9, 3, 4)] },
      { id: 't3', name: 'Empty', widgets: [] },
    ],
  };
  assert.deepEqual(layoutExtents(layout), { cols: 20, rows: 13 });
  assert.deepEqual(layoutExtents({ version: 1, tabs: [] }), { cols: 0, rows: 0 });
});

// The default tabs' design grid: 24 x 13 cells of 64 px with a 10 px gap, 1546 x 842 px (plans/default-tabs-2).
const DESIGN = { cols: 24, rows: 13 };

test('fitScale: scales up to fill a larger area, bound by the tighter side, up to 1.35 (user 2026-12-21)', () => {
  assert.equal(FIT_MAX_SCALE, 1.35);
  // 1920 x 1080: the dashboard area is 1674 x 899 (1920 - 224 nav - 20 padding - 2 border; 1080 - 181 chrome)
  assert.equal(fitScale(DESIGN, { w: 1674, h: 899 }, 64, 10), 1.067, 'height bound: 899 / 842');
  // 2560 x 1440: 2314 x 1259, which would be 1.495: capped, the spare room becomes gutters
  assert.equal(fitScale(DESIGN, { w: 2314, h: 1259 }, 64, 10), 1.35);
  assert.equal(fitScale(DESIGN, { w: 1546, h: 842 }, 64, 10), 1, 'exactly the design size');
  assert.equal(fitScale({ cols: 20, rows: 11 }, { w: 1900, h: 1000 }, 64, 10), 1.35, 'a smaller layout in a larger view: 1000 / 714 is 1.4, capped');
  assert.equal(fitScale({ cols: 20, rows: 11 }, { w: 1900, h: 920 }, 64, 10), 1.288, 'under the cap: 920 / 714');
  // 4K: the cap holds, so card text never dwarfs the text on other pages
  assert.equal(fitScale(DESIGN, { w: 3594, h: 1979 }, 64, 10), 1.35);
});

test('fitScale: scales down to fit, rounded down to a thousandth, so the scaled layout fits', () => {
  // 1366 x 768: 1120 x 587, height bound (587 / 842 = 0.6971...)
  assert.equal(fitScale(DESIGN, { w: 1120, h: 587 }, 64, 10), 0.697);
  // width the tighter side: 1000 / 1290 = 0.7751...
  assert.equal(fitScale({ cols: 20, rows: 11 }, { w: 1000, h: 700 }, 64, 10), 0.775);
  const s = fitScale(DESIGN, { w: 1120, h: 587 }, 64, 10);
  assert.ok((24 * 64 + 10) * s <= 1120 && (13 * 64 + 10) * s <= 587, 'the scaled layout fits the view');
});

test('fitScale: a narrower area is bound by the width, so the whole layout gets smaller', () => {
  const closed = fitScale(DESIGN, { w: 1674, h: 899 }, 64, 10);
  // 314 px narrower (the width of the side panel and its gap, when it sat beside the grid): 1360 px wide, bound by the width
  const open = fitScale(DESIGN, { w: 1360, h: 899 }, 64, 10);
  assert.equal(open, 0.879);
  assert.ok(open < closed);
});

test('fitScale: the plain fit has no lower limit (cardScale does)', () => {
  // 1024 x 640 (short window chrome 173, nav rail 64): 938 x 467, well under the 1.9.1 floor of 0.75
  assert.equal(fitScale(DESIGN, { w: 938, h: 467 }, 64, 10), 0.554);
  assert.equal(fitScale({ cols: 20, rows: 11 }, { w: 640, h: 400 }, 64, 10), 0.496);
  assert.equal(fitScale(DESIGN, { w: 1, h: 1 }, 64, 10), 0.001, 'a tiny view still gives a real scale');
  assert.equal(fitScale({ cols: 0, rows: 0 }, { w: 800, h: 600 }, 64, 10), 1, 'an empty layout');
  assert.equal(fitScale(DESIGN, { w: 0, h: 0 }, 64, 10), 1, 'a grid not measured yet');
});

test('fitExtents: a layout smaller than FIT_MIN_EXTENTS counts as that size (one card is not blown up)', () => {
  assert.deepEqual(FIT_MIN_EXTENTS, { cols: 12, rows: 7 });
  assert.deepEqual(fitExtents({ cols: 0, rows: 0 }, 64), { cols: 12, rows: 7 });
  assert.deepEqual(fitExtents({ cols: 3, rows: 2 }, 64), { cols: 12, rows: 7 });
  assert.deepEqual(fitExtents(DESIGN, 64), DESIGN, 'the default tabs are larger');
  assert.deepEqual(fitExtents({ cols: 30, rows: 4 }, 64), { cols: 30, rows: 7 }, 'each side on its own');
  // in cells of another grid size: 12 x 7 cells of 64 px are 16 x 10 cells of 48 px (rounded up)
  assert.deepEqual(fitExtents({ cols: 0, rows: 0 }, 48), { cols: 16, rows: 10 });
  assert.equal(fitScale(fitExtents({ cols: 3, rows: 2 }, 64), { w: 800, h: 500 }, 64, 10), 1.028, 'one small card: 800 / 778, not the cap');
});

test('fitOffset: the scaled layout is centered across and top-aligned (user 2026-12-21)', () => {
  const view = { w: 1674, h: 899 };
  const s = fitScale(DESIGN, view, 64, 10);
  const o = fitOffset(DESIGN, view, 64, 10, s);
  // the spare width splits evenly into two gutters: left + layout + right is the view
  assert.ok(Math.abs((2 * o.x + 1546) * s - view.w) < 0.01, `width ${(2 * o.x + 1546) * s}`);
  assert.equal(o.y, 0, 'top-aligned');
  // a narrower view: bound by the width, the spare height stays under the layout
  const open = { w: 1360, h: 899 };
  const so = fitScale(DESIGN, open, 64, 10);
  const oo = fitOffset(DESIGN, open, 64, 10, so);
  assert.ok(oo.x < 1);
  assert.equal(oo.y, 0);
  // past the cap: centered gutters on both sides, the layout still at the top
  const big = { w: 2314, h: 1259 };
  const sb = fitScale(DESIGN, big, 64, 10);
  const ob = fitOffset(DESIGN, big, 64, 10, sb);
  assert.equal(sb, FIT_MAX_SCALE);
  assert.ok(Math.abs((2 * ob.x + 1546) * sb - big.w) < 0.01);
  assert.ok(ob.x * sb > 100, `gutters of ${(ob.x * sb).toFixed(0)} px`);
  assert.equal(ob.y, 0);
  assert.deepEqual(fitOffset(DESIGN, { w: 0, h: 0 }, 64, 10, 1), { x: 0, y: 0 });
  assert.deepEqual(fitOffset(DESIGN, { w: 500, h: 300 }, 64, 10, 1), { x: 0, y: 0 }, 'never negative');
});

test('the View menu and Settings name the limit of Fit to window', () => {
  const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
  assert.ok(read('dashboard/dashMenus.tsx').includes(`to the window, up to ${FIT_MAX_SCALE} times`));
  assert.ok(read('pages/settings/AppearanceTab.tsx').includes(`scaled to the dashboard (at most ${FIT_MAX_SCALE} times)`));
  for (const rel of ['dashboard/dashMenus.tsx', 'pages/settings/AppearanceTab.tsx', 'dashboard/NewDefaultsDialog.tsx']) assert.doesNotMatch(read(rel), /no scrolling|without scrolling/, rel);
});

/** The dashboard area of a window in CSS px (defaultLayout DASH_CHROME; the side menu is a rail under 1200 px). */
const areaOf = (win) => ({
  w: win.w - (win.w < 1200 ? 64 : 224) - (win.h <= 700 ? 18 : 22),
  h: win.h - (win.h <= 700 ? 173 : 181),
});
/** The scale on screen of the default tabs in a window of w x h px, the UI scale included. */
const onScreen = (w, h, ui = 1) => {
  const win = { w: w / ui, h: h / ui };
  return ui * cardScale(DESIGN, areaOf(win), win, ui, 64, 10);
};

test('cardScale: never under the smallest scale on screen, at any window size and UI scale', () => {
  for (const [w, h] of [[1000, 640], [1280, 672], [1366, 768], [1536, 816], [1920, 1080]]) {
    for (const ui of UI_SCALES) assert.ok(onScreen(w, h, ui) >= FIT_MIN_SCALE - 1e-9, `${w} x ${h} at ${ui}`);
  }
  assert.equal(onScreen(1920, 1080), 1.067, 'a layout that fits is scaled as before');
  assert.equal(onScreen(1920, 1032), 1.01, 'maximized above the taskbar: it still fits');
  assert.equal(onScreen(3840, 2160), FIT_MAX_SCALE);
});

test('cardScale: a larger UI scale makes the cards larger, never smaller', () => {
  for (const [w, h] of [[1000, 640], [1366, 768], [1920, 1080], [2200, 1250], [2560, 1440], [3840, 2160]]) {
    for (let i = 1; i < UI_SCALES.length; i++) {
      const [small, large] = [onScreen(w, h, UI_SCALES[i - 1]), onScreen(w, h, UI_SCALES[i])];
      assert.ok(UI_SCALES[i] > 1 ? large > small : large >= small - 1e-9, `${w} x ${h}: ${small} at ${UI_SCALES[i - 1]}, ${large} at ${UI_SCALES[i]}`);
    }
  }
});

test('the cards use no text under 12 px for values and 11 px for notes, which FIT_MIN_SCALE keeps on screen', () => {
  assert.ok(12 * FIT_MIN_SCALE >= 12 && 11 * FIT_MIN_SCALE >= 11);
  const src = new URL('../src/', import.meta.url);
  const files = ['widgets/basic', 'widgets/special', 'dashboard'].flatMap((d) => readdirSync(new URL(`${d}/`, src)).map((f) => `${d}/${f}`));
  // A size in px in a style sheet, a style prop, a canvas font, or a uiFont() or monoFont() call.
  const size = /(?:font-size: |font: (?:\d+ )?|(?:\.font|const font) = [`'"](?:\d+ )?)(\d+(?:\.\d+)?)px|(?:fontSize: |(?:uiFont|monoFont)\(|_FONT(?:_PX)? = )(\d+(?:\.\d+)?)(?!\w)/g;
  let seen = 0;
  for (const f of [...files.filter((x) => /\.(css|tsx?)$/.test(x)), 'field/fieldText.ts', 'field/robotDraw.ts', 'field/routeDraw.ts', 'field/routeColors.ts', 'field/routeShapes.ts', 'field/routeLegend.ts', 'field/overlayDraw.ts', 'field/envelopeDraw.ts', 'field/targetLegend.ts', 'robot/markPlot.ts']) {
    for (const m of (f.endsWith('.css') ? readCss(f) : readFileSync(new URL(f, src), 'utf8')).matchAll(size)) {
      seen++;
      assert.ok(Number(m[1] ?? m[2]) >= 11, `${f}: ${m[0]}`);
    }
  }
  assert.ok(seen > 60, `${seen} sizes`);
  assert.match(readFileSync(new URL('field/fieldText.ts', src), 'utf8'), /LABEL_MIN_PX = 11;[\s\S]*monoFont\(opts\.small \? LABEL_MIN_PX : 12, 500\)/);
  assert.match(readFileSync(new URL('styles/brand.css', src), 'utf8'), /--t-label: 11px;/);
  // The numbers of the gauge and heading dials.
  const dials = ['GaugeDial.tsx', 'GyroWidget.tsx', 'NumberBarWidget.tsx', 'BatteryWidget.tsx'].map((f) => readFileSync(new URL(`widgets/basic/${f}`, src), 'utf8')).join('\n');
  assert.equal(dials.match(/const value(?:Max|Font) = clamp\(.*, 12, \d+\);/g)?.length, 4);
});

test('scrollToShow: a card moved with the keyboard stays in view', () => {
  assert.equal(scrollToShow(100, 300, 50, 600), 50, 'in view: no scroll');
  assert.equal(scrollToShow(100, 300, 150, 600), 100, 'above');
  assert.equal(scrollToShow(700, 900, 150, 600), 300, 'below');
  assert.equal(scrollToShow(700, 1500, 150, 600), 700, 'taller than the view: its top');
});

test('heightWithoutLane: an open message leaves the height the cards are scaled to alone', () => {
  assert.equal(heightWithoutLane(600, 0, 0), 600);
  assert.equal(heightWithoutLane(520, 80, 600), 600);
  assert.equal(heightWithoutLane(560, 41, 600), 600, 'rounding while the lane slides');
  assert.equal(heightWithoutLane(420, 80, 600), 500, 'the window got smaller meanwhile');
  assert.equal(heightWithoutLane(599, 0, 600), 599, 'no message: the real height');
});

/** A default tab's cards, as the dashboard saves them. */
const tabCards = (i) => DEFAULT_TAB_DEFS[i].columns.flatMap((c) => c.slots).map(({ slot, type, x, y, w, h }) => ({ id: slot, type, x, y, w, h }));
const minOf = (cards) => (id) => CARD_MIN[cards.find((c) => c.id === id).type] ?? { w: 1, h: 1 };
const first = (cards, cols, rows, own = () => false) =>
  showFirst(cards, cols, rows, FIRST_SLOTS.filter((s) => cards.some((c) => c.id === s)), own, minOf(cards));

test('the default tabs keep the match time, the battery, and the OpMode control in the first screen of a small window', () => {
  for (const [cols, rows] of [[11, 7], [15, 10], [17, 9], [19, 11], [20, 12]]) {
    for (const i of [0, 1, 2]) {
      const cards = tabCards(i);
      const at = first(cards, cols, rows);
      if (!at) continue; // in view already
      const all = [...at.entries()];
      assert.equal(all.length, cards.length);
      for (const [id, r] of all) {
        assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= cols, `${id} fits ${cols} columns`);
        assert.ok(r.w >= Math.min(cols, minOf(cards)(id).w) && r.h >= minOf(cards)(id).h, `${id} keeps its least size at ${cols}x${rows}`);
        if (FIRST_SLOTS.includes(id)) assert.ok(r.y + r.h <= rows, `${id} is in view at ${cols}x${rows}`);
        for (const [other, o] of all) if (other !== id) assert.ok(r.x + r.w <= o.x || o.x + o.w <= r.x || r.y + r.h <= o.y || o.y + o.h <= r.y, `${id} is clear of ${other}`);
      }
    }
  }
  assert.ok(first(tabCards(2), 17, 9), 'TeleOp at 17 x 9 cells needs it');
});

test('a tab that fits keeps its places, and a card that a person placed is never moved', () => {
  const cards = tabCards(2);
  assert.equal(first(cards, 24, 13), null);
  assert.ok(cards.every((c) => atSlotPlace(c.id, c, 64)));
  assert.equal(atSlotPlace('teleop.timer', { x: 3, y: 3, w: 4, h: 3 }, 64), false);
  assert.equal(first(cards, 17, 9, () => true), null);
});

test('a small window: after a person moved Battery, Match time stays in the first screen, below or beside it', () => {
  const cards = tabCards(2);
  for (const [cols, rows] of [[14, 4], [14, 5], [14, 6]]) {
    assert.ok(first(cards, cols, rows).get('teleop.timer'), 'the tab is reflowed');
    for (const y of [3, 8, 20]) {
      const moved = cards.map((c) => (c.id === 'teleop.battery' ? { ...c, x: 10, y, w: 4, h: 2 } : c));
      const at = first(moved, cols, rows, (id) => id === 'teleop.battery');
      const [timer, battery] = [at?.get('teleop.timer'), at?.get('teleop.battery')];
      assert.ok(timer && timer.y + timer.h <= rows, `in view at ${cols}x${rows}, Battery saved in row ${y}`);
      assert.ok(timer.y >= battery.y + battery.h || timer.y + timer.h <= battery.y || timer.x + timer.w <= battery.x, 'clear of it');
      assert.deepEqual([battery.x, battery.w, battery.h], [10, 4, 2]);
    }
  }
});
