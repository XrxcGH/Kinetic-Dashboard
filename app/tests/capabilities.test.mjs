// Capability metadata on registry entries (plan item 12 prerequisite P21; shared/program/types.ts listedFor,
// src/dashboard/registry.ts, src/pages/index.ts): a fake platform without opModeControl hides the OpMode controls, the
// FTC Robot Controller keeps every widget (the same objects but the OpMode card), and `programs` filters by program.  The
// widget registry is bundled with esbuild into an OS temp folder with browser stand-ins; nothing is written inside the
// repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { CAPABILITIES, FTC_RC_CAPABILITIES, listedFor, meetsRequirements } from '../shared/program/types.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const slash = (p) => p.replace(/\\/g, '/');
let tmp;
let R; // dashboard/registry.ts plus the two widget lists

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
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(() => cb(performance.now()), 0);
  globalThis.devicePixelRatio ??= 1;
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-capabilities-'));
  installBrowserStandIns();
  const out = path.join(tmp, 'registry.cjs');
  await build({
    stdin: {
      contents: [
        `export { allWidgets, widgetDef, widgetsFor, WIDGET_REQUIRES } from ${JSON.stringify(slash(path.join(APP, 'src/dashboard/registry.ts')))};`,
        `export { basicWidgets } from ${JSON.stringify(slash(path.join(APP, 'src/widgets/basic')))};`,
        `export { specialWidgets } from ${JSON.stringify(slash(path.join(APP, 'src/widgets/special')))};`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'capabilities.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    nodePaths: [path.join(APP, 'node_modules')],
    logLevel: 'error',
    absWorkingDir: APP,
  });
  R = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test('meetsRequirements and listedFor', () => {
  assert.ok(meetsRequirements(undefined, []));
  assert.ok(meetsRequirements([], []));
  assert.ok(meetsRequirements(['nt4'], ['nt4', 'robotFiles']));
  assert.ok(!meetsRequirements(['nt4', 'opModeControl'], ['nt4']));
  const entries = [{ id: 'a' }, { id: 'b', programs: ['frc'] }, { id: 'c', requires: ['opModeControl'] }, { id: 'd', programs: ['ftc', 'frc'], requires: ['nt4'] }];
  assert.deepEqual(listedFor(entries, 'ftc', CAPABILITIES).map((e) => e.id), ['a', 'c', 'd']);
  assert.deepEqual(listedFor(entries, 'frc', ['nt4']).map((e) => e.id), ['a', 'b', 'd']);
  assert.deepEqual(listedFor(entries, 'ftc', FTC_RC_CAPABILITIES).map((e) => e.id), ['a', 'c']);
});

test('a fake platform without opModeControl hides the OpMode controls', () => {
  const fake = CAPABILITIES.filter((c) => c !== 'opModeControl');
  const shown = R.widgetsFor('ftc', fake).map((w) => w.type);
  assert.ok(!shown.includes('opmode-control'));
  assert.equal(shown.length, R.allWidgets.length - 1);
  assert.deepEqual(R.widgetDef('opmode-control').requires, ['opModeControl']);
});

test('FTC on the FTC Robot Controller offers every widget, in order, as the same definitions', () => {
  const ftc = R.widgetsFor();
  assert.deepEqual(ftc.map((w) => w.type), R.allWidgets.map((w) => w.type));
  const raw = [...R.basicWidgets, ...R.specialWidgets];
  assert.deepEqual(R.allWidgets.map((w) => w.type), raw.map((w) => w.type));
  raw.forEach((w, i) => {
    if (R.WIDGET_REQUIRES[w.type]) {
      // a copy that adds `requires` and nothing else
      const { requires, ...rest } = R.allWidgets[i];
      assert.deepEqual(requires, R.WIDGET_REQUIRES[w.type]);
      assert.deepEqual(Object.keys(rest).sort(), Object.keys(w).sort());
      for (const k of Object.keys(w)) assert.equal(rest[k], w[k], `${w.type}.${k}`);
    } else assert.equal(R.allWidgets[i], w, w.type);
  });
  for (const type of Object.keys(R.WIDGET_REQUIRES)) assert.ok(R.widgetDef(type), `${type} is a widget`);
});

test('pages carry programs and requires, and pagesFor filters with listedFor; 1.x pages set neither', () => {
  const src = fs.readFileSync(path.join(APP, 'src/pages/index.ts'), 'utf8');
  assert.match(src, /programs\?: ProgramId\[\];/);
  assert.match(src, /requires\?: Capability\[\];/);
  assert.match(src, /export function pagesFor\(program: ProgramId, have: readonly Capability\[\], list: readonly PageDef\[\] = pages\): PageDef\[\] \{\n\s+return listedFor\(list, program, have\);/);
  const list = src.slice(src.indexOf('export const pages: PageDef[] = ['), src.indexOf('];', src.indexOf('export const pages: PageDef[] = [')));
  assert.doesNotMatch(list, /programs:|requires:/, 'no 1.x page is filtered');
  // the navigation is not filtered by program yet (plan S2 wires it)
  const nav = src.slice(src.indexOf('export function useNavPages'));
  assert.doesNotMatch(nav, /pagesFor|listedFor/);
});
