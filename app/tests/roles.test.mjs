// Unit tests for the app's role layer: src/robot/roles.ts (roleTopicFor, groups, gains, tag ids) and
// src/robot/poseRank.ts (the main pose and the compare ghost).  The first fixtures are generic and simulator-shaped.
// The "any team" section at the end (item 5 X1) runs two robots that send none of the simulator's names through
// everything that finds data by role: a robot shaped like real team code with only the Pedro and motor adapters and
// tunables (tests/fixtures/anyTeamRobots.mjs, every name taken from the library), and a robot with roles only.  That
// section also checks API-DESIGN §7: the app never resends a tune or set after a reconnect.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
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
import { shooterTopicFor } from '../src/tuning/shooterMatch.ts';
import { autoVisionPrefix, hasVisionSource, visionLeafTopics, visionSourceGroups } from '../src/widgets/special/visionTopics.ts';
import { topicFeatures } from '../src/dashboard/robotFeatures.ts';
import { coverageOf, driveFound, summarizeCoverage } from '../src/dashboard/slotCoverage.ts';
import { DEFAULT_TAB_DEFS, slotDef } from '../src/dashboard/defaultTabDefs.ts';
import { effectiveConfig } from '../src/dashboard/roleBind.ts';
import {
  LAUNCHER_TUNABLES,
  LIBRARY_TOPICS,
  PEDRO_LAUNCHER,
  PEDRO_LAUNCHER_MECHANISM,
  PEDRO_LAUNCHER_VALUES,
  PEDRO_TOPICS,
  ROLES_ONLY,
  topicMap,
} from './fixtures/anyTeamRobots.mjs';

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
  assert.deepEqual([...VISION_POSE_ROLES], ['visionPose', 'visionPoseAlt', 'fusedPose']);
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

// ================================================================================================ any team (item 5 X1)
//
// Two robots that send none of the simulator's names (tests/fixtures/anyTeamRobots.mjs): PEDRO_LAUNCHER is what
// KineticAdapters.pedro(follower), Kinetic.motor("Launcher", flywheel), and Kinetic.tunables(Launcher.class) publish
// (the motor's roles are output, position, and velocity, never measured), and ROLES_ONLY has roles under the team's
// own names.  Nothing here is written to any team's repository.

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The default tabs as the generated layout saves them: one card per slot, keys empty, binds in config.roles. */
function defaultTabsLayout() {
  return {
    version: 1,
    tabs: DEFAULT_TAB_DEFS.map((t, i) => ({
      id: `tab${i}`,
      name: t.name,
      widgets: t.columns.flatMap((c) =>
        c.slots.map((s) => ({
          id: s.slot,
          type: s.type,
          title: s.title,
          x: 0,
          y: 0,
          w: 4,
          h: 4,
          config: { ...structuredClone(s.config ?? {}), slot: s.slot, ...(s.roles ? { roles: structuredClone(s.roles) } : {}) },
        })),
      ),
    })),
  };
}

/** What a default-tab slot reads on a robot: effectiveConfig on its saved config (keys empty, binds in roles). */
function slotOn(slot, robot) {
  const s = slotDef(slot);
  assert.ok(s, slot);
  const config = { ...structuredClone(s.config ?? {}), slot, ...(s.roles ? { roles: structuredClone(s.roles) } : {}) };
  return effectiveConfig(config, { topics: robot.topics, tunables: robot.tunableById });
}

/** Coverage of the default tabs on a robot: the entries, and found by key. */
function coverageOn(robot) {
  const entries = coverageOf(defaultTabsLayout(), {
    topics: robot.topics,
    tunableById: robot.tunableById,
    hello: { cameras: robot.cameras },
    topicsListed: true,
    source: 'live',
  });
  return { entries, found: Object.fromEntries(entries.map((e) => [e.key, e.found])) };
}

/** The flywheel tuner's built-in names (FLYWHEEL_DEFAULTS in TunerWidgets.tsx). */
const BUILT_IN = { target: 'Shooter/TargetTps', actual: 'Shooter/VelocityTps', atSpeed: 'Shooter/AtSpeed', range: 'Shooter/RangeIn' };

test('any team: pedro + motor adapters, no vision', () => {
  const t = PEDRO_LAUNCHER.topics;
  // Pose and heading resolve, by role and by the adapter's own names.
  assert.deepEqual(rankPoseTopics(t), ['Field/Robot'], 'the Pedro pose; the path is kind path');
  assert.equal(mainPoseTopic(t), 'Field/Robot');
  assert.equal(autoCompareTopic(t), undefined, 'no vision pose, no ghost');
  assert.deepEqual(roleTopicFor(t, { builtIn: 'Drive/HeadingDeg', role: 'heading' }), { name: 'Robot/HeadingDeg', via: 'role' });
  assert.deepEqual(roleTopicFor(t, { builtIn: 'Robot/Velocity', role: 'chassisSpeeds' }), { name: 'Robot/Velocity', via: 'role' });
  assert.equal(batteryTopic(t), 'Robot/Battery');
  assert.deepEqual(roleTopicFor(t, { builtIn: 'Robot/Battery', role: 'batteryVolts' }), { name: 'Robot/Battery', via: 'role' });
  // No vision and no mechanism: the motor's roles (output, position, velocity) are not a mechanism's.
  assert.deepEqual(visionGroups(t), []);
  assert.deepEqual(mechanismGroups(t), []);
  assert.equal(shooterGroup(t), undefined);
  assert.equal(topicGroup(t, 'Launcher/velocity'), 'Launcher');
  // The flywheel finds no measured role and falls back to the guess: Launcher/velocity as actual, with no target.
  const live = { allowGuess: true };
  assert.deepEqual(shooterTopicFor(t, '', BUILT_IN.actual, 'actual', '', live), { name: 'Launcher/velocity', via: 'guess' });
  assert.deepEqual(shooterTopicFor(t, BUILT_IN.actual, BUILT_IN.actual, 'actual', '', live), { name: 'Launcher/velocity', via: 'guess' });
  assert.deepEqual(shooterTopicFor(t, '', BUILT_IN.target, 'target', '', live), { name: BUILT_IN.target, via: 'none' });
  assert.deepEqual(shooterTopicFor(t, '', BUILT_IN.atSpeed, 'atSpeed', '', live), { name: BUILT_IN.atSpeed, via: 'none' });
  assert.deepEqual(shooterTopicFor(t, '', BUILT_IN.range, 'range', '', live), { name: BUILT_IN.range, via: 'none' });
  // Not live yet (or a replay): no guess, the built-in name waits.
  assert.deepEqual(shooterTopicFor(t, '', BUILT_IN.actual, 'actual'), { name: BUILT_IN.actual, via: 'none' });
  // The motor's power is an output, never the PID tuner's measurement.
  assert.deepEqual(roleTopicFor(t, { builtIn: '', role: 'output', groups: ['Launcher'], fallbackNames: [] }), { name: 'Launcher/power', via: 'role' });
  assert.deepEqual(roleTopicFor(t, { builtIn: '', role: 'measured', groups: ['Launcher'], fallbackNames: [] }), { name: '', via: 'none' });
  // Tunables: two `public final static int` fields, read-only, and no gains to tune.
  assert.deepEqual(Object.keys(PEDRO_LAUNCHER.tunableById), ['Launcher.LAUNCHER_TARGET_VELOCITY', 'Launcher.LAUNCHER_MIN_VELOCITY']);
  assert.ok(LAUNCHER_TUNABLES.every((f) => f.readOnly && f.group === 'Launcher'));
  assert.deepEqual(findRoleGains(PEDRO_LAUNCHER.tunableById, t, 'Launcher'), []);

  // After the docs snippet Kinetic.mechanism("Launcher").setpoint(t).measured(v).send(): by role in group Launcher.
  const m = PEDRO_LAUNCHER_MECHANISM.topics;
  assert.deepEqual(mechanismGroups(m), ['Launcher']);
  assert.equal(shooterGroup(m), 'Launcher');
  assert.deepEqual(shooterTopicFor(m, '', BUILT_IN.actual, 'actual', '', live), { name: 'Launcher/Measured', via: 'role' });
  assert.deepEqual(shooterTopicFor(m, '', BUILT_IN.target, 'target', '', live), { name: 'Launcher/Setpoint', via: 'role' });
  assert.deepEqual(shooterTopicFor(m, BUILT_IN.actual, BUILT_IN.actual, 'actual'), { name: 'Launcher/Measured', via: 'role' }, 'no guess needed');
  assert.deepEqual(shooterTopicFor(m, '', BUILT_IN.actual, 'actual', 'launcher'), { name: 'Launcher/Measured', via: 'role' }, 'a chosen group, any case');
  // The motor's own lowercase velocity leaf stays the motor's: role velocity, not measured.
  assert.equal(roleTopicFor(m, { builtIn: 'x', role: 'velocity', groups: ['Launcher'] }).name, 'Launcher/velocity');
});

test('any team: robot features of the Pedro + launcher robot, before and after the mechanism snippet', () => {
  // No chooser, no camera, no mechanism: nothing feature-driven (the Tuning tab stays out of the way).
  assert.deepEqual([...topicFeatures(PEDRO_LAUNCHER.topics, PEDRO_LAUNCHER.cameras.length)], []);
  // The snippet's measured topic is the shooter speed, found by role under the team's own name.
  const after = topicFeatures(PEDRO_LAUNCHER_MECHANISM.topics, 0);
  assert.ok(after.has('shooterSpeed'));
  // Kinetic.mechanism("Launcher") is a mechanism group named like a shooter: the flywheel, so the Tuning tab gets the
  // Flywheel tuner card (found by role, with no Shooter/VelocityTps).  The motor adapter alone (velocity, not
  // measured) makes no mechanism group, so the robot before the snippet has no flywheel.
  assert.ok(after.has('flywheel'));
  assert.equal(shooterGroup(PEDRO_LAUNCHER_MECHANISM.topics), 'Launcher');
  assert.ok(!topicFeatures(PEDRO_LAUNCHER.topics, 0).has('flywheel'));
  for (const f of ['camera', 'limelight', 'llValid', 'llStatus', 'llAngles', 'atSpeed', 'range', 'choosers']) assert.ok(!after.has(f), f);
});

test('any team: the default tabs find the Pedro + launcher robot by role', () => {
  const r = PEDRO_LAUNCHER;
  // Battery on Setup and TeleOp: the library's own Robot/Battery, by role.
  for (const slot of ['setup.battery', 'teleop.battery']) {
    const e = slotOn(slot, r);
    assert.equal(e.state, 'resolved', slot);
    assert.equal(e.config.topic, 'Robot/Battery', slot);
    assert.equal(e.resolved.get('topic').via, 'role', slot);
  }
  // Heading: the adapter's Robot/HeadingDeg by role, in degrees (its meta.units).
  for (const slot of ['auto.heading', 'teleop.heading']) {
    const e = slotOn(slot, r);
    assert.equal(e.config.topic, 'Robot/HeadingDeg', slot);
    assert.equal(e.resolved.get('topic').via, 'role', slot);
    assert.equal(e.config.units, 'deg', slot);
    assert.notEqual(e.config.fromPose, true, slot);
  }
  // Speed: the adapter's field-relative chassis speeds.
  assert.equal(slotOn('auto.speed', r).config.topic, 'Robot/Velocity');
  // Position: the main pose (the Setup Readouts row).
  assert.equal(slotOn('setup.readouts', r).config.items[1].topic, 'Field/Robot');
  // What the robot does not send stays unresolved: no game piece, no camera, no loop time, no mechanism yet.
  for (const slot of ['auto.gamePiece', 'auto.vision', 'teleop.gamePiece', 'teleop.vision', 'setup.loopTime', 'testing.graph']) {
    assert.equal(slotOn(slot, r).state, 'unresolved', slot);
  }
  // The flywheel motor is never drawn as a target-vs-actual line.
  assert.deepEqual(slotOn('testing.graph', r).config.series.map((s) => s.topic), ['', '']);
  // After the snippet the graph follows the Launcher mechanism by role.
  const after = slotOn('testing.graph', PEDRO_LAUNCHER_MECHANISM);
  assert.equal(after.state, 'resolved');
  assert.deepEqual(after.config.series.map((s) => s.topic), ['Launcher/Setpoint', 'Launcher/Measured']);
});

test("any team: What's missing? on the Pedro + launcher robot, before and after the mechanism snippet", () => {
  const { entries, found } = coverageOn(PEDRO_LAUNCHER);
  // Found by role or by the adapter's names (the Field card counts as position: it draws the main pose).
  for (const k of ['battery', 'heading', 'position', 'speed', 'tunables']) assert.equal(found[k], true, k);
  // Not sent by this robot code.  Read-only tunables are not setpoint sliders.
  for (const k of ['status:status', 'loopTime', 'tagCount', 'gamePiece', 'vision', 'camera', 'autoChoices', 'robotButtons', 'setpoints', 'drive', 'mechanism', 'mechanism:measured', 'mechanism:setpoint']) {
    assert.equal(found[k], false, k);
  }
  const sum = summarizeCoverage(entries);
  assert.equal(sum.found, 5);
  assert.equal(sum.checking, false);

  const after = coverageOn(PEDRO_LAUNCHER_MECHANISM).found;
  for (const k of ['mechanism', 'mechanism:measured', 'mechanism:setpoint']) assert.equal(after[k], true, k);

  // With the hardware monitor on, the drive card finds four wheels by motor names (no role needed).
  const hw = (dev) =>
    [`HW/${dev}/power`, `HW/${dev}/position`, `HW/${dev}/velocity`].map((name) => ({ name, type: 'double', writable: false, kind: 'hardware' }));
  const withHw = {
    ...PEDRO_LAUNCHER,
    topics: { ...PEDRO_LAUNCHER.topics, ...topicMap(['frontLeft', 'backLeft', 'frontRight', 'backRight', 'flywheel'].flatMap(hw)) },
  };
  assert.equal(driveFound(withHw.topics), true);
  assert.equal(coverageOn(withHw).found.drive, true);
  // A two-motor starter bot (left_drive, right_drive) is a drive too.
  assert.equal(driveFound(topicMap(['left_drive', 'right_drive'].flatMap(hw))), true);
});

test('any team: the Field finds the Pedro pose and its frame; no vision ghost', async () => {
  const M = await loadAnyTeamBundle();
  const t = PEDRO_LAUNCHER.topics;
  const ghost = M.effectiveCompareTopic(M.COMPARE_AUTO, t, null);
  assert.equal(ghost, undefined);
  assert.deepEqual(M.fieldPoseTopics(null, rankPoseTopics(t), ghost, t), ['Field/Robot']);
  // The adapter names the Pedro frame on the pose and the path, so they read in Pedro whatever the widget's setting.
  assert.equal(M.displayFrameOf('auto', t['Field/Robot']), 'pedro');
  assert.equal(M.topicFrameOf(t['Field/Robot'], 'ftc'), 'pedro');
  assert.equal(M.topicFrameOf(t['Field/Path'], 'ftc'), 'pedro');
});

test('any team (library gap): an adapter pose under its own name is the main pose over a shorter pose name', () => {
  // KineticAdapters.pedro(follower, "Drivetrain", "Path") with Kinetic Auto running (it publishes Field/Target and
  // Field/AutoPose).  The adapter's heading and speeds carry meta.group "Drivetrain", and the odometry rule in
  // poseRank.ts ranks a pose first when its meta.group owns a heading.  KineticOdometry sends meta.group = name on
  // Field/<name> (FieldPose), and adapt/Out.java says its wire shapes mirror KineticOdometry's, but Out.Odom.pose sends
  // only meta.frame.  So the shorter Field/Target (the goal) is drawn as the robot, and the Readouts position reads it.
  const pose = (name, meta) => ({ name, type: 'double[]', writable: false, kind: 'pose', meta });
  const adapter = topicMap([
    pose('Field/Drivetrain', { frame: 'pedro' }),
    { name: 'Drivetrain/Velocity', type: 'double[]', writable: false, kind: 'value', meta: { role: 'chassisSpeeds', group: 'Drivetrain', units: 'in/s, in/s, rad/s', relative: 'field' } },
    { name: 'Drivetrain/HeadingDeg', type: 'double', writable: false, kind: 'value', meta: { role: 'heading', group: 'Drivetrain', units: 'deg' } },
    pose('Field/Target', { frame: 'pedro' }),
    pose('Field/AutoPose', { frame: 'pedro' }),
  ]);
  // The app side is right: with the group KineticOdometry sends, the adapter's pose is the main pose.
  assert.equal(mainPoseTopic({ ...adapter, 'Field/Drivetrain': pose('Field/Drivetrain', { frame: 'pedro', group: 'Drivetrain' }) }), 'Field/Drivetrain');
  // The wire shape the adapter sends today (fails until Out.Odom.pose adds meta.group = name).
  assert.equal(
    mainPoseTopic(adapter),
    'Field/Drivetrain',
    'LIBRARY BUG: robot/src/com/kinetic/adapt/Out.java Odom.pose() publishes Field/<name> without meta.group = <name> ' +
      '(KineticOdometry sends it), so a renamed adapter pose loses the main-pose rank to a shorter pose such as Field/Target',
  );
});

test('any team: roles only, no older names (battery, PID tuner with Mechanism Arm, vision card with source Cam)', () => {
  const t = ROLES_ONLY.topics;
  for (const n of Object.keys(t)) assert.ok(!/^(Shooter|Limelight|Robot|Drive)\//.test(n), `${n} is not an older name`);
  // Battery: the role, not Robot/Battery.
  assert.equal(batteryTopic(t), 'Bot/Volts');
  assert.equal(slotOn('setup.battery', ROLES_ONLY).config.topic, 'Bot/Volts');
  // The PID tuner: the Mechanism list offers Arm; with Mechanism Arm its setpoint and measurement are found by role
  // (useTunerTopics: roleTopicFor in the chosen group, no fallback names), and there is no output or gain to find.
  assert.deepEqual(mechanismGroups(t), ['Arm']);
  const pid = (role) => roleTopicFor(t, { configured: '', builtIn: '', role, groups: ['Arm'], fallbackNames: [] });
  assert.deepEqual(pid('setpoint'), { name: 'Arm/Goal', via: 'role' });
  assert.deepEqual(pid('measured'), { name: 'Arm/Pos', via: 'role' });
  assert.deepEqual(pid('output'), { name: '', via: 'none' });
  assert.deepEqual(findRoleGains({}, t, 'Arm'), []);
  // An arm is not a shooter: no flywheel group, and the flywheel tuner's names stay unresolved.
  assert.equal(shooterGroup(t), undefined);
  assert.equal(shooterTopicFor(t, '', BUILT_IN.actual, 'actual').via, 'none');
  // The vision card: source Cam (the only camera), each value by role in group Cam.
  assert.deepEqual(visionGroups(t), ['Cam']);
  assert.deepEqual(visionSourceGroups(t), ['Cam']);
  assert.equal(autoVisionPrefix(t, 'Limelight/'), 'Cam/');
  assert.equal(hasVisionSource(t, 'Cam/'), true);
  const leaves = visionLeafTopics(t, 'Cam/');
  assert.equal(leaves.valid, 'Cam/seen');
  assert.equal(leaves.tx, 'Cam/tx', 'not sent: the card waits on the prefix name');
  assert.equal(leaves.latency, 'Cam/latencyMs');
  // The default tabs: the target box and the readouts row, and the target-vs-actual graph on the arm.
  assert.equal(slotOn('auto.vision', ROLES_ONLY).config.topic, 'Cam/seen');
  assert.equal(slotOn('setup.readouts', ROLES_ONLY).config.items[4].topic, 'Cam/seen');
  assert.deepEqual(slotOn('testing.graph', ROLES_ONLY).config.series.map((s) => s.topic), ['Arm/Goal', 'Arm/Pos']);
  // Features and coverage.
  const f = topicFeatures(t, 0);
  for (const k of ['shooterSpeed', 'llValid', 'camera', 'limelight']) assert.ok(f.has(k), k);
  assert.ok(!f.has('flywheel'), 'an arm with a measured position is not a flywheel');
  const found = coverageOn(ROLES_ONLY).found;
  for (const k of ['battery', 'vision', 'mechanism', 'mechanism:measured', 'mechanism:setpoint']) assert.equal(found[k], true, k);
  for (const k of ['heading', 'position', 'speed', 'tunables']) assert.equal(found[k], false, k);
});

test('any team: no team numbers in the app source', () => {
  const hits = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx?|css|json)$/.test(e.name) && /\b(18233|38063)\b/.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(APP_DIR, p));
    }
  };
  for (const dir of ['src', 'shared', 'electron']) walk(path.join(APP_DIR, dir));
  assert.deepEqual(hits, []);
});

// ------------------------------------------------------------------------------------------------ bundled (cards, store)

/** Server rendering and the store need no real DOM; a permissive stand-in answers the browser calls some modules make. */
function installBrowserStandIns() {
  const anything = () =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : anything()),
      apply: () => anything(),
      construct: () => anything(),
      set: () => true,
    });
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.document ??= anything();
  globalThis.localStorage ??= {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.dispatchEvent ??= () => true;
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(() => cb(performance.now()), 0);
  // The widget registry (through defaultLayout.ts) loads uPlot, which reads the pixel ratio at load.
  globalThis.devicePixelRatio ??= 1;
}

let bundlePromise;

/**
 * The cards, the robot store, defaultLayout's feature detection, and the Field rules, bundled with esbuild (the app's
 * own build tool) into one CommonJS file in a fresh OS temp folder, built once on first use (the pure tests above do
 * not wait for it).  Nothing is written inside the repository.
 */
function loadAnyTeamBundle() {
  bundlePromise ??= (async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-any-team-'));
    process.once('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
    const src = (p) => JSON.stringify(path.join(APP_DIR, p).replace(/\\/g, '/'));
    const out = path.join(tmp, 'bundle.cjs');
    await build({
      stdin: {
        contents: [
          `export * from ${src('src/widgets/basic/RobotStatusWidget.tsx')};`,
          `export * from ${src('src/widgets/basic/ReadoutsWidget.tsx')};`,
          `export { basicWidgets } from ${src('src/widgets/basic/index.ts')};`,
          `export { ControlTuner, MechanismRow } from ${src('src/widgets/special/TunerWidgets.tsx')};`,
          `export { effectiveConfig } from ${src('src/dashboard/roleBind.ts')};`,
          `export { coverageOf, summarizeCoverage } from ${src('src/dashboard/slotCoverage.ts')};`,
          `export { detectRobotFeatures, makeDefaultLayout } from ${src('src/dashboard/defaultLayout.ts')};`,
          `export { COMPARE_AUTO, displayFrameOf, effectiveCompareTopic, fieldPoseTopics, topicFrameOf } from ${src('src/widgets/special/fieldConfig.ts')};`,
          `export { useLayout } from ${src('src/dashboard/layoutStore.ts')};`,
          `export { useRobot } from ${src('src/robot/store.ts')};`,
          `export { PROTOCOL_VERSION } from ${src('shared/protocol.ts')};`,
          `export { createElement } from 'react';`,
          `export { renderToStaticMarkup } from 'react-dom/server';`,
        ].join('\n'),
        resolveDir: APP_DIR,
        loader: 'ts',
        sourcefile: 'anyTeam.entry.ts',
      },
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile: out,
      jsx: 'automatic',
      loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty' },
      alias: { '@shared': path.join(APP_DIR, 'shared'), '@': path.join(APP_DIR, 'src') },
      define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
      logLevel: 'error',
      absWorkingDir: APP_DIR,
    });
    installBrowserStandIns();
    return createRequire(import.meta.url)(out);
  })();
  return bundlePromise;
}

/** Runs `fn` with the robot store showing `state` (server rendering reads the store's initial-state object). */
function withRobot(M, state, fn) {
  const init = M.useRobot.getInitialState();
  const saved = { ...init };
  Object.assign(init, state);
  M.useRobot.setState(init, true);
  try {
    return fn();
  } finally {
    for (const k of Object.keys(init)) if (!(k in saved)) delete init[k];
    Object.assign(init, saved);
    M.useRobot.setState(init, true);
  }
}

/** Runs `fn` with the layout store holding `layout`. */
function withLayout(M, layout, fn) {
  const init = M.useLayout.getInitialState();
  const saved = init.layout;
  init.layout = layout;
  M.useLayout.setState(init, true);
  try {
    return fn();
  } finally {
    init.layout = saved;
    M.useLayout.setState(init, true);
  }
}

function renderCard(M, type, config, state, size) {
  const def = M.basicWidgets.find((d) => d.type === type);
  const props = { id: 'w1', config, setConfig() {}, width: size.width, height: size.height, editing: false };
  return withRobot(M, state, () => M.renderToStaticMarkup(M.createElement(def.component, props)));
}

const pedroConnected = (robot = PEDRO_LAUNCHER) => ({
  status: 'connected',
  source: 'live',
  topicsListed: true,
  topics: robot.topics,
  tunableById: robot.tunableById,
  hello: { t: 'hello', protocol: 1, server: 'kinetic-robot/1', ts: 0, robot: { name: 'Robot' }, build: null, cameras: robot.cameras, features: {} },
  values: PEDRO_LAUNCHER_VALUES,
  latencyMs: 9,
  opModeState: { t: 'opmode', name: 'TeleOp', state: 'RUNNING' },
});

test('any team: detectRobotFeatures (topics, cameras, and tunables) on the Pedro + launcher robot', async () => {
  const M = await loadAnyTeamBundle();
  const st = (r) => ({ topics: r.topics, hello: { cameras: r.cameras }, tunableById: r.tunableById });
  // LAUNCHER_TARGET_VELOCITY is a constant, not a gain or a shot table.
  assert.deepEqual([...M.detectRobotFeatures(st(PEDRO_LAUNCHER))], []);
  // The mechanism snippet's Launcher group is a flywheel by role (the orchestrator's W5F decision: any team's
  // launcher gets the Flywheel tuner card).
  assert.deepEqual([...M.detectRobotFeatures(st(PEDRO_LAUNCHER_MECHANISM))].sort(), ['flywheel', 'shooterSpeed']);
  assert.deepEqual([...M.detectRobotFeatures(st(ROLES_ONLY))].sort(), ['camera', 'limelight', 'llValid', 'shooterSpeed']);
});

test('any team: the Tuning tab gets the Flywheel tuner for a launcher found by role, and keeps the PID tuner for an arm', async () => {
  const M = await loadAnyTeamBundle();
  const st = (r) => ({ topics: r.topics, hello: { cameras: r.cameras }, tunableById: r.tunableById });
  // The first-start estimate reads the window size (no Grid on screen in node): a 1600 x 1000 window.
  const saved = { w: globalThis.innerWidth, h: globalThis.innerHeight };
  Object.assign(globalThis, { innerWidth: 1600, innerHeight: 1000 });
  try {
    const tuningTypes = (r) => {
      const layout = M.makeDefaultLayout(M.detectRobotFeatures(st(r)), { name: 'any-team-test' });
      const tuning = layout.tabs.find((t) => t.name === 'Tuning');
      assert.ok(tuning, 'a Tuning tab');
      return tuning.widgets.map((w) => w.type);
    };
    // Kinetic.mechanism("Launcher") (the robot shape from the snippet): the Flywheel tuner, not the PID tuner.
    const launcher = tuningTypes(PEDRO_LAUNCHER_MECHANISM);
    assert.ok(launcher.includes('flywheelTuner'), launcher.join());
    assert.ok(!launcher.includes('pidTuner'), launcher.join());
    // Before the snippet (motor adapter only) and the roles-only robot's Arm group: the generic PID tuner.
    for (const r of [PEDRO_LAUNCHER, ROLES_ONLY]) {
      const types = tuningTypes(r);
      assert.ok(types.includes('pidTuner'), types.join());
      assert.ok(!types.includes('flywheelTuner'), types.join());
    }
  } finally {
    Object.assign(globalThis, { innerWidth: saved.w, innerHeight: saved.h });
  }
});

test('any team: the Readouts card shows the Pedro heading and position by role, and lists what is not sent', async () => {
  const M = await loadAnyTeamBundle();
  const cfg = M.effectiveConfig(M.readoutsDefaults(), { topics: PEDRO_LAUNCHER.topics }).config;
  assert.deepEqual(cfg.items.map((i) => i.topic), ['Robot/HeadingDeg', 'Field/Robot', '', '', '']);
  const html = renderCard(M, 'readouts', cfg, pedroConnected(), { width: 222, height: 186 });
  assert.match(html, /<span class="rdout-text">90\.0<\/span><span class="rdout-units">\u00a0deg<\/span>/);
  assert.match(html, /<span class="rdout-text">x\u00a072\.5, y\u00a036\.0<\/span><span class="rdout-units">\u00a0in<\/span>/);
  assert.match(html, /Not sent: Tags seen, Game piece, Target in view/);
  assert.doesNotMatch(html, /Limelight|Shooter\//);
});

test('any team: the Robot status card on the Pedro + launcher robot (no status or loop time sent)', async () => {
  const M = await loadAnyTeamBundle();
  const cfg = M.effectiveConfig(M.robotStatusDefaults(), { topics: PEDRO_LAUNCHER.topics }).config;
  assert.deepEqual(cfg.items.map((i) => i.topic), ['', '', '']);
  const layout = defaultTabsLayout();
  const robot = { topics: PEDRO_LAUNCHER.topics, tunableById: PEDRO_LAUNCHER.tunableById, topicsListed: true, source: 'live', hello: { cameras: [] } };
  const sum = M.summarizeCoverage(M.coverageOf(layout, robot));
  const html = withLayout(M, layout, () => renderCard(M, 'robot-status', cfg, pedroConnected(), { width: 286, height: 250 }));
  assert.match(html, /Connected to Robot/);
  assert.match(html, />TeleOp</);
  assert.match(html, /Not sent by this library/);
  assert.match(html, new RegExp(`${sum.found} of ${sum.total} found<`));
  assert.match(html, new RegExp(`${sum.missingCards} cards are waiting for data\\.`));
});

test('any team: the real PID tuner finds the roles-only Arm by role, chosen or as the only mechanism', async () => {
  const M = await loadAnyTeamBundle();
  // The robot's topic list as it was last seen, now disconnected: the graph box shows its offline state, so server
  // rendering never reaches the graph's canvas hooks.  What the card finds does not depend on the link.
  const state = { ...pedroConnected(ROLES_ONLY), status: 'disconnected', values: {}, opModeState: null };
  const render = (el) => withRobot(M, state, () => M.renderToStaticMarkup(el));
  // The Mechanism list offers Arm, with no automatic shooter for a PID tuner.
  const row = render(M.createElement(M.MechanismRow, { value: '', onChange() {}, auto: 'none' }));
  assert.match(row, /<option value="Arm">Arm<\/option>/);
  assert.match(row, /None: choose the topics below/);
  // With Mechanism Arm (useTunerTopics: by role in the group, no fallback names) the card names what it found.
  const tuner = render(M.createElement(M.ControlTuner, { mode: 'pid', config: { group: 'Arm' }, setConfig() {} }));
  assert.match(tuner, /title="Found by role in group Arm\. Change them in the widget settings\."/);
  assert.match(tuner, /Found automatically: (<!-- -->)?Arm\/Goal(<!-- -->)? and (<!-- -->)?Arm\/Pos/);
  // With nothing chosen, it reads Arm too: the robot's only mechanism, so there is nothing to guess.
  const only = render(M.createElement(M.ControlTuner, { mode: 'pid', config: {}, setConfig() {} }));
  assert.match(only, /title="Found by role in group Arm\. Change them in the widget settings\."/);
  // A topic chosen by hand turns that off: the PID tuner never pairs it with a mechanism's.
  const byHand = render(M.createElement(M.ControlTuner, { mode: 'pid', config: { measTopic: 'Arm/Pos' }, setConfig() {} }));
  assert.doesNotMatch(byHand, /Found automatically/);
});

// ------------------------------------------------------------------------------------------------ API-DESIGN §7

/** A WebSocket stand-in: records what the app sends; the test opens, feeds, and drops it. */
class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static all = [];
  constructor(url) {
    this.url = url;
    this.readyState = FakeSocket.CONNECTING;
    this.sent = [];
    FakeSocket.all.push(this);
  }
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = FakeSocket.CLOSED;
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }
  receive(msg) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  drop() {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.();
  }
}

const EDITS = new Set(['tune', 'set', 'tuneSave', 'tuneRevert']);
const edits = (sock) => sock.sent.filter((m) => EDITS.has(m.t));
const tick = () => new Promise((r) => setTimeout(r, 5));

test('API-DESIGN §7: no tune or set is queued while disconnected or resent after a reconnect', async () => {
  const M = await loadAnyTeamBundle();
  const realWs = globalThis.WebSocket;
  globalThis.WebSocket = FakeSocket;
  const st = () => M.useRobot.getState();
  const gain = { name: 'Arm/kP', type: 'double', writable: true, kind: 'number', meta: { role: 'gain', group: 'Arm', gain: 'kP' } };
  const greet = (sock) => {
    const features = { opmodeControl: true, gamepad: false, hwMonitor: true, source: false, tunables: true };
    sock.receive({ t: 'hello', protocol: M.PROTOCOL_VERSION, server: 'kinetic-robot/1', ts: 1000, robot: { name: 'Robot' }, build: null, cameras: [], features });
    sock.receive({ t: 'topics', topics: [...PEDRO_TOPICS, ...LIBRARY_TOPICS, gain] });
    sock.receive({ t: 'tunables', groups: [{ name: 'Launcher', className: LAUNCHER_TUNABLES[0].className, fields: LAUNCHER_TUNABLES }], protocol: 'kinetic-tuning/1', overrides: 0 });
    sock.receive({ t: 'opmodeState', name: 'TeleOp', state: 'RUNNING' });
  };
  try {
    // Not connected: an edit is refused at once, never kept for later.
    await assert.rejects(st().tune('Launcher.LAUNCHER_TARGET_VELOCITY', 1300), /Not connected/);
    await assert.rejects(st().setTopic('Arm/kP', 0.5), /Not connected/);

    st().connect('10.0.0.2', 8099);
    const first = FakeSocket.all.at(-1);
    first.open();
    greet(first);
    await tick();
    assert.equal(st().status, 'connected');
    assert.deepEqual(edits(first), [], 'the edits made while disconnected were not queued');

    // Edits in flight when the link drops are rejected (the person sees the error), not retried.
    const tune = st().tune('Launcher.LAUNCHER_TARGET_VELOCITY', 1300);
    const set = st().setTopic('Arm/kP', 0.5);
    assert.deepEqual(edits(first).map((m) => m.t), ['tune', 'set']);
    first.drop();
    await assert.rejects(tune, /Disconnected/);
    await assert.rejects(set, /Disconnected/);
    assert.equal(st().status, 'reconnecting');

    // The reconnect sends no edit; neither does a robot restart (a fresh hello on the same link).
    st().connect();
    const second = FakeSocket.all.at(-1);
    assert.notEqual(second, first);
    second.open();
    greet(second);
    second.receive({ t: 'values', ts: 2000, v: { 'Robot/Battery': 12.6, 'Arm/kP': 0.1 } });
    await tick();
    assert.equal(st().status, 'connected');
    assert.deepEqual(edits(second), [], 'nothing is resent after the reconnect');
    assert.equal(edits(first).length, 2, 'and nothing more went to the old socket');
    greet(second);
    await tick();
    assert.deepEqual(edits(second), []);
  } finally {
    st().disconnect();
    globalThis.WebSocket = realWs;
  }
});
