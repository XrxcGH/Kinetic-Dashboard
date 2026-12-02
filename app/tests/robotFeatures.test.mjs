// Unit tests for src/dashboard/robotFeatures.ts (DEFAULT-TABS-SPEC §7.1 and §9, U8): robot features found by role.
// Robots that send the older names find the same features as before roles; robots that send roles under their own
// names find them too; and an arm with a measured position is not a flywheel.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_FEATURES, isRobotFeature, knownFeatures, topicFeatures } from '../src/dashboard/robotFeatures.ts';

function topics(rows) {
  const out = {};
  for (const [name, type, meta, extra] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}), ...(extra ?? {}) };
  return out;
}
const sorted = (set) => Array.from(set).sort();

/** The topic part of detectRobotFeatures() before roles (v1.3.0), as the oracle for robots that send older names. */
function legacyFeatures(t, cameraCount = 0) {
  const out = new Set();
  if (Object.hasOwn(t, 'Shooter/VelocityTps')) out.add('shooterSpeed');
  if (Object.hasOwn(t, 'Shooter/AtSpeed')) out.add('atSpeed');
  if (Object.hasOwn(t, 'Shooter/RangeIn')) out.add('range');
  if (Object.hasOwn(t, 'Limelight/valid')) out.add('llValid');
  if (Object.hasOwn(t, 'Limelight/status')) out.add('llStatus');
  if (Object.hasOwn(t, 'Limelight/tx')) out.add('llAngles');
  for (const name in t) {
    if (name.startsWith('Limelight/')) out.add('limelight');
    if (t[name]?.kind === 'chooser') out.add('choosers');
  }
  if (cameraCount > 0 || out.has('limelight')) out.add('camera');
  if (out.has('shooterSpeed')) out.add('flywheel');
  return out;
}

// The simulator's names (older names, no roles), plus a chooser.
const LEGACY = [
  ['Robot/Battery', 'double'],
  ['Shooter/VelocityTps', 'double'],
  ['Shooter/TargetTps', 'double'],
  ['Shooter/AtSpeed', 'boolean'],
  ['Shooter/RangeIn', 'double'],
  ['Limelight/valid', 'boolean'],
  ['Limelight/status', 'string'],
  ['Limelight/tx', 'double'],
  ['Limelight/ty', 'double'],
  ['Limelight/tags', 'string'],
  ['Auto/Route', 'string', undefined, { kind: 'chooser' }],
];

// Roles with names no default knows (DEFAULT-TABS-SPEC §9 U2 fixture c), with a shooter-like at-target topic.
const ROLES_ONLY = [
  ['Bot/Volts', 'double', { role: 'batteryVolts' }],
  ['Claw/Holding', 'boolean', { role: 'gamePiece', group: 'Claw' }],
  ['Arm/Pos', 'double', { role: 'measured', group: 'Arm' }],
  ['Arm/Goal', 'double', { role: 'setpoint', group: 'Arm' }],
  ['Arm/Done', 'boolean', { role: 'atTarget', group: 'Arm' }],
  ['Cam/seen', 'boolean', { role: 'visionValid', group: 'Cam' }],
];

test('the feature names are the saved ones, unchanged', () => {
  assert.deepEqual(
    [...ALL_FEATURES],
    ['choosers', 'camera', 'shooterSpeed', 'atSpeed', 'range', 'flywheel', 'shotTable', 'llValid', 'llStatus', 'llAngles', 'limelight'],
  );
});

test('no topics: no features (a camera in hello is the only one without topics)', () => {
  assert.deepEqual(sorted(topicFeatures({})), []);
  assert.deepEqual(sorted(topicFeatures({}, 1)), ['camera']);
});

test('legacy names give the same set as before roles', () => {
  const fixtures = [
    LEGACY,
    LEGACY.filter(([n]) => n.startsWith('Shooter/')),
    LEGACY.filter(([n]) => n.startsWith('Limelight/')),
    [['Limelight/fps', 'double']],
    [['Shooter/AtSpeed', 'boolean']],
    [['Shooter/RangeIn', 'double']],
    [['Robot/Battery', 'double']],
  ];
  for (const rows of fixtures) {
    for (const cams of [0, 2]) {
      const t = topics(rows);
      assert.deepEqual(sorted(topicFeatures(t, cams)), sorted(legacyFeatures(t, cams)), JSON.stringify({ rows: rows.map((r) => r[0]), cams }));
    }
  }
  assert.deepEqual(sorted(topicFeatures(topics(LEGACY))), [
    'atSpeed',
    'camera',
    'choosers',
    'flywheel',
    'limelight',
    'llAngles',
    'llStatus',
    'llValid',
    'range',
    'shooterSpeed',
  ]);
});

test('roles only (fixture c): shooterSpeed, atSpeed, llValid, and camera from the vision group, with no legacy names', () => {
  const t = topics(ROLES_ONLY);
  for (const name in t) assert.ok(!name.startsWith('Shooter/') && !name.startsWith('Limelight/'));
  const f = topicFeatures(t);
  for (const k of ['shooterSpeed', 'atSpeed', 'llValid', 'camera', 'limelight']) assert.ok(f.has(k), k);
  // Nothing in fixture c sends a range, a vision status, or an angle.
  for (const k of ['range', 'llStatus', 'llAngles', 'choosers']) assert.ok(!f.has(k), k);
});

test('an arm with role measured does not give flywheel', () => {
  const f = topicFeatures(topics([['Arm/Pos', 'double', { role: 'measured', group: 'Arm' }]]));
  assert.ok(f.has('shooterSpeed'));
  assert.ok(!f.has('flywheel'));
  assert.ok(!topicFeatures(topics(ROLES_ONLY)).has('flywheel'));
  // The older flywheel name still does.
  assert.ok(topicFeatures(topics([['Shooter/VelocityTps', 'double']])).has('flywheel'));
});

test('each feature by role, under any name', () => {
  const by = (role, type = 'double', group = 'Thing') => topicFeatures(topics([[`${group}/x`, type, { role, group }]]));
  assert.ok(by('measured').has('shooterSpeed'));
  assert.ok(by('atTarget', 'boolean').has('atSpeed'));
  assert.ok(by('targetRange').has('range'));
  assert.ok(by('visionValid', 'boolean').has('llValid'));
  assert.ok(by('visionStatus', 'string').has('llStatus'));
  assert.ok(by('tx').has('llAngles'));
  // Any vision role with a group is a camera group: a Limelight-like card and a camera.
  for (const role of ['ta', 'tagCount', 'tagIds', 'visionPose']) {
    const f = by(role);
    assert.ok(f.has('camera') && f.has('limelight'), role);
  }
});

test('a vision role without a group is not a camera group', () => {
  const f = topicFeatures(topics([['Eyes/valid', 'boolean', { role: 'visionValid' }]]));
  assert.ok(f.has('llValid'));
  assert.ok(!f.has('camera') && !f.has('limelight'));
});

test('a non-vision role does not make a camera', () => {
  const f = topicFeatures(topics([['Bot/Volts', 'double', { role: 'batteryVolts', group: 'Bot' }]]));
  assert.deepEqual(sorted(f), []);
});

test('knownFeatures drops names this version does not know', () => {
  assert.deepEqual(sorted(knownFeatures(['camera', 'warpDrive', 3, null, 'flywheel', 'camera'])), ['camera', 'flywheel']);
  assert.ok(isRobotFeature('shotTable'));
  assert.ok(!isRobotFeature('ShotTable'));
});

// ---------------------------------------------------------------------------------------------- flywheel by role

test('a mechanism group named like a shooter is a flywheel, under any name', () => {
  for (const g of ['Launcher', 'Flywheel', 'Shooter', 'outtake', 'Cannon', 'Catapult', 'TopShooter']) {
    const f = topicFeatures(topics([[`${g}/Speed`, 'double', { role: 'measured', group: g }]]));
    assert.ok(f.has('flywheel'), g);
    assert.ok(f.has('shooterSpeed'), g);
  }
  // A setpoint alone also makes the group a mechanism group (the tuner then asks for the measurement).
  assert.ok(topicFeatures(topics([['Launcher/Goal', 'double', { role: 'setpoint', group: 'Launcher' }]])).has('flywheel'));
});

test('an arm, a lift, or a group not named like a shooter is never a flywheel (SHOOTER_GROUP_HINT)', () => {
  for (const g of ['Arm', 'Lift', 'Slides', 'Wrist', 'Intake', 'Thing']) {
    const f = topicFeatures(
      topics([
        [`${g}/Pos`, 'double', { role: 'measured', group: g }],
        [`${g}/Goal`, 'double', { role: 'setpoint', group: g }],
      ]),
    );
    assert.ok(!f.has('flywheel'), g);
  }
  // Shooter-like names without a group, or with a role that is not a mechanism's, do not count.
  assert.ok(!topicFeatures(topics([['Launcher/velocity', 'double', { role: 'velocity', group: 'Launcher' }]])).has('flywheel'));
  assert.ok(!topicFeatures(topics([['Launcher/Speed', 'double', { role: 'measured' }]])).has('flywheel'));
  // An arm beside a launcher: the launcher makes the flywheel.
  const both = topicFeatures(
    topics([
      ['Arm/Pos', 'double', { role: 'measured', group: 'Arm' }],
      ['Launcher/Measured', 'double', { role: 'measured', group: 'Launcher' }],
    ]),
  );
  assert.ok(both.has('flywheel'));
});
