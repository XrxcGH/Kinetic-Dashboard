// The kinetic.template.json target-map schema stays language and file agnostic (FRC plan P15; TEMPLATE-SPEC "Target map
// entry"): entries whose file is not under TeamCode, not Java, or not code at all validate and resolve exactly like the
// FTC ones, while the project-boundary rule still holds.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkValue, loadTemplateTargetMap, resolveTargets, targetProblems, toTestValueTarget } from '../../src/tuning/drive/targetMap.ts';

const entry = (over) => ({
  id: 'Drive.kV',
  file: 'TeamCode/src/main/java/org/example/RobotConstants.java',
  classChain: ['RobotConstants', 'Drive'],
  member: 'kV',
  shape: 'staticField',
  units: 'V per m/s',
  applies: 'immediate',
  ...over,
});

const NON_TEAMCODE = [
  entry({ id: 'wpilib.kV', file: 'src/main/java/frc/robot/Constants.java', classChain: ['Constants', 'DriveConstants'], runtime: { path: 'frc.robot.Constants$DriveConstants.kV', kind: 'staticField' } }),
  entry({ id: 'kotlin.kP', file: 'src/main/kotlin/frc/robot/Tuning.kt', classChain: ['Tuning'], member: 'kP', applies: 'deploy' }),
  entry({ id: 'cpp.kS', file: 'src/main/include/Constants.h', classChain: ['constants', 'drive'], member: 'kS', shape: 'constexprValue', applies: 'deploy' }),
  entry({ id: 'json.maxSpeed', file: 'src/main/deploy/kinetic/robot.json', classChain: ['drive'], member: 'maxSpeed', shape: 'jsonValue', units: 'm/s', applies: 'rebuild' }),
  entry({ id: 'root.trackWidth', file: 'Constants.java', classChain: ['Constants'], member: 'TRACK_WIDTH', units: 'm', applies: 'deploy' }),
];

test('entries outside TeamCode, in other languages, or in data files validate with no problems', () => {
  for (const t of NON_TEAMCODE) assert.deepEqual(targetProblems(t), [], t.id);
  const res = loadTemplateTargetMap({ format: 'kinetic.template/1', targets: NON_TEAMCODE });
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.map.targets.map((t) => t.id), NON_TEAMCODE.map((t) => t.id));
});

test('the project boundary holds for every layout: absolute, drive-letter, and parent paths are refused', () => {
  for (const file of ['/home/me/robot/Constants.java', 'C:/robot/src/main/java/frc/robot/Constants.java', 'src/../../outside/Constants.java', '\\\\host\\share\\C.java']) {
    assert.deepEqual(targetProblems(entry({ file })), ['file must be a path inside the project.'], file);
  }
});

test('a WPILib entry resolves anchors and becomes a live target like an FTC one', () => {
  const t = entry({
    id: 'wpilib.kA',
    file: '{DriveConstants}',
    classChain: ['{DriveConstants}'],
    member: 'kA',
    runtime: { path: '{DriveConstants}.kA', kind: 'staticField' },
    valid: { min: 0 },
  });
  const anchors = { DriveConstants: { file: 'src/main/java/frc/robot/Constants.java', classChain: ['Constants', 'DriveConstants'], runtime: 'frc.robot.Constants$DriveConstants' } };
  const { targets, unresolved } = resolveTargets([t], anchors);
  assert.deepEqual(unresolved, []);
  assert.equal(targets[0].file, 'src/main/java/frc/robot/Constants.java');
  assert.deepEqual(targets[0].classChain, ['Constants', 'DriveConstants']);
  assert.deepEqual(toTestValueTarget(targets[0]), { id: 'wpilib.kA', path: 'frc.robot.Constants$DriveConstants.kA', kind: 'staticField', applies: 'immediate', valid: { min: 0 } });
  assert.equal(checkValue(targets[0], -1), 'kA must be at least 0.');
});
