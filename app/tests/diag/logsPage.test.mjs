// Logs page wiring that a unit test cannot render (React): the Robot log tab keeps its state across tab switches, the
// nav effect re-runs for every navigate('logs', {tab}), and a long log line wraps inside its row.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCss } from '../helpers/css.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8');

test('LogsPage keeps the Robot log mounted and keys its tab effect on the params object', () => {
  const src = read('src/pages/LogsPage.tsx');
  assert.match(src, /useNav\(\(s\) => s\.params\)/, 'reads the whole params object');
  assert.match(src, /\}, \[navParams\]\);/, 'the tab effect runs for every new params object');
  assert.doesNotMatch(src, /s\.params\.tab\)/, 'no selector on params.tab alone');
  // The Robot log lives in its own body, hidden (not unmounted) while another tab shows.
  assert.match(src, /hidden=\{tab !== 'robot'\}/);
  assert.match(src, /<RobotLog active=\{tab === 'robot'\}/);
  const keyed = /key=\{tab\}[\s\S]*?<\/div>/.exec(src)?.[0] ?? '';
  assert.doesNotMatch(keyed, /RobotLog/, 'the remounting body never holds the Robot log');
});

test('a hidden tab body is really hidden, and robot log rows wrap inside the row by default', () => {
  const css = readCss('pages/logs/logs.css');
  assert.match(css, /\.logs-tab-body\[hidden\]\s*\{\s*display: none;/);
  const text = /\.robot-log \.rl-text \{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(text, /white-space: pre-wrap/);
  assert.match(text, /overflow-wrap: anywhere/);
  assert.match(text, /min-width: 0/);
  const robot = read('src/pages/logs/RobotLog.tsx');
  assert.match(robot, /usePersistentState<boolean>\(WRAP_KEY, true\)/, 'Wrap lines is on unless the user turned it off');
  assert.match(robot, /if \(!active\) return;/, 'F3 is not taken while the tab is hidden');
  assert.match(robot, /if \(active && !replaying && status === 'connected'/, 'a hidden tab never loads the robot log by itself');
});

test('the competition-mode USB confirmation is cleared whenever competition mode turns off, panel mounted or not', () => {
  const usb = read('src/pages/logs/UsbLogs.tsx');
  // Module level: the panel unmounts in the same render that turns competition mode off, so an effect would miss it.
  assert.match(usb, /^useRobot\.subscribe\(\(s\) => \{\s*if \(!robotRequestsBlocked\(s\)\) competitionUsbOk = false;/m);
  assert.match(usb, /okLabel: 'Use USB'/);
  assert.match(usb, /Never while queued or on the field/);
  // Wi-Fi adb is the robot network: competition mode lists USB devices only.
  assert.match(usb, /competition \? found\.filter\(\(d\) => d\.transport === 'usb'\)/);
});
