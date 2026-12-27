// The title bar's app-wide menus (src/shell/titlebar/appMenus.ts) and the page F1 opens (src/pages/DocsPage.tsx):
// which menus show, the Robot menu's Competition mode and Stop items, and Kinetic help.  Bundled with esbuild into a
// fresh OS temp folder (fix19/bundle.mjs); nothing is written inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, read } from './fix19/bundle.mjs';

let M;
let cleanup;
before(async () => {
  const b = await bundle('app-menus', [
    "export { buildAppMenus, shownMenus } from './src/shell/titlebar/appMenus.ts';",
    "export { startDoc } from './src/pages/DocsPage.tsx';",
    "export { useNav } from './src/lib/nav.ts';",
  ]);
  M = b.mod;
  cleanup = b.cleanup;
});
after(() => cleanup?.());

const ctx = (over = {}) => ({
  desktop: false,
  devBuild: false,
  windowState: { frame: 'native', maximized: false, fullScreen: false, focused: true },
  theme: 'dark',
  setTheme() {},
  uiScale: 1,
  setUiScale() {},
  navCollapsed: false,
  narrowWindow: false,
  setNavCollapsed() {},
  robot: { status: 'connected', source: 'live', host: '192.168.43.1', opActive: true },
  competition: false,
  recording: false,
  recordBusy: false,
  toggleRecording() {},
  textTarget: null,
  runText() {},
  ...over,
});
const item = (menu, label, over) => M.buildAppMenus(ctx(over))[menu]().find((e) => e.label === label);

test('the Edit menu shows only where it can do something', () => {
  assert.deepEqual(M.shownMenus(true).map((m) => m.id), ['file', 'edit', 'view', 'robot', 'help']);
  assert.deepEqual(M.shownMenus(false).map((m) => m.id), ['file', 'view', 'robot', 'help']);
  const bar = read('src/shell/titlebar/TitleBar.tsx');
  assert.match(bar, /shownMenus\(pageEdits \|\| inText\)/);
  assert.match(bar, /menuOrderRef\.current\.find\(/, 'Alt+E opens nothing while Edit is hidden');
  assert.match(bar, /\{MENU_ORDER\.map\(\(m\) => \(\s*<span key=\{m\.id\} className="tb-menu-btn">/, 'the measuring copy keeps every menu, so the level does not jump');
});

test('Robot > Competition mode turns it on only; it is checked and off while on', () => {
  const off = item('robot', 'Competition mode');
  assert.equal(off.checked, false);
  assert.equal(!!off.disabled, false);
  const on = item('robot', 'Competition mode', { competition: true });
  assert.equal(on.checked, true);
  assert.equal(on.disabled, true);
  assert.equal(on.desc, 'Turn it off in Settings > Network');
});

test('Robot > Stop the OpMode shows Esc', () => {
  assert.equal(item('robot', 'Stop the OpMode').shortcut, 'Esc');
  assert.equal(item('robot', 'Stop the OpMode', { robot: { status: 'connected', source: 'live', host: 'x', opActive: false } }).disabled, true);
});

test('Help > Kinetic help opens the docs index', () => {
  item('help', 'Kinetic help').onSelect();
  const { page, params } = M.useNav.getState();
  assert.equal(page, 'docs');
  assert.deepEqual(params, { home: true });
  assert.equal(read('src/shell/titlebar/TitleBar.tsx').match(/navigate\('docs', \{ home: true \}\)/g).length, 2, 'F1 in the window and in a robot web page');
});

test('startDoc: the index for F1, else the last doc open, else the index', () => {
  const d = (path, group) => ({ path, text: '', title: path, group });
  const app = [d('C:\\docs\\README.md', 'app'), d('C:\\docs\\tunables.md', 'app')];
  const proj = [d('C:\\proj\\README.md', 'project')];
  const pick = (home, last, a = app, p = proj) => M.startDoc(home, last, a, [], p)?.path;
  assert.equal(pick(true, 'C:\\docs\\tunables.md'), app[0].path);
  assert.equal(pick(false, 'C:\\docs\\tunables.md'), app[1].path);
  assert.equal(pick(false, 'C:\\proj\\README.md'), proj[0].path);
  assert.equal(pick(false, 'C:\\gone.md'), app[0].path);
  const moved = d('C:\\docs\\opmode-control.md', 'app');
  assert.equal(pick(false, 'C:\\docs\\drive-station.md', [...app, moved]), moved.path, 'a guide with a new file name');
  assert.equal(pick(false, null), app[0].path);
  assert.equal(pick(true, null, []), proj[0].path, 'no app docs: the project ones');
  assert.equal(pick(true, null, [], []), undefined);
});
