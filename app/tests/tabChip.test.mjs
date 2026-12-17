// Unit tests for src/dashboard/tabChip.ts (1.9.1 audit B10): a followed tab's mode chip shows only when it says
// something the name does not.  The default tabs (Setup, Autonomous, TeleOp, Testing) read once; a followed tab with
// another name keeps its word.  The rule compares the tab's own name, so it works for any team's tab names.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODE_TAG, modeRepeatsName, showModeChip } from '../src/dashboard/tabChip.ts';

test('the tags are the same words as before', () => {
  assert.deepEqual(MODE_TAG, { none: '', auto: 'Auto', teleop: 'TeleOp', testing: 'Test', disabled: 'Setup' });
});

test('the default tab names repeat their mode: no chip', () => {
  for (const [name, mode] of [
    ['Setup', 'disabled'],
    ['Autonomous', 'auto'],
    ['Auto', 'auto'],
    ['TeleOp', 'teleop'],
    ['Testing', 'testing'],
    ['Test', 'testing'],
  ]) {
    assert.equal(modeRepeatsName(name, mode), true, name);
    assert.equal(showModeChip(name, mode), false, name);
  }
});

test('case, spaces, and punctuation do not matter', () => {
  for (const [name, mode] of [
    ['autonomous', 'auto'],
    ['  AUTO ', 'auto'],
    ['Tele-Op', 'teleop'],
    ['tele op', 'teleop'],
    ['setup', 'disabled'],
  ]) {
    assert.equal(showModeChip(name, mode), false, name);
  }
});

test('a followed tab with another name keeps its chip', () => {
  for (const [name, mode] of [
    ['Shooter', 'teleop'],
    ['Match', 'auto'],
    ['Pit', 'disabled'],
    ['Auto paths', 'auto'],
    ['Drive test', 'testing'],
    // A name that is another mode's word: the chip says the real mode.
    ['Auto', 'teleop'],
    ['TeleOp', 'testing'],
    ['Setup', 'auto'],
  ]) {
    assert.equal(modeRepeatsName(name, mode), false, `${name} / ${mode}`);
    assert.equal(showModeChip(name, mode), true, `${name} / ${mode}`);
  }
});

test('a tab that follows nothing never has a chip, whatever its name', () => {
  for (const name of ['Setup', 'Auto', 'Shooter', '']) assert.equal(showModeChip(name, 'none'), false, name);
  // An empty or punctuation-only name is not a repeat: the chip shows.
  assert.equal(showModeChip('', 'auto'), true);
  assert.equal(showModeChip('—', 'auto'), true);
});
