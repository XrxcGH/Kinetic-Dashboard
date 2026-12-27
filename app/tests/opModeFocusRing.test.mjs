// INIT, START, and STOP show the shared focus ring.  They have shadows and pulses of their own, with more specific rules
// than the shared ring's, so theirs must win over every one of them.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

test('the focus ring of INIT, START, and STOP wins over their shadows and pulses', () => {
  const css = read('pages/driver/styles/buttons.css');
  // !important also wins over a running animation
  assert.match(css, /\.btn\.ds-btn:focus-visible \{\s*box-shadow: var\(--focus-ring\) !important;/);
  const others = css.replace(/\.btn\.ds-btn:focus-visible \{[^}]*\}/, '');
  assert.doesNotMatch(others, /box-shadow:[^;]*!important/);
});

test('contrast themes, which drop shadows, draw an outline on every control', () => {
  assert.match(read('styles/forcedColors.css'), /:focus-visible:not\(main, \.modal\),[^{]*\{\s*outline: 2px solid Highlight !important;/);
});
