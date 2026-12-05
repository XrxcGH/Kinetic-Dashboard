// No-go areas on route sheets (REQUIREMENTS gap 2, AUTO-BUILDER-SPEC section 5b, CONTROLLERS-SPEC section 8): the
// project's areas reach every route sheet through RouteSheetData.keepOuts and are drawn by the Field widget's own code
// (drawFieldScene -> drawKeepOutAreas: hatched, outlined, and named on a chip placed by the sheet's Placer); the legend
// lists "No-go area" only when the sheet draws at least one.  Auto Builder autos and paths follow the export's "Show
// no-go areas" switch (on by default); the Field widget's sheets follow the widget's own toggle.
// field/fieldSheet.ts draws on a DOM canvas, so it is bundled with esbuild into a fresh OS temp folder with stand-ins
// for React, the theme, and the IPC bridge, and drawn on a recording fake canvas.  Nothing is written in the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ROUTE_SHEET_DEFAULTS, sheetKeepOutScene } from '../src/field/fieldSheetLayout.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8').replace(/\r\n/g, '\n');

const REACT_STUB = `
export function useRef(v) { return { current: v }; }
export function useState(v) { return [v, () => {}]; }
export function useEffect() {}
export function useLayoutEffect() {}
export function useCallback(fn) { return fn; }
export function useSyncExternalStore(sub, get) { return get(); }
export default {};
`;
const THEME_STUB = `
export const SERIES_COLORS = ['#111111', '#222222'];
export function cssVar() { return ''; }
export function seriesColors() { return SERIES_COLORS; }
export function useTheme(sel) { return sel({ theme: 'ink' }); }
`;
const IPC_STUB = `export const isElectron = false; export const native = {}; export function openExternal() {}`;

/** The hatch pattern the fake context hands out (keepOutDraw's hatch() and the legend glyph fill with it). */
const PATTERN = Object.freeze({ pattern: 'hatch' });

/** Fake canvases: each context records its calls with the fill style in effect. */
let canvases = [];
function fakeCanvas() {
  const log = [];
  const state = { fillStyle: '#000', strokeStyle: '#000', font: '10px sans-serif', lineWidth: 1, globalAlpha: 1 };
  const canvas = { width: 300, height: 150, dataset: {}, style: {}, log };
  const ctx = new Proxy(state, {
    get(t, k) {
      if (k === 'canvas') return canvas;
      if (k === 'measureText') return (s) => ({ width: String(s).length * 6.5, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (k === 'createPattern') return () => PATTERN;
      if (k === 'getLineDash') return () => [];
      if (k === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
      if (k in t) return t[k];
      return (...args) => {
        log.push({ op: k, args, fillStyle: t.fillStyle, strokeStyle: t.strokeStyle });
      };
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
  canvas.getContext = () => ctx;
  canvases.push(canvas);
  return canvas;
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-sheet-keepouts-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [`export { renderRouteSheet, routeSheetLayout } from ${src('src/field/fieldSheet.ts')};`, `export { parseRoutePlan } from ${src('src/field/routePlan.ts')};`].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'sheet.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false' },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'stand-ins',
        setup(b) {
          b.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, () => ({ path: 'react', namespace: 'stub' }));
          b.onResolve({ filter: /lib[\\/]theme$|^\.\/theme$/ }, () => ({ path: 'theme', namespace: 'stub' }));
          b.onResolve({ filter: /^\.\/ipc$/ }, () => ({ path: 'ipc', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({
            contents: a.path === 'react' ? REACT_STUB : a.path === 'theme' ? THEME_STUB : IPC_STUB,
            loader: 'js',
          }));
        },
      },
    ],
  });
  globalThis.window ??= globalThis;
  globalThis.devicePixelRatio = 1;
  globalThis.document = { documentElement: { dataset: {}, style: { setProperty() {} } }, createElement: () => fakeCanvas() };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------------------ fixtures

const area = (o) => ({ marginIn: 0, alliance: 'both', autoOnly: false, enabled: true, circle: null, poly: null, ...o });
/** Two areas in Pedro inches: a rectangle by the wall and a round one in the middle. */
const TWO = [
  area({ id: 'a', name: 'Wall stack', poly: [[0, 60], [18, 60], [18, 84], [0, 84]], marginIn: 2 }),
  area({ id: 'b', name: 'Center post', circle: { x: 72, y: 72, r: 9 } }),
];

const FIELD = { S: 144, tiles: 6, presetId: 'plain', frame: 'pedro', rot: 0, mirror: false, robotW: 18, robotL: 18 };
const PLAN = {
  name: 'Close 3',
  frame: 'pedro',
  alliance: 'red',
  steps: [
    { kind: 'start', pose: [120, 24, 0], t0: 0 },
    { kind: 'drive', label: 'To the goal', path: [120, 24, 110, 40, 100, 60], t0: 0, t1: 2 },
    { kind: 'score', label: 'Shoot 3', pose: [100, 60, 0], count: 3, t0: 2, t1: 3 },
    { kind: 'park', pose: [100, 60, 0], t0: 3, t1: 4 },
  ],
};
const ENV = { team: 'Team 12345', colors: '', date: null };
const opts = (o = {}) => ({ ...ROUTE_SHEET_DEFAULTS, ...o });
const data = (keepOuts) => ({ plan: M.parseRoutePlan(PLAN), name: 'Close 3', topic: 'Auto', field: FIELD, keepOuts });
const auto = (areas, alliance = 'red') => ({ areas, alliance, autoNow: true, byOption: true });

/** Draws a sheet and returns the call log of the sheet canvas (not the scratch canvases). */
function draw(d, o = opts(), theme = 'print') {
  canvases = [];
  const canvas = M.renderRouteSheet(d, o, theme, 1, undefined, ENV);
  return canvas.log;
}
const hatchFills = (log) => log.filter((c) => c.op === 'fill' && c.fillStyle === PATTERN).length;
const texts = (log) => log.filter((c) => c.op === 'fillText').map((c) => String(c.args[0]));

// ------------------------------------------------------------------------------------------------ the rule

test('sheetKeepOutScene: none given or none turned on draws nothing; the option decides only for project files', () => {
  assert.equal(ROUTE_SHEET_DEFAULTS.showKeepOuts, true, '"Show no-go areas" is on by default');
  assert.equal(sheetKeepOutScene(null, opts()), null);
  assert.equal(sheetKeepOutScene(undefined, opts()), null);
  assert.equal(sheetKeepOutScene(auto([]), opts()), null, 'a project without areas');
  assert.equal(sheetKeepOutScene(auto(TWO.map((k) => ({ ...k, enabled: false }))), opts()), null, 'every area turned off');
  const on = sheetKeepOutScene(auto(TWO), opts());
  assert.deepEqual(on, { areas: TWO, alliance: 'red', autoNow: true });
  assert.equal(sheetKeepOutScene(auto(TWO), opts({ showKeepOuts: false })), null, 'autos and paths follow "Show no-go areas"');
  const view = { areas: TWO, alliance: 'blue', autoNow: false, byOption: false };
  assert.deepEqual(sheetKeepOutScene(view, opts({ showKeepOuts: false })), { areas: TWO, alliance: 'blue', autoNow: false }, 'a Field view sheet follows the view, not the export option');
});

// ------------------------------------------------------------------------------------------------ drawn sheets

test('a project with two no-go areas: the sheet draws both (hatched, named) and lists "No-go area" in the legend', () => {
  for (const theme of ['print', 'paper', 'ink']) {
    const log = draw(data(auto(TWO)), opts(), theme);
    const t = texts(log);
    // two areas hatched on the field, and the legend glyph
    assert.equal(hatchFills(log), 3, `${theme}: both areas and the legend glyph are hatched`);
    assert.ok(t.includes('Wall stack'), `${theme}: the first area is named`);
    assert.ok(t.includes('Center post'), `${theme}: the second area is named`);
    assert.equal(t.filter((x) => x === 'No-go area').length, 1, `${theme}: one "No-go area" legend row`);
    assert.ok(log.some((c) => c.op === 'arc' && Math.abs(c.args[2] - 9 * (1080 - 20) / 144) < 8), `${theme}: the round area is drawn as a circle`);
  }
});

test('an area of the other alliance is drawn muted and dashed (not hatched) and still named with its scope', () => {
  const areas = [TWO[0], { ...TWO[1], alliance: 'blue' }];
  const log = draw(data(auto(areas, 'red')));
  assert.equal(hatchFills(log), 2, 'the red sheet hatches the area that applies, and the legend glyph');
  assert.ok(log.some((c) => c.op === 'setLineDash' && Array.isArray(c.args[0]) && c.args[0].length === 2 && c.args[0][0] === 6), 'the other area is dashed');
  assert.ok(texts(log).includes('Center post · blue only'), 'its chip says whose area it is');
});

test('a project without no-go areas: nothing is drawn and the legend has no "No-go area" row', () => {
  for (const ko of [null, undefined, auto([]), auto(TWO.map((k) => ({ ...k, enabled: false })))]) {
    const log = draw(data(ko));
    assert.equal(hatchFills(log), 0, 'no hatch');
    assert.ok(!texts(log).includes('No-go area'), 'no legend row');
    assert.ok(!texts(log).includes('Wall stack'), 'no area names');
  }
  const off = draw(data(auto(TWO)), opts({ showKeepOuts: false }));
  assert.equal(hatchFills(off), 0, '"Show no-go areas" off: none drawn');
  assert.ok(!texts(off).includes('No-go area'), 'and no legend row');
});

test('the legend slot grows by one row when the sheet draws no-go areas', () => {
  const without = M.routeSheetLayout(data(null), opts(), 'print', ENV);
  const withAreas = M.routeSheetLayout(data(auto(TWO)), opts(), 'print', ENV);
  assert.ok(without.legend && withAreas.legend);
  assert.ok(withAreas.legend.h > without.legend.h, 'one more legend row');
});

// ------------------------------------------------------------------------------------------------ callers (source rules)

test('every route sheet caller hands the project areas to the sheet with the shared drawing code', () => {
  const sheet = read('src/field/fieldSheet.ts');
  assert.match(sheet, /keepOuts: sheetKeepOutScene\(data\.keepOuts, opts\)/, 'the scene gets the areas (no second drawing routine)');
  const code = sheet.replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /drawKeepOutAreas|hatch\(/, 'fieldSheet.ts draws no areas itself: drawFieldScene does');
  assert.match(sheet, /if \(scene\.keepOuts\) out\.legendKinds\.add\('nogo'\)/);

  const routes = read('src/autobuilder/exportRoutes.ts');
  assert.match(routes, /keepOuts: projectSheetKeepOuts\(project, a\)/, 'Auto Builder autos and paths carry the project areas for their alliance');
  assert.match(routes, /projectToField\(project, /, 'converted to Pedro inches as the Field widget gets them');
  assert.match(routes, /byOption: true/);

  const widget = read('src/widgets/special/FieldWidget.tsx');
  const at = widget.indexOf('function viewSheetSources(');
  const body = widget.slice(at, widget.indexOf('\n}\n', at));
  assert.match(body, /c\.showKeepOuts && project && keepOutsFit\(project, S\)/, 'the Field widget follows its own "Show no-go areas" and the field size check');
  assert.match(body, /byOption: false/);
  assert.match(body, /keepOuts,\n {4}\};/, 'each live route sheet carries them');
  assert.match(body, /empty: \{[^}]*keepOuts \}/, 'and the field without a route');

  const adapter = read('src/components/export/routeSheetAdapter.ts');
  assert.match(adapter, /label: 'Show no-go areas', kind: 'switch'/);
  assert.match(adapter, /if \(!cfg\.live\) fields\.push\(KEEP_OUTS_FIELD\)/, 'the switch shows for project files, not for live views');

  const all = read('src/components/export/ExportAllDialog.tsx');
  assert.match(all, /ariaLabel="Show no-go areas"/, '"Export all" has the switch too');
  assert.match(all, /showKeepOuts/);
});
