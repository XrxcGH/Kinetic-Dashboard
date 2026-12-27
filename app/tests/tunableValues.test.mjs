// Unit tests for src/components/tunables/values.ts: value text, equality, parsing, and the step size of the tunable
// editors.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanNumber,
  defaultElement,
  formatTunableValue,
  numText,
  scalarFormat,
  scalarParser,
  stepFor,
  tunableArrayDepth,
  tunableElementType,
  tunableValuesEqual,
} from '../src/components/tunables/values.ts';

test('element type and array depth of a tunable type', () => {
  assert.equal(tunableElementType('double[][]'), 'double');
  assert.equal(tunableElementType('int[]'), 'int');
  assert.equal(tunableElementType('double'), 'double');
  assert.equal(tunableArrayDepth('double[][]'), 2);
  assert.equal(tunableArrayDepth('int[]'), 1);
  assert.equal(tunableArrayDepth('boolean'), 0);
});

test('numText: no float noise; non-finite numbers as String() writes them', () => {
  assert.equal(cleanNumber(0.1 + 0.2), 0.3);
  assert.equal(numText(0.1 + 0.2), '0.3');
  assert.equal(numText(1e21), '1e+21');
  assert.equal(numText(-0.000012), '-0.000012');
  assert.equal(numText(Number.NaN), 'NaN');
  assert.equal(numText(Number.POSITIVE_INFINITY), 'Infinity');
  assert.equal(numText(Number.NEGATIVE_INFINITY), '-Infinity');
  assert.ok(Number.isNaN(cleanNumber(Number.NaN)));
});

test('formatTunableValue: strings quoted, arrays bracketed, numbers clean', () => {
  assert.equal(formatTunableValue(undefined), '—');
  assert.equal(formatTunableValue(null), 'null');
  assert.equal(formatTunableValue(0.30000000000000004), '0.3');
  assert.equal(formatTunableValue(true), 'true');
  assert.equal(formatTunableValue('a "b"'), '"a \\"b\\""');
  assert.equal(formatTunableValue([[1, 2.5], [3, 0.1 + 0.2]]), '[[1, 2.5], [3, 0.3]]');
  assert.equal(formatTunableValue({ k: 1 }), '{"k":1}');
});

test('tunableValuesEqual: relative tolerance for numbers, NaN equals NaN, deep arrays', () => {
  assert.ok(tunableValuesEqual(0.1, 0.1 + 1e-12));
  assert.ok(!tunableValuesEqual(0.1, 0.1001));
  assert.ok(tunableValuesEqual(Number.NaN, Number.NaN));
  assert.ok(tunableValuesEqual([1, [2, 3]], [1, [2, 3]]));
  assert.ok(!tunableValuesEqual([1, 2], [1, 2, 3]));
  assert.ok(tunableValuesEqual({ a: 1 }, { a: 1 }));
  assert.ok(!tunableValuesEqual(1, '1'));
});

test('scalarParser: numbers, int ranges, chars, booleans, and strings', () => {
  const d = scalarParser('double');
  assert.deepEqual(d(' 1.5 '), { ok: true, value: 1.5 });
  assert.deepEqual(d(''), { ok: false });
  assert.deepEqual(d('abc'), { ok: false, error: '"abc" is not a number.' });
  assert.deepEqual(d('2,5'), { ok: true, value: 2.5 }, 'a decimal comma');
  assert.deepEqual(d('1,000'), { ok: false, error: '"1,000" is not clear. Type it with no thousands separator.' });
  const b = scalarParser('byte');
  assert.deepEqual(b('12.0'), { ok: true, value: 12 });
  assert.deepEqual(b('200'), { ok: false, error: '200 is out of range for byte (-128 to 127).' });
  assert.deepEqual(scalarParser('char')('xy'), { ok: true, value: 'x' });
  assert.deepEqual(scalarParser('char')(''), { ok: false, error: 'A char needs exactly one character.' });
  assert.deepEqual(scalarParser('boolean')(' TRUE '), { ok: true, value: true });
  assert.deepEqual(scalarParser('boolean')('0'), { ok: true, value: false });
  assert.deepEqual(scalarParser('boolean')('yes'), { ok: false, error: 'Use true or false.' });
  assert.deepEqual(scalarParser('String')(' keep '), { ok: true, value: ' keep ' });
});

test('scalarFormat and defaultElement', () => {
  assert.equal(scalarFormat(undefined), '');
  assert.equal(scalarFormat(null), '');
  assert.equal(scalarFormat(0.1 + 0.2), '0.3');
  assert.equal(scalarFormat('x'), 'x');
  const sample = [1, 2];
  const copy = defaultElement('double[]', sample);
  assert.deepEqual(copy, [1, 2]);
  assert.notEqual(copy, sample);
  assert.equal(defaultElement('double', undefined), 0);
  assert.equal(defaultElement('boolean', undefined), false);
  assert.equal(defaultElement('String', undefined), '');
});

test('stepFor: one decade below the default (at least 1 for ints)', () => {
  const field = (type, defaultValue, value = defaultValue) => ({ type, defaultValue, value });
  assert.equal(stepFor(field('double', 0.85)), 0.01);
  assert.equal(stepFor(field('double', 1200)), 100);
  assert.equal(stepFor(field('double', 0, 0)), 0.1);
  assert.equal(stepFor(field('double', 0, 25)), 1);
  assert.equal(stepFor(field('int', 5)), 1);
  assert.equal(stepFor(field('int', 0, 0)), 1);
  assert.equal(stepFor(field('int', 350)), 10);
});

test('scalarParser: a whole-number value is refused when it is not whole, never rounded', () => {
  for (const type of ['int', 'long', 'short', 'byte']) {
    const p = scalarParser(type);
    for (const text of ['1.150', '1.200', '1,5', '12.6', '-0.4', '1e-1']) {
      assert.deepEqual(p(text), { ok: false, error: `"${text}" is not a whole number. This value takes whole numbers only.` }, `${type} ${text}`);
    }
    // 1.000 can mean 1 or 1000, as 1,000 can.
    assert.deepEqual(p('1.000'), { ok: false, error: '"1.000" is not clear. Type it with no thousands separator.' });
    assert.deepEqual(p('-7'), { ok: true, value: -7 });
  }
  assert.deepEqual(scalarParser('int')('1e3'), { ok: true, value: 1000 });
  assert.deepEqual(scalarParser('int')('1.234.567'), { ok: false, error: '"1.234.567" is not a number.' });
  assert.deepEqual(scalarParser('double')('1.150'), { ok: true, value: 1.15 });
});
