// The Auto Builder toolbar in a narrow window: View gives up its word first, Save and Send to robot last.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../src/autobuilder/shell.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The widest toolbar (px) in which a selector's word is hidden. */
function hiddenUpTo(sel) {
  const widths = [];
  for (const part of css.split('@container abtb (max-width: ').slice(1)) {
    const block = part.slice(0, part.search(/\n\}/));
    for (const [, sels, body] of block.slice(block.indexOf('{') + 1).matchAll(/([^{}]+)\{([^{}]*)\}/g))
      if (/clip-path: inset\(50%\)/.test(body) && sels.split(',').some((s) => s.trim() === sel)) widths.push(parseInt(part, 10));
  }
  return Math.max(...widths);
}

test('Save and Send to robot keep their words in a 1280 px window (a 1216 px toolbar beside the closed side menu)', () => {
  assert.ok(hiddenUpTo('.ab-tb-actions .ab-btn-label') < 1216);
  assert.ok(hiddenUpTo('.ab-tb-actions .ab-btn-label') >= 960, 'a 1024 px window still shows the icons');
  assert.equal(hiddenUpTo('.ab-view-btn .ab-btn-label'), 1279);
});