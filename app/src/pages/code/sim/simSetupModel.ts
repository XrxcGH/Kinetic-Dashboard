// The simulator's first-run form, pure part (FTC-SIM-SPEC FS3): a kinetic-sim.json draft from the robot configuration,
// prefilled from what Kinetic already saved in the project (kinetic.project.json: the Auto Builder's robot and the
// Mechanisms page's setups) and from the motor catalog, plus the checks the form shows.  No React and no IPC, so
// tests/sim/simSetupModel.test.mjs imports it directly (relative imports carry .ts).
import type { CatalogMotor } from '../../../../shared/motorCatalog.ts';
import { IMU_TAGS, OTOS_TAG, PINPOINT_TAG, type RobotConfiguration } from '../../../../shared/robotConfigXml.ts';
import {
  SIM_DEFAULTS,
  checkSimBindings,
  liveProvenance,
  newSimConfig,
  ownValue,
  parseSimConfig,
  serializeSimConfig,
  setOwn,
  type SimBinding,
  type SimConfigFile,
  type SimConfigurationRef,
  type SimDrivetrainType,
  type SimIssue,
  type SimMechanism,
  type SimMotor,
  type SimPlant,
  type SimProvenance,
} from '../../../../shared/simConfig.ts';
import { parseKinetic, toV2, travelUnits, type KineticMechanism, type MechanismType } from '../../../mechanisms/types.ts';

/** Catalog ids a configuration tag names without doubt (the SDK's other motor tags cover several gearboxes). */
export const TAG_CATALOG: Readonly<Record<string, string>> = {
  RevRobotics20HDHexMotor: 'rev-hd-hex-20-spur',
  RevRobotics40HDHexMotor: 'rev-hd-hex-40-spur',
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const pos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const round = (v: number, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits;

// ------------------------------------------------------------------------------------------------ drive motor names

/** Words of a device name: "leftFront_drive" → left, front, drive. */
function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

type Corner = 'frontLeft' | 'frontRight' | 'backLeft' | 'backRight';

/** The corner a drive motor's name says, or null ("left_front_drive", "frontLeft", "fl"). */
export function cornerOf(name: string): Corner | null {
  const w = words(name);
  const short: Record<string, Corner> = { fl: 'frontLeft', lf: 'frontLeft', fr: 'frontRight', rf: 'frontRight', bl: 'backLeft', lb: 'backLeft', br: 'backRight', rb: 'backRight' };
  for (const x of w) if (short[x]) return short[x];
  const front = w.includes('front');
  const back = w.includes('back') || w.includes('rear');
  const left = w.includes('left');
  const right = w.includes('right');
  if (front === back || left === right) return null;
  return `${front ? 'front' : 'back'}${left ? 'Left' : 'Right'}` as Corner;
}

/** The four mecanum motors when the names say each corner once, else null. */
export function guessMecanum(motorNames: readonly string[]): Record<Corner, string> | null {
  const out: Partial<Record<Corner, string>> = {};
  for (const n of motorNames) {
    const c = cornerOf(n);
    if (!c) continue;
    if (out[c]) return null;
    out[c] = n;
  }
  return out.frontLeft && out.frontRight && out.backLeft && out.backRight ? (out as Record<Corner, string>) : null;
}

/** Tank sides from names with "left" or "right" and "drive" (or "wheel"), when both sides have one or two motors. */
export function guessTank(motorNames: readonly string[]): { left: string[]; right: string[] } | null {
  const driveLike = motorNames.filter((n) => words(n).some((w) => w === 'drive' || w === 'wheel' || w === 'motor'));
  const left = driveLike.filter((n) => words(n).includes('left'));
  const right = driveLike.filter((n) => words(n).includes('right'));
  if (left.length < 1 || right.length < 1 || left.length > 2 || right.length > 2) return null;
  return { left, right };
}

// ------------------------------------------------------------------------------------------------ prefill

/** The catalog motor of a free speed (within 3%), or null. */
export function catalogByRpm(catalog: readonly CatalogMotor[], rpm: number): CatalogMotor | null {
  let best: CatalogMotor | null = null;
  for (const m of catalog) {
    const off = Math.abs(m.freeRpm - rpm) / rpm;
    if (off <= 0.03 && (!best || off < Math.abs(best.freeRpm - rpm) / rpm)) best = m;
  }
  return best;
}

const PLANT_OF: Partial<Record<MechanismType, SimPlant>> = { lift: 'elevator', arm: 'arm', flywheel: 'flywheel', turret: 'simple', roller: 'simple' };
/** Generic inertias when the Mechanisms page has none (lb·in² at the output). */
const DEFAULT_MOI: Record<'flywheel' | 'simple', number> = { flywheel: 5, simple: 10 };

/** One Mechanisms page setup as a plant, with the provenance of each value; null for servo positions or no motor. */
export function mechanismFromKinetic(
  name: string,
  k: KineticMechanism,
  catalog: readonly CatalogMotor[],
): { mechanism: SimMechanism; provenance: Record<string, SimProvenance>; notes: string[] } | null {
  const plant = PLANT_OF[k.type];
  const motors = k.motors.map((m) => m.name).filter(Boolean);
  if (!plant || motors.length === 0) return null;
  const prov: Record<string, SimProvenance> = {};
  const notes: string[] = [];
  const key = (field: string) => `mechanisms.${name}.${field}`;
  const tag = (field: string, source: SimProvenance | null | undefined) => {
    prov[key(field)] = source ?? 'typed';
  };
  const ph = k.physics;
  const enc = k.motors.find((m) => m.encoder)?.name ?? null;
  const m: SimMechanism = { name, plant, motors, encoder: enc, gearing: pos(ph.gearing) ? ph.gearing : 1, limitSwitches: [] };
  tag('gearing', pos(ph.gearing) ? 'typed' : 'default');
  if (k.limitSwitch) m.limitSwitches.push({ device: k.limitSwitch, at: k.limitSwitchEnd ?? 'min' });

  const mass = pos(ph.movingMassLb.value) ? ph.movingMassLb.value : null;
  if (plant === 'elevator' || plant === 'arm') {
    m.movingMassLb = mass ?? 2;
    tag('movingMassLb', mass ? ph.movingMassLb.source : 'default');
  }
  if (plant === 'elevator') {
    m.spoolDiameterIn = pos(ph.spoolDiameterIn) ? ph.spoolDiameterIn : 1.5;
    tag('spoolDiameterIn', pos(ph.spoolDiameterIn) ? 'typed' : 'default');
    let travel: number | null = null;
    const units = travelUnits(k);
    if (units != null && k.units === 'in') travel = units;
    else if (k.calibration && pos(ph.spoolDiameterIn)) {
      const cpr = catalog.find((c) => c.id === ph.motor)?.encoderCountsPerRev ?? ph.motorOther?.encoderCountsPerRev ?? null;
      if (pos(cpr)) travel = (Math.abs(k.calibration.topTicks - k.calibration.zeroTicks) / (cpr * m.gearing)) * Math.PI * ph.spoolDiameterIn;
    }
    m.travelIn = travel && travel > 0 ? round(travel, 2) : 30;
    tag('travelIn', travel && travel > 0 ? 'measured' : 'default');
  }
  if (plant === 'arm') {
    const c = ph.comOffsetIn;
    const parts = [c.x, c.y, c.z].filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const com = parts.length ? Math.hypot(...parts) : 0;
    m.comIn = com > 0 ? round(com, 2) : 6;
    tag('comIn', com > 0 ? c.source : 'default');
    m.minDeg = null;
    m.maxDeg = null;
    m.startDeg = 0;
    const cal = k.calibration;
    if (cal && cal.horizontalTicks != null && pos(k.ticksPerUnit) && k.units === 'deg') {
      const deg = (ticks: number) => round(((ticks - cal.horizontalTicks!) * cal.encoderSign) / k.ticksPerUnit!, 1);
      const a = deg(cal.zeroTicks);
      const b = deg(cal.topTicks);
      m.minDeg = Math.min(a, b);
      m.maxDeg = Math.max(a, b);
      m.startDeg = a;
      for (const f of ['minDeg', 'maxDeg', 'startDeg']) tag(f, 'measured');
    } else {
      for (const f of ['minDeg', 'maxDeg', 'startDeg']) tag(f, 'default');
      notes.push(`"${name}" has no arm calibration with a horizontal mark, so it starts horizontal with no hard stops. Set them below.`);
    }
  }
  if (plant === 'flywheel' || plant === 'simple') {
    const moi = pos(ph.moiLbIn2.value) ? ph.moiLbIn2.value : null;
    m.moiLbIn2 = moi ?? DEFAULT_MOI[plant];
    tag('moiLbIn2', moi ? ph.moiLbIn2.source : 'default');
    if (plant === 'simple') {
      m.minDeg = null;
      m.maxDeg = null;
      m.startDeg = 0;
    }
  }
  return { mechanism: m, provenance: prov, notes };
}

export interface DraftInput {
  configuration: RobotConfiguration;
  ref: SimConfigurationRef;
  /** kinetic.project.json, parsed (null when the project has none). */
  project: Record<string, unknown> | null;
  catalog: readonly CatalogMotor[];
  /** The project's current kinetic-sim.json, when it has a valid one: its values win. */
  existing?: SimConfigFile | null;
}

/**
 * A draft for the form: the existing file's values when there is one; otherwise generic defaults, overwritten by what
 * kinetic.project.json and the catalog know.  Every configured motor and servo gets an entry; notes say what was filled
 * from where and what still needs a choice.
 */
export function buildDraft(input: DraftInput): { config: SimConfigFile; notes: string[] } {
  const { configuration, ref, project, catalog, existing } = input;
  const notes: string[] = [];
  const motorDevices = configuration.devices.filter((d) => d.kind === 'motor');
  const servoDevices = configuration.devices.filter((d) => d.kind === 'servo' || d.kind === 'crServo');
  const motorNames = motorDevices.map((d) => d.name);

  if (existing) {
    const c: SimConfigFile = structuredClone(existing);
    c.configuration = { ...ref };
    for (const d of motorDevices) if (!ownValue(c.motors, d.name)) setOwn(c.motors, d.name, { catalogId: ownValue(TAG_CATALOG, d.tag) ?? null, custom: null });
    for (const d of servoDevices) if (!ownValue(c.servos, d.name)) setOwn(c.servos, d.name, defaultServo(d.kind === 'crServo'));
    const gone = Object.keys(c.motors).filter((n) => !motorNames.includes(n));
    for (const n of gone) delete c.motors[n];
    const servoNames = servoDevices.map((d) => d.name);
    const goneServos = Object.keys(c.servos).filter((n) => !servoNames.includes(n));
    for (const n of goneServos) delete c.servos[n];
    if (gone.length) notes.push(`Left out the motor models of ${gone.map((n) => `"${n}"`).join(', ')}: the configuration no longer has them.`);
    if (goneServos.length) notes.push(`Left out the servo settings of ${goneServos.map((n) => `"${n}"`).join(', ')}: the configuration no longer has them.`);
    c.provenance = liveProvenance(c);
    return { config: c, notes };
  }

  const c = newSimConfig(ref);
  const prov = c.provenance;
  const robot = isObj(project?.robot) ? project.robot : null;
  const rprov = isObj(robot?.provenance) ? (robot.provenance as Record<string, unknown>) : {};
  const provOf = (field: string): SimProvenance => {
    const p = rprov[field];
    return p === 'measured' || p === 'datasheet' || p === 'typed' || p === 'estimated' ? p : 'typed';
  };
  for (const f of ['massLb', 'widthIn', 'lengthIn']) prov[`robot.${f}`] = 'default';
  prov['battery.openCircuitVolts'] = 'default';
  prov['battery.internalOhms'] = 'default';

  if (robot) {
    const bumper = pos(robot.bumperIn) ? robot.bumperIn : 0;
    if (pos(robot.massLb)) {
      c.robot.massLb = robot.massLb;
      prov['robot.massLb'] = provOf('massLb');
    }
    if (pos(robot.widthIn)) {
      c.robot.widthIn = round(robot.widthIn + 2 * bumper, 2);
      prov['robot.widthIn'] = provOf('widthIn');
    }
    if (pos(robot.lengthIn)) {
      c.robot.lengthIn = round(robot.lengthIn + 2 * bumper, 2);
      prov['robot.lengthIn'] = provOf('lengthIn');
    }
    if (pos(robot.moiLbIn2)) {
      c.robot.moiLbIn2 = robot.moiLbIn2;
      prov['robot.moiLbIn2'] = provOf('moiLbIn2');
    }
    notes.push('Filled the robot size and mass from the Auto Builder robot in kinetic.project.json.');
  }

  // drivetrain
  const savedType = robot?.drivetrain;
  const mec = guessMecanum(motorNames);
  const tank = guessTank(motorNames);
  // the Auto Builder's types the simulator models keep their type (an X-drive stays an X-drive)
  const known = savedType === 'mecanum' || savedType === 'xdrive' || savedType === 'tank';
  let type: SimDrivetrainType | null = known ? (savedType as SimDrivetrainType) : mec ? 'mecanum' : tank ? 'tank' : null;
  if (savedType === 'swerve') {
    notes.push('The Auto Builder robot is a swerve drive, which the simulator does not model yet. Choose mecanum, X-drive, or tank, or leave the drivetrain off.');
    type = null;
  }
  if (type) {
    c.drivetrain = {
      type,
      motors: type === 'tank' ? (tank ?? { left: [], right: [] }) : (mec ?? { frontLeft: '', frontRight: '', backLeft: '', backRight: '' }),
      wheelDiameterIn: pos(robot?.wheelDiameterIn) ? robot.wheelDiameterIn : SIM_DEFAULTS.wheelDiameterIn,
      gearRatio: isObj(robot?.motor) && pos(robot.motor.gearRatio) ? robot.motor.gearRatio : SIM_DEFAULTS.gearRatio,
      trackWidthIn: pos(robot?.trackWidthIn) ? robot.trackWidthIn : SIM_DEFAULTS.trackWidthIn,
      wheelbaseIn: pos(robot?.wheelbaseIn) ? robot.wheelbaseIn : SIM_DEFAULTS.wheelbaseIn,
      strafeEfficiency: type === 'mecanum' ? SIM_DEFAULTS.strafeEfficiency : 1,
    };
    for (const f of ['wheelDiameterIn', 'trackWidthIn', 'wheelbaseIn'] as const) {
      prov[`drivetrain.${f}`] = pos(robot?.[f]) ? provOf(f) : 'default';
    }
    prov['drivetrain.gearRatio'] = isObj(robot?.motor) && pos(robot.motor.gearRatio) ? provOf('motor') : 'default';
    prov['drivetrain.strafeEfficiency'] = 'default';
    if (type === 'tank' ? !tank : !mec) notes.push('Choose which motor drives each wheel: the motor names did not say.');
  }

  // motor models
  const driveRpm = isObj(robot?.motor) && pos(robot.motor.rpm) ? robot.motor.rpm : null;
  const driveCatalog = driveRpm ? catalogByRpm(catalog, driveRpm) : null;
  const dtNames = new Set(c.drivetrain ? Object.values(c.drivetrain.motors).flat() : []);
  for (const d of motorDevices) {
    const m: SimMotor = { catalogId: null, custom: null };
    if (dtNames.has(d.name) && driveCatalog) {
      m.catalogId = driveCatalog.id;
      prov[`motors.${d.name}`] = provOf('motor');
    } else if (ownValue(TAG_CATALOG, d.tag)) {
      m.catalogId = ownValue(TAG_CATALOG, d.tag) ?? null;
      prov[`motors.${d.name}`] = 'datasheet';
    }
    setOwn(c.motors, d.name, m);
  }
  for (const d of servoDevices) {
    setOwn(c.servos, d.name, defaultServo(d.kind === 'crServo'));
    prov[`servos.${d.name}`] = 'default';
  }

  // mechanisms from the Mechanisms page
  const mechs = Array.isArray(robot?.mechanisms) ? robot.mechanisms : [];
  for (const entry of mechs) {
    if (!isObj(entry) || typeof entry.name !== 'string' || entry.kinetic === undefined) continue;
    const parsed = parseKinetic(entry.kinetic);
    if (!parsed.ok) continue;
    const k = toV2(parsed.value);
    const got = mechanismFromKinetic(entry.name, k, catalog);
    if (!got) continue;
    if (got.mechanism.motors.some((n) => dtNames.has(n))) {
      notes.push(`Left out the mechanism "${entry.name}": one of its motors also drives the drivetrain.`);
      continue;
    }
    c.mechanisms.push(got.mechanism);
    Object.assign(prov, got.provenance);
    notes.push(...got.notes);
    if (k.physics.motor && catalog.some((x) => x.id === k.physics.motor)) {
      for (const n of got.mechanism.motors) {
        if (ownValue(c.motors, n)) {
          setOwn(c.motors, n, { catalogId: k.physics.motor, custom: null });
          prov[`motors.${n}`] = 'datasheet';
        }
      }
    }
    // a motor the Mechanisms page sets to REVERSE (direction confirmed on the robot) is mounted mirrored
    for (const m of k.motors) {
      const sim = m.direction === 'REVERSE' && got.mechanism.motors.includes(m.name) ? ownValue(c.motors, m.name) : undefined;
      if (sim) sim.reversed = true;
    }
  }
  if (c.mechanisms.length) notes.push(`Filled ${c.mechanisms.length === 1 ? 'one mechanism' : `${c.mechanisms.length} mechanisms`} from the Mechanisms page.`);

  // IMU and odometry
  const imu = configuration.devices.find((d) => d.kind === 'i2c' && IMU_TAGS.includes(d.tag));
  if (imu) {
    c.imu = { device: imu.name, logo: 'UP', usb: 'FORWARD' };
    tagImuDefaults(c);
  }
  const pinpoint = configuration.devices.find((d) => d.tag === PINPOINT_TAG);
  const otos = configuration.devices.find((d) => d.tag === OTOS_TAG);
  if (pinpoint) {
    c.odometry = { kind: 'pinpoint', device: pinpoint.name, forwardPodYIn: 0, strafePodXIn: 0, podTicksPerMm: SIM_DEFAULTS.pinpointTicksPerMm };
    for (const f of ['forwardPodYIn', 'strafePodXIn', 'podTicksPerMm']) prov[`odometry.${f}`] = 'default';
  } else if (otos) {
    c.odometry = { kind: 'otos', device: otos.name, offsetXIn: 0, offsetYIn: 0, offsetHeadingDeg: 0, linearScalar: 1, angularScalar: 1 };
    for (const f of ['offsetXIn', 'offsetYIn', 'offsetHeadingDeg', 'linearScalar', 'angularScalar']) prov[`odometry.${f}`] = 'default';
  } else if (c.drivetrain) {
    c.odometry = { kind: 'driveEncoders' };
  }
  const needModel = motorDevices.filter((d) => !c.motors[d.name].catalogId).length;
  if (needModel) notes.push(`Choose the model of ${needModel === 1 ? 'one motor' : `${needModel} motors`}: the configuration does not say which gearbox ${needModel === 1 ? 'it has' : 'they have'}.`);
  return { config: c, notes };
}

export function defaultServo(cr: boolean): SimConfigFile['servos'][string] {
  return cr ? { kind: 'crServo', freeRpm: SIM_DEFAULTS.crServoFreeRpm } : { kind: 'servo', rangeDeg: SIM_DEFAULTS.servoRangeDeg, secPer60Deg: SIM_DEFAULTS.servoSecPer60Deg };
}

// ------------------------------------------------------------------------------------------------ active configuration

const sentence = (t: string): string => (/[.!?]$/.test(t) ? t : `${t}.`);

/**
 * The robot's answer to GET /api/config/active (shared/protocol.ts ActiveConfigJson) as the configuration's name and
 * XML, or the sentence to show: an older library that lacks the endpoint, no active configuration, competition mode, or
 * an unexpected answer.
 */
export function readActiveConfig(status: number, text: string): { name: string; xml: string } | { error: string } {
  const body = text.trim();
  if (status === 404 && body.startsWith('Not found:')) {
    return { error: 'The robot\'s Kinetic library cannot send its active configuration. Update the Kinetic library, or use "Choose a file on the robot" instead.' };
  }
  if (status === 404) return { error: `${sentence(body || 'The robot has no active configuration')} Choose a saved configuration on the robot first.` };
  if (status !== 200) return { error: sentence(body || `The robot answered ${status}`) };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { error: 'The robot sent an unexpected answer for its active configuration.' };
  }
  if (!isObj(v) || typeof v.name !== 'string' || typeof v.xml !== 'string') {
    return { error: 'The robot sent an unexpected answer for its active configuration.' };
  }
  return { name: v.name, xml: v.xml };
}

// ------------------------------------------------------------------------------------------------ checks

export interface DraftCheck {
  /** Errors block Save; warnings do not. */
  issues: SimIssue[];
  bindings: SimBinding[];
  /** The file text Save writes (null while there are errors). */
  text: string | null;
  /** The draft as file text, errors or not (what "unsaved" compares). */
  serialized: string;
}

/** Validates a draft exactly as the simulator will read it (serialize, parse) and binds it to the configuration. */
export function checkDraft(config: SimConfigFile, configuration: RobotConfiguration): DraftCheck {
  const text = serializeSimConfig(config);
  const parsed = parseSimConfig(JSON.parse(text) as unknown);
  const bound = checkSimBindings(config, configuration.devices);
  const issues = [...parsed.issues, ...bound.issues];
  return { issues, bindings: bound.bindings, text: issues.some((i) => i.level === 'error') ? null : text, serialized: text };
}

// ------------------------------------------------------------------------------------------------ unsaved changes

/** What the project holds: kinetic-sim.json's text and the configuration copy, as last read or saved. */
export interface SavedSetup {
  text: string;
  xml: string;
}

/**
 * True when the form holds something the project does not: a configuration loaded or pulled and not saved yet, or an
 * edit.  A pull only fills the form; TeamCode/kinetic-sim-robot.xml and kinetic-sim.json are written on Save.
 */
export function setupUnsaved(saved: SavedSetup | null, serialized: string | null, xml: string | null): boolean {
  if (serialized == null || xml == null) return false;
  return !saved || saved.text !== serialized || saved.xml !== xml;
}

/** True when a navigation from `from` to `to` leaves `home` (the page that shows the form) with unsaved changes. */
export function leaveNeedsConfirm(home: string, from: string, to: string, unsaved: boolean): boolean {
  return unsaved && from === home && to !== home;
}

// ------------------------------------------------------------------------------------------------ default hints

const ROBOT_HINTS: Readonly<Record<string, string>> = {
  massLb: 'Weigh the robot with its battery.',
  widthIn: 'Measure side to side at the widest point.',
  lengthIn: 'Measure front to back at the longest point.',
  moiLbIn2: 'Read it from your CAD model.',
};
const BATTERY_HINTS: Readonly<Record<string, string>> = {
  openCircuitVolts: 'Measure a charged battery with a meter.',
  internalOhms: 'Measure it with a battery analyzer.',
};
const DRIVETRAIN_HINTS: Readonly<Record<string, string>> = {
  wheelDiameterIn: 'Measure across the wheel.',
  gearRatio: 'Turn a wheel once and count the motor turns.',
  trackWidthIn: 'Measure between the left and right wheel centers.',
  wheelbaseIn: 'Measure between the front and back wheel centers.',
  strafeEfficiency: 'Strafe a measured distance and divide by what the wheels report.',
};
const ODOMETRY_HINTS: Readonly<Record<string, string>> = {
  forwardPodYIn: 'Measure from the robot center.',
  strafePodXIn: 'Measure from the robot center.',
  podTicksPerMm: 'Roll the pod 100 mm and divide the ticks by 100.',
  offsetXIn: 'Measure from the robot center to the sensor.',
  offsetYIn: 'Measure from the robot center to the sensor.',
  offsetHeadingDeg: 'Measure how far the sensor turns from forward.',
  linearScalar: 'Drive a measured distance to calibrate it.',
  angularScalar: 'Spin the robot a known number of turns to calibrate it.',
};
const POD_HINTS: Readonly<Record<string, string>> = {
  xIn: 'Measure from the robot center.',
  yIn: 'Measure from the robot center.',
  wheelDiameterIn: 'Measure across the pod wheel.',
  ticksPerRev: 'Turn the pod wheel once and read the ticks.',
};
const MECHANISM_HINTS: Readonly<Record<string, string>> = {
  gearing: 'Turn the output once and count the motor turns.',
  movingMassLb: 'Weigh the parts that move.',
  spoolDiameterIn: 'Measure the spool where the string wraps.',
  travelIn: 'Measure from the bottom to the top.',
  comIn: 'Measure from the pivot to the balance point.',
  moiLbIn2: 'Read it from your CAD model.',
  minDeg: 'Measure the angle at the lower stop.',
  maxDeg: 'Measure the angle at the upper stop.',
  startDeg: 'Measure the angle it starts at.',
};
const SERVO_HINTS: Readonly<Record<string, string>> = {
  rangeDeg: 'Measure the full sweep.',
  secPer60Deg: 'Time a 60° move.',
  freeRpm: 'Count the turns in one minute at full power.',
};
const CUSTOM_MOTOR_HINT = "Read it from the motor's data sheet.";
const IMU_HINTS: Readonly<Record<string, string>> = {
  logo: 'Look at the robot: which way the REV logo on the hub faces.',
  usb: "Look at the robot: which way the hub's USB ports face.",
};

/** Tags a newly picked IMU's mounting (logo up, USB forward) as generic defaults. */
export function tagImuDefaults(c: SimConfigFile): void {
  c.provenance['imu.logo'] = 'default';
  c.provenance['imu.usb'] = 'default';
}

/**
 * The short "measure it" hint the form shows under a value still at its generic default, by the value's dotted path
 * ("robot.massLb", "odometry.pods.0.xIn", "mechanisms.Lift.travelIn", "motors.arm.custom.freeRpm",
 * "servos.claw.rangeDeg"); null for a path with no hint.  Names may hold dots, so the field is the last part.
 */
export function defaultHint(path: string): string | null {
  const head = path.slice(0, path.indexOf('.'));
  const field = path.slice(path.lastIndexOf('.') + 1);
  const pick = (t: Readonly<Record<string, string>>) => ownValue(t, field) ?? null;
  switch (head) {
    case 'robot':
      return pick(ROBOT_HINTS);
    case 'battery':
      return pick(BATTERY_HINTS);
    case 'drivetrain':
      return pick(DRIVETRAIN_HINTS);
    case 'odometry':
      return /^odometry\.pods\.\d+\.[^.]+$/.test(path) ? pick(POD_HINTS) : pick(ODOMETRY_HINTS);
    case 'mechanisms':
      return pick(MECHANISM_HINTS);
    case 'servos':
      return pick(SERVO_HINTS);
    case 'imu':
      return pick(IMU_HINTS);
    case 'motors':
      return /\.custom\.[^.]+$/.test(path) ? CUSTOM_MOTOR_HINT : null;
    default:
      return null;
  }
}
