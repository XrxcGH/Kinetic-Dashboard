// TimeChart's window edge (src/widgets/basic/TimeChart.tsx, windowStart): a line that started before the visible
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
        `export { TimeChart, windowStart } from ${src('src/widgets/basic/TimeChart.tsx')};`,
        `export { pushSample, clearHistory } from ${src('src/robot/history.ts')};`,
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

test('a sample far before the window no longer leaves a gap at the left edge', () => {
  // the last sample before the window is 40 s before it: its column was left of the canvas and was dropped
  samples([[50, 0], [95, 10], [100, 10]]);
  const log = draw({ yMin: 0, yMax: 20 });
  const left = plotLeft(log);
  const pts = linePoints(log);
  assert.ok(Math.abs(pts[0][0] - left) <= 1, `the line starts at the left edge (${pts[0][0]} vs ${left})`);
  // its value there: 0 + 10 * (90 - 50) / (95 - 50) = 8.89 on a 0..20 axis from y 1 to y 180
  const yOf = (v) => 1 + (1 - v / 20) * 179;
  assert.ok(Math.abs(pts[0][1] - yOf(80 / 9)) < 0.5, `entered at the interpolated value (${pts[0][1]} vs ${yOf(80 / 9)})`);
});

test('the y range follows the values drawn, not the hidden sample before the window', () => {
  samples([[50, 1000], [90.5, 10], [95, 12], [100, 11]]);
  const labels = draw().filter((c) => c[0] === 'fillText').map((c) => Number(String(c[1]).replace(/,/g, ''))).filter(Number.isFinite);
  // the edge value is 10 + (1000 - 10) * 0.5 / 40.5, about 22: the axis stays near the data, far below 1000
  assert.ok(Math.max(...labels) < 100, `the axis is not stretched to 1000: ${labels.join(', ')}`);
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
  // a flat line through both ends: the label is left out, so its box never hides the data (1.9.13, L65); the line stays
  samples([[90, 10], [95, 10], [100, 10]]);
  assert.equal(at(draw({ guides: [{ value: 10, label: 'on the line' }] }), 'on the line'), undefined);
});
