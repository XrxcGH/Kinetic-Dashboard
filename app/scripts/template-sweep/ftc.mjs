// The settings template-sweep.mjs runs on the FTC template: each one a robot that a team could build and describe
// correctly. LOW and HIGH come from the min and max of each @KineticTunable, with the partner values in PARTNERS.
import fs from 'node:fs';
import path from 'node:path';
import { normalizeAuto, normalizeProject } from '../../src/autobuilder/modelParse.ts';
import { serializeAuto, serializeProject } from '../../src/autobuilder/modelSerialize.ts';
import { listConstants } from './java.mjs';

export const template = {
  repo: 'XrxcGH/Kinetic-FTC-Template',
  constants: 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/RobotConstants.java',
  rootClass: 'RobotConstants',
  test: ['./gradlew', '--no-daemon', ':TeamCode:testDebugUnitTest', '--continue'],
  results: 'TeamCode/build/test-results/testDebugUnitTest',
  base: { 'Team.NUMBER': '"12345"' },
};

export const leftOut = [];

const ASSETS = 'TeamCode/src/main/assets/kinetic';
const PROJECT = `${ASSETS}/kinetic.project.json`;
const MECHANISMS = ['Lift', 'Arm', 'Flywheel', 'Turret', 'Intake', 'Claw'];
const DRIVETRAINS = ['mecanum', 'xdrive', 'tank'];
const LOCALIZERS = ['pinpoint', 'otos', 'deadWheels3', 'deadWheels2', 'driveEncoders', 'auto'];

// ------------------------------------------------------------------------------------------------ values

const num = (v) => (Number.isInteger(v) ? `${v}.0` : String(v));
const str = (s) => JSON.stringify(s);
const on = (m) => ({ [`Mechanisms.${m}.ENABLED`]: 'true' });
const localizer = (t) => ({ 'Localizer.TYPE': str(t) });
const vision = { 'Vision.ENABLED': 'true' };
const limelight = { ...vision, 'Vision.BACKEND': str('limelight') };
const forward = 'DcMotorSimple.Direction.FORWARD';

/** `{ MAX_IN: 10 }` under 'Mechanisms.Lift' as constants with double literals. */
const at = (prefix, values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [`${prefix}.${k}`, num(v)]));
const lift = (values) => ({ ...on('Lift'), ...at('Mechanisms.Lift', values) });
const arm = (values) => ({ ...on('Arm'), ...at('Mechanisms.Arm', values) });
const turret = (values) => ({ ...on('Turret'), ...at('Mechanisms.Turret', values) });
const claw = (values) => ({ ...on('Claw'), ...at('Mechanisms.Claw', values) });
const flywheel = (values) => ({ ...on('Flywheel'), ...at('Mechanisms.Flywheel', values) });
const intake = (values) => ({ ...on('Intake'), ...at('Mechanisms.Intake', values) });

// ------------------------------------------------------------------------------------------------ partners

const liftGoals = (STOW_IN, INTAKE_IN, SCORE_IN) => ({ STOW_IN, INTAKE_IN, SCORE_IN });
const armGoals = (STOW_DEG, INTAKE_DEG, SCORE_DEG) => ({ STOW_DEG, INTAKE_DEG, SCORE_DEG });
const rpm = (IDLE_RPM, SHOT_RPM) => ({ IDLE_RPM, SHOT_RPM });
const powers = (IN_POWER, OUT_POWER, HOLD_POWER) => ({ IN_POWER, OUT_POWER, HOLD_POWER });

/**
 * Where an end of a range is not valid alone (a minimum above the maximum, a goal outside the limits, or zero as a
 * speed): the values that go with it, or the nearest valid value in its place. Keys are relative to the class.
 */
const PARTNERS = {
  'Drive.TELEOP_DRIVE_SPEED': { low: { TELEOP_DRIVE_SPEED: 0.05 } },
  'Drive.TELEOP_TURN_SPEED': { low: { TELEOP_TURN_SPEED: 0.05 } },
  'Localizer.PAR_LEFT_Y_IN': { low: { TYPE: str('deadWheels2') } },
  'Localizer.PAR_RIGHT_Y_IN': { high: { PAR_RIGHT_Y_IN: 20, PAR_LEFT_Y_IN: 24 } },
  'Mechanisms.Lift.MIN_IN': { high: { MIN_IN: 99, MAX_IN: 100, ...liftGoals(99.1, 99.2, 99.8) } },
  'Mechanisms.Lift.MAX_IN': { low: { MAX_IN: 1, ...liftGoals(0.2, 0.3, 0.8) } },
  'Mechanisms.Lift.MAX_POWER': { low: { MAX_POWER: 0.05 } },
  'Mechanisms.Lift.HOME_VOLTS': { low: { HOME_VOLTS: 0.1 } },
  'Mechanisms.Lift.STOW_IN': { low: { MIN_IN: -5 }, high: { MAX_IN: 100 } },
  'Mechanisms.Lift.INTAKE_IN': { low: { MIN_IN: -5 }, high: { MAX_IN: 100 } },
  'Mechanisms.Lift.SCORE_IN': { low: { MIN_IN: -5 }, high: { MAX_IN: 100 } },
  'Mechanisms.Arm.MIN_DEG': { high: { MIN_DEG: 359, MAX_DEG: 360, ...armGoals(359, 359.5, 360) } },
  'Mechanisms.Arm.MAX_DEG': { low: { MAX_DEG: 1, ...armGoals(0, 0.5, 1) } },
  'Mechanisms.Arm.MAX_POWER': { low: { MAX_POWER: 0.05 } },
  'Mechanisms.Arm.HOME_VOLTS': { low: { HOME_VOLTS: 0.1 } },
  'Mechanisms.Arm.STOW_DEG': { low: { MIN_DEG: -180 }, high: { MAX_DEG: 360 } },
  'Mechanisms.Arm.INTAKE_DEG': { low: { MIN_DEG: -180 }, high: { MAX_DEG: 360 } },
  'Mechanisms.Arm.SCORE_DEG': { low: { MIN_DEG: -180 }, high: { MAX_DEG: 360 } },
  'Mechanisms.Turret.MIN_DEG': { high: { MIN_DEG: 0 } },
  'Mechanisms.Turret.MAX_DEG': { low: { MAX_DEG: 0 } },
  'Mechanisms.Turret.MAX_POWER': { low: { MAX_POWER: 0.05 } },
  'Mechanisms.Turret.FORWARD_DEG': { low: { MIN_DEG: -360 }, high: { MAX_DEG: 360 } },
  'Mechanisms.Flywheel.MAX_POWER': { low: { MAX_POWER: 0.05 } },
  'Mechanisms.Flywheel.MAX_RPM': { low: rpm(50, 100) },
  'Mechanisms.Flywheel.SHOT_RPM': { low: rpm(0, 10), high: { MAX_RPM: 10000 } },
  'Mechanisms.Flywheel.IDLE_RPM': { high: { MAX_RPM: 10000, SHOT_RPM: 10000 } },
  'Mechanisms.Intake.MAX_POWER': { low: { MAX_POWER: 0.05 } },
  'Mechanisms.Intake.IN_POWER': { low: powers(-1, 0.6, -0.1) },
  'Mechanisms.Intake.OUT_POWER': { high: powers(-0.9, 1, -0.1) },
  'Mechanisms.Intake.HOLD_POWER': { low: powers(-0.9, 0.6, -1) },
  'Mechanisms.Claw.MIN_POSITION': { high: { MIN_POSITION: 0.99, OPEN_POSITION: 1, CLOSED_POSITION: 0.99 } },
  'Mechanisms.Claw.MAX_POSITION': { low: { MAX_POSITION: 0.01, OPEN_POSITION: 0.01, CLOSED_POSITION: 0 } },
  'Vision.WEBCAM_WIDTH_PX': { low: { WEBCAM_HEIGHT_PX: 120 }, high: { WEBCAM_HEIGHT_PX: 1080 } },
  'Vision.WEBCAM_HEIGHT_PX': { low: { WEBCAM_WIDTH_PX: 160 }, high: { WEBCAM_WIDTH_PX: 1920 } },
};

/** What has to be on for the robot to read a constant at all. */
function context(name) {
  const [group, mechanism, field] = name.split('.');
  if (group === 'Mechanisms') return { ...on(mechanism), ...(field === 'SENSOR_DISTANCE_CM' ? { 'Mechanisms.Intake.HAS_SENSOR': 'true' } : {}) };
  if (group === 'Vision') {
    if (mechanism === 'PIPELINE') return limelight;
    return { ...vision, ...(mechanism.startsWith('FUSION_') || mechanism === 'MAX_FRAME_AGE_MS' ? { 'Vision.FUSION_ENABLED': 'true' } : {}) };
  }
  if (group === 'Localizer') {
    if (mechanism.startsWith('OTOS_')) return localizer('otos');
    if (mechanism.startsWith('PAR_') || mechanism.startsWith('PERP_') || mechanism.startsWith('DEAD_WHEEL_')) return localizer('deadWheels3');
  }
  return {};
}

/** Typed ticks go with a custom part, as the template's own notes say. */
const CUSTOM = {
  'Drive.TICKS_PER_REV': { 'Setup.DRIVE_MOTOR': str('custom') },
  'Localizer.PINPOINT_POD_TICKS_PER_MM': { 'Setup.ODOMETRY_POD': str('custom') },
  'Localizer.DEAD_WHEEL_TICKS_PER_IN': { 'Setup.ODOMETRY_POD': str('custom') },
};

// ------------------------------------------------------------------------------------------------ files

const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');

/** Saves kinetic.project.json as the Auto Builder writes it, after `change` edits the loaded project. */
const saveProject = (change = () => {}) => (dir) => {
  const raw = JSON.parse(read(dir, PROJECT));
  change(raw);
  const r = normalizeProject(raw);
  if (!r.ok) throw new Error(`The project cannot be read: ${r.error}`);
  fs.writeFileSync(path.join(dir, PROJECT), serializeProject(r.value));
};

const drivetrain = (id) => (raw) => {
  raw.robot.drivetrain = id;
  delete raw.holonomic; // absent, it follows the drivetrain
};

/** The drivetrain alone, as New project writes it. */
const pick = (id) => (id === 'mecanum' ? {} : { jsonFile: PROJECT, json: drivetrain(id) });

const typedSettings = (id) => (raw) => {
  drivetrain(id)(raw);
  Object.assign(raw.robot, { widthIn: 16, lengthIn: 17, massLb: 34, maxWheelSpeedIn: 58, strafeMultiplier: 0.88 });
  Object.assign(raw.robot.provenance, { maxWheelSpeedIn: 'measured', massLb: 'measured', strafeMultiplier: 'measured' });
  raw.controller.feedforward = { kV: 0.19, kA: 0.02, kStatic: 0.7, units: 'volts' };
  raw.fieldSizeIn = 144;
};

const followPath = (name) => ({ type: 'path', path: name });
const named = (name) => ({ type: 'named', name });

function writeAuto(dir, name, children, folder = 'Examples') {
  const r = normalizeAuto({ version: 1, name, folder, startingPose: null, resetPose: true, command: { type: 'sequential', children } });
  if (!r.ok) throw new Error(`${name}: ${r.error}`);
  fs.writeFileSync(path.join(dir, ASSETS, 'autos', `${name}.kauto`), serializeAuto(r.value));
}

/** Deletes the shipped autos, then saves these. */
const autos = (...list) => (dir) => {
  const folder = path.join(dir, ASSETS, 'autos');
  for (const f of fs.readdirSync(folder)) if (f.endsWith('.kauto')) fs.rmSync(path.join(folder, f));
  for (const [name, children, sub] of list) writeAuto(dir, name, children, sub);
};

// ------------------------------------------------------------------------------------------------ the list

export function settings(dir) {
  const constants = listConstants(read(dir, template.constants), template.rootClass);
  const shipped = Object.fromEntries(constants.map((c) => [c.path, template.base[c.path] ?? c.value]));
  const equal = (name, v) => shipped[name] === v || (Number.isFinite(Number(v)) && Number(shipped[name]) === Number(v));
  const entries = [];
  leftOut.length = 0;
  const skip = (setting, reason) => leftOut.push({ setting, reason });

  /** Adds an entry. Values that are the shipped ones are dropped; an entry with nothing left is listed as left out. */
  const add = (group, name, set = {}, extra = {}) => {
    const changed = Object.fromEntries(Object.entries(set).filter(([k, v]) => !equal(k, v)));
    if (!Object.keys(changed).length && !extra.json && !extra.edit) skip(name, 'it is the shipped value, which every other run has');
    else entries.push({ name, group, set: changed, ...extra });
  };
  const single = (name, set, extra) => add('single', name, set, extra);

  skip('Team.NUMBER 12345', 'every run has it: it is applied before each entry');
  skip('tank with two motors and tank with four', 'no constant or file says how many: the Robot Controller configuration does, and the tests build their own');

  // drivetrain and localizer
  for (const d of DRIVETRAINS) {
    for (const t of LOCALIZERS) {
      const name = `${d} with the ${t} localizer`;
      if (d === 'mecanum' && t === 'pinpoint') skip(name, 'the shipped robot, which every other run starts from');
      else single(name, localizer(t), pick(d));
    }
  }

  // mechanisms
  const allOn = Object.assign({}, ...MECHANISMS.map(on));
  for (const m of MECHANISMS) single(`${m} alone`, on(m));
  for (const m of MECHANISMS) single(`every mechanism but ${m}`, { ...allOn, [`Mechanisms.${m}.ENABLED`]: 'false' });
  single('every mechanism on', allOn);
  single('every mechanism off', { 'Mechanisms.Lift.ENABLED': 'false' });
  single('lift with one motor', { ...on('Lift'), 'Mechanisms.Lift.HAS_RIGHT_MOTOR': 'false' });
  single('flywheel with a follower', { ...on('Flywheel'), 'Mechanisms.Flywheel.HAS_FOLLOWER': 'true' });
  single('intake with a sensor', { ...on('Intake'), 'Mechanisms.Intake.HAS_SENSOR': 'true' });
  single('claw reversed', { ...on('Claw'), 'Mechanisms.Claw.REVERSED': 'true' });
  single('lift switch that reads true when pressed', { ...on('Lift'), 'Mechanisms.Lift.LIMIT_PRESSED_STATE': 'true' });
  single('lift without a switch', { ...on('Lift'), 'Mechanisms.Lift.HAS_LIMIT_SWITCH': 'false' });
  single('arm with a switch', { ...on('Arm'), 'Mechanisms.Arm.HAS_LIMIT_SWITCH': 'true' });
  single('arm switch that reads true when pressed', { ...on('Arm'), 'Mechanisms.Arm.HAS_LIMIT_SWITCH': 'true', 'Mechanisms.Arm.LIMIT_PRESSED_STATE': 'true' });

  // configuration names
  const device = (k) => JSON.parse(shipped[`Hardware.${k}`]);
  single('every device renamed', Object.fromEntries(constants.filter((c) => c.path.startsWith('Hardware.')).map((c) => [c.path, str(`my ${JSON.parse(c.value)}`)])));
  single('one name for both intake servos', { ...on('Intake'), 'Mechanisms.Intake.USE_SERVOS': 'true', 'Hardware.INTAKE_SERVO_RIGHT': str(device('INTAKE_SERVO_LEFT')) });
  const pod = (motor) => ({ ...localizer('deadWheels3'), 'Hardware.PERP': str(device(motor)) });
  for (const motor of ['FRONT_LEFT', 'FRONT_RIGHT', 'BACK_LEFT', 'BACK_RIGHT']) single(`dead wheel on the port of ${motor}`, pod(motor));
  for (const [motor, mechanism] of [
    ['INTAKE', on('Intake')],
    ['LIFT_RIGHT', on('Lift')],
    ['FLYWHEEL_FOLLOWER', { ...on('Flywheel'), 'Mechanisms.Flywheel.HAS_FOLLOWER': 'true' }],
  ]) {
    single(`dead wheel on the port of ${motor}, mechanism on`, { ...pod(motor), ...mechanism });
    single(`dead wheel on the port of ${motor}, mechanism off`, pod(motor));
  }

  // vision
  single('vision with a webcam', vision);
  single('vision with a Limelight', limelight);
  single('vision on auto', { ...vision, 'Vision.BACKEND': str('auto') });
  single('Limelight pipeline 9', { ...limelight, 'Vision.PIPELINE': '9' });
  skip('Limelight pipeline 0 and fusion off', 'the shipped values: the entries "vision with a Limelight" and "vision with a webcam" have them');
  single('vision fusion on', { ...vision, 'Vision.FUSION_ENABLED': 'true' });
  single('camera at the back', { ...vision, ...at('Vision', { CAMERA_YAW_DEG: 180, CAMERA_FORWARD_IN: -6 }) });
  single('camera rolled 90', { ...vision, ...at('Vision', { CAMERA_ROLL_DEG: 90 }) });
  single('camera pitch -110', { ...vision, ...at('Vision', { CAMERA_PITCH_DEG: -110 }) });
  single('camera pitch -60', { ...vision, ...at('Vision', { CAMERA_PITCH_DEG: -60 }) });

  // top wheel speed, the same in the constants and in the project: free rpm / 60 / ratio * pi * diameter
  for (const [speed, motorRpm, wheel, ratio] of [
    [20, 117, 4.094, 1.25], [48, 312, 3.0, 1.02], [62, 312, 3.78, 1], [70, 312, 4.094, 0.955], [86, 435, 3.78, 1], [110, 435, 4.094, 0.85],
  ]) {
    single(`top wheel speed ${speed} in/s`, { 'Setup.DRIVE_MOTOR': str(`gobilda-5203-${motorRpm}`), ...at('Drive', { WHEEL_DIAMETER_IN: wheel, GEAR_RATIO: ratio }) }, {
      edit: saveProject((raw) => {
        Object.assign(raw.robot, { motor: { rpm: motorRpm, gearRatio: ratio }, wheelDiameterIn: wheel, maxWheelSpeedIn: speed });
        raw.robot.provenance.maxWheelSpeedIn = 'measured';
      }),
    });
  }

  // motors and wheels
  for (const id of ['gobilda-5203-312', 'gobilda-5203-435', 'gobilda-5203-117', 'sdk']) single(`drive motor ${id}`, { 'Setup.DRIVE_MOTOR': str(id) });
  single('drive motor custom', { 'Setup.DRIVE_MOTOR': str('custom'), 'Drive.TICKS_PER_REV': '537.7' });
  for (const d of [2.0, 3.0, 3.78, 4.094, 6.0]) single(`wheel diameter ${d} in`, at('Drive', { WHEEL_DIAMETER_IN: d }));

  // lift, arm, turret, claw, flywheel, and intake
  single('lift range 10 in', lift({ MAX_IN: 10, SCORE_IN: 8 }));
  single('lift range 25 in', { 'Mechanisms.Lift.MAX_IN': '25.0' });
  single('lift range 60 in', lift({ MAX_IN: 60, SCORE_IN: 55 }));
  single('lift lowest -2 in', lift({ MIN_IN: -2 }));
  single('lift goals close to both ends', lift(liftGoals(0.1, 0.2, 24.9)));
  single('lift 20 ticks per inch', lift({ TICKS_PER_IN: 20 }));
  single('lift 600 ticks per inch', lift({ TICKS_PER_IN: 600 }));
  single('arm -45 to 45', arm({ MIN_DEG: -45, MAX_DEG: 45, ...armGoals(-40, -30, 40) }));
  single('arm 0 to 90', arm({ MAX_DEG: 90, SCORE_DEG: 85 }));
  single('arm 0 to 270', arm({ MAX_DEG: 270, SCORE_DEG: 240 }));
  single('arm level at its lowest angle', arm({ HORIZONTAL_DEG: 0 }));
  single('arm level at its highest angle', arm({ HORIZONTAL_DEG: 180 }));
  single('turret -180 to 180', turret({ MIN_DEG: -180, MAX_DEG: 180 }));
  single('turret 0 to 90', turret({ MIN_DEG: 0, MAX_DEG: 90 }));
  single('turret forward at 90', turret({ FORWARD_DEG: 90 }));
  single('claw 0.1 to 0.5', claw({ MIN_POSITION: 0.1, MAX_POSITION: 0.5, OPEN_POSITION: 0.45, CLOSED_POSITION: 0.15 }));
  single('claw 0.5 to 0.9', claw({ MIN_POSITION: 0.5, MAX_POSITION: 0.9, OPEN_POSITION: 0.85, CLOSED_POSITION: 0.55 }));
  single('claw opens below closed', claw({ OPEN_POSITION: 0.3, CLOSED_POSITION: 0.6 }));
  single('flywheel to 500 rpm', flywheel({ MAX_RPM: 500, ...rpm(200, 450) }));
  single('flywheel to 6000 rpm', flywheel({ MAX_RPM: 6000 }));
  single('intake powers reversed', intake(powers(-0.9, 0.6, -0.1)));

  // speeds
  for (const [name, values] of [
    ['Drive.TELEOP_DRIVE_SPEED', [0.3, 1]], ['Drive.TELEOP_TURN_SPEED', [0.3, 1]], ['Drive.SLOW_MODE_SCALE', [0.05, 1]],
    ['Controls.STICK_DEADBAND', [0, 0.2]], ['Auto.COMMAND_TIMEOUT_S', [0.5, 30]],
  ]) {
    for (const v of values) single(`${name} ${v}`, { [name]: num(v) });
  }

  // controls: one button at a time, each to one that neither driver uses
  single('operator on gamepad 1', { 'Controls.OPERATOR_GAMEPAD': '1' });
  single('robot-centric drive', { 'Drive.FIELD_CENTRIC': 'false' });
  for (const [action, button, extra] of [
    ['DRIVER_SLOW_MODE', 'LEFT_TRIGGER'], ['DRIVER_RESET_HEADING', 'START'], ['DRIVER_TOGGLE_FIELD_CENTRIC', 'RIGHT_STICK_BUTTON'],
    ['OPERATOR_INTAKE', 'B'], ['OPERATOR_EJECT', 'X'], ['OPERATOR_SCORE', 'DPAD_LEFT'], ['OPERATOR_STOW', 'DPAD_RIGHT'],
    ['OPERATOR_REHOME', 'START'], ['OPERATOR_TURRET_ZERO', 'B', on('Turret')],
  ]) {
    single(`${action} on ${button}`, { [`Controls.${action}`]: `Button.${button}`, ...extra });
  }

  // alliance, hub facings (the hub IMU gives the drive encoder localizer its heading), and team
  single('alliance BLUE', { 'Field.ALLIANCE': 'Alliance.BLUE' });
  for (const [logo, usb] of [['UP', 'RIGHT'], ['DOWN', 'FORWARD'], ['FORWARD', 'UP'], ['BACKWARD', 'UP'], ['LEFT', 'UP'], ['RIGHT', 'UP']]) {
    single(`hub logo ${logo}, USB ${usb}`, { ...localizer('driveEncoders'), 'Localizer.IMU_LOGO_FACING': `HubFacing.${logo}`, 'Localizer.IMU_USB_FACING': `HubFacing.${usb}` });
  }
  for (const n of ['1', '99999']) single(`team number ${n}`, { 'Team.NUMBER': str(n) });
  single('team name with a space, an apostrophe, and an accent', { 'Team.NAME': str("L'Équipe Élan") });
  single('robot name with a space, an apostrophe, and an accent', { 'Team.ROBOT_NAME': str("Zoë's Robot") });

  // every numeric tunable at both ends of its range
  for (const c of constants) {
    const annotation = c.annotation.replace(/"(?:\\.|[^"\\])*"/g, '""');
    const limit = { low: /\bmin\s*=\s*(-?[\d.]+)/.exec(annotation)?.[1], high: /\bmax\s*=\s*(-?[\d.]+)/.exec(annotation)?.[1] };
    const scope = c.path.slice(0, c.path.lastIndexOf('.'));
    const field = c.path.slice(scope.length + 1);
    const literal = (name, v) => {
      if (typeof v === 'string') return v;
      return constants.find((k) => k.path === `${scope}.${name}`)?.type === 'int' ? String(v) : num(v);
    };
    for (const end of ['low', 'high']) {
      if (limit[end] === undefined) continue;
      const values = { [field]: Number(limit[end]), ...PARTNERS[c.path]?.[end] };
      const own = Object.fromEntries(Object.entries(values).map(([k, v]) => [`${scope}.${k}`, literal(k, v)]));
      const name = `${end} ${c.path} = ${own[c.path]}`;
      if (Object.entries(own).every(([k, v]) => equal(k, v))) skip(name, 'it is the shipped value, which every other run has');
      else add('low-high', name, { ...context(c.path), ...(equal(c.path, own[c.path]) ? {} : CUSTOM[c.path]), ...own });
    }
  }

  // the project file as the app writes it
  for (const d of DRIVETRAINS) {
    add('files', `${d} project after one save`, {}, { edit: saveProject(drivetrain(d)) });
    add('files', `${d} project after typed settings`, {}, { edit: saveProject(typedSettings(d)) });
  }

  // autos
  const file = (name, edit) => add('files', name, {}, { edit });
  skip('the shipped two autos', 'every run has them');
  file('both autos deleted', autos());
  file('an auto that only drives', autos(['Only drive', [followPath('Drive forward')]]));
  for (const flip of ['mirrorX', 'mirrorY', 'none']) file(`other alliance: ${flip}`, saveProject((raw) => { raw.allianceFlip = flip; }));
  file('the center origin (ftc frame)', saveProject((raw) => { raw.frame = 'ftc'; }));
  file('the BIOBUZZ field', saveProject((raw) => Object.assign(raw, { fieldPreset: 'biobuzz-2026', fieldSizeIn: 141.348 })));
  file('other wheel distances', saveProject((raw) => Object.assign(raw.robot, { trackWidthIn: 11.5, wheelbaseIn: 10 })));
  file('other follower gains', saveProject((raw) => { raw.controller.translation.kP = 5; raw.controller.rotation.kP = 3.5; }));
  for (const name of ['Square test', 'Drive forward and park']) single(`default auto ${name}`, { 'Auto.DEFAULT_AUTO': str(name) });
  file('an auto without a path', autos(['Only wait', [{ type: 'wait', seconds: 2 }]]));
  file('an auto without steps', autos(['Still empty', []]));
  file('an auto with every named command', autos(['Every command', [named('stow'), named('intake'), followPath('Drive forward'), named('score'), named('eject')]]));
  file('five autos', autos(...[1, 2, 3, 4, 5].map((i) => [`Auto ${i}`, [named('stow'), followPath('Drive forward')]])));
  file('a renamed auto', (d) => {
    const from = path.join(d, ASSETS, 'autos', 'Square test.kauto');
    const auto = JSON.parse(fs.readFileSync(from, 'utf8'));
    fs.rmSync(from);
    writeAuto(d, 'Square check', auto.command.children, auto.folder);
  });
  file('an auto in another folder', (d) => writeAuto(d, 'Match drive', [followPath('Drive forward')], 'Match'));

  // complete robots
  const robot = (name, set, extra) => add('robot', name, set, extra);
  robot('kit: tank, drive encoders, no mechanism, no camera', localizer('driveEncoders'), pick('tank'));
  robot('mecanum, Pinpoint, two-motor lift, claw, webcam', { ...on('Lift'), ...on('Claw'), ...vision });
  robot('mecanum 435 rpm, three dead wheels, arm, one-servo intake, Limelight fusion', {
    'Setup.DRIVE_MOTOR': str('gobilda-5203-435'),
    ...pod('INTAKE'),
    ...on('Arm'),
    ...on('Intake'),
    'Mechanisms.Intake.USE_SERVOS': 'true',
    'Hardware.INTAKE_SERVO_RIGHT': str(device('INTAKE_SERVO_LEFT')),
    ...limelight,
    'Vision.FUSION_ENABLED': 'true',
  }, {
    edit: saveProject((raw) => Object.assign(raw.robot, { motor: { rpm: 435, gearRatio: 1 }, maxWheelSpeedIn: 93.25 })),
  });
  robot('X-drive, OTOS, flywheel with a follower, turret, intake with a sensor', {
    ...localizer('otos'),
    ...on('Flywheel'),
    'Mechanisms.Flywheel.HAS_FOLLOWER': 'true',
    ...on('Turret'),
    ...on('Intake'),
    'Mechanisms.Intake.HAS_SENSOR': 'true',
  }, pick('xdrive'));
  robot('tank, two dead wheels, one-motor lift, arm, project saved once', {
    ...localizer('deadWheels2'),
    ...on('Lift'),
    'Mechanisms.Lift.HAS_RIGHT_MOTOR': 'false',
    ...on('Arm'),
  }, { edit: saveProject(drivetrain('tank')) });

  return entries;
}
