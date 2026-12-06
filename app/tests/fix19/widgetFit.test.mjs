// 1.9.0 fixes (c) and (d), layout guarded as source: the Robot status rows are 21 px, so the rows box holds them (at
// 22 px a two-line step at 4x4 left it 2 to 4 px short) while the next step keeps 8 px of padding, and the Shot table's
// box beside the chart hugs its rows instead of stretching to the chart's height (3 px under the last row at
// 1920x1080).  The audit checks both live.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { read } from './bundle.mjs';

test('c: six 21 px rows and a two-line step fit a 4x4 card, and the next step keeps 8 px of padding', () => {
  const css = read('src/widgets/basic/robotStatus.css');
  const i = css.indexOf('\n.rstat-step {');
  const rule = css.slice(i, css.indexOf('}', i));
  assert.match(rule, /padding: 8px 10px;/, 'never under 8 px (the audit flags it)');
  const j = css.indexOf('\n.rstat-row {');
  assert.match(css.slice(j, css.indexOf('}', j)), /min-height: 21px;/, 'three rows fit 64 px and six fit 128 px');
  assert.match(css, /Six 21 px rows and a two-line next step fit a 4×4 card without scrolling\./);
});

test('d: beside the chart the table box hugs its rows (and scrolls when the card is shorter); narrow keeps its cap', () => {
  const src = read('src/widgets/special/ShotTableWidget.tsx');
  assert.match(src, /<div className="table-box" style=\{narrow \? \{ maxHeight: 264 \} : \{ flex: '0 1 auto', minHeight: 96 \}\}>/);
  assert.doesNotMatch(src, /flex: '1 1 auto', minHeight: 96/);
});
