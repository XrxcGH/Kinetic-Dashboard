// Unit tests for the replay bar's range and zoom math (item 8 S28, plan C4): app/src/shell/replayRange.ts.
// Zoom keeps the anchor time at the same place in the window, clamps at the recording's ends and the span limits; pan
// keeps the span; follow (the live-lock) pages with the playhead; a drag gives an ordered, clamped range of at least the
// minimum width; and the time <-> x mapping round trips.  Plus the wiring in ReplayBar.tsx and the shared selection.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clampWindow,
  followWindow,
  FOLLOW_LEAD,
  fullWindow,
  getReplaySelection,
  isFullWindow,
  MIN_RANGE_MS,
  MIN_SPAN_MS,
  panBy,
  panByFraction,
  rangeFromDrag,
  setRangeEnd,
  setReplaySelection,
  spanLimits,
  spanToPercent,
  subscribeReplaySelection,
  timeToX,
  wheelZoomFactor,
  windowForRange,
  xToTime,
  zoomAt,
  ZOOM_STEP,
} from '../../src/shell/replayRange.ts';

const near = (a, b, tol = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
const D = 150000; // a synthetic 2:30 recording
/** Where `t` sits in `w`, 0 at its start and 1 at its end. */
const frac = (t, w) => (t - w.t0) / (w.t1 - w.t0);

test('the whole recording, and the span limits', () => {
  assert.deepEqual(fullWindow(D), { t0: 0, t1: D });
  assert.ok(isFullWindow(fullWindow(D), D));
  assert.ok(!isFullWindow({ t0: 0, t1: D / 2 }, D));
  assert.deepEqual(spanLimits(D), { lo: MIN_SPAN_MS, hi: D });
  assert.deepEqual(spanLimits(D, { minSpan: 2000, maxSpan: 60000 }), { lo: 2000, hi: 60000 });
  // a recording shorter than the minimum span is always whole
  assert.deepEqual(spanLimits(300), { lo: 300, hi: 300 });
  assert.deepEqual(zoomAt(fullWindow(300), 150, 0.1, 300), { t0: 0, t1: 300 });
  // bad input
  assert.deepEqual(fullWindow(NaN), { t0: 0, t1: 0 });
  assert.deepEqual(clampWindow({ t0: NaN, t1: 5 }, D), { t0: 0, t1: D });
});

test('clampWindow orders the ends, keeps the span inside the limits, and moves the window inside the recording', () => {
  assert.deepEqual(clampWindow({ t0: 20000, t1: 10000 }, D), { t0: 10000, t1: 20000 });
  assert.deepEqual(clampWindow({ t0: -5000, t1: 5000 }, D), { t0: 0, t1: 10000 });
  assert.deepEqual(clampWindow({ t0: D - 5000, t1: D + 5000 }, D), { t0: D - 10000, t1: D });
  const tiny = clampWindow({ t0: 1000, t1: 1100 }, D);
  near(tiny.t1 - tiny.t0, MIN_SPAN_MS);
  near((tiny.t0 + tiny.t1) / 2, 1050, 1e-6, 'a too short window grows around its middle');
  assert.deepEqual(clampWindow({ t0: -1e9, t1: 1e9 }, D), { t0: 0, t1: D });
});

test('zoom keeps the anchor time at the same place in the window', () => {
  const w0 = { t0: 30000, t1: 90000 };
  for (const anchor of [30000, 42000, 60000, 77777, 90000]) {
    for (const f of [0.5, 0.8, 1.25, 1.5]) {
      const w = zoomAt(w0, anchor, f, D);
      near(w.t1 - w.t0, 60000 * f, 1e-6, `span x${f}`);
      near(frac(anchor, w), frac(anchor, w0), 1e-9, `anchor ${anchor} x${f}`);
    }
  }
  // zoom in then out by the same step around the same time returns the window
  const back = zoomAt(zoomAt(w0, 50000, 1 / ZOOM_STEP, D), 50000, ZOOM_STEP, D);
  near(back.t0, w0.t0);
  near(back.t1, w0.t1);
});

test('zoom clamps at the span limits and the recording ends', () => {
  // in to the minimum span, never past it; the anchor still stays put
  let w = fullWindow(D);
  for (let i = 0; i < 40; i++) w = zoomAt(w, 12345, 0.5, D);
  near(w.t1 - w.t0, MIN_SPAN_MS);
  assert.ok(w.t0 <= 12345 && w.t1 >= 12345);
  near(frac(12345, w), 12345 / D, 1e-9, 'the anchor kept its place all the way in');
  // out to the whole recording, never past it
  for (let i = 0; i < 40; i++) w = zoomAt(w, 12345, 2, D);
  assert.deepEqual(w, fullWindow(D));
  // limits passed in
  const lim = { minSpan: 5000, maxSpan: 40000 };
  near(zoomAt({ t0: 0, t1: 10000 }, 5000, 0.01, D, lim).t1 - zoomAt({ t0: 0, t1: 10000 }, 5000, 0.01, D, lim).t0, 5000);
  const out = zoomAt({ t0: 50000, t1: 60000 }, 55000, 100, D, lim);
  near(out.t1 - out.t0, 40000);
  // zooming out near an end is stopped by it: the window stays inside the recording
  const edge = zoomAt({ t0: 1000, t1: 11000 }, 2000, 4, D);
  assert.equal(edge.t0, 0);
  near(edge.t1, 40000);
  const edge2 = zoomAt({ t0: D - 11000, t1: D - 1000 }, D - 2000, 4, D);
  assert.equal(edge2.t1, D);
  near(edge2.t0, D - 40000);
  // an anchor outside the window is treated as its nearest edge
  const outside = zoomAt({ t0: 30000, t1: 90000 }, 0, 0.5, D);
  assert.equal(outside.t0, 30000);
});

test('the wheel zoom factor: down zooms out, up zooms in, line and page deltas scale, one event is capped', () => {
  assert.equal(wheelZoomFactor(0), 1);
  assert.ok(wheelZoomFactor(100) > 1);
  assert.ok(wheelZoomFactor(-100) < 1);
  near(wheelZoomFactor(100) * wheelZoomFactor(-100), 1, 1e-12, 'up and down undo each other');
  near(wheelZoomFactor(3, 1), wheelZoomFactor(48, 0), 1e-12, 'three lines are 48 px');
  assert.equal(wheelZoomFactor(1e6), ZOOM_STEP);
  assert.equal(wheelZoomFactor(-1e6), 1 / ZOOM_STEP);
  assert.equal(wheelZoomFactor(NaN), 1);
});

test('pan keeps the span and stops at the ends', () => {
  const w = { t0: 30000, t1: 40000 };
  assert.deepEqual(panBy(w, 5000, D), { t0: 35000, t1: 45000 });
  assert.deepEqual(panBy(w, -1e9, D), { t0: 0, t1: 10000 });
  assert.deepEqual(panBy(w, 1e9, D), { t0: D - 10000, t1: D });
  assert.deepEqual(panByFraction(w, 0.25, D), { t0: 32500, t1: 42500 });
  assert.deepEqual(panByFraction(w, -0.5, D), { t0: 25000, t1: 35000 });
  assert.deepEqual(panBy(fullWindow(D), 5000, D), fullWindow(D), 'the whole recording does not pan');
});

test('follow (the live-lock) keeps the window while the playhead is inside, and pages when it leaves', () => {
  const w = { t0: 30000, t1: 40000 };
  assert.deepEqual(followWindow(w, 35000, D), w);
  // past the right edge margin: the playhead goes FOLLOW_LEAD into the window, span kept
  const paged = followWindow(w, 39900, D);
  near(paged.t1 - paged.t0, 10000);
  near(frac(39900, paged), FOLLOW_LEAD);
  // a seek before the window pages back
  const back = followWindow(w, 5000, D);
  near(frac(5000, back), FOLLOW_LEAD);
  // at the end of the recording (a growing live recording's "now"), the window is pinned to the end
  const end = followWindow(w, D, D);
  assert.deepEqual(end, { t0: D - 10000, t1: D });
  assert.deepEqual(followWindow(end, D, D), end, 'stays pinned');
  // at the start, the playhead inside the left margin does not move a window already at 0
  assert.deepEqual(followWindow({ t0: 0, t1: 10000 }, 100, D), { t0: 0, t1: 10000 });
  // the whole recording never moves
  assert.deepEqual(followWindow(fullWindow(D), 1234, D), fullWindow(D));
  // following a playing playhead in steps never loses it
  let v = { t0: 0, t1: 8000 };
  for (let t = 0; t <= D; t += 100) {
    v = followWindow(v, t, D);
    assert.ok(t >= v.t0 && t <= v.t1, `playhead ${t} in view`);
    near(v.t1 - v.t0, 8000);
  }
});

test('a drag gives an ordered, clamped range of at least the minimum width', () => {
  assert.deepEqual(rangeFromDrag(20000, 10000, D), { start: 10000, end: 20000 });
  assert.deepEqual(rangeFromDrag(10000, 20000, D), { start: 10000, end: 20000 });
  assert.deepEqual(rangeFromDrag(-500, 3000, D), { start: 0, end: 3000 });
  assert.deepEqual(rangeFromDrag(D - 3000, D + 999, D), { start: D - 3000, end: D });
  // a short drag widens around its middle
  const short = rangeFromDrag(5000, 5020, D);
  near(short.end - short.start, MIN_RANGE_MS);
  near((short.start + short.end) / 2, 5010);
  // ...and stays inside the recording at the ends
  assert.deepEqual(rangeFromDrag(0, 10, D), { start: 0, end: MIN_RANGE_MS });
  assert.deepEqual(rangeFromDrag(D, D - 10, D), { start: D - MIN_RANGE_MS, end: D });
  assert.deepEqual(rangeFromDrag(5000, 5000, D, 1000), { start: 4500, end: 5500 });
  // nothing to select
  assert.equal(rangeFromDrag(NaN, 5, D), null);
  assert.equal(rangeFromDrag(0, 50, 50), null, 'a recording shorter than the minimum range');
  assert.equal(rangeFromDrag(0, 5, 0), null);
});

test('the range ends set from the keyboard', () => {
  let r = setRangeEnd(null, 'start', 10000, D);
  assert.deepEqual(r, { start: 10000, end: 10000 + MIN_RANGE_MS });
  r = setRangeEnd(r, 'end', 25000, D);
  assert.deepEqual(r, { start: 10000, end: 25000 });
  r = setRangeEnd(r, 'start', 12000, D);
  assert.deepEqual(r, { start: 12000, end: 25000 });
  // a start past the end starts a new minimum range
  assert.deepEqual(setRangeEnd({ start: 1000, end: 2000 }, 'start', 5000, D), { start: 5000, end: 5000 + MIN_RANGE_MS });
  // an end before the start ends a new minimum range
  assert.deepEqual(setRangeEnd({ start: 8000, end: 9000 }, 'end', 3000, D), { start: 3000 - MIN_RANGE_MS, end: 3000 });
  // a zoom to the range shows it with a little room
  const w = windowForRange({ start: 10000, end: 20000 }, D);
  assert.ok(w.t0 < 10000 && w.t1 > 20000 && w.t1 - w.t0 < 12000);
});

test('time <-> x round trip, clamping, and the percent spans the bar draws', () => {
  const w = { t0: 20000, t1: 50000 };
  for (const t of [20000, 21234.5, 35000, 49999, 50000]) near(xToTime(timeToX(t, w, 640), w, 640), t, 1e-6, `t ${t}`);
  for (const x of [0, 1, 123.4, 320, 640]) near(timeToX(xToTime(x, w, 640), w, 640), x, 1e-6, `x ${x}`);
  near(timeToX(20000, w, 640), 0);
  near(timeToX(50000, w, 640), 640);
  assert.equal(xToTime(-50, w, 640), 20000, 'clamped at the start');
  assert.equal(xToTime(9999, w, 640), 50000, 'clamped at the end');
  assert.equal(xToTime(10, w, 0), 20000, 'no width');
  // spans: inside, clipped at either side, and off the window
  assert.deepEqual(spanToPercent(26000, 32000, w), { left: 20, width: 20 });
  assert.deepEqual(spanToPercent(0, 26000, w), { left: 0, width: 20 });
  assert.deepEqual(spanToPercent(44000, 99000, w), { left: 80, width: 20 });
  assert.deepEqual(spanToPercent(0, 10000, w), null);
  assert.deepEqual(spanToPercent(60000, 70000, w), null);
  assert.deepEqual(spanToPercent(0, D, fullWindow(D)), { left: 0, width: 100 });
});

test('phase bands stay lined up when zoomed: a band edge maps to the same time it marks', () => {
  // synthetic practice phases (seconds), as robot/events.ts phaseBands gives them
  const bands = [
    { start: 3, end: 33 },
    { start: 33, end: 41 },
    { start: 41, end: 161 },
  ];
  const w = zoomAt(fullWindow(170000), 37000, 0.1, 170000);
  for (const b of bands) {
    const box = spanToPercent(b.start * 1000, b.end * 1000, w);
    if (!box) continue;
    if (b.start * 1000 >= w.t0) near(xToTime((box.left / 100) * 800, w, 800), b.start * 1000, 1e-6, 'start edge');
    if (b.end * 1000 <= w.t1) near(xToTime(((box.left + box.width) / 100) * 800, w, 800), b.end * 1000, 1e-6, 'end edge');
  }
});

test('the shared selection notifies on changes only, and clears', () => {
  let calls = 0;
  const off = subscribeReplaySelection(() => calls++);
  setReplaySelection({ view: { t0: 0, t1: 1000 }, range: null, durationMs: 1000 });
  assert.equal(calls, 1);
  setReplaySelection({ view: { t0: 0, t1: 1000 }, range: null, durationMs: 1000 });
  assert.equal(calls, 1, 'the same selection does not notify');
  setReplaySelection({ view: { t0: 0, t1: 1000 }, range: { start: 100, end: 400 }, durationMs: 1000 });
  assert.equal(calls, 2);
  assert.deepEqual(getReplaySelection().range, { start: 100, end: 400 });
  setReplaySelection(null);
  assert.equal(calls, 3);
  assert.equal(getReplaySelection(), null);
  off();
  setReplaySelection({ view: { t0: 0, t1: 1000 }, range: null, durationMs: 1000 });
  assert.equal(calls, 3, 'unsubscribed');
  setReplaySelection(null);
});

test('ReplayBar wiring: one timeline, keys added and not changed, the range exposed, no animated zoom', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = (f) => fs.readFileSync(path.join(here, '..', '..', 'src', f), 'utf8');
  const bar = src('shell/ReplayBar.tsx');
  assert.match(bar, /from '\.\/replayRange\.ts'/);
  assert.match(bar, /export function useReplayRange\(\)/);
  assert.match(bar, /setReplaySelection\(null\)/, 'the selection clears when the replay ends');
  // the existing keys are kept: Space for play / pause, the scrubber's own keys, and its commit on key up
  assert.match(bar, /e\.code !== 'Space'/);
  assert.match(bar, /onKeyUp=\{commit\}/);
  assert.match(bar, /aria-label="Replay position"/);
  for (const k of ["case '+'", "case '-'", "case '0'", "case '['", "case ']'", "case 'Escape'"]) assert.ok(bar.includes(k), k);
  for (const k of ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', "'Home'", "'End'"]) assert.ok(!bar.includes(k), `no handler for ${k}`);
  // the wheel listener is not passive, so it can stop the page from zooming
  assert.match(bar, /addEventListener\('wheel', onWheel, \{ passive: false \}\)/);
  // the phase bands follow the visible window
  assert.match(bar, /<PhaseStrip bands=\{bands\} view=\{shown\} \/>/);
  // no animated zoom: nothing in the bar's CSS transitions or animates a position or width
  const css = src('shell/replayBar.css');
  assert.doesNotMatch(css, /transition:[^;]*(left|width|transform)/);
  assert.doesNotMatch(css, /@keyframes/);
  // the range shows its start, end, and length as text
  assert.match(bar, /Range <span className="mono">\{formatDuration\(range\.start, true\)\}<\/span> to/);
});
