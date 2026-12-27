// TimeChart's window edge (src/widgets/basic/chartScale.ts, windowStart): a line that started before the visible
// window enters at the plot's left edge, at its value there (linear between the last sample before the window and the
// first one inside), so nothing is drawn left of the plot under the y labels, and a sample far before the window no
// longer leaves a gap at the left edge.  Guide labels keep off the lines as drawn: of the right and left ends, one the
// data does not cross is used, and with both crossed the label is left out.
// TimeChart is bundled with esbuild into a fresh OS temp folder with tiny stand-ins for React's hooks, the theme, and
// the widget environment (as in timeChartMarks.test.mjs), and drawn on a recording fake canvas.  Nothing is written
// inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const REACT_STUB = `
const effects = [];
export function useRef(v) { return { current: v }; }
export function useEffect(fn) { effects.push(fn); }
export function useSyncExternalStore(sub, get) { return get(); }
export function __flushEffects() { while (effects.length) effects.shift()(); }
export function jsx(type, props) { if (type === 'canvas' && props && props.ref) props.ref.current = globalThis.__canvas; return { type, props }; }
export const jsxs = jsx;
export const Fragment = 'fragment';
export default { useRef, useEffect, useSyncExternalStore };
`;
const LINE = '#111111';
const THEME_STUB = `export const SERIES_COLORS = ['${LINE}', '#222222']; export function useTheme(sel) { return sel({ theme: 'ink' }); }`;
const ENV_STUB = `export const normalizeGraphPeriod = (x) => x; export const useDefaultGraphPeriod = () => 0; export const useDefaultUpdatePeriod = () => 0; export const useWidgetEnv = () => ({});`;

const TOKENS = {
  '--muted': '#999999',
  '--bg-2': '#101010',
  '--panel-2': '#202020',
  '--accent': '#a0a0ff',
  '--radius-sm': '8px',
  '--border': '#303030',
  '--border-strong': '#404040',
  '--text': '#f0f0f0',
  '--font-mono': 'monospace',
  '--grid-line-strong': '#282828',
  '--overlay': 'rgba(0,0,0,0.4)',
  '--warn': '#ffb81c',
  '--stop': '#f08e77',
};

let M;
let tmp;
let rafFn = null;

/** A fake 2D context that records every call and property set. */
function fakeCanvas() {
  const log = [];
  const state = {};
  const ctx = new Proxy(state, {
    get(t, k) {
      if (k === 'measureText') return (s) => ({ width: String(s).length * 6.5 });
      if (k in t) return t[k];
      return (...args) => {
        log.push([k, ...args.map((a) => (typeof a === 'number' ? Math.round(a * 1000) / 1000 : a))]);
      };
    },
    set(t, k, v) {
      t[k] = v;
      log.push(['=' + String(k), v]);
      return true;
    },
  });
  return { canvas: { width: 0, height: 0, getContext: () => ctx }, log };
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-timechart-edge-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { TimeChart } from ${src('src/widgets/basic/TimeChart.tsx')};`,
        `export { windowStart, wholeRange } from ${src('src/widgets/basic/chartScale.ts')};`,
        `export { pushSample, clearHistory, endValues } from ${src('src/robot/history.ts')};`,
        `export { __flushEffects } from 'react';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'timechart-edge.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'stand-ins',
        setup(b) {
          b.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, () => ({ path: 'react', namespace: 'stub' }));
          b.onResolve({ filter: /lib[\\/]theme$/ }, () => ({ path: 'theme', namespace: 'stub' }));
          b.onResolve({ filter: /dashboard[\\/]widgetEnv$/ }, () => ({ path: 'env', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({
            contents: a.path === 'react' ? REACT_STUB : a.path === 'theme' ? THEME_STUB : ENV_STUB,
            loader: 'js',
          }));
        },
      },
    ],
  });
  globalThis.window ??= globalThis;
  globalThis.devicePixelRatio = 1;
  globalThis.document ??= { documentElement: {} };
  globalThis.getComputedStyle = () => ({ getPropertyValue: (n) => TOKENS[n] ?? '' });
  globalThis.requestAnimationFrame = (fn) => {
    rafFn = fn;
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {};
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** Fresh history: `points` is [t, v][] for topic E/value; every chart's "now" is the last time. */
function samples(points) {
  M.clearHistory();
  for (const [t, v] of points) M.pushSample('E/value', t, v);
}

/** Draws one frame (400x200, a 10 s window) and returns the canvas call log. */
function draw(props = {}) {
  const { canvas, log } = fakeCanvas();
  globalThis.__canvas = canvas;
  M.TimeChart({ series: [{ topic: 'E/value' }], width: 400, height: 200, windowSec: 10, ...props });
  M.__flushEffects();
  assert.ok(rafFn, 'the chart asked for a frame');
  const fn = rafFn;
  rafFn = null;
  fn(1000);
  return log;
}

/** The points of the data line's path (the stroke drawn in the series color), as [x, y]. */
function linePoints(log) {
  let pts = [];
  let color = null;
  const lines = [];
  for (const c of log) {
    if (c[0] === '=strokeStyle') color = c[1];
    else if (c[0] === 'beginPath') pts = [];
    else if (c[0] === 'moveTo' || c[0] === 'lineTo') pts.push([c[1], c[2]]);
    else if (c[0] === 'stroke' && color === LINE) lines.push(pts);
  }
  assert.equal(lines.length, 1, 'one data line was stroked');
  return lines[0];
}

/** The plot's left edge: the y labels are right-aligned 7 px left of it. */
function plotLeft(log) {
  const xs = log.filter((c) => c[0] === 'fillText' && /^-?[\d.,]+$/.test(c[1])).map((c) => c[2]);
  assert.ok(xs.length > 0, 'the chart has y labels');
  return Math.max(...xs) + 7;
}

test('windowStart: the first sample inside the window, and the value at its left edge', () => {
  const t = [80, 92, 95, 100];
  const v = [0, 12, 3, 9];
  assert.deepEqual(M.windowStart(t, v, 90, 4), { first: 1, edge: 10 }, 'linear from 0 at 80 s to 12 at 92 s');
  assert.deepEqual(M.windowStart(t, v, 92, 4), { first: 1, edge: null }, 'a sample right at the edge is drawn itself');
  assert.deepEqual(M.windowStart(t, v, 70, 4), { first: 0, edge: null }, 'no sample before the window');
  assert.deepEqual(M.windowStart(t, v, 101, 4), { first: 4, edge: null }, 'every sample before the window: no line');
  assert.deepEqual(M.windowStart(t, v, 96, 2), { first: 2, edge: null }, 'paused before the window has a sample: nothing to draw');
  assert.deepEqual(M.windowStart(t, v, 93, 3), { first: 2, edge: 12 + (3 - 12) / 3 }, 'paused: the edge still comes from the samples up to the pause');
});

test('labelEnds: a low chart has a label at the bottom and at the top, inside the plot', () => {
  for (const [lo, hi] of [[0, 21.6], [0, 24], [0, 36], [0, 5.4], [0, 130], [0, 0.7], [0, 1]]) {
    const [a, b] = M.wholeRange(lo, hi, 75);
    assert.ok(a === 0 && b >= hi && b <= hi * 3, `${lo} to ${hi}: ${a} to ${b}`);
    assert.deepEqual(M.wholeRange(a, b, 75), [a, b], 'whole already');
  }
  samples([[90, 19], [95, 22], [100, 20]]);
  const labels = (log) => log.filter((c) => c[0] === 'fillText' && /^[\d.]+$/.test(c[1])).map((c) => [c[1], c[3]]);
  // the Loop time card's chart: 96 px high, so a plot from 1 to 76
  assert.deepEqual(labels(draw({ height: 96, yMin: 0, labelEnds: true })), [['0', 71], ['20', 38.5], ['40', 6]]);
  assert.ok(!labels(draw({ height: 96, yMin: 0 })).some(([t]) => t === '0'), 'without it, nothing says where the bottom is');
});

test('a flat line at a y label is drawn only inside the plot, from its left edge', () => {
  // one sample long before the window, then the same value inside it: the y axis has a label at 10
  samples([[50, 10], [92, 10], [96, 10], [100, 10]]);
  const log = draw({ yMin: 0, yMax: 20 });
  const left = plotLeft(log);
  assert.ok(log.some((c) => c[0] === 'fillText' && c[1] === '10'), 'a y label at the line height');
  const pts = linePoints(log);
  assert.ok(pts.every(([x]) => x >= Math.floor(left)), `no point left of the plot (left ${left}): ${JSON.stringify(pts)}`);
  assert.ok(Math.abs(pts[0][0] - left) <= 1, 'the line starts at the left edge');
});

test('a line between two samples enters at its value at the left edge', () => {
  samples([[89.8, 0], [90.25, 10], [100, 10]]);
  const log = draw({ yMin: 0, yMax: 20 });
  const left = plotLeft(log);
  const pts = linePoints(log);
  assert.ok(Math.abs(pts[0][0] - left) <= 1, `the line starts at the left edge (${pts[0][0]} vs ${left})`);
  // its value there: 0 + 10 * 0.2 / 0.45 = 4.44
  assert.ok(Math.abs(pts[0][1] - yOf(40 / 9)) < 0.5, `entered at the interpolated value (${pts[0][1]} vs ${yOf(40 / 9)})`);
});

/** The y of value v on a 0 to 20 axis (the plot runs from y 1 to y 180). */
const yOf = (v) => 1 + (1 - v / 20) * 179;
const AXIS = { yMin: 0, yMax: 20 };
const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1.01, `${what}: ${a}, expected ${b}`);

/** The separate runs of the data line, each a list of [x, y]. */
function runs(log) {
  const out = [];
  let color = null;
  let path = [];
  for (const c of log) {
    if (c[0] === '=strokeStyle') color = c[1];
    else if (c[0] === 'beginPath') path = [];
    else if (c[0] === 'moveTo') path.push([[c[1], c[2]]]);
    else if (c[0] === 'lineTo') path.at(-1)?.push([c[1], c[2]]);
    else if (c[0] === 'stroke' && color === LINE) out.push(...path);
  }
  return out;
}

test('a value held for a long time is level, and its change is a step', () => {
  samples([[82, 4], [97, 16], [97.02, 16]]);
  M.pushSample('E/other', 100, 1);
  const log = draw(AXIS);
  const left = plotLeft(log);
  const xOf = (t) => left + ((t - 90) / 10) * (399 - left);
  const pts = linePoints(log);
  near(pts[0][0], left, 'it starts at the left edge');
  near(pts[0][1], yOf(4), 'at the held value');
  for (let i = 1; i < pts.length; i++) {
    assert.ok(Math.abs(pts[i][0] - pts[i - 1][0]) <= 1 || pts[i][1] === pts[i - 1][1], `no ramp: ${JSON.stringify(pts)}`);
  }
  const up = pts.findIndex((p) => Math.abs(p[1] - yOf(16)) < 1);
  near(pts[up][0], xOf(97), 'the step is at the change');
  near(pts.at(-1)[0], 399, 'the last value is held to now');
});

test('a steady value is drawn across the whole plot, with its own axis', () => {
  samples([[50, 12.9]]);
  M.pushSample('E/other', 100, 1);
  const log = draw();
  const pts = linePoints(log);
  near(pts[0][0], plotLeft(log), 'from the left edge');
  near(pts.at(-1)[0], 399, 'to now');
  assert.ok(pts.every((p) => p[1] === pts[0][1]), 'level');
  const labels = log.filter((c) => c[0] === 'fillText').map((c) => Number(c[1])).filter(Number.isFinite);
  assert.ok(Math.min(...labels) > 11 && Math.max(...labels) < 15, `the axis is around 12.9: ${labels}`);
});

test('samples of a moving signal are joined by straight lines, from 100 to 4 a second', () => {
  for (const dt of [0.01, 0.05, 0.1, 0.25]) {
    samples(Array.from({ length: Math.round(10 / dt) + 1 }, (_, i) => [90 + i * dt, i * dt * 2]));
    const pts = linePoints(draw(AXIS));
    const level = pts.filter((p, i) => i > 0 && p[0] - pts[i - 1][0] > 1.5 && p[1] === pts[i - 1][1]);
    assert.equal(level.length, 0, `no staircase at ${dt} s`);
  }
});

test('a lost link ends the line where the robot was last heard, and it starts again after', () => {
  samples([[80, 10]]);
  M.pushSample('E/other', 94, 1);
  M.endValues();
  M.endValues();
  M.pushSample('E/value', 98, 10);
  M.pushSample('E/other', 100, 1);
  const log = draw(AXIS);
  const left = plotLeft(log);
  const xOf = (t) => left + ((t - 90) / 10) * (399 - left);
  const r = runs(log);
  assert.equal(r.length, 2);
  near(r[0][0][0], left, 'held into the window');
  near(r[0].at(-1)[0], xOf(94), 'to the moment of loss');
  near(r[1][0][0], xOf(98), 'then from the first value after it');
  near(r[1].at(-1)[0], 399, 'to now');
  // a stepped line does the same, and a loss before the window leaves no line there
  assert.equal(runs(draw({ ...AXIS, series: [{ topic: 'E/value', stepped: true }] })).length, 2);
  near(runs(draw({ ...AXIS, windowSec: 5 }))[0][0][0], left + (3 / 5) * (399 - left), 'nothing before the first value after the loss');
});

test('a removed topic is not held to now, and a frozen graph holds only to its own right edge', () => {
  samples([[92, 10]]);
  M.pushSample('E/other', 95, 1);
  M.endValues(['E/value']);
  M.pushSample('E/other', 100, 1);
  const log = draw(AXIS);
  const left = plotLeft(log);
  near(linePoints(log).at(-1)[0], left + 0.5 * (399 - left), 'it ends when the topic went away');
});

test('the laptop\'s own series is measured, not held', () => {
  M.clearHistory();
  M.pushSample('E/other', 100, 1);
  for (const t of [92, 94, 96]) M.pushSample('E/value', t, t - 90, false);
  const pts = linePoints(draw(AXIS));
  assert.equal(pts.length, 3, 'its three samples and nothing else');
});

test('a 10 minute window of loop-rate samples still draws in a few points per column', () => {
  samples(Array.from({ length: 29000 }, (_, i) => [i * 0.02, 10 + 5 * Math.sin(i / 50)]));
  assert.ok(linePoints(draw({ ...AXIS, windowSec: 600 })).length <= 2 * 400);
});

test('the y range follows the values drawn, not the hidden sample before the window', () => {
  samples([[89.99, 1000], [90.45, 10], [95, 12], [100, 11]]);
  const labels = draw().filter((c) => c[0] === 'fillText').map((c) => Number(String(c[1]).replace(/,/g, ''))).filter(Number.isFinite);
  // the edge value is 1000 - 990 * 0.01 / 0.46, about 978
  assert.ok(Math.max(...labels) <= 1050, `the axis stops near the edge value: ${labels.join(', ')}`);
  samples([[50, 1000], [89, 10], [95, 12], [100, 11]]);
  const later = draw().filter((c) => c[0] === 'fillText').map((c) => Number(String(c[1]).replace(/,/g, ''))).filter(Number.isFinite);
  assert.ok(Math.max(...later) < 100, `a value that ended before the window does not count: ${later.join(', ')}`);
});

test('a guide label moves to the end of the guide the data line does not cross', () => {
  // a ramp from 0 to 20: it crosses a guide at 19 near the right end, and one at 1 near the left end
  samples(Array.from({ length: 101 }, (_, i) => [90 + i * 0.1, i * 0.2]));
  const at = (log, label) => log.find((c) => c[0] === 'fillText' && c[1] === label)?.[2];
  const high = draw({ guides: [{ value: 19, label: 'high guide' }] });
  const low = draw({ guides: [{ value: 1, label: 'low guide' }] });
  const left = plotLeft(high);
  assert.ok(at(high, 'high guide') < left + 20, 'the ramp crosses the right end: the label is at the left end');
  assert.ok(at(low, 'low guide') > 250, 'the ramp crosses the left end: the label stays at the right end');
  // a flat line through both ends: the label is left out, so its box never hides the data (1.9.13); the line stays
  samples([[90, 10], [95, 10], [100, 10]]);
  assert.equal(at(draw({ guides: [{ value: 10, label: 'on the line' }] }), 'on the line'), undefined);
});
