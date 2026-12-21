// Tests for src/tuning/drive/profiles/*.ts and targetMap.ts (DRIVE-TUNING-SPEC §3.8, §3.10, §3.12; TEMPLATE-SPEC target
// map entry; item 7 plan P3).  Synthetic sources only.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TARGET_MAPS, PROFILES, profileInfo, rr1Map, pedro3Map, kineticMap, measureMap } from '../../src/tuning/drive/profiles/index.ts';
import {
  targetProblems,
  loadTemplateTargetMap,
  checkValue,
  targetsFor,
  resolveTargets,
  targetTokens,
  toTestValueTarget,
  listWords,
  DRIVE_SHAPES,
  TUNABLE_PROFILES,
  USABLE_PROFILES,
} from '../../src/tuning/drive/targetMap.ts';
import { detectProfile } from '../../src/tuning/drive/detect.ts';

const TEST_KINDS = [
  'IMU', 'DIRECTIONS', 'PUSH_FORWARD', 'PUSH_LATERAL', 'SPIN_OFFSETS', 'OTOS', 'RAMP_FORWARD', 'RAMP_LATERAL', 'RAMP_ANGULAR',
  'VMAX', 'DECEL', 'HEADING_BRAKE', 'HEADING_ID', 'BRAKE', 'TRANSLATIONAL_ID', 'FF_CHECK', 'FEEDBACK', 'ODOMETRY_CHECK',
  'LOCALIZATION', 'VALIDATE', 'PREDICTIVE_BRAKE', 'PIDF_LOOP', 'CENTRIPETAL', 'OCTOQUAD',
];
const byId = (map, id) => {
  const t = map.targets.find((x) => x.id === id);
  assert.ok(t, `missing target ${id}`);
  return t;
};

test('one built-in map per usable profile (Phase 1, Pedro 2.x, and Road Runner 0.5.x), and the picker lists every profile', () => {
  assert.deepEqual(Object.keys(TARGET_MAPS).sort(), [...USABLE_PROFILES].sort());
  for (const [id, map] of Object.entries(TARGET_MAPS)) assert.equal(map.profile, id);
  assert.equal(PROFILES.length, 8);
  assert.equal(profileInfo('rr1').label, 'Road Runner 1.0');
  assert.equal(profileInfo('pedro2').phase, 1, 'Pedro 2.x is built: the picker offers it');
  assert.equal(profileInfo('rr05').phase, 1, 'Road Runner 0.5.x is built: the picker offers it');
  assert.equal(profileInfo('nextftc').phase, 3, 'NextFTC stays in a later phase until its getter names are checked');
  assert.equal(TARGET_MAPS.nextftc, undefined, 'its map is built (profiles/nextftc.ts) but not offered');
  // The starter template is built too (item 9 S16), but its map is the project's own kinetic.template.json.
  assert.equal(profileInfo('template').phase, 1, 'the starter template is built: the picker offers it for a project with its map');
  assert.equal(TARGET_MAPS.template, undefined);
  assert.deepEqual(PROFILES.filter((p) => p.phase === 1).map((p) => p.id).sort(), [...TUNABLE_PROFILES].sort());
});

test('every target passes the P3 validation and the in-app extras are consistent', () => {
  for (const map of Object.values(TARGET_MAPS)) {
    const ids = new Set();
    for (const t of map.targets) {
      assert.deepEqual(targetProblems(t), [], `${map.profile} ${t.id}`);
      assert.ok(!ids.has(t.id), `${map.profile}: duplicate id ${t.id}`);
      ids.add(t.id);
      assert.ok(DRIVE_SHAPES.includes(t.shape), `${t.id}: shape ${t.shape}`);
      for (const k of t.measuredBy ?? []) assert.ok(TEST_KINDS.includes(k), `${t.id}: test ${k}`);
      if (t.valueKind === 'enum') assert.ok(t.enumType && t.enumValues?.length, `${t.id}: enum needs enumType and enumValues`);
      if (t.valueKind === 'class') assert.ok(t.enumValues?.length, `${t.id}: class values`);
      if (t.arg !== undefined) assert.ok(t.call, `${t.id}: arg needs call`);
      if (t.applies === 'deploy') assert.equal(t.runtime, undefined, `${t.id}: source-only values have no live path`);
      if (t.runtime?.kind === 'topic') assert.match(t.runtime.path, /^Auto\/Controller\//);
      assert.ok(t.label, `${t.id}: label`);
    }
  }
});

test('RR 1.0: overlapping localizer names are scoped by class, with the §3.8 applies values', () => {
  assert.notDeepEqual(byId(rr1Map, 'PinpointLocalizer.parYTicks').classChain, byId(rr1Map, 'TwoDeadWheelLocalizer.parYTicks').classChain);
  assert.equal(byId(rr1Map, 'PinpointLocalizer.parYTicks').applies, 'nextInit');
  assert.equal(byId(rr1Map, 'TwoDeadWheelLocalizer.parYTicks').applies, 'immediate');
  assert.equal(byId(rr1Map, 'ThreeDeadWheelLocalizer.par1YTicks').libraryDefault, 1.0);
  assert.equal(byId(rr1Map, 'MecanumDrive.inPerTick').applies, 'nextInit');
  assert.equal(byId(rr1Map, 'MecanumDrive.kS').applies, 'immediate');
  assert.equal(byId(rr1Map, 'MecanumDrive.kA').units, 'V per tick/s²');
  assert.deepEqual(byId(rr1Map, 'MecanumDrive.lateralInPerTick').replaceableDefaults, ['inPerTick']);
  assert.deepEqual(byId(rr1Map, 'MecanumDrive.maxAngVel').replaceableDefaults, ['Math.PI']);
  assert.equal(byId(rr1Map, 'MecanumDrive.maxWheelVel').suggestion, true);
  assert.equal(byId(rr1Map, 'TankDrive.inPerTick').libraryDefault, 0);
  assert.equal(byId(rr1Map, 'MecanumDrive.leftFront.direction').applies, 'deploy');
  assert.equal(byId(rr1Map, 'PinpointLocalizer.initialParDirection').shape, 'constructorAssign');
  assert.equal(byId(rr1Map, 'TuningOpModes.DRIVE_CLASS').shape, 'lineReplace');
  const gains = rr1Map.targets.filter((t) => t.classChain[0] === '{MecanumDrive}' && t.measuredBy?.includes('FEEDBACK'));
  assert.equal(gains.length, 6, 'six mecanum feedback gains');
  const offsets = rr1Map.targets.filter((t) => t.member === 'offset');
  assert.deepEqual(offsets.map((t) => t.arg), [0, 1, 2]);
  assert.ok(offsets.every((t) => t.call === 'SparkFunOTOS.Pose2D'));
});

test('RR 1.0 targetsFor filters by drive and localizer', () => {
  const mec = targetsFor(rr1Map.targets, { drive: 'mecanum', localizer: 'deadWheels3' });
  assert.ok(mec.some((t) => t.id === 'MecanumDrive.lateralInPerTick'));
  assert.ok(mec.some((t) => t.id === 'ThreeDeadWheelLocalizer.par0YTicks'));
  assert.ok(!mec.some((t) => t.id.startsWith('TankDrive.')));
  assert.ok(!mec.some((t) => t.id.startsWith('PinpointLocalizer.')));
  assert.ok(!mec.some((t) => t.id.startsWith('MecanumDrive.DriveLocalizer.')), 'drive-encoder directions only with drive encoders');
  const tank = targetsFor(rr1Map.targets, { drive: 'tank', localizer: 'driveEncoders' });
  assert.ok(tank.some((t) => t.id === 'TankDrive.ramseteZeta'));
  assert.ok(!tank.some((t) => t.id === 'MecanumDrive.axialGain'));
});

test('Pedro 3: ForesightConfig has 12 tuned fields (17 numbers) and the Advanced table', () => {
  const fs = pedro3Map.targets.filter((t) => t.configType === 'ForesightConfig');
  const tuned = fs.filter((t) => t.measuredBy && !t.advanced);
  assert.equal(new Set(tuned.map((t) => t.member)).size, 12);
  assert.equal(tuned.length, 17);
  assert.equal(fs.filter((t) => t.advanced).length, 18);
  assert.ok(pedro3Map.targets.every((t) => t.shape !== 'instanceField'), 'Pedro 3 values are ConfigVars');
  assert.equal(byId(pedro3Map, 'ForesightConfig.naturalForwardDeceleration').applies, 'rebuild');
  assert.equal(byId(pedro3Map, 'ForesightConfig.maxAchievableForwardVelocity').applies, 'immediate');
  const fwd = pedro3Map.targets.filter((t) => t.member === 'forwardTranslational');
  assert.deepEqual(fwd.map((t) => [t.shape, t.arg]), [['piecewiseLocal', 0], ['piecewiseLocal', 1]]);
  const hb = pedro3Map.targets.filter((t) => t.member === 'headingBrakeCoefficients');
  assert.ok(hb.every((t) => t.runtime.kind === 'factory' && t.runtime.path === '{ForesightConfig}.headingBrakeCoefficients' && t.call === 'Vector2D.cartesian'));
  assert.ok(hb.every((t) => toTestValueTarget(t) === null), 'factory values are written to the code only, never sent live one argument at a time');
  assert.ok(pedro3Map.targets.filter((t) => t.configType === 'MecanumConfig' && /Direction$/.test(t.member)).every((t) => t.applies === 'rebuild'));
  assert.equal(byId(pedro3Map, 'TwoWheelConfig.xPodDirection').shape, 'encoderConstant');
  assert.ok(!pedro3Map.targets.some((t) => /Name$/.test(t.member)), 'names are never written');
  assert.ok(pedro3Map.targets.filter((t) => t.configType === 'OctoQuadConfig').every((t) => t.phase === 3));
  assert.equal(targetsFor(pedro3Map.targets, { localizer: 'octoquad' }).filter((t) => t.configType === 'OctoQuadConfig').length, 0, 'Phase 3 hidden in Phase 1');
});

test('Kinetic follower: project-file values with Auto/Controller topics and provenance on robot values', () => {
  const kv = byId(kineticMap, 'controller.feedforward.kV');
  assert.equal(kv.file, 'kinetic.project.json');
  assert.deepEqual(kv.classChain, ['controller', 'feedforward']);
  assert.deepEqual(kv.runtime, { path: 'Auto/Controller/Feedforward/kV', kind: 'topic' });
  assert.deepEqual(byId(kineticMap, 'controller.translation.kP').runtime, { path: 'Auto/Controller/Translation/kP', kind: 'topic' });
  assert.deepEqual(byId(kineticMap, 'controller.rotation.kD').runtime, { path: 'Auto/Controller/Rotation/kD', kind: 'topic' });
  for (const id of ['robot.maxWheelSpeedIn', 'robot.trackWidthIn', 'robot.strafeMultiplier']) {
    const t = byId(kineticMap, id);
    assert.equal(t.applies, 'nextInit');
    assert.equal(t.provenance, true);
  }
  assert.equal(byId(kineticMap, 'setOffsets.x').shape, 'callArgs');
  assert.equal(byId(kineticMap, 'odometryStdDevs.headingRad').advisory, true);
  // Measure only can fill the robot fields and offers the advisory entry.
  assert.deepEqual(measureMap.targets.map((t) => t.id), ['robot.maxWheelSpeedIn', 'robot.trackWidthIn', 'robot.strafeMultiplier', 'odometryStdDevs.xIn', 'odometryStdDevs.yIn', 'odometryStdDevs.headingRad']);
});

test('resolveTargets substitutes anchors from detection; missing classes stay unresolved', () => {
  const r = detectProfile({
    gradle: [{ path: 'build.dependencies.gradle', text: "implementation 'com.acmerobotics.roadrunner:ftc:0.1.25'" }],
    sources: [
      { path: 'TeamCode/src/main/java/org/example/drive/MecanumDrive.java', text: 'package org.example.drive;\npublic final class MecanumDrive {\n  public static class Params { public double inPerTick = 1; }\n  public static Params PARAMS = new Params();\n}\n' },
    ],
  });
  const res = resolveTargets(targetsFor(rr1Map.targets, { drive: 'mecanum', localizer: 'driveEncoders' }), r.anchors);
  const ipt = res.targets.find((t) => t.id === 'MecanumDrive.inPerTick');
  assert.equal(ipt.file, 'TeamCode/src/main/java/org/example/drive/MecanumDrive.java');
  assert.deepEqual(ipt.classChain, ['MecanumDrive', 'Params']);
  assert.deepEqual(ipt.runtime, { path: 'org.example.drive.MecanumDrive.PARAMS.inPerTick', kind: 'nestedField' });
  assert.deepEqual(targetTokens(ipt), []);
  assert.deepEqual(toTestValueTarget(ipt), { id: 'MecanumDrive.inPerTick', path: 'org.example.drive.MecanumDrive.PARAMS.inPerTick', kind: 'nestedField', applies: 'nextInit' });
  assert.ok(res.unresolved.some((u) => u.id === 'TuningOpModes.DRIVE_CLASS' && u.tokens[0] === 'TuningOpModes'));
  assert.equal(toTestValueTarget(byId(rr1Map, 'MecanumDrive.inPerTick')), null, 'unresolved tokens never reach the robot');
});

test('a config object held in a local variable keeps its source write but has no live path', () => {
  const res = resolveTargets([byId(pedro3Map, 'MecanumConfig.frontLeftDirection')], {
    MecanumConfig: { file: 'TeamCode/src/main/java/p/Constants.java', classChain: ['Constants'], runtime: '' },
  });
  assert.equal(res.targets[0].applies, 'deploy');
  assert.equal(res.targets[0].runtime, undefined);
  assert.equal(toTestValueTarget(res.targets[0]), null);
});

test('loadTemplateTargetMap reads a template map and skips bad entries with messages', () => {
  const good = {
    id: 'Drive.kV',
    file: 'TeamCode/src/main/java/org/example/RobotConstants.java',
    classChain: ['RobotConstants', 'Drive'],
    member: 'kV',
    shape: 'staticField',
    units: 'V per in/s',
    applies: 'immediate',
    runtime: { path: 'org.example.RobotConstants$Drive.kV', kind: 'staticField' },
    valid: { min: 0, max: 1 },
  };
  const ok = loadTemplateTargetMap({ targets: [good] });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.map.profile, 'template');
  assert.equal(ok.map.targets.length, 1);
  assert.equal(loadTemplateTargetMap(JSON.stringify([good])).map.targets.length, 1, 'text and top-level array');

  const res = loadTemplateTargetMap([
    good,
    { ...good }, // duplicate
    { ...good, id: 'a', applies: 'soon' },
    { ...good, id: 'b', file: '../outside.java' },
    { ...good, id: 'c', runtime: { path: 'x', kind: 'magic' } },
    { ...good, id: 'd', valid: { min: 2, max: 1 } },
    { ...good, id: 'e', classChain: [] },
    { ...good, id: 'f', replaceableDefaults: [1] },
    { ...good, id: 'g', valid: { sign: 'up' } },
    7,
  ]);
  assert.equal(res.map.targets.length, 1);
  assert.equal(res.errors.length, 9);
  assert.ok(res.errors.every((e) => /^Entry \d+( \([^)]+\))?: .+\.$/.test(e)), res.errors.join('\n'));
  assert.equal(loadTemplateTargetMap('{nope').map, null);
  assert.equal(loadTemplateTargetMap({ version: 1 }).map, null);
});

test('checkValue: finite, sign, range, enums, and booleans', () => {
  const ipt = byId(rr1Map, 'MecanumDrive.inPerTick');
  assert.equal(checkValue(ipt, 0.0029), null);
  assert.equal(checkValue(ipt, 0), 'Inches per tick must be positive.');
  assert.equal(checkValue(ipt, NaN), 'Inches per tick must be a finite number.');
  assert.equal(checkValue(byId(rr1Map, 'MecanumDrive.minProfileAccel'), 10), 'Min profile acceleration must be negative.');
  assert.equal(checkValue(byId(rr1Map, 'MecanumDrive.kS'), 13), 'kS (static) must be at most 12.');
  const logo = byId(rr1Map, 'MecanumDrive.logoFacingDirection');
  assert.equal(checkValue(logo, 'UP'), null);
  assert.equal(checkValue(logo, 'SIDEWAYS'), 'SIDEWAYS is not one of UP, DOWN, FORWARD, BACKWARD, LEFT, or RIGHT.');
  assert.equal(checkValue(byId(pedro3Map, 'MecanumConfig.manualBrakeMode'), 'yes'), 'Manual brake mode must be true or false.');
});

test('listWords uses the Oxford comma', () => {
  assert.equal(listWords([]), '');
  assert.equal(listWords(['a']), 'a');
  assert.equal(listWords(['a', 'b'], 'and'), 'a and b');
  assert.equal(listWords(['a', 'b', 'c'], 'and'), 'a, b, and c');
});

test('loadTemplateTargetMap rejects optional extras of the wrong type (they would break checkValue and targetsFor)', () => {
  const base = { file: 'TeamCode/src/main/java/p/C.java', classChain: ['C'], member: 'x', shape: 'staticField', units: '', applies: 'deploy' };
  const res = loadTemplateTargetMap([
    { ...base, id: 'ok', valueKind: 'enum', enumValues: ['A', 'B'], when: { drive: ['mecanum'] }, measuredBy: ['IMU'], phase: 2 },
    { ...base, id: 'a', enumValues: 'A,B' },
    { ...base, id: 'b', when: { drive: 'mecanum' } },
    { ...base, id: 'c', phase: 4 },
    { ...base, id: 'd', valueKind: 'text' },
    { ...base, id: 'e', measuredBy: 'IMU' },
  ]);
  assert.deepEqual(res.map.targets.map((t) => t.id), ['ok']);
  assert.equal(res.errors.length, 5);
  assert.doesNotThrow(() => targetsFor(res.map.targets, { drive: 'tank', phase: 3 }));
  assert.equal(checkValue(res.map.targets[0], 'C'), 'C is not one of A or B.');
});
