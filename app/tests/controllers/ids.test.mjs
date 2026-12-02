// Control ids (CONTROLLERS-SPEC section 3.1) against the hand-written fixture shared with the Java KineticControls test.
// Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CONTROL_IDS, bindingKey, defaultModeFor, formatCombo, isControlId, normalizeControl, parseCombo,
} from '../../src/controllers/controlIds.ts';
import { FAMILIES, FAMILY_VARIANTS, comboName } from '../../src/controllers/families.ts';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/control-ids.json', import.meta.url), 'utf8'));

test('the fixture ids are exactly CONTROL_IDS, in order', () => {
  assert.deepEqual(fixture.ids, [...CONTROL_IDS]);
  for (const id of CONTROL_IDS) assert.ok(isControlId(id));
  assert.equal(isControlId('X'), false);
});

test('every fixture case normalizes to its id (ls is the whole stick, l3 and lsb the click)', () => {
  for (const c of fixture.cases) assert.equal(normalizeControl(c.in), c.id, `normalizeControl(${JSON.stringify(c.in)})`);
  assert.equal(normalizeControl('ls'), 'left_stick');
  assert.equal(normalizeControl('l3'), 'left_stick_button');
  assert.equal(normalizeControl('lsb'), 'left_stick_button');
});

test('unknown controls are kept verbatim, blank is null', () => {
  for (const c of fixture.unknown) assert.equal(normalizeControl(c.in), c.id);
  assert.equal(normalizeControl(''), null);
  assert.equal(normalizeControl('   '), null);
  assert.equal(normalizeControl(undefined), null);
});

test('combos: the last part is the control, the earlier parts are modifiers', () => {
  for (const c of fixture.combos) {
    const p = parseCombo(c.in);
    assert.ok(p, c.in);
    assert.equal(p.control, c.control, c.in);
    assert.deepEqual(p.with, c.with, c.in);
  }
  assert.deepEqual(parseCombo('lb+a'), { control: 'a', with: ['left_bumper'], unknownWith: [] });
  assert.deepEqual(parseCombo('Left Bumper + Cross'), { control: 'a', with: ['left_bumper'], unknownWith: [] });
  assert.deepEqual(parseCombo('paddle 2 + a'), { control: 'a', with: [], unknownWith: ['paddle 2'] });
  assert.equal(parseCombo('lb+'), null);
  assert.equal(parseCombo(''), null);
});

test('formatCombo round-trips through parseCombo', () => {
  const cases = [['a', []], ['a', ['left_bumper']], ['y', ['left_bumper', 'right_bumper']], ['dpad_up', ['right_trigger']], ['Paddle 1', ['left_bumper']]];
  for (const [control, w] of cases) {
    const text = formatCombo(control, w);
    const p = parseCombo(text);
    assert.equal(p.control, control);
    assert.deepEqual(p.with, w);
  }
  assert.equal(formatCombo('a', ['left_bumper']), 'left_bumper+a');
});

test('bindingKey ignores modifier order; default modes', () => {
  assert.equal(
    bindingKey({ pad: 1, control: 'y', with: ['right_bumper', 'left_bumper'] }),
    bindingKey({ pad: 1, control: 'y', with: ['left_bumper', 'right_bumper'] }),
  );
  assert.notEqual(bindingKey({ pad: 1, control: 'a' }), bindingKey({ pad: 2, control: 'a' }));
  assert.notEqual(bindingKey({ pad: 1, control: 'a' }), bindingKey({ pad: 1, control: 'a', with: ['left_bumper'] }));
  assert.equal(defaultModeFor('left_stick'), 'axis');
  assert.equal(defaultModeFor('right_stick_y'), 'axis');
  assert.equal(defaultModeFor('a'), 'press');
});

test('PlayStation names never show a bare "X"', () => {
  for (const v of ['ds4', 'dualsense', 'ps4compat']) {
    const f = FAMILIES[v];
    for (const [id, name] of Object.entries(f.names)) {
      assert.notEqual(name.trim(), 'X', `${v}.${id}`);
      // the letter X as a word only inside "Square (X)"
      if (/\bX\b/.test(name)) assert.equal(name, 'Square (X)', `${v}.${id}: ${name}`);
    }
    assert.equal(f.names.a, 'Cross (A)');
    assert.equal(f.names.x, 'Square (X)');
    assert.equal(f.names.b, 'Circle (B)');
    assert.equal(f.names.y, 'Triangle (Y)');
    assert.equal(comboName(f, 'x', ['left_bumper']), 'L1 + Square (X)');
  }
  assert.equal(FAMILY_VARIANTS.length, 9);
});
