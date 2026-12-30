// Auto Builder for any team: number fields take metric units and show the metric reading.
// Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metricHint, metricText, parseNumberText, unitFactor } from '../../src/autobuilder/panels/logic.ts';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

test('number fields convert metric and other units to the field unit', () => {
  near(parseNumberText('104 mm', {}, 'in').value, 104 / 25.4);
  near(parseNumberText('10.4cm', {}, 'in').value, 10.4 / 2.54);
  near(parseNumberText('0,5 m', {}, 'in').value, 0.5 / 0.0254);
  near(parseNumberText('1.5 ft', {}, 'in').value, 18);
  near(parseNumberText('12 in', {}, 'in').value, 12);
  near(parseNumberText('12"', {}, 'in').value, 12);
  near(parseNumberText('-10 cm', {}, 'in').value, -10 / 2.54);
  near(parseNumberText('1.2 m/s', {}, 'in/s').value, 1.2 / 0.0254);
  near(parseNumberText('2 m/s²', {}, 'in/s²').value, 2 / 0.0254);
  near(parseNumberText('2 m/s^2', {}, 'in/s²').value, 2 / 0.0254);
  near(parseNumberText('3.14159265358979 rad', {}, '°').value, 180, 1e-9);
  near(parseNumberText('90°', {}, '°').value, 90);
  near(parseNumberText('2 rad/s', {}, '°/s').value, (2 * 180) / Math.PI);
  near(parseNumberText('10 kg', {}, 'lb').value, 22.046226218);
  near(parseNumberText('0.5 s', {}, 's').value, 0.5);
  // the range applies after the conversion
  assert.equal(parseNumberText('1 m', { min: 0, max: 24 }, 'in').ok, false);
  assert.equal(parseNumberText('400 mm', { min: 0, max: 24 }, 'in').ok, true);
  // a unit the field does not take, or any unit without a field unit, is an error
  assert.equal(parseNumberText('3 m/s', {}, 'in').ok, false);
  assert.equal(parseNumberText('3 mm', {}).ok, false);
  assert.equal(parseNumberText('3 kg', {}, '%').ok, false);
  // plain numbers and exponents still work
  assert.deepEqual(parseNumberText('1e2', {}, 'in'), { ok: true, value: 100 });
  assert.deepEqual(parseNumberText(' 12.5 ', {}, 'in'), { ok: true, value: 12.5 });
  assert.equal(unitFactor('in', 'MM'), 1 / 25.4);
  assert.equal(unitFactor('in', 'furlong'), null);
});

test('number fields show the metric reading', () => {
  assert.equal(metricText('in', 4.094), '104.0 mm');
  assert.equal(metricText('in/s', 50), '1.27 m/s');
  assert.equal(metricText('lb', 22.046226218), '10.00 kg');
  assert.equal(metricText('°', 90), null);
  assert.equal(metricText('in', -0.001), '0.0 mm');
  assert.equal(metricText('in/s', -0.1), '0.00 m/s');
  assert.equal(metricText('in', null), null);
  assert.match(metricHint('in/s', 50), /^1\.27 m\/s\. You can also type metric units, for example “1\.2 m\/s”\.$/);
  assert.equal(metricHint('s', 2), null);
});
