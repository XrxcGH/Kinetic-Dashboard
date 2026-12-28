// S2W10 widget follow-ups (the S2W9 widgets-fix leftovers), tested as behavior where the code is pure and guarded as
// source where it is layout:
//   TimeChart      a series may be `dashed` (the non-color cue for a setpoint: its own dash pattern, butt caps, at
//                  least 2 px, its own color) and `stepped` (a staircase that holds each value to the next sample and
//                  the last one to now); a chart without them draws exactly what the base commit drew; the Graph
//                  legend shows a dashed line with a dashed swatch
//   SlotState      uses the widgets' WidgetState (widgets/basic/common.tsx), so its hints get the S2W9 fit
//   WidgetState    the short one-row form (height < 96, from 160 wide) shows the action as an icon button with the
//                  label as its accessible name and tooltip, so 3 x 2 default cards reach Show me how
//   Readouts       the rows' scroll box keeps at least two rows (48 px); a fixed footer that would squeeze it more
//                  scrolls with the rows
//   Grid           Fit to window off, with the side panel open, cards past the visible columns are shown inside them (reflowIntoCols)
//                  without touching the saved layout; an edit there saves only what moved (settleOver)
//   Shot table     the speed header may break after its slash, and the live strip spreads its wrapped lines
// The modules are .tsx, so this bundles them with esbuild into a fresh OS temp folder; nothing is written inside the
// repository.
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
import { readCss } from './helpers/css.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
const CHART = 'src/widgets/basic/TimeChart.tsx';
/** The commit this lane started from (item/s2 after S2W9): its TimeChart has no line options. */
const BASE_COMMIT = 'bb95fa0';

let tmp;
const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));

// ------------------------------------------------------------------------------------------------ bundles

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

/** TimeChart (today's, or the base commit's) with tiny stand-ins for React's hooks, the theme, and the widget env. */
async function bundleChart(entrySource, out) {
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

/** Real React and the app's modules (for markup and pure helpers), with browser stand-ins for module load. */
async function bundleApp(lines, out) {
  await build({
    stdin: { contents: lines.join('\n'), resolveDir: APP, loader: 'ts', sourcefile: 'followUps.entry.ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'empty', '.png': 'empty', '.woff2': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  return createRequire(import.meta.url)(out);
}

function installBrowserStandIns() {
  const anything = () =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : anything()),
      apply: () => anything(),
      construct: () => anything(),
      set: () => true,
    });
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.document ??= anything();
  globalThis.localStorage ??= {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.dispatchEvent ??= () => true;
}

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

let NOW; // today's TimeChart
let BASE; // the base commit's TimeChart, or null when git or the commit is not available
let APPM; // the app modules
let rafFn = null;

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

/** The same robot history in each bundle: a value, a setpoint that jumps (4, 16, 9), and one sent long ago. */
function fill(M) {
  M.clearHistory();
  M.pushSample('X/once', 50, 7);
  for (let i = 0; i <= 200; i++) {
    const t = 90 + i * 0.05;
    M.pushSample('X/value', t, 10 + 8 * Math.sin(i / 9));
    M.pushSample('X/target', t, i < 80 ? 4 : i < 150 ? 16 : 9);
  }
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-widget-followups-'));
  const tail = [`export { pushSample, clearHistory } from ${src('src/robot/history.ts')};`, `export { __flushEffects } from 'react';`];
  NOW = await bundleChart([`export { TimeChart } from ${src(CHART)};`, `export { staircase, dashFor } from ${src('src/widgets/basic/chartScale.ts')};`, ...tail].join('\n'), path.join(tmp, 'now.cjs'));
  BASE = baseAvailable() ? await bundleChart([`export { TimeChart } from 'base-chart';`, ...tail].join('\n'), path.join(tmp, 'base.cjs')) : null;
  installBrowserStandIns();
  globalThis.devicePixelRatio = 1;
  APPM = await bundleApp(
    [
      `export { settleOver } from ${src('src/dashboard/Grid.tsx')};`,
      `export { reflowIntoCols } from ${src('src/dashboard/layoutGeometry.ts')};`,
      `export { footSqueezesRows, MIN_ROWS_PX, FOOT_IN_LIST_PX } from ${src('src/widgets/basic/ReadoutsWidget.tsx')};`,
      `export { WidgetState } from ${src('src/widgets/basic/common.tsx')};`,
      `export { createElement } from 'react';`,
      `export { renderToStaticMarkup } from 'react-dom/server';`,
    ],
    path.join(tmp, 'app.cjs'),
  );
  // The charts draw on a recording canvas with these tokens (set once the app bundle has loaded).
  globalThis.devicePixelRatio = 1;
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

// ------------------------------------------------------------------------------------------------ TimeChart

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

/** Draws one frame of a TimeChart from bundle M (optionally hovered at x) and returns the canvas call log. */
function draw(props, M = NOW, hoverAt) {
  const { canvas, log } = fakeCanvas();
  globalThis.__canvas = canvas;
  const el = M.TimeChart({ series: [{ topic: 'X/value' }], width: 400, height: 200, windowSec: 10, ...props });
  M.__flushEffects();
  if (hoverAt !== undefined) el.props.onMouseMove({ currentTarget: { getBoundingClientRect: () => ({ left: 0, width: props.width ?? 400 }) }, clientX: hoverAt });
  assert.ok(rafFn, 'the chart asked for a frame');
  const fn = rafFn;
  rafFn = null;
  fn(1000);
  return log;
}

const texts = (log) => log.filter((c) => c[0] === 'fillText').map((c) => c[1]);

/** The moveTo / lineTo points of the strokes drawn in `color`. */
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

/** Charts as saved layouts and other widgets draw them (no line options). */
const LEGACY = [
  {},
  { series: [{ topic: 'X/value' }, { topic: 'X/target', label: 'Target' }, { topic: 'X/value', color: '#ff0000' }] },
  { yMin: -5, yMax: 30 },
  { axes: false, grid: false, fill: true, lineWidth: 2 },
  { ghost: true },
  { paused: true },
  { width: 140, height: 60 },
  { bands: [{ from: 2, to: 6, color: 'var(--stop)' }] },
  { guides: [{ value: 12, label: '12: a guide' }], xMarks: [{ t: 92, to: 93, label: 'Link lost' }, { t: 95 }] },
  { series: [{ topic: 'X/missing' }] },
];

test('TimeChart: charts without the line options draw exactly what the base commit drew', (t) => {
  if (!BASE) return t.skip(`git or commit ${BASE_COMMIT} is not available`);
  for (const props of LEGACY) {
    // The base commit labeled the right edge "now"; the lowercase pass (2026-12-18) made it "Now".
    const before = JSON.parse(JSON.stringify(draw(props, BASE)).replaceAll('"now"', '"Now"'));
    assert.ok(before.length > 10, `the base drew ${JSON.stringify(props)}`);
    assert.deepEqual(draw(props), before, `same canvas calls for ${JSON.stringify(props)}`);
  }
  // dashed: false and stepped: false are the same as leaving them out
  const plain = draw({ series: [{ topic: 'X/value' }, { topic: 'X/target' }] });
  assert.deepEqual(draw({ series: [{ topic: 'X/value', dashed: false, stepped: false }, { topic: 'X/target', dashed: false, stepped: false }] }), plain);
});

test('TimeChart: a dashed line has its own dash pattern, butt caps, at least 2 px, and its own color, then resets', () => {
  const log = draw({ series: [{ topic: 'X/value' }, { topic: 'X/target', dashed: true, color: '#00ff00' }] });
  const at = log.findIndex((c) => c[0] === 'setLineDash' && c[1].length);
  assert.ok(at > 0, 'a dash pattern is set');
  assert.deepEqual(log[at][1], NOW.dashFor(2));
  const before = log.slice(0, at);
  assert.equal(before.filter((c) => c[0] === '=strokeStyle').at(-1)[1], '#00ff00', 'the line keeps its color (color is not the only cue, but it stays)');
  assert.equal(before.filter((c) => c[0] === '=lineWidth').at(-1)[1], 2, 'at least 2 px, so it reads as well as a solid line');
  const rest = log.slice(at);
  assert.ok(rest.some((c) => c[0] === '=lineCap' && c[1] === 'butt'), 'butt caps keep the gaps open');
  const reset = rest.findIndex((c) => c[0] === 'setLineDash' && c[1].length === 0);
  assert.ok(reset > 0, 'the dash is cleared after the line');
  assert.ok(rest.slice(reset).some((c) => c[0] === '=lineCap' && c[1] === 'round'), 'round caps come back for the next line');
  assert.deepEqual(draw({ lineWidth: 3, series: [{ topic: 'X/target', dashed: true }] }).find((c) => c[0] === 'setLineDash')[1], NOW.dashFor(3));
  for (const lw of [1, 1.75, 2, 3, 5]) {
    const [on, off] = NOW.dashFor(lw);
    assert.ok(on >= 7 && off >= 4 && off >= lw * 2, `dash ${on}/${off} at ${lw} px`);
  }
});

test('TimeChart: staircase runs level, then vertical, and holds the last value to the end', () => {
  assert.deepEqual(NOW.staircase([0, 10, 20], [5, 5, 8]), { xs: [0, 10, 20, 20], ys: [5, 5, 5, 8] });
  assert.deepEqual(NOW.staircase([0, 0, 10], [5, 9, 2]), { xs: [0, 0, 10, 10], ys: [5, 9, 9, 2] });
  assert.deepEqual(NOW.staircase([0, 10], [5, 8], 30), { xs: [0, 10, 10, 30], ys: [5, 5, 8, 8] });
  assert.deepEqual(NOW.staircase([0, 10], [5, 8], 10), { xs: [0, 10, 10], ys: [5, 5, 8] });
  assert.deepEqual(NOW.staircase([], [], 30), { xs: [], ys: [] });
});

test('TimeChart: a stepped line draws only level and vertical segments, two jumps for three levels, and runs to now', () => {
  const pts = strokePoints(draw({ series: [{ topic: 'X/target', stepped: true, color: '#00ff00' }] }), '#00ff00');
  assert.ok(pts.length > 4);
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    assert.ok(a[0] === b[0] || a[1] === b[1], `segment ${JSON.stringify(a)} -> ${JSON.stringify(b)} is level or vertical`);
  }
  assert.equal(pts.filter((p, i) => i > 0 && p[0] === pts[i - 1][0] && p[1] !== pts[i - 1][1]).length, 2);
  assert.ok(pts.at(-1)[0] >= 398, 'the last value runs to now');
  const plain = strokePoints(draw({ series: [{ topic: 'X/target', color: '#00ff00' }] }), '#00ff00');
  assert.ok(plain.some((p, i) => i > 0 && p[0] !== plain[i - 1][0] && p[1] !== plain[i - 1][1]), 'unstepped, the jump is a slope');
});

test('TimeChart: a stepped setpoint sent once, long before the window, is a level line across the plot', () => {
  const pts = strokePoints(draw({ series: [{ topic: 'X/value' }, { topic: 'X/once', stepped: true, color: '#00ff00' }] }), '#00ff00');
  assert.ok(pts.length >= 2);
  assert.ok(pts.every((p) => p[1] === pts[0][1]), 'level');
  assert.ok(pts[0][0] <= 60 && pts.at(-1)[0] >= 398, 'from the left edge to now');
});

test('TimeChart: hovering a stepped line reads the level drawn under the cursor', () => {
  // The guide runs from the plot's left edge to its right edge: it gives where t = 93.975 is (the target holds 4 until 94).
  const hover = (stepped) => {
    const props = { series: [{ topic: 'X/target', stepped, color: '#00ff00' }], guides: [{ value: 10 }] };
    const plain = draw(props);
    const at = plain.findIndex((c) => c[0] === 'setLineDash' && c[1][0] === 5);
    const left = plain.slice(at).find((c) => c[0] === 'moveTo')[1];
    const right = plain.slice(at).find((c) => c[0] === 'lineTo')[1];
    return texts(draw(props, NOW, left + ((93.975 - 90) / 10) * (right - left))).at(-1);
  };
  assert.equal(Number(hover(true)), 4, 'stepped: the held value');
  assert.equal(Number(hover(false)), 16, 'unstepped: the next sample, as before');
});

test('Graph: the setpoint is dashed and stepped on the Testing tab, and a dashed line has a dashed legend swatch', async () => {
  const { slotDef } = await import('../src/dashboard/defaultTabDefs.ts');
  assert.deepEqual(slotDef('testing.graph').config.series[0], { topic: '', dashed: true, stepped: true });
  const tsx = read('src/widgets/basic/GraphWidget.tsx');
  const legend = tsx.slice(tsx.indexOf('function LegendValue'), tsx.indexOf('const LEGEND_ROW_H'));
  assert.match(legend, /className=\{s\.dashed \? 'bw-swatch dashed' : 'bw-swatch'\}/);
  assert.match(legend, /linear-gradient\(90deg, \$\{color\} 0 4px, transparent 4px 7px, \$\{color\} 7px\)/);
  const css = readCss('widgets/basic/basic.css');
  const i = css.indexOf('\n.bw-swatch.dashed {');
  assert.ok(i >= 0);
  assert.match(css.slice(i, css.indexOf('}', i)), /height: 3px;/);
  // The series options pass through from the saved config to the chart (drawnSeries keeps every field).
  assert.match(read(CHART), /dashed\?: boolean;[\s\S]*stepped\?: boolean;/);
});

// ------------------------------------------------------------------------------------------------ empty states

test('SlotState takes WidgetState from widgets/basic/common (the one that fits its hint)', () => {
  const text = read('src/dashboard/SlotState.tsx');
  assert.doesNotMatch(text, /from '\.\.\/components\/WidgetState'/);
  assert.match(text, /import \{[^}]*\bWidgetState\b[^}]*\} from '\.\.\/widgets\/basic\/common';/);
});

test('the short one-row state shows its action as an icon button with the label as its name and tooltip', () => {
  const css = readCss('widgets/basic/basic.css');
  const at = css.indexOf('@container ws (min-width: 160px) and (max-height: 95.98px) {');
  assert.ok(at >= 0, 'a row-tier rule from 160 wide');
  const block = css.slice(at, css.indexOf('\n}', at));
  assert.match(block, /\.btn\.ws-act \{[^}]*display: inline-flex;/);
  assert.match(block, /\.ws-in:has\(> \.ws-act\) > \.ws-tile \{\s*display: none;/, 'the button takes the tile’s place, so the title keeps its room');
  assert.match(block, /\.btn\.ws-act > svg \{\s*color: var\(--ws-ink\);/, 'the icon has the kind’s color');
  assert.match(block, /width: 26px;/);
  assert.match(block, /height: 26px;/, 'the tile height, and at least the 24 px target size');
  // Only the action shows: the label stays visually hidden (read out), and the hint stays the tooltip.
  assert.doesNotMatch(block, /ws-act-label|ws-hint/);
  const html = APPM.renderToStaticMarkup(
    APPM.createElement(APPM.WidgetState, { kind: 'empty', title: 'Game piece isn’t sent yet', hint: 'Many robots send this only while an OpMode runs.', icon: 'help', action: { label: 'Show me how', icon: 'help', onClick() {} } }),
  );
  assert.match(html, /<button type="button" class="btn small ws-act" title="Show me how">/);
  assert.match(html, /<span class="ws-act-label">Show me how<\/span>/);
});

// ------------------------------------------------------------------------------------------------ Readouts

test('Readouts: a fixed footer that would leave the rows under two rows scrolls with them instead', () => {
  assert.equal(APPM.MIN_ROWS_PX, 48);
  // A 3 x 4 card: 180 px with a one-line footer (28) leaves 148: fixed.
  assert.equal(APPM.footSqueezesRows(180, 28), false);
  // 110 px with a footer wrapped onto two lines (62) leaves 44: in the list.
  assert.equal(APPM.footSqueezesRows(110, 62), true);
  // Exactly 48 left is enough.
  assert.equal(APPM.footSqueezesRows(48 + 4 + 30, 30), false);
  // Not measured yet (0): no change.
  assert.equal(APPM.footSqueezesRows(0, 30), false);
  assert.equal(APPM.footSqueezesRows(120, 0), false);
  const css = read('src/widgets/basic/robotStatus.css');
  const i = css.indexOf('\n.rdout-scroll {');
  assert.match(css.slice(i, css.indexOf('}', i)), /min-height: min\(48px, 100%\);/, 'the scroll box floor (the whole card when it is shorter)');
  const tsx = read('src/widgets/basic/ReadoutsWidget.tsx');
  assert.match(tsx, /const footInList = hasFoot && \(height < FOOT_IN_LIST_PX \|\| squeezed\);/);
});

// ------------------------------------------------------------------------------------------------ Grid

const W = (id, x, y, w, h) => ({ id, x, y, w, h });
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('Grid reflowIntoCols: in a small window, a card moves up into the space above it that a moved card leaves', () => {
  const W = (id, x, y, w, h) => ({ id, x, y, w, h });
  // the default Tuning tab at 1366 px: the shot table goes below, and the Limelight card under it moves up
  const tuning = [W('fly', 0, 0, 10, 13), W('shots', 10, 0, 14, 6), W('ll', 10, 6, 7, 7)];
  assert.deepEqual(APPM.reflowIntoCols(tuning, 17, true), new Map([
    ['ll', { x: 10, y: 0, w: 7, h: 7 }],
    ['shots', { x: 0, y: 13, w: 14, h: 6 }],
  ]));
  assert.equal(APPM.reflowIntoCols(tuning, 17).has('ll'), false, 'beside the side panel it stays');
  // a gap the user left, and a card held by another one above it, stay
  const kept = APPM.reflowIntoCols([W('a', 0, 0, 5, 2), W('gap', 0, 5, 5, 2), W('hold', 10, 3, 4, 1), W('under', 10, 4, 4, 2), W('past', 10, 0, 10, 2)], 14, true);
  assert.equal(kept.has('gap'), false);
  assert.deepEqual([kept.get('hold')?.y, kept.get('under')?.y], [0, 1]);
});

test('Grid reflowIntoCols: only the cards past the columns move, inside them, clear of the others', () => {
  // 14 visible columns; a 17-column layout (the Setup tab at 1366 x 768 with the side panel open).
  const ws = [W('a', 0, 0, 5, 3), W('b', 5, 0, 5, 3), W('c', 10, 0, 7, 4), W('d', 0, 3, 5, 3), W('e', 13, 4, 4, 3), W('wide', 0, 7, 20, 2)];
  const out = APPM.reflowIntoCols(ws, 14);
  assert.deepEqual([...out.keys()].sort(), ['c', 'e', 'wide'], 'a, b, and d fit and stay');
  const shown = ws.map((w) => ({ ...w, ...(out.get(w.id) ?? {}) }));
  for (const s of shown) assert.ok(s.x >= 0 && s.x + s.w <= 14, `${s.id} inside the 14 columns: ${JSON.stringify(s)}`);
  for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) assert.ok(!overlap(shown[i], shown[j]), `${shown[i].id} and ${shown[j].id} do not overlap`);
  // c moves left to the right edge, on the first row from its own where it fits (b is in the way on row 0), and may
  // take e's saved cells (e is shown elsewhere too): not below everything.
  assert.deepEqual(out.get('c'), { x: 7, y: 3, w: 7, h: 4 }, 'as far right as it goes, as high as it fits');
  assert.equal(out.get('wide').w, 14, 'a card wider than the grid is shown as wide as the grid');
  assert.equal(out.get('wide').h, 2);
  assert.ok(out.get('e').y >= 4, 'a card goes at or below its own row');
  // The input is not changed (the saved layout is untouched).
  assert.deepEqual(ws[2], W('c', 10, 0, 7, 4));
  // From the left (a small window): c takes the first free spot of the lowest row it can, at the left edge.
  assert.deepEqual(APPM.reflowIntoCols([W('a', 0, 0, 10, 13), W('b', 10, 0, 7, 2), W('c', 17, 0, 7, 2), W('d', 17, 2, 7, 5)], 14, true), new Map([
    ['b', { x: 0, y: 13, w: 7, h: 2 }],
    ['c', { x: 7, y: 13, w: 7, h: 2 }],
    ['d', { x: 0, y: 15, w: 7, h: 5 }],
  ]));
  // Everything fits: nothing moves.
  assert.equal(APPM.reflowIntoCols([W('a', 0, 0, 5, 3)], 14).size, 0);
});

test('Grid settleOver: a card placed on a shown-elsewhere card\u2019s saved cells saves that card at its shown place', () => {
  const ws = [W('a', 0, 0, 5, 3), W('c', 10, 0, 7, 4)];
  const shown = APPM.reflowIntoCols(ws, 14);
  const cAt = shown.get('c');
  // A new card dropped on cells 10..13 of row 4 is clear of everything: nothing else is saved.
  assert.deepEqual(APPM.settleOver(ws, shown, [{ x: 10, y: 4, w: 3, h: 2 }]), []);
  // c's saved cells (10..16 of rows 0..3) are partly hidden under its shown place (7..13): a card landing on what is
  // left of them on screen saves c where it is shown.
  assert.deepEqual(APPM.settleOver(ws, shown, [{ x: 14, y: 0, w: 2, h: 2 }]), [{ i: 'c', ...cAt }]);
  // The card that moved is never settled by itself.
  assert.deepEqual(APPM.settleOver(ws, shown, [{ x: 14, y: 0, w: 2, h: 2 }], 'c'), []);
  // A chain: d's shown place covers e's saved cells, so saving d saves e too.
  const chain = [W('k', 0, 0, 10, 2), W('d', 8, 2, 8, 2), W('e', 4, 4, 12, 2)];
  const sh = APPM.reflowIntoCols(chain, 12);
  const got = APPM.settleOver(chain, sh, [{ x: 13, y: 2, w: 1, h: 1 }]);
  assert.ok(got.some((g) => g.i === 'd'), 'd is saved');
  if (overlap(sh.get('d'), chain[2])) assert.ok(got.some((g) => g.i === 'e'), 'and e, whose saved cells d now covers');
});

/** A small seeded random generator (the same layouts every run). */
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

test('Grid reflow and settle: any drop or move on free shown cells leaves a saved layout with no overlaps', () => {
  const rand = rng(7);
  for (let round = 0; round < 300; round++) {
    // A saved layout with no overlaps, up to 20 columns wide.
    const ws = [];
    for (let n = 0; n < 12; n++) {
      const w = 2 + Math.floor(rand() * 7);
      const h = 2 + Math.floor(rand() * 3);
      const r = { id: `w${n}`, x: Math.floor(rand() * (20 - w + 1)), y: Math.floor(rand() * 10), w, h };
      if (!ws.some((o) => overlap(o, r))) ws.push(r);
    }
    const cols = 8 + Math.floor(rand() * 8);
    const shownAt = APPM.reflowIntoCols(ws, cols);
    const shown = ws.map((w) => ({ ...w, ...(shownAt.get(w.id) ?? {}) }));
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) assert.ok(!overlap(shown[i], shown[j]), `round ${round}: shown cards overlap`);
    // A drop (a new card) or a move (an existing card) onto cells that are free on screen, inside the columns.
    const mover = rand() < 0.5 && ws.length ? ws[Math.floor(rand() * ws.length)] : null;
    let target = null;
    for (let tries = 0; tries < 200 && !target; tries++) {
      const w = 1 + Math.floor(rand() * Math.min(5, cols));
      const r = { x: Math.floor(rand() * (cols - w + 1)), y: Math.floor(rand() * 14), w, h: 1 + Math.floor(rand() * 3) };
      if (!shown.some((s) => s.id !== mover?.id && overlap(s, r))) target = r;
    }
    if (!target) continue;
    const settled = APPM.settleOver(ws, shownAt, [target], mover?.id);
    const saved = ws.map((w) => {
      const p = settled.find((s) => s.i === w.id);
      if (w.id === mover?.id) return { ...w, ...target };
      return p ? { ...w, x: p.x, y: p.y, w: p.w, h: p.h } : w;
    });
    if (!mover) saved.push({ id: 'new', ...target });
    for (let i = 0; i < saved.length; i++)
      for (let j = i + 1; j < saved.length; j++)
        assert.ok(!overlap(saved[i], saved[j]), `round ${round}: ${saved[i].id} and ${saved[j].id} overlap after ${mover ? `moving ${mover.id}` : 'a drop'} to ${JSON.stringify(target)}`);
  }
});

test('Grid: the reflow is for a scaled layout too wide for the window, and beside the side panel with Fit to window off; an edit saves only the card that moved', () => {
  const tsx = read('src/dashboard/Grid.tsx');
  assert.match(tsx, /const intoCols = tooWide \? [^:]+ : !scaled && view\.panel && view\.w > 0 \? fitCols : Infinity;/);
  assert.match(tsx, /savedCols > intoCols \? reflowIntoCols\(tab\.widgets, intoCols, scaled\) : null/);
  assert.match(tsx, /const panel = readLS\(SIDE_PANEL_VISIBLE_KEY\) === '1';/);
  assert.match(tsx, /else if \(!sameRect\(item, o\)\) \{\s*applyPositions\(tab\.id, \[item, \.\.\.settle\(\[item\], item\.i\)\]\);/, 'a click without a move saves nothing');
  assert.match(tsx, /if \(!reflowed\?\.size\) applyPositions\(tab\.id, l\);/, 'without a reflow, the grid saves as before');
});

// ------------------------------------------------------------------------------------------------ Shot table

test('Shot table: the speed header keeps its unit whole, and the live strip spreads its lines in a narrow card', () => {
  const tsx = read('src/widgets/special/ShotTableWidget.tsx');
  assert.match(tsx, /Speed <span className="th-unit">\{units\}<\/span>/, 'the unit is its own span, so the header never breaks inside it (UI audit SH5)');
  assert.match(tsx, /<ShotLive config=\{config\} rows=\{sorted\} narrow=\{narrow\} units=\{units\} \/>/);
  assert.match(read('src/widgets/special/ShotTableParts.tsx'), /style=\{narrow \? \{ justifyContent: 'space-between' \} : undefined\}/);
});
