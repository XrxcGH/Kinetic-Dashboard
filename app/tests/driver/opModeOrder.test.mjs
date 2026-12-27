// OpMode picker order (OpMode Control): the team's groups by name with numbers as numbers, then Kinetic's group, then the
// OpModes with no group ("Built-in" or "Other"); inside a group, numbers sort as numbers too.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupLabel, opModeGroups } from '../../src/lib/opModeOrder.ts';

const op = (name, group = '', flavor = 'TELEOP') => ({ name, group, flavor });

test('groups: the team first (numeric order), then Kinetic, then the built-in tests', () => {
  const groups = opModeGroups([
    op('Kinetic Device Tester', 'Kinetic'),
    op('Test Gamepad (Built-in)'),
    op('Test Hardware (Built-in)'),
    op('Arm Tuner', '10 Bench'),
    op('Main TeleOp', '0 Match'),
    op('Pose Live', '1 Setup'),
    op('Odometry Live', '1 Setup'),
    op('00 System Check', '1 Setup'),
    op('Lift Test', '2 Tests'),
  ]);
  assert.deepEqual(
    groups.map((g) => g.label),
    ['Match', 'Setup', 'Tests', 'Bench', 'Kinetic', 'Built-in'],
  );
  assert.deepEqual(
    groups[1].items.map((o) => o.name),
    ['00 System Check', 'Odometry Live', 'Pose Live'],
  );
  assert.equal(groups[1].group, '1 Setup', 'the raw group name is kept for matching');
});

test('no-group bucket: "Other" unless every member is a built-in test', () => {
  const groups = opModeGroups([op('My TeleOp'), op('Test Gamepad (Built-in)'), op('Drive', 'Team')]);
  assert.deepEqual(
    groups.map((g) => g.label),
    ['Team', 'Other'],
  );
});

test('groupLabel drops a leading sort number only', () => {
  assert.equal(groupLabel('0 Match'), 'Match');
  assert.equal(groupLabel('12_Tests'), 'Tests');
  assert.equal(groupLabel('Bench'), 'Bench');
  assert.equal(groupLabel('42'), '42');
});
