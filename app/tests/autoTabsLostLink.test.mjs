// Auto tabs and a lost link (1.9.14): the store's opModeState is null from the moment the connection drops, which means
// "unknown" and not "no OpMode", so the current tab stays open; the robot's next report is compared with the last one.
// Runs the real robot and layout stores with dashboard/robotEvents.ts, in one bundle.
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let tmp;
let M;

before(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-auto-tabs-')));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: `export { useRobot } from './src/robot/store';
        export { useLayout, selectTab } from './src/dashboard/layoutStore';
        export * from './src/dashboard/robotEvents';`,
      resolveDir: APP,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.woff2': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  const g = globalThis;
  g.window = g;
  g.devicePixelRatio = 1;
  const ls = new Map();
  g.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => void ls.set(k, String(v)), removeItem: (k) => void ls.delete(k) };
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.addEventListener = () => {};
  g.dispatchEvent = () => true;
  g.removeEventListener = () => {};
  g.document ??= { addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [], documentElement: { style: { setProperty() {} }, dataset: {} } };
  M = createRequire(import.meta.url)(out);
  M.startRobotEvents();
});
after(() => tmp && fs.rmSync(tmp, { recursive: true, force: true }));

const AUTO = { t: 'opModeState', name: 'Red Auto', state: 'RUNNING', ts: 1 };
const DRIVE = { t: 'opModeState', name: 'Driver Control', state: 'RUNNING', ts: 2 };
const IDLE = { t: 'opModeState', name: '$Stop$Robot$', state: 'STOPPED', ts: 3 };
const opModes = () => [
  { name: 'Red Auto', group: 'Main', flavor: 'AUTONOMOUS' },
  { name: 'Driver Control', group: 'Main', flavor: 'TELEOP' },
];
const report = (opModeState) => M.useRobot.setState({ opModeState });
const drop = () => M.useRobot.setState({ status: 'connecting', opModeState: null });
const active = () => M.useLayout.getState().activeTabId;

const init = (o) => ({ ...o, state: 'INIT' });

beforeEach(() => {
  const tabs = [['setup', 'disabled'], ['auto', 'auto'], ['teleop', 'teleop'], ['mine', undefined]];
  M.useRobot.setState({ source: 'live', status: 'connected', opModes: opModes() });
  report(IDLE);
  M.useLayout.setState({ loaded: true, autoSwitch: true, autoSwitchPausedKey: null, activeTabId: 'setup', layout: { version: 1, tabs: tabs.map(([id, mode]) => ({ id, name: id, mode, widgets: [] })) } });
  report(AUTO);
  assert.equal(active(), 'auto');
});

test('a lost link keeps the current tab, and the same run after the reconnect changes nothing', () => {
  drop();
  assert.equal(active(), 'auto');
  assert.equal(M.autoTabMode(M.useRobot.getState()), null);
  M.useRobot.setState({ status: 'connected', opModes: opModes() });
  assert.equal(active(), 'auto');
  report({ ...AUTO, ts: 9 });
  assert.equal(active(), 'auto');
});

test('after the reconnect the tabs follow what the robot runs now', () => {
  drop();
  report(IDLE);
  assert.equal(active(), 'setup');
  report(AUTO);
  drop();
  report(DRIVE);
  assert.equal(active(), 'teleop');
});

test('a tab picked by hand stays, picked before or during the lost link', () => {
  M.selectTab('mine', true, M.currentOpModeKey());
  drop();
  assert.equal(active(), 'mine');
  assert.equal(M.useLayout.getState().autoSwitchPausedKey, 'Red Auto');
  M.selectTab('setup', true, M.currentOpModeKey());
  M.useRobot.setState({ status: 'connected' });
  report({ ...AUTO, ts: 9 });
  M.useRobot.setState({ opModes: opModes() });
  assert.equal(active(), 'setup');
});

test('a real stop still opens Setup, and with nothing running a lost link changes nothing', () => {
  report(IDLE);
  assert.equal(active(), 'setup');
  M.selectTab('mine', true, M.currentOpModeKey());
  drop();
  assert.equal(active(), 'mine');
  assert.equal(M.autoTabMode(M.useRobot.getState()), 'disabled');
});

// ------------------------------------------------------------------------------------------------ INIT

test('INIT keeps the tab with START and the auto choices open; START opens the tab of that OpMode', () => {
  report(IDLE);
  assert.equal(active(), 'setup');
  report(init(AUTO));
  assert.equal(active(), 'setup');
  assert.equal(M.autoTabMode(M.useRobot.getState()), null);
  M.useRobot.setState({ opModes: opModes() });
  assert.equal(active(), 'setup', 'a new OpMode list during INIT');
  report({ ...AUTO, ts: 5 });
  assert.equal(active(), 'auto');
  report(IDLE);
  assert.equal(active(), 'setup', 'STOP');
});

test('START leaves a tab picked by hand during INIT, and one that came while the link was lost still counts', () => {
  report(IDLE);
  report(init(AUTO));
  M.selectTab('mine', true, M.currentOpModeKey());
  report({ ...AUTO, ts: 5 });
  assert.equal(active(), 'mine');
  report(IDLE);
  report(init(DRIVE));
  drop();
  assert.equal(active(), 'setup');
  M.useRobot.setState({ status: 'connected' });
  report({ ...DRIVE, ts: 9 });
  assert.equal(active(), 'teleop');
});
