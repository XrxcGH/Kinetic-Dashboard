// Unit tests for electron/lib/javaPatterns.ts, the writer pattern library of Drive Tuning and Mechanisms
// (DRIVE-TUNING-SPEC §5.6 and §8 "Writers").  Synthetic fixtures only
// (tests/fixtures/java/*.java, shaped like the public Road Runner and Pedro Pathing quickstarts, with no team's code).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkTargetEdits } from '../electron/lib/javaPatternShapes.ts';
import { KINETIC_COMMENT } from '../electron/lib/javaPatternPlan.ts';
import { applyTargetEdits } from '../electron/lib/javaPatterns.ts';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'java');
const read = (name) => fs.readFileSync(path.join(FIX, name), 'utf8').replace(/\r\n/g, '\n');
const crlf = (s) => s.replace(/\n/g, '\r\n');

const RR = read('MecanumDrive.java');
const LOC = read('Localizers.java');
const RR05 = read('DriveConstants.java');
const PEDRO = read('Constants.java');
const POSE = read('PoseSources.java');

const field = (chain, member, value, extra = {}) => ({ file: 'F.java', classChain: chain, member, shape: { kind: 'instanceField' }, value, ...extra });
const cfg = (member, shape, value, extra = {}) => ({ file: 'F.java', classChain: ['Constants'], member, shape, value, ...extra });
const run = (src, edits) => applyTargetEdits(src, 'F.java', edits);
const one = (src, edit) => {
  const r = run(src, [edit]);
  return { text: r.text, res: r.results[0] };
};

/** The new text must be the old text with exactly `from` replaced by `to` (once): only the value tokens changed. */
function onlyChanged(before, after, from, to) {
  assert.equal(before.split(from).length - 1, 1, `"${from}" occurs once in the fixture`);
  assert.equal(after, before.replace(from, to));
}

// ------------------------------------------------------------------------------------------------ fields

test('instance field in a nested Params class: only the literal changes, the trailing comment stays', () => {
  const { text, res } = one(RR, field(['MecanumDrive', 'Params'], 'inPerTick', 0.0021));
  assert.equal(res.status, 'ok');
  assert.equal(res.ok, true);
  assert.equal(res.current, '1');
  assert.equal(res.line, 17);
  assert.equal(res.className, 'MecanumDrive$Params');
  assert.equal(res.field, 'inPerTick');
  onlyChanged(RR, text, 'public double inPerTick = 1; // measured', 'public double inPerTick = 0.0021; // measured');
  assert.equal(res.after, '        public double inPerTick = 0.0021; // measured with a tape');
});

test('static field, static final (source only), float and int types keep their spelling', () => {
  let r = one(RR05, { ...field(['DriveConstants'], 'kA', 0.003), shape: { kind: 'staticField' } });
  assert.equal(r.res.status, 'ok');
  onlyChanged(RR05, r.text, '\tpublic static double kA = 0;', '\tpublic static double kA = 0.003;');
  r = one(RR05, { ...field(['DriveConstants'], 'TICKS_PER_REV', 384.5), shape: { kind: 'staticField' } });
  onlyChanged(RR05, r.text, 'TICKS_PER_REV = 537.7', 'TICKS_PER_REV = 384.5');
  r = one(RR05, { ...field(['DriveConstants'], 'GAIN_F', 0.25), shape: { kind: 'staticField' } });
  onlyChanged(RR05, r.text, 'GAIN_F = 0.5f', 'GAIN_F = 0.25f');
  r = one(RR05, { ...field(['DriveConstants'], 'TRIALS', 5), shape: { kind: 'staticField' } });
  onlyChanged(RR05, r.text, 'TRIALS = 3', 'TRIALS = 5');
  // a whole-number field refuses a fraction (no write, the reason in words)
  r = one(RR05, { ...field(['DriveConstants'], 'TRIALS', 5.5), shape: { kind: 'staticField' } });
  assert.equal(r.res.status, 'manual');
  assert.match(r.res.error, /not a whole number/);
  assert.equal(r.text, RR05);
});

test('tabs are kept, and the static/instance kind must match', () => {
  const r = one(RR05, { ...field(['DriveConstants'], 'kStatic', 0.06), shape: { kind: 'staticField' } });
  assert.equal(r.res.after, '\tpublic static double kStatic = 0.06;');
  const notStatic = one(RR05, { ...field(['DriveConstants'], 'notStatic', 1), shape: { kind: 'staticField' } });
  assert.equal(notStatic.res.status, 'missing');
  assert.match(notStatic.res.error, /not static/);
  const isStatic = one(RR05, field(['DriveConstants'], 'kA', 1));
  assert.equal(isStatic.res.status, 'missing');
  assert.match(isStatic.res.error, /is static/);
});

test('overlapping names in two classes of one file: the class chain picks the one', () => {
  const r = one(LOC, field(['Localizers', 'ThreeDeadWheel', 'Params'], 'perpXTicks', -1234.5));
  assert.equal(r.res.status, 'ok');
  const lines = r.text.split('\n');
  assert.equal(lines.filter((l) => l.includes('perpXTicks = -1234.5;')).length, 1);
  assert.ok(lines[lines.findIndex((l) => l.includes('-1234.5')) - 2].includes('par0YTicks'), 'the ThreeDeadWheel copy changed');
  assert.ok(r.text.includes('public double perpXTicks = 0.0; // x position'), 'the TwoDeadWheel copy is untouched');
  const missing = one(LOC, field(['Localizers', 'TwoDeadWheel', 'Params'], 'par0YTicks', 1));
  assert.equal(missing.res.status, 'missing');
  assert.match(missing.res.error, /No field par0YTicks in class Localizers\.TwoDeadWheel\.Params/);
  assert.equal(one(LOC, field(['Nope'], 'x', 1)).res.status, 'missing');
});

test('replaceable default vs other expression vs reference', () => {
  // listed default: replaced, with a warning
  let r = one(RR, field(['MecanumDrive', 'Params'], 'lateralInPerTick', 0.0019, { replaceableDefaults: ['inPerTick'] }));
  assert.equal(r.res.status, 'ok');
  assert.match(r.res.warning, /replaced the default inPerTick/);
  onlyChanged(RR, r.text, 'lateralInPerTick = inPerTick;', 'lateralInPerTick = 0.0019;');
  r = one(RR, field(['MecanumDrive', 'Params'], 'maxAngVel', 3, { replaceableDefaults: [' Math . PI '] }));
  assert.equal(r.res.status, 'ok');
  onlyChanged(RR, r.text, 'maxAngVel = Math.PI;', 'maxAngVel = 3.0;');
  // not listed: a reference is never written
  r = one(RR, field(['MecanumDrive', 'Params'], 'lateralInPerTick', 0.0019));
  assert.equal(r.res.status, 'reference');
  assert.equal(r.res.ok, false);
  assert.equal(r.text, RR);
  r = one(RR, field(['MecanumDrive', 'Params'], 'headingGain', 2));
  assert.equal(r.res.status, 'reference');
  assert.equal(r.res.current, 'SharedGains.HEADING');
  // any other expression: manual, with the exact text to type
  r = one(RR, field(['MecanumDrive', 'Params'], 'maxWheelVel', 55));
  assert.equal(r.res.status, 'manual');
  assert.match(r.res.error, /computes this \(48\.0 \/ 2000 \* 2500\)/);
  assert.equal(r.res.manualText, 'public double maxWheelVel = 55.0;');
  assert.equal(r.text, RR);
  r = one(RR05, { ...field(['DriveConstants'], 'kV', 0.017), shape: { kind: 'staticField' } });
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.manualText, 'public static double kV = 0.017;');
});

test('enum-typed field keeps its qualifier and its line break', () => {
  const r = one(RR, field(['MecanumDrive', 'Params'], 'logoFacingDirection', 'LEFT'));
  assert.equal(r.res.status, 'ok');
  onlyChanged(RR, r.text, 'LogoFacingDirection.UP;', 'LogoFacingDirection.LEFT;');
  assert.equal(r.res.line, 14);
});

// ------------------------------------------------------------------------------------------------ calls and ConfigVars

test('constructor arguments and static factory arguments', () => {
  let r = one(RR05, { ...field(['DriveConstants'], 'TRANSLATIONAL_PID', 9.5), shape: { kind: 'constructorArgs', site: { at: 'field', static: true }, path: [{ call: 'new PIDCoefficients', index: 0 }] } });
  onlyChanged(RR05, r.text, 'new PIDCoefficients(8, 0, 0)', 'new PIDCoefficients(9.5, 0, 0)');
  r = one(PEDRO, cfg('offset', { kind: 'constructorArgs', site: { at: 'configVar', configType: 'OTOSConfig' }, path: [{ call: 'new Pose', index: 1 }] }, -1.25));
  onlyChanged(PEDRO, r.text, 'new Pose(0.5, -1.0)', 'new Pose(0.5, -1.25)');
  r = one(PEDRO, cfg('ticksPerUnit', { kind: 'factoryArgs', site: { at: 'configVar' }, path: [{ call: 'OptionalDouble.of', index: 0 }] }, 20.1));
  onlyChanged(PEDRO, r.text, 'OptionalDouble.of(19.89)', 'OptionalDouble.of(20.1)');
  r = one(PEDRO, cfg('headingBrakeCoefficients', { kind: 'factoryArgs', site: { at: 'configVar' }, path: [{ call: 'Vector2D.cartesian', index: 1 }] }, 0.003));
  onlyChanged(PEDRO, r.text, 'Vector2D.cartesian(0.01, 0.002)', 'Vector2D.cartesian(0.01, 0.003)');
  r = one(PEDRO, cfg('linearBrakeCoefficients', { kind: 'factoryArgs', site: { at: 'configVar' }, path: [{ call: 'Matrix.diag', index: 0 }] }, 0.15));
  onlyChanged(PEDRO, r.text, 'Matrix.diag(0.1, 0.12)', 'Matrix.diag(0.15, 0.12)');
  r = one(PEDRO, cfg('coast', { kind: 'factoryArgs', site: { at: 'configVar' }, path: [{ call: 'proportionalFeedforward', index: 0 }] }, 0.0125));
  onlyChanged(PEDRO, r.text, 'proportionalFeedforward(0.012)', 'proportionalFeedforward(0.0125)');
  // nested constructors across a line break: the IMU orientation
  r = one(PEDRO, cfg('imu', { kind: 'enumConstant', site: { at: 'configVar' }, enumType: 'RevHubOrientationOnRobot.UsbFacingDirection', path: [{ call: 'new RevHubIMU', index: 0 }, { call: 'new RevHubOrientationOnRobot', index: 1 }] }, 'UP'));
  assert.equal(r.res.status, 'ok');
  onlyChanged(PEDRO, r.text, 'UsbFacingDirection.FORWARD)))', 'UsbFacingDirection.UP)))');
  // the wrong call is "manual", with what the code has
  r = one(PEDRO, cfg('coast', { kind: 'factoryArgs', site: { at: 'configVar' }, path: [{ call: 'Controller.proportional', index: 0 }] }, 1));
  assert.equal(r.res.status, 'manual');
  assert.match(r.res.error, /Expected Controller\.proportional\(\.\.\.\)/);
});

test('ConfigVar set: bound by the config type, never by the receiver name', () => {
  let r = one(PEDRO, cfg('xPodOffset', { kind: 'configVar', configType: 'PinpointConfig' }, -3.75));
  onlyChanged(PEDRO, r.text, 'p.xPodOffset.set(-3.5)', 'p.xPodOffset.set(-3.75)');
  // a typed lambda parameter `(TwoWheelConfig w) ->`
  r = one(PEDRO, cfg('xPodOffset', { kind: 'configVar', configType: 'TwoWheelConfig' }, 2.5));
  onlyChanged(PEDRO, r.text, 'w.xPodOffset.set(2.0)', 'w.xPodOffset.set(2.5)');
  // the same member on two config types and no type given: Kinetic does not guess
  r = one(PEDRO, cfg('xPodOffset', { kind: 'configVar' }, 1));
  assert.equal(r.res.status, 'manual');
  assert.match(r.res.error, /set 2 times/);
  // a local variable of the type (`OTOSConfig cfg = ...; cfg.angularScalar.set(...)`)
  r = one(PEDRO, cfg('angularScalar', { kind: 'configVar', configType: 'OTOSConfig' }, 1.01));
  onlyChanged(PEDRO, r.text, 'cfg.angularScalar.set(0.99)', 'cfg.angularScalar.set(1.01)');
  // a type that does not set it
  r = one(PEDRO, cfg('linearScalar', { kind: 'configVar', configType: 'PinpointConfig' }, 1));
  assert.equal(r.res.status, 'missing');
  // a name that references another constant is never written
  r = one(PEDRO, cfg('leftFrontMotorName', { kind: 'configVar', configType: 'MecanumConfig' }, 'lf'));
  assert.equal(r.res.status, 'reference');
  assert.equal(r.text, PEDRO);
  // an expression is manual
  r = one(PEDRO, cfg('naturalForwardDeceleration', { kind: 'configVar' }, 30));
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.manualText, 'f.naturalForwardDeceleration.set(30.0);');
});

test('enum constants and Encoder.FORWARD / REVERSE (qualified and statically imported)', () => {
  let r = one(PEDRO, cfg('leftFrontMotorDirection', { kind: 'enumConstant', site: { at: 'configVar', configType: 'MecanumConfig' }, enumType: 'DcMotorSimple.Direction' }, 'FORWARD'));
  onlyChanged(PEDRO, r.text, 'leftFrontMotorDirection.set(DcMotorSimple.Direction.REVERSE)', 'leftFrontMotorDirection.set(DcMotorSimple.Direction.FORWARD)');
  r = one(PEDRO, cfg('podType', { kind: 'enumConstant', site: { at: 'configVar' }, enumType: 'GoBildaPinpointDriver.GoBildaOdometryPods' }, 'goBILDA_SWINGARM_POD'));
  onlyChanged(PEDRO, r.text, 'GoBildaOdometryPods.goBILDA_4_BAR_POD', 'GoBildaOdometryPods.goBILDA_SWINGARM_POD');
  r = one(PEDRO, cfg('xPodDirection', { kind: 'encoderConstant', site: { at: 'configVar', configType: 'TwoWheelConfig' } }, -1));
  onlyChanged(PEDRO, r.text, 'w.xPodDirection.set(Encoder.FORWARD)', 'w.xPodDirection.set(Encoder.REVERSE)');
  r = one(PEDRO, cfg('yPodDirection', { kind: 'encoderConstant', site: { at: 'configVar', configType: 'TwoWheelConfig' } }, 'FORWARD'));
  onlyChanged(PEDRO, r.text, 'w.yPodDirection.set(REVERSE)', 'w.yPodDirection.set(FORWARD)');
  // an enum of another type in that place is a reference
  r = one(PEDRO, cfg('leftFrontMotorDirection', { kind: 'enumConstant', site: { at: 'configVar' }, enumType: 'GoBildaPinpointDriver.EncoderDirection' }, 'FORWARD'));
  assert.equal(r.res.status, 'reference');
  // call arguments: setEncoderDirections(<par>, <perp>)
  r = one(POSE, { file: 'F.java', classChain: ['PoseSources'], member: 'setEncoderDirections', shape: { kind: 'enumConstant', site: { at: 'call', index: 1 }, enumType: 'GoBildaPinpointDriver.EncoderDirection' }, value: 'FORWARD' });
  onlyChanged(POSE, r.text, 'EncoderDirection.FORWARD, GoBildaPinpointDriver.EncoderDirection.REVERSE)', 'EncoderDirection.FORWARD, GoBildaPinpointDriver.EncoderDirection.FORWARD)');
});

test('local-variable indirection: Controller.piecewise(<var>).put(<threshold>, <var>)', () => {
  const pw = (member, role, value) => cfg(member, { kind: 'piecewiseLocal', site: { at: 'configVar', configType: 'ForesightConfig' }, role }, value);
  let r = run(PEDRO, [pw('forwardTranslational', 'secondary', 0.11), pw('forwardTranslational', 'primary', 0.33)]);
  assert.deepEqual(r.results.map((x) => x.status), ['ok', 'ok']);
  assert.equal(r.results[0].after, '        Controller secondary = Controller.proportional(0.11);');
  assert.equal(r.results[1].after, '        Controller primary = Controller.proportional(0.33);');
  assert.equal(r.text, PEDRO.replace('proportional(0.1);', 'proportional(0.11);').replace('proportional(0.3);', 'proportional(0.33);'));
  assert.ok(r.text.includes('Controller.piecewise(secondary).put(2.5, primary)'), 'the call itself is untouched');
  // inline operands and the threshold
  r = run(PEDRO, [pw('strafeTranslational', 'primary', 0.25), pw('strafeTranslational', 'threshold', 3), pw('strafeTranslational', 'secondary', 0.06)]);
  assert.deepEqual(r.results.map((x) => x.status), ['ok', 'ok', 'ok']);
  onlyChanged(PEDRO, r.text, 'piecewise(Controller.proportional(0.05)).put(2.5, Controller.proportional(0.2))', 'piecewise(Controller.proportional(0.06)).put(3.0, Controller.proportional(0.25))');
  // not a piecewise call
  r = run(PEDRO, [pw('coast', 'primary', 1)]);
  assert.equal(r.results[0].status, 'manual');
});

test('setDirection: edit an active statement, uncomment the example, or insert after the hardwareMap line', () => {
  const dir = (member, value, extra = {}) => ({ file: 'F.java', classChain: ['MecanumDrive'], member, shape: { kind: 'setDirection' }, value, ...extra });
  const r = run(RR, [dir('leftFront', 'REVERSE'), dir('rightFront', 'REVERSE'), dir('leftBack', 'FORWARD'), dir('rightBack', 'FORWARD')]);
  assert.deepEqual(r.results.map((x) => x.status), ['ok', 'ok', 'ok', 'unchanged']);
  assert.match(r.results[0].warning, /uncommented/);
  assert.match(r.results[1].warning, /added a statement/);
  const expected = RR.replace('        //   leftFront.setDirection(DcMotorSimple.Direction.REVERSE);', '        leftFront.setDirection(DcMotorSimple.Direction.REVERSE);')
    .replace('        rightFront = hardwareMap.get(DcMotorEx.class, "rightFront");\n', '        rightFront = hardwareMap.get(DcMotorEx.class, "rightFront");\n        rightFront.setDirection(DcMotorSimple.Direction.REVERSE);\n')
    .replace('        leftBack.setDirection(DcMotorSimple.Direction.REVERSE);', '        leftBack.setDirection(DcMotorSimple.Direction.FORWARD);');
  assert.equal(r.text, expected);
  assert.equal(r.results[1].after, '        rightFront = hardwareMap.get(DcMotorEx.class, "rightFront");\n        rightFront.setDirection(DcMotorSimple.Direction.REVERSE);');
  // a second run changes nothing
  const again = run(r.text, [dir('leftFront', 'REVERSE'), dir('rightFront', 'REVERSE'), dir('leftBack', 'FORWARD'), dir('rightBack', 'FORWARD')]);
  assert.deepEqual(again.results.map((x) => x.status), ['unchanged', 'unchanged', 'unchanged', 'unchanged']);
  assert.equal(again.text, r.text);
  // no constructor of that name
  assert.equal(one(RR, dir('leftFront', 'REVERSE', { shape: { kind: 'setDirection', method: 'init' } })).res.status, 'missing');
});

test('constructor assignment, line replace, and call arguments in team code', () => {
  let r = one(POSE, { file: 'F.java', classChain: ['PoseSources'], member: 'initialParDirection', shape: { kind: 'constructorAssignment', enumType: 'GoBildaPinpointDriver.EncoderDirection' }, value: 'REVERSE' });
  onlyChanged(POSE, r.text, 'initialParDirection = GoBildaPinpointDriver.EncoderDirection.FORWARD;', 'initialParDirection = GoBildaPinpointDriver.EncoderDirection.REVERSE;');
  r = one(POSE, { file: 'F.java', classChain: ['PoseSources'], member: 'scale', shape: { kind: 'constructorAssignment' }, value: 2 });
  onlyChanged(POSE, r.text, 'this.scale = 1.5;', 'this.scale = 2.0;');
  r = one(RR, { file: 'F.java', classChain: ['MecanumDrive'], member: 'localizer', shape: { kind: 'lineReplace', site: { at: 'assignment' } }, value: 'new PinpointLocalizer(hardwareMap, PARAMS.inPerTick, pose)' });
  onlyChanged(RR, r.text, 'localizer = new DriveLocalizer(pose);', 'localizer = new PinpointLocalizer(hardwareMap, PARAMS.inPerTick, pose);');
  r = one(RR05, { file: 'F.java', classChain: ['DriveConstants'], member: 'DRIVE_CLASS', shape: { kind: 'lineReplace', site: { at: 'field' } }, value: 'TankDrive.class' });
  onlyChanged(RR05, r.text, 'DRIVE_CLASS = MecanumDrive.class;', 'DRIVE_CLASS = TankDrive.class;');
  // the code must be one expression
  assert.equal(one(RR05, { file: 'F.java', classChain: ['DriveConstants'], member: 'DRIVE_CLASS', shape: { kind: 'lineReplace', site: { at: 'field' } }, value: 'A.class; evil()' }).res.status, 'manual');
  r = one(POSE, { file: 'F.java', classChain: ['PoseSources'], member: 'setOffsets', shape: { kind: 'callArgs', index: 1 }, value: -170 });
  onlyChanged(POSE, r.text, 'setOffsets(-84.0, -168.0,', 'setOffsets(-84.0, -170.0,');
  // the declaration `public void setLinearScalar(double s)` is not a call
  r = one(POSE, { file: 'F.java', classChain: ['PoseSources'], member: 'setLinearScalar', shape: { kind: 'callArgs', index: 0 }, value: 1.02 });
  onlyChanged(POSE, r.text, 'otos.setLinearScalar(1.0);', 'otos.setLinearScalar(1.02);');
  r = one(POSE, { file: 'F.java', classChain: ['PoseSources'], member: 'setOffsets', shape: { kind: 'callArgs', index: 5 }, value: 1 });
  assert.equal(r.res.status, 'missing');
});

test('builder calls are manual until they are verified; a missing getter-then-set call is manual with the text to type', () => {
  let r = one(PEDRO, { file: 'F.java', classChain: ['Constants'], member: 'xVelocity', shape: { kind: 'builderCall', builder: 'MecanumConstants' }, value: 61.5 });
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.manualText, '.xVelocity(61.5)');
  r = one(PEDRO, { file: 'F.java', classChain: ['Constants'], member: 'maxPower', shape: { kind: 'getterSet', getter: 'getMaxPower' }, value: 0.8 });
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.manualText, 'getMaxPower().set(0.8);');
  assert.equal(r.text, PEDRO);
});

// ------------------------------------------------------------------------------------------------ getter then set (NextFTC)

const NEXT = `package org.example.robot;

public class DriveConfig {
    public static NextMecanumConfig build() {
        NextMecanumConfig config = new NextMecanumConfig();
        config.getFrontLeftPort().set(0); // wired to port 0
        config.getFrontLeftDirection().set(DcMotorSimple.Direction.REVERSE);
        config.getBackLeftDirection().set(Direction.FORWARD);
        config.getFrontRightDirection().set(RIGHT_DIRECTION);
        config.getFrontRightPort().set(FIRST_PORT + 1);
        // config.getBackRightPort().set(7);
        config.getBackRightPort().set(3);
        return config;
    }
    public static final DcMotorSimple.Direction RIGHT_DIRECTION = DcMotorSimple.Direction.FORWARD;
    public static final int FIRST_PORT = 0;
}
`;
const gs = (getter, value, extra = {}) => ({ file: 'F.java', classChain: ['DriveConfig'], member: getter.replace(/^get(.)/, (_m, c) => c.toLowerCase()), shape: { kind: 'getterSet', getter, ...extra }, value });
const DIR = { enumType: 'DcMotorSimple.Direction' };

test('getter then set: only the argument of the one call changes, with the code\'s number style and receiver kept', () => {
  let r = one(NEXT, gs('getFrontLeftPort', 2));
  assert.equal(r.res.status, 'ok');
  assert.equal(r.res.current, '0');
  assert.equal(r.res.line, 6);
  onlyChanged(NEXT, r.text, 'config.getFrontLeftPort().set(0);', 'config.getFrontLeftPort().set(2);');
  assert.equal(r.res.after, '        config.getFrontLeftPort().set(2); // wired to port 0');
  // a second run changes nothing
  assert.equal(one(r.text, gs('getFrontLeftPort', 2)).res.status, 'unchanged');
  // CRLF and tabs are kept
  const tabbed = crlf(NEXT.replace(/^ {8}/gm, '\t\t'));
  r = one(tabbed, gs('getFrontLeftPort', 1));
  assert.equal(r.res.status, 'ok');
  assert.equal(r.text, tabbed.replace('config.getFrontLeftPort().set(0);', 'config.getFrontLeftPort().set(1);'));
  // a `// Kinetic:` line goes above the whole statement, at its indentation
  r = one(NEXT, { ...gs('getFrontLeftPort', 1), comment: 'Drive Tuning, 2026-01-01: Motor directions' });
  assert.match(r.text, /\n {8}\/\/ Kinetic: Drive Tuning, 2026-01-01: Motor directions\n {8}config\.getFrontLeftPort\(\)\.set\(1\);/);
});

test('getter then set: an enum keeps the code\'s qualifier; the type is used only for text to type', () => {
  let r = one(NEXT, gs('getFrontLeftDirection', 'FORWARD', DIR));
  assert.equal(r.res.status, 'ok');
  onlyChanged(NEXT, r.text, 'set(DcMotorSimple.Direction.REVERSE)', 'set(DcMotorSimple.Direction.FORWARD)');
  r = one(NEXT, gs('getBackLeftDirection', 'REVERSE', DIR));
  assert.equal(r.res.status, 'ok');
  onlyChanged(NEXT, r.text, 'set(Direction.FORWARD)', 'set(Direction.REVERSE)');
  // already equal
  r = one(NEXT, gs('getBackLeftDirection', 'FORWARD', DIR));
  assert.equal(r.res.status, 'unchanged');
  assert.equal(r.text, NEXT);
  // a constant or an expression is never written over
  r = one(NEXT, gs('getFrontRightDirection', 'REVERSE', DIR));
  assert.equal(r.res.status, 'reference');
  assert.equal(r.res.current, 'RIGHT_DIRECTION');
  assert.equal(r.text, NEXT);
  r = one(NEXT, gs('getFrontRightPort', 2));
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.manualText, 'config.getFrontRightPort().set(2);');
  assert.equal(r.text, NEXT);
  // without a type, an enum in the code is a reference too (never guessed)
  assert.equal(one(NEXT, gs('getFrontLeftDirection', 'FORWARD')).res.status, 'reference');
});

test('getter then set: a missing call is manual with the exact text to type, receiver included', () => {
  let r = one(NEXT, gs('getBackRightDirection', 'REVERSE', DIR));
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.ok, false);
  assert.match(r.res.error, /No getBackRightDirection\(\)\.set\(\.\.\.\) in class DriveConfig/);
  assert.equal(r.res.manualText, 'config.getBackRightDirection().set(DcMotorSimple.Direction.REVERSE);');
  assert.equal(r.text, NEXT);
  // a named receiver that is not in the code: missing, with that receiver
  r = one(NEXT, gs('getFrontLeftPort', 1, { receiver: 'drive' }));
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.manualText, 'drive.getFrontLeftPort().set(1);');
  // the named receiver that is there is written
  r = one(NEXT, gs('getFrontLeftPort', 1, { receiver: 'config' }));
  assert.equal(r.res.status, 'ok');
  // a class that is not in the file is missing
  assert.equal(one(NEXT, { ...gs('getFrontLeftPort', 1), classChain: ['Other'] }).res.status, 'missing');
});

test('getter then set: a receiver that is a call is found (never reported missing), and named in the text to type', () => {
  const viaCall = NEXT.replace(/config\.get/g, 'robot.getDriveConfig().get');
  let r = one(viaCall, gs('getFrontLeftPort', 2));
  assert.equal(r.res.status, 'ok');
  onlyChanged(viaCall, r.text, 'robot.getDriveConfig().getFrontLeftPort().set(0);', 'robot.getDriveConfig().getFrontLeftPort().set(2);');
  r = one(viaCall, { ...gs('getFrontLeftPort', 1), comment: 'Drive Tuning, 2026-01-01: Motor directions' });
  assert.match(r.text, /\n {8}\/\/ Kinetic: Drive Tuning, 2026-01-01: Motor directions\n {8}robot\.getDriveConfig\(\)\.getFrontLeftPort\(\)\.set\(1\);/);
  r = one(viaCall, gs('getBackRightDirection', 'REVERSE', DIR));
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.manualText, 'robot.getDriveConfig().getBackRightDirection().set(DcMotorSimple.Direction.REVERSE);');
  // a named receiver must be the name right before the getter
  assert.equal(one(viaCall, gs('getFrontLeftPort', 2, { receiver: 'robot' })).res.status, 'manual');
});

test('getter then set: two calls are manual, a commented-out call never counts', () => {
  const twice = NEXT.replace('        return config;', '        config.getFrontLeftPort().set(1);\n        return config;');
  let r = one(twice, gs('getFrontLeftPort', 2));
  assert.equal(r.res.status, 'manual');
  assert.match(r.res.error, /called 2 times/);
  assert.equal(r.res.current, '1', 'the last call is shown');
  assert.equal(r.text, twice);
  // the commented example above the one active call is ignored, and left as it is
  r = one(NEXT, gs('getBackRightPort', 2));
  assert.equal(r.res.status, 'ok');
  assert.equal(r.res.current, '3');
  onlyChanged(NEXT, r.text, 'config.getBackRightPort().set(3);', 'config.getBackRightPort().set(2);');
  assert.ok(r.text.includes('// config.getBackRightPort().set(7);'));
  // only a commented call: missing, as text to type
  const commented = NEXT.replace('        config.getBackRightPort().set(3);\n', '');
  r = one(commented, gs('getBackRightPort', 2));
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.manualText, 'config.getBackRightPort().set(2);');
});

test('getter then set: "you changed this in code", the value type, and the input check', () => {
  let r = one(NEXT, { ...gs('getFrontLeftPort', 2), lastWritten: 1 });
  assert.equal(r.res.status, 'yoursChanged');
  assert.equal(r.text, NEXT);
  r = one(NEXT, gs('getFrontLeftPort', 'two'));
  assert.equal(r.res.status, 'manual');
  assert.match(r.res.error, /does not fit here/);
  const [clean] = checkTargetEdits([gs('getFrontLeftDirection', 'REVERSE', { ...DIR, receiver: 'config' })]);
  assert.deepEqual(clean.shape, { kind: 'getterSet', getter: 'getFrontLeftDirection', enumType: 'DcMotorSimple.Direction', receiver: 'config' });
  assert.deepEqual(checkTargetEdits([gs('getFrontLeftPort', 1)])[0].shape, { kind: 'getterSet', getter: 'getFrontLeftPort' });
  assert.throws(() => checkTargetEdits([gs('getFrontLeftPort', 1, { receiver: 'a.b' })]), /receiver must be a Java name/);
  assert.throws(() => checkTargetEdits([gs('getFrontLeftPort', 1, { enumType: '1x' })]), /enumType must be a \(qualified\) Java name/);
});

test('getter then set: Kotlin stays read-only, with the property form to type', () => {
  const kt = 'package org.example.robot\n\nobject DriveConfig {\n    val config = NextMecanumConfig().apply {\n        frontLeftPort.set(0)\n    }\n}\n';
  const r = applyTargetEdits(kt, 'F.kt', [{ ...gs('getFrontLeftPort', 2), file: 'F.kt' }], { language: 'kotlin' });
  assert.equal(r.results[0].status, 'manual');
  assert.match(r.results[0].error, /Kotlin files yet/);
  assert.equal(r.results[0].manualText, 'frontLeftPort.set(2)');
  assert.equal(r.text, kt);
  const e = applyTargetEdits(kt, 'F.kt', [{ ...gs('getFrontLeftDirection', 'REVERSE', DIR), file: 'F.kt' }], { language: 'kotlin' });
  assert.equal(e.results[0].manualText, 'frontLeftDirection.set(DcMotorSimple.Direction.REVERSE)');
});

// ------------------------------------------------------------------------------------------------ ownership, comments, style

test('"You changed this in code": kept by default, replaced when the student picks Kinetic\'s value', () => {
  const e = field(['MecanumDrive', 'Params'], 'inPerTick', 0.002, { lastWritten: 0.0021 });
  let r = one(RR, e);
  assert.equal(r.res.status, 'yoursChanged');
  assert.match(r.res.error, /You changed this in code/);
  assert.equal(r.text, RR);
  r = one(RR, { ...e, ownership: 'useKinetic' });
  assert.equal(r.res.status, 'ok');
  // the code still holds what Kinetic wrote: no conflict
  r = one(RR, { ...e, lastWritten: 1 });
  assert.equal(r.res.status, 'ok');
  // the code already holds the new value: unchanged, whatever lastWritten says
  r = one(RR, { ...e, value: 1, lastWritten: 5 });
  assert.equal(r.res.status, 'unchanged');
  assert.equal(r.res.unchanged, true);
  // enum names too
  r = one(PEDRO, cfg('podType', { kind: 'enumConstant', site: { at: 'configVar' }, enumType: 'GoBildaPinpointDriver.GoBildaOdometryPods' }, 'goBILDA_SWINGARM_POD', { lastWritten: 'goBILDA_SWINGARM_POD' }));
  assert.equal(r.res.status, 'yoursChanged');
});

test('the dated comment line is inserted once, then updated in place, and only with a value change', () => {
  const e = field(['MecanumDrive', 'Params'], 'kV', 0.0004, { comment: 'measured by Drive Tuning on 2026-12-01' });
  const first = one(RR, e);
  assert.equal(first.res.status, 'ok');
  assert.equal(first.res.after, `        ${KINETIC_COMMENT}measured by Drive Tuning on 2026-12-01\n        public double kV = 0.0004;`);
  onlyChanged(RR, first.text, '        public double kV = 0;\n', `        ${KINETIC_COMMENT}measured by Drive Tuning on 2026-12-01\n        public double kV = 0.0004;\n`);
  // same value, a later date: nothing changes
  const same = one(first.text, { ...e, comment: 'measured by Drive Tuning on 2026-12-05' });
  assert.equal(same.res.status, 'unchanged');
  assert.equal(same.text, first.text);
  // a new value: the comment line is updated in place (no second line)
  const second = one(first.text, { ...e, value: 0.00045, comment: 'measured by Drive Tuning on 2026-12-05' });
  assert.equal(second.res.status, 'ok');
  assert.equal(second.text.split(KINETIC_COMMENT).length - 1, 1);
  assert.ok(second.text.includes(`        ${KINETIC_COMMENT}measured by Drive Tuning on 2026-12-05\n        public double kV = 0.00045;`));
  assert.equal(second.res.before, `        ${KINETIC_COMMENT}measured by Drive Tuning on 2026-12-01\n        public double kV = 0.0004;`);
});

const ALL = () => [
  field(['MecanumDrive', 'Params'], 'inPerTick', 0.0021, { comment: 'measured 2026-12-02' }),
  field(['MecanumDrive', 'Params'], 'lateralInPerTick', 0.0019, { replaceableDefaults: ['inPerTick'] }),
  field(['MecanumDrive', 'Params'], 'trackWidthTicks', 1234.5),
  field(['MecanumDrive', 'Params'], 'logoFacingDirection', 'LEFT'),
  field(['MecanumDrive', 'Params'], 'maxWheelVel', 55),
  { file: 'F.java', classChain: ['MecanumDrive'], member: 'leftFront', shape: { kind: 'setDirection' }, value: 'REVERSE' },
  { file: 'F.java', classChain: ['MecanumDrive'], member: 'rightFront', shape: { kind: 'setDirection' }, value: 'REVERSE', comment: 'directions checked' },
  { file: 'F.java', classChain: ['MecanumDrive'], member: 'localizer', shape: { kind: 'lineReplace', site: { at: 'assignment' } }, value: 'new PinpointLocalizer(hardwareMap, PARAMS.inPerTick, pose)' },
];

test('CRLF line endings are kept, inserted lines included', () => {
  const lf = run(RR, ALL());
  const win = run(crlf(RR), ALL());
  assert.deepEqual(win.results.map((x) => x.status), lf.results.map((x) => x.status));
  assert.equal(win.text, crlf(lf.text));
  assert.ok(!/[^\r]\n/.test(win.text), 'no bare LF in a CRLF file');
});

test('idempotent: a second run over the result changes nothing', () => {
  const first = run(RR, ALL());
  assert.deepEqual(first.results.map((x) => x.status), ['ok', 'ok', 'ok', 'ok', 'manual', 'ok', 'ok', 'ok']);
  const second = run(first.text, ALL().map((e) => (e.member === 'lateralInPerTick' ? { ...e, replaceableDefaults: undefined } : e)));
  assert.equal(second.text, first.text);
  assert.deepEqual(second.results.map((x) => x.status), ['unchanged', 'unchanged', 'unchanged', 'unchanged', 'manual', 'unchanged', 'unchanged', 'unchanged']);
});

test('the same target twice: the last value wins; values that share code are refused, not merged', () => {
  const r = run(RR, [field(['MecanumDrive', 'Params'], 'kA', 1), field(['MecanumDrive', 'Params'], 'kA', 2)]);
  assert.equal(r.results[0].status, 'unchanged');
  assert.match(r.results[0].warning, /later value is used/);
  assert.equal(r.results[1].status, 'ok');
  assert.ok(r.text.includes('public double kA = 2.0;'));
  // two shapes that reach one literal (a field and a constructor argument path into the same expression)
  const both = run(RR05, [
    { file: 'F.java', classChain: ['DriveConstants'], member: 'TRANSLATIONAL_PID', shape: { kind: 'constructorArgs', site: { at: 'field' }, path: [{ call: 'new PIDCoefficients', index: 0 }] }, value: 9 },
    { file: 'F.java', classChain: ['DriveConstants'], member: 'TRANSLATIONAL_PID', shape: { kind: 'lineReplace', site: { at: 'field' } }, value: 'new PIDCoefficients(1, 2, 3)' },
  ]);
  assert.equal(both.results[0].status, 'ok');
  assert.equal(both.results[1].status, 'manual');
  assert.match(both.results[1].error, /shares code/);
});

test('input checks refuse malformed edits with a clear message', () => {
  const ok = { file: 'A.java', classChain: ['A'], member: 'x', shape: { kind: 'staticField' }, value: 1 };
  assert.equal(checkTargetEdits([ok]).length, 1);
  assert.throws(() => checkTargetEdits('nope'), /edits must be an array/);
  assert.throws(() => checkTargetEdits([{ ...ok, value: Number.NaN }]), /value must be a finite number/);
  assert.throws(() => checkTargetEdits([{ ...ok, value: null }]), /value must be/);
  assert.throws(() => checkTargetEdits([{ ...ok, classChain: [] }]), /classChain/);
  assert.throws(() => checkTargetEdits([{ ...ok, classChain: ['A.B'] }]), /classChain\[0\] must be a Java name/);
  assert.throws(() => checkTargetEdits([{ ...ok, member: 'a b' }]), /member must be a Java name/);
  assert.throws(() => checkTargetEdits([{ ...ok, shape: { kind: 'nope' } }]), /not a writer shape/);
  assert.throws(() => checkTargetEdits([{ ...ok, shape: { kind: 'factoryArgs', site: { at: 'field' }, path: [] } }]), /path must list 1 to 8 steps/);
  assert.throws(() => checkTargetEdits([{ ...ok, shape: { kind: 'callArgs', index: -1 } }]), /index/);
  assert.throws(() => checkTargetEdits([{ ...ok, comment: 'two\nlines' }]), /comment must be one line/);
  assert.throws(() => checkTargetEdits([{ ...ok, ownership: 'mine' }]), /ownership/);
  assert.throws(() => checkTargetEdits([{ ...ok, file: '' }]), /file must be a file path/);
  // an enum shape needs a constant name (refused per edit, not for the whole write)
  const r = one(PEDRO, cfg('podType', { kind: 'enumConstant', site: { at: 'configVar' }, enumType: 'X' }, 3));
  assert.equal(r.res.status, 'manual');
  assert.match(r.res.error, /enum constant name/);
});

test('a value of the wrong kind is manual, never written (no Double.NaN, no text over a number)', () => {
  // a string for a double field would otherwise be formatted as Double.NaN
  let r = one(RR, field(['MecanumDrive', 'Params'], 'kS', 'abc'));
  assert.equal(r.res.status, 'manual');
  assert.match(r.res.error, /does not fit here: the field is double/);
  assert.equal(r.text, RR);
  r = one(RR, field(['MecanumDrive', 'Params'], 'kS', true));
  assert.equal(r.res.status, 'manual');
  assert.equal(r.text, RR);
  // an untyped site (a ConfigVar) holding a number: text and true/false are refused
  r = one(PEDRO, cfg('powerThreshold', { kind: 'configVar', configType: 'MecanumConfig' }, 'fast'));
  assert.equal(r.res.status, 'manual');
  assert.match(r.res.error, /the code has a number/);
  assert.equal(r.text, PEDRO);
  // a number still goes in
  r = one(PEDRO, cfg('powerThreshold', { kind: 'configVar', configType: 'MecanumConfig' }, 0.02));
  onlyChanged(PEDRO, r.text, 'c.powerThreshold.set(0.01)', 'c.powerThreshold.set(0.02)');
});

test('encoder directions compare by name: a lastWritten of 1 or -1 matches FORWARD or REVERSE in the code', () => {
  const enc = (value, lastWritten) => cfg('xPodDirection', { kind: 'encoderConstant', site: { at: 'configVar', configType: 'TwoWheelConfig' } }, value, { lastWritten });
  // Kinetic wrote 1 (FORWARD) and the code still says Encoder.FORWARD: not "you changed this in code"
  let r = one(PEDRO, enc(-1, 1));
  assert.equal(r.res.status, 'ok');
  onlyChanged(PEDRO, r.text, 'w.xPodDirection.set(Encoder.FORWARD)', 'w.xPodDirection.set(Encoder.REVERSE)');
  r = one(PEDRO, enc('REVERSE', 'FORWARD'));
  assert.equal(r.res.status, 'ok');
  // Kinetic wrote -1 (REVERSE) but the code says FORWARD: the student changed it, so it is kept
  r = one(PEDRO, enc(-1, -1));
  assert.equal(r.res.status, 'yoursChanged');
  assert.equal(r.text, PEDRO);
  r = one(PEDRO, enc('REVERSE', -1));
  assert.equal(r.res.status, 'yoursChanged');
  // the code already holds the new value
  r = one(PEDRO, enc(1, -1));
  assert.equal(r.res.status, 'unchanged');
});

test('two values of one statement with different comments: one Kinetic line, both values written every time', () => {
  const pid = 'public class C {\n    public static PIDFCoefficients P = new PIDFCoefficients(1, 2, 3, 4);\n}\n';
  const edits = (kP, kI, day) => [0, 1].map((index) => ({
    file: 'F.java',
    classChain: ['C'],
    member: 'P',
    shape: { kind: 'constructorArgs', site: { at: 'field' }, path: [{ call: 'new PIDFCoefficients', index }] },
    value: index === 0 ? kP : kI,
    comment: `${index === 0 ? 'kP' : 'kI'} measured ${day}`,
  }));
  const first = run(pid, edits(5, 6, '2026-12-01'));
  assert.deepEqual(first.results.map((x) => x.status), ['ok', 'ok']);
  assert.equal(first.text, `public class C {\n    ${KINETIC_COMMENT}kP measured 2026-12-01\n    public static PIDFCoefficients P = new PIDFCoefficients(5, 6, 3, 4);\n}\n`);
  const second = run(first.text, edits(7, 8, '2026-12-02'));
  assert.deepEqual(second.results.map((x) => x.status), ['ok', 'ok'], 'the second value is not refused because of the shared comment line');
  assert.equal(second.text, `public class C {\n    ${KINETIC_COMMENT}kP measured 2026-12-02\n    public static PIDFCoefficients P = new PIDFCoefficients(7, 8, 3, 4);\n}\n`);
  assert.equal(second.results[1].after, `    ${KINETIC_COMMENT}kP measured 2026-12-02\n    public static PIDFCoefficients P = new PIDFCoefficients(7, 8, 3, 4);`);
});

// ------------------------------------------------------------------------------------------------ Pedro 2.x builder calls

// Synthetic Pedro Pathing 2.x constants (shaped like the public 2.x quickstart's builder chains; no team's code).
const PEDRO2 = `package org.firstinspires.ftc.teamcode.pedroPathing;

public class Constants {
    public static FollowerConstants followerConstants = new FollowerConstants()
            .mass(10.65)
            .forwardZeroPowerAcceleration(-41.28)
            .translationalPIDFCoefficients(new PIDFCoefficients(0.12, 0, 0.01, 0.06))
            .driveKalmanFilterParameters(6, 1)
            .headingPIDFCoefficients(HEADING);

    public static MecanumConstants driveConstants = new MecanumConstants()
            .leftFrontMotorName("lf")
            .xVelocity(57.8);

    public static PinpointConstants localizerConstants = new PinpointConstants()
            .forwardPodY(-5)
            .forwardEncoderDirection(GoBildaPinpointDriver.EncoderDirection.FORWARD);
}
`;
const PEDRO2_KT = `package org.firstinspires.ftc.teamcode.pedroPathing

object Constants {
    @JvmField val followerConstants: FollowerConstants = FollowerConstants()
        .mass(10.65)
        .translationalPIDFCoefficients(PIDFCoefficients(0.12, 0.0, 0.01, 0.06))

    @JvmField val localizerConstants = PinpointConstants()
        .forwardEncoderDirection(GoBildaPinpointDriver.EncoderDirection.FORWARD)
        .forwardPodY(-5.0)
}
`;
const bcall = (builder, member, value, extra = {}) => ({ file: 'F.java', classChain: ['Constants'], member, shape: { kind: 'builderCall', builder, ...extra }, value });
const kt = (src, edit) => {
  const r = applyTargetEdits(src, 'F.kt', [{ ...edit, file: 'F.kt' }], { language: 'kotlin' });
  return { text: r.text, res: r.results[0] };
};

test('builder calls: the call is found first, so the result has the current value and line, and stays manual', () => {
  let r = one(PEDRO2, bcall('FollowerConstants', 'mass', 11.2));
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.ok, false);
  assert.equal(r.res.current, '10.65');
  assert.equal(r.res.line, 5);
  assert.equal(r.res.before, '            .mass(10.65)');
  assert.equal(r.res.manualText, '.mass(11.2)');
  assert.equal(r.res.error, 'Kinetic does not write builder calls yet; type it by hand');
  assert.equal(r.text, PEDRO2, 'nothing is written');
  // the builder type picks the chain, not the class name: MecanumConstants' xVelocity
  r = one(PEDRO2, bcall('MecanumConstants', 'xVelocity', 61.5));
  assert.equal(r.res.current, '57.8');
  assert.equal(r.res.line, 13);
  assert.equal(r.res.manualText, '.xVelocity(61.5);', 'the whole line, with the statement end');
  // a member the chain does not call: manual with the text to add, and no line
  r = one(PEDRO2, bcall('FollowerConstants', 'centripetalScaling', 0.0005));
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.current, undefined);
  assert.equal(r.res.manualText, '.centripetalScaling(0.0005)');
  assert.match(r.res.error, /No \.centripetalScaling\(\.\.\.\) in the FollowerConstants chain in class Constants/);
  // a builder the class never builds
  r = one(PEDRO2, bcall('ThreeWheelConstants', 'leftPodY', 1));
  assert.match(r.res.error, /No new ThreeWheelConstants\(\.\.\.\) chain in class Constants/);
  assert.equal(r.res.manualText, '.leftPodY(1.0)');
});

test('builder calls: an enum value is written with the type the target names; a hardware name stays a string', () => {
  let r = one(PEDRO2, bcall('PinpointConstants', 'forwardEncoderDirection', 'REVERSED', { enumType: 'GoBildaPinpointDriver.EncoderDirection' }));
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.current, 'GoBildaPinpointDriver.EncoderDirection.FORWARD');
  assert.equal(r.res.manualText, '.forwardEncoderDirection(GoBildaPinpointDriver.EncoderDirection.REVERSED);');
  assert.ok(!r.res.manualText.includes('"'), 'never a quoted enum');
  r = one(PEDRO2, bcall('ThreeWheelConstants', 'leftEncoderDirection', 'REVERSE', { enumType: 'Encoder' }));
  assert.equal(r.res.manualText, '.leftEncoderDirection(Encoder.REVERSE)');
  r = one(PEDRO2, bcall('MecanumConstants', 'leftFrontMotorName', 'frontLeft'));
  assert.equal(r.res.current, '"lf"');
  assert.equal(r.res.manualText, '.leftFrontMotorName("frontLeft")');
});

test('builder calls: a value inside the call follows the path; a first step named like the member is its own argument', () => {
  let r = one(PEDRO2, bcall('FollowerConstants', 'translationalPIDFCoefficients', 0.2, { path: [{ call: 'new PIDFCoefficients', index: 0 }] }));
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.current, '0.12');
  assert.equal(r.res.manualText, '.translationalPIDFCoefficients(new PIDFCoefficients(0.2, 0, 0.01, 0.06))');
  r = one(PEDRO2, bcall('FollowerConstants', 'driveKalmanFilterParameters', 7, { path: [{ call: 'driveKalmanFilterParameters', index: 0 }] }));
  assert.equal(r.res.current, '6');
  assert.equal(r.res.manualText, '.driveKalmanFilterParameters(7.0, 1)');
  // a name in place of the constructor: still manual (never "reference"), with the code's text
  r = one(PEDRO2, bcall('FollowerConstants', 'headingPIDFCoefficients', 1, { path: [{ call: 'new PIDFCoefficients', index: 0 }] }));
  assert.equal(r.res.status, 'manual');
  assert.match(r.res.error, /HEADING/);
  assert.equal(r.res.current, 'HEADING');
});

test('builder calls in Kotlin: found without new, enums qualified, nothing written', () => {
  let r = kt(PEDRO2_KT, bcall('FollowerConstants', 'mass', 11.2));
  assert.equal(r.res.status, 'manual');
  assert.equal(r.res.current, '10.65');
  assert.equal(r.res.line, 5);
  assert.equal(r.res.manualText, '.mass(11.2)');
  assert.equal(r.text, PEDRO2_KT);
  r = kt(PEDRO2_KT, bcall('FollowerConstants', 'translationalPIDFCoefficients', 0.2, { path: [{ call: 'new PIDFCoefficients', index: 0 }] }));
  assert.equal(r.res.current, '0.12');
  assert.equal(r.res.manualText, '.translationalPIDFCoefficients(PIDFCoefficients(0.2, 0.0, 0.01, 0.06))');
  r = kt(PEDRO2_KT, bcall('PinpointConstants', 'forwardEncoderDirection', 'REVERSED', { enumType: 'GoBildaPinpointDriver.EncoderDirection' }));
  assert.equal(r.res.current, 'GoBildaPinpointDriver.EncoderDirection.FORWARD');
  assert.equal(r.res.manualText, '.forwardEncoderDirection(GoBildaPinpointDriver.EncoderDirection.REVERSED)');
  r = kt(PEDRO2_KT, bcall('MecanumConstants', 'leftFrontMotorName', 'front$Left'));
  assert.equal(r.res.manualText, '.leftFrontMotorName("front\\$Left")', 'a Kotlin string escapes the template sign');
});

test('builder call input checks keep the optional enumType and path, and refuse bad ones', () => {
  const [e] = checkTargetEdits([bcall('PinpointConstants', 'forwardEncoderDirection', 'REVERSED', { enumType: 'GoBildaPinpointDriver.EncoderDirection', path: [{ call: 'new X', index: 0 }] })]);
  assert.deepEqual(e.shape, { kind: 'builderCall', builder: 'PinpointConstants', enumType: 'GoBildaPinpointDriver.EncoderDirection', path: [{ call: 'new X', index: 0 }] });
  const [plain] = checkTargetEdits([bcall('MecanumConstants', 'xVelocity', 1)]);
  assert.deepEqual(plain.shape, { kind: 'builderCall', builder: 'MecanumConstants' });
  assert.throws(() => checkTargetEdits([bcall('MecanumConstants', 'x', 'A', { enumType: 'bad type!' })]), /enumType/);
});
