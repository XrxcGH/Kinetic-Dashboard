// Unit tests for src/lib/text.ts (plural and the Oxford-comma listText).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listText, plural } from '../src/lib/text.ts';

test('plural: a plain "s" for every count but one', () => {
  assert.equal(plural(0, 'field'), '0 fields');
  assert.equal(plural(1, 'field'), '1 field');
  assert.equal(plural(2, 'changed field'), '2 changed fields');
});

test('listText: 0 to 4 items with an Oxford comma', () => {
  assert.equal(listText([]), '');
  assert.equal(listText(['a']), 'a');
  assert.equal(listText(['a', 'b']), 'a and b');
  assert.equal(listText(['a', 'b', 'c']), 'a, b, and c');
  assert.equal(listText(['1', '2', '3', '4']), '1, 2, 3, and 4');
  assert.equal(listText(['a', 'b'], 'or'), 'a or b');
});
