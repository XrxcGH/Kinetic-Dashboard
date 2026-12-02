// Unit tests for src/robot/opMode.ts (idle OpModes and the kind of the running one: the Field widget's no-go areas
// and the dashboard's tab switching use the same rule).
// Run: npm test (node --test; the .ts module runs with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isIdleOpMode, isIdleState, opModeKind } from '../src/robot/opMode.ts';

const state = (name, st = 'RUNNING') => ({ t: 'opmodeState', name, state: st, ts: 0 });
const opModes = [
  { name: 'Blue Left', group: 'Comp', flavor: 'AUTONOMOUS' },
  { name: 'Drive', group: 'Comp', flavor: 'TELEOP' },
  { name: 'Auto Tuner', group: '', flavor: 'TELEOP' },
  { name: 'Robot Check', group: '', flavor: 'SYSTEM' },
];

test('isIdleOpMode and isIdleState', () => {
  assert.equal(isIdleOpMode(null), true);
  assert.equal(isIdleOpMode('$Stop$Robot$'), true);
  assert.equal(isIdleOpMode('Drive'), false);
  assert.equal(isIdleState(null), true);
  assert.equal(isIdleState(state('Drive', 'STOPPED')), true);
  assert.equal(isIdleState(state('Drive', 'INIT')), false);
});

test('opModeKind: null while no OpMode runs', () => {
  assert.equal(opModeKind(null, opModes), null);
  assert.equal(opModeKind(state(null), opModes), null);
  assert.equal(opModeKind(state('$Stop$Robot$'), opModes), null);
  assert.equal(opModeKind(state('Drive', 'STOPPED'), opModes), null);
});

test('opModeKind: the SDK flavor first, else "auto" in the name', () => {
  assert.equal(opModeKind(state('Blue Left'), opModes), 'auto');
  assert.equal(opModeKind(state('Blue Left', 'INIT'), opModes), 'auto');
  assert.equal(opModeKind(state('Drive'), opModes), 'teleop');
  // the flavor wins over the name
  assert.equal(opModeKind(state('Auto Tuner'), opModes), 'teleop');
  // no flavor (unknown OpMode, or a SYSTEM one): the name decides
  assert.equal(opModeKind(state('Red Auto Far'), []), 'auto');
  assert.equal(opModeKind(state('Field Centric'), []), 'teleop');
  assert.equal(opModeKind(state('Robot Check'), opModes), 'teleop');
});
