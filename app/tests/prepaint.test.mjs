// Unit tests for the window's first paint and the main-process window reference (TITLEBAR-SPEC sections 6.1 and 6.5):
// index.html's pre-paint style must hold the same colors and title bar height as the TypeScript sources, and
// electron/windowRef.ts must never hand out a destroyed window.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { INK_BG, PAPER_BG } from '../shared/names.ts';
import { TITLEBAR_COLORS, TITLEBAR_HEIGHT } from '../shared/titlebar.ts';
import {
  getFrame,
  getMainWindow,
  getOverlayHeight,
  getTitleBarTheme,
  setMainWindow,
  setOverlayHeight,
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
