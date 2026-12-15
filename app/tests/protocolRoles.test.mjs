// Unit tests for the role helpers in shared/protocol.ts (API-DESIGN section 13, app cases) and the parity check
// between TOPIC_ROLES and the robot library's KineticRoles.java (every role constant on one side is on the other).
// Other queue items that add roles extend this file.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ROLE_FALLBACK_NAMES,
  TOPIC_ROLES,
  findTopicByRole,
  isTopicRole,
  resolveRoleTopic,
  roleGroups,
  roleMetaOf,
  topicsByRole,
} from '../shared/protocol.ts';

function topics(rows) {
  const out = {};
  for (const [name, meta, writable = false] of rows) out[name] = { name, type: 'double', writable, ...(meta ? { meta } : {}) };
  return out;
}

const T = topics([
  ['Shooter/VelocityTps', { role: 'measured', group: 'Shooter' }],
  ['Aim/Measured', { role: 'measured', group: 'Aim' }],
  ['Aim/M', { role: 'measured', group: 'aim' }, true],
  ['Lift/Height', { role: 'measured', group: 'LIFT' }],
  ['Arm/kP', { role: 'gain', group: 'Arm', gain: 'kP' }, true],
  ['Arm/kPshadow', { role: 'gain', group: 'Arm', gain: 'kP' }, false],
  ['Cam/tx', { role: 'tx', group: 'Cam' }],
  ['Cam2/tx', { role: 'tx', group: 'Cam2' }],
  ['Cam2/valid', { role: 'visionValid', group: 'Cam2' }],
  ['NoGroup/tx', { role: 'tx' }],
  ['Plain/Value', undefined],
]);

test('findTopicByRole: group matching is case-insensitive', () => {
  assert.equal(findTopicByRole(T, 'measured', 'lift'), 'Lift/Height');
  assert.equal(findTopicByRole(T, 'measured', 'SHOOTER'), 'Shooter/VelocityTps');
  assert.equal(findTopicByRole(T, 'measured', 'Elevator'), undefined);
});

test('topicsByRole: read-only before writable, then shorter names, then A-Z; an empty group means any', () => {
  assert.deepEqual(topicsByRole(T, 'measured', 'Aim'), ['Aim/Measured', 'Aim/M']);
  assert.deepEqual(topicsByRole(T, 'measured'), ['Lift/Height', 'Aim/Measured', 'Shooter/VelocityTps', 'Aim/M']);
  assert.deepEqual(topicsByRole(T, 'measured', ''), topicsByRole(T, 'measured'));
  assert.deepEqual(topicsByRole(T, 'tx'), ['Cam/tx', 'Cam2/tx', 'NoGroup/tx']);
});

test('topicsByRole: gains are writable by design, so writable gains come first', () => {
  assert.deepEqual(topicsByRole(T, 'gain', 'Arm'), ['Arm/kP', 'Arm/kPshadow']);
});

test('resolveRoleTopic: the role first, then the fallback names that are published', () => {
  assert.equal(resolveRoleTopic(T, 'tx', 'Cam2'), 'Cam2/tx');
  const legacy = topics([['Limelight/tx', undefined], ['Robot/Battery', undefined], ['Robot/LoopMs', undefined]]);
  assert.equal(resolveRoleTopic(legacy, 'tx'), 'Limelight/tx');
  assert.equal(resolveRoleTopic(legacy, 'batteryVolts'), 'Robot/Battery');
  assert.equal(resolveRoleTopic(legacy, 'loopTime'), 'Robot/LoopMs');
  assert.equal(resolveRoleTopic(legacy, 'ty'), undefined, 'fallback not published');
  assert.equal(resolveRoleTopic({}, 'tx'), undefined);
  // a role with no fallback names
  assert.equal(resolveRoleTopic(legacy, 'gamePiece'), undefined);
});

test('an unknown role string resolves by role and has no fallback', () => {
  const t = topics([['Claw/Holding', { role: 'teamRole', group: 'Claw' }]]);
  assert.equal(findTopicByRole(t, 'teamRole'), 'Claw/Holding');
  assert.equal(resolveRoleTopic(t, 'teamRole', 'claw'), 'Claw/Holding');
  assert.equal(resolveRoleTopic(t, 'otherRole'), undefined);
  assert.deepEqual(roleGroups(t, ['teamRole']), ['Claw']);
  assert.equal(isTopicRole('teamRole'), false);
  assert.equal(isTopicRole('gamePiece'), true);
});

test('roleGroups: distinct groups (case-insensitive, first spelling kept), sorted; topics without a group skipped', () => {
  assert.deepEqual(roleGroups(T, ['measured']), ['Aim', 'LIFT', 'Shooter']);
  assert.deepEqual(roleGroups(T, ['tx', 'visionValid']), ['Cam', 'Cam2']);
  assert.deepEqual(roleGroups(T, ['status']), []);
});

test('roleMetaOf: an empty object when a topic has no meta', () => {
  assert.deepEqual(roleMetaOf(undefined), {});
  assert.deepEqual(roleMetaOf(T['Plain/Value']), {});
  assert.equal(roleMetaOf(T['Cam/tx']).group, 'Cam');
});

test('ROLE_FALLBACK_NAMES: keyed by known roles only; the status and loop time names', () => {
  for (const k of Object.keys(ROLE_FALLBACK_NAMES)) assert.ok(isTopicRole(k), k);
  assert.deepEqual(ROLE_FALLBACK_NAMES.loopTime, ['Robot/LoopMs']);
  assert.deepEqual(ROLE_FALLBACK_NAMES.status, ['Robot/Status']);
  assert.deepEqual(ROLE_FALLBACK_NAMES.statusLevel, ['Robot/StatusLevel']);
});

test('TOPIC_ROLES: no duplicates', () => {
  assert.equal(new Set(TOPIC_ROLES).size, TOPIC_ROLES.length);
});

// ------------------------------------------------ diagnostics (6b T0) and mechanism (7a L1) roles

test('the diagnostics and mechanism roles are known roles', () => {
  for (const r of ['hubWarnings', 'appliedVolts', 'goal', 'mechanismView', 'loopTime']) assert.ok(isTopicRole(r), r);
});

test('resolveRoleTopic and roleGroups: appliedVolts and goal are found per mechanism group', () => {
  const t = topics([
    ['Lift/AppliedVolts', { role: 'appliedVolts', group: 'Lift', units: 'V' }],
    ['Lift/Goal', { role: 'goal', group: 'Lift' }],
    ['Arm/AppliedVolts', { role: 'appliedVolts', group: 'Arm', units: 'V' }],
    ['Arm/kCos', { role: 'gain', group: 'Arm', gain: 'kCos' }, true],
    ['Robot/HubWarnings', { role: 'hubWarnings' }],
  ]);
  assert.equal(resolveRoleTopic(t, 'appliedVolts', 'arm'), 'Arm/AppliedVolts');
  assert.equal(resolveRoleTopic(t, 'goal', 'Lift'), 'Lift/Goal');
  assert.equal(resolveRoleTopic(t, 'goal', 'Arm'), undefined, 'no Arm goal (not profiled)');
  assert.deepEqual(roleGroups(t, ['appliedVolts', 'goal']), ['Arm', 'Lift']);
  assert.equal(resolveRoleTopic(t, 'hubWarnings'), 'Robot/HubWarnings');
  assert.equal(roleMetaOf(t['Arm/kCos']).gain, 'kCos');
});

test('roleMetaOf carries meta.mech from a mechanism Setpoint topic', () => {
  const t = topics([['Lift/Setpoint', { role: 'setpoint', group: 'Lift', mech: { type: 'lift', units: 'in', min: 0, max: 30, len: 32 } }]]);
  const mech = roleMetaOf(t['Lift/Setpoint']).mech;
  assert.equal(mech?.type, 'lift');
  assert.equal(mech?.max, 30);
});

// ------------------------------------------------------------------------------------------------ game counts (7b S10a)

test('the game count roles are known roles; launchCount falls back to Shooter/Shots', () => {
  for (const r of ['heldCount', 'launchCount', 'scoreCount']) assert.ok(isTopicRole(r), r);
  assert.deepEqual(ROLE_FALLBACK_NAMES.launchCount, ['Shooter/Shots']);
  assert.equal(ROLE_FALLBACK_NAMES.heldCount, undefined, 'no older name for heldCount');
  assert.equal(ROLE_FALLBACK_NAMES.scoreCount, undefined, 'no older name for scoreCount');
});

test('resolveRoleTopic: launchCount by role first, then the simulator name; the count meta keys are read', () => {
  const sim = topics([['Shooter/Shots', { group: 'Shooter' }]]);
  assert.equal(resolveRoleTopic(sim, 'launchCount'), 'Shooter/Shots');
  const team = topics([
    ['Shooter/Shots', { group: 'Shooter' }],
    ['Launcher/Count', { role: 'launchCount', group: 'Launcher', element: 'pollen' }],
    ['Intake/Held', { role: 'heldCount', group: 'Intake', element: 'pollen' }],
    ['Score/Tips', { role: 'scoreCount', achievement: 'hiveTip', alliance: 'blue' }],
  ]);
  assert.equal(resolveRoleTopic(team, 'launchCount'), 'Launcher/Count');
  assert.equal(resolveRoleTopic(team, 'heldCount'), 'Intake/Held');
  assert.equal(resolveRoleTopic(sim, 'heldCount'), undefined);
  const m = roleMetaOf(team['Score/Tips']);
  assert.equal(m.achievement, 'hiveTip');
  assert.equal(m.alliance, 'blue');
  assert.equal(roleMetaOf(team['Intake/Held']).element, 'pollen');
});

test('KineticRoles.java has the game count constants and their meta keys', () => {
  const java = readFileSync(new URL('../../robot/src/com/kinetic/KineticRoles.java', import.meta.url), 'utf8');
  const constant = (name) => java.match(new RegExp(`public\\s+static\\s+final\\s+String\\s+${name}\\s*=\\s*"([^"]*)"`))?.[1];
  assert.equal(constant('HELD_COUNT'), 'heldCount');
  assert.equal(constant('LAUNCH_COUNT'), 'launchCount');
  assert.equal(constant('SCORE_COUNT'), 'scoreCount');
  assert.equal(constant('META_ACHIEVEMENT'), 'achievement');
  assert.equal(constant('META_ELEMENT'), 'element');
});

// ------------------------------------------------------------------------- Phase 2 roles (10 S0; 7c S4, S5, and S20)

const PHASE2_ROLES = {
  TARGET_POSE: 'targetPose',
  POSE_ERROR: 'poseError',
  FIELD_OVERLAY: 'fieldOverlay',
  COMMANDS_RUNNING: 'commandsRunning',
  COMMAND_EVENT: 'commandEvent',
  VISION_STDDEVS: 'visionStdDevs',
  VISION_CAPTURE_AGE: 'visionCaptureAge',
  PIPELINE_INDEX: 'pipelineIndex',
  VISION_POSE_ALT: 'visionPoseAlt',
  FUSED_POSE: 'fusedPose',
  VISION_DECISION: 'visionDecision',
};

test('the eleven Phase 2 roles are in TOPIC_ROLES and in KineticRoles.java, with the same values and Javadoc', () => {
  const java = readFileSync(new URL('../../robot/src/com/kinetic/KineticRoles.java', import.meta.url), 'utf8');
  for (const [name, value] of Object.entries(PHASE2_ROLES)) {
    assert.ok(isTopicRole(value), `'${value}' is not in TOPIC_ROLES`);
    const decl = new RegExp(`public\\s+static\\s+final\\s+String\\s+${name}\\s*=\\s*"([^"]*)"`);
    assert.equal(java.match(decl)?.[1], value, `KineticRoles.${name}`);
    // the line before the constant closes a Javadoc comment
    const documented = new RegExp(`\\*/\\s*public\\s+static\\s+final\\s+String\\s+${name}\\s*=`);
    assert.ok(documented.test(java), `KineticRoles.${name} has Javadoc`);
  }
});

test('Phase 2 fallback names: only fusedPose has one (Field/Fused)', () => {
  assert.deepEqual(ROLE_FALLBACK_NAMES.fusedPose, ['Field/Fused']);
  for (const value of Object.values(PHASE2_ROLES)) {
    if (value !== 'fusedPose') assert.equal(ROLE_FALLBACK_NAMES[value], undefined, `${value} has no older name`);
  }
});

test('resolveRoleTopic: fusedPose by role, then Field/Fused; the vision details resolve per camera group', () => {
  assert.equal(resolveRoleTopic(topics([['Field/Fused', undefined]]), 'fusedPose'), 'Field/Fused');
  const t = topics([
    ['Field/Fused', undefined],
    ['Field/Estimator', { role: 'fusedPose', group: 'Estimator', frame: 'pedro' }],
    ['Estimator/decision', { role: 'visionDecision', group: 'Estimator' }],
    ['Limelight/captureAgeMs', { role: 'visionCaptureAge', group: 'Limelight', units: 'ms' }],
    ['Limelight/stdDevs', { role: 'visionStdDevs', group: 'Limelight' }],
    ['Limelight/pipeline', { role: 'pipelineIndex', group: 'Limelight' }],
    ['Field/Limelight MT1', { role: 'visionPoseAlt', group: 'Limelight' }],
    ['Webcam/captureAgeMs', { role: 'visionCaptureAge', group: 'Webcam', units: 'ms' }],
    ['Field/Dash/Overlay', { role: 'fieldOverlay', group: 'Dash' }],
    ['Commands/Running', { role: 'commandsRunning' }],
    ['Commands/Event', { role: 'commandEvent' }],
    ['RR/Error', { role: 'poseError', group: 'RR' }],
    ['Field/RR/Target', { role: 'targetPose', group: 'RR' }],
  ]);
  assert.equal(resolveRoleTopic(t, 'fusedPose'), 'Field/Estimator', 'the role wins over the fallback name');
  assert.equal(resolveRoleTopic(t, 'visionDecision', 'estimator'), 'Estimator/decision');
  assert.equal(resolveRoleTopic(t, 'visionCaptureAge', 'Webcam'), 'Webcam/captureAgeMs');
  assert.equal(resolveRoleTopic(t, 'visionCaptureAge', 'Limelight'), 'Limelight/captureAgeMs');
  assert.equal(resolveRoleTopic(t, 'visionStdDevs', 'Limelight'), 'Limelight/stdDevs');
  assert.equal(resolveRoleTopic(t, 'pipelineIndex', 'Limelight'), 'Limelight/pipeline');
  assert.equal(resolveRoleTopic(t, 'visionPoseAlt', 'Limelight'), 'Field/Limelight MT1');
  assert.equal(resolveRoleTopic(t, 'visionCaptureAge', 'Arm'), undefined);
  assert.deepEqual(roleGroups(t, ['visionCaptureAge']), ['Limelight', 'Webcam']);
  assert.equal(resolveRoleTopic(t, 'fieldOverlay', 'dash'), 'Field/Dash/Overlay');
  assert.equal(resolveRoleTopic(t, 'commandsRunning'), 'Commands/Running');
  assert.equal(resolveRoleTopic(t, 'commandEvent'), 'Commands/Event');
  assert.equal(resolveRoleTopic(t, 'poseError', 'RR'), 'RR/Error');
  assert.equal(resolveRoleTopic(t, 'targetPose', 'RR'), 'Field/RR/Target');
});

// ------------------------------------------------------------------------------------- cameraPose (CF-1; K12-25, QB-G5)

test('cameraPose is in TOPIC_ROLES and KineticRoles.CAMERA_POSE (with Javadoc), and has no older name', () => {
  const java = readFileSync(new URL('../../robot/src/com/kinetic/KineticRoles.java', import.meta.url), 'utf8');
  assert.ok(isTopicRole('cameraPose'));
  assert.match(java, /\*\/\s*public\s+static\s+final\s+String\s+CAMERA_POSE\s*=\s*"cameraPose"\s*;/);
  assert.equal(ROLE_FALLBACK_NAMES.cameraPose, undefined);
});

// ------------------------------------------------------------------------------------------------ Java parity

test('TOPIC_ROLES and KineticRoles.java list the same roles', () => {
  const java = readFileSync(new URL('../../robot/src/com/kinetic/KineticRoles.java', import.meta.url), 'utf8');
  const javaRoles = new Map();
  for (const m of java.matchAll(/public\s+static\s+final\s+String\s+([A-Z0-9_]+)\s*=\s*"([^"]*)"\s*;/g)) {
    if (!m[1].startsWith('META_')) javaRoles.set(m[2], m[1]);
  }
  assert.ok(javaRoles.size > 30, `parsed ${javaRoles.size} role constants`);
  for (const [value, name] of javaRoles) assert.ok(TOPIC_ROLES.includes(value), `KineticRoles.${name} = "${value}" is not in TOPIC_ROLES`);
  for (const role of TOPIC_ROLES) assert.ok(javaRoles.has(role), `TOPIC_ROLES '${role}' has no KineticRoles constant`);
});
