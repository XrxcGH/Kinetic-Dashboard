// The Testing tab's graph per mechanism group (item 7a plan A2b; MECHANISM-TOOLS-SPEC §4.6.1), checked with the D4
// harness: JSON.stringify(makeDefaultLayout(features)) at three window sizes.
//   - With no mechanism groups (0 features, and all 11 robot features) the default layout is exactly the base commit's
//     (item/7a 37c0390, read from git): item 5's tabs, cards, and order are unchanged.
//   - With mechanism groups, the only difference is one graph card per group added under the Testing tab's cards: the
//     mechanismResponse preset bound by role to its group, at least 6 units of 64 px wide (a right-axis graph narrower
//     than that drops its axis labels).
//   - detectRobotFeatures names each group after the first ('mechanism:<group>'); the first is the "Target vs. actual"
//     card's.
// defaultLayout.ts is bundled with esbuild into a fresh OS temp folder (the base copy through a plugin that serves the
// git text at the file's own place in the tree).  Nothing is written inside the repository.  Run: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_COMMIT = '37c0390';
/**
 * Later commits that changed defaultLayout.ts and were checked to leave the layout without mechanism groups as it was,
 * so the base still differs from today's by this step alone: 37273d9 only renamed graphPresets.mechanismGroups to
 * responseGroups (used by detectRobotFeatures for live topics, never by makeDefaultLayout with given features), and
 * 679bfbe only imported shortcutLabel and wrapped two notify() strings in adaptLayoutToRobot (toast text, never part of
 * a layout).
 */
const CHECKED_LATER = ['37273d9', '679bfbe'];
const LAYOUT = path.join(APP, 'src/dashboard/defaultLayout.ts');
const require = createRequire(import.meta.url);
const slash = (p) => p.replace(/\\/g, '/');

const ALL_FEATURES = ['choosers', 'camera', 'shooterSpeed', 'atSpeed', 'range', 'flywheel', 'shotTable', 'llValid', 'llStatus', 'llAngles', 'limelight'];
/** 1024 x 640 (the smallest window), 1366 x 768 (a laptop), 1920 x 1080. */
const SIZES = [
  [1024, 640],
  [1366, 768],
  [1920, 1080],
];

let tmp;
let M; // today's defaultLayout.ts
let BASE; // the base commit's, or null (baseText)

/**
 * The base commit's defaultLayout.ts, or null when git or the commit is not available, or when a later commit (not in
 * CHECKED_LATER) changed the file again (then the base no longer differs from today's by this step alone; the other
 * tests still hold).
 */
function baseText() {
  const git = (args) => execFileSync('git', args, { cwd: APP, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const since = git(['rev-list', `${BASE_COMMIT}..HEAD`, '--', 'src/dashboard/defaultLayout.ts'])
      .split('\n')
      .map((c) => c.trim())
      .filter((c) => c && !CHECKED_LATER.some((ok) => c.startsWith(ok)));
    if (!(since.length <= 1)) return null;
    return git(['show', `${BASE_COMMIT}:app/src/dashboard/defaultLayout.ts`]);
  } catch {
    return null;
  }
}

/** Server-side stand-ins for the browser calls the store and the widget registry make at load. */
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

async function bundle(name, base) {
  const out = path.join(tmp, `${name}.cjs`);
  const layout = JSON.stringify(slash(LAYOUT));
  await build({
    stdin: {
      contents: [
        `export { makeDefaultLayout, detectRobotFeatures } from ${layout};`,
        ...(base ? [] : [`export { layoutFeatures, extraMechanismGroups } from ${layout};`]),
        `export { useRobot } from ${JSON.stringify(slash(path.join(APP, 'src/robot/store.ts')))};`,
        `export { getGridSize, setVisibleSize } from ${JSON.stringify(slash(path.join(APP, 'src/dashboard/layoutStore.ts')))};`,
        `export { effectiveConfig } from ${JSON.stringify(slash(path.join(APP, 'src/dashboard/roleBind.ts')))};`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: `${name}.entry.ts`,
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
    plugins: base
      ? [
          {
            name: 'base-default-layout',
            setup(b) {
              b.onLoad({ filter: /[\\/]dashboard[\\/]defaultLayout\.ts$/ }, () => ({ contents: base, loader: 'ts', resolveDir: path.dirname(LAYOUT) }));
            },
          },
        ]
      : [],
  });
  return require(out);
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-testing-graphs-'));
  process.once('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
  installBrowserStandIns();
  M = await bundle('today', null);
  const text = baseText();
  BASE = text ? await bundle('base', text) : null;
});

/** Runs `fn` with a window of w x h CSS px (the first-start estimate of the grid) and the robot store holding `state`. */
function at([w, h], state, fn, mod = M) {
  const saved = { w: globalThis.innerWidth, h: globalThis.innerHeight };
  Object.assign(globalThis, { innerWidth: w, innerHeight: h });
  const init = mod.useRobot.getInitialState();
  const before = { ...init };
  Object.assign(init, state);
  mod.useRobot.setState(init, true);
  try {
    return fn();
  } finally {
    for (const k of Object.keys(init)) if (!(k in before)) delete init[k];
    Object.assign(init, before);
    mod.useRobot.setState(init, true);
    Object.assign(globalThis, { innerWidth: saved.w, innerHeight: saved.h });
  }
}

/** The D4 harness output with the random ids replaced (they differ on every call). */
function harness(mod, features, size, state = {}) {
  const layout = at(size, state, () => mod.makeDefaultLayout(features, { name: 'd4-harness' }), mod);
  return JSON.parse(
    JSON.stringify(layout, (k, v) => (k === 'id' && typeof v === 'string' ? '#' : v)),
  );
}

/** A topic map from [name, type, meta?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, meta] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}) };
  return out;
}

function mechanism(group) {
  return [
    [`${group}/Setpoint`, 'double', { role: 'setpoint', group }],
    [`${group}/Goal`, 'double', { role: 'goal', group }],
    [`${group}/Measured`, 'double', { role: 'measured', group }],
    [`${group}/AppliedVolts`, 'double', { role: 'appliedVolts', group }],
  ];
}

// Three mechanisms (Arm sorts first, so the "Target vs. actual" card shows it) and a roller with no setpoint.
const ROBOT = topics([...mechanism('Lift'), ...mechanism('Arm'), ...mechanism('Launcher'), ['Intake/Speed', 'double', { role: 'measured', group: 'Intake' }]]);
const live = { status: 'connected', source: 'live', topicsListed: true, topics: ROBOT, tunableById: {}, hello: null };

test('D4 harness: with no mechanism groups the default layout is the base commit\'s, at three sizes', (t) => {
  if (!BASE) return t.skip(`git or commit ${BASE_COMMIT} not available, or defaultLayout.ts changed again after it`);
  // The base copy really is the base (it knows no mechanism groups), and the three sizes really draw three layouts.
  assert.deepEqual([...BASE.detectRobotFeatures({ topics: ROBOT, hello: null, tunableById: {} })].filter((f) => f.startsWith('mechanism:')), []);
  const shapes = SIZES.map((size) => JSON.stringify(harness(M, [], size).tabs.map((tab) => tab.widgets.map((w) => [w.x, w.y, w.w, w.h]))));
  assert.equal(new Set(shapes).size, SIZES.length);
  for (const size of SIZES) {
    for (const features of [[], ALL_FEATURES]) {
      assert.deepEqual(harness(M, features, size), harness(BASE, features, size), `${size.join('x')} with ${features.length} features`);
    }
  }
});

test('detectRobotFeatures: each mechanism group after the first, by role', () => {
  const st = (tp) => ({ topics: tp, hello: null, tunableById: {} });
  const found = [...M.detectRobotFeatures(st(ROBOT))].filter((f) => f.startsWith('mechanism:')).sort();
  // Arm is the first group with a measured topic: the Target vs. actual card shows it.  Intake has no setpoint.
  assert.deepEqual(found, ['mechanism:Launcher', 'mechanism:Lift']);
  assert.deepEqual(M.extraMechanismGroups(ROBOT), ['Launcher', 'Lift']);
  // One mechanism: nothing new (the Target vs. actual card already shows it).
  assert.deepEqual([...M.detectRobotFeatures(st(topics(mechanism('Lift'))))].filter((f) => f.startsWith('mechanism:')), []);
  // Saved names: mechanism groups and known features are kept; unknown or empty names are dropped.
  assert.deepEqual([...M.layoutFeatures(['flywheel', 'mechanism:Lift', 'mechanism:', 'mechanism:  ', 'warpDrive', 7])].sort(), ['flywheel', 'mechanism:Lift']);
});

test('D4 harness: mechanism groups add only their graphs, under item 5\'s Testing cards', () => {
  const groups = ['mechanism:Launcher', 'mechanism:Lift'];
  for (const size of SIZES) {
    for (const features of [[], ALL_FEATURES]) {
      const plain = harness(M, features, size, live);
      const withGroups = harness(M, [...features, ...groups], size, live);
      assert.equal(withGroups.tabs.length, plain.tabs.length);
      withGroups.tabs.forEach((tab, i) => {
        if (tab.mode !== 'testing') {
          assert.deepEqual(tab, plain.tabs[i], `${size.join('x')} ${tab.name} unchanged`);
          return;
        }
        // Item 5's cards: the same cards, in the same order, in the same cells.
        const old = plain.tabs[i].widgets;
        assert.deepEqual(tab.widgets.slice(0, old.length), old, `${size.join('x')} Testing cards unchanged`);
        const added = tab.widgets.slice(old.length);
        assert.deepEqual(
          added.map((w) => [w.type, w.title]),
          [
            ['graph', 'Launcher: target vs. actual'],
            ['graph', 'Lift: target vs. actual'],
          ],
        );
        const bottom = old.reduce((m, w) => Math.max(m, w.y + w.h), 0);
        const cell = M.getGridSize();
        for (const w of added) {
          assert.ok(w.y >= bottom, `${w.title} goes under the cards`);
          assert.ok(w.w * cell >= 6 * 64 - cell, `${w.title} is ${w.w} cells of ${cell} px at ${size.join('x')}`);
          assert.equal(w.config.windowSec, 5);
          assert.equal(w.config.rightLabel, 'Volts');
          assert.equal(w.config.roles.find((r) => r.role === 'measured').group, w.title.split(':')[0]);
          assert.ok(!w.config.slot, 'not a slot card');
          // No two cards share a cell.
          for (const o of tab.widgets) {
            if (o === w) continue;
            const apart = o.x + o.w <= w.x || w.x + w.w <= o.x || o.y + o.h <= w.y || w.y + w.h <= o.y;
            assert.ok(apart, `${w.title} overlaps ${o.title}`);
          }
        }
        // On the robot, each card finds its own group's lines by role.
        const eff = M.effectiveConfig(added[1].config, { topics: ROBOT });
        assert.equal(eff.state, 'resolved');
        assert.deepEqual(eff.config.series.map((s) => s.topic), ['Lift/Setpoint', 'Lift/Goal', 'Lift/Measured', 'Lift/AppliedVolts']);
        assert.deepEqual(eff.config.series[0], { topic: 'Lift/Setpoint', label: 'Setpoint', dashed: true, stepped: true });
      });
    }
  }
});

test('D4 harness: the record keeps the groups, so the same features draw the same layout', () => {
  const features = ['mechanism:Lift', 'flywheel'];
  const a = harness(M, features, SIZES[1]);
  const b = harness(M, [...M.layoutFeatures(features)], SIZES[1]);
  assert.deepEqual(a, b);
});

// Last: a measured grid stays measured for the rest of the file.
test("D4 harness: on a grid narrower than the tab (7 columns), item 5's cards keep their cells and the graphs go under them", (t) => {
  M.setVisibleSize(7, 7);
  if (BASE) BASE.setVisibleSize(7, 7);
  const size = SIZES[0];
  if (BASE) assert.deepEqual(harness(M, [], size), harness(BASE, [], size));
  const plain = harness(M, [], size, live);
  const withGroups = harness(M, ['mechanism:Launcher', 'mechanism:Lift'], size, live);
  const i = plain.tabs.findIndex((tab) => tab.mode === 'testing');
  const old = plain.tabs[i].widgets;
  const now = withGroups.tabs[i].widgets;
  assert.deepEqual(now.slice(0, old.length), old);
  const bottom = old.reduce((m, w) => Math.max(m, w.y + w.h), 0);
  const added = now.slice(old.length);
  assert.deepEqual(added.map((w) => [w.title, w.x, w.w]), [
    ['Launcher: target vs. actual', 0, 7],
    ['Lift: target vs. actual', 0, 7],
  ]);
  assert.equal(added[0].y, bottom);
  assert.equal(added[1].y, bottom + added[0].h);
  if (!BASE) t.diagnostic('base comparison skipped: git or the base commit is not available, or defaultLayout.ts changed again after it');
});
