// The Graph card's line options (src/widgets/basic/GraphWidget.tsx): a saved Graph config without the new fields
// renders the same card as before (the same markup, the on-graph pause button included), the options reach the chart,
// the legend gives a dashed line a dashed swatch and a right-axis line an "R" (never color alone), and a line option
// set back to its default is removed from the saved config, so trying an option and undoing it saves what was there.
// GraphWidget.tsx is bundled with esbuild into a fresh OS temp folder (React stays the real one) and rendered to static
// markup with react-dom/server; so are graphs.tsx and TimeChart.tsx of the base commit (item/s2 bb95fa0: no A2a, with the
// S2W9 legend wrap), to compare saved layouts with.  Nothing is written inside the repository.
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
const BASIC = path.join(APP, 'src/widgets/basic');
const BASE_COMMIT = 'bb95fa0';
const require = createRequire(import.meta.url);
let tmp;
let M; // today's GraphWidget.tsx and GraphSettings.tsx
let BASE; // the base commit's graphs.tsx (with its TimeChart), or null when git or the commit is not available

const slash = (p) => p.replace(/\\/g, '/');
const gitShow = (file) => execFileSync('git', ['show', `${BASE_COMMIT}:app/src/widgets/basic/${file}`], { cwd: APP, encoding: 'utf8' });

function baseAvailable() {
  try {
    for (const f of ['graphs.tsx', 'TimeChart.tsx']) execFileSync('git', ['cat-file', '-e', `${BASE_COMMIT}:app/src/widgets/basic/${f}`], { cwd: APP, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function bundle(graphsImports, out) {
  await build({
    stdin: {
      contents: [
        ...graphsImports.map((f) => `export * from ${f};`),
        `export { useRobot } from ${JSON.stringify(slash(path.join(APP, 'src/robot/store.ts')))};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'graphs.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    loader: { '.css': 'empty', '.svg': 'empty', '.png': 'empty' },
    nodePaths: [path.join(APP, 'node_modules')],
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        // The base files, read from git and resolved as if they still sat at their place in the tree (the base
        // graphs.tsx gets the base TimeChart; everything else is today's).
        name: 'base-files',
        setup(b) {
          b.onResolve({ filter: /^base:/ }, (a) => ({ path: a.path.slice(5), namespace: 'base' }));
          b.onResolve({ filter: /^\.\/TimeChart$/ }, (a) => (a.namespace === 'base' ? { path: 'TimeChart.tsx', namespace: 'base' } : undefined));
          // The base chart takes layoutMarkLabels from robot/events, which now has it in markPlot.
          b.onResolve({ filter: /robot\/events$/ }, (a) => (a.namespace === 'base' ? { path: path.join(APP, 'src/robot/markPlot.ts') } : undefined));
          b.onLoad({ filter: /.*/, namespace: 'base' }, (a) => ({ contents: gitShow(a.path), loader: 'tsx', resolveDir: BASIC }));
        },
      },
    ],
  });
  return require(out);
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-graph-options-'));
  // Just enough of a page for the theme store to set itself up (data-theme and the --series-N colors on <html>).
  globalThis.window ??= globalThis;
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.document ??= { documentElement: { dataset: {}, style: { setProperty() {} } }, addEventListener() {}, removeEventListener() {} };
  // React warns on every server render that layout effects do not run there; that is expected here.
  const error = console.error;
  console.error = (...a) => {
    if (!/useLayoutEffect does nothing on the server/.test(String(a[0]))) error(...a);
  };
  M = await bundle(['GraphWidget.tsx', 'GraphSettings.tsx'].map((f) => JSON.stringify(slash(path.join(BASIC, f)))), path.join(tmp, 'now.cjs'));
  BASE = baseAvailable() ? await bundle([`'base:graphs.tsx'`], path.join(tmp, 'base.cjs')) : null;
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

function render(config, G = M, size = { width: 400, height: 300 }) {
  // Server rendering reads the store's initial state (useSyncExternalStore's server snapshot): the values go there.
  Object.assign(G.useRobot.getInitialState().values, { 'Arm/Measured': 12.5, 'Arm/Setpoint': 20, 'Arm/AppliedVolts': 6.2 });
  return G.renderToStaticMarkup(G.createElement(G.graph.component, { config, ...size }));
}

/** Graph cards as layouts saved them before A2a. */
const LEGACY = [
  { series: [{ topic: 'Arm/Measured' }], windowSec: 10, showLegend: true },
  { series: [{ topic: 'Arm/Measured', color: '#ff0000', label: 'Arm' }, { topic: 'Arm/Setpoint', label: 'Target' }, { topic: '' }], windowSec: 5, yMin: 0, yMax: 40 },
  { series: [{ topic: 'Arm/Measured' }, { topic: 'Arm/Setpoint' }, { topic: 'Arm/AppliedVolts' }], windowSec: 10, showLegend: false },
  { series: [{ topic: 'Arm/Missing' }], windowSec: 10 },
  { series: [], windowSec: 10 },
];

/**
 * The on-graph Pause button became Freeze in 1.9.1 (C6: a word, not the ❚❚ glyph, so it does not read like pausing the
 * robot): the base comparison sets that one button aside and checks everything else is unchanged.
 */
const withoutFreeze = (html) => html.replace(/<button type="button" class="btn ghost small (?:icon )?bw-pause [^"]*"[^>]*>[^<]*<\/button>/g, '<button bw-pause/>');

test('saved Graph cards without the new fields render the same markup as the base commit', (t) => {
  if (!BASE) return t.skip(`git or commit ${BASE_COMMIT} is not available`);
  for (const config of LEGACY) {
    for (const size of [{ width: 400, height: 300 }, { width: 1000, height: 640 }, { width: 200, height: 70 }]) {
      assert.equal(withoutFreeze(render(config, M, size)), withoutFreeze(render(config, BASE, size)), `${JSON.stringify(config)} at ${size.width} x ${size.height}`);
    }
  }
  assert.deepEqual(M.graph.defaultConfig(), BASE.graph.defaultConfig());
  assert.deepEqual(M.graph.defaultConfig({ name: 'Arm/Measured', type: 'double' }), BASE.graph.defaultConfig({ name: 'Arm/Measured', type: 'double' }));
});

test('a saved Graph config keeps the on-graph Freeze button, and the new fields at their defaults change nothing', () => {
  const legacy = LEGACY[1];
  const html = render(legacy);
  assert.match(html, /<button type="button" class="btn ghost small bw-pause "[^>]*>Freeze<\/button>/, 'the on-graph Freeze button, a word');
  assert.doesNotMatch(html, /Pause the graph|❚❚|aria-pressed/, 'no Pause, and the word is the state');
  assert.match(html, /<canvas class="bw-chart" role="img" aria-label="Graph of Arm, Target over the last 5 seconds"/);
  assert.doesNotMatch(html, /bw-legend-axis|bw-swatch dashed/);
  const defaults = { ...legacy, zeroLine: undefined, rightLabel: undefined, series: legacy.series.map((s) => ({ ...s, dashed: false, stepped: false, axis: 'left' })) };
  assert.equal(render(defaults), html);
  // a fresh card from a dropped topic still saves only the old fields
  assert.deepEqual(M.graph.defaultConfig({ name: 'Arm/Measured', type: 'double' }), { series: [{ topic: 'Arm/Measured' }], windowSec: 10, showLegend: true });
});

test('the options reach the chart and the legend: dashed swatch, "R" for the right axis, the Freeze button stays', () => {
  const html = render({
    series: [
      { topic: 'Arm/Setpoint', label: 'Setpoint', dashed: true, stepped: true },
      { topic: 'Arm/Measured', label: 'Measured' },
      { topic: 'Arm/AppliedVolts', label: 'Volts', axis: 'right' },
    ],
    windowSec: 5,
    zeroLine: true,
    rightLabel: 'Applied volts',
  });
  assert.match(html, /aria-label="Graph of Setpoint, Measured, with Volts on the right axis \(Applied volts\), over the last 5 seconds"/);
  assert.match(html, /class="bw-swatch dashed" style="background:linear-gradient\(90deg,/);
  assert.equal((html.match(/class="bw-legend-axis"/g) ?? []).length, 1);
  assert.match(html, /<span class="sr-only">right axis<\/span>/);
  // an optioned chip may shorten its name on a narrow card: the tooltip has the full name, the topic, and the axis
  assert.match(html, /title="Volts: Arm\/AppliedVolts, right axis"/);
  assert.match(html, /title="Setpoint: Arm\/Setpoint"/);
  assert.equal((html.match(/data-audit-allow-truncate/g) ?? []).length, 3, 'every chip that shows its name (the S2W9 legend wrap)');
  assert.match(html, />Freeze<\/button>/);
  // with every line on the right there is one axis (on the left): no "R"
  const allRight = render({ series: [{ topic: 'Arm/Measured', axis: 'right' }, { topic: 'Arm/Setpoint', axis: 'right' }], windowSec: 5 });
  assert.doesNotMatch(allRight, /bw-legend-axis/);
  assert.match(allRight, /aria-label="Graph of Arm\/Measured, Arm\/Setpoint over the last 5 seconds"/);
});

test('withLineOptions: a default option is removed, so trying an option and undoing it saves the line as before', () => {
  const line = { topic: 'Arm/Setpoint', label: 'Target', color: '#ff0000' };
  assert.deepEqual(M.withLineOptions(line, { dashed: true }), { ...line, dashed: true });
  assert.deepEqual(M.withLineOptions(M.withLineOptions(line, { dashed: true }), { dashed: false }), line);
  assert.deepEqual(M.withLineOptions(M.withLineOptions(line, { axis: 'right' }), { axis: 'left' }), line);
  assert.deepEqual(M.withLineOptions(M.withLineOptions(line, { stepped: true }), { stepped: false }), line);
  assert.deepEqual(M.withLineOptions(line, { axis: 'right', stepped: true }), { ...line, axis: 'right', stepped: true });
});

test('settings: each line has a named axis choice and Dashed and Stepped boxes; the right axis label shows only with a right line', () => {
  const settings = (config) => M.renderToStaticMarkup(M.createElement(M.graph.settings, { config, setConfig() {} }));
  const plain = settings({ series: [{ topic: 'Arm/Measured' }, { topic: 'Arm/Setpoint', dashed: true, stepped: true }], windowSec: 5 });
  for (const n of [1, 2]) {
    assert.match(plain, new RegExp(`role="radiogroup" aria-label="Axis of line ${n}"`));
    // every line's boxes say which line they belong to (not two identical "Dashed" names)
    assert.match(plain, new RegExp(`Dashed<span class="sr-only">, line ${n}</span>`));
    assert.match(plain, new RegExp(`Stepped<span class="sr-only">, line ${n}</span>`));
  }
  assert.equal((plain.match(/type="checkbox" checked=""/g) ?? []).length, 3, 'line 2 dashed and stepped, and the legend');
  assert.doesNotMatch(plain, /Right axis label/);
  assert.match(plain, /Show a line at zero/);
  assert.match(plain, /Empty = automatic\./);
  assert.doesNotMatch(plain, /Left axis\. Empty/);
  const split = settings({ series: [{ topic: 'Arm/Measured' }, { topic: 'Arm/AppliedVolts', axis: 'right' }], windowSec: 5, rightLabel: 'Applied volts' });
  assert.match(split, /Right axis label/);
  assert.match(split, /value="Applied volts"/);
  assert.match(split, /Left axis\. Empty = automatic\./);
});
