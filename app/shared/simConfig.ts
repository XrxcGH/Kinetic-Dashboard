// kinetic-sim.json: the physical constants the robot configuration XML does not hold (FTC-SIM-SPEC §4.2, §4.3, and
// FS3; the user's answer to Q6).  One file in the team's project, next to kinetic.gradle, written by the first-run form
// (app/src/pages/code/sim) and read by the simulator host (robot/desktop).  It names devices only by their configuration
// names; the configuration itself is a copy of the robot's XML saved beside it (SIM_ROBOT_XML_REL).
//
// Units are explicit twice: every number's key ends in its unit (wheelDiameterIn, massLb, minDeg, moiLbIn2,
// openCircuitVolts, internalOhms, stallTorqueNm), and the file's `units` block states the same set, so a later version
// that changes a unit must change the block too.  Gear ratios are motor turns per output turn.  Angles are degrees.
//
// Pure and erasable TypeScript (node runs it by type stripping); its only import is the configuration reader.
import { DEVICE_KIND_LABELS, type SimDeviceKind } from './robotConfigXml.ts';

// ------------------------------------------------------------------------------------------------ names and constants

export const SIM_CONFIG_FORMAT = 'kinetic-sim';
export const SIM_CONFIG_VERSION = 1;
export const SIM_CONFIG_FILE = 'kinetic-sim.json';
/** Where the form saves the sim file and the configuration copy, relative to the project folder ('/'-separated). */
export const SIM_CONFIG_REL = 'TeamCode/kinetic-sim.json';
export const SIM_ROBOT_XML_REL = 'TeamCode/kinetic-sim-robot.xml';
/** Largest sim file the app reads (bytes). */
export const SIM_CONFIG_MAX_BYTES = 262144;

/** The units of version 1 (the `units` block must equal this). */
export const SIM_UNITS = Object.freeze({
  length: 'in',
  mass: 'lb',
  angle: 'deg',
  time: 's',
  inertia: 'lb*in^2',
  torque: 'N*m',
  voltage: 'V',
  resistance: 'ohm',
  current: 'A',
  speed: 'rpm',
});
export type SimUnits = typeof SIM_UNITS;

/** Where a value came from (the Mechanisms page's tags, plus "default" for a generic starting value). */
export const SIM_PROVENANCES = ['measured', 'datasheet', 'typed', 'estimated', 'default'] as const;
export type SimProvenance = (typeof SIM_PROVENANCES)[number];

/** xdrive: four omni wheels at 45 degrees, one per corner (the mecanum motor names). Swerve is not simulated yet. */
export const SIM_DRIVETRAIN_TYPES = ['mecanum', 'xdrive', 'tank'] as const;
export type SimDrivetrainType = (typeof SIM_DRIVETRAIN_TYPES)[number];

export const SIM_ODOMETRY_KINDS = ['none', 'driveEncoders', 'deadWheels2', 'deadWheels3', 'pinpoint', 'otos'] as const;
export type SimOdometryKind = (typeof SIM_ODOMETRY_KINDS)[number];

export const SIM_PLANTS = ['elevator', 'arm', 'flywheel', 'simple'] as const;
/** elevator: ElevatorPlant; arm: ArmPlant (gravity by angle); flywheel: a spinning load; simple: a rotary inertia. */
export type SimPlant = (typeof SIM_PLANTS)[number];

export const HUB_FACINGS = ['UP', 'DOWN', 'FORWARD', 'BACKWARD', 'LEFT', 'RIGHT'] as const;
export type SimHubFacing = (typeof HUB_FACINGS)[number];

// ------------------------------------------------------------------------------------------------ shapes

export interface SimConfigurationRef {
  /** The configuration's name on the robot. */
  name: string;
  /** Where the form got it: a saved file, or pulled from a robot over adb. */
  source: 'file' | 'robot';
  /** The project-relative path of the copy (SIM_ROBOT_XML_REL). */
  file: string;
}

export interface SimRobotBody {
  massLb: number;
  widthIn: number;
  lengthIn: number;
  /** Turning inertia about the center; null: estimated from mass and size. */
  moiLbIn2: number | null;
}

export interface SimBattery {
  openCircuitVolts: number;
  internalOhms: number;
}

/** A motor not in Kinetic's catalog: the values the motor model needs, at 12 V. */
export interface SimCustomMotor {
  freeRpm: number;
  stallTorqueNm: number;
  stallCurrentA: number;
  freeCurrentA: number;
  encoderCountsPerRev: number;
}

/** The model of one configured motor: a catalog id (app/shared/motorCatalog.json) or typed values. */
export interface SimMotor {
  catalogId: string | null;
  custom: SimCustomMotor | null;
  /**
   * Mounted mirrored on its mechanism (optional; mechanism motors only): FORWARD code power turns the mechanism its
   * negative way, so code that sets REVERSE on this motor moves it positive, as on the robot.
   */
  reversed?: boolean;
}

export interface SimMecanumMotors {
  frontLeft: string;
  frontRight: string;
  backLeft: string;
  backRight: string;
}
export interface SimTankMotors {
  left: string[];
  right: string[];
}

export interface SimDrivetrain {
  type: SimDrivetrainType;
  motors: SimMecanumMotors | SimTankMotors;
  wheelDiameterIn: number;
  /** Motor output turns per wheel turn (1 when the wheel is on the gearbox shaft). */
  gearRatio: number;
  trackWidthIn: number;
  wheelbaseIn: number;
  /** Mecanum: sideways distance per distance the strafing wheels read (rollers slip; 1 = none).  X-drive and tank: 1. */
  strafeEfficiency: number;
}

/** A dead-wheel pod read through a motor port's encoder. */
export interface SimPod {
  /** The motor whose encoder port the pod is plugged into. */
  encoder: string;
  direction: 'forward' | 'strafe';
  /** Position from the robot center: x forward, y left. */
  xIn: number;
  yIn: number;
  wheelDiameterIn: number;
  ticksPerRev: number;
  reversed: boolean;
}

export type SimOdometry =
  | { kind: 'none' }
  | { kind: 'driveEncoders' }
  | { kind: 'deadWheels2' | 'deadWheels3'; pods: SimPod[] }
  | {
      kind: 'pinpoint';
      device: string;
      /** The forward (X) pod's sideways offset, left positive; the strafe (Y) pod's forward offset, forward positive. */
      forwardPodYIn: number;
      strafePodXIn: number;
      podTicksPerMm: number;
    }
  | {
      kind: 'otos';
      device: string;
      offsetXIn: number;
      offsetYIn: number;
      offsetHeadingDeg: number;
      linearScalar: number;
      angularScalar: number;
    };

export interface SimImu {
  device: string;
  /** RevHubOrientationOnRobot: the way the hub's logo and USB ports face. */
  logo: SimHubFacing;
  usb: SimHubFacing;
}

export interface SimLimitSwitch {
  device: string;
  /** The end of travel where the switch reads pressed. */
  at: 'min' | 'max';
}

export interface SimMechanism {
  name: string;
  plant: SimPlant;
  /** Every motor that drives it (followers included). */
  motors: string[];
  /** The motor whose encoder measures it; null = the first motor. */
  encoder: string | null;
  /** Motor output turns per mechanism output turn. */
  gearing: number;
  /** elevator and arm. */
  movingMassLb?: number;
  /** elevator: spool diameter and travel from bottom to top. */
  spoolDiameterIn?: number;
  travelIn?: number;
  /** arm: pivot to center of mass. */
  comIn?: number;
  /** arm and simple: hard stops (null = none on that side) and the starting angle (0 = horizontal and forward for an arm). */
  minDeg?: number | null;
  maxDeg?: number | null;
  startDeg?: number;
  /** flywheel and simple: inertia of the load at the output shaft. */
  moiLbIn2?: number;
  limitSwitches: SimLimitSwitch[];
}

export type SimServo = { kind: 'servo'; rangeDeg: number; secPer60Deg: number } | { kind: 'crServo'; freeRpm: number };

export interface SimConfigFile {
  format: typeof SIM_CONFIG_FORMAT;
  version: typeof SIM_CONFIG_VERSION;
  units: SimUnits;
  configuration: SimConfigurationRef;
  robot: SimRobotBody;
  battery: SimBattery;
  drivetrain: SimDrivetrain | null;
  odometry: SimOdometry;
  imu: SimImu | null;
  /** Every configured motor, by name. */
  motors: Record<string, SimMotor>;
  /** Every configured servo and continuous rotation servo, by name. */
  servos: Record<string, SimServo>;
  mechanisms: SimMechanism[];
  /** Where values came from, by dotted path ("drivetrain.wheelDiameterIn", "mechanisms.Lift.movingMassLb", "motors.arm"). */
  provenance: Record<string, SimProvenance>;
}

// ------------------------------------------------------------------------------------------------ defaults

/** Generic starting values (no team data): a 25 lb, 18 in robot on a 13 V battery. */
export const SIM_DEFAULTS = Object.freeze({
  massLb: 25,
  widthIn: 18,
  lengthIn: 18,
  openCircuitVolts: 13,
  internalOhms: 0.03,
  wheelDiameterIn: 4.094, // 104 mm mecanum wheel
  gearRatio: 1,
  trackWidthIn: 14.5,
  wheelbaseIn: 13,
  strafeEfficiency: 0.85,
  podWheelDiameterIn: 1.26, // 32 mm odometry pod wheel
  podTicksPerRev: 2000,
  pinpointTicksPerMm: 19.89436789, // goBILDA 4-bar pod
  servoRangeDeg: 270,
  servoSecPer60Deg: 0.25,
  crServoFreeRpm: 50,
});

/** An empty file for a configuration: every number at its generic default, no drivetrain and no mechanisms. */
export function newSimConfig(configuration: SimConfigurationRef): SimConfigFile {
  return {
    format: SIM_CONFIG_FORMAT,
    version: SIM_CONFIG_VERSION,
    units: { ...SIM_UNITS },
    configuration: { ...configuration },
    robot: { massLb: SIM_DEFAULTS.massLb, widthIn: SIM_DEFAULTS.widthIn, lengthIn: SIM_DEFAULTS.lengthIn, moiLbIn2: null },
    battery: { openCircuitVolts: SIM_DEFAULTS.openCircuitVolts, internalOhms: SIM_DEFAULTS.internalOhms },
    drivetrain: null,
    odometry: { kind: 'none' },
    imu: null,
    motors: {},
    servos: {},
    mechanisms: [],
    provenance: {},
  };
}

// ------------------------------------------------------------------------------------------------ issues

export interface SimIssue {
  level: 'error' | 'warning';
  /** Dotted path of the value ("drivetrain.wheelDiameterIn"); "" for the whole file. */
  path: string;
  message: string;
}

export type SimParse = { ok: true; config: SimConfigFile; issues: SimIssue[] } | { ok: false; issues: SimIssue[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An own entry's value, never an inherited one (a device named "constructor" or "__proto__" is just a name). */
export function ownValue<T>(rec: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(rec, key) ? rec[key] : undefined;
}

/** Sets an own entry, so a device named "__proto__" is a plain key and never the record's prototype. */
export function setOwn<T>(rec: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(rec, key, { value, enumerable: true, writable: true, configurable: true });
}
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const has = <T extends readonly string[]>(list: T, v: unknown): v is T[number] => typeof v === 'string' && (list as readonly string[]).includes(v);

/** Reads values with one issue list; each reader returns a fallback after recording an error. */
class Reader {
  issues: SimIssue[] = [];
  error(path: string, message: string): void {
    this.issues.push({ level: 'error', path, message });
  }
  warn(path: string, message: string): void {
    this.issues.push({ level: 'warning', path, message });
  }
  obj(v: unknown, path: string): Record<string, unknown> {
    if (isObj(v)) return v;
    this.error(path, `${path} must be an object.`);
    return {};
  }
  /** A number in [min, max] (exclusive when `above` is set: more than min). */
  num(o: Record<string, unknown>, key: string, path: string, min: number, max: number, above = false): number {
    const v = o[key];
    const p = `${path}.${key}`;
    if (!isNum(v)) {
      this.error(p, `${p} must be a number.`);
      return NaN;
    }
    if ((above ? v <= min : v < min) || v > max) {
      this.error(p, `${p} is ${v}; it must be ${above ? 'more than' : 'at least'} ${min} and at most ${max}.`);
    }
    return v;
  }
  optNum(o: Record<string, unknown>, key: string, path: string, min: number, max: number, above = false): number | null {
    return o[key] === null || o[key] === undefined ? null : this.num(o, key, path, min, max, above);
  }
  str(o: Record<string, unknown>, key: string, path: string): string {
    const v = o[key];
    const p = `${path}.${key}`;
    if (typeof v !== 'string' || v === '') {
      this.error(p, `${p} must be a name (text that is not empty).`);
      return '';
    }
    return v;
  }
  oneOf<T extends readonly string[]>(o: Record<string, unknown>, key: string, path: string, list: T): T[number] {
    const v = o[key];
    if (has(list, v)) return v;
    this.error(`${path}.${key}`, `${path}.${key} must be one of ${list.join(', ')}.`);
    return list[0];
  }
  bool(o: Record<string, unknown>, key: string, path: string): boolean {
    const v = o[key];
    if (typeof v === 'boolean') return v;
    this.error(`${path}.${key}`, `${path}.${key} must be true or false.`);
    return false;
  }
  unknownKeys(o: Record<string, unknown>, path: string, known: readonly string[]): void {
    for (const k of Object.keys(o)) {
      if (!known.includes(k)) this.warn(path ? `${path}.${k}` : k, `${path ? `${path}.` : ''}${k} is not a version ${SIM_CONFIG_VERSION} setting; it was left out.`);
    }
  }
}

const TOP_KEYS = ['format', 'version', 'units', 'configuration', 'robot', 'battery', 'drivetrain', 'odometry', 'imu', 'motors', 'servos', 'mechanisms', 'provenance'] as const;

function readMotor(r: Reader, v: unknown, name: string): SimMotor {
  const path = `motors.${name}`;
  const o = r.obj(v, path);
  r.unknownKeys(o, path, ['catalogId', 'custom', 'reversed']);
  const catalogId = o.catalogId === null || o.catalogId === undefined ? null : r.str(o, 'catalogId', path);
  let custom: SimCustomMotor | null = null;
  if (o.custom !== null && o.custom !== undefined) {
    const c = r.obj(o.custom, `${path}.custom`);
    const p = `${path}.custom`;
    r.unknownKeys(c, p, ['freeRpm', 'stallTorqueNm', 'stallCurrentA', 'freeCurrentA', 'encoderCountsPerRev']);
    custom = {
      freeRpm: r.num(c, 'freeRpm', p, 0, 100000, true),
      stallTorqueNm: r.num(c, 'stallTorqueNm', p, 0, 1000, true),
      stallCurrentA: r.num(c, 'stallCurrentA', p, 0, 200, true),
      freeCurrentA: r.num(c, 'freeCurrentA', p, 0, 200),
      encoderCountsPerRev: r.num(c, 'encoderCountsPerRev', p, 0, 1e6, true),
    };
    if (isNum(custom.freeCurrentA) && isNum(custom.stallCurrentA) && !(custom.freeCurrentA < custom.stallCurrentA)) {
      r.error(`${p}.freeCurrentA`, `${p}.freeCurrentA must be less than stallCurrentA.`);
    }
  }
  const reversed = o.reversed === undefined || o.reversed === null ? false : r.bool(o, 'reversed', path);
  if (catalogId === null && custom === null) r.error(path, `Choose the motor model of "${name}".`);
  else if (catalogId !== null && custom !== null) r.error(path, `${path} has a catalog motor and typed values; keep one.`);
  return reversed ? { catalogId, custom, reversed } : { catalogId, custom };
}

function readDrivetrain(r: Reader, v: unknown): SimDrivetrain | null {
  if (v === null || v === undefined) return null;
  const p = 'drivetrain';
  const o = r.obj(v, p);
  r.unknownKeys(o, p, ['type', 'motors', 'wheelDiameterIn', 'gearRatio', 'trackWidthIn', 'wheelbaseIn', 'strafeEfficiency']);
  const type = r.oneOf(o, 'type', p, SIM_DRIVETRAIN_TYPES);
  const m = r.obj(o.motors, `${p}.motors`);
  let motors: SimMecanumMotors | SimTankMotors;
  if (type === 'mecanum' || type === 'xdrive') {
    r.unknownKeys(m, `${p}.motors`, ['frontLeft', 'frontRight', 'backLeft', 'backRight']);
    motors = {
      frontLeft: r.str(m, 'frontLeft', `${p}.motors`),
      frontRight: r.str(m, 'frontRight', `${p}.motors`),
      backLeft: r.str(m, 'backLeft', `${p}.motors`),
      backRight: r.str(m, 'backRight', `${p}.motors`),
    };
  } else {
    r.unknownKeys(m, `${p}.motors`, ['left', 'right']);
    const side = (k: 'left' | 'right'): string[] => {
      const list = m[k];
      if (!Array.isArray(list) || list.length < 1 || list.length > 4 || !list.every((s) => typeof s === 'string' && s !== '')) {
        r.error(`${p}.motors.${k}`, `${p}.motors.${k} must list 1 to 4 motor names.`);
        return [];
      }
      return list as string[];
    };
    motors = { left: side('left'), right: side('right') };
  }
  return {
    type,
    motors,
    wheelDiameterIn: r.num(o, 'wheelDiameterIn', p, 0.5, 12),
    gearRatio: r.num(o, 'gearRatio', p, 0, 100, true),
    trackWidthIn: r.num(o, 'trackWidthIn', p, 2, 48),
    wheelbaseIn: r.num(o, 'wheelbaseIn', p, 0, 48),
    strafeEfficiency: r.num(o, 'strafeEfficiency', p, 0, 1, true),
  };
}

function readOdometry(r: Reader, v: unknown): SimOdometry {
  const p = 'odometry';
  const o = r.obj(v, p);
  const kind = r.oneOf(o, 'kind', p, SIM_ODOMETRY_KINDS);
  switch (kind) {
    case 'none':
    case 'driveEncoders':
      r.unknownKeys(o, p, ['kind']);
      return { kind };
    case 'deadWheels2':
    case 'deadWheels3': {
      r.unknownKeys(o, p, ['kind', 'pods']);
      const want = kind === 'deadWheels2' ? 2 : 3;
      const list = Array.isArray(o.pods) ? o.pods : [];
      if (list.length !== want) r.error(`${p}.pods`, `${p}.pods must list ${want} pods for ${kind}.`);
      const pods = list.map((pv, i): SimPod => {
        const pp = `${p}.pods.${i}`;
        const po = r.obj(pv, pp);
        r.unknownKeys(po, pp, ['encoder', 'direction', 'xIn', 'yIn', 'wheelDiameterIn', 'ticksPerRev', 'reversed']);
        return {
          encoder: r.str(po, 'encoder', pp),
          direction: r.oneOf(po, 'direction', pp, ['forward', 'strafe'] as const),
          xIn: r.num(po, 'xIn', pp, -36, 36),
          yIn: r.num(po, 'yIn', pp, -36, 36),
          wheelDiameterIn: r.num(po, 'wheelDiameterIn', pp, 0.2, 6),
          ticksPerRev: r.num(po, 'ticksPerRev', pp, 0, 1e6, true),
          reversed: r.bool(po, 'reversed', pp),
        };
      });
      const strafe = pods.filter((pd) => pd.direction === 'strafe').length;
      if (pods.length === want && strafe !== 1) r.error(`${p}.pods`, `${p}.pods must have exactly one strafe pod.`);
      return { kind, pods };
    }
    case 'pinpoint':
      r.unknownKeys(o, p, ['kind', 'device', 'forwardPodYIn', 'strafePodXIn', 'podTicksPerMm']);
      return {
        kind,
        device: r.str(o, 'device', p),
        forwardPodYIn: r.num(o, 'forwardPodYIn', p, -36, 36),
        strafePodXIn: r.num(o, 'strafePodXIn', p, -36, 36),
        podTicksPerMm: r.num(o, 'podTicksPerMm', p, 0, 1000, true),
      };
    case 'otos':
      r.unknownKeys(o, p, ['kind', 'device', 'offsetXIn', 'offsetYIn', 'offsetHeadingDeg', 'linearScalar', 'angularScalar']);
      return {
        kind,
        device: r.str(o, 'device', p),
        offsetXIn: r.num(o, 'offsetXIn', p, -36, 36),
        offsetYIn: r.num(o, 'offsetYIn', p, -36, 36),
        offsetHeadingDeg: r.num(o, 'offsetHeadingDeg', p, -360, 360),
        linearScalar: r.num(o, 'linearScalar', p, 0.872, 1.127),
        angularScalar: r.num(o, 'angularScalar', p, 0.872, 1.127),
      };
  }
}

const MECH_KEYS: Record<SimPlant, readonly string[]> = {
  elevator: ['movingMassLb', 'spoolDiameterIn', 'travelIn'],
  arm: ['movingMassLb', 'comIn', 'minDeg', 'maxDeg', 'startDeg'],
  flywheel: ['moiLbIn2'],
  simple: ['moiLbIn2', 'minDeg', 'maxDeg', 'startDeg'],
};

function readMechanism(r: Reader, v: unknown, i: number): SimMechanism {
  const p = `mechanisms.${i}`;
  const o = r.obj(v, p);
  const plant = r.oneOf(o, 'plant', p, SIM_PLANTS);
  r.unknownKeys(o, p, ['name', 'plant', 'motors', 'encoder', 'gearing', 'limitSwitches', ...MECH_KEYS[plant]]);
  const name = r.str(o, 'name', p);
  const motors = Array.isArray(o.motors) && o.motors.length >= 1 && o.motors.every((s) => typeof s === 'string' && s !== '') ? (o.motors as string[]) : null;
  if (!motors) r.error(`${p}.motors`, `${p}.motors must list at least one motor name.`);
  const encoder = o.encoder === null || o.encoder === undefined ? null : r.str(o, 'encoder', p);
  if (encoder !== null && motors && !motors.includes(encoder)) {
    r.error(`${p}.encoder`, `${p}.encoder "${encoder}" must be one of the mechanism's motors.`);
  }
  const m: SimMechanism = { name, plant, motors: motors ?? [], encoder, gearing: r.num(o, 'gearing', p, 0, 10000, true), limitSwitches: [] };
  if (plant === 'elevator') {
    m.movingMassLb = r.num(o, 'movingMassLb', p, 0, 200, true);
    m.spoolDiameterIn = r.num(o, 'spoolDiameterIn', p, 0, 12, true);
    m.travelIn = r.num(o, 'travelIn', p, 0, 200, true);
  } else if (plant === 'arm') {
    m.movingMassLb = r.num(o, 'movingMassLb', p, 0, 200, true);
    m.comIn = r.num(o, 'comIn', p, 0, 100, true);
  } else {
    m.moiLbIn2 = r.num(o, 'moiLbIn2', p, 0, 1e6, true);
  }
  if (plant === 'arm' || plant === 'simple') {
    m.minDeg = r.optNum(o, 'minDeg', p, -3600, 3600);
    m.maxDeg = r.optNum(o, 'maxDeg', p, -3600, 3600);
    m.startDeg = r.num(o, 'startDeg', p, -3600, 3600);
    if (m.minDeg != null && m.maxDeg != null && !(m.minDeg < m.maxDeg)) r.error(`${p}.minDeg`, `${p}.minDeg must be below maxDeg.`);
    else if ((m.minDeg != null && m.startDeg < m.minDeg) || (m.maxDeg != null && m.startDeg > m.maxDeg)) {
      r.error(`${p}.startDeg`, `${p}.startDeg must be between minDeg and maxDeg.`);
    }
  }
  if (o.limitSwitches !== undefined) {
    if (!Array.isArray(o.limitSwitches)) r.error(`${p}.limitSwitches`, `${p}.limitSwitches must be a list.`);
    else {
      m.limitSwitches = o.limitSwitches.map((sv, j) => {
        const sp = `${p}.limitSwitches.${j}`;
        const so = r.obj(sv, sp);
        r.unknownKeys(so, sp, ['device', 'at']);
        return { device: r.str(so, 'device', sp), at: r.oneOf(so, 'at', sp, ['min', 'max'] as const) };
      });
    }
  }
  return m;
}

function readServo(r: Reader, v: unknown, path: string): SimServo {
  const o = r.obj(v, path);
  const kind = r.oneOf(o, 'kind', path, ['servo', 'crServo'] as const);
  if (kind === 'servo') {
    r.unknownKeys(o, path, ['kind', 'rangeDeg', 'secPer60Deg']);
    return { kind, rangeDeg: r.num(o, 'rangeDeg', path, 0, 3600, true), secPer60Deg: r.num(o, 'secPer60Deg', path, 0, 10, true) };
  }
  r.unknownKeys(o, path, ['kind', 'freeRpm']);
  return { kind, freeRpm: r.num(o, 'freeRpm', path, 0, 10000, true) };
}

/**
 * Reads and checks a parsed kinetic-sim.json.  Errors make it unusable (ok false); warnings (keys a version 1 file does
 * not have, dropped) do not.  The file's own consistency is checked here; checkSimBindings checks it against the
 * robot configuration.
 */
export function parseSimConfig(raw: unknown): SimParse {
  const r = new Reader();
  if (!isObj(raw)) return { ok: false, issues: [{ level: 'error', path: '', message: 'The simulator file is not a JSON object.' }] };
  if (raw.format !== SIM_CONFIG_FORMAT) {
    return { ok: false, issues: [{ level: 'error', path: 'format', message: `This is not a ${SIM_CONFIG_FILE} file (format must be "${SIM_CONFIG_FORMAT}").` }] };
  }
  if (raw.version !== SIM_CONFIG_VERSION) {
    const newer = isNum(raw.version) && raw.version > SIM_CONFIG_VERSION;
    return {
      ok: false,
      issues: [
        {
          level: 'error',
          path: 'version',
          message: newer
            ? `This simulator file was made by a newer Kinetic (version ${raw.version}). Update Kinetic to use it.`
            : `The simulator file has no valid version (expected ${SIM_CONFIG_VERSION}).`,
        },
      ],
    };
  }
  r.unknownKeys(raw, '', TOP_KEYS);
  const units = r.obj(raw.units, 'units');
  for (const [k, want] of Object.entries(SIM_UNITS)) {
    if (units[k] !== want) r.error(`units.${k}`, `units.${k} must be "${want}" in version ${SIM_CONFIG_VERSION}.`);
  }
  r.unknownKeys(units, 'units', Object.keys(SIM_UNITS));

  const c = r.obj(raw.configuration, 'configuration');
  r.unknownKeys(c, 'configuration', ['name', 'source', 'file']);
  if (typeof c.name !== 'string') r.error('configuration.name', 'configuration.name must be text.');
  const configuration: SimConfigurationRef = {
    name: typeof c.name === 'string' ? c.name : '',
    source: r.oneOf(c, 'source', 'configuration', ['file', 'robot'] as const),
    file: r.str(c, 'file', 'configuration'),
  };
  if (/(^|[\\/])\.\.([\\/]|$)/.test(configuration.file) || /^([A-Za-z]:|[\\/])/.test(configuration.file)) {
    r.error('configuration.file', 'configuration.file must be a path inside the project folder.');
  }

  const rb = r.obj(raw.robot, 'robot');
  r.unknownKeys(rb, 'robot', ['massLb', 'widthIn', 'lengthIn', 'moiLbIn2']);
  const robot: SimRobotBody = {
    massLb: r.num(rb, 'massLb', 'robot', 0, 200, true),
    widthIn: r.num(rb, 'widthIn', 'robot', 0, 48, true),
    lengthIn: r.num(rb, 'lengthIn', 'robot', 0, 48, true),
    moiLbIn2: r.optNum(rb, 'moiLbIn2', 'robot', 0, 1e7, true),
  };
  const bt = r.obj(raw.battery, 'battery');
  r.unknownKeys(bt, 'battery', ['openCircuitVolts', 'internalOhms']);
  const battery: SimBattery = {
    openCircuitVolts: r.num(bt, 'openCircuitVolts', 'battery', 6, 16),
    internalOhms: r.num(bt, 'internalOhms', 'battery', 0, 1),
  };
  const drivetrain = readDrivetrain(r, raw.drivetrain);
  const odometry = readOdometry(r, raw.odometry);

  let imu: SimImu | null = null;
  if (raw.imu !== null && raw.imu !== undefined) {
    const io = r.obj(raw.imu, 'imu');
    r.unknownKeys(io, 'imu', ['device', 'logo', 'usb']);
    imu = { device: r.str(io, 'device', 'imu'), logo: r.oneOf(io, 'logo', 'imu', HUB_FACINGS), usb: r.oneOf(io, 'usb', 'imu', HUB_FACINGS) };
    const axis = (f: SimHubFacing) => (f === 'UP' || f === 'DOWN' ? 'z' : f === 'FORWARD' || f === 'BACKWARD' ? 'x' : 'y');
    if (axis(imu.logo) === axis(imu.usb)) r.error('imu.usb', 'imu.logo and imu.usb must face along different axes.');
  }

  const motors: Record<string, SimMotor> = {};
  for (const [name, v] of Object.entries(r.obj(raw.motors, 'motors'))) setOwn(motors, name, readMotor(r, v, name));
  const servos: Record<string, SimServo> = {};
  for (const [name, v] of Object.entries(r.obj(raw.servos, 'servos'))) setOwn(servos, name, readServo(r, v, `servos.${name}`));

  const mechanisms: SimMechanism[] = [];
  if (!Array.isArray(raw.mechanisms)) r.error('mechanisms', 'mechanisms must be a list.');
  else raw.mechanisms.forEach((m, i) => mechanisms.push(readMechanism(r, m, i)));
  const mechNames = new Set<string>();
  for (const m of mechanisms) {
    if (mechNames.has(m.name)) r.error('mechanisms', `Two mechanisms are named "${m.name}".`);
    mechNames.add(m.name);
  }

  const provenance: Record<string, SimProvenance> = {};
  for (const [k, v] of Object.entries(r.obj(raw.provenance, 'provenance'))) {
    if (has(SIM_PROVENANCES, v)) setOwn(provenance, k, v);
    else r.warn(`provenance.${k}`, `provenance.${k} must be one of ${SIM_PROVENANCES.join(', ')}; it was left out.`);
  }

  // one motor drives one thing
  const owner = new Map<string, string>();
  const claim = (motor: string, what: string, path: string) => {
    const prev = owner.get(motor);
    if (prev && prev !== what) r.error(path, `The motor "${motor}" is in ${prev} and ${what}; a motor drives one thing.`);
    else owner.set(motor, what);
  };
  if (drivetrain) {
    const wheels = new Set<string>();
    for (const n of drivetrainMotorNames(drivetrain)) {
      if (n && wheels.has(n)) r.error('drivetrain.motors', `The motor "${n}" is chosen for two drive wheels; each wheel needs its own motor.`);
      wheels.add(n);
      claim(n, 'the drivetrain', 'drivetrain.motors');
    }
  }
  mechanisms.forEach((m, i) => m.motors.forEach((n) => claim(n, `the mechanism "${m.name}"`, `mechanisms.${i}.motors`)));
  for (const [n, m] of Object.entries(motors)) {
    if (m.reversed && !mechanisms.some((x) => x.motors.includes(n))) {
      r.error(`motors.${n}.reversed`, `motors.${n}.reversed is for a mechanism's motors; "${n}" is in no mechanism.`);
    }
  }
  if (odometry.kind === 'driveEncoders' && !drivetrain) r.error('odometry.kind', 'Drive encoder odometry needs a drivetrain.');

  const issues = r.issues;
  if (issues.some((i) => i.level === 'error')) return { ok: false, issues };
  return {
    ok: true,
    issues,
    config: {
      format: SIM_CONFIG_FORMAT,
      version: SIM_CONFIG_VERSION,
      units: { ...SIM_UNITS },
      configuration,
      robot,
      battery,
      drivetrain,
      odometry,
      imu,
      motors,
      servos,
      mechanisms,
      provenance,
    },
  };
}

/** The drivetrain's motors: front left, front right, back left, back right; or the left side, then the right. */
export function drivetrainMotorNames(d: SimDrivetrain): string[] {
  const m = d.motors;
  return 'frontLeft' in m ? [m.frontLeft, m.frontRight, m.backLeft, m.backRight] : [...m.left, ...m.right];
}

// ------------------------------------------------------------------------------------------------ write

/**
 * The provenance entries that still name a value in the file: a field of the robot, battery, drivetrain, odometry (or
 * one of its pods), or IMU that exists; a motor or servo the file has (or a field under it); or a field of a mechanism
 * the file has.  An entry left behind by a removed motor, servo, mechanism, pod, drivetrain, or odometry kind is not.
 */
export function liveProvenance(c: SimConfigFile): Record<string, SimProvenance> {
  const field = (o: object | null, f: string): boolean =>
    o !== null && Object.prototype.hasOwnProperty.call(o, f) && (o as Record<string, unknown>)[f] !== undefined;
  const under = (key: string, prefix: string, names: Iterable<string>): boolean => {
    for (const n of names) if (key === `${prefix}${n}` || key.startsWith(`${prefix}${n}.`)) return true;
    return false;
  };
  const live = (key: string): boolean => {
    const dot = key.indexOf('.');
    const head = dot < 0 ? key : key.slice(0, dot);
    const rest = dot < 0 ? '' : key.slice(dot + 1);
    switch (head) {
      case 'robot':
        return field(c.robot, rest);
      case 'battery':
        return field(c.battery, rest);
      case 'drivetrain':
        return field(c.drivetrain, rest);
      case 'imu':
        return field(c.imu, rest);
      case 'odometry': {
        const pod = /^pods\.(\d+)\.(.+)$/.exec(rest);
        if (pod) return 'pods' in c.odometry && field(c.odometry.pods[Number(pod[1])] ?? null, pod[2]);
        return rest !== 'pods' && field(c.odometry, rest);
      }
      case 'motors':
        return under(key, 'motors.', Object.keys(c.motors));
      case 'servos':
        return under(key, 'servos.', Object.keys(c.servos));
      case 'mechanisms':
        return c.mechanisms.some((m) => key.startsWith(`mechanisms.${m.name}.`) && field(m, key.slice(`mechanisms.${m.name}.`.length)));
      default:
        return false;
    }
  };
  const out: Record<string, SimProvenance> = {};
  for (const [k, v] of Object.entries(c.provenance)) if (live(k)) setOwn(out, k, v);
  return out;
}

function ordered(c: SimConfigFile): Record<string, unknown> {
  const mech = (m: SimMechanism): Record<string, unknown> => {
    const o: Record<string, unknown> = { name: m.name, plant: m.plant, motors: [...m.motors], encoder: m.encoder, gearing: m.gearing };
    for (const k of MECH_KEYS[m.plant]) {
      const v = m[k as keyof SimMechanism];
      if (v !== undefined) o[k] = v;
    }
    o.limitSwitches = m.limitSwitches.map((s) => ({ device: s.device, at: s.at }));
    return o;
  };
  const sortKeys = <T,>(rec: Record<string, T>, f: (v: T) => unknown) =>
    Object.fromEntries(Object.keys(rec).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map((k) => [k, f(rec[k])]));
  return {
    format: c.format,
    version: c.version,
    units: { ...SIM_UNITS },
    configuration: { name: c.configuration.name, source: c.configuration.source, file: c.configuration.file },
    robot: { massLb: c.robot.massLb, widthIn: c.robot.widthIn, lengthIn: c.robot.lengthIn, moiLbIn2: c.robot.moiLbIn2 },
    battery: { openCircuitVolts: c.battery.openCircuitVolts, internalOhms: c.battery.internalOhms },
    drivetrain: c.drivetrain && {
      type: c.drivetrain.type,
      motors: 'frontLeft' in c.drivetrain.motors
        ? { frontLeft: c.drivetrain.motors.frontLeft, frontRight: c.drivetrain.motors.frontRight, backLeft: c.drivetrain.motors.backLeft, backRight: c.drivetrain.motors.backRight }
        : { left: [...c.drivetrain.motors.left], right: [...c.drivetrain.motors.right] },
      wheelDiameterIn: c.drivetrain.wheelDiameterIn,
      gearRatio: c.drivetrain.gearRatio,
      trackWidthIn: c.drivetrain.trackWidthIn,
      wheelbaseIn: c.drivetrain.wheelbaseIn,
      strafeEfficiency: c.drivetrain.strafeEfficiency,
    },
    odometry: 'pods' in c.odometry ? { kind: c.odometry.kind, pods: c.odometry.pods.map((p) => ({ ...p })) } : { ...c.odometry },
    imu: c.imu && { device: c.imu.device, logo: c.imu.logo, usb: c.imu.usb },
    motors: sortKeys(c.motors, (m) => ({ catalogId: m.catalogId, custom: m.custom && { ...m.custom }, ...(m.reversed ? { reversed: true } : {}) })),
    servos: sortKeys(c.servos, (s) => ({ ...s })),
    mechanisms: c.mechanisms.map(mech),
    provenance: sortKeys(liveProvenance(c), (p) => p),
  };
}

/**
 * The file's text: stable key order (motors, servos, and provenance by name, in code point order), two-space indent, LF,
 * final newline.  Provenance entries that no longer name a value are left out ({@link liveProvenance}).
 */
export function serializeSimConfig(c: SimConfigFile): string {
  return `${JSON.stringify(ordered(c), null, 2)}\n`;
}

// ------------------------------------------------------------------------------------------------ bindings

/** A configured device as the binding check needs it (robotConfigXml's ConfigDevice fits). */
export interface SimDeviceRef {
  name: string;
  tag: string;
  kind: SimDeviceKind;
}

/** "a motor", "an I2C device", "a motor or continuous rotation servo". */
function kindWords(kinds: readonly SimDeviceKind[]): string {
  const words = kinds.map((k) => DEVICE_KIND_LABELS[k]);
  return `${/^[aeioI]/.test(words[0]) ? 'an' : 'a'} ${words.join(' or ')}`;
}

/** I2C devices the simulator models without a sim file entry (FS7 sensors and the hub IMUs), by tag: what each reads. */
const SIMULATED_I2C: Readonly<Record<string, string>> = {
  REV_VL53L0X_RANGE_SENSOR: 'measures the distance to the wall or object it faces',
  RevColorSensorV3: 'reads the floor under it, or what it faces',
  LynxColorSensor: 'reads the floor under it, or what it faces',
  ControlHubImuBHI260AP: 'turns with the robot, mounted logo up, USB forward',
  LynxEmbeddedIMU: 'turns with the robot, mounted logo up, USB forward',
};

/** What drives or reads one configured device in the simulator. */
export interface SimBinding {
  device: string;
  kind: SimDeviceRef['kind'];
  /** drivetrain, mechanism, free (a motor with no load), servo, limit (a limit switch), imu, odometry, sensor, or inert. */
  to: 'drivetrain' | 'mechanism' | 'free' | 'servo' | 'limit' | 'imu' | 'odometry' | 'sensor' | 'inert';
  /** The mechanism's name, or a short note ("reads zeros until distance sensors are simulated"). */
  detail: string;
}

/**
 * Binds every configured device to what drives or reads it, and lists what does not fit: a name the file uses that the
 * configuration lacks (a warning: the simulator creates it when the code asks), a device of the wrong kind, and a
 * configured motor or servo with no model (an error).
 */
export function checkSimBindings(c: SimConfigFile, devices: readonly SimDeviceRef[]): { bindings: SimBinding[]; issues: SimIssue[] } {
  const issues: SimIssue[] = [];
  const byName = new Map(devices.map((d) => [d.name, d]));
  const need = (name: string, kinds: readonly SimDeviceRef['kind'][], path: string, what: string) => {
    const d = byName.get(name);
    if (!d) {
      issues.push({ level: 'warning', path, message: `${what} "${name}" is not in the configuration. The simulator creates it when the code asks for it.` });
    } else if (!kinds.includes(d.kind)) {
      issues.push({ level: 'error', path, message: `${what} "${name}" is ${kindWords([d.kind])} (${d.tag}) in the configuration, not ${kindWords(kinds)}.` });
    }
  };
  const dtMotors = c.drivetrain ? drivetrainMotorNames(c.drivetrain) : [];
  dtMotors.forEach((n) => need(n, ['motor'], 'drivetrain.motors', 'The drive motor'));
  c.mechanisms.forEach((m, i) => {
    m.motors.forEach((n) => need(n, ['motor', 'crServo'], `mechanisms.${i}.motors`, `The motor of "${m.name}"`));
    m.limitSwitches.forEach((s, j) => need(s.device, ['digital', 'analog'], `mechanisms.${i}.limitSwitches.${j}`, `The limit switch of "${m.name}"`));
  });
  const o = c.odometry;
  if (o.kind === 'deadWheels2' || o.kind === 'deadWheels3') o.pods.forEach((p, i) => need(p.encoder, ['motor'], `odometry.pods.${i}.encoder`, 'The pod encoder port'));
  if (o.kind === 'pinpoint' || o.kind === 'otos') need(o.device, ['i2c'], 'odometry.device', o.kind === 'pinpoint' ? 'The Pinpoint' : 'The OTOS');
  if (c.imu) need(c.imu.device, ['i2c'], 'imu.device', 'The IMU');

  const mechOf = new Map<string, string>();
  c.mechanisms.forEach((m) => m.motors.forEach((n) => mechOf.set(n, m.name)));
  const limitOf = new Map<string, string>();
  c.mechanisms.forEach((m) => m.limitSwitches.forEach((s) => limitOf.set(s.device, `${m.name} (${s.at === 'min' ? 'bottom' : 'top'})`)));
  const podPorts = new Set(o.kind === 'deadWheels2' || o.kind === 'deadWheels3' ? o.pods.map((p) => p.encoder) : []);
  const odoDevice = o.kind === 'pinpoint' || o.kind === 'otos' ? o.device : null;

  const bindings: SimBinding[] = devices.map((d): SimBinding => {
    const b = (to: SimBinding['to'], detail = ''): SimBinding => ({ device: d.name, kind: d.kind, to, detail });
    switch (d.kind) {
      case 'motor':
        if (!ownValue(c.motors, d.name)) issues.push({ level: 'error', path: `motors.${d.name}`, message: `Choose the motor model of "${d.name}".` });
        if (dtMotors.includes(d.name)) return b('drivetrain');
        if (mechOf.has(d.name)) return b('mechanism', mechOf.get(d.name));
        return b('free', podPorts.has(d.name) ? 'its encoder port reads an odometry pod' : 'spins with no load');
      case 'servo':
      case 'crServo': {
        const s = ownValue(c.servos, d.name);
        if (!s) issues.push({ level: 'error', path: `servos.${d.name}`, message: `Set the speed of the servo "${d.name}".` });
        else if ((s.kind === 'crServo') !== (d.kind === 'crServo')) {
          issues.push({ level: 'error', path: `servos.${d.name}`, message: `"${d.name}" is ${d.kind === 'crServo' ? 'a continuous rotation servo' : 'a servo'} in the configuration, but the file sets it as ${s.kind === 'crServo' ? 'a continuous rotation servo' : 'a servo'}.` });
        }
        if (mechOf.has(d.name)) return b('mechanism', mechOf.get(d.name));
        return b('servo');
      }
      case 'digital':
      case 'analog':
        return limitOf.has(d.name) ? b('limit', limitOf.get(d.name)) : b('inert', d.kind === 'digital' ? 'reads not pressed' : 'reads 0 V');
      case 'i2c':
        if (c.imu?.device === d.name) return b('imu');
        if (odoDevice === d.name) return b('odometry');
        if (ownValue(SIMULATED_I2C, d.tag)) return b(d.tag === 'ControlHubImuBHI260AP' || d.tag === 'LynxEmbeddedIMU' ? 'imu' : 'sensor', ownValue(SIMULATED_I2C, d.tag));
        return b('inert', 'reads zeros until this sensor type is simulated');
      case 'webcam':
      case 'ethernet':
        return b('inert', 'builds, and reports no detections until vision is simulated');
      default:
        return b('inert', 'reads zeros');
    }
  });
  for (const name of Object.keys(c.motors)) {
    if (!byName.has(name)) issues.push({ level: 'warning', path: `motors.${name}`, message: `"${name}" has a motor model but is not in the configuration.` });
  }
  return { bindings, issues };
}
