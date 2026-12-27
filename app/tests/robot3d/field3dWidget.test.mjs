// The 3D Field card (the optional dashboard widget): widgets/special/Field3dWidget.tsx.
//   Registration  one entry in widgets/special/index.ts, a unique type, the Field & Vision category, the R704 note
//   Size          the default and minimum sizes leave room for the toolbar and a usable view at every grid size
//   Bundle        the card's own code pulls in no three.js (the 3D code loads on demand, with the page's chunk)
//   Lifecycle     the scene starts once, only on screen with the window visible; dispose frees it, also when it arrives
//                 after the card went away; a failure (no WebGL2, a chunk that failed) shows the failed state
//   Pure parts    config normalization, the renderer options (pixel ratio cap), and the notes over the view
//   Markup        checked in the source (the card cannot be server-rendered): named controls, disabled until the view
//                 is ready, the layer menu, the notes, and the loading and failed states; the settings are server-rendered
// The card is .tsx (no JSX in node --test), so this bundles it with esbuild into a fresh OS temp folder (esbuild does not
// follow the card's import.meta.glob, so the 3D modules it loads on demand stay out); nothing is written in the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { readCss } from '../helpers/css.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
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
let inputs;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-field3d-widget-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  const result = await build({
    stdin: {
      contents: [
        `export * from ${src('src/widgets/special/Field3dWidget.tsx')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'field3dWidget.entry.ts',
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
    metafile: true,
  });
  inputs = Object.keys(result.metafile.inputs).map((p) => p.replace(/\\/g, '/'));
  installBrowserStandIns();
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------------------ registration

test('registration: one entry in widgets/special/index.ts, with a type no other widget uses', () => {
  const index = read('src/widgets/special/index.ts');
  assert.equal(index.match(/import \{ field3dWidget \} from '\.\/Field3dWidget';/g)?.length, 1);
  assert.equal(index.match(/^ {2}field3dWidget,$/gm)?.length, 1, 'listed once in specialWidgets');
  const d = M.field3dWidget;
  assert.equal(d.type, 'field3d');
  assert.equal(d.name, '3D Field');
  assert.equal(d.category, 'Field & Vision');
  assert.equal(d.bodyPadding, 0, 'the view runs edge to edge');
  assert.equal(typeof d.component, 'function');
  assert.equal(typeof d.settings, 'function');
  assert.equal(d.fit, undefined, 'no topic to bind: it draws every pose topic, like the page');
  assert.deepEqual(d.defaultConfig(), { view: 'orbitField', layers: null });
  assert.notEqual(d.defaultConfig(), d.defaultConfig(), 'a fresh config each time');
  // no other widget definition claims the type
  const types = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(name)) for (const m of fs.readFileSync(p, 'utf8').matchAll(/^\s+type: '([^']+)',\n\s+name:/gm)) types.push(m[1]);
    }
  };
  walk(path.join(APP, 'src', 'widgets'));
  assert.equal(types.filter((t) => t === 'field3d').length, 1, types.join(', '));
  // the widget factory binds topics by role; this card binds none, so it needs no line there
  assert.doesNotMatch(read('src/dashboard/widgetFactory.ts'), /field3d/);
});

test('the R704 note is in the description (the gallery) and in the settings', () => {
  const T = M.FIELD3D_WIDGET_TEXT;
  assert.equal(T.r704, 'Practice and pit use only: no laptop on robot Wi-Fi during matches.');
  assert.ok(M.field3dWidget.description.endsWith(T.r704));
  assert.equal(T.r704, read('src/pages/Field3dPage.tsx').match(/FIELD3D_R704 = '([^']+)'/)[1], 'the same words as the page');
  const html = M.renderToStaticMarkup(M.createElement(M.field3dWidget.settings, { config: {}, setConfig() {} }));
  assert.ok(html.includes(T.r704));
  assert.match(html, /aria-label="Camera view"/);
});

// ------------------------------------------------------------------------------------------------ size

test('size: the default and minimum sizes fit the toolbar and leave a usable view at every grid size', () => {
  const d = M.field3dWidget;
  assert.deepEqual(d.defaultSize, { w: 6, h: 5 });
  assert.deepEqual(d.minSize, { w: 5, h: 4 });
  const layoutStore = read('src/dashboard/layoutStore.ts');
  const GAP = Number(layoutStore.match(/export const GAP = (\d+);/)[1]);
  const sizes = read('src/dashboard/layoutSettings.ts').match(/export const GRID_SIZES = \[([^\]]+)\]/)[1].split(',').map(Number);
  const css = readCss('dashboard/dashboard.css');
  const TITLE = Number(css.match(/height: var\(--card-head-h, (\d+)px\);/)[1]);
  // the toolbar: 8 px padding each side, the view menu (at least 96 px) and the Layers button (about 92 px) with a 6 px
  // gap; under that width the button wraps to a second row (flex-wrap), so the bar is one or two 28 px rows plus 12 px
  const BUTTON = 92;
  const SELECT_MIN = 96;
  for (const [label, s] of [
    ['default', d.defaultSize],
    ['minimum', d.minSize],
  ]) {
    for (const pitch of sizes) {
      const w = s.w * pitch - GAP - 2;
      const h = s.h * pitch - GAP - TITLE - 2;
      const oneRow = 16 + SELECT_MIN + 6 + BUTTON <= w;
      const bar = (oneRow ? 28 : 28 * 2 + 6) + 12 + 1;
      assert.ok(w - 16 >= BUTTON, `${label} at ${pitch} px: the Layers button fits (${w} px)`);
      assert.ok(h - bar >= 96, `${label} at ${pitch} px: the view keeps at least 96 px of height (${h - bar} px)`);
      if (pitch === 64) assert.ok(oneRow, `${label} at the default grid: the toolbar is one row (${w} px)`);
    }
  }
  const own = read('src/widgets/special/field3dWidget.css');
  assert.match(own, /\.f3w-bar \{[^}]*flex-wrap: wrap;/);
  assert.match(own, /\.f3w-menu \{[^}]*max-height: calc\(100% - 12px\);[^}]*overflow-y: auto;/, 'the layer menu scrolls in a short card instead of being cut');
});

// ------------------------------------------------------------------------------------------------ bundle

test('bundle: the card itself pulls in no three.js; the 3D code loads on demand', () => {
  assert.ok(inputs.some((p) => p.endsWith('src/widgets/special/Field3dWidget.tsx')));
  const heavy = inputs.filter((p) => /node_modules\/(three|meshoptimizer|@gltf-transform)\//.test(p) || /src\/field\/3d\/(?!views\.ts$|sceneFrame\.ts$)/.test(p));
  assert.deepEqual(heavy, [], 'only the pure views.ts and sceneFrame.ts of field/3d are in the card');
  const src = read('src/widgets/special/Field3dWidget.tsx');
  // import.meta.glob (Vite: an on-demand chunk import; esbuild: not followed), so every node test that bundles the widget
  // registry gets no three.js and none of the page's assets (its `?url` .glb import has no esbuild loader)
  for (const m of ['field/3d/renderer', 'field/3d/fieldMesh', 'field/3d/useScene', 'pages/field3d/Field3dView']) {
    const ext = m.startsWith('pages/') ? 'tsx' : 'ts';
    assert.ok(src.includes(`import.meta.glob('../../${m}.${ext}')`), `${m} loads on demand`);
    const esc = m.replace(/\//g, '\\/');
    // `typeof import(...)` is a type (erased); a bare import() is code that esbuild would follow
    assert.doesNotMatch(src, new RegExp(`(?<!typeof )import\\('\\.\\./\\.\\./${esc}'\\)`), `${m}: no import() that esbuild would bundle`);
    assert.doesNotMatch(src, new RegExp(`^import \\{[^}]*\\} from '\\.\\./\\.\\./${esc}';`, 'm'), `${m}: types only, never a static import`);
  }
  assert.deepEqual(inputs.filter((p) => /pages\/field3d\/|\.glb$/.test(p)), [], 'the page and its assets stay out of the bundle');
  // the glob calls sit inside a function: outside Vite, import.meta.glob is undefined and would throw at module load
  assert.doesNotMatch(src, /^(?:const|let|var) [^=]+= import\.meta\.glob/m);
  assert.match(src, /^import type \{ Field3dScene \} from '\.\.\/\.\.\/pages\/field3d\/Field3dScene';/m);
});

// ------------------------------------------------------------------------------------------------ lifecycle

/** A fake host: on-screen and visible switches the test flips, and a start the test resolves. */
function fakeHost() {
  const h = {
    screenCbs: new Set(),
    visibleCbs: new Set(),
    visible: true,
    starts: 0,
    pending: null,
    watchOnScreen(cb) {
      h.screenCbs.add(cb);
      return () => h.screenCbs.delete(cb);
    },
    watchVisible(cb) {
      h.visibleCbs.add(cb);
      cb(h.visible);
      return () => h.visibleCbs.delete(cb);
    },
    start() {
      h.starts++;
      return new Promise((resolve, reject) => (h.pending = { resolve, reject }));
    },
    setOnScreen(on) {
      for (const cb of [...h.screenCbs]) cb(on);
    },
    setVisible(v) {
      h.visible = v;
      for (const cb of [...h.visibleCbs]) cb(v);
    },
  };
  return h;
}

function fakeScene() {
  const s = { disposed: 0, dispose: () => s.disposed++ };
  return s;
}

const tick = () => new Promise((r) => setImmediate(r));

test('lifecycle: the scene starts once, only when the card is on screen and the window is visible', async () => {
  const host = fakeHost();
  const seen = [];
  const life = new M.Field3dWidgetLifecycle(host, (s) => seen.push(s.phase));
  assert.equal(life.current.phase, 'waiting');
  life.begin();
  assert.equal(host.starts, 0, 'not yet on screen: no WebGL context');
  host.setVisible(false);
  host.setOnScreen(true);
  assert.equal(host.starts, 0, 'on screen but the window is hidden');
  host.setVisible(true);
  assert.equal(host.starts, 1);
  assert.equal(life.current.phase, 'loading');
  assert.equal(host.screenCbs.size + host.visibleCbs.size, 0, 'the watchers stop: the renderer pauses itself from here on');
  host.setOnScreen(false);
  host.setOnScreen(true);
  assert.equal(host.starts, 1, 'never started twice');
  const scene = fakeScene();
  host.pending.resolve({ ok: true, scene });
  await tick();
  assert.equal(life.current.phase, 'ready');
  assert.equal(life.current.scene, scene);
  assert.deepEqual(seen, ['loading', 'ready']);
  life.dispose();
  assert.equal(scene.disposed, 1, 'freed on unmount');
  life.dispose();
  assert.equal(scene.disposed, 1, 'dispose is safe to call twice');
  assert.equal(life.current.phase, 'disposed');
  assert.deepEqual(seen, ['loading', 'ready'], 'no callback after dispose');
});

test('lifecycle: a card that goes away while the 3D code loads frees the scene when it arrives', async () => {
  const host = fakeHost();
  const seen = [];
  const life = new M.Field3dWidgetLifecycle(host, (s) => seen.push(s.phase));
  life.begin();
  host.setOnScreen(true);
  assert.equal(host.starts, 1);
  life.dispose();
  const late = fakeScene();
  host.pending.resolve({ ok: true, scene: late });
  await tick();
  assert.equal(late.disposed, 1, 'no renderer or WebGL context is left behind');
  assert.equal(life.current.phase, 'disposed');
  assert.deepEqual(seen, ['loading']);
});

test('lifecycle: a card unmounted before it was ever on screen starts nothing and stops watching', () => {
  const host = fakeHost();
  const life = new M.Field3dWidgetLifecycle(host, () => assert.fail('no callback'));
  life.begin();
  assert.equal(host.screenCbs.size, 1);
  life.dispose();
  assert.equal(host.screenCbs.size + host.visibleCbs.size, 0);
  host.setOnScreen(true);
  assert.equal(host.starts, 0);
});

test('lifecycle: a watcher that answers at once (no IntersectionObserver) starts the scene and leaves no watcher behind', async () => {
  const host = fakeHost();
  const sync = { ...host, watchOnScreen: (cb) => (cb(true), host.watchOnScreen(cb)) };
  sync.start = host.start;
  const life = new M.Field3dWidgetLifecycle(sync, () => {});
  life.begin();
  assert.equal(host.starts, 1, 'on screen and visible from the first answer');
  assert.equal(life.current.phase, 'loading');
  assert.equal(host.screenCbs.size + host.visibleCbs.size, 0, 'both watchers stopped, also the one that answered at once');
  life.begin();
  assert.equal(host.starts, 1, 'begin twice starts nothing more');
  const scene = fakeScene();
  host.pending.resolve({ ok: true, scene });
  await tick();
  assert.equal(life.current.phase, 'ready');
  life.dispose();
  assert.equal(scene.disposed, 1);
});

test('lifecycle: no WebGL2 or a 3D chunk that fails to load shows the failed state with words', async () => {
  const host = fakeHost();
  const life = new M.Field3dWidgetLifecycle(host, () => {});
  life.begin();
  host.setOnScreen(true);
  host.pending.resolve({ ok: false, message: 'No WebGL2 here.' });
  await tick();
  assert.deepEqual(life.current, { phase: 'failed', scene: null, message: 'No WebGL2 here.' });
  life.dispose();

  const host2 = fakeHost();
  const life2 = new M.Field3dWidgetLifecycle(host2, () => {});
  life2.begin();
  host2.setOnScreen(true);
  host2.pending.reject(new Error('chunk failed'));
  await tick();
  assert.equal(life2.current.phase, 'failed');
  assert.equal(life2.current.message, M.FIELD3D_WIDGET_TEXT.loadFailed);
  life2.dispose();
});

test('the card wires the lifecycle: one renderer per card, the page scene and hook, and everything freed on unmount', () => {
  const src = read('src/widgets/special/Field3dWidget.tsx');
  const effect = src.slice(src.indexOf('const lifecycle = new Field3dWidgetLifecycle'), src.indexOf('}, []);', src.indexOf('const lifecycle = new Field3dWidgetLifecycle')));
  assert.match(effect, /rendererMod\.createFieldRenderer\(field3dRendererOptions\(host, /, 'its own renderer, with the card options');
  assert.match(effect, /new view\.Field3dScene\(/, 'the page\'s scene');
  assert.match(effect, /if \(!made\.ok\) return \{ ok: false, message: made\.message \}/, 'the WebGL2-missing message');
  assert.match(effect, /lifecycle\.begin\(\);/);
  assert.match(effect, /return \(\) => \{\s+lifecycle\.dispose\(\);/, 'freed on unmount');
  assert.match(effect, /dispose: \(\) => s\.dispose\(\)/, 'disposing the card disposes the scene (renderer, context, meshes, controls)');
  assert.match(src, /useBinding\(loaded\.scene\.binding, loaded\.scene\.invalidate\);/, 'bound to the store with useScene.ts\'s hook');
  // the page's scene frees the renderer it was given (Field3dScene.ts dispose)
  const view = read('src/pages/field3d/Field3dScene.ts');
  // the card loads the page's view on demand, which hands the scene on
  assert.match(read('src/pages/field3d/Field3dView.tsx'), /^export \{ Field3dScene, fieldChoice, savedRobotKind \} from '\.\/Field3dScene';$/m);
  assert.match(view, /^export class Field3dScene \{/m);
  assert.match(view, /^export function savedRobotKind\(\): RobotModelKind \{/m);
  assert.match(view, /^export function fieldChoice\(/m);
});

// ------------------------------------------------------------------------------------------------ pure parts

test('config: an unknown view becomes Orbit field, and only boolean layer switches are kept', () => {
  assert.deepEqual(M.field3dWidgetConfig(undefined), { view: 'orbitField', layers: null });
  assert.deepEqual(M.field3dWidgetConfig({ view: 'nope', layers: [true] }), { view: 'orbitField', layers: null });
  assert.deepEqual(M.field3dWidgetConfig({ view: 'top', layers: { field: false, robot: 'yes', labels: true } }), { view: 'top', layers: { field: false, labels: true } });
  for (const v of ['orbitField', 'orbitRobot', 'top', 'driverStation', 'follow', 'fixedCamera']) assert.equal(M.field3dWidgetConfig({ view: v }).view, v);
});

test('renderer options: Standard mode, automatic low power, and a pixel ratio cap lower than the page\'s', () => {
  const el = {};
  const o = M.field3dRendererOptions(el, '#123456');
  assert.equal(o.container, el);
  assert.equal(o.background, '#123456');
  assert.equal(o.mode, 'standard');
  assert.equal(o.autoLowPower, true);
  assert.equal(o.maxPixelRatio, M.FIELD3D_WIDGET_MAX_PIXEL_RATIO);
  assert.ok(M.FIELD3D_WIDGET_MAX_PIXEL_RATIO >= 1 && M.FIELD3D_WIDGET_MAX_PIXEL_RATIO < 1.5, 'below Standard\'s 1.5x');
});

test('notes: icon plus words, short for a small card, with the long words in the title', () => {
  const T = M.FIELD3D_WIDGET_TEXT;
  assert.deepEqual(M.field3dWidgetNotes(null, null), []);
  assert.deepEqual(M.field3dWidgetNotes({ hasPose: true, source: 'live' }, { availability: { ok: true } }), []);
  const noPose = M.field3dWidgetNotes({ hasPose: false, source: 'live' }, { availability: { ok: true } });
  assert.deepEqual(noPose, [{ icon: 'info', text: T.noPose, title: T.noPoseTitle }]);
  const needs = M.field3dWidgetNotes({ hasPose: false, source: 'replay' }, { availability: { ok: false, reason: 'needsRobot', message: 'This view needs a robot pose. Connect to the robot or play a recording.' } });
  assert.deepEqual(
    needs.map((n) => [n.icon, n.text]),
    [
      ['alert', T.needsRobot],
      ['clock', T.replay],
    ],
    'a view that cannot show replaces the no-pose note; replay is said too',
  );
  assert.equal(needs[0].title, 'This view needs a robot pose. Connect to the robot or play a recording.');
  const cam = M.field3dWidgetNotes({ hasPose: true, source: 'live' }, { availability: { ok: false, reason: 'needsCamera', message: 'x' } });
  assert.equal(cam[0].text, T.needsCamera);
  for (const n of [...noPose, ...needs, ...cam]) {
    assert.ok(n.icon, 'never color alone: every note has an icon');
    assert.ok(n.text.length <= 32, `short enough for a small card: ${n.text}`);
  }
});

// ------------------------------------------------------------------------------------------------ markup

// The card itself cannot be server-rendered here (lib/canvas useStyleVersion has no server snapshot), so its markup is
// checked in the source; the UI audit and the lane's browser check render it for real.
test('markup: every control is named, disabled until the view is ready, and the menu is a labeled set of checkboxes', () => {
  const src = read('src/widgets/special/Field3dWidget.tsx');
  const card = src.slice(src.indexOf('function Field3dWidget('), src.indexOf('function Field3dSettings('));
  assert.match(card, /<select\s+className="select small f3w-select"\s+aria-label=\{T\.viewLabel\}\s+title=\{viewPreset\(config\.view\)\.title\}/);
  assert.equal(card.match(/disabled=\{!ready\}/g)?.length, 2, 'the view menu and the Layers button');
  assert.match(card, /aria-expanded=\{menu\}\s+aria-controls=\{menu \? menuId : undefined\}/);
  assert.match(card, /<fieldset id=\{menuId\}[^>]*onKeyDown=\{closeMenuOnEscape\}/, 'Escape closes the menu');
  assert.match(card, /<legend className="sr-only">\{T\.layersLegend\}<\/legend>/);
  assert.match(card, /<input type="checkbox" checked=\{l\.on\}/, 'native checkboxes: Tab reaches them, Space toggles them');
  assert.match(card, /menuBtnRef\.current\?\.focus\(\);/, 'focus goes back to the button');
  assert.match(card, /<div className="f3w-notes" role="status" aria-live="polite">/);
  assert.match(card, /<Icon name=\{n\.icon\} size=\{14\} \/>\s+<span>\{n\.text\}<\/span>/, 'icon plus words');
  assert.match(card, /<WidgetState kind="waiting" overlay title=\{T\.loadingTitle\}/);
  assert.match(card, /<WidgetState kind="error" title=\{T\.missingTitle\} hint=\{life\.message\}/, 'the WebGL2-missing state says why');
  assert.match(card, /<div className="f3w-labels" ref=\{labelsRef\} aria-hidden="true" \/>/);
});
