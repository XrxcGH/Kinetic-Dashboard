// Tests for the simulator's robot description (FTC-SIM-SPEC FS3): the kinetic-sim.json schema and validator
// (app/shared/simConfig.ts) and the first-run form's draft and checks (app/src/pages/code/sim/simSetupModel.ts).
// Acceptance: a fixture configuration plus form input gives a file that binds every device, and the file round-trips.
// The golden file robot/desktop/fixtures/config/control-hub-expansion-hub.kinetic-sim.json is the simulator host's
// fixture too.  Generic names and values; no team data.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseMotorCatalog } from '../../shared/motorCatalog.ts';
import { configNameFromPath, parseRobotConfigXml } from '../../shared/robotConfigXml.ts';
import {
  SIM_ROBOT_XML_REL,
  SIM_UNITS,
  checkSimBindings,
  liveProvenance,
  newSimConfig,
  parseSimConfig,
  serializeSimConfig,
} from '../../shared/simConfig.ts';
import {
  buildDraft,
  checkDraft,
  cornerOf,
  defaultHint,
  guessMecanum,
  guessTank,
  leaveNeedsConfirm,
  mechanismFromKinetic,
  readActiveConfig,
  setupUnsaved,
} from '../../src/pages/code/sim/simSetupModel.ts';
import { newMechanism } from '../../src/mechanisms/types.ts';

const REPO = new URL('../../../', import.meta.url);
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, REPO)), 'utf8');
const catalog = parseMotorCatalog(JSON.parse(read('app/shared/motorCatalog.json'))).motors;
const configOf = (name) => parseRobotConfigXml(read(`robot/desktop/fixtures/config/${name}`), configNameFromPath(name)).config;
const ref = (name) => ({ name, source: 'file', file: SIM_ROBOT_XML_REL });
const GOLDEN = 'robot/desktop/fixtures/config/control-hub-expansion-hub.kinetic-sim.json';

/** A generic kinetic.project.json robot: what the Auto Builder and the Mechanisms page save. */
function project() {
  const lift = newMechanism('lift');
  lift.motors = [{ name: 'lift_left', direction: 'FORWARD', encoder: true }, { name: 'lift_right', direction: 'REVERSE', follower: true }];
  lift.limitSwitch = 'lift_bottom';
  lift.units = 'in';
  lift.ticksPerUnit = 100;
  lift.calibration = { zeroTicks: 0, topTicks: 2500, encoderSign: 1, horizontalTicks: null, measuredAt: '2026-01-01' };
  lift.physics.motor = 'rev-hd-hex-20-spur';
  lift.physics.gearing = 1;
  lift.physics.spoolDiameterIn = 1.4;
  lift.physics.movingMassLb = { value: 3.5, source: 'measured' };
  const arm = newMechanism('arm');
  arm.motors = [{ name: 'arm', direction: 'FORWARD', encoder: true }];
  arm.units = 'deg';
  arm.ticksPerUnit = 4;
  arm.calibration = { zeroTicks: 0, topTicks: 600, encoderSign: 1, horizontalTicks: 120, measuredAt: '2026-01-01' };
  arm.physics.gearing = 3;
  arm.physics.movingMassLb = { value: 1.2, source: 'estimated' };
  arm.physics.comOffsetIn = { x: 6, y: 0, z: 8, source: 'estimated' };
  const fly = newMechanism('flywheel');
  fly.motors = [{ name: 'flywheel', direction: 'FORWARD', encoder: true }];
  fly.physics.motor = 'gobilda-5203-6000';
  fly.physics.moiLbIn2 = { value: 4.2, source: 'measured' };
  const wrist = newMechanism('servo');
  wrist.servo = 'wrist';
  return {
    version: 1,
    robot: {
      widthIn: 17, lengthIn: 17.5, bumperIn: 0, drivetrain: 'mecanum', trackWidthIn: 14, wheelbaseIn: 12.5, wheelDiameterIn: 4.094,
      maxWheelSpeedIn: 60, motor: { rpm: 312, gearRatio: 1 }, massLb: 28, moiLbIn2: null, trackingOffset: { xIn: 0, yIn: 0 },
      provenance: { massLb: 'measured', wheelDiameterIn: 'datasheet' },
      mechanisms: [
        { name: 'Lift', xIn: 0, yIn: 0, headingDeg: 0, kinetic: lift },
        { name: 'Arm', xIn: 0, yIn: 0, headingDeg: 0, kinetic: arm },
        { name: 'Shooter', xIn: 0, yIn: 0, headingDeg: 0, kinetic: fly },
        { name: 'Wrist', xIn: 0, yIn: 0, headingDeg: 0, kinetic: wrist },
        { name: 'No setup', xIn: 0, yIn: 0, headingDeg: 0 },
      ],
    },
  };
}

test('drive motor names: corners and sides', () => {
  assert.equal(cornerOf('left_front_drive'), 'frontLeft');
  assert.equal(cornerOf('rightRear'), 'backRight');
  assert.equal(cornerOf('fr'), 'frontRight');
  assert.equal(cornerOf('BL_motor'), 'backLeft');
  assert.equal(cornerOf('left_drive'), null);
  assert.equal(cornerOf('lift_left'), null);
  assert.deepEqual(guessMecanum(['left_front_drive', 'left_back_drive', 'right_front_drive', 'right_back_drive', 'arm']), {
    frontLeft: 'left_front_drive', backLeft: 'left_back_drive', frontRight: 'right_front_drive', backRight: 'right_back_drive',
  });
  assert.equal(guessMecanum(['fl', 'fr', 'bl']), null);
  assert.equal(guessMecanum(['fl', 'frontLeft', 'fr', 'bl', 'br']), null);
  assert.deepEqual(guessTank(['left_drive', 'right_drive', 'arm']), { left: ['left_drive'], right: ['right_drive'] });
  assert.equal(guessTank(['lift_left', 'lift_right']), null);
});

test('a Control Hub alone with no saved Kinetic data: defaults, guesses, and what is left to choose', () => {
  const cfg = configOf('control-hub.xml');
  const { config, notes } = buildDraft({ configuration: cfg, ref: ref(cfg.name), project: null, catalog });
  assert.equal(config.drivetrain.type, 'mecanum');
  assert.deepEqual(config.drivetrain.motors, { frontLeft: 'left_front_drive', backLeft: 'left_back_drive', frontRight: 'right_front_drive', backRight: 'right_back_drive' });
  assert.deepEqual(config.odometry.kind, 'pinpoint');
  assert.equal(config.odometry.device, 'pinpoint');
  assert.deepEqual(config.imu, { device: 'imu', logo: 'UP', usb: 'FORWARD' });
  assert.deepEqual(Object.keys(config.motors).sort(), ['left_back_drive', 'left_front_drive', 'right_back_drive', 'right_front_drive']);
  assert.ok(Object.values(config.motors).every((m) => m.catalogId === null && m.custom === null));
  assert.deepEqual(config.servos, { claw: { kind: 'servo', rangeDeg: 270, secPer60Deg: 0.25 }, intake_roller: { kind: 'crServo', freeRpm: 50 } });
  assert.equal(config.provenance['robot.massLb'], 'default');
  assert.ok(notes.includes('Choose the model of 4 motors: the configuration does not say which gearbox they have.'), notes.join('\n'));

  const check = checkDraft(config, cfg);
  assert.equal(check.text, null);
  const errors = check.issues.filter((i) => i.level === 'error').map((i) => i.message);
  assert.ok(errors.includes('Choose the motor model of "left_front_drive".'), errors.join('\n'));
  assert.equal(errors.length, 4, errors.join('\n'));

  // form input: the four drive motors are goBILDA 312s
  for (const n of Object.keys(config.motors)) config.motors[n] = { catalogId: 'gobilda-5203-312', custom: null };
  const ok = checkDraft(config, cfg);
  assert.deepEqual(ok.issues, []);
  assert.ok(ok.text);
  assert.deepEqual(ok.bindings.map((b) => [b.device, b.to]), [
    ['left_front_drive', 'drivetrain'], ['left_back_drive', 'drivetrain'], ['right_front_drive', 'drivetrain'], ['right_back_drive', 'drivetrain'],
    ['claw', 'servo'], ['intake_roller', 'servo'], ['lift_bottom', 'inert'], ['arm_pot', 'inert'], ['imu', 'imu'], ['pinpoint', 'odometry'],
    ['Webcam 1', 'inert'],
  ]);
});

test('acceptance: a Control Hub plus Expansion Hub configuration plus form input binds every device', () => {
  const cfg = configOf('control-hub-expansion-hub.xml');
  const { config, notes } = buildDraft({ configuration: cfg, ref: ref(cfg.name), project: project(), catalog });
  // prefilled from kinetic.project.json
  assert.equal(config.robot.massLb, 28);
  assert.equal(config.provenance['robot.massLb'], 'measured');
  assert.equal(config.drivetrain.trackWidthIn, 14);
  assert.equal(config.provenance['drivetrain.wheelDiameterIn'], 'datasheet');
  assert.equal(config.motors.left_front_drive.catalogId, 'gobilda-5203-312');
  assert.equal(config.motors.lift_left.catalogId, 'rev-hd-hex-20-spur');
  assert.equal(config.motors.flywheel.catalogId, 'gobilda-5203-6000');
  assert.equal(config.motors.arm.catalogId, null, 'a Core Hex is not in the catalog');
  assert.deepEqual(config.mechanisms.map((m) => [m.name, m.plant]), [['Lift', 'elevator'], ['Arm', 'arm'], ['Shooter', 'flywheel']]);
  const lift = config.mechanisms[0];
  assert.deepEqual(lift.motors, ['lift_left', 'lift_right']);
  assert.equal(lift.encoder, 'lift_left');
  assert.equal(lift.travelIn, 25);
  assert.equal(config.provenance['mechanisms.Lift.travelIn'], 'measured');
  assert.deepEqual(lift.limitSwitches, [{ device: 'lift_bottom', at: 'min' }]);
  const arm = config.mechanisms[1];
  assert.equal(arm.comIn, 10);
  assert.deepEqual([arm.minDeg, arm.maxDeg, arm.startDeg], [-30, 120, -30]);
  assert.equal(config.odometry.kind, 'otos');
  assert.ok(notes.some((n) => n.startsWith('Filled 3 mechanisms')), notes.join('\n'));
  // a mechanism motor set to REVERSE on the Mechanisms page is mounted mirrored; the hub IMU's mounting is a default
  assert.equal(config.motors.lift_right.reversed, true);
  assert.equal('reversed' in config.motors.lift_left, false);
  assert.deepEqual([config.provenance['imu.logo'], config.provenance['imu.usb']], ['default', 'default']);

  // form input: the Core Hex arm motor typed by hand, and the OTOS offsets
  config.motors.arm = { catalogId: null, custom: { freeRpm: 125, stallTorqueNm: 3.2, stallCurrentA: 4.4, freeCurrentA: 0.3, encoderCountsPerRev: 288 } };
  config.provenance['motors.arm'] = 'typed';
  config.odometry.offsetXIn = -3;
  config.odometry.offsetYIn = 1.5;
  config.provenance['odometry.offsetXIn'] = 'typed';
  config.provenance['odometry.offsetYIn'] = 'typed';

  const check = checkDraft(config, cfg);
  assert.deepEqual(check.issues, []);
  assert.equal(check.bindings.length, cfg.devices.length);
  assert.deepEqual(Object.fromEntries(check.bindings.map((b) => [b.device, b.detail ? `${b.to}: ${b.detail}` : b.to])), {
    lift_left: 'mechanism: Lift',
    lift_right: 'mechanism: Lift',
    arm: 'mechanism: Arm',
    flywheel: 'mechanism: Shooter',
    wrist: 'servo',
    claw: 'servo',
    lift_bottom: 'limit: Lift (bottom)',
    sample_color: 'sensor: reads the floor under it, or what it faces',
    front_distance: 'sensor: measures the distance to the wall or object it faces',
    left_front_drive: 'drivetrain',
    left_back_drive: 'drivetrain',
    right_front_drive: 'drivetrain',
    right_back_drive: 'drivetrain',
    imu: 'imu',
    otos: 'odometry',
    limelight: 'inert: builds, and reports no detections until vision is simulated',
  });

  // the golden file (the simulator host's fixture): byte for byte
  assert.equal(check.text, read(GOLDEN).replace(/\r\n/g, '\n'));
});

test('round trip: parse(serialize(x)) is x, and serialize(parse(golden)) is the golden text', () => {
  const text = read(GOLDEN).replace(/\r\n/g, '\n');
  const p = parseSimConfig(JSON.parse(text));
  assert.equal(p.ok, true, JSON.stringify(p.issues));
  assert.deepEqual(p.issues, []);
  assert.equal(serializeSimConfig(p.config), text);
  const again = parseSimConfig(JSON.parse(serializeSimConfig(p.config)));
  assert.deepEqual(again.config, p.config);
  assert.deepEqual(p.config.units, SIM_UNITS);
  // an X-drive names its four corner motors as mecanum does, and round-trips
  const xraw = JSON.parse(text);
  xraw.drivetrain.type = 'xdrive';
  xraw.drivetrain.strafeEfficiency = 1;
  const xd = parseSimConfig(xraw);
  assert.equal(xd.ok, true, JSON.stringify(xd.issues));
  assert.equal(xd.config.drivetrain.type, 'xdrive');
  assert.deepEqual(xd.config.drivetrain.motors, p.config.drivetrain.motors);
  assert.deepEqual(parseSimConfig(JSON.parse(serializeSimConfig(xd.config))).config, xd.config);
  xraw.drivetrain.type = 'swerve';
  assert.equal(parseSimConfig(xraw).ok, false, 'swerve is not simulated yet');
  // tank, dead wheels, a simple plant, and an empty file round-trip too
  const c = newSimConfig({ name: 'x', source: 'robot', file: 'TeamCode/kinetic-sim-robot.xml' });
  c.drivetrain = { type: 'tank', motors: { left: ['l1', 'l2'], right: ['r1', 'r2'] }, wheelDiameterIn: 4, gearRatio: 1.5, trackWidthIn: 15, wheelbaseIn: 0, strafeEfficiency: 1 };
  c.odometry = {
    kind: 'deadWheels3',
    pods: [
      { encoder: 'l1', direction: 'forward', xIn: 0, yIn: 6, wheelDiameterIn: 1.26, ticksPerRev: 2000, reversed: false },
      { encoder: 'r1', direction: 'forward', xIn: 0, yIn: -6, wheelDiameterIn: 1.26, ticksPerRev: 2000, reversed: true },
      { encoder: 'l2', direction: 'strafe', xIn: -3, yIn: 0, wheelDiameterIn: 1.26, ticksPerRev: 2000, reversed: false },
    ],
  };
  c.mechanisms = [{ name: 'Turret', plant: 'simple', motors: ['t'], encoder: null, gearing: 10, moiLbIn2: 12, minDeg: -90, maxDeg: 90, startDeg: 0, limitSwitches: [] }];
  for (const n of ['l1', 'l2', 'r1', 'r2', 't']) c.motors[n] = { catalogId: 'gobilda-5203-435', custom: null };
  const back = parseSimConfig(JSON.parse(serializeSimConfig(c)));
  assert.equal(back.ok, true, JSON.stringify(back.issues));
  assert.deepEqual(back.config, c);
  const empty = newSimConfig({ name: '', source: 'file', file: 'TeamCode/kinetic-sim-robot.xml' });
  assert.deepEqual(parseSimConfig(JSON.parse(serializeSimConfig(empty))).config, empty);
});

test('the validator: versions, units, ranges, and one motor per job', () => {
  const golden = () => JSON.parse(read(GOLDEN));
  const errors = (raw) => {
    const p = parseSimConfig(raw);
    assert.equal(p.ok, false);
    return p.issues.filter((i) => i.level === 'error').map((i) => i.message);
  };
  assert.deepEqual(errors([]), ['The simulator file is not a JSON object.']);
  assert.deepEqual(errors({ ...golden(), format: 'x' }), ['This is not a kinetic-sim.json file (format must be "kinetic-sim").']);
  assert.deepEqual(errors({ ...golden(), version: 2 }), ['This simulator file was made by a newer Kinetic (version 2). Update Kinetic to use it.']);
  assert.deepEqual(errors({ ...golden(), version: undefined }), ['The simulator file has no valid version (expected 1).']);

  const g = golden();
  g.units.length = 'mm';
  assert.deepEqual(errors(g), ['units.length must be "in" in version 1.']);
  const w = golden();
  w.drivetrain.wheelDiameterIn = 40;
  w.robot.massLb = 0;
  assert.deepEqual(errors(w), [
    'robot.massLb is 0; it must be more than 0 and at most 200.',
    'drivetrain.wheelDiameterIn is 40; it must be at least 0.5 and at most 12.',
  ]);
  const twice = golden();
  twice.mechanisms[0].motors.push('left_front_drive');
  assert.deepEqual(errors(twice), ['The motor "left_front_drive" is in the drivetrain and the mechanism "Lift"; a motor drives one thing.']);
  const wheel = golden();
  wheel.drivetrain.motors.backRight = wheel.drivetrain.motors.frontRight;
  assert.deepEqual(errors(wheel), [`The motor "${wheel.drivetrain.motors.frontRight}" is chosen for two drive wheels; each wheel needs its own motor.`]);
  const enc = golden();
  enc.mechanisms[0].encoder = 'arm';
  assert.deepEqual(errors(enc), ['mechanisms.0.encoder "arm" must be one of the mechanism\'s motors.']);
  const arm = golden();
  arm.mechanisms[1].startDeg = 170;
  assert.deepEqual(errors(arm), ['mechanisms.1.startDeg must be between minDeg and maxDeg.']);
  const imu = golden();
  imu.imu.usb = 'DOWN';
  assert.deepEqual(errors(imu), ['imu.logo and imu.usb must face along different axes.']);
  const path = golden();
  path.configuration.file = '../outside.xml';
  assert.deepEqual(errors(path), ['configuration.file must be a path inside the project folder.']);
  const pods = golden();
  pods.odometry = { kind: 'deadWheels2', pods: [] };
  assert.deepEqual(errors(pods), ['odometry.pods must list 2 pods for deadWheels2.']);
  const amps = golden();
  amps.motors.arm.custom.freeCurrentA = 4.4;
  assert.deepEqual(errors(amps), ['motors.arm.custom.freeCurrentA must be less than stallCurrentA.']);
  const notMech = golden();
  notMech.motors.left_front_drive.reversed = true;
  assert.deepEqual(errors(notMech), ['motors.left_front_drive.reversed is for a mechanism\'s motors; "left_front_drive" is in no mechanism.']);
  const flag = golden();
  flag.motors.lift_right.reversed = 'yes';
  assert.deepEqual(errors(flag), ['motors.lift_right.reversed must be true or false.']);

  // a mirrored mechanism motor: read, kept, and written only when true
  const mirrored = golden();
  mirrored.motors.lift_right.reversed = true;
  mirrored.motors.lift_left.reversed = false;
  const mp = parseSimConfig(mirrored);
  assert.equal(mp.ok, true);
  assert.equal(mp.config.motors.lift_right.reversed, true);
  assert.equal('reversed' in mp.config.motors.lift_left, false);
  const text = serializeSimConfig(mp.config);
  assert.equal(JSON.parse(text).motors.lift_right.reversed, true);
  assert.equal('reversed' in JSON.parse(text).motors.lift_left, false);

  // unknown keys are warnings and are dropped
  const extra = golden();
  extra.someday = true;
  extra.robot.color = 'red';
  const p = parseSimConfig(extra);
  assert.equal(p.ok, true);
  assert.deepEqual(p.issues.map((i) => i.message), [
    'someday is not a version 1 setting; it was left out.',
    'robot.color is not a version 1 setting; it was left out.',
  ]);
  assert.equal('someday' in p.config, false);
});

test('binding messages: missing names, wrong kinds, and models of devices the configuration lacks', () => {
  const cfg = configOf('control-hub-expansion-hub.xml');
  const c = parseSimConfig(JSON.parse(read(GOLDEN))).config;
  c.drivetrain.motors.frontLeft = 'left_drive';
  c.mechanisms[0].limitSwitches = [{ device: 'claw', at: 'max' }];
  c.motors.old_motor = { catalogId: 'gobilda-5203-312', custom: null };
  delete c.servos.wrist;
  const { issues } = checkSimBindings(c, cfg.devices);
  assert.deepEqual(issues.map((i) => `${i.level}: ${i.message}`), [
    'warning: The drive motor "left_drive" is not in the configuration. The simulator creates it when the code asks for it.',
    'error: The limit switch of "Lift" "claw" is a servo (Servo) in the configuration, not a digital device or analog input.',
    'error: Set the speed of the servo "wrist".',
    'warning: "old_motor" has a motor model but is not in the configuration.',
  ]);
});

test('a re-opened file keeps its values and follows the configuration', () => {
  const cfg = configOf('control-hub-expansion-hub.xml');
  const existing = parseSimConfig(JSON.parse(read(GOLDEN))).config;
  existing.motors.gone = { catalogId: 'gobilda-5203-312', custom: null };
  delete existing.motors.flywheel;
  const { config, notes } = buildDraft({ configuration: cfg, ref: { name: 'Two Hubs', source: 'robot', file: SIM_ROBOT_XML_REL }, project: project(), catalog, existing });
  assert.equal(config.configuration.source, 'robot');
  assert.equal(config.motors.gone, undefined);
  assert.deepEqual(config.motors.flywheel, { catalogId: null, custom: null });
  assert.equal(config.robot.massLb, existing.robot.massLb);
  assert.deepEqual(notes, ['Left out the motor models of "gone": the configuration no longer has them.']);
});

test('a re-opened file drops the servos the configuration lost, and their provenance', () => {
  const cfg = configOf('control-hub-expansion-hub.xml');
  const existing = parseSimConfig(JSON.parse(read(GOLDEN))).config;
  existing.servos.old_servo = { kind: 'servo', rangeDeg: 180, secPer60Deg: 0.2 };
  existing.provenance['servos.old_servo'] = 'typed';
  existing.motors.gone = { catalogId: 'gobilda-5203-312', custom: null };
  existing.provenance['motors.gone'] = 'typed';
  const { config, notes } = buildDraft({ configuration: cfg, ref: { name: 'Two Hubs', source: 'robot', file: SIM_ROBOT_XML_REL }, project: null, catalog, existing });
  assert.equal(config.servos.old_servo, undefined);
  assert.deepEqual(notes, [
    'Left out the motor models of "gone": the configuration no longer has them.',
    'Left out the servo settings of "old_servo": the configuration no longer has them.',
  ]);
  assert.equal(config.provenance['servos.old_servo'], undefined);
  assert.equal(config.provenance['motors.gone'], undefined);
  assert.equal(config.provenance['servos.claw'], existing.provenance['servos.claw']);
});

test('the saved file keeps only provenance that names a value', () => {
  const golden = read(GOLDEN).replace(/\r\n/g, '\n');
  const c = parseSimConfig(JSON.parse(golden)).config;
  const live = { ...c.provenance };
  Object.assign(c.provenance, {
    'motors.removed': 'typed',
    'servos.removed': 'typed',
    'mechanisms.Removed.gearing': 'typed',
    'mechanisms.Lift.comIn': 'typed', // an arm field on a lift
    'odometry.pods.0.xIn': 'typed', // OTOS has no pods
    'odometry.forwardPodYIn': 'typed', // a Pinpoint field
    'imu.logo': 'typed',
    'robot.nothing': 'typed',
    other: 'typed',
  });
  c.imu = null;
  delete live['imu.logo'];
  delete live['imu.usb'];
  assert.deepEqual(liveProvenance(c), live);
  assert.equal(serializeSimConfig(c), golden.replace(/"imu": \{[^}]*\}/, '"imu": null').replace(/ {4}"imu\.(logo|usb)": "default",\n/g, ''));
  // a removed drivetrain, and a pod field that exists
  c.drivetrain = null;
  c.odometry = { kind: 'deadWheels2', pods: [{ encoder: 'arm', direction: 'forward', xIn: 0, yIn: 0, wheelDiameterIn: 1.26, ticksPerRev: 2000, reversed: false }] };
  c.provenance['odometry.pods.0.xIn'] = 'typed';
  const kept = Object.keys(liveProvenance(c));
  assert.ok(kept.includes('odometry.pods.0.xIn'));
  assert.ok(!kept.some((k) => k.startsWith('drivetrain.') || k.startsWith('odometry.offset')), kept.join(', '));
});

test('a motor or servo named "__proto__" or "constructor" is only a name', () => {
  const xml =
    '<Robot type="FirstInspires-FTC"><LynxUsbDevice name="P" serialNumber="(embedded)" parentModuleAddress="173">' +
    '<LynxModule name="Control Hub" port="173"><goBILDA5202SeriesMotor name="__proto__" port="0" />' +
    '<goBILDA5202SeriesMotor name="constructor" port="1" /><Servo name="__proto__" port="0" /></LynxModule></LynxUsbDevice></Robot>';
  const cfg = parseRobotConfigXml(xml, 'x').config;
  const { config } = buildDraft({ configuration: cfg, ref: ref('x'), project: null, catalog, existing: null });
  assert.equal(Object.getPrototypeOf(config.motors), Object.prototype);
  assert.deepEqual(Object.keys(config.motors).sort(), ['__proto__', 'constructor']);
  assert.deepEqual(Object.keys(config.servos), ['__proto__']);
  // with no model chosen yet, both motors need one: the inherited "constructor" does not count as a model
  const check = checkDraft(config, cfg);
  assert.deepEqual(check.issues.filter((i) => i.level === 'error').map((i) => i.message), [
    'Choose the motor model of "__proto__".',
    'Choose the motor model of "constructor".',
  ]);
  config.motors.__proto__.catalogId = 'gobilda-5203-312';
  config.motors.constructor.catalogId = 'gobilda-5203-312';
  const done = checkDraft(config, cfg);
  assert.deepEqual(done.issues, []);
  // the file round-trips with the names as plain keys
  const back = parseSimConfig(JSON.parse(done.text));
  assert.equal(back.ok, true, JSON.stringify(back.issues));
  assert.deepEqual(Object.keys(back.config.motors).sort(), ['__proto__', 'constructor']);
  assert.equal(Object.getPrototypeOf(back.config.servos), Object.prototype);
  assert.deepEqual(back.config.servos.__proto__, config.servos.__proto__);
  // a re-opened file keeps them
  const again = buildDraft({ configuration: cfg, ref: ref('x'), project: null, catalog, existing: back.config });
  assert.deepEqual(again.notes, []);
  assert.equal(again.config.motors.__proto__.catalogId, 'gobilda-5203-312');
});

test("the robot's active configuration answer", () => {
  const xml = '<Robot type="FirstInspires-FTC" />';
  assert.deepEqual(readActiveConfig(200, JSON.stringify({ name: 'Robot A', file: 'Robot A.xml', modified: 1, xml })), { name: 'Robot A', xml });
  assert.deepEqual(readActiveConfig(404, 'Not found: /api/config/active'), {
    error: 'The robot\'s Kinetic library cannot send its active configuration. Update the Kinetic library, or use "Choose a file on the robot" instead.',
  });
  assert.deepEqual(readActiveConfig(404, 'The robot has no active configuration'), {
    error: 'The robot has no active configuration. Choose a saved configuration on the robot first.',
  });
  assert.deepEqual(readActiveConfig(503, 'Competition mode is on, so Kinetic does not read robot files (R704)'), {
    error: 'Competition mode is on, so Kinetic does not read robot files (R704).',
  });
  assert.deepEqual(readActiveConfig(500, ''), { error: 'The robot answered 500.' });
  for (const body of ['not json', '[]', '{"name":"x"}', '{"name":1,"xml":"x"}']) {
    assert.deepEqual(readActiveConfig(200, body), { error: 'The robot sent an unexpected answer for its active configuration.' }, body);
  }
});

test('mechanism prefill: servo positions and motorless setups are skipped; defaults are tagged', () => {
  assert.equal(mechanismFromKinetic('Wrist', newMechanism('servo'), catalog), null);
  assert.equal(mechanismFromKinetic('Empty', newMechanism('lift'), catalog), null);
  const roller = newMechanism('roller');
  roller.motors = [{ name: 'intake', direction: 'FORWARD' }];
  const got = mechanismFromKinetic('Intake', roller, catalog);
  assert.deepEqual(got.mechanism, { name: 'Intake', plant: 'simple', motors: ['intake'], encoder: null, gearing: 1, limitSwitches: [], moiLbIn2: 10, minDeg: null, maxDeg: null, startDeg: 0 });
  assert.equal(got.provenance['mechanisms.Intake.moiLbIn2'], 'default');
});

test('a load or pull is unsaved until Save, and leaving asks only then', () => {
  const cfg = configOf('control-hub-expansion-hub.xml');
  const xml = read('robot/desktop/fixtures/config/control-hub-expansion-hub.xml');
  const { config } = buildDraft({ configuration: cfg, ref: ref(cfg.name), project: project(), catalog });
  const check = checkDraft(config, cfg);
  // nothing in the project yet: a pulled configuration is unsaved
  assert.equal(setupUnsaved(null, check.serialized, xml), true);
  // after Save (or when the form shows what the project holds): not unsaved
  const saved = { text: check.serialized, xml };
  assert.equal(setupUnsaved(saved, check.serialized, xml), false);
  // an edit, or another configuration pulled in its place, is unsaved again
  config.robot.massLb = 30;
  assert.equal(setupUnsaved(saved, checkDraft(config, cfg).serialized, xml), true);
  assert.equal(setupUnsaved(saved, check.serialized, xml.replace('lift_left', 'lift_main')), true);
  // an empty form has nothing to lose
  assert.equal(setupUnsaved(null, null, null), false);
  // the draft text exists while errors block Save
  config.robot.massLb = -1;
  const bad = checkDraft(config, cfg);
  assert.equal(bad.text, null);
  assert.ok(bad.serialized.includes('"massLb": -1'));

  assert.equal(leaveNeedsConfirm('code', 'code', 'dashboard', true), true);
  assert.equal(leaveNeedsConfirm('code', 'code', 'dashboard', false), false);
  assert.equal(leaveNeedsConfirm('code', 'code', 'code', true), false, 'new params on the same page stay');
  assert.equal(leaveNeedsConfirm('code', 'docs', 'dashboard', true), false, 'only leaving the form page asks');
});

test('every default the draft prefills has a short measure hint', () => {
  const drafts = [
    buildDraft({ configuration: configOf('control-hub.xml'), ref: ref('a'), project: null, catalog }).config,
    buildDraft({ configuration: configOf('control-hub-expansion-hub.xml'), ref: ref('b'), project: null, catalog }).config,
    buildDraft({ configuration: configOf('control-hub-expansion-hub.xml'), ref: ref('c'), project: project(), catalog }).config,
  ];
  let defaults = 0;
  for (const c of drafts) {
    for (const [path, p] of Object.entries(c.provenance)) {
      if (p !== 'default') continue;
      defaults++;
      // a servo's provenance covers its fields; the form asks per field
      const paths = path.startsWith('servos.') ? (c.servos[path.slice(7)].kind === 'servo' ? [`${path}.rangeDeg`, `${path}.secPer60Deg`] : [`${path}.freeRpm`]) : [path];
      for (const at of paths) {
        const h = defaultHint(at);
        assert.ok(h && h.length <= 70 && /[.]$/.test(h), `${at}: ${h}`);
      }
    }
  }
  assert.ok(defaults > 10, `${defaults}`);
  // the paths the form builds when the team picks a kind, adds a mechanism, or types a motor
  for (const at of ['odometry.pods.0.xIn', 'odometry.pods.2.ticksPerRev', 'mechanisms.My.Lift.travelIn', 'mechanisms.Arm.startDeg', 'motors.arm.custom.stallTorqueNm', 'drivetrain.gearRatio']) {
    assert.ok(defaultHint(at), at);
  }
  assert.equal(defaultHint('motors.arm'), null);
  assert.equal(defaultHint('imu.device'), null);
});

test('X-drive: an Auto Builder X-drive stays an X-drive through Save and re-open', () => {
  const cfg = configOf('control-hub.xml');
  const p = project();
  p.robot.drivetrain = 'xdrive';
  const { config, notes } = buildDraft({ configuration: cfg, ref: ref(cfg.name), project: p, catalog });
  assert.equal(config.drivetrain.type, 'xdrive');
  assert.deepEqual(config.drivetrain.motors, { frontLeft: 'left_front_drive', backLeft: 'left_back_drive', frontRight: 'right_front_drive', backRight: 'right_back_drive' });
  assert.equal(config.drivetrain.strafeEfficiency, 1);
  assert.ok(!notes.some((n) => n.includes('X-drive')), notes.join('\n'));
  // saved, read back, and re-opened in the form: still an X-drive with corner motors and no sideways loss
  const saved = parseSimConfig(JSON.parse(serializeSimConfig(config)));
  assert.equal(saved.ok, true, JSON.stringify(saved.issues));
  assert.deepEqual(saved.config.drivetrain, config.drivetrain);
  const reopened = buildDraft({ configuration: cfg, ref: ref(cfg.name), project: p, catalog, existing: saved.config }).config;
  assert.deepEqual(reopened.drivetrain, config.drivetrain);
  // an X-drive file re-opened against a mecanum Auto Builder robot keeps the file's type
  p.robot.drivetrain = 'mecanum';
  assert.equal(buildDraft({ configuration: cfg, ref: ref(cfg.name), project: p, catalog, existing: saved.config }).config.drivetrain.type, 'xdrive');
  p.robot.drivetrain = 'swerve';
  const swerve = buildDraft({ configuration: cfg, ref: ref(cfg.name), project: p, catalog });
  assert.equal(swerve.config.drivetrain, null);
  assert.ok(swerve.notes.some((n) => n.startsWith('The Auto Builder robot is a swerve drive')), swerve.notes.join('\n'));
});

test('Mounted mirrored: a mechanism motor writes reversed only when true', () => {
  const cfg = configOf('control-hub-expansion-hub.xml');
  const { config } = buildDraft({ configuration: cfg, ref: ref(cfg.name), project: project(), catalog });
  config.motors.arm = { catalogId: 'rev-hd-hex-20-spur', custom: null };
  config.motors.lift_right.reversed = true;
  const check = checkDraft(config, cfg);
  assert.deepEqual(check.issues.filter((i) => i.level === 'error'), []);
  const saved = JSON.parse(check.text);
  assert.deepEqual(saved.motors.lift_right, { catalogId: 'rev-hd-hex-20-spur', custom: null, reversed: true });
  assert.equal('reversed' in saved.motors.lift_left, false);
  assert.equal(parseSimConfig(saved).config.motors.lift_right.reversed, true);
  // a flag left on a motor that left its mechanism blocks Save (the form clears it when the motor is unchecked)
  config.mechanisms[0].motors = ['lift_left'];
  assert.ok(checkDraft(config, cfg).issues.some((i) => i.path === 'motors.lift_right.reversed' && i.level === 'error'));
});

test('leaving the setup: one shared leave guard, and the card hosts ask before tabs or projects close it', () => {
  const src = (rel) => read(`app/src/${rel}`);
  for (const rel of ['pages/code/sim/SimSetup.tsx', 'pages/mechanisms/SaveStep.tsx', 'pages/DriveTuningPage.tsx']) {
    assert.match(src(rel), /guardLeave\(\{/, rel);
    assert.doesNotMatch(src(rel), /useNav\.subscribe\(/, `${rel} uses lib/nav's guard, not its own copy`);
  }
  assert.match(src('tuning/TestControls.tsx'), /onPageLeft\(/);
  assert.doesNotMatch(src('tuning/TestControls.tsx'), /function onLeave\(/);
  const card = src('pages/code/BuildDeployCard.tsx');
  assert.match(card, /hasUnsavedSimSetup\(\)/);
  assert.match(card, /confirmLeaveSimSetup\(\)/);
  assert.match(card, /onChange=\{setTab\}/, 'the tabs switch through the guarded setter');
  assert.match(card, /onSetup=\{setSetupOpen\}/, 'hiding the setup goes through the guarded setter');
  const page = src('pages/CodePage.tsx');
  assert.match(page, /confirmLeaveSimSetup\(\)\.then\(\(ok\) => ok && open\(\)\)/, 'switching projects asks first');
});
