// TimeChart's line options (MECHANISM-TOOLS §4.6.1; src/widgets/basic/TimeChart.tsx): dashed lines, stepped
// lines, a right axis with its own scale and title, and a zero line.  Every option is optional, so a chart (and a saved
// Graph card) that uses none of them must draw exactly what it drew before: the first tests draw the same legacy
// charts with the TimeChart of the base commit (item/s2 bb95fa0: no A2a, with the S2W9 window edge) and with today's,
// and compare every canvas call.
// Both charts are bundled with esbuild into a fresh OS temp folder with tiny stand-ins for React's hooks, the theme, and
// the widget environment, and drawn on a recording fake canvas.  Nothing is written inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_COMMIT = 'bb95fa0';
const CHART = 'src/widgets/basic/TimeChart.tsx';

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
const THEME_STUB = `export const SERIES_COLORS = ['#111111', '#222222', '#333333']; export function useTheme(sel) { return sel({ theme: 'ink' }); }`;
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

let tmp;
let NOW; // today's TimeChart
let BASE; // the base commit's TimeChart, or null when git or the commit is not available
let rafFn = null;

async function bundle(entrySource, out) {
  await build({
    stdin: { contents: entrySource, resolveDir: APP, loader: 'ts', sourcefile: 'entry.ts' },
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
          // The base chart: the old source, resolved as if it still sat at its place in the tree.
          b.onResolve({ filter: /^base-chart$/ }, () => ({ path: 'base-chart', namespace: 'base' }));
          // The base chart takes layoutMarkLabels from robot/events, which now has it in markPlot.
          b.onResolve({ filter: /robot\/events$/ }, (a) => (a.namespace === 'base' ? { path: path.join(APP, 'src/robot/markPlot.ts') } : undefined));
          b.onLoad({ filter: /.*/, namespace: 'base' }, () => ({
            contents: patchBase(execFileSync('git', ['show', `${BASE_COMMIT}:app/${CHART}`], { cwd: APP, encoding: 'utf8' })),
            loader: 'tsx',
            resolveDir: path.join(APP, 'src/widgets/basic'),
          }));
        },
      },
    ],
  });
  return createRequire(import.meta.url)(out);
}

// The 1.9.13 axis rules, applied to the base chart too so everything else is still compared call by call: at most 8
// time labels, about one per 120 px (xTicks), and no guide label in a plot under 60 px tall or where the data
// crosses both ends.
const BASE_PATCHES = [
  [
    'niceStep(windowSecs, Math.max(2, Math.floor(w / 76)))',
    '((r, c) => { const raw = r / c; const mag = Math.pow(10, Math.floor(Math.log10(raw || 1))); return ([1, 2, 5].find((m) => m * mag >= raw * (1 - 1e-9)) ?? 10) * mag; })(windowSecs, Math.min(8, Math.max(2, Math.floor(w / 120))))',
  ],
  ['?? free[0];', ';'],
  ['if (!items.length) return;', 'if (!items.length || h < 60) return;'],
];

function patchBase(src) {
  for (const [from, to] of BASE_PATCHES) {
    if (src.split(from).length !== 2) throw new Error(`the base chart has no single "${from}"`);
    src = src.replace(from, to);
  }
  return src;
}

function baseAvailable() {
  try {
    execFileSync('git', ['cat-file', '-e', `${BASE_COMMIT}:app/${CHART}`], { cwd: APP, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** The same robot history in a bundle: a sine-ish value, a setpoint that jumps, and a voltage on another scale. */
function fill(M) {
  M.clearHistory();
  // a setpoint sent once, long before the window (robots often publish a setpoint only when it changes)
  M.pushSample('X/once', 50, 7);
  for (let i = 0; i <= 200; i++) {
    const t = 90 + i * 0.05;
    M.pushSample('X/value', t, 10 + 8 * Math.sin(i / 9));
    M.pushSample('X/target', t, i < 80 ? 4 : i < 150 ? 16 : 9);
    M.pushSample('X/volts', t, 0.5 + 11 * Math.cos(i / 15));
    M.pushSample('X/error', t, 3 + 2 * Math.sin(i / 5));
  }
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-timechart-options-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const tail = [`export { pushSample, clearHistory } from ${src('src/robot/history.ts')};`, `export { __flushEffects } from 'react';`];
  NOW = await bundle([`export { TimeChart, chartAriaLabel } from ${src(CHART)};`, `export { staircase, dashFor, xTicks } from ${src('src/widgets/basic/chartScale.ts')};`, `export { GUIDE_LABEL_MIN_PLOT_H } from ${src('src/widgets/basic/chartOverlays.ts')};`, ...tail].join('\n'), path.join(tmp, 'now.cjs'));
  BASE = baseAvailable() ? await bundle([`export { TimeChart } from 'base-chart';`, ...tail].join('\n'), path.join(tmp, 'base.cjs')) : null;
  globalThis.window ??= globalThis;
  globalThis.devicePixelRatio = 1;
  globalThis.document ??= { documentElement: {} };
  globalThis.getComputedStyle = () => ({ getPropertyValue: (n) => TOKENS[n] ?? '' });
  globalThis.requestAnimationFrame = (fn) => {
    rafFn = fn;
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {};
  fill(NOW);
  if (BASE) fill(BASE);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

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

/** Draws one frame of a TimeChart from bundle M with these props and returns the canvas call log. */
function draw(props, M = NOW) {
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

/** Charts as saved layouts and other widgets draw them today (none of the A2a options). */
const LEGACY = [
  {},
  { series: [{ topic: 'X/value' }, { topic: 'X/target', label: 'Target' }, { topic: 'X/volts', color: '#ff0000' }] },
  { yMin: -5, yMax: 30 },
  { yMin: 0 },
  { axes: false, grid: false, fill: true, lineWidth: 2 },
  { ghost: true },
  { paused: true },
  { width: 140, height: 60 },
  { width: 1000, height: 640, windowSec: 5 },
  { bands: [{ from: 2, to: 6, color: 'var(--stop)' }] },
  { guides: [{ value: 12, label: '12: a guide' }], xMarks: [{ t: 92, to: 93, label: 'Link lost' }, { t: 95 }] },
  { series: [{ topic: 'X/missing' }] },
];

test('saved layouts without the new options draw exactly as the base commit drew them', (t) => {
  if (!BASE) return t.skip(`git or commit ${BASE_COMMIT} is not available`);
  for (const props of LEGACY) {
    // The base commit labeled the right edge "now"; the lowercase pass (2026-12-18) made it "Now".
    const before = JSON.parse(JSON.stringify(draw(props, BASE)).replaceAll('"now"', '"Now"'));
    assert.ok(before.length > 10, `the base drew ${JSON.stringify(props)}`);
    assert.deepEqual(draw(props), before, `same canvas calls for ${JSON.stringify(props)}`);
  }
});

test('options at their defaults draw the same as no options', () => {
  const plain = draw({ series: [{ topic: 'X/value' }, { topic: 'X/target' }] });
  const defaults = draw({
    series: [
      { topic: 'X/value', dashed: false, stepped: false, axis: 'left' },
      { topic: 'X/target', dashed: false, stepped: false },
    ],
    zeroLine: false,
    rightLabel: 'Ignored without a right axis',
  });
  // the view key includes the new props, so only the calls are compared (the label is not drawn without a right axis)
  assert.deepEqual(defaults, plain);
  assert.ok(!texts(defaults).some((x) => /Ignored/.test(x)));
});

test('a dashed line: its own dash pattern, butt caps, at least 2 px, the same color; reset afterwards', () => {
  const log = draw({ series: [{ topic: 'X/value' }, { topic: 'X/target', dashed: true, color: '#00ff00' }] });
  const at = log.findIndex((c) => c[0] === 'setLineDash' && c[1].length);
  assert.ok(at > 0, 'a dash pattern is set');
  assert.deepEqual(log[at][1], NOW.dashFor(2));
  const before = log.slice(0, at);
  assert.equal(before.filter((c) => c[0] === '=strokeStyle').at(-1)[1], '#00ff00', 'the line keeps its color');
  assert.equal(before.filter((c) => c[0] === '=lineWidth').at(-1)[1], 2, 'at least 2 px');
  const after = log.slice(at);
  assert.ok(after.some((c) => c[0] === '=lineCap' && c[1] === 'butt'));
  const reset = after.findIndex((c) => c[0] === 'setLineDash' && c[1].length === 0);
  assert.ok(reset > 0, 'the dash is cleared after the line');
  assert.ok(after.slice(reset).some((c) => c[0] === '=lineCap' && c[1] === 'round'), 'round caps come back');
  // a thicker chart keeps its own width
  const thick = draw({ lineWidth: 3, series: [{ topic: 'X/target', dashed: true }] });
  assert.deepEqual(thick.find((c) => c[0] === 'setLineDash')[1], NOW.dashFor(3));
  // gaps stay visible at any width
  for (const lw of [1, 1.75, 2, 3, 5]) {
    const [on, off] = NOW.dashFor(lw);
    assert.ok(on >= 7 && off >= 4 && off >= lw * 2, `dash ${on}/${off} at ${lw} px`);
  }
});

test('staircase: level then vertical, shared x stays vertical, the last value is held to the end', () => {
  assert.deepEqual(NOW.staircase([0, 10, 20], [5, 5, 8]), { xs: [0, 10, 20, 20], ys: [5, 5, 5, 8] });
  assert.deepEqual(NOW.staircase([0, 0, 10], [5, 9, 2]), { xs: [0, 0, 10, 10], ys: [5, 9, 9, 2] });
  assert.deepEqual(NOW.staircase([0, 10], [5, 8], 30), { xs: [0, 10, 10, 30], ys: [5, 5, 8, 8] });
  assert.deepEqual(NOW.staircase([0, 10], [5, 8], 10), { xs: [0, 10, 10], ys: [5, 5, 8] }, 'no hold when already at the end');
  assert.deepEqual(NOW.staircase([], [], 30), { xs: [], ys: [] });
});

/** The lineTo points of the stroke that drew the series in color `color`. */
function strokePoints(log, color) {
  const pts = [];
  let current = null;
  let style = null;
  for (const c of log) {
    if (c[0] === '=strokeStyle') style = c[1];
    else if (c[0] === 'beginPath') current = [];
    else if ((c[0] === 'moveTo' || c[0] === 'lineTo') && current) current.push([c[1], c[2]]);
    else if (c[0] === 'stroke' && style === color && current) pts.push(...current);
  }
  return pts;
}

test('a stepped line draws only level and vertical segments and holds its value to the right edge', () => {
  const log = draw({ series: [{ topic: 'X/target', stepped: true, color: '#00ff00' }] });
  const pts = strokePoints(log, '#00ff00');
  assert.ok(pts.length > 4);
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    assert.ok(a[0] === b[0] || a[1] === b[1], `segment ${JSON.stringify(a)} -> ${JSON.stringify(b)} is level or vertical`);
  }
  // three levels (4, 16, 9): exactly two vertical jumps
  const jumps = pts.filter((p, i) => i > 0 && p[0] === pts[i - 1][0] && p[1] !== pts[i - 1][1]);
  assert.equal(jumps.length, 2);
  assert.ok(pts.at(-1)[0] >= 398, 'the last value runs to now');
  // the same data unstepped is not a staircase (the setpoint jumps between two samples)
  const plain = strokePoints(draw({ series: [{ topic: 'X/target', color: '#00ff00' }] }), '#00ff00');
  assert.ok(plain.some((p, i) => i > 0 && p[0] !== plain[i - 1][0] && p[1] !== plain[i - 1][1]));
});

test('a stepped value sent once, long before the window, is still drawn as a level line across the plot', () => {
  const pts = strokePoints(draw({ series: [{ topic: 'X/value' }, { topic: 'X/once', stepped: true, color: '#00ff00' }] }), '#00ff00');
  assert.ok(pts.length >= 2, 'drawn');
  assert.ok(pts.every((p) => p[1] === pts[0][1]), 'level');
  assert.ok(pts[0][0] <= 60 && pts.at(-1)[0] >= 398, 'from the left edge to now');
  // a plain line holds it the same way
  const plain = strokePoints(draw({ series: [{ topic: 'X/value' }, { topic: 'X/once', color: '#00ff00' }] }), '#00ff00');
  assert.deepEqual([plain[0], plain.at(-1)], [pts[0], pts.at(-1)]);
});

test('right axis: its own scale and labels on the right, the title up the edge, the plot narrower', () => {
  const series = [{ topic: 'X/value', color: '#00ff00' }, { topic: 'X/volts', axis: 'right', color: '#0000ff' }];
  const log = draw({ series, rightLabel: 'Applied volts' });
  const labels = log.filter((c) => c[0] === 'fillText');
  // left labels end left of the plot (right-aligned), right labels start right of it
  const plain = draw({ series: [series[0]] });
  const frame = (l) => l.filter((c) => c[0] === 'arcTo' || c[0] === 'moveTo');
  assert.notDeepEqual(frame(log), frame(plain), 'the plot is narrower with a right axis');
  const rightLabels = labels.filter((c) => c[2] > 300 && c[2] < 400 && c[1] !== 'Now' && !/ s$/.test(c[1]));
  assert.ok(rightLabels.length >= 3, 'labels on the right');
  assert.ok(rightLabels.some((c) => Number(c[1]) < 0), 'the right scale reaches the negative volts');
  // the title's middle is 6 px in from the 3 px edge and its 11 px glyphs reach about 6 px either side: the labels end
  // at least one em (11 px) before it, so the audit does not read them as one phrase
  assert.ok(rightLabels.every((c) => c[2] + c[1].length * 6.5 <= 400 - 3 - 6 - 6 - 11), 'right labels end one em before the title');
  // the title is drawn turned up the right edge
  const title = labels.find((c) => c[1] === 'Applied volts');
  assert.ok(title, 'the right axis title is drawn');
  assert.ok(log.some((c) => c[0] === 'rotate' && c[1] === Math.round((-Math.PI / 2) * 1000) / 1000));
  const tr = log.findLast((c, i) => c[0] === 'translate' && i < log.indexOf(title));
  assert.ok(tr[1] > 380 && tr[1] < 400, 'the title sits at the right edge');
  // the two lines use different scales: the volts line reaches lower on the canvas than the left scale would put it
  const vPts = strokePoints(log, '#0000ff');
  const ys = vPts.map((p) => p[1]);
  assert.ok(Math.max(...ys) - Math.min(...ys) > 120, 'the volts line spans most of the plot on its own scale');
  // the left labels follow the left data only (no -10 from the volts)
  const leftLabels = labels.filter((c) => c[2] < 70 && /^-?[\d.]+$/.test(c[1]));
  assert.ok(leftLabels.every((c) => Number(c[1]) >= 0), `left labels ${leftLabels.map((c) => c[1])}`);
});

test('right axis: a long title is cut with an ellipsis, a narrow chart drops the right labels, and every line on the right shares one axis', () => {
  const series = [{ topic: 'X/value' }, { topic: 'X/volts', axis: 'right' }];
  const long = texts(draw({ series, height: 90, rightLabel: 'A very long right axis title that cannot fit' }));
  const cut = long.find((x) => x.startsWith('A very'));
  assert.ok(cut && cut.endsWith('…'), `cut title ${cut}`);
  assert.ok(cut.length * 6.5 <= 90 - 20 - 1 - 8 + 6.5, 'within the plot height');
  // narrow: no room for two gutters, the right labels are left out (the line keeps its own scale)
  const narrow = draw({ series, width: 160, rightLabel: 'Volts' });
  assert.ok(!texts(narrow).includes('Volts'));
  // all lines on the right: the one axis on the left, as without the option
  const allRight = draw({ series: [{ topic: 'X/value', axis: 'right' }] });
  assert.deepEqual(allRight, draw({}));
});

test('zero line: solid, in the muted text color, and the range widens to include zero', () => {
  // the error stays between 1 and 5: without the option zero is outside the range
  const plain = draw({ series: [{ topic: 'X/error' }] });
  assert.ok(!texts(plain).includes('0'));
  const log = draw({ series: [{ topic: 'X/error' }], zeroLine: true });
  assert.ok(texts(log).includes('0'), 'the axis now shows 0');
  const at = log.findIndex((c, i) => c[0] === '=strokeStyle' && c[1] === TOKENS['--muted'] && log[i + 1]?.[0] === '=lineWidth' && log[i + 1][1] === 1.5);
  assert.ok(at > 0, 'a 1.5 px line in the muted color');
  const segment = log.slice(at).find((c) => c[0] === 'lineTo');
  const move = log.slice(at).find((c) => c[0] === 'moveTo');
  assert.equal(move[2], segment[2], 'level');
  assert.ok(segment[1] - move[1] > 300, 'across the plot');
  assert.deepEqual(dashes(log), [], 'solid');
  // a fixed range that leaves zero out draws no zero line
  const fixed = draw({ series: [{ topic: 'X/error' }], zeroLine: true, yMin: 1, yMax: 6 });
  assert.ok(!fixed.some((c, i) => c[0] === '=strokeStyle' && c[1] === TOKENS['--muted'] && fixed[i + 1]?.[0] === '=lineWidth' && fixed[i + 1][1] === 1.5));
});

test('the 1000 x 640 audit size and a small card keep every label inside the canvas', () => {
  const series = [{ topic: 'X/target', dashed: true, stepped: true }, { topic: 'X/value' }, { topic: 'X/volts', axis: 'right' }];
  for (const [width, height] of [[1000, 640], [400, 200], [240, 120], [150, 60]]) {
    const log = draw({ series, width, height, zeroLine: true, rightLabel: 'Applied volts' });
    for (const c of log.filter((x) => x[0] === 'fillText' && x[1] !== 'Applied volts')) {
      const w = c[1].length * 6.5;
      const align = log.slice(0, log.indexOf(c)).filter((x) => x[0] === '=textAlign').at(-1)?.[1];
      const x0 = align === 'right' ? c[2] - w : align === 'center' ? c[2] - w / 2 : c[2];
      assert.ok(x0 >= 0 && x0 + w <= width + 0.5, `"${c[1]}" inside ${width} px (x ${x0}..${x0 + w})`);
      assert.ok(c[3] >= 0 && c[3] <= height, `"${c[1]}" inside ${height} px`);
    }
  }
});

test('the aria-label says which lines are on the right axis (and stays the same without one)', () => {
  const plain = [{ topic: 'Arm/Measured', label: 'Measured' }, { topic: 'Arm/Setpoint' }];
  assert.equal(NOW.chartAriaLabel(plain, 5), 'Graph of Measured, Arm/Setpoint over the last 5 seconds');
  const split = [...plain, { topic: 'Arm/AppliedVolts', label: 'Volts', axis: 'right' }];
  assert.equal(NOW.chartAriaLabel(split, 5, 'Applied volts'), 'Graph of Measured, Arm/Setpoint, with Volts on the right axis (Applied volts), over the last 5 seconds');
  assert.equal(NOW.chartAriaLabel([{ topic: 'A', axis: 'right' }], 10), 'Graph of A over the last 10 seconds');
});

test('hovering a stepped line reads the level drawn under the cursor (the value held since the last sample)', () => {
  // The target holds 4 until t = 94, then 16: just before 94 a stepped line is drawn at 4.
  const hover = (stepped) => {
    const props = { series: [{ topic: 'X/target', stepped, color: '#00ff00' }], zeroLine: true, width: 400, height: 200, windowSec: 10 };
    // The zero line runs from the plot's left edge to its right edge: it gives where t = 93.975 is.
    const plain = draw(props);
    const at = plain.findIndex((c, i) => c[0] === '=strokeStyle' && c[1] === TOKENS['--muted'] && plain[i + 1]?.[0] === '=lineWidth' && plain[i + 1][1] === 1.5);
    const left = plain.slice(at).find((c) => c[0] === 'moveTo')[1];
    const right = plain.slice(at).find((c) => c[0] === 'lineTo')[1];
    const x = left + ((93.975 - 90) / 10) * (right - left);
    const { canvas, log } = fakeCanvas();
    globalThis.__canvas = canvas;
    const el = NOW.TimeChart(props);
    NOW.__flushEffects();
    el.props.onMouseMove({ currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 400 }) }, clientX: x });
    const fn = rafFn;
    rafFn = null;
    fn(1000);
    // the readout's value is the last text drawn
    return texts(log).at(-1);
  };
  assert.equal(Number(hover(true)), 4, 'stepped: the held value');
  assert.equal(Number(hover(false)), 16, 'unstepped: the next sample, as before');
});

test('xTicks: about one time label per 120 px, at least 2 and at most 8 (L1, L64)', () => {
  const count = (win, w) => {
    const { step } = NOW.xTicks(win, w);
    return Math.floor(win / step + 1e-9);
  };
  // the 5 minute Link and power plots on a wide Hardware page used to print 31 labels (every 10 s)
  for (const w of [200, 360, 600, 1000, 1600, 2400]) {
    for (const win of [5, 10, 30, 60, 120, 300, 600]) {
      const n = count(win, w);
      assert.ok(n >= 1 && n <= 8, `${win} s in ${w} px: ${n} steps`);
    }
  }
  assert.equal(NOW.xTicks(10, 360).step, 5, 'a small card: Now, -5 s, -10 s');
  assert.equal(NOW.xTicks(10, 1000).step, 2);
  assert.equal(NOW.xTicks(5, 140).step, 5, 'narrow: Now and -5 s');
});

test('xTicks: a window of 2 minutes or more steps by whole minutes and says "min"', () => {
  const five = NOW.xTicks(300, 1600);
  assert.equal(five.step, 60);
  assert.deepEqual([0, 60, 120, 300].map(five.label), ['Now', '-1 min', '-2 min', '-5 min']);
  assert.equal(NOW.xTicks(300, 300).step, 300, 'narrow: Now and -5 min');
  assert.equal(NOW.xTicks(300, 500).step, 120, 'every 2 minutes');
  assert.equal(NOW.xTicks(120, 2000).step, 60, 'never under a minute');
  assert.equal(NOW.xTicks(600, 1000).step, 120);
  const short = NOW.xTicks(60, 1000);
  assert.equal(short.label(20), '-20 s', 'under 2 minutes: seconds');
  assert.equal(NOW.xTicks(1, 1000).label(0.2), '-0.2 s');
});

test('a 5 minute chart on a wide page prints at most 8 time labels, in minutes', () => {
  const log = draw({ width: 1600, height: 220, windowSec: 300 });
  const time = texts(log).filter((t) => t === 'Now' || / (s|min)$/.test(t));
  assert.ok(time.length >= 3 && time.length <= 9, time.join(', '));
  assert.ok(time.includes('-1 min') && !time.some((t) => / s$/.test(t)), time.join(', '));
});

test('guide labels: left out of a plot under 60 px tall, the dashed line stays (L65)', () => {
  // the setpoint is level at 4 and then 9 near the ends, so a guide at 12 has a free end
  const guides = [{ value: 12, label: '12: a guide' }];
  const series = [{ topic: 'X/target' }];
  assert.equal(NOW.GUIDE_LABEL_MIN_PLOT_H, 60);
  const tall = draw({ series, guides, width: 400, height: 200 });
  assert.ok(texts(tall).includes('12: a guide'));
  const short = draw({ series, guides, width: 400, height: 50 });
  assert.ok(!texts(short).includes('12: a guide'), 'a 48 px plot shows no guide label');
  assert.ok(dashes(short).includes('[5,4]'), 'the guide line itself still shows');
});
