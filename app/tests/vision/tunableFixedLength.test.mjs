// The tunable editor's fixed-length rule (item 7c C10 and S30): a 1-D array field with fixedLength (an OpenCV Scalar or
// Rect, or a final 1-D array) offers no add and no remove and says "Fixed length: N values" where the add control was;
// every other array keeps both, and a table keeps its rows.  The pure rule (arrayLengthRule) and the rendered editor:
// TunableEditor.tsx is bundled with esbuild into a fresh OS temp folder and rendered with react-dom/server.  Nothing
// is written inside the repository.  Synthetic fields only.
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
  globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(performance.now()), 0);
  globalThis.cancelAnimationFrame ??= (h) => clearTimeout(h);
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-fixed-length-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { TunableEditor, arrayLengthRule } from ${src('src/components/tunables/TunableEditor.tsx')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'fixedLength.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.json': 'json' },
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

const field = (name, type, value, extra = {}) => ({
  id: `Vision.Pipeline.${name}`,
  group: 'Vision.Pipeline',
  name,
  className: 'org.example.Vision$Pipeline',
  type,
  value,
  defaultValue: value,
  saved: false,
  modified: false,
  ...extra,
});
const render = (f) => M.renderToStaticMarkup(M.createElement(M.TunableEditor, { field: f }));

test('arrayLengthRule: a positive whole fixedLength hides add and remove, with the words; anything else keeps them', () => {
  assert.deepEqual(M.arrayLengthRule({ fixedLength: 3 }), { resizable: false, note: 'Fixed length: 3 values' });
  assert.deepEqual(M.arrayLengthRule({ fixedLength: 4 }), { resizable: false, note: 'Fixed length: 4 values' });
  assert.deepEqual(M.arrayLengthRule({ fixedLength: 1 }), { resizable: false, note: 'Fixed length: 1 value' });
  for (const f of [{}, { fixedLength: undefined }, { fixedLength: 0 }, { fixedLength: -2 }, { fixedLength: 2.5 }]) {
    assert.deepEqual(M.arrayLengthRule(f), { resizable: true, note: null }, JSON.stringify(f));
  }
});

test('a fixed-length array (a Sim/Color-style double[3]) renders no add and no remove, and says why', () => {
  const html = render(field('lower', 'double[]', [15, 100, 100], { fixedLength: 3 }));
  assert.doesNotMatch(html, /\+ Add/);
  assert.doesNotMatch(html, /Remove element/);
  assert.doesNotMatch(html, /class="tn-x"/);
  assert.match(html, /tn-fixed-note[^>]*>.*Fixed length: 3 values<\/span>/s);
  assert.equal((html.match(/aria-label="lower\[\d\]"/g) || []).length, 3, 'each value is still editable');
});

test('a Scalar (double[4]) and a Rect (int[4]) with fixedLength 4 also hide add and remove', () => {
  for (const f of [field('scalar', 'double[]', [0, 0, 0, 0], { fixedLength: 4 }), field('rect', 'int[]', [0, 0, 320, 240], { fixedLength: 4 })]) {
    const html = render(f);
    assert.doesNotMatch(html, /\+ Add|Remove element/);
    assert.match(html, /Fixed length: 4 values/);
  }
});

test('an array without fixedLength keeps add and remove', () => {
  const html = render(field('gains', 'double[]', [1, 2]));
  assert.match(html, /\+ Add/);
  assert.equal((html.match(/aria-label="Remove element \d"/g) || []).length, 2);
  assert.doesNotMatch(html, /Fixed length/);
  const empty = render(field('none', 'int[]', []));
  assert.match(empty, /Empty list/);
  assert.match(empty, /\+ Add/);
});

test('a table keeps its add and remove row controls', () => {
  const html = render(field('table', 'double[][]', [[1, 2], [3, 4]]));
  assert.match(html, /\+ Add row/);
  assert.match(html, /Remove row 0/);
  assert.doesNotMatch(html, /Fixed length/);
});
