// The two uPlot charts as they are drawn: the recording plot (src/pages/logs/RecordingPlot.tsx) holds a value level
// until the next one, as the live graphs do, and the tuners' graph (src/tuning/ResponseGraph.tsx) names each time tick
// once.  Both are bundled with esbuild with stand-ins for React's hooks and uPlot; the uPlot stand-in keeps the options,
// and the paths are drawn on a recording Path2D.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { APP } from './fix19/bundle.mjs';

const REACT_STUB = `
const effects = [];
const el = { clientWidth: 800, clientHeight: 300 };
export function useRef(v) { return { current: v === null ? el : v }; }
export function useEffect(fn) { effects.push(fn); }
export const useLayoutEffect = () => {};
export function useMemo(fn) { return fn(); }
export function useCallback(fn) { return fn; }
export function useId() { return 'id'; }
export function useState(v) { return [typeof v === 'function' ? v() : v, () => {}]; }
export function useSyncExternalStore(sub, get) { return get(); }
export function useDebugValue() {}
export function createContext(v) { return { v }; }
export function useContext(c) { return c.v; }
export function forwardRef(f) { return f; }
export function memo(f) { return f; }
export function lazy(f) { return f; }
export class Component {}
export function __mount() { globalThis.__plot = null; while (effects.length && !globalThis.__plot) effects.shift()(); effects.length = 0; }
export function jsx(type, props) { return { type, props }; }
export const jsxs = jsx;
export const Fragment = 'fragment';
export default { useRef, useEffect, useLayoutEffect, useMemo, useCallback, useState, useSyncExternalStore, useDebugValue, createContext, useContext, forwardRef, memo, lazy, Component };
`;
const UPLOT_STUB = `
export default class uPlot {
  constructor(opts, data) { this.opts = opts; this.data = data; this.series = opts.series; this.width = opts.width; this.root = { querySelector: () => null }; this.scales = { x: {} }; globalThis.__plot = this; }
  setSize() {} setScale() {} redraw() {} destroy() {}
  static rangeNum(lo, hi) { return [lo, hi]; }
  static paths = { stepped: () => () => null };
}
`;

let M;
let tmp;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-uplot-charts-'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: `export { RecordingPlot } from './src/pages/logs/RecordingPlot.tsx';
export { ResponseGraph } from './src/tuning/ResponseGraph.tsx';
export { ScatterFit } from './src/tuning/ScatterFit.tsx';
export { LiveGraph } from './src/pages/drivetuning/LiveGraph.tsx';
export { __mount } from 'react';`,
      resolveDir: APP,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'text' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false' },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'stand-ins',
        setup(b) {
          b.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, () => ({ path: 'react', namespace: 'stub' }));
          b.onResolve({ filter: /^uplot$/ }, () => ({ path: 'uplot', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: a.path === 'react' ? REACT_STUB : UPLOT_STUB, loader: 'js' }));
        },
      },
    ],
  });
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.localStorage ??= { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.addEventListener ??= () => {};
  globalThis.document ??= {
    documentElement: { style: { setProperty() {} }, dataset: {}, getAttribute: () => null },
    createElement: () => ({ getContext: () => null }),
    addEventListener() {},
  };
  globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => '' });
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
  globalThis.Path2D = class {
    pts = [];
    moveTo(x, y) {
      this.pts.push(['M', x, y]);
    }
    lineTo(x, y) {
      this.pts.push(['L', x, y]);
    }
  };
  M = createRequire(import.meta.url)(out);
});
after(() => tmp && fs.rmSync(tmp, { recursive: true, force: true }));

/** Mounts a chart and returns the options it gave uPlot. */
function plotOf(component, props) {
  component(props);
  M.__mount();
  return globalThis.__plot;
}

// ------------------------------------------------------------------------------------------------ recording plot

const times = [0, 0.1, 5, 5.1];
const columns = [[1, 1, 3, 3]];
const hold = [{ until: 9, ends: [] }];
/** 10 px a second and 10 px a unit. */
const px = (v) => v * 10;
const drawnBy = (u, i0 = 0, i1 = u.data[0].length - 1) => {
  assert.equal(typeof u.series[1].paths, 'function', 'the plot draws its own line');
  return u.series[1].paths({ data: u.data, series: u.series, valToPos: px }, 1, i0, i1).stroke.pts;
};

test('the recording plot draws a value level until the next one, then a step, and to the end of the recording', () => {
  const u = plotOf(M.RecordingPlot, { times, columns, names: ['A'], hold });
  assert.deepEqual(drawnBy(u), [['M', 0, 10], ['L', 1, 10], ['L', 50, 10], ['L', 50, 10], ['L', 50, 30], ['L', 50, 30], ['L', 51, 30], ['L', 90, 30]]);
  // the samples uPlot gets (its legend reads them) are the recorded ones
  assert.equal(u.data[0], times);
  assert.equal(u.data[1], columns[0]);
});

test('the recording plot shows the whole recording, keeps a zoom, and keeps a held value in view', () => {
  const u = plotOf(M.RecordingPlot, { times, columns, names: ['A'], hold });
  const { x, y } = u.opts.scales;
  assert.deepEqual(x.range(u, 0, 5.1), [0, 9]);
  assert.deepEqual(x.range(u, 2, 5.05), [2, 5.05]);
  assert.deepEqual(y.range(u, 3, 3), [1, 3], 'the 1 held from 0.1 s to 5 s enters the window at its left edge');
  assert.deepEqual(x.range(u, 6, 8), [6, 8]);
  assert.deepEqual(y.range(u, null, null), [3, 3]);
  const one = plotOf(M.RecordingPlot, { times: [2], columns: [[7]], names: ['A'], hold });
  assert.deepEqual(one.opts.scales.x.range(one, 1.8, 2.2), [2, 9], 'a value sent once stands to the end');
});

test('without a rule the recording plot joins the samples straight', () => {
  const u = plotOf(M.RecordingPlot, { times, columns, names: ['A'], hold: [null] });
  assert.equal(u.series[1].paths, undefined);
  assert.deepEqual(u.opts.scales.x.range(u, 0, 5.1), [0, 5.1]);
});

// ------------------------------------------------------------------------------------------------ tuners' graph

test('the tuners’ graph names every time tick once, with a space before the unit, at every window', () => {
  for (const windowSec of [1, 3, 5, 10, 30, 60, 120, 300]) {
    const u = plotOf(M.ResponseGraph, { setpointTopic: 'S', measTopic: 'M', windowSec });
    const axis = u.opts.axes[0];
    const at = axis.splits(u, 0, -windowSec, 0, 1, 50);
    const labels = axis.values(u, at);
    assert.equal(new Set(labels).size, labels.length, `${windowSec} s: ${labels.join(', ')}`);
    assert.ok(labels.length >= 2 && labels.length <= 9, `${windowSec} s: ${labels.length} labels`);
    assert.equal(labels.at(-1), 'Now');
    for (const [i, l] of labels.slice(0, -1).entries()) {
      const m = /^-([\d.]+) (s|min)$/.exec(l);
      assert.ok(m, l);
      assert.ok(Math.abs(Number(m[1]) * (m[2] === 'min' ? 60 : 1) + at[i]) < 1e-6, `${l} stands at ${at[i]}`);
    }
  }
});

test('Model check: the plot stops at missing data; other recording plots join samples taken at other times', () => {
  const gap = { times: [0, 1, 2], columns: [[1, null, 3]], names: ['A'] };
  assert.equal(plotOf(M.RecordingPlot, { ...gap, breakAtNulls: true }).series[1].spanGaps, false);
  assert.equal(plotOf(M.RecordingPlot, gap).series[1].spanGaps, true);
  assert.match(fs.readFileSync(path.join(APP, 'src/pages/logs/ModelCheck.tsx'), 'utf8'), /<RecordingPlot [^>]*breakAtNulls \/>/);
});

// ------------------------------------------------------------------------------------------------ very small values

test('no two value labels of a plot read the same, however small the values are, and the usual ones stay as they were', () => {
  const plots = {
    recording: plotOf(M.RecordingPlot, { times, columns, names: ['A'] }).opts.axes[1],
    tuner: plotOf(M.ResponseGraph, { setpointTopic: 'S', measTopic: 'M', windowSec: 5 }).opts.axes[1],
    drive: plotOf(M.LiveGraph, { x: [0, 1], series: [{ label: 'A', data: [0, 1], axis: 'left', color: 0 }], leftLabel: 'A', label: 'A' }).opts.axes[1],
    fit: plotOf(M.ScatterFit, { x: [0, 1], y: [0, 1], xLabel: 'X', yLabel: 'Y' }).opts.axes[1],
  };
  const uplotText = (_u, at) => at.map((v) => new Intl.NumberFormat('en-US').format(v)); // what uPlot writes without `values`
  for (const [name, axis] of Object.entries(plots)) {
    const labels = (lo, hi, step) => (axis.values ?? uplotText)(null, axis.splits(null, 1, lo, hi, step), 1, 50, step);
    assert.deepEqual(labels(-1e-4, 1e-4, 5e-5), ['-1e-4', '-5e-5', '0', '5e-5', '1e-4'], name);
    assert.deepEqual(labels(0, 7.5e-5, 2.5e-5), ['0', '2.5e-5', '5e-5', '7.5e-5'], name);
    assert.deepEqual(labels(0.0095, 0.0105, 5e-4), ['0.0095', '0.01', '0.0105'], name);
    assert.deepEqual(labels(5, 5.0002, 1e-4), ['5', '5.0001', '5.0002'], name);
    for (const [lo, hi, step] of [[0, 10, 2.5], [-0.01, 0.01, 0.005], [-2000, 2000, 1000]]) assert.deepEqual(labels(lo, hi, step), uplotText(null, axis.splits(null, 1, lo, hi, step)), name);
  }
});

test('plots write their numbers the same way on a computer with another language', () => {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { language: 'de' }, configurable: true });
  try {
    const plots = {
      recording: plotOf(M.RecordingPlot, { times, columns, names: ['A'] }).opts.axes,
      drive: plotOf(M.LiveGraph, { x: [0, 1], series: [{ label: 'A', data: [0, 1], axis: 'left', color: 0 }], leftLabel: 'A', label: 'A' }).opts.axes.slice(0, 2),
      fit: plotOf(M.ScatterFit, { x: [0, 1], y: [0, 1], xLabel: 'X', yLabel: 'Y' }).opts.axes,
    };
    for (const [name, axes] of Object.entries(plots)) for (const a of axes) assert.deepEqual(a.values?.(null, [0, 0.5, 1500], 0, 50, 0.5), ['0', '0.5', '1,500'], name);
  } finally {
    if (was) Object.defineProperty(globalThis, 'navigator', was);
    else delete globalThis.navigator;
  }
});

test('no number is written in the language of the computer', () => {
  const found = [];
  for (const root of ['src', 'electron', 'shared'])
    for (const f of fs.readdirSync(path.join(APP, root), { recursive: true })) {
      if (!/\.tsx?$/.test(f)) continue;
      const text = fs.readFileSync(path.join(APP, root, f), 'utf8');
      // A date is written `new Date(...).toLocaleString()`, and follows the computer.
      for (const m of text.matchAll(/^.*?(?:Intl\.NumberFormat\((?!'en-US')|\.toLocaleString\(\)).*$/gm)) {
        const rest = m[0].replace(/new Date\((?:[^()]|\([^()]*\))*\)\.toLocaleString\(\)/g, '');
        if (/Intl\.NumberFormat\((?!'en-US')|\.toLocaleString\(\)/.test(rest)) found.push(`${f}: ${rest.trim().slice(0, 100)}`);
      }
    }
  assert.deepEqual(found, []);
});
