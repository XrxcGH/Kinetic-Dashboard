// The default layout as makeDefaultLayout() draws it (default tabs 2, user 2026-12-18; plans/default-tabs-2), and the
// Testing tab's graph per mechanism group, checked with the D4 harness:
// JSON.stringify(makeDefaultLayout(features)) at three window sizes.
//   - The layout is the same at every window size (Fit to window scales it), and every tab fills the 24 x 13 grid of
//     64 px cells exactly, Tuning included, in its one fixed arrangement (layout.json, Tuning rules).
//   - With one or more mechanism groups after the first, the Testing graph area holds two graphs: "Target vs. actual"
//     on top and the first extra group's mechanismResponse graph under it; more groups get no graph on the tab.
//   - detectRobotFeatures names each group after the first ('mechanism:<group>'); the first is the "Target vs. actual"
//     card's.
// defaultLayout.ts is bundled with esbuild into a fresh OS temp folder.  Nothing is written inside the repository.
// Run: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { cardScale, fitScale, layoutExtents, reflowIntoCols } from '../src/dashboard/layoutGeometry.ts';
import { gridHoles } from '../src/dashboard/layoutPack.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
let M; // defaultLayout.ts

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

async function bundle(name) {
  const out = path.join(tmp, `${name}.cjs`);
  const layout = JSON.stringify(slash(LAYOUT));
  await build({
    stdin: {
      contents: [
        `export { makeDefaultLayout, layoutSignature, adaptLayoutToRobot, detectRobotFeatures, layoutFeatures, extraMechanismGroups } from ${layout};`,
        `export { useRobot } from ${JSON.stringify(slash(path.join(APP, 'src/robot/store.ts')))};`,
        `export { getGridSize, nudgeWidget, setVisibleSize, useLayout, readLayoutAutoRecord, writeLayoutAutoRecord } from ${JSON.stringify(slash(path.join(APP, 'src/dashboard/layoutStore.ts')))};`,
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
  });
  return require(out);
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-testing-graphs-'));
  process.once('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
  installBrowserStandIns();
  M = await bundle('today');
});

/** Runs `fn` with a window of w x h CSS px (the first-start estimate of the grid) and the robot store holding `state`. */
function at([w, h], state, fn) {
  const saved = { w: globalThis.innerWidth, h: globalThis.innerHeight };
  Object.assign(globalThis, { innerWidth: w, innerHeight: h });
  const init = M.useRobot.getInitialState();
  const before = { ...init };
  Object.assign(init, state);
  M.useRobot.setState(init, true);
  try {
    return fn();
  } finally {
    for (const k of Object.keys(init)) if (!(k in before)) delete init[k];
    Object.assign(init, before);
    M.useRobot.setState(init, true);
    Object.assign(globalThis, { innerWidth: saved.w, innerHeight: saved.h });
  }
}

/** The D4 harness output with the random ids replaced (they differ on every call). */
function harness(features, size, state = {}) {
  const layout = at(size, state, () => M.makeDefaultLayout(features, { name: 'd4-harness' }));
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

/** A tab's cards as [type, title, x, y, w, h]. */
const cells = (tab) => tab.widgets.map((w) => [w.type, w.title, w.x, w.y, w.w, w.h]);
const tabOf = (layout, mode) => layout.tabs.find((t) => (t.mode ?? 'none') === mode);

test('default tabs 2: the same layout at every window size, and every tab fills the 24 x 13 grid exactly', () => {
  assert.equal(M.getGridSize(), 64, 'the design grid is drawn 1:1');
  for (const features of [[], ALL_FEATURES, ['mechanism:Lift'], [...ALL_FEATURES, 'mechanism:Launcher', 'mechanism:Lift']]) {
    const layouts = SIZES.map((size) => harness(features, size));
    for (const l of layouts.slice(1)) assert.deepEqual(l, layouts[0], `${features.length} features: no window size changes it`);
    const l = layouts[0];
    assert.deepEqual(
      l.tabs.map((t) => [t.name, t.mode ?? 'none']),
      [
        ['Setup', 'disabled'],
        ['Autonomous', 'auto'],
        ['TeleOp', 'teleop'],
        ['Testing', 'testing'],
        ['Tuning', 'none'],
      ],
    );
    for (const t of l.tabs) assert.deepEqual(gridHoles(t.widgets, 24, 13), [], `${t.name} with ${features.length} features`);
  }
  // 37 cards with the basic Tuning tab
  assert.equal(harness([], SIZES[0]).tabs.reduce((n, t) => n + t.widgets.length, 0), 37);
});

test('Fit to window: the scale, the smallest text, and what scrolls for the five default tabs at common window sizes', () => {
  const layout = harness([], SIZES[1]);
  const extents = layoutExtents(layout);
  const rows = [];
  for (const [sw, sh] of [[1000, 640], [1366, 768], [1920, 1080]]) {
    for (const display of [1, 1.25, 1.5]) {
      for (const ui of [1, 1.25]) {
        // The window at this display scaling (never under its smallest size), and its CSS px at this UI scale.
        const win = { w: Math.max(1000, sw / display) / ui, h: Math.max(640, sh / display) / ui };
        const short = win.h <= 700;
        const area = { w: win.w - (win.w < 1200 ? 64 : 224) - (short ? 18 : 22), h: win.h - (short ? 173 : 181) };
        const scale = cardScale(extents, area, win, ui, 64, 10);
        const cols = Math.floor((area.w / scale - 10) / 64 + 1e-6);
        const down = layout.tabs.map((t) => {
          const moved = reflowIntoCols(t.widgets, cols, true);
          const cards = t.widgets.map((w) => moved.get(w.id) ?? w);
          assert.ok(cards.every((c) => c.x + c.w <= cols), 'nothing past the right edge');
          return (Math.max(...cards.map((c) => c.y + c.h)) * 64 + 10) * scale > area.h + 0.5;
        });
        const before = fitScale(extents, area, 64, 10) * ui;
        const after = scale * ui;
        assert.ok(12 * after >= 12 - 1e-9 && 11 * after >= 11 - 1e-9, 'values and notes');
        rows.push([`${sw} x ${sh}, ${display * 100}%, UI ${ui * 100}`, +before.toFixed(3), +(11 * before).toFixed(1), +after.toFixed(3), +(11 * after).toFixed(1), down.filter(Boolean).length]);
      }
    }
  }
  // Scale and smallest text (px) without the lower limit, then with it, and how many of the tabs scroll.
  assert.deepEqual(rows, [
    ['1000 x 640, 100%, UI 100', 0.554, 6.1, 1, 11, 5],
    ['1000 x 640, 100%, UI 125', 0.503, 5.5, 1.25, 13.8, 5],
    ['1000 x 640, 125%, UI 100', 0.554, 6.1, 1, 11, 5],
    ['1000 x 640, 125%, UI 125', 0.503, 5.5, 1.25, 13.8, 5],
    ['1000 x 640, 150%, UI 100', 0.554, 6.1, 1, 11, 5],
    ['1000 x 640, 150%, UI 125', 0.503, 5.5, 1.25, 13.8, 5],
    ['1366 x 768, 100%, UI 100', 0.697, 7.7, 1, 11, 5],
    ['1366 x 768, 100%, UI 125', 0.655, 7.2, 1.25, 13.8, 5],
    ['1366 x 768, 125%, UI 100', 0.554, 6.1, 1, 11, 5],
    ['1366 x 768, 125%, UI 125', 0.503, 5.5, 1.25, 13.8, 5],
    ['1366 x 768, 150%, UI 100', 0.554, 6.1, 1, 11, 5],
    ['1366 x 768, 150%, UI 125', 0.503, 5.5, 1.25, 13.8, 5],
    ['1920 x 1080, 100%, UI 100', 1.067, 11.7, 1.067, 11.7, 0],
    ['1920 x 1080, 100%, UI 125', 1.014, 11.2, 1.334, 14.7, 5],
    ['1920 x 1080, 125%, UI 100', 0.811, 8.9, 1, 11, 5],
    ['1920 x 1080, 125%, UI 125', 0.769, 8.5, 1.25, 13.8, 5],
    ['1920 x 1080, 150%, UI 100', 0.64, 7, 1, 11, 5],
    ['1920 x 1080, 150%, UI 125', 0.597, 6.6, 1.25, 13.8, 5],
  ]);
});

test('keyboard moves in a small window work on the cards as shown, and save only the card that moved', () => {
  const W = (id, x, y, w, h) => ({ id, type: 'graph', title: id, x, y, w, h, config: {} });
  const saved = [W('a', 0, 0, 10, 4), W('b', 10, 0, 7, 4), W('c', 17, 0, 7, 4)];
  const start = () => {
    M.useLayout.setState({ name: 'Keys', layout: { version: 1, tabs: [{ id: 't', name: 'T', widgets: saved }] }, loaded: true, locked: false });
    const moved = reflowIntoCols(saved, 17, true);
    assert.deepEqual([...moved], [['c', { x: 0, y: 4, w: 7, h: 4 }]]);
    return { widgets: saved.map((w) => ({ ...w, ...moved.get(w.id) })), cols: 17, settle: () => [] };
  };
  const places = () => M.useLayout.getState().layout.tabs[0].widgets.map((w) => [w.id, w.x, w.y]);
  let view = start();
  assert.equal(M.nudgeWidget('t', 'c', { dx: 1 }, undefined, view).ok, true);
  assert.deepEqual(places(), [['a', 0, 0], ['b', 10, 0], ['c', 1, 4]], 'one step from where it is shown');
  view = start();
  assert.deepEqual(M.nudgeWidget('t', 'c', { dy: -1 }, undefined, view), { ok: false, reason: 'occupied' });
  assert.deepEqual(M.nudgeWidget('t', 'b', { dx: 1 }, undefined, view), { ok: false, reason: 'edge' }, 'not past the columns in the window');
  assert.deepEqual(places(), [['a', 0, 0], ['b', 10, 0], ['c', 17, 0]]);
});

test('default tabs 2: Tuning is one fixed arrangement, with the stated fallbacks (layout.json)', () => {
  const tuning = (features) => cells(tabOf(harness(features, SIZES[1]), 'none'));
  assert.deepEqual(tuning([]), [
    ['pidTuner', 'PID tuner', 0, 0, 10, 13],
    ['graph', 'Graph', 10, 0, 14, 6],
    ['telemetry', 'Telemetry', 10, 6, 14, 7],
  ]);
  assert.deepEqual(tuning(ALL_FEATURES), [
    ['flywheelTuner', 'Flywheel tuner', 0, 0, 10, 13],
    ['shotTable', 'Shot table', 10, 0, 14, 6],
    ['limelight', 'Limelight', 10, 6, 7, 7],
    ['boolean-box', 'At speed', 17, 6, 7, 2],
    ['telemetry', 'Telemetry', 17, 8, 7, 5],
  ]);
  assert.deepEqual(tuning(['atSpeed']), [
    ['pidTuner', 'PID tuner', 0, 0, 10, 13],
    ['graph', 'Graph', 10, 0, 14, 6],
    ['boolean-box', 'At speed', 10, 6, 14, 2],
    ['telemetry', 'Telemetry', 10, 8, 14, 5],
  ]);
  assert.deepEqual(tuning(['limelight', 'shotTable']), [
    ['pidTuner', 'PID tuner', 0, 0, 10, 13],
    ['shotTable', 'Shot table', 10, 0, 14, 6],
    ['limelight', 'Limelight', 10, 6, 7, 7],
    ['telemetry', 'Telemetry', 17, 6, 7, 7],
  ]);
  assert.deepEqual(tuning(['flywheel']).slice(0, 1), [['flywheelTuner', 'Flywheel tuner', 0, 0, 10, 13]]);
});

test('new cards for the robot: a default layout with other card sizes, from an earlier version, keeps its cards', () => {
  const robot = { ...live, topics: topics([['Shooter/VelocityTps', 'double'], ['Shooter/AtSpeed', 'boolean']]) };
  const adapt = (change) =>
    at(SIZES[1], robot, () => {
      const layout = structuredClone(M.makeDefaultLayout([], { name: 'Default' }));
      change?.(layout);
      M.useLayout.setState({ name: 'Default', layout, loaded: true, locked: false });
      M.writeLayoutAutoRecord('Default', { ...M.readLayoutAutoRecord('Default'), sig: M.layoutSignature(layout) });
      M.adaptLayoutToRobot();
      return [layout, M.useLayout.getState().layout];
    });
  const [, today] = adapt();
  assert.equal(cells(tabOf(today, 'none'))[0][0], 'flywheelTuner', 'the untouched default of this version gets its cards');
  const [before, after] = adapt((l) => {
    const setup = tabOf(l, 'disabled').widgets;
    Object.assign(setup.find((w) => w.title === 'Auto choices'), { h: 6 });
    Object.assign(setup.find((w) => w.title === 'Robot buttons'), { y: 9, h: 4 });
  });
  assert.deepEqual(after, before);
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

test('D4 harness: a second mechanism group splits the Testing graph area; more groups add no graph', () => {
  for (const features of [[], ALL_FEATURES]) {
    const plain = harness(features, SIZES[1], live);
    for (const groups of [['mechanism:Launcher'], ['mechanism:Launcher', 'mechanism:Lift']]) {
      const withGroups = harness([...features, ...groups], SIZES[1], live);
      assert.equal(withGroups.tabs.length, plain.tabs.length);
      withGroups.tabs.forEach((tab, i) => {
        if (tab.mode !== 'testing') {
          assert.deepEqual(tab, plain.tabs[i], `${tab.name} unchanged`);
          return;
        }
        const was = cells(plain.tabs[i]);
        const now = cells(tab);
        // Target vs. actual takes the top half of the graph area, the first extra group (sorted) the bottom half.
        assert.deepEqual(was[0], ['graph', 'Target vs. actual', 0, 0, 10, 8]);
        assert.deepEqual(now[0], ['graph', 'Target vs. actual', 0, 0, 10, 4]);
        assert.deepEqual(now.slice(1, was.length), was.slice(1), 'the other cards keep their cells');
        assert.deepEqual(now.slice(was.length), [['graph', 'Launcher: target vs. actual', 0, 4, 10, 4]], `${groups.length} groups: one graph`);
        assert.deepEqual(gridHoles(tab.widgets, 24, 13), []);
        const added = tab.widgets[tab.widgets.length - 1];
        assert.equal(added.config.windowSec, 5);
        assert.equal(added.config.rightLabel, 'Volts');
        assert.equal(added.config.roles.find((r) => r.role === 'measured').group, 'Launcher');
        assert.ok(!added.config.slot, 'not a slot card');
        // On the robot, the card finds its own group's lines by role.
        const eff = M.effectiveConfig(added.config, { topics: ROBOT });
        assert.equal(eff.state, 'resolved');
        assert.deepEqual(eff.config.series.map((s) => s.topic), ['Launcher/Setpoint', 'Launcher/Goal', 'Launcher/Measured', 'Launcher/AppliedVolts']);
        assert.deepEqual(eff.config.series[0], { topic: 'Launcher/Setpoint', label: 'Setpoint', dashed: true, stepped: true });
      });
    }
  }
});

test('D4 harness: the record keeps the groups, so the same features draw the same layout', () => {
  const features = ['mechanism:Lift', 'flywheel'];
  const a = harness(features, SIZES[1]);
  const b = harness([...M.layoutFeatures(features)], SIZES[1]);
  assert.deepEqual(a, b);
});

// Last: a measured grid stays measured for the rest of the file.
test('D4 harness: a grid narrower than the tabs (7 columns) changes nothing: Fit to window scales, nothing moves', () => {
  const before = harness(['mechanism:Launcher'], SIZES[0], live);
  M.setVisibleSize(7, 7);
  assert.deepEqual(harness(['mechanism:Launcher'], SIZES[0], live), before);
});
