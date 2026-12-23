// The shared parser of typed numbers (src/lib/num.ts parseDecimal): a decimal comma works, an unclear one is refused.
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decimalPoint, parseDecimal } from '../src/lib/num.ts';
import { parseCountsPerRev } from '../src/pages/hardware/velocity.ts';

test('a point or a decimal comma reads as the same number', () => {
  for (const [text, n] of [['2.5', 2.5], ['2,5', 2.5], [' -17,25 ', -17.25], [',5', 0.5], ['0,125', 0.125], ['1234,567', 1234.567], ['1,0000', 1], ['40', 40], ['1e3', 1000]]) {
    assert.equal(parseDecimal(text), n, text);
  }
});

test('a comma that may separate thousands is refused, never read as 1 or 1000', () => {
  for (const text of ['1,000', '-12,500', '1,234.5', '1.234,5', '1,2,3', '1,000,000']) {
    assert.equal(decimalPoint(text), null, text);
    assert.ok(Number.isNaN(parseDecimal(text)), text);
  }
  for (const text of ['', '  ', 'abc', ',']) assert.ok(Number.isNaN(parseDecimal(text)), text);
  assert.equal(parseCountsPerRev('537,7'), 537.7);
  assert.equal(parseCountsPerRev('1,000'), null);
});
