// Unit tests for how a card says that the robot does not send its data: the words (widgets/basic/common.tsx missingTitle),
// the neutral state before an OpMode and the amber one after (MissingState), what counts as "an OpMode has run"
// (robot/opModeRan.ts), and the neutral "Off" of a stopped flywheel (values.tsx).  Bundled with esbuild as
// robotStatusReadouts.test.mjs does.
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
  globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => '' });
  globalThis.devicePixelRatio ??= 1; // uPlot reads it at load, and tells the window
  globalThis.dispatchEvent ??= () => true;
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-missing-data-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { missingHint, missingTitle, TopicPicker, TopicState } from ${src('src/widgets/basic/common.tsx')};`,
        `export { basicWidgets } from ${src('src/widgets/basic/index.ts')};`,
        `export { TunerLive, FLYWHEEL_DEFAULTS } from ${src('src/widgets/special/TunerWidgets.tsx')};`,
        `export { WidgetEnvContext } from ${src('src/dashboard/widgetEnv.tsx')};`,
        `export { nextOpModeRan, useOpModeRan } from ${src('src/robot/opModeRan.ts')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'missingData.entry.ts',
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
    // The font watcher has no server snapshot (the app never renders on a server), so give it one here.
    plugins: [
      {
        name: 'fonts-on-the-server',
        setup(b) {
          b.onLoad({ filter: /[\\/]textFit\.ts$/ }, (a) => ({
            contents: fs.readFileSync(a.path, 'utf8').replace('useSyncExternalStore(subscribeFonts, () => fontsVersion)', 'useSyncExternalStore(subscribeFonts, () => fontsVersion, () => fontsVersion)'),
            loader: 'ts',
          }));
        },
      },
    ],
  });
  installBrowserStandIns();
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** zustand renders a store's initial state on the server, so the markup needs the patch there too. */
function put(store, patch) {
  Object.assign(store.getInitialState(), patch);
  store.setState(patch);
}

test('missingTitle: one wording, before and after an OpMode', () => {
  assert.equal(M.missingTitle('Robot/LoopMs', false, 'Loop time'), '"LoopMs" isn\'t sent yet', 'it names the topic, and does not promise it');
  assert.equal(M.missingTitle('Robot/LoopMs', false, 'Loop time', true), "Loop time isn't sent yet");
  assert.equal(M.missingTitle(['A/b', 'A/c'], false), "This data isn't sent yet");
  assert.equal(M.missingTitle('Robot/LoopMs', true, 'Loop time'), 'No Loop time from the robot yet');
  assert.equal(M.missingTitle('Robot/LoopMs', true), 'No "Robot/LoopMs" from the robot yet');
  assert.equal(M.missingTitle(['A/b', 'A/c'], true), 'No data from the robot yet');
  assert.match(M.missingHint(['A/b', 'A/c'], true), /"A\/b" and "A\/c"/, 'the hint has the full paths');
});

const run = { name: 'TeleOp' };
const hello = {};
const at = (o = {}) => ({ status: 'connected', source: 'live', hello, opModeState: null, ...o });

test('nextOpModeRan: set by an OpMode, kept after STOP, cleared by a disconnect or a new hello', () => {
  assert.equal(M.nextOpModeRan(false, at(), at()), false);
  assert.equal(M.nextOpModeRan(false, at({ opModeState: run }), at()), true);
  assert.equal(M.nextOpModeRan(true, at(), at({ opModeState: run })), true);
  assert.equal(M.nextOpModeRan(true, at({ status: 'disconnected' }), at()), false);
  assert.equal(M.nextOpModeRan(true, at({ hello: {} }), at()), false);
  assert.equal(M.nextOpModeRan(true, at({ hello: {}, opModeState: run }), at()), true);
});

function card(env, topic = 'Robot/HeadingDeg') {
  const value = { id: 'w', updatePeriodMs: 100, editing: true, connected: true, title: 'Heading', openSettings() {}, ...env };
  return M.renderToStaticMarkup(M.createElement(M.WidgetEnvContext.Provider, { value }, M.createElement(M.TopicState, { kind: 'missing', topic })));
}

test('a missing topic is neutral until an OpMode has run, then amber with the topic that stands in for it', () => {
  put(M.useRobot, { status: 'connected', source: 'live', topicsListed: true, topics: { 'Drive/HeadingDeg': { name: 'Drive/HeadingDeg', type: 'double', writable: false } } });
  const before = card({ replaceTopic() {} });
  assert.doesNotMatch(before, /ws-missing/);
  assert.doesNotMatch(before, /Use Drive/);

  put(M.useOpModeRan, { ran: true });
  const after = card({ replaceTopic() {} });
  assert.match(after, /ws-missing/);
  assert.match(after, /No Heading from the robot yet/);
  assert.match(after, /Use Drive\/HeadingDeg/);
  assert.doesNotMatch(card({}), /Use Drive/, 'a locked card has no replaceTopic, so nothing is offered');
  // A card too small for the topic's name shows Choose topic, never the suggestion as a bare icon.
  assert.match(after, /class="btn small ws-act ws-act-small" title="Choose topic".*class="btn small ws-act ws-act-named" title="Use Drive\/HeadingDeg"/);
  const css = readCss('widgets/basic/basic.css');
  const large = css.slice(css.indexOf('@container ws (min-width: 200px) and (min-height: 150px)'), css.indexOf('@container ws (min-width: 200px) and (min-height: 168px)'));
  assert.match(css.replace(large, ''), /\.btn\.ws-act\.ws-act-named \{\s*display: none;/);
  assert.match(large, /\.btn\.ws-act\.ws-act-named \{\s*display: inline-flex;/);
  assert.match(large, /\.btn\.ws-act\.ws-act-small \{\s*display: none;/);
  put(M.useOpModeRan, { ran: false });
});

test('a boolean box of a flywheel whose target speed is 0 says Off, not a red No', () => {
  const def = M.basicWidgets.find((w) => w.type === 'boolean-box');
  const topic = (name, type) => ({ name, type, writable: false });
  const show = (target, ready = false) => {
    put(M.useRobot, {
      topics: { 'Shooter/AtSpeed': topic('Shooter/AtSpeed', 'boolean'), 'Shooter/TargetTps': topic('Shooter/TargetTps', 'double') },
      values: { 'Shooter/AtSpeed': ready, 'Shooter/TargetTps': target },
    });
    return M.renderToStaticMarkup(M.createElement(def.component, { config: { ...def.defaultConfig, topic: 'Shooter/AtSpeed' }, width: 200, height: 120, setConfig() {}, id: 'w' }));
  };
  assert.match(show(0), /bw-bool idle[\s\S]*Off/);
  assert.match(show(1500), /bw-bool off/);
  assert.match(show(-800, true), /bw-bool on/, 'running in reverse');
  assert.match(show(-800), /bw-bool off/);
});

test('the flywheel tuner of a mechanism running in reverse shows its error and its state, not Off', () => {
  const topic = (name, type) => ({ name, type, writable: false });
  const show = (target, actual, ready) => {
    put(M.useRobot, {
      topics: { 'Shooter/AtSpeed': topic('Shooter/AtSpeed', 'boolean'), 'Shooter/TargetTps': topic('Shooter/TargetTps', 'double'), 'Shooter/VelocityTps': topic('Shooter/VelocityTps', 'double') },
      values: { 'Shooter/AtSpeed': ready, 'Shooter/TargetTps': target, 'Shooter/VelocityTps': actual },
    });
    return M.renderToStaticMarkup(M.createElement(M.TunerLive, { mode: 'flywheel', config: M.FLYWHEEL_DEFAULTS })).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  };
  assert.match(show(-800, -795, true), /Error 5 ticks\/s ✓ At speed/);
  assert.match(show(-800, -200, false), /Error 600 ticks\/s … Not ready/);
  assert.match(show(0, 0, false), /Error – ticks\/s Off/);
});

test('a topic field says when the robot does not send the name in it, with the names that look like it', () => {
  const topic = (name, type = 'double') => ({ name, type, writable: false });
  put(M.useRobot, {
    status: 'connected',
    source: 'live',
    topicsListed: true,
    values: {},
    topics: { 'Robot/Battery': topic('Robot/Battery'), 'Arm/Angle': topic('Arm/Angle'), 'Arm/State': topic('Arm/State', 'string') },
  });
  const field = (value, types) => M.renderToStaticMarkup(M.createElement(M.TopicPicker, { value, types, onChange() {} })).replace(/&quot;/g, '"');
  assert.match(field('battery'), /The robot does not send "battery" now\. Did you mean Robot\/Battery\?/);
  assert.match(field('battery'), /aria-describedby="([^"]+)"[\s\S]*<span id="\1"/);
  assert.match(field('Arm/angle'), /Did you mean Arm\/Angle\?/);
  assert.match(field('Lift/Height'), /now\. Check the spelling, or run the OpMode that sends it\./);
  for (const fine of ['Robot/Battery', '', undefined]) assert.doesNotMatch(field(fine), /does not send/);
  assert.doesNotMatch(field('Arm/State', ['double']), /does not send/, 'the robot sends it, as another type');
  put(M.useRobot, { topicsListed: false });
  assert.doesNotMatch(field('battery'), /does not send/, 'the list is not complete yet');
  put(M.useRobot, { topicsListed: true, status: 'disconnected' });
  assert.doesNotMatch(field('battery'), /does not send/, 'no robot to compare with');
  put(M.useRobot, { status: 'connected' });
});

test('a card with the title of its type names its topic instead of the type', () => {
  const frame = fs.readFileSync(path.join(APP, 'src/dashboard/WidgetFrame.tsx'), 'utf8');
  assert.match(frame, /const ownTitle = inst\.title === def\?\.name \? undefined : inst\.title;/);
  put(M.useOpModeRan, { ran: true });
  assert.match(card({ title: undefined }, 'battery').replace(/&quot;/g, '"'), /No "battery" from the robot yet/);
  put(M.useOpModeRan, { ran: false });
});