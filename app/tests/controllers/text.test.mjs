// Text helpers (CONTROLLERS-SPEC section 4.6): joinList is listText, and listText equals Intl.ListFormat en-US.
// Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listText } from '../../src/lib/text.ts';
import { actionText, fmtValue, joinList, pressedText, readoutLine, relTime } from '../../src/controllers/text.ts';

test('listText matches Intl.ListFormat en-US (long, conjunction) for 0 to 4 items', () => {
  const fmt = new Intl.ListFormat('en-US', { style: 'long', type: 'conjunction' });
  const items = ['A', 'LB', 'RT', 'D-pad up'];
  for (let n = 0; n <= 4; n++) assert.equal(listText(items.slice(0, n)), fmt.format(items.slice(0, n)), `n=${n}`);
});

test('joinList for 1, 2, and 3 items', () => {
  assert.equal(joinList(['A']), 'A');
  assert.equal(joinList(['A', 'LB']), 'A and LB');
  assert.equal(joinList(['A', 'LB', 'RT']), 'A, LB, and RT');
  assert.equal(joinList([]), '');
});

test('relTime', () => {
  assert.equal(relTime(400), '0.4 s ago');
  assert.equal(relTime(0), '0.0 s ago');
  assert.equal(relTime(2000), '2 s ago');
  assert.equal(relTime(59999), '59 s ago');
  assert.equal(relTime(60000), '1 min ago');
  assert.equal(relTime(3 * 3600 * 1000), '3 h ago');
  assert.equal(relTime(-5), '0.0 s ago');
});

test('readout and pressed lines', () => {
  const input = { axes: { lx: 0, ly: -0.98, rx: 0.1, ry: 0 }, triggers: { lt: 0, rt: 0.73 }, buttons: {} };
  assert.equal(readoutLine(input), 'LS x 0.00 y −0.98 (up) · RS x 0.10 y 0.00 · LT 0.00 · RT 0.73');
  assert.equal(fmtValue(-0.004), '0.00');
  assert.equal(pressedText(['A', 'LB', 'RT']), 'Pressed now: A, LB, and RT');
  assert.equal(pressedText([]), 'Nothing pressed');
});

test('actionText: mode tags are text, INIT is a prefix', () => {
  assert.equal(actionText({ action: 'Reverse intake', mode: 'hold' }), 'Reverse intake (hold)');
  assert.equal(actionText({ action: 'Shoot', mode: 'press' }), 'Shoot');
  assert.equal(actionText({ action: 'Red alliance', mode: 'press', initOnly: true }), 'INIT: Red alliance');
  assert.equal(actionText({ action: ' ', mode: 'other' }), 'Unnamed action');
});
