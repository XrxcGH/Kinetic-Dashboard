// Unit tests for finding a shooter's topics (src/tuning/shooterMatch.ts): by role in the shooter's mechanism group
// first, then the built-in names, then (live only) a guess from the names.  Fixtures are generic and
// simulator-shaped; no team's names.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SHOOTER_KEY_ROLE,
  foundAutomatically,
  guessShooterTopics,
  shooterGroupsFor,
  shooterTopicFor,
} from '../src/tuning/shooterMatch.ts';

/** A topic map from [name, type, meta?, extra?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, meta, extra] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}), ...(extra ?? {}) };
  return out;
}

const B = { target: 'Shooter/TargetTps', actual: 'Shooter/VelocityTps', atSpeed: 'Shooter/AtSpeed', range: 'Shooter/RangeIn' };

// The simulator: two mechanism groups (Aim sorts first and also has 'measured' and 'setpoint'), and a camera with a range.
const SIM = topics([
  ['Aim/Setpoint', 'double', { role: 'setpoint', group: 'Aim' }],
  ['Aim/Measured', 'double', { role: 'measured', group: 'Aim' }],
  ['Aim/AtTarget', 'boolean', { role: 'atTarget', group: 'Aim' }],
  ['Aim/kP', 'double', { role: 'gain', group: 'Aim', gain: 'kP' }, { writable: true }],
  ['Shooter/TargetTps', 'double', { role: 'setpoint', group: 'Shooter' }],
  ['Shooter/VelocityTps', 'double', { role: 'measured', group: 'Shooter' }],
  ['Shooter/AtSpeed', 'boolean', { role: 'atTarget', group: 'Shooter' }],
  ['Shooter/RangeIn', 'double', { role: 'targetRange', group: 'Shooter' }],
  ['Limelight/valid', 'boolean', { role: 'visionValid', group: 'Limelight' }],
  ['Limelight/rangeIn', 'double', { role: 'targetRange', group: 'Limelight' }],
]);

test('each shooter key has its role', () => {
  assert.deepEqual({ ...SHOOTER_KEY_ROLE }, { target: 'setpoint', actual: 'measured', atSpeed: 'atTarget', range: 'targetRange' });
});

test('simulator: the Shooter group wins over Aim for target, actual, and at speed; range from Shooter', () => {
  for (const key of ['target', 'actual', 'atSpeed', 'range']) {
    const r = shooterTopicFor(SIM, B[key], B[key], key, '', { allowGuess: true });
    assert.deepEqual(r, { name: B[key], via: 'role' }, key);
    assert.equal(foundAutomatically(r, B[key]), false, `${key}: the built-in name needs no note`);
  }
  assert.deepEqual(shooterGroupsFor(SIM, 'actual'), ['Shooter']);
  assert.deepEqual(shooterGroupsFor(SIM, 'range'), ['Shooter', 'Limelight']);
});

test('simulator: a chosen group is searched instead of the shooter', () => {
  assert.deepEqual(shooterTopicFor(SIM, '', B.target, 'target', 'Aim'), { name: 'Aim/Setpoint', via: 'role' });
  assert.deepEqual(shooterTopicFor(SIM, B.actual, B.actual, 'actual', 'aim'), { name: 'Aim/Measured', via: 'role' });
  // the range still looks in the camera groups after the chosen one
  assert.deepEqual(shooterTopicFor(SIM, '', B.range, 'range', 'Aim'), { name: 'Limelight/rangeIn', via: 'role' });
});

test('a name the user typed always wins', () => {
  assert.deepEqual(shooterTopicFor(SIM, 'My/Speed', B.actual, 'actual', '', { allowGuess: true }), { name: 'My/Speed', via: 'user' });
  assert.deepEqual(shooterTopicFor(SIM, '  My/Speed ', B.actual, 'actual', 'Aim'), { name: 'My/Speed', via: 'user' });
});

test('roles only: names the robot chose, in a group named like a shooter', () => {
  const t = topics([
    ['Launcher/Goal', 'double', { role: 'setpoint', group: 'Launcher' }],
    ['Launcher/Rpm', 'double', { role: 'measured', group: 'Launcher' }],
    ['Launcher/Ready', 'boolean', { role: 'atTarget', group: 'Launcher' }],
    ['Arm/Angle', 'double', { role: 'measured', group: 'Arm' }],
    ['Arm/Goal', 'double', { role: 'setpoint', group: 'Arm' }],
  ]);
  const target = shooterTopicFor(t, B.target, B.target, 'target', '', { allowGuess: true });
  const actual = shooterTopicFor(t, B.actual, B.actual, 'actual', '', { allowGuess: true });
  assert.deepEqual(target, { name: 'Launcher/Goal', via: 'role' });
  assert.deepEqual(actual, { name: 'Launcher/Rpm', via: 'role' });
  assert.deepEqual(shooterTopicFor(t, '', B.atSpeed, 'atSpeed'), { name: 'Launcher/Ready', via: 'role' });
  assert.equal(foundAutomatically(target, B.target), true, 'a role topic with another name gets the note');
  // no range anywhere: the built-in name, nothing published
  assert.deepEqual(shooterTopicFor(t, B.range, B.range, 'range', '', { allowGuess: true }), { name: B.range, via: 'none' });
});

test('an arm alone is not a shooter: its measured topic is never the flywheel', () => {
  const t = topics([
    ['Arm/Angle', 'double', { role: 'measured', group: 'Arm' }],
    ['Arm/Goal', 'double', { role: 'setpoint', group: 'Arm' }],
  ]);
  assert.deepEqual(shooterGroupsFor(t, 'actual'), []);
  assert.deepEqual(shooterTopicFor(t, B.actual, B.actual, 'actual', '', { allowGuess: true }), { name: B.actual, via: 'none' });
});

test('legacy names only (no roles): the built-in names by name', () => {
  const t = topics([
    ['Shooter/TargetTps', 'double'],
    ['Shooter/VelocityTps', 'double'],
    ['Shooter/AtSpeed', 'boolean'],
    ['Limelight/rangeIn', 'double'],
  ]);
  for (const key of ['target', 'actual', 'atSpeed']) assert.deepEqual(shooterTopicFor(t, B[key], B[key], key, '', { allowGuess: true }), { name: B[key], via: 'name' }, key);
  const range = shooterTopicFor(t, B.range, B.range, 'range', '', { allowGuess: true });
  assert.deepEqual(range, { name: 'Limelight/rangeIn', via: 'name' });
  assert.equal(foundAutomatically(range, B.range), true);
});

test('the name guess runs only when allowed (live, full topic list)', () => {
  const t = topics([
    ['Flywheel/target', 'double'],
    ['Flywheel/rpm', 'double'],
    ['Flywheel/ready', 'boolean'],
    ['Flywheel/power', 'double', undefined, { writable: true }],
    ['Vision/goalDistance', 'double'],
  ]);
  assert.deepEqual(guessShooterTopics(t), { target: 'Flywheel/target', actual: 'Flywheel/rpm', atSpeed: 'Flywheel/ready', range: 'Vision/goalDistance' });
  const guessed = shooterTopicFor(t, B.actual, B.actual, 'actual', '', { allowGuess: true });
  assert.deepEqual(guessed, { name: 'Flywheel/rpm', via: 'guess' });
  assert.equal(foundAutomatically(guessed, B.actual), true);
  assert.deepEqual(shooterTopicFor(t, B.target, B.target, 'target', '', { allowGuess: true }), { name: 'Flywheel/target', via: 'guess' });
  assert.deepEqual(shooterTopicFor(t, B.range, B.range, 'range', '', { allowGuess: true }), { name: 'Vision/goalDistance', via: 'guess' });
  // not allowed (a replay, or the topic list has not arrived): the built-in name stays
  assert.deepEqual(shooterTopicFor(t, B.actual, B.actual, 'actual', '', { allowGuess: false }), { name: B.actual, via: 'none' });
  assert.deepEqual(shooterTopicFor(t, B.actual, B.actual, 'actual'), { name: B.actual, via: 'none' });
});

test('an empty setting counts as automatic', () => {
  assert.deepEqual(shooterTopicFor(SIM, '', B.actual, 'actual'), { name: B.actual, via: 'role' });
  assert.deepEqual(shooterTopicFor({}, '', B.actual, 'actual', '', { allowGuess: true }), { name: B.actual, via: 'none' });
});
