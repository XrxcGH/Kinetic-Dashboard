// Unit tests for src/dashboard/topicAlias.ts: the one topic that can stand in for a missing one (never
// another mechanism's), and pointing a card at it.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aliasFor, pointCardAt, replaceTopicIn, similarTopics } from '../src/dashboard/topicAlias.ts';

/** A topic map from [name, role?, writable?, meta?] rows. */
const topics = (...rows) =>
  Object.fromEntries(rows.map(([name, role, writable, meta]) => [name, { name, type: 'double', writable: !!writable, ...(role || meta ? { meta: { ...meta, ...(role ? { role } : {}) } } : {}) }]));

test('the robot itself: its heading, battery, or loop time under another name', () => {
  assert.equal(aliasFor('Robot/HeadingDeg', topics(['Drive/HeadingDeg'], ['Drive/Speed'])), 'Drive/HeadingDeg');
  assert.equal(aliasFor('Robot/headingdeg', topics(['Drive/HeadingDeg'])), 'Drive/HeadingDeg', 'letter case aside');
  assert.equal(aliasFor('Robot/LoopMs', topics(['Timing/Cycle', 'loopTime'], ['Drive/Speed'])), 'Timing/Cycle');
  assert.equal(aliasFor('Robot/HeadingDeg', topics(['Turret/HeadingDeg'])), null, "a mechanism's angle is not the robot's heading");
  assert.equal(aliasFor('Turret/HeadingDeg', topics(['Drive/HeadingDeg'])), null);
  assert.equal(aliasFor('Drive/Angle', topics(['Arm/Angle'])), null);
  assert.equal(aliasFor('Drive/HeadingDeg', topics(['Drive/HeadingDeg'], ['Robot/HeadingDeg'])), null, 'a topic that is there needs none');
  assert.equal(aliasFor('', topics(['Drive/HeadingDeg'])), null);
});

test('another mechanism is never offered', () => {
  assert.equal(aliasFor('Intake/AtSpeed', topics(['Shooter/AtSpeed', 'atTarget'])), null);
  assert.equal(aliasFor('Launcher/Measured', topics(['Arm/Measured', 'measured'])), null);
  assert.equal(aliasFor('Drive/Error', topics(['Shooter/Error'])), null);
  assert.equal(aliasFor('Lift/Velocity', topics(['Robot/Velocity'])), null);
  assert.equal(aliasFor('Shooter/TargetTps', topics(['Arm/Goal', 'setpoint', false, { group: 'Arm' }])), null, 'nor by its role');
  assert.equal(aliasFor('Lift1/Position', topics(['Lift2/Position'])), null);
  assert.equal(aliasFor('Robot/Lift/Angle', topics(['Robot/Arm/Angle'])), null, 'one folder down');
  assert.equal(aliasFor('Motors/LiftPos', topics(['Motors/ArmPos', 'measured', false, { group: 'Arm' }])), null);
});

test('the same mechanism: the same last name part, or the role that the missing name stands for', () => {
  assert.equal(aliasFor('Shooter/atspeed', topics(['Shooter/AtSpeed'], ['Intake/AtSpeed'])), 'Shooter/AtSpeed');
  assert.equal(aliasFor('Shooter/TargetTps', topics(['Shooter/Goal', 'setpoint'], ['Arm/Goal', 'setpoint'])), 'Shooter/Goal');
  assert.equal(aliasFor('Lift/AtSpeed', topics(['Mech/Ready', 'atTarget', false, { group: 'Lift' }])), 'Mech/Ready', 'by the group its code names');
});

test('a group with nearly the same name: only for the same last name part and role', () => {
  assert.equal(aliasFor('Shooter/AtSpeed', topics(['ShooterSubsystem/AtSpeed', 'atTarget'])), 'ShooterSubsystem/AtSpeed');
  assert.equal(aliasFor('Rollers/AtSpeed', topics(['roller/AtSpeed', 'atTarget'])), 'roller/AtSpeed');
  assert.equal(aliasFor('Shooter/AtSpeed', topics(['ShooterSubsystem/Ready', 'atTarget'])), null);
  assert.equal(aliasFor('Shooter/AtSpeed', topics(['ShooterSubsystem/AtSpeed', 'measured'])), null, 'another role');
  assert.equal(aliasFor('Shooter/VelocityTps', topics(['ShooterSubsystem/VelocityTps', 'measured', false, { units: 'rpm' }])), null, 'other units');
  assert.equal(aliasFor('Shooter/VelocityTps', topics(['ShooterSubsystem/VelocityTps', 'measured', false, { units: 'ticks/s' }])), 'ShooterSubsystem/VelocityTps');
});

test('two candidates give no suggestion', () => {
  assert.equal(aliasFor('Robot/HeadingDeg', topics(['Drive/HeadingDeg'], ['Imu/HeadingDeg'])), null);
  assert.equal(aliasFor('Robot/LoopMs', topics(['A/One', 'loopTime'], ['B/Two', 'loopTime'])), null);
});

test('a card that sends its value is offered an input of the same mechanism, and nothing else', () => {
  assert.equal(aliasFor('Arm/Target', topics(['Lift/Target', '', true]), true), null);
  assert.equal(aliasFor('Arm/TargetTps', topics(['Shooter/TargetTps', 'setpoint', true]), true), null);
  assert.equal(aliasFor('Shooter/TargetTps', topics(['ShooterSubsystem/TargetTps', 'setpoint', true]), true), null, 'not in a group that is only nearly the same');
  assert.equal(aliasFor('Robot/HeadingDeg', topics(['Drive/HeadingDeg', 'heading', true]), true), null);
  assert.equal(aliasFor('Shooter/targettps', topics(['Shooter/TargetTps', '', true]), true), 'Shooter/TargetTps');
  assert.equal(aliasFor('Shooter/targettps', topics(['Shooter/TargetTps']), true), null, 'a read-only topic takes no value');
  assert.equal(aliasFor('Robot/LoopMs', topics(['Timing/Cycle', 'loopTime', true])), null, 'and a role match keeps a readout off inputs');
});

test('a card pointed at another topic takes its name, units, and range, and keeps nothing of the old one', () => {
  const to = { name: 'Shooter/Goal', type: 'double', writable: true, meta: { min: 0, max: 90, units: 'deg' } };
  const slider = { title: 'Flywheel target', config: { binding: { kind: 'topic', name: 'Shooter/TargetTps' }, min: 0, max: 6000, step: 50, publishWhileDragging: true } };
  assert.deepEqual(pointCardAt(slider, 'Shooter/TargetTps', to, { binding: {}, min: 0, max: 90, step: undefined }), {
    title: 'Goal',
    config: { binding: { kind: 'topic', name: 'Shooter/Goal' }, min: 0, max: 90, publishWhileDragging: true },
  });
  // The same kind of value keeps its name; a control still takes its range from the new topic only.
  const same = pointCardAt({ title: 'Speed', config: { ...slider.config } }, 'Shooter/TargetTps', { name: 'shooter/targetTps', type: 'double', writable: true }, { binding: {} });
  assert.deepEqual(same, { title: 'Speed', config: { binding: { kind: 'topic', name: 'shooter/targetTps' }, publishWhileDragging: true } });

  const gauge = { title: 'Heading', config: { topic: 'Robot/HeadingDeg', min: 0, max: 360, units: 'deg', warnAbove: 300 } };
  assert.deepEqual(pointCardAt(gauge, 'Robot/HeadingDeg', { name: 'Drive/HeadingDeg', type: 'double', writable: false }, { topic: '', min: 0, max: 100, units: '' }), {
    title: 'Heading',
    config: { ...gauge.config, topic: 'Drive/HeadingDeg' },
  });
  const other = pointCardAt(gauge, 'Robot/HeadingDeg', { name: 'Drive/Yaw', type: 'double', writable: false, meta: { units: 'rad' } }, { topic: '', min: 0, max: 100, units: 'rad' });
  assert.deepEqual(other, { title: 'Yaw', config: { topic: 'Drive/Yaw', min: 0, max: 100, units: 'rad' } });

  const rows = { title: 'Speeds', config: { items: [{ topic: 'A/x', label: 'Left', units: 'rpm', min: 0, max: 9 }, { topic: 'B/y', label: 'Right', units: 'rpm' }] } };
  assert.deepEqual(pointCardAt(rows, 'A/x', { name: 'A/z', type: 'double', writable: false, meta: { units: 'V' } }, {}), {
    title: 'Speeds',
    config: { items: [{ topic: 'A/z', label: 'z', units: 'V' }, { topic: 'B/y', label: 'Right', units: 'rpm' }] },
  });
  assert.equal(pointCardAt(rows, 'C/none', to, {}), null, 'a card that does not name it');
});
test('replaceTopicIn changes every place that names the topic, and nothing else', () => {
  const config = {
    topic: 'A/x',
    label: 'Speed',
    topics: ['A/x', 'B/y'],
    series: [{ topic: 'A/x', color: 'red' }, { topic: 'B/y' }],
    items: [{ topic: 'B/y', label: 'A/x' }],
    binding: { kind: 'topic', name: 'A/x' },
    roles: [{ key: 'topic', bind: 'battery' }],
  };
  assert.deepEqual(replaceTopicIn(config, 'A/x', 'C/x'), {
    ...config,
    topic: 'C/x',
    topics: ['C/x', 'B/y'],
    series: [{ topic: 'C/x', color: 'red' }, { topic: 'B/y' }],
    binding: { kind: 'topic', name: 'C/x' },
  });
  assert.equal(config.topic, 'A/x', 'the old config is kept for Undo');
  const tunable = { binding: { kind: 'tunable', name: 'A/x' } };
  assert.ok(replaceTopicIn(tunable, 'A/x', 'C/x') === tunable);
});

test('similarTopics: other capitals, no group, part of a name, and a typo, best first', () => {
  const names = ['Arm/Angle', 'Robot/Battery', 'Shooter/BatteryDrop', 'Shooter/VelocityTps'];
  assert.deepEqual(similarTopics('battery', names), ['Robot/Battery', 'Shooter/BatteryDrop']);
  assert.deepEqual(similarTopics('arm/angle', names), ['Arm/Angle']);
  assert.deepEqual(similarTopics('Arm/Angel', names), [], 'two letters off in a short name is too far');
  assert.deepEqual(similarTopics('Shooter/VelocityTsp', names), ['Shooter/VelocityTps']);
  assert.deepEqual(similarTopics('Ba', names), [], 'too short to say');
});