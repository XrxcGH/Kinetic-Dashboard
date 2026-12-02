// Unit tests for the Dashboard's move into the title bar (item 4 S7): DASH_CHROME in defaultLayout.ts must match the
// CSS that sets each size (brand.css tokens and dashboard.css rules), canvasFor() must use it instead of literals, and
// the Dashboard's menus must come from the title bar (no own menu bar, About, or type forward).  defaultLayout.ts
// reaches the robot store, so these tests read the sources as text instead of importing them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const defaultLayout = read('src/dashboard/defaultLayout.ts');
const brand = read('src/styles/brand.css');
const dashCss = read('src/dashboard/dashboard.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** The DASH_CHROME object literal as numbers. */
function dashChrome() {
  const m = defaultLayout.match(/export const DASH_CHROME = \{([\s\S]*?)\} as const;/);
  assert.ok(m, 'DASH_CHROME is exported from defaultLayout.ts');
  const out = {};
  for (const [, k, v] of m[1].replace(/\/\*\*[\s\S]*?\*\//g, '').matchAll(/(\w+):\s*([\d.]+)/g)) out[k] = Number(v);
  return out;
}

/** A custom property's px value in brand.css's :root block. */
function token(name) {
  const m = brand.match(new RegExp(`${name}:\\s*([\\d.]+)px;`));
  assert.ok(m, `${name} is set in brand.css`);
  return Number(m[1]);
}

/** The declarations of the first rule with exactly this selector (inside `scope` when given). */
function rule(selector, scope = dashCss) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = scope.match(new RegExp(`(?:^|\\n)\\s*${esc}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `${selector} has a rule in dashboard.css`);
  return m[1];
}
const px = (decls, prop) => {
  const m = decls.match(new RegExp(`(?:^|;|\\s)${prop}:\\s*([^;]+);`));
  assert.ok(m, `${prop} is set`);
  return m[1].trim().split(/\s+/).map((v) => parseFloat(v));
};
/** Top plus bottom of a padding shorthand (1 to 4 values). */
const vertical = ([a, , c = a]) => a + c;

function shortBlock() {
  const i = dashCss.indexOf('@media (max-height: 700px)');
  assert.ok(i >= 0, 'dashboard.css has the max-height 700px block');
  // The block ends at the first closing brace on its own line at column 0.
  const end = dashCss.indexOf('\n}', i);
  return dashCss.slice(i, end + 2);
}

test('DASH_CHROME: the title bar, connection bar, and status bar match their brand.css tokens', () => {
  const c = dashChrome();
  assert.equal(c.titlebar, token('--titlebar-h'));
  assert.equal(c.connbar, token('--bar-h'));
  assert.equal(c.statusbar, token('--status-h'));
  const theme = read('src/styles/theme.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const divider = rule('.app-body', theme).match(/border-top:\s*([\d.]+)px/);
  assert.ok(divider, '.app-body has the px rule under the title bar');
  assert.equal(c.divider, Number(divider[1]));
});

test('DASH_CHROME: the tab strip, padding, and border match dashboard.css (also the short-window values)', () => {
  const c = dashChrome();
  assert.equal(c.tabstrip, px(rule('.dash-strip'), 'min-height')[0]);
  assert.equal(c.pad, vertical(px(rule('.dash-body'), 'padding')));
  const border = rule('.dash-canvas').match(/border:\s*([\d.]+)px/);
  assert.ok(border, '.dash-canvas has a px border');
  assert.equal(c.border, 2 * Number(border[1]));
  assert.equal(c.shortMaxHeight, 700);
  const short = shortBlock();
  assert.equal(c.tabstripShort, px(rule('.dash-strip', short), 'min-height')[0]);
  assert.equal(c.padShort, vertical(px(rule('.dash-body', short), 'padding')));
});

test('canvasFor: uses DASH_CHROME and the measured title bar, not the old 56 / 108 px literals', () => {
  const body = defaultLayout.slice(defaultLayout.indexOf('function canvasFor('), defaultLayout.indexOf('function placeSpec('));
  assert.match(body, /dashChromeHeight\(/);
  assert.match(body, /titlebarHeight\(\)/);
  assert.doesNotMatch(body, /vh - 56|\b108\b|\? 96 :/);
  assert.match(defaultLayout, /--titlebar-offset/);
  // The sum (measured in the browser at 1366 x 768: the grid is 768 - 181 px tall): 40 + 1 + 48 + 28 + 44 + 18 + 2
  // tall, 40 + 1 + 48 + 28 + 40 + 14 + 2 short.
  const c = dashChrome();
  const bars = c.titlebar + c.divider + c.connbar + c.statusbar + c.border;
  assert.equal(bars + c.tabstrip + c.pad, 181);
  assert.equal(bars + c.tabstripShort + c.padShort, 173);
});

test('Dashboard: menus go to the title bar; no own menu bar, About dialog, or MenuBar type forward', () => {
  const page = read('src/pages/DashboardPage.tsx');
  const menus = read('src/dashboard/dashMenus.tsx');
  const dialogs = read('src/dashboard/dialogs.tsx');
  assert.match(page, /useTitleBarContribution\('dashboard'/);
  assert.doesNotMatch(page, /dash-menubar|dash-layout-chip|AboutModal|<MenuBar/);
  assert.match(menus, /import type \{ MenuDef \} from '\.\.\/shell\/MenuBar';/);
  assert.doesNotMatch(menus, /About Kinetic'|openAbout/);
  assert.doesNotMatch(dialogs, /AboutModal/);
  assert.equal(existsSync(new URL('../src/dashboard/MenuBar.tsx', import.meta.url)), false);
  // The File, Edit, View, and Help ids of the title bar, and the new Edit items.
  for (const id of ['file', 'edit', 'view', 'help']) assert.match(menus, new RegExp(`id: '${id}'`));
  assert.match(menus, /label: 'Clear layout…'/);
  assert.match(menus, /name=\{c\.locked \? 'lock' : 'unlock'\}/);
  assert.match(read('src/dashboard/layoutFiles.ts'), /in the File menu first\./);
});

test('Clear layout: asks to unlock first, and its confirmation names the widgets and tabs', () => {
  const page = read('src/pages/DashboardPage.tsx');
  const fn = page.slice(page.indexOf('const clearWholeLayout'), page.indexOf('const toggleLock'));
  assert.ok(fn.indexOf("ensureUnlocked('clear the layout')") >= 0, 'checks the lock');
  assert.ok(fn.indexOf("ensureUnlocked('clear the layout')") < fn.indexOf('askConfirm('), 'before the confirmation');
  assert.match(fn, /The layout is already empty\./);
  assert.match(fn, /title: 'Clear the whole layout\?'/);
  assert.match(fn, /okLabel: 'Clear layout'/);
  assert.match(fn, /clearLayout\(\)/);
});
