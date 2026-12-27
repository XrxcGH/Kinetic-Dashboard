// S2W9 widget fit: the Dashboard widget fixes behind the S2W8 audit findings, tested as behavior where the code is a
// pure DOM rule and guarded as source where it is layout.
//   Graph legend   a chip wraps its value under its name instead of cutting the name (only a name wider than the
//                  whole legend is shortened, with the full name and the topic in the tooltip); chips past the legend's
//                  height cap are hidden whole (fitLegendChips), never cut
//   WidgetState    a hint longer than the lines its size tier gives it is dropped from view (fitStateHint, data-hint-fit)
//                  so empty states (Readouts' "No readouts yet", Auto choices' "No choosers on this robot", and the
//                  rest) step down instead of clipping; the compact one-row form is untouched
//   Match timer    the digits leave the 4 px gaps and their text box inside the card's padding
//   Tunables       8 px between the header's lines and before the first group (the same as between groups); a matrix
//                  wider than its cell shows the summary and the link instead of scrolling sideways
// The widgets are .tsx (no JSX in node --test), so this bundles them with esbuild into a fresh OS temp folder; nothing
// is written inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { readCss } from './helpers/css.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

/** Server rendering needs no real DOM; a permissive stand-in answers the browser calls some modules make at load. */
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
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-widget-fit-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { fitLegendChips } from ${src('src/widgets/basic/GraphWidget.tsx')};`,
        `export { fitStateHint, WidgetState } from ${src('src/widgets/basic/common.tsx')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'widgetFit.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  installBrowserStandIns();
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(css, selector) {
  const i = css.indexOf(`\n${selector} {`);
  assert.ok(i >= 0, `no rule for ${selector}`);
  return css.slice(i, css.indexOf('}', i));
}

// ------------------------------------------------------------------------------------------------ graph legend

/** A legend chips box: chips at [top, height] in a box `clientHeight` tall (its max-height). */
function chipsBox(clientHeight, chips) {
  return { clientHeight, children: chips.map(([offsetTop, offsetHeight]) => ({ offsetTop, offsetHeight, style: { opacity: '0' } })) };
}

test('fitLegendChips: every chip that fits is shown, and the first chip past the cap and all after it are hidden whole', () => {
  // Row 1: two one-line chips; row 2: a chip whose value wrapped (46 px) that ends past the 58 px cap, then one more.
  const box = chipsBox(58, [
    [0, 27],
    [0, 27],
    [31, 46],
    [31, 27],
  ]);
  M.fitLegendChips(box);
  assert.deepEqual(
    box.children.map((c) => c.style.opacity),
    ['', '', '0', '0'],
    'a chip is never shown cut by the cap, and no chip shows after a hidden one',
  );
  assert.ok(box.children.every((c) => c.style.visibility === undefined), 'hidden chips stay in the accessibility tree (no visibility: hidden)');
  // A taller cap (a tall card) shows them all again: the earlier marks are cleared first.
  box.clientHeight = 77;
  M.fitLegendChips(box);
  assert.deepEqual(
    box.children.map((c) => c.style.opacity),
    ['', '', '', ''],
  );
});

test('legend chips wrap the value under the name instead of cutting the name, with the full name in the tooltip', () => {
  const css = readCss('widgets/basic/basic.css');
  const chip = rule(css, '.bw-legend-chip');
  assert.match(chip, /flex-wrap: wrap;/, 'the value wraps to a second line of the chip');
  assert.match(chip, /min-height: 27px;/, 'one line is still 27 px; a wrapped chip grows');
  assert.doesNotMatch(chip, /\n\s*height: 27px;/, 'no fixed height that would cut a wrapped chip');
  assert.match(rule(css, '.bw-legend-name'), /min-width: 0;/, 'the name group may shrink, but only when it is alone on its line');
  assert.match(rule(css, '.bw-legend-chips'), /overflow: hidden;/);
  const tsx = read('src/widgets/basic/GraphWidget.tsx');
  const legend = tsx.slice(tsx.indexOf('function LegendValue'), tsx.indexOf('const LEGEND_ROW_H'));
  assert.match(legend, /data-audit-allow-truncate=\{compact \? undefined : ''\}/, 'a shortened name is an intended, tooltipped truncation');
  assert.match(legend, /const where = s\.topic\.includes\(name\) \? s\.topic : `\$\{name\}: \$\{s\.topic\}`;/, 'the tooltip has the full name and the topic');
  assert.match(legend, /missingTitle\(s\.topic, true, name\)\}\\n\$\{where\}\./, 'the missing tooltip names the line');
  assert.match(tsx, /fitLegendChips\(el\.firstElementChild\)/, 'the graph fits the chips each time it measures the legend');
  assert.match(tsx, /style=\{\{ maxHeight: legendCap \}\}/);
});

// ------------------------------------------------------------------------------------------------ WidgetState hint

/** A WidgetState root with a hint of the given sizes in its .ws-in, and the .ws-in's other children at [top, bottom]. */
function stateRoot({ hint = { sh: 34, ch: 34, sw: 200, cw: 200 }, position = 'static', inner = [0, 200], kids = [] } = {}) {
  const box = { top: inner[0], bottom: inner[1], height: inner[1] - inner[0] };
  const children = kids.map(([top, bottom]) => ({ getBoundingClientRect: () => ({ top, bottom, height: bottom - top }) }));
  const parent = { getBoundingClientRect: () => box, children };
  const hintEl = hint && { scrollHeight: hint.sh, clientHeight: hint.ch, scrollWidth: hint.sw, clientWidth: hint.cw, parentElement: parent, position };
  return { dataset: {}, querySelector: (s) => (s === '.ws-hint' ? hintEl : null) };
}

test('fitStateHint: a hint cut by its line clamp, or one that pushes the button out of the card, is dropped from view', () => {
  globalThis.getComputedStyle = (el) => ({ position: el.position ?? 'static' });
  const fits = stateRoot({ kids: [[40, 84], [92, 126], [136, 164]] });
  M.fitStateHint(fits);
  assert.equal(fits.dataset.hintFit, undefined, 'a hint that fits stays');

  const clamped = stateRoot({ hint: { sh: 65, ch: 34, sw: 200, cw: 200 }, kids: [[40, 84], [92, 126]] });
  M.fitStateHint(clamped);
  assert.equal(clamped.dataset.hintFit, 'off', 'two of four lines shown: dropped');

  const ellipsis = stateRoot({ hint: { sh: 17, ch: 17, sw: 340, cw: 220 } });
  M.fitStateHint(ellipsis);
  assert.equal(ellipsis.dataset.hintFit, 'off', 'a one-line hint ending in an ellipsis: dropped');

  const pushed = stateRoot({ inner: [0, 150], kids: [[20, 64], [70, 104], [140, 168]] });
  M.fitStateHint(pushed);
  assert.equal(pushed.dataset.hintFit, 'off', 'the button would be cut: the hint goes first');

  // The tier already hides the hint (tiny, row, medium): nothing to do, and an earlier mark is cleared.
  const hidden = stateRoot({ hint: { sh: 65, ch: 1, sw: 1, cw: 1 }, position: 'absolute' });
  hidden.dataset.hintFit = 'off';
  M.fitStateHint(hidden);
  assert.equal(hidden.dataset.hintFit, undefined);

  // No hint at all.
  const none = stateRoot({ hint: null });
  M.fitStateHint(none);
  assert.equal(none.dataset.hintFit, undefined);
});

test('WidgetState for widgets: a fit mark after the state, except in the compact one-row form', () => {
  const html = M.renderToStaticMarkup(M.createElement(M.WidgetState, { kind: 'empty', title: 'No readouts yet', hint: 'This robot does not send these rows yet.' }));
  assert.match(html, /^<div class="ws ws-empty"/, 'the state itself is unchanged');
  assert.match(html, /This robot does not send these rows yet\./, 'the hint is still real text (read out, and in the tooltip)');
  assert.match(html, /<span hidden="" class="ws-fit-mark"><\/span>$/);
  const compact = M.renderToStaticMarkup(M.createElement(M.WidgetState, { kind: 'offline', compact: true, title: 'Connect to the robot to run OpModes.' }));
  assert.doesNotMatch(compact, /ws-fit-mark/, 'the compact form shows no hint and keeps its siblings (.ws-pending + …) as they were');
  const css = readCss('widgets/basic/basic.css');
  const off = rule(css, ".ws[data-hint-fit='off'] .ws-hint");
  assert.match(off, /position: absolute;/);
  assert.match(off, /clip: rect\(0, 0, 0, 0\);/, 'visually hidden, not display: none, so it is still read out');
});

test('widgets take WidgetState from widgets/basic/common (the fitting one)', () => {
  const dir = path.join(APP, 'src/widgets');
  const stray = [];
  for (const sub of ['basic', 'special'])
    for (const f of fs.readdirSync(path.join(dir, sub)).filter((n) => /\.tsx?$/.test(n))) {
      const text = fs.readFileSync(path.join(dir, sub, f), 'utf8');
      if (f === 'common.tsx') continue;
      if (/import\s*\{[^}]*\bWidgetState\b[^}]*\}\s*from\s*'[^']*components\/WidgetState'/.test(text)) stray.push(`${sub}/${f}`);
    }
  assert.deepEqual(stray, []);
});

// ------------------------------------------------------------------------------------------------ match timer, Tunables

test('Match timer: the digits are sized to the height left after the pill, the bar, and the gaps', () => {
  const tsx = read('src/widgets/basic/robot.tsx');
  assert.match(tsx, /const gaps = \(parts - 1\) \* 4;/);
  assert.match(tsx, /height - pillH - \(bar \? 10 : 0\) - gaps\)/, 'one pixel of font size per pixel left, so the text box stays in the padding');
});

test('Tunables: even 8 px gaps in the header and before the first group; a matrix that would scroll sideways shows its summary', () => {
  const tsx = read('src/widgets/special/TunablesWidget.tsx');
  assert.match(tsx, /header: \{ flex: 'none', display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 8px 0' \}/);
  assert.match(tsx, /margin: '8px 0 2px'/, 'the group heading keeps its 8 px top margin');
  assert.match(tsx, /const summary = isArray && \(!arraysInline \|\| matrixTooWide\) \? formatTunableValue\(field\.value\) : '';/);
  assert.match(tsx, /sc\.scrollWidth > sc\.clientWidth \+ 1/);
});

// ------------------------------------------------------------------------------------------------ testing graph

test('the Testing tab graph draws its setpoint dashed and stepped', async () => {
  const { slotDef } = await import('../src/dashboard/defaultTabDefs.ts');
  assert.deepEqual(slotDef('testing.graph').config.series[0], { topic: '', dashed: true, stepped: true });
});
