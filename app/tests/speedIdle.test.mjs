// Unit tests for src/widgets/basic/speedIdle.ts: a speed mechanism with a target of 0 is off.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOffSpeed, speedTargetFor } from '../src/widgets/basic/speedIdle.ts';

const topics = (rows) => Object.fromEntries(rows.map(([name, meta]) => [name, { name, type: 'double', writable: false, ...(meta ? { meta } : {}) }]));

test('the target speed that goes with an at-target topic', () => {
  const byName = topics([['Shooter/AtSpeed'], ['Shooter/TargetTps']]);
  assert.equal(speedTargetFor(byName, 'Shooter/AtSpeed'), 'Shooter/TargetTps');
  const byRole = topics([
    ['Roller/Ready', { role: 'atTarget', group: 'Roller' }],
    ['Roller/Goal', { role: 'setpoint', group: 'Roller', units: 'rpm' }],
  ]);
  assert.equal(speedTargetFor(byRole, 'Roller/Ready'), 'Roller/Goal');
});

test('a position is never off, and other booleans have no target', () => {
  const arm = topics([
    ['Arm/Ready', { role: 'atTarget', group: 'Arm' }],
    ['Arm/Goal', { role: 'setpoint', group: 'Arm', units: 'deg' }],
    ['Arm/Limit'],
  ]);
  assert.equal(speedTargetFor(arm, 'Arm/Ready'), undefined);
  assert.equal(speedTargetFor(arm, 'Arm/Limit'), undefined);
  assert.equal(speedTargetFor(arm, 'Gone/Topic'), undefined);
});

test('off is a target of 0, or next to it; a negative speed is a mechanism running in reverse; no value yet is not off', () => {
  assert.equal(isOffSpeed(0), true);
  assert.equal(isOffSpeed(-0), true);
  assert.equal(isOffSpeed(0.001), true);
  assert.equal(isOffSpeed(-0.001), true);
  assert.equal(isOffSpeed(-800), false);
  assert.equal(isOffSpeed(-1), false);
  assert.equal(isOffSpeed(1200), false);
  assert.equal(isOffSpeed(NaN), false);
  assert.equal(isOffSpeed(undefined), false);
});