// The FRC template's settings for template-sweep.mjs: values that a real team could type in, and that the
// template's own checks accept. A partner value moves only where a setting is not valid without it.
import fs from 'node:fs';
import path from 'node:path';
import { readConstant } from './java.mjs';

const CONSTANTS = 'src/main/java/frc/robot/Constants.java';
const MAIN = 'src/main/java/frc/robot';
const TEST = 'src/test/java/frc/robot';
const DEPLOY = 'src/main/deploy';

export const template = {
  repo: 'XrxcGH/Kinetic-FRC-Template',
  constants: CONSTANTS,
  rootClass: 'Constants',
  test: ['./gradlew', '--no-daemon', 'test', '--continue'],
  results: 'build/test-results/test',
  base: {},
};

// ---- Text edits, for what is not a constant's initializer -----------------------------------------------

/** Replaces `from` with `to`, and fails unless `from` stands in the file exactly `count` times. */
function swap(dir, file, from, to, count = 1) {
  const full = path.join(dir, file);
  const raw = fs.readFileSync(full, 'utf8');
  const text = raw.replaceAll('\r\n', '\n');
  const found = text.split(from).length - 1;
  if (found !== count) throw new Error(`${file}: ${found} times instead of ${count}: ${from}`);
  const out = text.split(from).join(to);
  fs.writeFileSync(full, raw.includes('\r\n') ? out.replaceAll('\n', '\r\n') : out);
}

/** The text from `from` (which stands once in the file) through the next `to`. */
function block(dir, file, from, to = '') {
  const text = fs.readFileSync(path.join(dir, file), 'utf8').replaceAll('\r\n', '\n');
  const start = text.indexOf(from);
  const end = start < 0 ? -1 : text.indexOf(to, start + from.length);
  if (end < 0 || text.indexOf(from, start + 1) >= 0) throw new Error(`${file}: no single block from: ${from}`);
  return text.slice(start, end + to.length);
}

// ---- The climber, removed and copied as the README says --------------------------------------------------

const BACKENDS = `${MAIN}/hardware/Backends.java`;
const SELECTION = `${MAIN}/hardware/HardwareSelection.java`;
const LIVE = `${MAIN}/hardware/LiveRanges.java`;
const RESOLVED = `${MAIN}/hardware/Resolved.java`;
const CONTAINER = `${MAIN}/RobotContainer.java`;
const FAKES = `${TEST}/FakeMechanisms.java`;
const KEYS = `${TEST}/TuningKeySnapshotTest.java`;

/** The pieces that a removal deletes and a copy repeats under the new name: [file, from, to]. */
const CLIMBER = [
  [CONSTANTS, '    public static final class ClimberConstants {', 'MANUAL_SPEED_LIMIT = 0.5; // TUNE/LIVE\n    }\n'],
  [BACKENDS, 'import frc.robot.subsystems.climber.ClimberIO;\n'],
  [BACKENDS, 'import frc.robot.subsystems.climber.ClimberIONeo;\n'],
  [BACKENDS, 'import frc.robot.subsystems.climber.ClimberIOTalonFX;\n'],
  [BACKENDS, '    public static ClimberIO climber(Mode mode) {', 'return new ClimberIO() {};\n        }\n    }\n'],
  [SELECTION, 'import frc.robot.Constants.ClimberConstants;\n'],
  [SELECTION, '        mechs.add(new MechanismInputs("Climber"', 'Double.NaN, Double.NaN));\n'],
  [LIVE, '        new Declared("Climber/SupplyCurrentLimit"', '\n'],
  [LIVE, '        new Declared("Climber/StatorCurrentLimit"', '\n'],
  [RESOLVED, '    /** The shipped climber winch.', 'statorCurrentLimit().value(); }\n    }\n'],
  [CONTAINER, 'import frc.robot.subsystems.climber.Climber;\n'],
  [CONTAINER, '    private final Climber climber;\n'],
  [CONTAINER, '        climber = add(new Climber(Backends.climber(mode)));\n'],
  [FAKES, 'import frc.robot.Constants.ClimberConstants;\n'],
  [FAKES, 'import frc.robot.subsystems.climber.Climber;\n'],
  [FAKES, 'import frc.robot.subsystems.climber.ClimberIO;\n'],
  [FAKES, '        Climber climber = climber();\n'],
  [FAKES, '    private Climber climber() {', 'return it;\n    }\n'],
  [KEYS, '        "Climber/AllowedError"', '"Climber/kP",\n'],
  [`${TEST}/AutoLogOutputTest.java`, '            OUT + "Climber/TargetRotations",\n'],
];

function removeClimber(dir) {
  const pieces = CLIMBER.map(([file, from, to]) => [file, block(dir, file, from, to)]);
  for (const [file, piece] of pieces) swap(dir, file, piece, '');
  fs.rmSync(path.join(dir, MAIN, 'subsystems/climber'), { recursive: true });
  const cut = (file, from, to) => swap(dir, file, block(dir, file, from, to), '');

  swap(dir, CONTAINER, 'endEffector, climber);', 'endEffector);');
  swap(dir, CONTAINER, 'endEffector, climber, leds,', 'endEffector, leds,');
  swap(dir, FAKES, 'endEffector, climber);', 'endEffector);', 2);

  const state = `${MAIN}/Superstructure.java`;
  swap(dir, state, 'import frc.robot.subsystems.climber.Climber;\n', '');
  swap(dir, state, '    private final Climber climber;\n', '');
  swap(dir, state, 'EndEffector endEffector, Climber climber) {', 'EndEffector endEffector) {');
  swap(dir, state, '        this.climber = climber;\n', '');
  cut(state, '                // Capture the climber hold target', 'climber.holdCurrentPosition();\n                }\n');
  swap(dir, state, '            case CLIMB_DEPLOY: climber.extend(); break;\n            case CLIMB: climber.climb(); break;\n', '');

  const screen = `${MAIN}/Dashboard.java`;
  swap(dir, screen, 'import frc.robot.subsystems.climber.Climber;\n', '');
  swap(dir, screen, '    private final Climber climber;\n', '');
  cut(screen, '    private final Alert climberOutAlert', 'AlertType.kWarning);\n');
  swap(dir, screen, 'Climber climber, LEDs leds,', 'LEDs leds,');
  swap(dir, screen, '        this.climber = climber;\n', '');
  swap(dir, screen, '        SmartDashboard.putNumber("Climber/Position", climber.getPositionRotations());\n', '');
  swap(dir, screen, '        climberOutAlert.set(DriverStation.isDisabled() && !climber.isRetracted());\n', '');

  const motors = `${TEST}/MechanismMotorConfigTest.java`;
  swap(dir, motors, 'import frc.robot.Constants.ClimberConstants;\n', '');
  swap(dir, motors, 'import frc.robot.subsystems.climber.ClimberIONeo;\n', '');
  swap(dir, motors, 'import frc.robot.subsystems.climber.ClimberIOTalonFX;\n', '');
  cut(motors, '        talon(new ClimberIOTalonFX()', 'ClimberConstants.MAX_POSITION));\n');
  cut(motors, '        spark(new ClimberIONeo()', 'ClimberConstants.MAX_POSITION));\n');

  const spark = `${TEST}/SparkRestartTest.java`;
  swap(dir, spark, 'import frc.robot.subsystems.climber.ClimberIONeo;\n', '');
  swap(dir, spark, ',\n            new Motor(new ClimberIONeo(), "motor", "restarted", true));', ');');

  const seed = `${TEST}/util/BootSeedCallersTest.java`;
  swap(dir, seed, 'import frc.robot.Constants.ClimberConstants;\n', '');
  for (const name of ['Climber', 'ClimberIO', 'ClimberIONeo', 'ClimberIOTalonFX']) {
    swap(dir, seed, `import frc.robot.subsystems.climber.${name};\n`, '');
  }
  cut(seed, '    @Test\n    void theClimber()', 'return in.positionRotations; });\n        }\n    }\n');

  const alerts = `${TEST}/DashboardAlertsTest.java`;
  swap(dir, alerts, 'import frc.robot.Constants.ClimberConstants;\n', '');
  swap(dir, alerts, 'import frc.robot.subsystems.climber.ClimberIO;\n', '');
  cut(alerts, '    /** HOLD and IDLE leave the climber', 'repair.run();\n        }\n    }\n');

  const leaving = `${TEST}/LeavingAStateTest.java`;
  swap(dir, leaving, 'import frc.robot.subsystems.climber.Climber;\n', '');
  cut(leaving, '    @Test\n    void startStopsTheClimberOnItsWay', '"it stays where Start found it. Its target is " + climber.getTargetRotations());\n    }\n');

  swap(dir, `${TEST}/PresetsWaitForDisableTest.java`,
    ',\n        "Climber/RetractedPosition", "Climber/ExtendedPosition", "Climber/ClimbedPosition");', ');');
  cut(`${TEST}/hardware/LiveRangesTest.java`, '        assertEquals(30.0, range(r, "Climber/SupplyCurrentLimit")', '\n');
  cut(`${TEST}/hardware/ReferenceRobot.java`, '        mechanism(b, "Climber"', 'Quantity.STATOR_LIMIT, 80.0));\n');
}

/** A second winch, "Hanger", on CAN ID 27. No state drives it: like the climber, it holds where it is. */
function copyClimber(dir) {
  const rename = (s) => s.replaceAll('Climber', 'Hanger').replaceAll('climber', 'hanger').replaceAll('CLIMBER', 'HANGER');
  const pieces = CLIMBER.map(([file, from, to]) => [file, block(dir, file, from, to)]);
  for (const [file, piece] of pieces) {
    let copy = rename(piece);
    if (file === CONSTANTS) copy = copy.replace('MOTOR_ID = 23;', 'MOTOR_ID = 27;');
    swap(dir, file, piece, piece + copy);
  }
  swap(dir, FAKES, 'endEffector, climber);\n        superstructure', 'endEffector, climber, hanger);\n        superstructure');
  const from = path.join(dir, MAIN, 'subsystems/climber');
  const to = path.join(dir, MAIN, 'subsystems/hanger');
  fs.mkdirSync(to);
  for (const file of fs.readdirSync(from)) {
    fs.writeFileSync(path.join(to, rename(file)), rename(fs.readFileSync(path.join(from, file), 'utf8')));
  }
}

// ---- Autos (the .auto format is the one the template's own tests write) ----------------------------------

function onlyAuto(dir, name, steps) {
  const autos = path.join(dir, DEPLOY, 'pathplanner/autos');
  const old = fs.readdirSync(autos).filter((file) => file.endsWith('.auto'));
  if (!old.length) throw new Error('There are no autos to replace.');
  for (const file of old) fs.rmSync(path.join(autos, file));
  if (!name) return;
  if (!fs.existsSync(path.join(dir, DEPLOY, 'pathplanner/paths/Example Path.path'))) throw new Error('There is no Example Path.');
  const auto = {
    version: '2025.0',
    command: { type: 'sequential', data: { commands: steps } },
    resetOdom: false,
    folder: null,
    choreoAuto: false,
  };
  fs.writeFileSync(path.join(autos, `${name}.auto`), `${JSON.stringify(auto, null, 2)}\n`);
}

const follow = { type: 'path', data: { pathName: 'Example Path' } };
const named = (name) => ({ type: 'named', data: { name } });

// ---- Values ----------------------------------------------------------------------------------------------

const num = (v) => {
  const s = String(+v.toPrecision(10));
  return /[.e]/.test(s) ? s : `${s}.0`;
};
const under = (className, values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [`${className}.${k}`, v]));
const hw = (values) => under('Hardware', values);
const swerve = (values) => under('SwerveConstants', values);
const inches = (v) => `Units.inchesToMeters(${num(v)})`;

/** Free speed of each motor in rad/s, from WPILib's motor models. */
const RAD_PER_S = { KRAKEN_X60: 628.3, KRAKEN_X44: 812.7, FALCON_500: 668.1, NEO: 594.4, NEO_2: 594.4, NEO_550: 1151.9 };
const L3_PLUS = (50 / 16) * (16 / 28) * (45 / 15);

/** A team types its own DRIVE_kV where the shipped one is more than 15% off (the boot report asks for it). */
function driveKv(motor, ratio) {
  const seed = (12 * ratio) / RAD_PER_S[motor];
  return Math.abs(0.102 - seed) > 0.15 * seed ? swerve({ DRIVE_kV: num(+seed.toFixed(4)) }) : {};
}

const MECHANISMS = ['Elevator', 'Arm', 'Wrist', 'EndEffector', 'Turret', 'Shooter', 'Intake', 'Indexer', 'Climber'];

/** One mechanism's MOTOR line, or the intake's two (one IO drives both). */
function motorOf(mechanism, motor) {
  const lines = mechanism === 'Intake' ? ['PIVOT_MOTOR', 'ROLLER_MOTOR'] : ['MOTOR'];
  return under(`${mechanism}Constants`, Object.fromEntries(lines.map((line) => [line, `Motor.${motor}`])));
}

/** MECHANISM_MOTOR, with what a team must type beside it. */
function mechanisms(motor) {
  const set = hw({ MECHANISM_MOTOR: `Motor.${motor}` });
  // The turret's and the shooter's kV ship as numbers for a Kraken X60.
  if (motor === 'KRAKEN_X44') Object.assign(set, { 'TurretConstants.kV': '1.856', 'ShooterConstants.kV': '0.0928' });
  // A NEO 550 also has a 30 A ceiling, under the climber's typed 60 A.
  if (motor === 'NEO_550') {
    Object.assign(set, {
      'TurretConstants.kV': '1.309', 'ShooterConstants.kV': '0.0655', 'ClimberConstants.SUPPLY_CURRENT_LIMIT': 'AUTO',
    });
  }
  return set;
}

const WHERE = ['front', 'back', 'left', 'right'];
const MOUNTS = [[0.3, 0.0, 0], [-0.3, 0.0, 180], [0.0, 0.3, 90], [0.0, -0.3, -90]]; // forward m, side m, yaw deg
const names = (n) => `{${WHERE.slice(0, n).map((w) => `"${w}"`).join(', ')}}`;
const limelights = (n) =>
  `{${MOUNTS.slice(0, n).map(([x, y, yaw]) => `{${num(x)}, ${num(y)}, 0.2, 0.0, -15.0, ${num(yaw)}}`).join(', ')}}`;
const photons = (n) =>
  `{${MOUNTS.slice(0, n)
    .map(([x, y, yaw]) =>
      `new Transform3d(new Translation3d(${num(x)}, ${num(y)}, 0.2), ` +
      `new Rotation3d(0.0, Math.toRadians(-15), Math.toRadians(${num(yaw)})))`)
    .join(', ')}}`;

/** A backend with so many cameras in each list. Lines that already read so are left out. */
function vision(dir, backend, limelight, photon) {
  const source = fs.readFileSync(path.join(dir, CONSTANTS), 'utf8');
  const all = {
    ...hw({ VISION: `VisionBackend.${backend}` }),
    ...under('VisionConstants', {
      LIMELIGHT_NAMES: names(limelight),
      PHOTON_CAMERA_NAMES: names(photon),
    }),
  };
  // The shipped mountings have comments and line breaks, so they are compared by the number of cameras.
  if (limelight !== 1) all['VisionConstants.LIMELIGHT_ROBOT_TO_CAMERA'] = limelights(limelight);
  if (photon !== 1) all['VisionConstants.PHOTON_ROBOT_TO_CAMERAS'] = photons(photon);
  return Object.fromEntries(Object.entries(all).filter(([k, v]) => readConstant(source, k) !== v));
}

/** The three shooter tables: one row per distance. */
function tables(distances, rps, angle, time) {
  const rows = (values) => `{${distances.map((d, i) => `{${num(d)}, ${num(values[i])}}`).join(', ')}}`;
  return under('ShooterConstants', {
    DISTANCE_TO_FLYWHEEL_RPS: rows(rps),
    DISTANCE_TO_LAUNCH_ANGLE_DEG: rows(angle),
    DISTANCE_TO_FLIGHT_TIME_SEC: rows(time),
  });
}
const FROM_3_5 = tables([3.5, 4.5, 6], [37, 42, 50], [47, 44, 43], [0.85, 1.0, 1.25]);

/** An edit that replaces one mechanism's preset line. */
const presets = (from, to) => (dir) => swap(dir, CONSTANTS, from, to);
const elevatorPresets = (stowed, low, mid, high) => presets('STOWED(0.0), LOW(8.0), MID(20.0), HIGH(38.0);',
  `STOWED(${num(stowed)}), LOW(${num(low)}), MID(${num(mid)}), HIGH(${num(high)});`);
const armPresets = (stowed, intake, score) => presets('STOWED(0.0), INTAKE(15.0), SCORE(90.0);',
  `STOWED(${num(stowed)}), INTAKE(${num(intake)}), SCORE(${num(score)});`);
const wristPresets = (stowed, intake, score) => presets('STOWED(0.0), INTAKE(-45.0), SCORE(45.0);',
  `STOWED(${num(stowed)}), INTAKE(${num(intake)}), SCORE(${num(score)});`);

// ---- The list --------------------------------------------------------------------------------------------

export function settings(dir) {
  const source = fs.readFileSync(path.join(dir, CONSTANTS), 'utf8');
  const list = [];
  const add = (group, name, set, edit) => list.push({ name, group, ...(set && { set }), ...(edit && { edit }) });
  const single = (name, set, edit) => add('single', name, set, edit);
  const limit = (name, set, edit) => add('low-high', name, set, edit);
  const robot = (name, set, edit) => add('robot', `robot: ${name}`, set, edit);
  const files = (name, edit) => add('files', name, undefined, edit);
  const times = (constant, factor) => ({ [constant]: num(Number(readConstant(source, constant)) * factor) });

  // Motors
  for (const m of ['KRAKEN_X44', 'FALCON_500', 'NEO', 'NEO_2']) {
    single(`drive motor ${m}`, { ...hw({ DRIVE_MOTOR: `Motor.${m}` }), ...driveKv(m, L3_PLUS) });
  }
  for (const m of ['KRAKEN_X60', 'KRAKEN_X44', 'FALCON_500']) single(`steer motor ${m}`, hw({ STEER_MOTOR: `Motor.${m}` }));
  for (const m of ['NEO', 'NEO_2']) {
    single(`steer motor ${m}`, hw({ DRIVE_MOTOR: 'Motor.NEO', STEER_MOTOR: `Motor.${m}` }));
  }
  single('steer motor NEO_550 (custom module)', {
    ...hw({ DRIVE_MOTOR: 'Motor.NEO', STEER_MOTOR: 'Motor.NEO_550', SWERVE_MODULE: 'SwerveModule.CUSTOM',
      MODULE_RATIO: 'ModuleRatio.CUSTOM', ABS_ENCODER: 'AbsEncoder.CANCODER' }),
    ...swerve({ DRIVE_GEAR_RATIO: '5.5', TURN_GEAR_RATIO: '46.0', WHEEL_DIAMETER_METERS: inches(3) }),
    ...driveKv('NEO', 5.5),
  });
  for (const m of ['KRAKEN_X44', 'FALCON_500', 'NEO', 'NEO_2', 'NEO_550']) single(`mechanism motor ${m}`, mechanisms(m));
  for (const mechanism of MECHANISMS) single(`${mechanism} alone on NEO`, motorOf(mechanism, 'NEO'));

  // Modules and ratios. Sensors.
  const ratios = {
    SDS_MK4I: { L1: [50, 14, 19, 25], L2: [50, 14, 17, 27], L3: [50, 14, 16, 28], L1_PLUS: [50, 16, 19, 25], L2_PLUS: [50, 16, 17, 27] },
    SDS_MK4N: { L1_PLUS: [50, 16, 19, 25], L2_PLUS: [50, 16, 17, 27], L3_PLUS: [50, 16, 16, 28] },
    SDS_MK5N: { R1: 225 / 32, R2: 675 / 112, R3: 675 / 128 },
    SDS_MK5I: { R1: 225 / 32, R2: 675 / 112, R3: 675 / 128 },
  };
  for (const [module, its] of Object.entries(ratios)) {
    for (const [ratio, gears] of Object.entries(its)) {
      const g = Array.isArray(gears) ? (gears[0] / gears[1]) * (gears[2] / gears[3]) * 3 : gears;
      single(`${module} ${ratio}`, {
        // Without the shipped lines (MK4i, L3+), which would change nothing.
        ...(module !== 'SDS_MK4I' && hw({ SWERVE_MODULE: `SwerveModule.${module}` })),
        ...(ratio !== 'L3_PLUS' && hw({ MODULE_RATIO: `ModuleRatio.${ratio}` })),
        ...(module === 'SDS_MK5I' && swerve({ TURN_GEAR_RATIO: '26.09' })),
        ...driveKv('KRAKEN_X60', g),
      });
    }
  }
  // Modules with no ratio in the catalog: the team types drive ratio, steer ratio, and wheel.
  const typed = {
    SDS_MK4I: [6.5], SDS_MK4N: [5.9], SDS_MK5N: [6.0], SDS_MK5I: [6.0, 26.09],
    WCP_SWERVE_X: [6.55, 11.3142857, 4], WCP_SWERVE_X_FLIPPED: [5.68, 11.3142857, 4], WCP_SWERVE_X2: [6.0, 12.1, 4],
    WCP_SWERVE_XS: [6.0, 41.25, 3], WCP_SWERVE_X2S: [6.0, 25.9, 3.5], THRIFTY: [6.23, 25.0, 4], CUSTOM: [6.5, 20.0, 4],
  };
  for (const [module, [drive, turn, wheel]] of Object.entries(typed)) {
    single(`${module} with a typed ratio`, {
      ...hw({ MODULE_RATIO: 'ModuleRatio.CUSTOM' }),
      ...(module !== 'SDS_MK4I' && hw({ SWERVE_MODULE: `SwerveModule.${module}` })),
      ...(module === 'CUSTOM' && hw({ ABS_ENCODER: 'AbsEncoder.CANCODER' })),
      ...swerve({ DRIVE_GEAR_RATIO: num(drive) }),
      ...(turn && swerve({ TURN_GEAR_RATIO: num(turn) })),
      ...(wheel && swerve({ WHEEL_DIAMETER_METERS: inches(wheel) })),
      ...driveKv('KRAKEN_X60', drive),
    });
  }
  for (const [ratio, drive] of [['MAXSWERVE_12T', 5.5], ['MAXSWERVE_13T', 66 / 13], ['MAXSWERVE_14T', 33 / 7], ['CUSTOM', 4.5]]) {
    single(`REV_MAXSWERVE ${ratio} with a CANcoder`, {
      ...hw({ DRIVE_MOTOR: 'Motor.NEO', SWERVE_MODULE: 'SwerveModule.REV_MAXSWERVE',
        MODULE_RATIO: `ModuleRatio.${ratio}`, ABS_ENCODER: 'AbsEncoder.CANCODER' }),
      ...swerve({ TURN_GEAR_RATIO: '46.42' }),
      ...(ratio === 'CUSTOM' && swerve({ DRIVE_GEAR_RATIO: num(drive) })),
      ...driveKv('NEO', drive),
    });
  }
  single('absolute encoder CANCODER', hw({ ABS_ENCODER: 'AbsEncoder.CANCODER' }));
  single('no gyro', hw({ GYRO: 'Gyro.NONE' }));
  single('CANivore', hw({ CANIVORE_NAME: '"canivore"' }));
  single('Phoenix Pro', hw({ PHOENIX_PRO: 'true' }));
  single('no LEDs', hw({ LEDS: 'LedBackend.NONE' }));

  // Vision: each backend with 0, 1, 2, and 4 cameras, and the other backend's lists empty or full.
  for (const n of [0, 1, 2, 4]) {
    const full = n || 4;
    single(`Limelight, ${n} cameras, Photon lists empty`, vision(dir, 'LIMELIGHT', n, 0));
    if (n !== 1) single(`Limelight, ${n} cameras, Photon lists full`, vision(dir, 'LIMELIGHT', n, full));
    single(`PhotonVision, ${n} cameras, Limelight lists empty`, vision(dir, 'PHOTONVISION', 0, n));
    single(`PhotonVision, ${n} cameras, Limelight lists full`, vision(dir, 'PHOTONVISION', full, n));
    single(`no vision, ${n} cameras listed`, vision(dir, 'NONE', n, n));
  }

  // Mechanisms removed and copied
  single('climber removed', undefined, removeClimber);
  single('climber copied as a second winch', undefined, copyClimber);

  // CAN IDs
  const ids = (first, gyro) => Object.fromEntries(['FRONT_LEFT', 'FRONT_RIGHT', 'BACK_LEFT', 'BACK_RIGHT'].map((corner, i) =>
    [`SwerveConstants.${corner}`, `new ModuleConfig(${[0, 1, 2].map((j) => first + 3 * i + j).join(', ')})`])
    .concat([['SwerveConstants.PIGEON_ID', String(gyro)]]));
  const moved = ids(32, 31);
  for (const constant of ['ElevatorConstants.LEADER_ID', 'ElevatorConstants.FOLLOWER_ID', 'ArmConstants.MOTOR_ID',
    'WristConstants.MOTOR_ID', 'EndEffectorConstants.MOTOR_ID', 'TurretConstants.MOTOR_ID', 'ShooterConstants.TOP_ID',
    'ShooterConstants.BOTTOM_ID', 'IntakeConstants.PIVOT_ID', 'IntakeConstants.ROLLER_ID', 'IndexerConstants.MOTOR_ID',
    'ClimberConstants.MOTOR_ID', 'LEDConstants.CANDLE_ID']) {
    moved[constant] = String(Number(readConstant(source, constant)) + 30);
  }
  single('every CAN ID moved up by 30', moved);
  single('drive CAN IDs 1 to 12, gyro 13', ids(1, 13));

  // The robot's body and driver feel
  const frame = (track, base) => swerve({ TRACK_WIDTH_METERS: inches(track), WHEEL_BASE_METERS: inches(base) });
  const bumpers = (length, width) => swerve({ BUMPER_LENGTH_METERS: num(length), BUMPER_WIDTH_METERS: num(width) });
  single('40 kg', swerve({ ROBOT_MASS_KG: '40.0' }));
  single('bumpers 0.6 m, 18 in frame', { ...bumpers(0.6, 0.6), ...frame(18, 18) }); // 24.75 in wheels do not fit inside
  single('bumpers 1.0 m', bumpers(1, 1));
  single('track and wheel base 18 in', frame(18, 18));
  single('track and wheel base 28 in', { ...frame(28, 28), ...bumpers(0.95, 0.95) });
  single('track 18 in, wheel base 28 in', { ...frame(18, 28), ...bumpers(0.95, 0.7) });
  single('track 28 in, wheel base 18 in', { ...frame(28, 18), ...bumpers(0.7, 0.95) });
  for (const constant of ['DRIVE_SPEED_SCALE', 'ROTATION_SPEED_SCALE']) {
    for (const v of ['0.3', '1.0']) single(`${constant} ${v}`, { [`OperatorConstants.${constant}`]: v });
  }
  for (const constant of ['TRANSLATION_DEADBAND', 'ROTATION_DEADBAND']) {
    for (const v of ['0.02', '0.2']) single(`${constant} ${v}`, { [`OperatorConstants.${constant}`]: v });
  }

  // Elevator
  const elevator = (values) => under('ElevatorConstants', values);
  single('elevator to 12 in', elevator({ MAX_POSITION: '12.0' }), elevatorPresets(0, 3, 6, 11));
  single('elevator to 80 in', elevator({ MAX_POSITION: '80.0' }), elevatorPresets(0, 16, 40, 76));
  single('elevator from 5 in', elevator({ MIN_POSITION: '5.0' }), elevatorPresets(5, 8, 20, 38));
  limit('elevator from -5 in', elevator({ MIN_POSITION: '-5.0' }));
  single('elevator gear ratio 5', elevator({ GEAR_RATIO: '5.0' }));
  single('elevator gear ratio 100', elevator({ GEAR_RATIO: '100.0', MAX_VELOCITY: '10.0' })); // free speed 11 in/s
  single('elevator follower opposes', elevator({ FOLLOWER_OPPOSES_LEADER: 'true' }));

  // Arm and wrist: the start angle, with the limits and the stowed preset around it.
  const arm = (values) => under('ArmConstants', values);
  const wrist = (values) => under('WristConstants', values);
  single('arm starts at -90', arm({ START_ANGLE: '-90.0', MIN_ANGLE: '-90.0' }), armPresets(-90, 15, 90));
  single('arm starts at 90', arm({ START_ANGLE: '90.0' }), armPresets(90, 15, 90));
  single('wrist starts at -90', wrist({ START_ANGLE: '-90.0' }), wristPresets(-90, -45, 45));
  single('wrist starts at 90', wrist({ START_ANGLE: '90.0' }), wristPresets(90, -45, 45));
  single('arm gear ratio 20', arm({ GEAR_RATIO: '20.0' }));
  single('arm gear ratio 200', arm({ GEAR_RATIO: '200.0', MAX_VELOCITY: '150.0' })); // free speed 180 deg/s
  single('wrist gear ratio 20', wrist({ GEAR_RATIO: '20.0' }));
  single('wrist gear ratio 200', wrist({ GEAR_RATIO: '200.0', MAX_VELOCITY: '150.0' }));
  limit('arm travel -90 to 0', arm({ START_ANGLE: '-90.0', MIN_ANGLE: '-90.0', MAX_ANGLE: '0.0' }), armPresets(-90, -75, 0));
  limit('arm travel 90 to 270', arm({ START_ANGLE: '90.0', MIN_ANGLE: '90.0', MAX_ANGLE: '270.0' }), armPresets(90, 105, 180));
  limit('wrist MIN_ANGLE -180', wrist({ MIN_ANGLE: '-180.0' }));
  limit('wrist MAX_ANGLE 180', wrist({ MAX_ANGLE: '180.0' }));
  limit('wrist travel -90 to 0', wrist({ MAX_ANGLE: '0.0' }), wristPresets(0, -45, -10));
  limit('wrist travel 0 to 90', wrist({ MIN_ANGLE: '0.0' }), wristPresets(0, 10, 45));

  // Turret, intake pivot, climber
  const turret = (min, max) => under('TurretConstants', { MIN_ANGLE: num(min), MAX_ANGLE: num(max) });
  single('turret 0 to 270', turret(0, 270));
  single('turret -90 to 90', turret(-90, 90));
  limit('turret -270 to 270', turret(-270, 270));
  limit('turret -270 to 0', turret(-270, 0));
  const intake = (values) => under('IntakeConstants', values);
  single('intake starts at -20', intake({ PIVOT_START_ANGLE: '-20.0', PIVOT_MIN_ANGLE: '-20.0', PIVOT_RETRACTED: '-20.0' }));
  single('intake starts at 90', intake({ PIVOT_START_ANGLE: '90.0', PIVOT_RETRACTED: '90.0',
    PIVOT_DEPLOYED: '170.0', PIVOT_MAX_ANGLE: '180.0' }));
  limit('intake PIVOT_MIN_ANGLE -45', intake({ PIVOT_MIN_ANGLE: '-45.0' }));
  limit('intake PIVOT_MAX_ANGLE 180', intake({ PIVOT_MAX_ANGLE: '180.0' }));
  const climber = (values) => under('ClimberConstants', values);
  single('climber EXTENDED 5', climber({ EXTENDED: '5.0' }));
  single('climber EXTENDED 60', climber({ EXTENDED: '60.0', MAX_POSITION: '60.0' }));
  limit('climber MIN_POSITION -2', climber({ MIN_POSITION: '-2.0' }));

  // Shooter
  const shooter = (values) => under('ShooterConstants', values);
  single('shooter table from 1.0 m', tables([1, 2, 3, 4.5, 6], [28, 31, 35, 42, 50], [65, 56, 49, 44, 43], [0.45, 0.6, 0.78, 1.0, 1.25]));
  single('shooter table from 3.5 m', FROM_3_5);
  single('shooter table from 5.0 m', tables([5, 5.5, 6], [45, 47, 50], [44, 43.5, 43], [1.1, 1.18, 1.25]));
  single('shooter table with two rows', tables([1.5, 6], [30, 50], [60, 43], [0.55, 1.25]));
  single('shooter table with ten rows', tables([1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6],
    [30, 31.5, 33, 35, 37, 39.5, 42, 44.5, 47, 50], [60, 56, 52, 49.5, 47, 45.5, 44, 43.6, 43.3, 43],
    [0.55, 0.62, 0.7, 0.78, 0.85, 0.92, 1.0, 1.08, 1.16, 1.25]));
  single('shooter angles rising with distance', tables([1.5, 2.5, 3.5, 4.5, 6], [30, 33, 37, 42, 50], [30, 35, 40, 45, 52], [0.55, 0.7, 0.85, 1.0, 1.25]));
  single('IDLE_RPS 0', shooter({ IDLE_RPS: '0.0' }));
  single('IDLE_RPS 40', shooter({ IDLE_RPS: '40.0' }));
  single('launch point 0.2 m forward', shooter({ LAUNCH_FORWARD_OFFSET_METERS: '0.2' }));
  single('launch point 0.15 m right', shooter({ LAUNCH_LEFT_OFFSET_METERS: '-0.15' }));
  single('launch height 0.8 m', shooter({ LAUNCH_HEIGHT_METERS: '0.8' }));
  single('target in the blue half', shooter({ TARGET_POSITION: 'new Translation3d(4.6, 4.0, 1.8)' }));
  single('target in the red half', shooter({ TARGET_POSITION: 'new Translation3d(11.9, 4.0, 1.8)' }));

  // Vision gates
  const gate = (values) => under('VisionConstants', values);
  for (const v of ['2.0', '10.0']) single(`MAX_TAG_DISTANCE_METERS ${v}`, gate({ MAX_TAG_DISTANCE_METERS: v }));
  for (const v of ['1.0', '12.0']) limit(`MAX_TAG_DISTANCE_METERS ${v}`, gate({ MAX_TAG_DISTANCE_METERS: v }));
  for (const v of ['0.05', '0.4']) single(`MAX_POSE_AMBIGUITY ${v}`, gate({ MAX_POSE_AMBIGUITY: v }));
  for (const v of ['0.01', '1.0']) limit(`MAX_POSE_AMBIGUITY ${v}`, gate({ MAX_POSE_AMBIGUITY: v }));
  // 0.5 m is under the shipped single-tag jump limit and the start error, which stay below it.
  single('MAX_AUTO_CORRECTION_METERS 0.5 (smaller jump and start limits)', {
    ...gate({ MAX_AUTO_CORRECTION_METERS: '0.5', MAX_POSE_JUMP_SINGLE_METERS: '0.3' }),
    'AutoConstants.MAX_START_ERROR_METERS': '0.35',
  });
  single('MAX_AUTO_CORRECTION_METERS 3', gate({ MAX_AUTO_CORRECTION_METERS: '3.0' }));
  single('APRILTAG_PIPELINE 9', gate({ APRILTAG_PIPELINE: '9' }));

  // Tuning switches
  single('TUNING_MODE on', { 'LoggingConstants.TUNING_MODE': 'true' });
  single('tuning not available', { 'LoggingConstants.TUNING_AVAILABLE': 'false' });

  // Tuned gains
  const gains = [
    'ElevatorConstants.kP', 'ArmConstants.kP', 'WristConstants.kP', 'TurretConstants.kP', 'ShooterConstants.kP',
    'ClimberConstants.kP', 'IntakeConstants.PIVOT_kP', 'SwerveConstants.DRIVE_kP', 'SwerveConstants.TURN_kP',
  ];
  const profiles = [
    'ElevatorConstants.MAX_VELOCITY', 'ElevatorConstants.MAX_ACCELERATION', 'ArmConstants.MAX_VELOCITY',
    'ArmConstants.MAX_ACCELERATION', 'WristConstants.MAX_VELOCITY', 'WristConstants.MAX_ACCELERATION',
    'IntakeConstants.PIVOT_MAX_VELOCITY', 'IntakeConstants.PIVOT_MAX_ACCELERATION',
  ];
  for (const constant of [...gains, ...profiles]) {
    for (const factor of [0.5, 2]) {
      single(`${constant} x${factor}`, {
        ...times(constant, factor),
        // Twice the elevator's cruise is above its free speed at 45:1, so such a robot has a faster gearbox.
        ...(constant === 'ElevatorConstants.MAX_VELOCITY' && factor === 2 && elevator({ GEAR_RATIO: '20.0' })),
      });
    }
  }
  single('ElevatorConstants.kG 0', elevator({ kG: '0.0' }));
  for (const constant of ['ElevatorConstants.kG', 'ArmConstants.kG', 'WristConstants.kG']) {
    single(`${constant} 1`, { [constant]: '1.0' });
  }
  single('IntakeConstants.PIVOT_kG 0.5', { 'IntakeConstants.PIVOT_kG': '0.5' });
  for (const constant of ['ElevatorConstants.kS', 'ArmConstants.kS', 'WristConstants.kS', 'TurretConstants.kS',
    'ShooterConstants.kS', 'SwerveConstants.DRIVE_kS']) {
    single(`${constant} 0.2`, { [constant]: '0.2' });
  }

  // Autos
  files('no auto at all', (d) => onlyAuto(d));
  files('one auto that only drives', (d) => onlyAuto(d, 'Drive Only', [follow]));
  files('one auto with every named command', (d) => onlyAuto(d, 'Every Command',
    [follow, ...['Intake', 'Hold', 'Aim', 'Shoot', 'ScoreHigh', 'Idle'].map(named)]));

  // Complete robots
  robot('all NEO, 40 kg, no vision, no LEDs', {
    ...hw({ DRIVE_MOTOR: 'Motor.NEO', MECHANISM_MOTOR: 'Motor.NEO', LEDS: 'LedBackend.NONE' }),
    ...vision(dir, 'NONE', 0, 0),
    ...swerve({ ROBOT_MASS_KG: '40.0' }),
  });
  robot('Kraken X44 drive on MK4N L2+, two PhotonVision cameras, arm from -90', {
    ...hw({ DRIVE_MOTOR: 'Motor.KRAKEN_X44', SWERVE_MODULE: 'SwerveModule.SDS_MK4N', MODULE_RATIO: 'ModuleRatio.L2_PLUS' }),
    ...driveKv('KRAKEN_X44', (50 / 16) * (17 / 27) * 3),
    ...vision(dir, 'PHOTONVISION', 0, 2),
    ...arm({ START_ANGLE: '-90.0', MIN_ANGLE: '-90.0' }),
  }, armPresets(-90, 15, 90));
  robot('Kraken with CANivore and Pro, four Limelights, turret 0 to 270, table from 3.5 m', {
    ...hw({ CANIVORE_NAME: '"canivore"', PHOENIX_PRO: 'true' }),
    ...vision(dir, 'LIMELIGHT', 4, 0),
    ...turret(0, 270),
    ...FROM_3_5,
  });
  robot('Kraken drive, NEO mechanisms, Pigeon', hw({ MECHANISM_MOTOR: 'Motor.NEO' }));

  return list;
}

export const leftOut = [
  { setting: 'DRIVE_MOTOR, MECHANISM_MOTOR: NEO_VORTEX; DRIVE_MOTOR: NEO_550; any motor line: AUTO',
    reason: 'The robot refuses them: the SPARK Flex IO is not built, a NEO 550 cannot drive a wheel, and only STEER_MOTOR takes AUTO.' },
  { setting: 'ABS_ENCODER SPARK_DATA_PORT and NONE; GYRO ADIS16470, ADIS16448, and NAVX; LEDS ADDRESSABLE; every POWER and GAME_PIECE_SENSOR value but NONE',
    reason: 'The robot refuses them (not built yet, or simulation only).' },
  { setting: 'Shipped values (empty CANIVORE_NAME, PHOENIX_PRO false, one Limelight with one unused Photon camera, 68 kg, the robot as shipped)',
    reason: 'They change nothing. The template builds and tests itself as shipped.' },
  { setting: 'Removing the elevator, arm, wrist, turret, shooter, intake, indexer, or end effector',
    reason: 'Each needs its own edits in the state machine and in many tests. Only the climber is scripted.' },
  { setting: 'Robot 2: elevator and claw only, the rest removed', reason: 'Needs the removals above. It runs with every mechanism kept.' },
  { setting: 'Robot 3 with NEO Vortex', reason: 'The robot refuses the SPARK Flex. It runs with the Kraken X44.' },
  { setting: 'PathPlanner settings.json and an auto after one save in PathPlanner, for the shipped robot and robot 3',
    reason: 'No file in the repository shows for certain what a save writes: the committed files look edited by hand.' },
  { setting: 'The Elastic layout after one save in Elastic', reason: 'Nobody has such a file, and its save format is not known.' },
  { setting: 'AUTO_SECONDS', reason: 'A game rule.' },
  { setting: 'IntakeConstants.PIVOT_kG 1', reason: 'Four times what holds the simulated intake (SIM_ARM_MASS_KG 3): it stands beside its target, and the test says so. 0.5 runs.' },
  { setting: 'DRIVE_kV x0.6 and x1.5', reason: 'A test refuses a DRIVE_kV far from the datasheet value on purpose, and says what to type.' },
  { setting: 'The ends of the live ranges of gains, profile speeds, kV, IDLE_RPS (100), and the vision filters that are not listed',
    reason: 'The range accepts them, but no tuned robot has such a number.' },
  { setting: 'Elevator MAX_POSITION 1 and MIN_POSITION 20, climber MAX_POSITION 1 and MIN_POSITION 5, intake pivot maximum 0 and minimum 45',
    reason: 'Ends of the live ranges that no real mechanism has.' },
];
