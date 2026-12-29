// Windows contrast themes (forced colors): marks drawn only with a background color are drawn again in system colors
// (src/styles/forcedColors.css), so the Battery bar, the aim marker, and the like do not vanish.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles/forcedColors.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of every rule that names this selector. */
const rulesFor = (sel) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1].split(',').some((s) => s.trim() === sel))
    .map((m) => m[2])
    .join('\n');

test('fills and the aim marker take the Highlight color', () => {
  for (const sel of ['.bw-bar-fill', '.pm-bar-fill', '.sp-aimbar .marker']) {
    assert.match(rulesFor(sel), /forced-color-adjust: none;/, sel);
    assert.match(rulesFor(sel), /background: Highlight !important;/, sel);
  }
});

test('marks over a fill have an edge in the window color, so they show on the fill and beside it', () => {
  for (const sel of ['.bw-bar-mark', '.pm-tick']) {
    assert.match(rulesFor(sel), /background: CanvasText !important;/, sel);
    assert.match(rulesFor(sel), /box-shadow: 0 0 0 1px Canvas !important;/, sel);
  }
});

test('the samples in a chart legend keep the colors of the lines they stand for', () => {
  for (const sel of ['.sp-legend .swatch', '.sp-dev-swatch', '.bw-swatch', '.rec-swatch']) assert.match(rulesFor(sel), /forced-color-adjust: none;/, sel);
});

test('the keyboard item of a menu, and what is selected by a shadow alone, has an outline, and separators show', () => {
  for (const sel of ['.menu-item.focus', '.tt-list:focus-visible .tt-row.focus', '.poi-row.selected', '.wf.selected', '.testday-item.selected'])
    assert.match(rulesFor(sel), /outline: 2px solid Highlight !important;/, sel);
  assert.match(rulesFor('.srf-chip.on'), /border: 2px solid Highlight !important;/);
  for (const sel of ['.menu-sep', '.connbar .sep']) assert.match(rulesFor(sel), /background: CanvasText !important;/, sel);
});

test('the record dot stays on its button', () => {
  assert.match(rulesFor('.rec-dot'), /forced-color-adjust: none;/);
  assert.match(rulesFor('.rec-dot'), /background: CanvasText !important;/);
});

test('the alliance mark and the dots of a chart legend stay', () => {
  assert.match(rulesFor('.alliance-mark'), /background: ButtonText !important;/);
  for (const sel of ['.sp-legend .swatch.dot', '.sp-legend .swatch.diamond']) {
    assert.match(rulesFor(sel), /forced-color-adjust: none;/, sel);
    assert.match(rulesFor(sel), /border: 1px solid CanvasText !important;/, sel);
  }
});