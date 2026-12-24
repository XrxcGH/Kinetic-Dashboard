// Unit tests for item 4 S8 (the app part): Settings > Appearance > Window (the title bar row with Restart now, Remember
// window position, and Fit beside the Driver Station), the Send button row in the Dashboard card, Settings > Developer >
// Open developer tools, and the "Everywhere" shortcuts.  The tabs import React, the stores, and the IPC proxy, so these
// tests read the sources as text instead of importing them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const appearance = read('src/pages/settings/AppearanceTab.tsx');
const developer = read('src/pages/settings/DeveloperTab.tsx');
const shortcuts = read('src/pages/settings/ShortcutsTab.tsx');
const settingsPage = read('src/pages/SettingsPage.tsx');
const ipc = read('shared/ipc.ts');
const css = read('src/pages/settings/settings.css');

/** The source of one top-level function, from its declaration to the next top-level declaration. */
function fnBody(src, name) {
  const start = src.search(new RegExp(`^(export )?(async )?function ${name}\\b`, 'm'));
  assert.ok(start >= 0, `function ${name} exists`);
  const rest = src.slice(start + 1);
  const next = rest.search(/^(export |const |function |async function |type |interface |\/\/ -{8})/m);
  return next < 0 ? src.slice(start) : src.slice(start, start + 1 + next);
}

/** Indexes of each needle in order; fails when one is missing or out of order. */
function assertOrder(src, needles, what) {
  let at = -1;
  for (const n of needles) {
    const i = src.indexOf(n, at + 1);
    assert.ok(i > at, `${what}: "${n}" comes after the previous item`);
    at = i;
  }
}

test('the Send button row uses the shared key and hook from widgetEnv (no repeated literal)', () => {
  assert.match(appearance, /import \{ TEXT_SEND_BUTTON_KEY, useTextSendButton \} from '\.\.\/\.\.\/dashboard\/widgetEnv';/);
  for (const f of readdirSync(new URL('../src/pages/settings/', import.meta.url))) {
    if (!/\.tsx?$/.test(f)) continue;
    assert.doesNotMatch(read(`src/pages/settings/${f}`), /['"]textInputSendButton['"]/, `${f} does not repeat the key`);
  }
  const dash = fnBody(appearance, 'DashboardCard');
  assert.match(dash, /useTextSendButton\(\)/);
  assert.match(dash, /data-setting=\{TEXT_SEND_BUTTON_KEY\}/);
  assertOrder(dash, ['label="Lock layout"', 'label="Always show a Send button on text inputs"'], 'Dashboard card');
  assert.match(dash, /Off: the Send button appears only while a text input has text that is not sent yet\. Enter always sends\./);
  assert.match(dash, /sub="The grid that widgets snap to, and text inputs\."/);
});

test('Remember window position moved from the Dashboard card to the Window card', () => {
  assert.doesNotMatch(fnBody(appearance, 'DashboardCard'), /rememberWindow|Remember window position/);
  const win = fnBody(appearance, 'WindowCard');
  assert.match(win, /useAppSetting<boolean>\('rememberWindow', true\)/);
  assert.equal(appearance.match(/'rememberWindow'/g).length, 1, 'one rememberWindow hook');
});

test('the Window card: id "window", after Mode and size, rows in the spec order', () => {
  assertOrder(fnBody(appearance, 'AppearanceTab'), ['<ModeCard />', '<WindowCard />', '<ThemeCard />'], 'Appearance cards');
  const win = fnBody(appearance, 'WindowCard');
  assert.match(win, /<Card id="window" title="Window"/);
  assertOrder(win, ['<TitleBarRow', 'label="Remember window position"', '<FitBesideDsRows />'], 'Window rows');
  // navigate('settings', { section: 'window' }) opens Appearance and scrolls to #settings-window (Card's id).
  assert.match(settingsPage, /window: 'appearance'/);
});

test('Use the Windows (or macOS) title bar: the titleBarStyle key, the hints, and the restart notice', () => {
  const row = fnBody(appearance, 'TitleBarRow');
  assert.match(row, /useAppSetting<string>\('titleBarStyle', 'custom'\)/);
  assert.match(row, /setStyle\(v \? 'native' : 'custom'\)/);
  assert.match(row, /Shows the standard Windows frame and its window buttons\. Takes effect after a restart\./);
  assert.match(row, /Restart Kinetic to apply this\./);
  assert.match(row, /\(In a development build, restart the dev script instead\.\)/);
  assert.match(row, /Restart now/);
  assert.match(row, /Shows the standard macOS title bar above Kinetic's menus\. Takes effect after a restart\./);
  assert.match(row, /On Linux, Kinetic always uses the system title bar\./);
  // Disabled outside the desktop app and on Linux; the running frame comes from main, the wanted one from windowFrame
  // (shared/macos.ts), the same rule main uses.
  assert.match(row, /const enabled = isElectron && \(windows \|\| mac\);/);
  assert.match(row, /native\.window\s*\.state\(\)/);
  assert.match(row, /windowFrame\(/);
});

test('Restart now asks about busy jobs and a recording, then flushes the settings before it relaunches', () => {
  const r = fnBody(appearance, 'restartKinetic');
  assertOrder(r, ['native.window.busy()', 'useRecorder.getState().recording', 'askConfirm(', 'stopRecording()', 'await flushAppSettings()', 'native.window.relaunch()'], 'restart flow');
  assert.match(r, /Restarting stops these:/);
  assert.match(r, /okLabel: 'Restart anyway'/);
  assert.match(r, /danger: true/);
});

test('Fit beside the Driver Station: keys, sides, the space, and Fit now with explicit values', () => {
  const fit = fnBody(appearance, 'FitBesideDsRows');
  assert.match(fit, /useAppSetting<boolean>\('fitBesideDs', false\)/);
  assert.match(fit, /useAppSetting<unknown>\('dsDockSide', 'right'\)/);
  assert.match(fit, /useAppSetting<unknown>\('dsDockSize', undefined\)/);
  assert.match(fit, /sanitizeDsFit\(\{ side: sideRaw, size: sizeRaw \}\)/);
  // Fit now and turning the switch on pass { side, size } (the settings write is batched).
  assert.equal(fit.match(/fitNow\(\{ side, size \}\)/g).length, 2);
  assert.match(fit, /native\.window\.fitBesideDs\(opts\)/);
  assert.match(fit, /rovingKeyDown\(e, DS_SIDES, side, setSide\)/);
  assert.match(fit, /Kinetic does not move the other window\./);
  assert.match(appearance, /DS_SIDE_LABEL: Record<DsSide, string> = \{ right: 'Right', left: 'Left', bottom: 'Below' \}/);
  assert.match(fnBody(appearance, 'fitResultText'), /This screen leaves room for only \$\{r\.reserve\} px\./);
});

test('Developer: an Open developer tools card that calls native.window.toggleDevTools', () => {
  assertOrder(fnBody(developer, 'DeveloperTab'), ['<DataFolderCard />', '<DevToolsCard />'], 'Developer cards');
  const card = fnBody(developer, 'DevToolsCard');
  assert.match(card, /native\.window\.toggleDevTools\(\)/);
  assert.match(card, /Open developer tools/);
  assert.match(card, /disabled=\{!isElectron\}/);
});

test('Shortcuts: the Everywhere group comes first, then Dashboard and Other pages, and it lists the title bar keys', () => {
  const everywhere = shortcuts.slice(shortcuts.indexOf('const EVERYWHERE'), shortcuts.indexOf('const OTHER_PAGES'));
  for (const k of ["'Alt / F10'", "'Alt+F'", "'Alt+E'", "'Alt+V'", "'Alt+R'", "'Alt+H'", "'Esc'", "'Ctrl+,'", "'F1'", "'F11'", "'Ctrl+='", "'Ctrl+-'", "'Ctrl+0'"]) {
    assert.ok(everywhere.includes(k), `Everywhere lists ${k}`);
  }
  assertOrder(fnBody(shortcuts, 'ShortcutsTab'), ['title="Everywhere"', 'title="Dashboard"'], 'shortcut groups');
  assertOrder(fnBody(shortcuts, 'ShortcutsTab'), ['title="Dashboard" rows={DASHBOARD}', 'title="Other pages" rows={OTHER_PAGES}'], 'shortcut groups');
  assert.ok(everywhere.indexOf("'Esc'") < everywhere.indexOf("'F10'"), 'the key that stops the robot is the first row');
  assert.match(shortcuts, /const DASHBOARD = SHORTCUTS\.filter\(\(s\) => !s\.keys\.startsWith\('Esc'\)\);/, 'and stands there once');
  assert.match(shortcuts, /sub="Grouped by where they work\."/);
  assert.doesNotMatch(shortcuts, /settings-table-box/, 'the list is not cut at a fixed height');
});

test('every native.window method these tabs call is in the IPC contract', () => {
  const block = ipc.slice(ipc.indexOf('  window: {'), ipc.indexOf('/** The app window\'s frame and state'));
  const used = new Set([...`${appearance}\n${developer}`.matchAll(/native\.window\s*\.(\w+)\(/g)].map((m) => m[1]));
  assert.ok(used.size >= 5);
  for (const m of used) assert.match(block, new RegExp(`\\b${m}\\(`), `window.${m} is declared in shared/ipc.ts`);
});

test('the new classes have CSS', () => {
  for (const c of ['settings-restart', 'settings-restart-text', 'settings-confirm', 'settings-confirm-list', 'settings-subrows', 'settings-px-input', 'settings-fit-actions', 'settings-fit-result', 'settings-table-group', 'settings-toggle-hook']) {
    assert.match(css, new RegExp(`\\.${c}\\b`), `.${c} is styled`);
  }
});

test('Fit beside the Driver Station copy never says a bare "Driver Station" (it is not the Drive Station page)', () => {
  const src = `${fnBody(appearance, 'fitResultText')}\n${fnBody(appearance, 'FitBesideDsRows')}`;
  const bare = [...src.matchAll(/Driver Station/g)].filter((m) => {
    const before = src.slice(Math.max(0, m.index - 16), m.index);
    const after = src.slice(m.index + 'Driver Station'.length, m.index + 'Driver Station'.length + 4);
    return !before.endsWith('FTC ') && !before.endsWith('Fit beside the ') && after !== ' app';
  });
  assert.deepEqual(bare.map((m) => src.slice(m.index - 30, m.index + 20)), []);
});
