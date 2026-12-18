// The "Connecting to the robot" case of the shared not-connected state (src/components/notConnected.tsx): while a
// connection is tried (connecting, or the steady reconnecting loop) the icon tile holds the full Kinetic loader (26 px
// on a page, 24 px in a compact card), the words say it is connecting, and the setup button keeps its place;
// loader={false} keeps the page's icon (one loader per page); the no-library and competition cases still win; and
// plain "Not connected" shows otherwise.  The .tsx is bundled with React and the robot store by esbuild into a fresh
// OS temp folder and rendered with react-dom/server.  Nothing is written inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-notconnected-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { NotConnected, useNotConnectedText, CONNECTING_TITLE, connectingHint } from ${src('src/components/notConnected.tsx')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'notConnected.entry.ts',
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

const BASE = { status: 'disconnected', source: 'live', noLibrary: false, competitionLocal: false, competitionRobot: null };

/** Renders <NotConnected {...props} /> with the store showing `state` (server rendering reads the initial-state object). */
function renderRaw(state, props = {}) {
  const init = M.useRobot.getInitialState();
  const saved = { ...init };
  Object.assign(init, BASE, state);
  M.useRobot.setState(init, true);
  try {
    return M.renderToStaticMarkup(M.createElement(M.NotConnected, { what: 'its OpModes', ...props }));
  } finally {
    Object.assign(init, saved);
    M.useRobot.setState(init, true);
  }
}

/** The visible words: drops the hidden words a case holds for the other case's height (.nc-ghost). */
const visible = (html) => html.replace(/<span class="nc-ghost" aria-hidden="true">[^<]*<\/span>/g, '');
const render = (state, props) => visible(renderRaw(state, props));

const loaderSize = (html) => /<svg class="kloader"[^>]*width="(\d+)"/.exec(html)?.[1] ?? null;

test('connecting and reconnecting: the full loader in the tile, the connecting words, and the setup button', () => {
  for (const status of ['connecting', 'reconnecting']) {
    const html = render({ status });
    assert.match(html, /Connecting to the robot/, status);
    assert.match(html, /Kinetic shows its OpModes as soon as the robot answers\./);
    assert.equal(loaderSize(html), '26', `${status}: the page size`);
    assert.match(html, /Robot setup/, 'the button row keeps its place');
    assert.doesNotMatch(html, /Not connected/);
  }
  assert.equal(M.CONNECTING_TITLE, 'Connecting to the robot');
  assert.equal(M.connectingHint('telemetry'), 'Kinetic shows telemetry as soon as the robot answers.');
});

test('a compact card gets the 24 px full loader in its smaller tile', () => {
  assert.equal(loaderSize(render({ status: 'reconnecting' }, { compact: true, icon: 'usb' })), '24');
});

test("the page's own not-connected words are for the plain case; connecting has its own", () => {
  const html = render({ status: 'reconnecting' }, { title: 'Not connected to the robot', hint: 'Connect from the top bar.' });
  assert.match(html, /Connecting to the robot/);
  assert.doesNotMatch(html, /Connect from the top bar\./);
});

test('loader={false} keeps the page icon (one loader per page) with the connecting words', () => {
  const html = render({ status: 'reconnecting' }, { loader: false, what: 'telemetry' });
  assert.equal(loaderSize(html), null);
  assert.match(html, /Connecting to the robot/);
  assert.match(html, /Kinetic shows telemetry as soon as the robot answers\./);
});

test('plain "Not connected" when nothing is being tried; no loader', () => {
  const html = render({ status: 'disconnected' });
  assert.match(html, /Not connected/);
  assert.doesNotMatch(html, /Connecting to the robot/);
  assert.equal(loaderSize(html), null);
});

test('connecting and plain hold each other\'s words (hidden) so the tile and the title stay put; other cases hold none', () => {
  const ghosts = (html) => [...html.matchAll(/<span class="nc-ghost" aria-hidden="true">([^<]*)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(ghosts(renderRaw({ status: 'reconnecting' })), [
    'Not connected',
    'Connect to the robot from the top bar to see its OpModes. The robot&#x27;s code needs the Kinetic robot library.',
  ]);
  assert.deepEqual(ghosts(renderRaw({ status: 'connecting' }, { title: 'Not connected to the robot', hint: 'Connect from the top bar.' })), [
    'Not connected to the robot',
    'Connect from the top bar.',
  ]);
  assert.deepEqual(ghosts(renderRaw({ status: 'disconnected' })), ['Connecting to the robot', 'Kinetic shows its OpModes as soon as the robot answers.']);
  assert.deepEqual(ghosts(renderRaw({ status: 'reconnecting', noLibrary: true })), []);
  assert.deepEqual(ghosts(renderRaw({ status: 'connecting', competitionLocal: true })), []);
});

test('the no-library and competition cases win over connecting', () => {
  const nolib = render({ status: 'reconnecting', noLibrary: true });
  assert.match(nolib, /Kinetic isn(?:&#x27;|')t in the robot(?:&#x27;|')s code/);
  assert.equal(loaderSize(nolib), null);
  const comp = render({ status: 'connecting', competitionLocal: true });
  assert.match(comp, /Competition mode is on/);
  assert.equal(loaderSize(comp), null);
});
