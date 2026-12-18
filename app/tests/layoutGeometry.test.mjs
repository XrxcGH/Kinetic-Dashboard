// Unit tests for src/dashboard/layoutGeometry.ts: free spots and fitting widgets to their minimum sizes.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FIT_MIN_SCALE,
  findFreeSpot,
  fitLayout,
  fitScale,
  fitToMinSizes,
  isFree,
  layoutExtents,
  layoutWidgetCount,
  minCellsOf,
  setMinSizeResolver,
} from '../src/dashboard/layoutGeometry.ts';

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

test('fitScale: a layout that fits is never enlarged', () => {
  // 20 x 11 cells of 64 px with a 10 px gap: 1290 x 714 px
  assert.equal(fitScale({ cols: 20, rows: 11 }, { w: 1290, h: 714 }, 64, 10), 1, 'exactly the view');
  assert.equal(fitScale({ cols: 20, rows: 11 }, { w: 1900, h: 1000 }, 64, 10), 1, 'a larger view');
  assert.equal(fitScale({ cols: 0, rows: 0 }, { w: 800, h: 600 }, 64, 10), 1, 'an empty layout');
  assert.equal(fitScale({ cols: 20, rows: 11 }, { w: 0, h: 0 }, 64, 10), 1, 'a grid not measured yet');
});

test('fitScale: shrinks to the tighter side, rounded down to a thousandth', () => {
  // 1366 x 768 laptop, grid about 1100 x 590: height is the tighter side (590 / 714 = 0.8263...)
  assert.equal(fitScale({ cols: 20, rows: 11 }, { w: 1100, h: 590 }, 64, 10), 0.826);
  // width the tighter side: 1000 / 1290 = 0.7751...
  assert.equal(fitScale({ cols: 20, rows: 11 }, { w: 1000, h: 700 }, 64, 10), 0.775);
  const s = fitScale({ cols: 20, rows: 11 }, { w: 1100, h: 590 }, 64, 10);
  assert.ok((20 * 64 + 10) * s <= 1100 && (11 * 64 + 10) * s <= 590, 'the scaled layout fits the view');
});

test('fitScale: never below the floor (the grid scrolls there)', () => {
  assert.equal(FIT_MIN_SCALE, 0.75);
  assert.equal(fitScale({ cols: 20, rows: 11 }, { w: 640, h: 400 }, 64, 10), FIT_MIN_SCALE);
  assert.equal(fitScale({ cols: 20, rows: 11 }, { w: 640, h: 400 }, 64, 10, 0.5), 0.5, 'a lower floor: 0.496 is raised to it');
  assert.equal(fitScale({ cols: 20, rows: 11 }, { w: 900, h: 700 }, 64, 10, 0.5), 0.697, 'above a lower floor: the fitting scale');
});
