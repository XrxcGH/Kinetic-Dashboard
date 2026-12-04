// Unit tests for the window's first paint and the main-process window reference (TITLEBAR-SPEC sections 6.1 and 6.5,
// THEME-SPEC 2.8): index.html's pre-paint style must hold the same colors and title bar height as the TypeScript
// sources, a saved themePaint must override them only when it is valid, and electron/windowRef.ts must never hand out
// a destroyed window.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { INK_BG, PAPER_BG } from '../shared/names.ts';
import { TITLEBAR_COLORS, TITLEBAR_HEIGHT, sanitizeThemePaint } from '../shared/titlebar.ts';
import {
  getFrame,
  getMainWindow,
  getOverlayHeight,
  getOverlayPalette,
  getTitleBarTheme,
  setMainWindow,
  setOverlayHeight,
  setOverlayPalette,
  setTitleBarTheme,
} from '../electron/windowRef.ts';

/** The declarations of the first `selector { … }` block of index.html's <style> (property → value). */
function block(css, selectorRe) {
  const m = selectorRe.exec(css);
  assert.ok(m, `block ${selectorRe}`);
  const start = css.indexOf('{', m.index) + 1;
  const end = css.indexOf('}', start);
  const out = {};
  for (const d of css.slice(start, end).matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  return out;
}

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const style = (/<style>([\s\S]*?)<\/style>/.exec(html) ?? [])[1] ?? '';

test('index.html pre-paint: --bg and the 40 px --titlebar-bg strip of both themes', () => {
  assert.ok(style, 'index.html has a <style> block');
  const dark = block(style, /(^|\n)\s*html\s*\{/);
  const light = block(style, /html\[data-theme='light'\]\s*\{/);
  assert.equal(dark['background-color'], INK_BG);
  assert.equal(light['background-color'], PAPER_BG);
  const bar = TITLEBAR_COLORS.dark.bg;
  assert.equal(dark['background-image'], `linear-gradient(${bar}, ${bar})`);
  const paperBar = TITLEBAR_COLORS.light.bg;
  assert.equal(light['background-image'], `linear-gradient(${paperBar}, ${paperBar})`);
  assert.equal(dark['background-size'], `100% ${TITLEBAR_HEIGHT}px`);
  assert.equal(dark['background-repeat'], 'no-repeat');
  // The paper rule inherits the size and repeat from the html rule (it must not reset them with a shorthand).
  assert.equal(light.background, undefined);
  assert.equal(dark.background, undefined);
});

test('index.html pre-paint: the saved theme is applied before the first paint', () => {
  assert.match(html, /localStorage\.getItem\('kinetic\.theme'\)/);
  assert.ok(html.indexOf('<style>') < html.indexOf('<body>'), 'the style is in <head>');
});

test('windowRef: defaults, the stored theme and height, and no destroyed window', () => {
  assert.equal(getMainWindow(), null);
  assert.equal(getFrame(), 'native');
  assert.equal(getTitleBarTheme(), 'dark');
  assert.equal(getOverlayHeight(), TITLEBAR_HEIGHT);
  let destroyed = false;
  const win = { isDestroyed: () => destroyed };
  setMainWindow(win, 'overlay');
  assert.equal(getMainWindow(), win);
  assert.equal(getFrame(), 'overlay');
  destroyed = true;
  assert.equal(getMainWindow(), null, 'a destroyed window is never returned');
  setMainWindow(null);
  assert.equal(getMainWindow(), null);
  assert.equal(getFrame(), 'overlay', 'clearing the window keeps the frame it was created with');
  setTitleBarTheme('light');
  setOverlayHeight(50);
  assert.equal(getTitleBarTheme(), 'light');
  assert.equal(getOverlayHeight(), 50);
});

// ------------------------------------------------------------------------------------------------ theme colors (THEME-SPEC 2.8)

/** Runs index.html's theme pre-paint script with a fake localStorage and document; returns the style it wrote. */
function runThemePaintScript(stored) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const code = scripts.find((s) => s.includes('kinetic.themePaint'));
  assert.ok(code, 'index.html has the theme pre-paint script');
  const appended = [];
  const localStorage = { getItem: (k) => (k === 'kinetic.themePaint' ? stored : null) };
  const document = { createElement: () => ({ id: '', textContent: '' }), head: { appendChild: (el) => appended.push(el) } };
  new Function('localStorage', 'document', code)(localStorage, document);
  return appended;
}

const PAINT = { dark: { bg: '#101d18', bar: '#0a1410' }, light: { bg: '#f1f8f4', bar: '#dcebe2' } };

test('index.html pre-paint: a saved themePaint overrides the Iris defaults after them, with the same selectors', () => {
  const at = html.indexOf('kinetic.themePaint');
  assert.ok(at > html.indexOf('</style>'), 'the theme script runs after the default style, so its rules win');
  assert.ok(at < html.indexOf('<body>'), 'in <head>, before the first paint');
  const [style] = runThemePaintScript(JSON.stringify(PAINT));
  assert.ok(style, 'a style was written');
  assert.equal(style.id, 'kinetic-prepaint-theme');
  const dark = block(style.textContent, /(^|\n)\s*html\s*\{/);
  const light = block(style.textContent, /html\[data-theme='light'\]\s*\{/);
  assert.equal(dark['background-color'], PAINT.dark.bg);
  assert.equal(dark['background-image'], `linear-gradient(${PAINT.dark.bar},${PAINT.dark.bar})`);
  assert.equal(light['background-color'], PAINT.light.bg);
  assert.equal(light['background-image'], `linear-gradient(${PAINT.light.bar},${PAINT.light.bar})`);
  // the size and repeat stay those of the default rule
  assert.equal(dark['background-size'], undefined);
});

test('index.html pre-paint: no themePaint, or a broken one, keeps the Iris defaults (nothing is written)', () => {
  for (const bad of [null, '', 'nope', '{', 'null', '{}', JSON.stringify({ dark: PAINT.dark }), JSON.stringify({ ...PAINT, light: { bg: '#fff', bar: '#dcebe2' } }), JSON.stringify({ ...PAINT, dark: { bg: 'red', bar: '#0a1410' } }), JSON.stringify({ ...PAINT, dark: { bg: '#101d18;}body{x:y', bar: '#0a1410' } })]) {
    assert.equal(runThemePaintScript(bad).length, 0, String(bad));
  }
});

test('sanitizeThemePaint: the rule main uses for the window background and the first caption color', () => {
  assert.deepEqual(sanitizeThemePaint(PAINT), PAINT);
  assert.deepEqual(sanitizeThemePaint({ dark: { bg: '#ABCDEF', bar: '#000000' }, light: { bg: '#ffffff', bar: '#123456' } }), { dark: { bg: '#abcdef', bar: '#000000' }, light: { bg: '#ffffff', bar: '#123456' } });
  for (const bad of [null, undefined, 'x', 5, {}, { dark: PAINT.dark }, { ...PAINT, light: null }, { ...PAINT, light: { bg: '#f1f8f4' } }, { ...PAINT, dark: { bg: '#101d18', bar: '#0a141' } }]) {
    assert.equal(sanitizeThemePaint(bad), null, JSON.stringify(bad));
  }
  const main = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8');
  assert.match(main, /sanitizeThemePaint\(setting\('themePaint'\)\)/, 'main validates the saved themePaint');
  assert.match(main, /if \(paint\) return paint\[mode\]\.bg;/, 'the window background follows it');
  assert.match(main, /titleBarColors\(theme, true, firstPalette\)/, 'the first caption overlay color follows it');
});

test('windowRef: the overlay palette the renderer sent is kept, and null clears it', () => {
  assert.equal(getOverlayPalette(), null);
  setOverlayPalette({ bg: '#0a1410', text: '#eef8f2', dim: '#98b8a6' });
  assert.deepEqual(getOverlayPalette(), { bg: '#0a1410', text: '#eef8f2', dim: '#98b8a6' });
  setOverlayPalette(null);
  assert.equal(getOverlayPalette(), null);
});
