// 1.9.26 look and words: details that a style or a word change broke before, checked in the source and in the pure helpers.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { keyParts, SHORTCUTS } from '../src/dashboard/dashKeys.ts';
import { platformName } from '../src/lib/platform.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

test('drop-down fields draw their own arrow, and a contrast theme gets the system arrow back', () => {
  const css = read('styles/theme/inputs.css');
  assert.match(css, /select:is\(\.select, \.input\) \{[^}]*appearance: none;[^}]*var\(--icon-chevron\)[^}]*right 12px center/);
  assert.match(read('styles/forcedColors.css'), /select:is\(\.select, \.input\) \{\s*appearance: auto;/);
  assert.match(read('styles/brand.css'), /--icon-chevron: url\(/);
});

test('Limelight pipelines keep their height in the list that scrolls, and default recording names keep their time', () => {
  assert.match(read('pages/vision/vision.css'), /\.vp-pipe \{[^}]*flex: none;/);
  const list = read('pages/logs/Recordings.tsx');
  assert.match(list, /const END = 8;[\s\S]*name\.slice\(0, cut\)[\s\S]*name\.slice\(cut\)/, 'recording-2026-12-29_05-00-12: the last 8 characters');
  assert.match(list, /<CutName name=\{displayName\(it\.name\)\} \/>/);
  assert.match(read('pages/logs/styles/recordings.css'), /\.rec-list \.rec-cut-start \{[^}]*overflow: hidden;/);
});

test('shortcuts: keys are split into single keys, and mouse actions are not drawn as keys', () => {
  assert.deepEqual(keyParts('Ctrl+Y / Ctrl+Shift+Z'), [{ key: 'Ctrl+Y' }, { word: 'or', key: 'Ctrl+Shift+Z' }]);
  assert.deepEqual(keyParts('Tab, then Space'), [{ key: 'Tab' }, { word: 'then', key: 'Space' }]);
  assert.deepEqual(keyParts('Ctrl+,'), [{ key: 'Ctrl+,' }]);
  assert.deepEqual(SHORTCUTS.filter((s) => s.plain).map((s) => s.keys), ['Click a title bar', 'Double-click a title', 'Alt+drop']);
});

test('platformName: a name for people', () => {
  assert.equal(platformName('win32'), 'Windows');
  assert.equal(platformName('Win32'), 'Windows');
  assert.equal(platformName('darwin'), 'macOS');
  assert.equal(platformName('MacIntel'), 'macOS');
  assert.equal(platformName('Linux x86_64'), 'Linux');
});

test('a menu has no fixed 70% height, and marks that more items are below', () => {
  assert.doesNotMatch(read('styles/theme/overlays.css'), /max-height: 70vh/);
  assert.match(read('styles/theme/overlays.css'), /\.menu\[data-more-below\]::after/);
  assert.match(read('components/Menu.tsx'), /toggleAttribute\('data-more-below'/);
});

test('one name for going back to the defaults, and for ending a connection attempt', () => {
  for (const f of ['AppearanceTab', 'NetworkTab', 'RatesCard', 'DeveloperTab', 'ProjectTab', 'ServerPortCard', 'ThemeCard']) {
    const src = read(`pages/settings/${f}.tsx`);
    assert.match(src, /Reset to defaults/, f);
    assert.doesNotMatch(src, /Revert to|Reset to the|Reset to 12|Reset to 50/, f);
  }
  assert.match(read('shell/ConnectionBar.tsx'), /connected \? 'Disconnect' : 'Stop trying'\}/);
  assert.match(read('shell/titlebar/appMenus.ts'), /'connected' \? 'Disconnect' : 'Stop trying'/);
});

test('the shot table and the flywheel charts name their axis at the default card sizes', () => {
  const min = Number(/AXIS_TITLE_MIN_H = (\d+);/.exec(read('lib/canvas.ts'))[1]);
  assert.ok(min <= 156, 'the Shot table card of the default Tuning tab has a chart 156 px high');
});

test('the Dashboard boxes are called cards: no menu, tooltip, or message there says widget', () => {
  const bad = [];
  for (const f of fs.readdirSync(path.join(SRC, 'dashboard')).filter((x) => /\.tsx?$/.test(x)))
    for (const m of read(`dashboard/${f}`).matchAll(/(?:label|title|desc|hint|what|aria-label|placeholder)(?:=|: )(['"`])((?:(?!\1).)*\bwidgets?\b(?:(?!\1).)*)\1/gi)) bad.push(`${f}: ${m[2]}`);
  assert.match(read('pages/DashboardPage.tsx'), /`Remove \$\{ids\.length\} cards`/);
  // Text that the copy lint does not read or that names a card in a guide.
  const all = { 'pages/editor/lang/ftcApi.ts': /\bwidgets?\b/i, '../../robot/sim/src/com/kinetic/sim/DemoConstants.java': /\bwidgets?\b/i, 'pages/DashboardPage.tsx': /`[^`]*\} widgets?`/ };
  for (const f of fs.readdirSync(path.join(SRC, '../../docs')).filter((x) => x.endsWith('.md') && x !== 'changelog.md')) all[`../../docs/${f}`] = /(?<![/(#\w-])widgets?\b(?!\.md|-)/i;
  for (const [f, re] of Object.entries(all)) assert.doesNotMatch(read(f), re, f);
  assert.deepEqual(bad, []);
});

test('the settings of a card offer its own type first, and an offline card draws no value dashes', () => {
  assert.match(read('dashboard/WidgetSettingsModal.tsx'), /!showAs\.some\(\(c\) => c\.def\.type === draft\.type\) && <option value=\{draft\.type\}>/);
  assert.match(read('widgets/special/DriveWidgets.tsx'), /\{showValues && known && \(/);
});
