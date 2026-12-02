// Unit tests for the app's role layer: src/robot/roles.ts (roleTopicFor, groups, gains, tag ids) and
// src/robot/poseRank.ts (the main pose and the compare ghost).  Fixtures are generic and simulator-shaped; no team's
// names.  Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MECHANISM_ROLES,
  SHOOTER_GROUP_HINT,
  VISION_POSE_ROLES,
  VISION_ROLES,
  batteryTopic,
  findRoleGains,
  groupOfPrefix,
  mechanismGroups,
  roleTopicFor,
  shooterGroup,
  tagIdList,
  topicGroup,
  visionGroups,
} from '../src/robot/roles.ts';
import { autoCompareTopic, mainPoseTopic, rankPoseTopics } from '../src/robot/poseRank.ts';

/** A topic map from [name, type, meta?, extra?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, meta, extra] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}), ...(extra ?? {}) };
  return out;
}

// What the simulator publishes (two mechanism groups, a camera, a drive, a battery), with legacy names.
const SIM = topics([
  ['Shooter/TargetTps', 'double', { role: 'setpoint', group: 'Shooter' }],
  ['Shooter/VelocityTps', 'double', { role: 'measured', group: 'Shooter' }],
  ['Shooter/AtSpeed', 'boolean', { role: 'atTarget', group: 'Shooter' }],
  ['Shooter/RangeIn', 'double', { role: 'targetRange', group: 'Shooter' }],
  ['Aim/Setpoint', 'double', { role: 'setpoint', group: 'Aim' }],
  ['Aim/Measured', 'double', { role: 'measured', group: 'Aim' }],
  ['Aim/kP', 'double', { role: 'gain', group: 'Aim', gain: 'kP' }, { writable: true }],
  ['Aim/kI', 'double', { role: 'gain', group: 'Aim', gain: 'kI' }, { writable: true }],
  ['Aim/kD', 'double', { role: 'gain', group: 'Aim', gain: 'kD' }, { writable: true }],
  ['Aim/kF', 'double', { role: 'gain', group: 'Aim', gain: 'kF' }, { writable: true }],
  ['Limelight/valid', 'boolean', { role: 'visionValid', group: 'Limelight' }],
  ['Limelight/tx', 'double', { role: 'tx', group: 'Limelight' }],
  ['Limelight/rangeIn', 'double', { role: 'targetRange', group: 'Limelight' }],
  ['Robot/Battery', 'double', { role: 'batteryVolts', units: 'V' }],
  ['Robot/Velocity', 'double[]', { role: 'chassisSpeeds', group: 'Robot' }],
  ['Drive/HeadingDeg', 'double', { role: 'heading', group: 'Robot' }],
  ['Field/Robot', 'double[]', { group: 'Robot' }, { kind: 'pose' }],
  ['Field/AutoPose', 'double[]', undefined, { kind: 'pose' }],
  ['Field/Target', 'double[]', undefined, { kind: 'pose' }],
]);

// ------------------------------------------------------------------------------------------------ constants

test('role lists', () => {
  assert.deepEqual([...VISION_ROLES], ['visionValid', 'tx', 'ty', 'ta', 'tagIds', 'tagCount', 'tagId', 'visionStatus', 'visionPose']);
  assert.deepEqual([...VISION_POSE_ROLES], ['visionPose']);
  assert.deepEqual([...MECHANISM_ROLES], ['setpoint', 'measured', 'atTarget']);
  for (const g of ['Shooter', 'Flywheel', 'Launcher', 'outtake', 'Cannon', 'Catapult']) assert.ok(SHOOTER_GROUP_HINT.test(g), g);
  for (const g of ['Arm', 'Lift', 'Aim', 'Intake']) assert.ok(!SHOOTER_GROUP_HINT.test(g), g);
});

// ------------------------------------------------------------------------------------------------ roleTopicFor

test('roleTopicFor: a configured topic that differs from the built-in name wins', () => {
  assert.deepEqual(roleTopicFor(SIM, { configured: 'My/Volts', builtIn: 'Robot/Battery', role: 'batteryVolts' }), {
    name: 'My/Volts',
    via: 'user',
  });
  // configured == builtIn, or blank, counts as automatic
  assert.equal(roleTopicFor(SIM, { configured: 'Shooter/TargetTps', builtIn: 'Shooter/TargetTps', role: 'measured', groups: ['Shooter'] }).via, 'role');
  assert.equal(roleTopicFor(SIM, { configured: '  ', builtIn: 'X', role: 'batteryVolts' }).via, 'role');
});

test('roleTopicFor: by role in the first group that has it; undefined means any group', () => {
  assert.deepEqual(roleTopicFor(SIM, { builtIn: 'Shooter/VelocityTps', role: 'measured', groups: ['Shooter'] }), {
    name: 'Shooter/VelocityTps',
    via: 'role',
  });
  assert.deepEqual(roleTopicFor(SIM, { builtIn: 'x', role: 'measured', groups: ['Arm', 'aim'] }), { name: 'Aim/Measured', via: 'role' });
  // any group: shorter names first, so the Aim mechanism wins (why shooter widgets always pass a group)
  assert.deepEqual(roleTopicFor(SIM, { builtIn: 'x', role: 'measured', groups: [undefined] }), { name: 'Aim/Measured', via: 'role' });
  assert.deepEqual(roleTopicFor(SIM, { builtIn: 'x', role: 'measured' }), { name: 'Aim/Measured', via: 'role' });
  // range: the shooter group first, then the camera
  assert.equal(roleTopicFor(SIM, { builtIn: 'x', role: 'targetRange', groups: ['Shooter', 'Limelight'] }).name, 'Shooter/RangeIn');
  assert.equal(roleTopicFor(SIM, { builtIn: 'x', role: 'targetRange', groups: ['Limelight', 'Shooter'] }).name, 'Limelight/rangeIn');
});

test('roleTopicFor: fallback names only when published; then the built-in name; else none', () => {
  const legacy = topics([['Shooter/TargetTps', 'double'], ['Robot/Battery', 'double']]);
  assert.deepEqual(roleTopicFor(legacy, { builtIn: 'Shooter/TargetTps', role: 'setpoint', groups: ['Shooter'] }), {
    name: 'Shooter/TargetTps',
    via: 'name',
  });
  assert.deepEqual(roleTopicFor(legacy, { builtIn: 'Nope/Missing', role: 'setpoint' }), { name: 'Shooter/TargetTps', via: 'name' });
  // fallback names are not published: the built-in name, when published
  assert.deepEqual(roleTopicFor(legacy, { builtIn: 'Robot/Battery', role: 'tx' }), { name: 'Robot/Battery', via: 'name' });
  // custom fallback names replace ROLE_FALLBACK_NAMES
  assert.deepEqual(roleTopicFor(legacy, { builtIn: 'z', role: 'setpoint', fallbackNames: ['Robot/Battery'] }), {
    name: 'Robot/Battery',
    via: 'name',
  });
  assert.deepEqual(roleTopicFor({}, { builtIn: 'Shooter/TargetTps', role: 'setpoint' }), { name: 'Shooter/TargetTps', via: 'none' });
  assert.deepEqual(roleTopicFor(legacy, { builtIn: 'Gone/Name', role: 'tx' }), { name: 'Gone/Name', via: 'none' });
});

test('roleTopicFor: a role string this app does not list still matches', () => {
  const t = topics([['Claw/Holding', 'boolean', { role: 'teamOwnRole', group: 'Claw' }]]);
  assert.deepEqual(roleTopicFor(t, { builtIn: 'x', role: 'teamOwnRole' }), { name: 'Claw/Holding', via: 'role' });
});

// ------------------------------------------------------------------------------------------------ groups

test('mechanismGroups, visionGroups, and shooterGroup', () => {
  assert.deepEqual(mechanismGroups(SIM), ['Aim', 'Shooter']);
  assert.deepEqual(visionGroups(SIM), ['Limelight']);
  assert.equal(shooterGroup(SIM), 'Shooter');
  const armOnly = topics([['Arm/Pos', 'double', { role: 'measured', group: 'Arm' }], ['Arm/Goal', 'double', { role: 'setpoint', group: 'Arm' }]]);
  assert.equal(shooterGroup(armOnly), undefined);
  const launcher = topics([['Launcher/velocity', 'double', { role: 'measured', group: 'Launcher' }], ...Object.values(armOnly).map((t) => [t.name, t.type, t.meta])]);
  assert.equal(shooterGroup(launcher), 'Launcher');
  assert.equal(shooterGroup({}), undefined);
});

test('groupOfPrefix and topicGroup', () => {
  assert.equal(groupOfPrefix('Limelight/'), 'Limelight');
  assert.equal(groupOfPrefix('Limelight'), 'Limelight');
  assert.equal(groupOfPrefix(''), undefined);
  assert.equal(groupOfPrefix('/'), undefined);
  assert.equal(groupOfPrefix(undefined), undefined);
  assert.equal(topicGroup(SIM, 'Drive/HeadingDeg'), 'Robot', 'meta.group wins over the folder');
  assert.equal(topicGroup(SIM, 'Field/AutoPose'), 'Field', 'no meta.group: the first folder');
  assert.equal(topicGroup(SIM, 'Shooter/VelocityTps'), 'Shooter');
  assert.equal(topicGroup({}, 'Shooter/VelocityTps'), 'Shooter', 'unknown topic: the folder');
  assert.equal(topicGroup({}, 'Battery'), undefined);
});

test('batteryTopic: the role beats Robot/Battery; Robot/Battery is the fallback', () => {
  assert.equal(batteryTopic(SIM), 'Robot/Battery');
  const custom = topics([['Robot/Battery', 'double'], ['Power/Volts', 'double', { role: 'batteryVolts' }]]);
  assert.equal(batteryTopic(custom), 'Power/Volts');
  assert.equal(batteryTopic(topics([['Robot/Battery', 'double']])), 'Robot/Battery');
  assert.equal(batteryTopic({}), 'Robot/Battery');
});

// ------------------------------------------------------------------------------------------------ gains

const tunable = (group, name, extra = {}) => ({
  id: `${group}.${name}`,
  group,
  name,
  className: group,
  type: 'double',
  value: 0,
  defaultValue: 0,
  saved: false,
  modified: false,
  ...extra,
});

test('findRoleGains: the simulator Aim gains (writable topics, ordered by meta.gain)', () => {
  assert.deepEqual(findRoleGains({}, SIM, 'Aim'), ['topic:Aim/kP', 'topic:Aim/kI', 'topic:Aim/kD', 'topic:Aim/kF']);
  assert.deepEqual(findRoleGains({}, SIM, 'aim'), ['topic:Aim/kP', 'topic:Aim/kI', 'topic:Aim/kD', 'topic:Aim/kF'], 'case-insensitive');
  assert.deepEqual(findRoleGains({}, SIM, 'Shooter'), []);
  assert.deepEqual(findRoleGains({}, SIM, ''), []);
  // a read-only gain topic is not a tuner gain
  const ro = topics([['Arm/kP', 'double', { role: 'gain', group: 'Arm', gain: 'kP' }]]);
  assert.deepEqual(findRoleGains({}, ro, 'Arm'), []);
});

test('findRoleGains: role gain tunables of the group come first, ordered P, I, D, F', () => {
  const byId = {};
  for (const f of [
    tunable('RobotConstants.Shooter', 'FLYWHEEL_D', { role: 'gain' }),
    tunable('RobotConstants.Shooter', 'FLYWHEEL_P', { role: 'gain' }),
    tunable('RobotConstants.Shooter', 'FLYWHEEL_F', { role: 'gain' }),
    tunable('RobotConstants.Shooter', 'IDLE_TPS', { role: 'setpoint' }),
    tunable('RobotConstants.Arm', 'ARM_P', { role: 'gain' }),
    tunable('RobotConstants$Shooter', 'kI', { role: 'gain' }),
  ]) byId[f.id] = f;
  const shooterGains = topics([['Shooter/kP', 'double', { role: 'gain', group: 'Shooter', gain: 'kP' }, { writable: true }]]);
  assert.deepEqual(findRoleGains(byId, shooterGains, 'shooter'), [
    'RobotConstants.Shooter.FLYWHEEL_P',
    'RobotConstants$Shooter.kI',
    'RobotConstants.Shooter.FLYWHEEL_D',
    'RobotConstants.Shooter.FLYWHEEL_F',
    'topic:Shooter/kP',
  ]);
  assert.deepEqual(findRoleGains(byId, {}, 'Arm'), ['RobotConstants.Arm.ARM_P']);
});

// ------------------------------------------------------------------------------------------------ tag ids

test('tagIdList', () => {
  assert.deepEqual(tagIdList([21, 22]), ['21', '22']);
  assert.deepEqual(tagIdList(['21', '22']), ['21', '22']);
  assert.deepEqual(tagIdList([' 21 ', '', '22']), ['21', '22']);
  assert.deepEqual(tagIdList('21, 22'), ['21', '22']);
  assert.deepEqual(tagIdList('21 22'), ['21', '22']);
  assert.deepEqual(tagIdList('  '), []);
  assert.deepEqual(tagIdList([21.5]), ['21.5']);
  assert.deepEqual(tagIdList([21.0]), ['21']);
  assert.deepEqual(tagIdList([NaN, null]), []);
  assert.deepEqual(tagIdList([Infinity, 3]), ['3']);
  assert.deepEqual(tagIdList(7), ['7']);
  assert.deepEqual(tagIdList(NaN), []);
  assert.deepEqual(tagIdList(undefined), []);
  assert.deepEqual(tagIdList(null), []);
  assert.deepEqual(tagIdList({ ids: [1] }), []);
  assert.deepEqual(tagIdList(true), []);
});

// ------------------------------------------------------------------------------------------------ poses

const SIM_POSES = {
  ...SIM,
  ...topics([['Field/Limelight', 'double[]', { role: 'visionPose', group: 'Limelight' }, { kind: 'pose' }]]),
};

test('rankPoseTopics: odometry first, then Field/Robot, then shorter names and A-Z; vision poses last', () => {
  // Field/Robot is the odometry pose (group Robot owns heading and chassisSpeeds); Field/Target (12 characters) is
  // shorter than Field/AutoPose (14); the vision pose is last.
  assert.deepEqual(rankPoseTopics(SIM_POSES), ['Field/Robot', 'Field/Target', 'Field/AutoPose', 'Field/Limelight']);
  assert.equal(mainPoseTopic(SIM_POSES), 'Field/Robot');
  // While Kinetic Auto runs, Field/AutoPose sorts before Field/Robot A-Z, but it is never the main pose here.
  assert.notEqual(mainPoseTopic(SIM_POSES), 'Field/AutoPose');
});

test('rankPoseTopics: an odometry pose with another name beats Field/AutoPose and Field/Robot without a group', () => {
  const t = topics([
    ['Field/AutoPose', 'double[]', undefined, { kind: 'pose' }],
    ['Field/Robot', 'double[]', undefined, { kind: 'pose' }],
    ['Field/Drivetrain', 'double[]', { group: 'Drivetrain' }, { kind: 'pose' }],
    ['Drivetrain/Heading', 'double', { role: 'heading', group: 'drivetrain' }],
  ]);
  assert.deepEqual(rankPoseTopics(t), ['Field/Drivetrain', 'Field/Robot', 'Field/AutoPose']);
  // a group alone (no heading or chassisSpeeds in it) is not odometry
  const noOdo = topics([
    ['Field/AutoPose', 'double[]', undefined, { kind: 'pose' }],
    ['Field/Drivetrain', 'double[]', { group: 'Drivetrain' }, { kind: 'pose' }],
  ]);
  assert.deepEqual(rankPoseTopics(noOdo), ['Field/AutoPose', 'Field/Drivetrain']);
});

test('rankPoseTopics: only kind pose topics; a lone vision pose is the main pose', () => {
  const only = topics([
    ['Field/Limelight', 'double[]', { role: 'visionPose', group: 'Limelight' }, { kind: 'pose' }],
    ['Field/Path', 'double[]', undefined, { kind: 'path' }],
  ]);
  assert.deepEqual(rankPoseTopics(only), ['Field/Limelight']);
  assert.equal(mainPoseTopic(only), 'Field/Limelight');
  assert.equal(mainPoseTopic({}), undefined);
  assert.deepEqual(rankPoseTopics({}), []);
});

test('autoCompareTopic: the vision pose as a ghost, unless it is the main pose', () => {
  assert.equal(autoCompareTopic(SIM_POSES), 'Field/Limelight');
  const alone = topics([['Field/Limelight', 'double[]', { role: 'visionPose', group: 'Limelight' }, { kind: 'pose' }]]);
  assert.equal(autoCompareTopic(alone), undefined);
  // legacy Field/Vision (no role) through ROLE_FALLBACK_NAMES
  const legacy = topics([
    ['Field/Robot', 'double[]', undefined, { kind: 'pose' }],
    ['Field/Vision', 'double[]', undefined, { kind: 'pose' }],
  ]);
  assert.equal(autoCompareTopic(legacy), 'Field/Vision');
  assert.equal(autoCompareTopic(SIM), undefined, 'no vision pose');
});
