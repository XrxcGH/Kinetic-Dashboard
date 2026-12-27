// Unit tests for the Drive Tuning steps (item 7 plan S11b to S11d; app/src/pages/drivetuning/): the Setup model (name
// guesses, the hardware check, and the params every test carries), the Run tests plan (variants, the Space card's words
// with BRAKE's caution, and each test's params), the Apply model (change words, the writer edit for a target, read back
// against the simulator's synthetic projects, and kinetic.project.json values), the Confirm model (the checklist, the
// validation metrics, and the before and after table), and the analysis over the synthetic drive fixtures.  The writer
// runs on text only (applyTargetEdits); no fixture file is written.  Fixtures are generic; no team's names.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  baseParams,
  blankSetup,
  fillNames,
  guessImuName,
  guessLocalizerNames,
  guessMotorNames,
  hardwareCheck,
  imuOrientationProblem,
  KG_PER_LB,
  massKgFromProject,
  massKgValue,
  massProblem,
  orderContextFor,
  profileTargets,
  setupProblem,
} from '../../src/pages/drivetuning/setupModel.ts';
import { gateSteps } from '../../src/tuning/drive/order.ts';
import {
  isFullPower,
  isPowered,
  requiredVariants,
  spaceArea,
  spaceLines,
  spaceText,
  TEST_INFO,
  tilesFor,
  testParams,
  variantsFor,
  VALIDATION_WORDS,
} from '../../src/pages/drivetuning/testPlan.ts';
import {
  changedOutside,
  changeText,
  commentFor,
  factoryProblem,
  followerFactory,
  getProjectValue,
  parseCurrent,
  previewValue,
  projectForRun,
  projectValuesFor,
  sameValue,
  setProjectValues,
  targetEdit,
  targetsForKey,
  writerShape,
} from '../../src/pages/drivetuning/applyModel.ts';
import { alignTraces, beforeAfter, compareRows, confirmChecklist, metricsSummary, validationMetrics } from '../../src/pages/drivetuning/confirmModel.ts';
import { NO_TARGET_NOTE } from '../../src/pages/drivetuning/analysisHelpers.ts';
import { BRAKE_ROOM_HINT } from '../../src/pages/drivetuning/analyzeMotion.ts';
import { analyzeRun, samplesCsv } from '../../src/pages/drivetuning/analyze.ts';
import { detectProfile, GRADLE_FILES } from '../../src/tuning/drive/detect.ts';
import { TARGET_MAPS } from '../../src/tuning/drive/profiles/index.ts';
import { resolveTargets, targetsFor } from '../../src/tuning/drive/targetMap.ts';
import { applyTargetEdits } from '../../electron/lib/javaPatterns.ts';

const DRIVE = fileURLToPath(new URL('../fixtures/drive/', import.meta.url));
const PROJECTS = join(DRIVE, 'projects');

// A generic robot configuration (no team's names).
const DEVICES = [
  { name: 'frontLeft', type: 'DcMotor', className: 'DcMotorImplEx' },
  { name: 'frontRight', type: 'DcMotor', className: 'DcMotorImplEx' },
  { name: 'backLeft', type: 'DcMotor', className: 'DcMotorImplEx' },
  { name: 'backRight', type: 'DcMotor', className: 'DcMotorImplEx' },
  { name: 'arm', type: 'DcMotor', className: 'DcMotorImplEx' },
  { name: 'odo', type: 'Pinpoint', className: 'GoBildaPinpointDriver' },
  { name: 'imu', type: 'IMU', className: 'BHI260IMU' },
  { name: 'claw', type: 'Servo', className: 'ServoImplEx' },
];

// ------------------------------------------------------------------------------------------------ Setup

test('motor, localizer, and IMU names are guessed from the configuration; typed names stay', () => {
  assert.deepEqual(guessMotorNames(DEVICES), { fl: 'frontLeft', fr: 'frontRight', bl: 'backLeft', br: 'backRight' });
  assert.deepEqual(
    guessMotorNames([
      { name: 'left_front_drive', type: 'DcMotor', className: '' },
      { name: 'rf', type: 'DcMotor', className: '' },
      { name: 'rearLeft', type: 'DcMotor', className: '' },
      { name: 'br', type: 'DcMotor', className: '' },
    ]),
    { fl: 'left_front_drive', fr: 'rf', bl: 'rearLeft', br: 'br' },
  );
  assert.deepEqual(guessMotorNames(null), {});
  assert.deepEqual(guessLocalizerNames('pinpoint', DEVICES), { device: 'odo' });
  assert.deepEqual(guessLocalizerNames('deadWheels2', [...DEVICES, { name: 'parEncoder', type: 'DcMotor', className: '' }, { name: 'perp', type: 'DcMotor', className: '' }]), {
    par: 'parEncoder',
    perp: 'perp',
  });
  assert.equal(guessImuName(DEVICES), 'imu');
  assert.equal(guessImuName([]), '');

  const typed = blankSetup('mecanum', 'pinpoint');
  typed.motors.fl.name = 'mine';
  const filled = fillNames(typed, DEVICES);
  assert.equal(filled.motors.fl.name, 'mine', 'a typed name stays');
  assert.equal(filled.motors.br.name, 'backRight');
  assert.equal(filled.locNames.device, 'odo');
  assert.equal(filled.imu.name, 'imu');
  assert.equal(typed.motors.br.name, '', 'the input is not changed');
  assert.equal(fillNames(typed, null), typed, 'no configuration: the same setup');
});

test('the hardware check names each problem in words, and the first one blocks a test', () => {
  const s = fillNames(blankSetup('mecanum', 'pinpoint'), DEVICES);
  const ok = hardwareCheck(s, DEVICES);
  assert.ok(ok.every((c) => c.status === 'ok'), JSON.stringify(ok));
  assert.equal(ok.length, 6, 'four motors, the Pinpoint, and the IMU');
  assert.equal(setupProblem(ok), null);

  const bad = { ...s, motors: { ...s.motors, fr: { name: 'frontLeft', direction: 'FORWARD' }, bl: { name: 'claw', direction: 'FORWARD' }, br: { name: 'nope', direction: 'FORWARD' } } };
  const checks = hardwareCheck(bad, DEVICES);
  const by = Object.fromEntries(checks.map((c) => [c.label, c.status]));
  assert.equal(by['Front left motor'], 'duplicate');
  assert.equal(by['Front right motor'], 'duplicate');
  assert.equal(by['Back left motor'], 'wrongType');
  assert.equal(by['Back right motor'], 'missing');
  assert.match(setupProblem(checks), /^Fix the hardware names in Setup first\. Front left motor: "frontLeft" is used for more than one wheel\.$/);

  const offline = hardwareCheck(s, null);
  assert.ok(offline.every((c) => c.status === 'unknown'), 'not connected: unknown, never a false "missing"');
  assert.equal(setupProblem(offline), null);
  const empty = hardwareCheck(blankSetup('tank', 'driveEncoders'), DEVICES);
  assert.equal(empty[0].label, 'Left, front motor');
  assert.equal(empty[0].status, 'empty');

  const oq = blankSetup('mecanum', 'octoquad');
  oq.locNames = { device: 'x', par: '3', perp: '9' };
  const oqChecks = hardwareCheck(oq, null);
  assert.equal(oqChecks.find((c) => c.label.startsWith('Parallel')).status, 'ok');
  assert.equal(oqChecks.find((c) => c.label.startsWith('Perpendicular')).status, 'empty');
  const tf = blankSetup('mecanum', 'teamFactory');
  tf.factory = 'org.example.Loc#create';
  assert.equal(hardwareCheck(tf, null).find((c) => c.label === 'Localizer factory').status, 'ok');
});

test('a tank drive with one motor on each side needs no back motors, and never one back motor alone', () => {
  const two = [{ name: 'frontLeft', type: 'DcMotor', className: '' }, { name: 'frontRight', type: 'DcMotor', className: '' }, { name: 'imu', type: 'IMU', className: '' }];
  const s = fillNames(blankSetup('tank', 'driveEncoders', true), two);
  const checks = hardwareCheck(s, two);
  assert.deepEqual(checks.map((c) => [c.label, c.status]), [['Left, front motor', 'ok'], ['Right, front motor', 'ok'], ['IMU', 'ok']]);
  assert.equal(setupProblem(checks), null);
  assert.deepEqual(baseParams(s).motors, { left: [{ name: 'frontLeft', direction: 'FORWARD' }], right: [{ name: 'frontRight', direction: 'FORWARD' }] });
  const lone = { ...s, motors: { ...s.motors, bl: { name: 'backLeft', direction: 'FORWARD' } } };
  assert.equal(hardwareCheck(lone, null).find((c) => c.label === 'Right, back motor').status, 'empty');
  assert.equal(hardwareCheck({ ...s, drive: 'mecanum' }, two).filter((c) => c.status === 'empty').length, 2, 'mecanum needs all four');
});

test('the IMU orientation needs two different axes', () => {
  assert.equal(imuOrientationProblem('UP', 'FORWARD'), null);
  assert.equal(imuOrientationProblem('LEFT', 'UP'), null);
  assert.match(imuOrientationProblem('UP', 'DOWN'), /cannot face the same or opposite ways/);
  assert.match(imuOrientationProblem('FORWARD', 'FORWARD'), /different axes/);
});

test('the base params carry motors, the localizer with known scales, and the IMU when named', () => {
  const s = fillNames(blankSetup('mecanum', 'pinpoint'), DEVICES);
  s.motors.fl.direction = 'REVERSE';
  const p = baseParams(s, { inPerTick: 0.002, trackWidthIn: 0, lateralInPerTick: NaN, directions: { x: 'REVERSE' } });
  assert.deepEqual(p.motors.fl, { name: 'frontLeft', direction: 'REVERSE' });
  assert.deepEqual(p.localizer, { kind: 'pinpoint', names: { device: 'odo' }, inPerTick: 0.002, directions: { x: 'REVERSE' } });
  assert.deepEqual(p.imu, { name: 'imu', logo: 'UP', usb: 'FORWARD' });
  assert.equal('limits' in p, false, 'the robot uses its own limits unless the student sets one');

  const tank = blankSetup('tank', 'driveEncoders');
  tank.motors = { fl: { name: 'l1', direction: 'REVERSE' }, bl: { name: 'l2', direction: 'REVERSE' }, fr: { name: 'r1', direction: 'FORWARD' }, br: { name: 'r2', direction: 'FORWARD' } };
  const t = baseParams(tank);
  assert.deepEqual(t.motors, { left: [{ name: 'l1', direction: 'REVERSE' }, { name: 'l2', direction: 'REVERSE' }], right: [{ name: 'r1', direction: 'FORWARD' }, { name: 'r2', direction: 'FORWARD' }] });
  assert.equal('imu' in t, false);
  const f = blankSetup('mecanum', 'teamFactory');
  f.factory = ' org.example.Loc#create ';
  assert.equal(baseParams(f).localizer.factory, 'org.example.Loc#create');
});

// ------------------------------------------------------------------------------------------------ Run tests

test('every test has words, a space, and at least one variant; strafing variants need mecanum', () => {
  for (const [kind, info] of Object.entries(TEST_INFO)) {
    assert.equal(info.test, kind);
    assert.ok(info.what.length > 20, kind);
    assert.ok(info.variants.length >= 1, kind);
    assert.ok(info.space.lengthIn > 0 && info.space.widthIn > 0, kind);
    const sp = spaceText(kind, info.variants[0].id);
    assert.match(sp.lines[0], /^Clear \d+ by \d+ tiles \(\d+ by \d+ in\), front to back by side to side\.$/, kind);
    assert.ok(sp.lines.some((l) => /To stop: Esc or STOP\./.test(l)), kind);
  }
  assert.ok(variantsFor('BRAKE', 'mecanum').some((v) => v.id === 'left'));
  assert.ok(!variantsFor('BRAKE', 'tank').some((v) => v.id === 'left'));
  assert.deepEqual(variantsFor('VALIDATE', 'mecanum'), [], 'VALIDATE runs on the Confirm step');
  assert.deepEqual(requiredVariants('DECEL', 'pedro3', 'mecanum'), ['forward', 'left']);
  assert.deepEqual(requiredVariants('DECEL', 'pedro3', 'tank'), []);
  assert.deepEqual(requiredVariants('DECEL', 'rr1', 'mecanum'), []);
  assert.equal(isFullPower('VMAX'), true);
  assert.equal(isFullPower('BRAKE'), false);
  assert.equal(isPowered('PUSH_FORWARD'), false, 'push tests are by hand');
  assert.equal(isPowered('RAMP_FORWARD'), true);
  for (const v of Object.values(VALIDATION_WORDS)) assert.ok(v.space.lengthIn > 0 && v.what.length > 10);
});

test('BRAKE says where it fails: a coast over 24 in from a full-power strafe faults on the defaults', () => {
  assert.match(BRAKE_ROOM_HINT, /more than 24 in from a full-power strafe/);
  assert.match(BRAKE_ROOM_HINT, /longer lane|lower the first power/);
  assert.equal(TEST_INFO.BRAKE.caution, BRAKE_ROOM_HINT);
  const sp = spaceText('BRAKE', 'left');
  assert.equal(sp.lines.at(-1), BRAKE_ROOM_HINT);
  assert.match(sp.title, /^Space for \S/);
  assert.ok(!spaceText('DECEL', 'left').lines.includes(BRAKE_ROOM_HINT), 'only BRAKE carries the hint');
});

test('a longer lane grows the space in the direction of travel; a strafe swaps the sides', () => {
  const info = TEST_INFO.BRAKE;
  const base = spaceText('BRAKE', 'forward').lines[0];
  if (info.defaultDistanceIn) {
    const longer = spaceText('BRAKE', 'forward', info.defaultDistanceIn + 48).lines[0];
    assert.notEqual(longer, base);
    const m = /\((\d+) by (\d+) in\)/.exec(longer);
    assert.equal(Number(m[1]), info.space.lengthIn + 48);
  }
  const left = /\((\d+) by (\d+) in\)/.exec(spaceText('BRAKE', 'left').lines[0]);
  assert.equal(Number(left[1]), info.space.widthIn);
  assert.equal(Number(left[2]), info.space.lengthIn);
});

test('a left run with a longer lane grows the side-to-side space; square spaces grow both ways', () => {
  // BRAKE left with the lane raised by 24 in (what its hint suggests): the strafe needs the longer side.
  const left = spaceArea('BRAKE', 'left', TEST_INFO.BRAKE.defaultDistanceIn + 24);
  assert.deepEqual(left, { lengthIn: TEST_INFO.BRAKE.space.widthIn, widthIn: TEST_INFO.BRAKE.space.lengthIn + 24, travel: 'left' });
  assert.ok(spaceText('BRAKE', 'left', TEST_INFO.BRAKE.defaultDistanceIn + 24).lines[0].includes(`(${left.lengthIn} by ${left.widthIn} in)`));
  const fwd = spaceArea('DECEL', 'forward', TEST_INFO.DECEL.defaultDistanceIn + 12);
  assert.equal(fwd.lengthIn, TEST_INFO.DECEL.space.lengthIn + 12);
  assert.equal(fwd.travel, 'forward');
  const lat = spaceArea('RAMP_LATERAL', 'default', TEST_INFO.RAMP_LATERAL.defaultDistanceIn + 24);
  assert.equal(lat.widthIn, TEST_INFO.RAMP_LATERAL.space.widthIn + 24);
  assert.equal(lat.travel, 'left');
  const odo = spaceArea('ODOMETRY_CHECK', 'default', TEST_INFO.ODOMETRY_CHECK.defaultDistanceIn + 24);
  assert.equal(odo.lengthIn, TEST_INFO.ODOMETRY_CHECK.space.lengthIn + 24);
  assert.equal(odo.widthIn, TEST_INFO.ODOMETRY_CHECK.space.widthIn + 24);
  assert.equal(odo.travel, 'both');
  assert.equal(spaceArea('VALIDATE', 'Line'), null, 'validation runs bring their own space');
  assert.equal(tilesFor(1), 1);
  assert.equal(tilesFor(48), 2);
  assert.equal(tilesFor(49), 3);
  assert.match(spaceLines(72, 24, 'x')[0], /^Clear 3 by 1 tiles \(72 by 24 in\)/);
});

test("a test's params add the variant, the student's settings, and earlier results", () => {
  const base = { motors: {}, localizer: { kind: 'pinpoint', names: {} } };
  const p = testParams('BRAKE', base, { variant: 'left', distanceIn: 96, powerCap: 0.8, trials: 3 }, { headingKP: 1.5, headingBrakeA: 0.1, headingBrakeB: 0.01 });
  assert.equal(p.direction, 'left');
  assert.equal(p.distanceIn, 96);
  assert.deepEqual(p.limits, { powerCap: 0.8 });
  assert.equal(p.trials, 3);
  assert.equal(p.headingKP, 1.5);
  assert.deepEqual(p.headingBrake, { a: 0.1, b: 0.01 });
  assert.equal(base.direction, undefined, 'the base is not changed');

  const bad = testParams('BRAKE', base, { powerCap: 1.5, distanceIn: -3, trials: 1.5 });
  assert.equal(bad.limits, undefined);
  assert.equal(bad.distanceIn, undefined);
  assert.equal(bad.trials, undefined);
  assert.equal(bad.direction, 'forward', 'the first variant by default');

  const ff = testParams('FF_CHECK', base, {}, { 'kS.V': 1.2, 'kV.Vin': 0.18 });
  assert.deepEqual(ff.feedforward, { kV: 0.18, kA: 0, kStatic: 1.2, units: 'volts' });
  assert.equal(testParams('FF_CHECK', base, {}, {}).feedforward, undefined);
  assert.equal(testParams('VALIDATE', base, {}, {}, { run: 'Line' }).run, 'Line');
});

// ------------------------------------------------------------------------------------------------ Apply

test('change words, same-value checks, and "changed outside Kinetic"', () => {
  assert.equal(changeText(0.0125, 0.015), '+20.0%');
  assert.equal(changeText(2, 1.5), '−25.0%');
  assert.equal(changeText(3, 3), 'No change');
  assert.equal(changeText(undefined, 3), '');
  assert.equal(changeText('FORWARD', 'REVERSE'), 'Changed');
  assert.equal(changeText('FORWARD', 'FORWARD'), 'No change');
  assert.equal(sameValue(1, 1 + 1e-9), true);
  assert.equal(sameValue('DcMotorSimple.Direction.REVERSE', 'REVERSE'), true);
  assert.equal(changedOutside(0.02, 0.0153), true);
  assert.equal(changedOutside(0.0153, 0.0153), false);
  assert.equal(changedOutside(0.02, undefined), false, 'Kinetic never wrote it: nothing to flag');
  assert.equal(commentFor('Forward ramp', new Date(2026, 0, 5), 0.99876), 'Drive Tuning, 2026-01-05: Forward ramp, R² 0.999');
  assert.equal(commentFor('Push', new Date(2026, 10, 30)), 'Drive Tuning, 2026-11-30: Push');
});

function readProject(name) {
  const root = join(PROJECTS, name);
  const walk = (dir, out = []) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p, out);
      else out.push(p);
    }
    return out;
  };
  const rel = (p) => relative(root, p).split(/[\\/]/).join('/');
  const gradle = GRADLE_FILES.filter((f) => existsSync(join(root, f))).map((f) => ({ path: f, text: readFileSync(join(root, f), 'utf8') }));
  const sources = walk(join(root, 'TeamCode')).filter((p) => p.endsWith('.java')).map((p) => ({ path: rel(p), text: readFileSync(p, 'utf8') }));
  const pj = join(root, 'kinetic.project.json');
  const d = detectProfile({ gradle, sources, projectJson: existsSync(pj) ? readFileSync(pj, 'utf8') : null });
  const targets = resolveTargets(targetsFor(TARGET_MAPS[d.profile].targets, { drive: d.drive, localizer: d.localizer }), d.anchors).targets;
  return { root, d, targets, text: (file) => readFileSync(join(root, file), 'utf8') };
}

/** A dry run of the writer over one project (text only), as the Setup step reads the code values. */
function preview(p) {
  const byFile = new Map();
  for (const t of p.targets) {
    const e = targetEdit(t, previewValue(t));
    if (!e) continue;
    if (!byFile.has(e.file)) byFile.set(e.file, []);
    byFile.get(e.file).push(e);
  }
  const values = {};
  const status = {};
  for (const [file, edits] of byFile) {
    for (const r of applyTargetEdits(p.text(file), file, edits).results) {
      status[r.id] = r.status;
      const v = parseCurrent(r.current, p.targets.find((t) => t.id === r.id));
      if (v !== undefined) values[r.id] = v;
    }
  }
  return { values, status };
}

test("the Setup step reads the Pedro Pathing 3 project's values through the writer", () => {
  const p = readProject('pedro3');
  assert.equal(p.d.profile, 'pedro3');
  const { values, status } = preview(p);
  assert.equal(values['ForesightConfig.maxAchievableForwardVelocity'], 55);
  assert.equal(values['ForesightConfig.naturalStrafeDeceleration'], 45);
  assert.equal(values['PinpointConfig.xPodOffset'], 4);
  assert.equal(values['MecanumConfig.frontRightDirection'], 'FORWARD');
  assert.equal(status['ForesightConfig.maxAchievableForwardVelocity'], 'ok');
  assert.ok(p.targets.every((t) => writerShape(t) !== null), 'every Pedro target has a writer shape');
});

test('writing an accepted value changes that one value, with the Kinetic comment, and nothing else', () => {
  const p = readProject('pedro3');
  const t = targetsForKey(p.targets, 'maxAchievableForwardVelocity')[0] ?? p.targets.find((x) => x.member === 'maxAchievableForwardVelocity');
  assert.ok(t, 'the forward velocity target');
  const edit = targetEdit(t, 61.25, { comment: commentFor('Top speed', new Date(2026, 0, 5)) });
  const before = p.text(edit.file);
  const r = applyTargetEdits(before, edit.file, [edit]);
  assert.equal(r.results[0].status, 'ok');
  assert.match(r.text, /61\.25/);
  assert.match(r.text, /Drive Tuning, 2026-01-05: Top speed/);
  const changed = r.text.split('\n').filter((l) => !before.includes(l));
  assert.ok(changed.length >= 1 && changed.length <= 2, changed.join('\n'));
  assert.equal(readFileSync(join(p.root, edit.file), 'utf8'), before, 'the fixture is not written');
});

test('Road Runner 1.0 values read back, and a direction the code never sets reads as its default', () => {
  const p = readProject('rr1');
  assert.equal(p.d.profile, 'rr1');
  const { values, status } = preview(p);
  assert.equal(values['MecanumDrive.maxWheelVel'], 50);
  assert.equal(values['MecanumDrive.logoFacingDirection'], 'UP');
  assert.equal(values['MecanumDrive.rightFront.direction'], 'FORWARD');
  assert.equal(status['MecanumDrive.maxAngVel'], 'manual', 'an expression (Math.PI) is left for the student');
});

test("Pinpoint's REVERSE is written as its own enum's REVERSED; the Kinetic follower's values go to kinetic.project.json", () => {
  const p = readProject('kinetic');
  assert.equal(p.d.profile, 'kinetic');
  const dir = p.targets.find((t) => t.id === 'setEncoderDirections.y');
  assert.ok(dir);
  const e = targetEdit(dir, 'REVERSE');
  assert.equal(e.value, 'REVERSED');
  const json = p.targets.filter((t) => t.shape === 'projectJson');
  assert.ok(json.length >= 5);
  for (const t of json) assert.equal(targetEdit(t, 1), null, 'no Java edit for a project value');
  const kV = json.find((t) => t.member === 'kV');
  const vals = projectValuesFor(json, { [kV.result ?? kV.member]: 0.0123 });
  assert.equal(vals.length, 1);
  const proj = projectForRun(null, json, { [kV.result ?? kV.member]: 0.0123 });
  assert.equal(proj.version, 1);
  assert.equal(getProjectValue(proj, kV.classChain, kV.member), 0.0123);
});

test('setProjectValues keeps the same object when nothing changes, and marks measured robot values', () => {
  const project = { version: 1, robot: { trackWidthIn: 14 }, controller: { feedforward: { kV: 0.01 } } };
  assert.equal(setProjectValues(project, [{ path: ['controller', 'feedforward'], key: 'kV', value: 0.01 }]), project);
  const next = setProjectValues(project, [
    { path: ['robot'], key: 'trackWidthIn', value: 14.5, provenance: true },
    { path: ['controller', 'feedforward'], key: 'kA', value: 0.002 },
  ]);
  assert.notEqual(next, project);
  assert.equal(next.robot.trackWidthIn, 14.5);
  assert.equal(next.robot.provenance.trackWidthIn, 'measured');
  assert.equal(next.controller.feedforward.kA, 0.002);
  assert.equal(next.controller.feedforward.kV, 0.01);
  assert.equal(project.robot.trackWidthIn, 14, 'the input is not changed');
  assert.equal(getProjectValue(next, ['controller', 'missing'], 'x'), undefined);
});

// ------------------------------------------------------------------------------------------------ Confirm

test('the Confirm checklist says each state in words; the simulator needs no deploy', () => {
  const sim = confirmChecklist({ liveTotal: 3, liveDone: 3, writeTotal: 3, writeDone: 0, deployNeeded: true, deployed: false, simulator: true });
  assert.deepEqual(sim.map((c) => c.state), ['done', 'todo', 'notNeeded']);
  assert.equal(sim[2].text.startsWith('Deploy: simulator, not needed.'), true);
  assert.match(sim[1].text, /^0 of 3 values are written\./);
  const robot = confirmChecklist({ liveTotal: 2, liveDone: 1, writeTotal: 1, writeDone: 1, deployNeeded: true, deployed: false, simulator: false });
  assert.deepEqual(robot.map((c) => c.state), ['partial', 'done', 'todo']);
  assert.match(robot[1].text, /^The value is in your code/);
  const none = confirmChecklist({ liveTotal: 0, liveDone: 0, writeTotal: 0, writeDone: 0, deployNeeded: false, deployed: false, simulator: false });
  assert.deepEqual(none.map((c) => c.state), ['notNeeded', 'notNeeded', 'notNeeded']);
});

const VALUES = (rms, run = 'Line') => ({
  run,
  segments: [{ errorXIn: 0.2, errorYIn: -0.1, errorHeadingDeg: 0.5 }],
  peakAlongIn: -rms * 2,
  rmsAlongIn: rms,
  peakCrossIn: rms * 1.5,
  rmsCrossIn: rms / 2,
  peakHeadingDeg: 2,
  rmsHeadingDeg: 1,
});

test('validation metrics, before and after, and the comparison verdicts', () => {
  assert.equal(validationMetrics(null), null);
  assert.equal(validationMetrics({ run: 'Spiral' }), null);
  const m = validationMetrics(VALUES(1));
  assert.equal(m.peakAlongIn, 2, 'peaks are sizes');
  assert.deepEqual(m.segments[0], { xIn: 0.2, yIn: -0.1, headingDeg: 0.5 });
  assert.match(metricsSummary(m), /^Along the path 1 in RMS, off the path 0\.5 in RMS, heading 1° RMS\.$/);
  assert.match(metricsSummary(validationMetrics(VALUES(1, 'Turn'))), /^Heading 1° RMS/);

  const recs = [
    { run: 'Line', time: 100, metrics: validationMetrics(VALUES(2)) },
    { run: 'Line', time: 200, metrics: validationMetrics(VALUES(1.8)) },
    { run: 'Turn', time: 250, metrics: validationMetrics(VALUES(9, 'Turn')) },
    { run: 'Line', time: 400, metrics: validationMetrics(VALUES(0.5)) },
  ];
  const ba = beforeAfter(recs, 'Line', 300);
  assert.equal(ba.before.time, 200);
  assert.equal(ba.after.time, 400);
  assert.equal(beforeAfter(recs, 'Line', null).before, null);
  assert.equal(beforeAfter(recs, 'Line', null).after.time, 400);

  const rows = compareRows(ba.before.metrics, ba.after.metrics);
  assert.equal(rows.length, 6);
  assert.equal(rows[0].label, 'Along the path, RMS');
  assert.equal(rows[0].verdict, 'Better');
  assert.equal(rows.find((r) => r.label === 'Heading, RMS').verdict, 'About the same');
  const worse = compareRows(ba.after.metrics, ba.before.metrics);
  assert.equal(worse[0].verdict, 'Worse');
  const half = compareRows(null, ba.after.metrics);
  assert.equal(half[0].before, '—');
  assert.equal(half[0].verdict, '');
});

test('overlay traces share one time axis from 0 s', () => {
  const r = alignTraces([
    { t: [10, 10.02, 10.04], y: [1, 2, 3] },
    { t: [5, 5.02], y: [4, NaN] },
  ]);
  assert.deepEqual(r.x, [0, 0.02, 0.04]);
  assert.deepEqual(r.ys[0], [1, 2, 3]);
  assert.deepEqual(r.ys[1], [4, null, null]);
  assert.deepEqual(alignTraces([]), { x: [], ys: [] });
});

// ------------------------------------------------------------------------------------------------ analysis

function fixtureRun(file) {
  const j = JSON.parse(readFileSync(join(DRIVE, file), 'utf8'));
  return { j, run: { test: j.test, ok: j.result?.ok ?? true, message: j.result?.message ?? null, values: j.result?.values ?? {}, columns: j.columns, rows: j.rows } };
}

test('each ideal fixture analyzes for its profile without throwing; refusals say why', () => {
  const index = JSON.parse(readFileSync(join(DRIVE, 'drive-index.json'), 'utf8'));
  const ideal = index.fixtures.filter((f) => f.variant === 'ideal' && f.loopDtS === 0.02);
  assert.ok(ideal.length >= 10);
  for (const f of ideal) {
    const { j, run } = fixtureRun(f.file);
    for (const profile of ['pedro3', 'rr1', 'kinetic', 'measure']) {
      const a = analyzeRun(run, { profile, drive: j.truth.drive, localizer: j.truth.localizer, params: j.params });
      assert.equal(a.test, run.test);
      if (!a.ok) assert.ok(typeof a.reason === 'string' && a.reason.length > 10, `${f.file} ${profile}: a refusal says why`);
    }
  }
});

test("RAMP_ANGULAR for Road Runner gives the track width RR's kinematics turn with, and says how RR's page differs on dead wheels", () => {
  // The plant's rrTrackWidthIn is (track + wheelbase) / 2 on mecanum and the track on tank. kS and kV here are the true
  // ones, which leave out the ramp's kA·a, so the fit reads about 2% high: 3% tolerance.
  const cases = [
    ['drive-ramp-angular-dt20.json', 'twice'],
    ['drive-ramp-angular-realistic-dt20.json', 'twice'],
    ['drive-ramp-angular-tank-pinpoint-dt20.json', 'half'],
    ['drive-ramp-angular-lowres-dt20.json', null],
    ['drive-ramp-angular-tank-dt20.json', null],
  ];
  for (const [file, word] of cases) {
    const { j, run } = fixtureRun(file);
    const T = j.truth;
    const pods = T.localizer !== 'driveEncoders';
    const known = { inPerTick: pods ? T.podInPerTick : T.wheelInPerTick, 'kS.V': T.kSVolts, 'kV.Vin': T.kVVoltsPerInPerS };
    const a = analyzeRun(run, { profile: 'rr1', drive: T.drive, localizer: T.localizer, params: j.params, known });
    assert.ok(a.ok, `${file}: ${a.reason ?? ''}`);
    const tw = a.canon.trackWidthIn;
    assert.ok(Math.abs(tw - T.rrTrackWidthIn) <= 0.03 * T.rrTrackWidthIn, `${file}: ${tw} in vs RR's ${T.rrTrackWidthIn} in`);
    const ticks = a.values.find((v) => v.key === 'trackWidthTicks');
    assert.ok(Math.abs(ticks.value * known.inPerTick - tw) < 1e-9, `${file}: ticks × inPerTick is the inches`);
    const note = a.notes.find((n) => /Road Runner's own tuning page/.test(n));
    if (word) {
      assert.ok(note, `${file}: the dead-wheel note`);
      assert.ok(note.includes(`shows ${word} this track width`), `${file}: ${note}`);
      assert.match(note, /matches how Road Runner turns/);
    } else {
      assert.equal(note, undefined, `${file}: drive encoders agree with RR's page, so no note`);
    }
  }
});

test('a result with no setting in this library keeps it for reference and says so', () => {
  const { j, run } = fixtureRun('drive-heading-brake-dt20.json');
  const a = analyzeRun(run, { profile: 'measure', drive: j.truth.drive, localizer: j.truth.localizer, params: j.params });
  assert.equal(a.ok, true, a.reason ?? '');
  assert.equal(a.values.length, 0);
  assert.ok(a.notes.includes(NO_TARGET_NOTE));
  const rr = analyzeRun(run, { profile: 'rr1', drive: j.truth.drive, localizer: j.truth.localizer, params: j.params });
  assert.ok(rr.ok && rr.notes.includes(NO_TARGET_NOTE), 'Road Runner has no heading brake setting');
  const p = analyzeRun(run, { profile: 'pedro3', drive: j.truth.drive, localizer: j.truth.localizer, params: j.params });
  assert.equal(p.ok, true, p.reason ?? '');
  assert.ok(p.values.length > 0, 'Pedro Pathing 3 has heading brake settings');
  assert.ok(!p.notes.includes(NO_TARGET_NOTE));
});

test('a forward BRAKE or DECEL result asks for the left run only until the left run was accepted', () => {
  for (const file of ['drive-brake-dt20.json', 'drive-decel-dt20.json']) {
    if (!existsSync(join(DRIVE, file))) continue;
    const { j, run } = fixtureRun(file);
    const params = { ...(j.params ?? {}), direction: 'forward' };
    const ask = (a) => a.notes.some((n) => /direction set to left/.test(n));
    const first = analyzeRun(run, { profile: 'pedro3', drive: 'mecanum', localizer: j.truth.localizer, params });
    assert.ok(first.ok, `${file}: ${first.reason ?? ''}`);
    assert.ok(ask(first), `${file}: asks for the left run`);
    const later = analyzeRun(run, { profile: 'pedro3', drive: 'mecanum', localizer: j.truth.localizer, params, doneVariants: ['left'] });
    assert.ok(!ask(later), `${file}: the left run is already accepted`);
  }
});

test('the samples CSV has a header row and one line per sample', () => {
  const csv = samplesCsv(['t', 'v'], [
    [0, 1],
    [0.02, 1.5],
  ]);
  const lines = csv.trim().split(/\r?\n/);
  assert.equal(lines[0], 't,v');
  assert.equal(lines.length, 3);
});


test('Pedro 2.x: the setup keeps the sub-mode and it reaches gateSteps (Predictive Braking replaces the PIDF loops)', () => {
  const setup = blankSetup('mecanum', 'pinpoint');
  assert.equal(setup.pedro2Mode, null);
  assert.equal(setup.massKg, '');
  const tests = (s) => gateSteps({ ...orderContextFor('pedro2', s), results: [], done: [], values: {} }).map((st) => st.test);
  // No sub-mode (Pedro 2.0, or nothing detected): the PIDF loops.
  assert.ok(tests(setup).includes('PIDF_LOOP'));
  assert.ok(!tests(setup).includes('PREDICTIVE_BRAKE'));
  const braking = { ...setup, pedro2Mode: 'predictiveBraking' };
  assert.equal(orderContextFor('pedro2', braking).pedro2Mode, 'predictiveBraking');
  assert.ok(tests(braking).includes('PREDICTIVE_BRAKE'));
  assert.ok(!tests(braking).includes('PIDF_LOOP'));
  assert.ok(tests({ ...setup, pedro2Mode: 'pidf' }).includes('PIDF_LOOP'));
  // Other profiles never carry it; no setup at all is the measure profile on mecanum.
  assert.equal(orderContextFor('pedro3', braking).pedro2Mode, null);
  assert.deepEqual(orderContextFor(null, null), { profile: 'measure', drive: 'mecanum', localizer: null, usesImu: undefined, pedro2Mode: null });
  // The sub-mode is not a test param.
  assert.equal('pedro2Mode' in baseParams(braking), false);
});

test('Pedro 2.x: the profile targets are only the sub-mode’s members (pedro2TargetsForMode)', () => {
  const ids = (mode) => profileTargets('pedro2', { pedro2Mode: mode }).map((t) => t.id);
  assert.ok(ids(null).some((id) => id.startsWith('FollowerConstants.drivePIDFCoefficients')));
  assert.ok(!ids(null).some((id) => id.startsWith('FollowerConstants.predictiveBrakingCoefficients')));
  assert.ok(ids('predictiveBraking').some((id) => id.startsWith('FollowerConstants.predictiveBrakingCoefficients')));
  assert.ok(!ids('predictiveBraking').some((id) => id.startsWith('FollowerConstants.drivePIDFCoefficients')));
  assert.ok(ids('pidf').includes('FollowerConstants.mass') && ids('predictiveBraking').includes('FollowerConstants.mass'));
  // Every other profile: its whole map (a copy), and nothing for a profile without one.
  assert.equal(profileTargets('rr1', null).length, TARGET_MAPS.rr1.targets.length);
  assert.notEqual(profileTargets('rr1', null), TARGET_MAPS.rr1.targets);
  assert.deepEqual(profileTargets(null, null), []);
  // Profiles not built yet (NextFTC until its getter names are checked, and the template) have no map here.
  assert.deepEqual(profileTargets('nextftc', null), []);
  assert.deepEqual(profileTargets('template', null), []);
});

test('Pedro 2.x: the robot mass in kilograms, from the project in pounds, with a plain error', () => {
  assert.equal(KG_PER_LB, 0.45359237);
  assert.equal(massKgFromProject({ robot: { massLb: 30 } }), '13.61');
  assert.equal(massKgFromProject({ robot: {} }), '');
  assert.equal(massKgFromProject({ robot: { massLb: -1 } }), '');
  assert.equal(massKgFromProject(null), '');
  assert.equal(massProblem(''), null, 'empty keeps the code value');
  assert.equal(massProblem('  '), null);
  assert.equal(massProblem('13.5'), null);
  assert.equal(massProblem('abc'), 'Type the robot mass in kilograms as a number above 0.');
  assert.equal(massProblem('0'), 'Type the robot mass in kilograms as a number above 0.');
  assert.equal(massProblem('-2'), 'Type the robot mass in kilograms as a number above 0.');
  assert.match(massProblem('135'), /at most 50 kg\. Check that it is in kilograms, not pounds\.$/);
  assert.equal(massKgValue(' 13.5 '), 13.5);
  assert.equal(massKgValue(''), null);
  assert.equal(massKgValue('135'), null);
  assert.equal(massKgValue(undefined), null);
});


test('Pedro 2.x: Setup reads each builder value and its line through the writer; the builder is the chain type, enums keep their type', () => {
  const p = readProject('pedro2');
  assert.equal(p.d.profile, 'pedro2');
  const mass = p.targets.find((t) => t.id === 'FollowerConstants.mass');
  assert.deepEqual(writerShape(mass), { kind: 'builderCall', builder: 'FollowerConstants' }, 'never the class the chain is in');
  const kP = p.targets.find((t) => t.id === 'FollowerConstants.translationalPIDFCoefficients.P');
  assert.deepEqual(writerShape(kP), { kind: 'builderCall', builder: 'FollowerConstants', path: [{ call: 'new PIDFCoefficients', index: 0 }] });
  const { values, status } = preview(p);
  assert.equal(values['FollowerConstants.mass'], 10.65);
  assert.equal(values['FollowerConstants.forwardZeroPowerAcceleration'], -41.28);
  assert.equal(values['FollowerConstants.translationalPIDFCoefficients.P'], 0.12);
  assert.equal(values['FollowerConstants.drivePIDFCoefficients.T'], 0.6);
  assert.equal(values['MecanumConstants.xVelocity'], 57.8);
  assert.equal(status['FollowerConstants.mass'], 'manual', 'builder calls stay manual until the 2.x library is checked (H3)');
  // the file and line are read, and the text to type is the whole line
  const e = targetEdit(mass, 11.2);
  const r = applyTargetEdits(p.text(e.file), e.file, [e]).results[0];
  assert.equal(r.current, '10.65');
  assert.ok(r.line > 0);
  assert.equal(r.manualText, '.mass(11.2)');
  const dir = { id: 'PinpointConstants.forwardEncoderDirection', file: e.file, classChain: e.classChain, member: 'forwardEncoderDirection', shape: 'builderCall', units: '', applies: 'deploy', configType: 'PinpointConstants', valueKind: 'enum', enumType: 'GoBildaPinpointDriver.EncoderDirection', enumValues: ['FORWARD', 'REVERSED'] };
  assert.deepEqual(writerShape(dir), { kind: 'builderCall', builder: 'PinpointConstants', enumType: 'GoBildaPinpointDriver.EncoderDirection' });
  assert.equal(targetEdit(dir, 'REVERSE').value, 'REVERSED');
});

test('Rebuild now: the follower factory from the detect anchors for Road Runner 1.0 and Pedro Pathing 2.x and 3; a plain sentence otherwise', () => {
  const p2 = readProject('pedro2');
  let f = followerFactory('pedro2', 'mecanum', p2.targets, p2.d.anchors);
  assert.equal(f.factory, 'com.kinetic.sim.fakes.pedro2.Constants#createFollower');
  assert.match(f.text, /Constants\.createFollower, as the Pedro Pathing 2\.x quickstart names it/);
  const rr = readProject('rr1');
  f = followerFactory('rr1', 'mecanum', rr.targets, rr.d.anchors);
  assert.match(f.factory, /^new [\w.]+\.MecanumDrive$/);
  assert.match(f.text, /new MecanumDrive\(hardwareMap, pose\)/);
  const p3 = readProject('pedro3');
  f = followerFactory('pedro3', 'mecanum', p3.targets, p3.d.anchors);
  assert.match(f.factory, /^[\w.]+\.Constants#createFollower$/);
  // nothing found: the sentence says how to type it
  f = followerFactory('rr1', 'tank', [], {});
  assert.equal(f.factory, '');
  assert.match(f.text, /did not find your TankDrive class/);
  f = followerFactory('pedro2', 'mecanum', [], {});
  assert.equal(f.factory, '');
  // a profile without a team follower
  for (const id of ['kinetic', 'measure', null]) {
    f = followerFactory(id, 'mecanum', [], {});
    assert.equal(f.factory, '');
    assert.match(f.text, /no follower to rebuild/);
  }
  // what the robot accepts (FollowerBridge.create)
  assert.equal(factoryProblem('a.b.Constants#createFollower'), null);
  assert.equal(factoryProblem('new a.b.MecanumDrive'), null);
  assert.match(factoryProblem('Constants.createFollower'), /package\.Class#method/);
  assert.equal(factoryProblem(' '), 'Type the factory first.');
});

test('wiring: Run tests mounts the gain history for FEEDBACK only, with the refine entry; Setup and Apply build the team follower', () => {
  const run = ['RunStep.tsx', 'cardChord.ts', 'RunTestCard.tsx', 'LivePanel.tsx', 'ResultCard.tsx', 'FeedbackGains.tsx']
    .map((f) => readFileSync(fileURLToPath(new URL(`../../src/pages/drivetuning/${f}`, import.meta.url)), 'utf8'))
    .join('\n');
  assert.match(run, /\{test === 'FEEDBACK' && gainInputs && \(\s*<GainHistory/);
  assert.match(run, /follower=\{feedbackFollower\(profile\)\}/);
  assert.equal((run.match(/<GainHistory/g) ?? []).length, 1, 'mounted once');
  const gh = readFileSync(fileURLToPath(new URL('../../src/pages/drivetuning/GainHistory.tsx', import.meta.url)), 'utf8');
  assert.match(gh, /drivePage\.startRefine\(/, 'the refine starts only from its button');
  assert.match(gh, /data-refine-proposal/);
  assert.doesNotMatch(gh, /testSession\.(start|apply)\(/, 'a proposal only fills the gain fields; the student starts the run');
  const setup = readFileSync(fileURLToPath(new URL('../../src/pages/drivetuning/SetupStep.tsx', import.meta.url)), 'utf8');
  assert.match(setup, /TEAM_FOLLOWER_PROFILES\.includes\(profile\) && \(\s*<FollowerCard/);
  const apply = readFileSync(fileURLToPath(new URL('../../src/pages/drivetuning/ApplyStep.tsx', import.meta.url)), 'utf8');
  assert.match(apply, /\(needsRebuild \|\| teamFollower\) && \(/);
  assert.match(apply, /state\.setup\?\.followerFactory \|\| guess\.factory/);
});
