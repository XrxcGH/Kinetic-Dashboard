// TimeChart's optional overlays (DIAGNOSTICS plan P9, T8; src/widgets/basic/TimeChart.tsx): with no guides and no
// xMarks a chart draws exactly what it drew before (the same canvas calls as with empty lists, and no overlay calls);
// guides draw dashed lines with labels at the right end, widen the y range only when asked, and drop a colliding
// label instead of overlapping it; xMarks draw ticks and shaded spans in robot seconds (an open span runs to the right
// edge) with labels at the top; labels are left out on charts without axes and on ghosts.
// TimeChart is bundled with esbuild into a fresh OS temp folder with tiny stand-ins for React's hooks, the theme, and
// the widget environment, and drawn on a recording fake canvas.  Nothing is written inside the repository.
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

// React stand-in: one render, refs kept per call order, effects run on demand, the canvas ref gets the fake canvas.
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
const THEME_STUB = `export const SERIES_COLORS = ['#111111', '#222222']; export function useTheme(sel) { return sel({ theme: 'ink' }); }`;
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-timechart-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { TimeChart } from ${src('src/widgets/basic/TimeChart.tsx')};`,
        `export { pushSample, clearHistory } from ${src('src/robot/history.ts')};`,
        `export { __flushEffects } from 'react';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'timechart.entry.ts',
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
  // 10 s of a sine-ish series ending at robot time 100 s
  M.clearHistory();
  for (let i = 0; i <= 200; i++) M.pushSample('X/value', 90 + i * 0.05, 10 + 8 * Math.sin(i / 9));
  // the same 2 to 18 range, but level at 6.5 near both ends, so a guide label has a free end (labels never cover data)
  for (let i = 0; i <= 200; i++) M.pushSample('X/calm', 90 + i * 0.05, calm(i));
});

/** 6.5 until sample 70 and after 130; between, down to 2 at 85, up to 18 at 115, and back. */
function calm(i) {
  if (i <= 70 || i >= 130) return 6.5;
  if (i <= 85) return 6.5 - (4.5 * (i - 70)) / 15;
  if (i <= 115) return 2 + (16 * (i - 85)) / 30;
  return 18 - (11.5 * (i - 115)) / 15;
}
const CALM = [{ topic: 'X/calm' }];

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** Draws one frame of a TimeChart with these props and returns the canvas call log. */
function draw(props) {
  const { canvas, log } = fakeCanvas();
  globalThis.__canvas = canvas;
  M.TimeChart({ series: [{ topic: 'X/value' }], width: 400, height: 200, windowSec: 10, ...props });
  M.__flushEffects();
  assert.ok(rafFn, 'the chart asked for a frame');
  const fn = rafFn;
  rafFn = null;
  fn(1000);
  return log;
}

const texts = (log) => log.filter((c) => c[0] === 'fillText').map((c) => c[1]);
const dashes = (log) => log.filter((c) => c[0] === 'setLineDash').map((c) => JSON.stringify(c[1]));

test('defaults draw exactly as with empty overlay lists, with no overlay drawing', () => {
  const plain = draw({});
  assert.ok(plain.length > 50, 'something was drawn');
  assert.deepEqual(draw({ guides: [], xMarks: [] }), plain);
  assert.deepEqual(dashes(plain), [], 'no dashed lines without guides, ticks, or hover');
  assert.ok(!texts(plain).some((t) => /ms|lost/i.test(t)));
  // the same for a chart without axes (sparkline) and a ghost
  assert.deepEqual(draw({ axes: false, fill: true, guides: [], xMarks: [] }), draw({ axes: false, fill: true }));
  assert.deepEqual(draw({ ghost: true, guides: [], xMarks: [] }), draw({ ghost: true }));
});

test('guides: a dashed line and its label; an out-of-range guide is skipped unless it widens the range', () => {
  const log = draw({ series: CALM, guides: [{ value: 12, label: '12: a guide' }, { value: 250, label: '250: far away' }] });
  assert.ok(dashes(log).includes('[5,4]'));
  assert.ok(texts(log).includes('12: a guide'));
  assert.ok(!texts(log).includes('250: far away'), 'outside the data range and not expanding');
  const wide = draw({ series: CALM, guides: [{ value: 250, label: '250: far away', expand: true }] });
  assert.ok(texts(wide).includes('250: far away'));
  assert.ok(texts(wide).some((t) => Number(t) >= 200), 'the y axis now reaches 250');
});

test('guide labels never overlap: the higher priority keeps its place', () => {
  const log = draw({ series: CALM, guides: [{ value: 10, label: 'low priority', priority: 0 }, { value: 10.2, label: 'high priority', priority: 5 }] });
  const t = texts(log);
  assert.ok(t.includes('high priority'));
  assert.ok(!t.includes('low priority'));
  const apart = draw({ series: CALM, guides: [{ value: 3, label: 'low one' }, { value: 17, label: 'high one' }] });
  assert.ok(texts(apart).includes('low one') && texts(apart).includes('high one'));
});

test('xMarks: ticks and spans in robot seconds, an open span runs to the right edge, labels at the top', () => {
  const log = draw({
    xMarks: [
      { t: 95, color: 'var(--warn)' },
      { t: 92, to: 93, label: 'Link lost' },
      { t: 98, to: null, label: 'Still lost' },
      { t: 50, label: 'Too old' },
    ],
  });
  assert.ok(dashes(log).includes('[2,3]'), 'the tick is dotted');
  const rects = log.filter((c) => c[0] === 'fillRect');
  // plot spans x from `left` to 399; robot 92..93 is 20 % to 30 % of a 10 s window ending at 100
  const spans = rects.filter((r) => r[4] > 100);
  assert.equal(spans.length, 2, 'two shaded spans');
  const [a, b] = spans;
  assert.ok(a[1] < b[1]);
  assert.ok(Math.abs(a[1] + a[3] - b[1]) > 10, 'separate spans');
  assert.ok(b[1] + b[3] >= 398, 'the open span reaches the right edge');
  const t = texts(log);
  assert.ok(t.includes('Link lost') && t.includes('Still lost'));
  assert.ok(!t.includes('Too old'), 'a mark outside the window is not drawn');
});

test('a guide label over busy data at both ends is left out; the dashed line stays (1.9.13, L65)', () => {
  const log = draw({ guides: [{ value: 12, label: '12: a guide' }] });
  assert.ok(!texts(log).includes('12: a guide'), 'the sine crosses both ends');
  assert.ok(dashes(log).includes('[5,4]'));
});

test('a guide label keeps clear of a mark label: it moves to the left end, or is left out', () => {
  // the data reaches about 18, so a guide at 17.5 sits near the top, where the mark labels go
  const guide = { value: 17.5, label: 'near the top' };
  const mark = { t: 99, to: null, label: 'Link lost' };
  const boxes = (log) => log.filter((c) => c[0] === 'fillText').map((c) => [c[1], c[2]]);
  const alone = boxes(draw({ series: CALM, guides: [guide] })).find((b) => b[0] === 'near the top');
  const both = boxes(draw({ series: CALM, guides: [guide], xMarks: [mark] }));
  const moved = both.find((b) => b[0] === 'near the top');
  assert.ok(both.some((b) => b[0] === 'Link lost'), 'the mark label is drawn');
  assert.ok(moved, 'the guide label is still drawn');
  assert.ok(moved[1] < alone[1] - 100, 'at the left end instead of the right');
  // marks across the whole top: the guide label has no room and is left out
  const wide = draw({ series: CALM, guides: [guide], xMarks: [{ t: 90.2, to: 94.8, label: 'A long first mark label here' }, { t: 95.2, to: null, label: 'A long second mark label' }] });
  assert.ok(!texts(wide).includes('near the top'));
});

test('labels are left out without axes or on a ghost (the shapes stay)', () => {
  const marks = { xMarks: [{ t: 92, to: 93, label: 'Link lost' }], guides: [{ value: 12, label: '12: a guide' }] };
  for (const extra of [{ axes: false }, { ghost: true }]) {
    const log = draw({ ...marks, ...extra });
    assert.ok(!texts(log).includes('Link lost'));
    assert.ok(!texts(log).includes('12: a guide'));
    assert.ok(dashes(log).includes('[5,4]'), 'the guide line itself still shows');
  }
});
