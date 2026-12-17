// Unit tests for the shell's pure helpers added in W5F: the title bar measurement (full screen drops the caption
// reserve although Electron keeps windowControlsOverlay.visible true), the shared battery format, and the dev server's
// watch exclusions (npm run dist:dir writes release/ while Vite runs).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_TITLEBAR_HEIGHT, PLACEHOLDER_RESERVE, titlebarMetrics } from '../src/shell/titlebar/titlebarMeasure.ts';
import { formatVolts } from '../src/robot/format.ts';

const RECT = { x: 0, width: 1296, height: 40 }; // a 1440 px window with 144 px of caption buttons

test('titlebarMetrics: the overlay rectangle sets the height and the caption reserve in a framed window', () => {
  const m = titlebarMetrics({ electron: true, fullScreen: false, overlayVisible: true, overlayRect: RECT, innerWidth: 1440, placeholder: false });
  assert.deepEqual(m, { height: 40, reserve: '144px', offset: '40px' });
});

test('titlebarMetrics: full screen has no caption reserve even while the overlay still reports visible (L9)', () => {
  const m = titlebarMetrics({ electron: true, fullScreen: true, overlayVisible: true, overlayRect: RECT, innerWidth: 1440, placeholder: false });
  assert.equal(m.reserve, '0px');
  assert.equal(m.height, DEFAULT_TITLEBAR_HEIGHT);
  assert.equal(m.offset, '0px');
});

test('titlebarMetrics: a short or missing overlay falls back to the default height', () => {
  const short = titlebarMetrics({
    electron: true,
    fullScreen: false,
    overlayVisible: true,
    overlayRect: { x: 0, width: 1000, height: 20 },
    innerWidth: 1138,
    placeholder: false,
  });
  assert.equal(short.height, DEFAULT_TITLEBAR_HEIGHT);
  assert.equal(short.reserve, '138px');
  const none = titlebarMetrics({ electron: true, fullScreen: false, overlayVisible: false, overlayRect: null, innerWidth: 1440, placeholder: false });
  assert.deepEqual(none, { height: DEFAULT_TITLEBAR_HEIGHT, reserve: '0px', offset: `${DEFAULT_TITLEBAR_HEIGHT}px` });
});

test('titlebarMetrics: the browser preview reserves room for its placeholder buttons; a plain browser reserves none', () => {
  const preview = titlebarMetrics({ electron: false, fullScreen: false, overlayVisible: false, overlayRect: null, innerWidth: 1280, placeholder: true });
  assert.equal(preview.reserve, PLACEHOLDER_RESERVE);
  const plain = titlebarMetrics({ electron: false, fullScreen: false, overlayVisible: false, overlayRect: null, innerWidth: 1280, placeholder: false });
  assert.equal(plain.reserve, '0px');
  assert.equal(plain.height, DEFAULT_TITLEBAR_HEIGHT);
});

test('formatVolts: two decimals in both bars, so 11.96 V never reads as 12.0 V (L11)', () => {
  assert.equal(formatVolts(12.96), '12.96 V');
  assert.equal(formatVolts(11.96), '11.96 V');
  assert.equal(formatVolts(13), '13.00 V');
  assert.equal(formatVolts(Number.NaN), '– V');
  assert.equal(formatVolts(Number.POSITIVE_INFINITY), '– V');
});

test('the connection bar formats the battery with formatVolts (the status bar no longer repeats it, 1.9.1 B8)', () => {
  const src = readFileSync(new URL('../src/shell/ConnectionBar.tsx', import.meta.url), 'utf8');
  assert.match(src, /formatVolts\(battery\)/, 'ConnectionBar.tsx uses formatVolts');
  assert.doesNotMatch(src, /battery\.toFixed\(/, 'ConnectionBar.tsx has no hand-rolled battery format');
  assert.doesNotMatch(readFileSync(new URL('../src/shell/StatusBar.tsx', import.meta.url), 'utf8'), /formatVolts|useBatteryVolts/, 'the status bar shows no battery');
});

test('vite.config.ts keeps the dev server from watching build output (L10: EBUSY during dist:dir)', () => {
  const src = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
  assert.match(src, /ignored:\s*\[[^\]]*'\*\*\/release\/\*\*'/);
  assert.match(src, /ignored:\s*\[[^\]]*'\*\*\/dist-electron\/\*\*'/);
});

test('competition mode copy: the status bar and the Drive Station say competition mode is on, not "connect"', () => {
  const nc = readFileSync(new URL('../src/components/notConnected.tsx', import.meta.url), 'utf8');
  assert.match(nc, /COMPETITION_SETTINGS_PLACE = 'Settings > Network'/);
  assert.match(nc, /title: 'Competition mode is on'/);
  // the status bar's connection word says it (its tooltip has the full sentence); the middle shows only the team label
  const sb = readFileSync(new URL('../src/shell/StatusBar.tsx', import.meta.url), 'utf8');
  assert.match(sb, /'Robot: off \(competition mode\)'/);
  assert.match(sb, /tip: comp\.long/);
  const ds = readFileSync(new URL('../src/pages/DriverPage.tsx', import.meta.url), 'utf8');
  assert.match(ds, /Competition mode is on/);
});

test('Logs: both tabs drop the left-aligned count row while the centered empty state shows (AUDIT-45)', () => {
  const robot = readFileSync(new URL('../src/pages/logs/RobotLog.tsx', import.meta.url), 'utf8');
  assert.match(robot, /fetchedAt != null && \(\s*<div className="logs-status">/, 'RobotLog shows its count row only once loaded');
  const live = readFileSync(new URL('../src/pages/logs/LiveLog.tsx', import.meta.url), 'utf8');
  assert.match(live, /logs\.length > 0 && \(\s*<div className="logs-status">/, 'LiveLog shows its count row only with messages');
});
