// Mechanism setup data: the `kinetic` object the Mechanisms wizard keeps on each `robot.mechanisms[]` entry of
// kinetic.project.json (MECHANISM-TOOLS-SPEC §3.8), with factories and a tolerant parser.  The Auto Builder owns the
// entry's name, xIn, yIn, and headingDeg; the wizard owns only this object.  Version 2 adds the physics block (each
// value tagged with where it came from); version 1 files (no physics) load unchanged.
// Pure and test-importable (node --test): no runtime imports outside this folder, which keeps it free of React and IPC.

// ------------------------------------------------------------------------------------------------ enums

export const MECHANISM_TYPES = ['lift', 'arm', 'turret', 'flywheel', 'roller', 'servo'] as const;
export type MechanismType = (typeof MECHANISM_TYPES)[number];

export const MECHANISM_TYPE_LABELS: Record<MechanismType, string> = {
  lift: 'Lift',
  arm: 'Arm',
  turret: 'Turret',
  flywheel: 'Flywheel',
  roller: 'Roller',
  servo: 'Servo positions',
};

/** Types that hold a position with an encoder: exactly one encoder motor, a calibration, soft limits, and homing. */
export const POSITION_TYPES: readonly MechanismType[] = ['lift', 'arm', 'turret'];
/** Types driven by motors (everything except servo positions). */
export const MOTOR_TYPES: readonly MechanismType[] = ['lift', 'arm', 'turret', 'flywheel', 'roller'];

export const isMechanismType = (s: unknown): s is MechanismType =>
  typeof s === 'string' && (MECHANISM_TYPES as readonly string[]).includes(s);
export const isPositionType = (t: MechanismType): boolean => POSITION_TYPES.includes(t);
export const isMotorType = (t: MechanismType): boolean => MOTOR_TYPES.includes(t);
/** Types that may be mounted on an arm (a wrist, item 11 S46): an arm (a motor wrist) or servo positions. */
export const WRIST_TYPES: readonly MechanismType[] = ['arm', 'servo'];
export const canMountOnArm = (t: MechanismType): boolean => WRIST_TYPES.includes(t);

/** Mechanism units (the library's KineticMechanismControl.units). */
export const MECHANISM_UNITS = ['in', 'deg', 'rev', 'ticks'] as const;
export type MechanismUnits = (typeof MECHANISM_UNITS)[number];
export const isMechanismUnits = (s: unknown): s is MechanismUnits =>
  typeof s === 'string' && (MECHANISM_UNITS as readonly string[]).includes(s);

/** Default units per type: lifts in inches, arms and turrets in degrees, spinning things in encoder ticks. */
export const DEFAULT_UNITS: Record<MechanismType, MechanismUnits> = {
  lift: 'in',
  arm: 'deg',
  turret: 'deg',
  flywheel: 'ticks',
  roller: 'ticks',
  servo: 'ticks',
};

/** Unit names for sentences ("Type the travel in inches"). */
export const UNIT_NAMES: Record<MechanismUnits, string> = { in: 'inches', deg: 'degrees', rev: 'revolutions', ticks: 'ticks' };

/** Ticks per unit a new unit choice starts with: 1 for ticks (nothing to measure), otherwise unknown until Calibrate. */
export const initialTicksPerUnit = (units: MechanismUnits): number | null => (units === 'ticks' ? 1 : null);

export type MotorDirection = 'FORWARD' | 'REVERSE';

/** The library's KineticGains.Gravity. */
export const GRAVITY_KINDS = ['NONE', 'STATIC', 'COSINE'] as const;
export type GravityKind = (typeof GRAVITY_KINDS)[number];

/** Gravity models each type may use; the first is the default.  A horizontal slide is a lift with NONE. */
export const GRAVITY_BY_TYPE: Record<MechanismType, readonly GravityKind[]> = {
  lift: ['STATIC', 'NONE'],
  arm: ['COSINE', 'NONE'],
  turret: ['NONE'],
  flywheel: ['NONE'],
  roller: ['NONE'],
  servo: ['NONE'],
};

/** Where a physics value came from (shown as a text tag next to it). */
export const PROVENANCES = ['measured', 'datasheet', 'typed', 'estimated'] as const;
export type Provenance = (typeof PROVENANCES)[number];
export const isProvenance = (s: unknown): s is Provenance =>
  typeof s === 'string' && (PROVENANCES as readonly string[]).includes(s);

/** Where the gain set came from: the robot's HOLD PROBE, a characterization fit, live tuning, typed, or untouched. */
export const GAIN_SOURCES = ['default', 'holdProbe', 'fit', 'tuned', 'typed'] as const;
export type GainSource = (typeof GAIN_SOURCES)[number];

export const HOMING_KINDS = ['limitSwitch', 'stall', 'zeroHere'] as const;
export type HomingKind = (typeof HOMING_KINDS)[number];

/** The seven volt gains of the library's KineticGains, in its set(...) order. */
export const GAIN_KEYS = ['kP', 'kI', 'kD', 'kS', 'kV', 'kA', 'kG'] as const;
export type GainKey = (typeof GAIN_KEYS)[number];

// ------------------------------------------------------------------------------------------------ shapes

export interface MechMotor {
  name: string; // Robot Controller configuration name
  direction: MotorDirection;
  encoder?: boolean; // this motor's encoder measures the mechanism
  follower?: boolean; // driven with the leader's power
}

export interface MechCalibration {
  zeroTicks: number;
  topTicks: number; // the far end of the sweep (the end stop for a turret)
  encoderSign: 1 | -1; // +1 when ticks grow toward the top
  horizontalTicks: number | null; // arms: the reading with the arm horizontal and forward
  measuredAt: string; // ISO date
}

export interface MechLimits {
  min: number; // soft limits in mechanism units, measured from zero
  max: number;
  maxPower: number; // 0..1, the generated code's output clamp
}

export interface MechGains {
  kP: number; // V per unit
  kI: number; // V per (unit·s)
  kD: number; // V per (unit/s)
  kS: number; // V
  kV: number; // V per (unit/s)
  kA: number; // V per (unit/s²)
  kG: number; // V (kCos in FTCLib and SolversLib for arms)
  gravity: GravityKind;
  source: GainSource;
}

export interface MechProfile {
  maxVelocity: number; // units/s
  maxAcceleration: number; // units/s²
}

export interface MechSetpoint {
  name: string; // uppercase Java identifier (the generated Setpoint enum)
  value: number; // position in units; velocity in units/s for a flywheel or roller; 0..1 for a servo
}

export interface Tagged {
  value: number | null;
  source: Provenance | null;
}

/** A motor typed by the student ("Other (type values)" in the Devices step): always tagged typed. */
export interface TypedMotor {
  freeRpm: number | null;
  encoderCountsPerRev: number | null; // ticks per output-shaft turn
  source: 'typed';
}

export interface MechPhysics {
  motor: string | null; // motor catalog id, or null for "Other (type values)"
  /** The typed motor values when the motor is not in the catalog (absent when none were typed). */
  motorOther?: TypedMotor | null;
  motorCount: number;
  gearing: number; // motor turns per output turn
  spoolDiameterIn?: number | null; // lifts
  movingMassLb: Tagged;
  comOffsetIn: { x: number | null; y: number | null; z: number | null; source: Provenance | null };
  moiLbIn2: Tagged;
}

export interface MechOutput {
  path: 'A' | 'B' | 'C';
  file: string | null;
  lastWritten: Record<string, number>; // Java constant name → value Kinetic last wrote
}

/** The `kinetic` object, version 2.  Optional keys after `output` are additions this module also reads and writes. */
export interface KineticMechanism {
  version: 2;
  type: MechanismType;
  motors: MechMotor[];
  limitSwitch: string | null;
  units: MechanismUnits;
  ticksPerUnit: number | null;
  calibration: MechCalibration | null;
  limits: MechLimits | null;
  homing: HomingKind | null;
  gains: MechGains;
  profile: MechProfile | null;
  setpoints: MechSetpoint[];
  physics: MechPhysics;
  output: MechOutput | null;
  /** Which end the limit switch reads true at (default 'min'). */
  limitSwitchEnd?: 'min' | 'max';
  /** Servo positions: the servo's configuration name and the endpoints from the range finder (0..1). */
  servo?: string | null;
  servoRange?: { min: number; max: number } | null;
  /** Flywheel: the device that feeds game pieces (optional; BURST needs it). */
  feed?: string | null;
  /** Status dates (ISO): Check passed, last edit, and last Save step. */
  checkedAt?: string | null;
  editedAt?: string | null;
  savedAt?: string | null;
  /**
   * Wrist on an arm (MECHANISM-TOOLS-SPEC §1.6, item 11 S46): the name of the arm this arm or servo rides on; absent or
   * null when it sits on the robot.  An arm wrist's cosine gravity then adds the parent arm's angle every loop.
   */
  mountedOn?: string | null;
  /** Servo positions: an analog-feedback servo (item 11 S46), checked like a turret (its position is measured). */
  hasFeedback?: boolean;
  /** The analog input the feedback servo's position wire is plugged into (Robot Controller configuration name). */
  feedbackInput?: string | null;
}

/** A version 1 object (rev 2 shape): the same without physics. */
export type KineticMechanismV1 = Omit<KineticMechanism, 'version' | 'physics'> & { version: 1; physics?: undefined };

/** What a project can hold: version 2, or version 1 loaded unchanged. */
export type AnyKineticMechanism = KineticMechanism | KineticMechanismV1;

/**
 * What the robot's HOLD PROBE reports (computed on the robot, MECHANISM-TOOLS-SPEC §3.6; the app only presents it).
 * upVolts: the open-loop volts where upward motion began; downVolts: where downward motion began, or null when it never
 * fell.  kG is the midpoint and kS half the band.  checks: the repeats at 25% and 75% of travel.
 */
export interface HoldProbeResult {
  kG: number;
  kS: number;
  upVolts: number;
  downVolts: number | null;
  neverFalls: boolean;
  springOrTubing: boolean;
  checks?: { atFraction: number; kG: number }[];
}

// ------------------------------------------------------------------------------------------------ factories

export function defaultGains(type: MechanismType): MechGains {
  return { kP: 0, kI: 0, kD: 0, kS: 0, kV: 0, kA: 0, kG: 0, gravity: GRAVITY_BY_TYPE[type][0], source: 'default' };
}

export function defaultPhysics(): MechPhysics {
  return {
    motor: null,
    motorCount: 1,
    gearing: 1,
    spoolDiameterIn: null,
    movingMassLb: { value: null, source: null },
    comOffsetIn: { x: null, y: null, z: null, source: null },
    moiLbIn2: { value: null, source: null },
  };
}

/** A new, empty mechanism of a type (the wizard's Type step). */
export function newMechanism(type: MechanismType): KineticMechanism {
  const m: KineticMechanism = {
    version: 2,
    type,
    motors: [],
    limitSwitch: null,
    units: DEFAULT_UNITS[type],
    ticksPerUnit: initialTicksPerUnit(DEFAULT_UNITS[type]),
    calibration: null,
    limits: null,
    homing: null,
    gains: defaultGains(type),
    profile: null,
    setpoints: [],
    physics: defaultPhysics(),
    output: null,
  };
  if (type === 'servo') {
    m.servo = null;
    m.servoRange = null;
  }
  if (type === 'flywheel') m.feed = null;
  return m;
}

/** Version 1 → 2: adds an empty physics block (the motor count from the motor list).  Version 2 is returned as is. */
export function toV2(m: AnyKineticMechanism): KineticMechanism {
  if (m.version === 2) return m;
  const physics = defaultPhysics();
  physics.motorCount = Math.max(1, m.motors.length);
  return { ...m, version: 2, physics };
}

// ------------------------------------------------------------------------------------------------ geometry

/** Travel in mechanism units between the two sweep marks, or null without a calibration and ticks per unit. */
export function travelUnits(m: Pick<KineticMechanism, 'calibration' | 'ticksPerUnit'>): number | null {
  const c = m.calibration;
  if (!c || !m.ticksPerUnit || !Number.isFinite(m.ticksPerUnit) || m.ticksPerUnit <= 0) return null;
  return Math.abs(c.topTicks - c.zeroTicks) / m.ticksPerUnit;
}

/** Ticks → mechanism units measured from zero (positive toward the top). */
export function ticksToUnits(m: Pick<KineticMechanism, 'calibration' | 'ticksPerUnit'>, ticks: number): number | null {
  const c = m.calibration;
  if (!c || !m.ticksPerUnit || m.ticksPerUnit <= 0) return null;
  return ((ticks - c.zeroTicks) * c.encoderSign) / m.ticksPerUnit;
}

/** Radians per mechanism unit, or null when the unit is not an angle (an arm in ticks or inches). */
export function radiansPerUnit(units: MechanismUnits): number | null {
  if (units === 'deg') return Math.PI / 180;
  if (units === 'rev') return 2 * Math.PI;
  return null;
}

/** The motor whose encoder measures the mechanism, or null when none is marked. */
export function encoderMotor(m: Pick<KineticMechanism, 'motors'>): MechMotor | null {
  return m.motors.find((x) => x.encoder) ?? null;
}

/** Every device name a mechanism uses (motors, limit switch, servo, its feedback input, and the feed device). */
export function deviceNames(m: AnyKineticMechanism): string[] {
  const out = m.motors.map((x) => x.name);
  if (m.limitSwitch) out.push(m.limitSwitch);
  if (m.servo) out.push(m.servo);
  if (hasServoFeedback(m) && m.feedbackInput) out.push(m.feedbackInput);
  if (m.feed) out.push(m.feed);
  return out.filter((n) => n.length > 0);
}

/** True for servo positions with analog position feedback (item 11 S46). */
export function hasServoFeedback(m: Pick<AnyKineticMechanism, 'type' | 'hasFeedback'>): boolean {
  return m.type === 'servo' && m.hasFeedback === true;
}

/** The arm a wrist rides on, or null when it sits on the robot (or its type cannot be mounted). */
export function parentArm(m: Pick<AnyKineticMechanism, 'type' | 'mountedOn'>): string | null {
  return canMountOnArm(m.type) && typeof m.mountedOn === 'string' && m.mountedOn ? m.mountedOn : null;
}

// ------------------------------------------------------------------------------------------------ parsing

export type KineticParse = { ok: true; value: AnyKineticMechanism; warnings: string[] } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Reads a `kinetic` object from a project file.  Unknown keys are kept (a newer Kinetic may have written them); a bad
 * or missing optional value falls back to its default with a warning; a missing version or type is an error, and the
 * caller then leaves the raw object untouched.
 */
export function parseKinetic(raw: unknown): KineticParse {
  if (!isObj(raw)) return { ok: false, error: 'The mechanism setup is not an object.' };
  const version = raw.version;
  if (version !== 1 && version !== 2) {
    return {
      ok: false,
      error: isNum(version) && version > 2
        ? `This mechanism was set up by a newer Kinetic (setup version ${version}). Update Kinetic to edit it.`
        : 'The mechanism setup has no valid version (expected 1 or 2).',
    };
  }
  if (!isMechanismType(raw.type)) {
    return { ok: false, error: `Unknown mechanism type "${String(raw.type)}". Expected one of ${MECHANISM_TYPES.join(', ')}.` };
  }
  const type = raw.type;
  const warnings: string[] = [];
  const warn = (what: string) => warnings.push(`${what} was not valid and was reset.`);
  const base = newMechanism(type);

  const motors: MechMotor[] = [];
  if (Array.isArray(raw.motors)) {
    raw.motors.forEach((mo, i) => {
      if (!isObj(mo) || typeof mo.name !== 'string') return warn(`motors[${i}]`);
      // a wrong direction is never fixed silently: the reset is warned so the student re-runs Check
      if (mo.direction !== 'FORWARD' && mo.direction !== 'REVERSE') warn(`motors[${i}].direction`);
      const motor = { ...mo, name: mo.name, direction: mo.direction === 'REVERSE' ? 'REVERSE' : 'FORWARD' } as MechMotor;
      if (mo.encoder === true) motor.encoder = true;
      else delete motor.encoder;
      if (mo.follower === true) motor.follower = true;
      else delete motor.follower;
      motors.push(motor);
    });
  } else if (raw.motors !== undefined) warn('motors');

  const str = (v: unknown, what: string): string | null => {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'string') return v;
    warn(what);
    return null;
  };

  let calibration: MechCalibration | null = null;
  if (isObj(raw.calibration)) {
    const c = raw.calibration;
    if (isNum(c.zeroTicks) && isNum(c.topTicks)) {
      calibration = {
        ...c,
        zeroTicks: c.zeroTicks,
        topTicks: c.topTicks,
        encoderSign: c.encoderSign === -1 ? -1 : 1,
        horizontalTicks: isNum(c.horizontalTicks) ? c.horizontalTicks : null,
        measuredAt: typeof c.measuredAt === 'string' ? c.measuredAt : '',
      };
    } else warn('calibration');
  } else if (raw.calibration != null) warn('calibration');

  let limits: MechLimits | null = null;
  if (isObj(raw.limits)) {
    const l = raw.limits;
    if (isNum(l.min) && isNum(l.max)) limits = { ...l, min: l.min, max: l.max, maxPower: isNum(l.maxPower) ? l.maxPower : 1 };
    else warn('limits');
  } else if (raw.limits != null) warn('limits');

  let gains: MechGains = { ...base.gains };
  if (isObj(raw.gains)) {
    const g = raw.gains;
    gains = { ...g, ...base.gains } as MechGains; // unknown gain keys survive
    for (const k of GAIN_KEYS) {
      if (g[k] === undefined) continue;
      if (isNum(g[k])) gains[k] = g[k];
      else warn(`gains.${k}`);
    }
    if ((GRAVITY_KINDS as readonly unknown[]).includes(g.gravity)) gains.gravity = g.gravity as GravityKind;
    else if (g.gravity !== undefined) warn('gains.gravity');
    if ((GAIN_SOURCES as readonly unknown[]).includes(g.source)) gains.source = g.source as GainSource;
    else if (g.source !== undefined) gains.source = 'typed';
  } else if (raw.gains != null) warn('gains');

  let profile: MechProfile | null = null;
  if (isObj(raw.profile)) {
    if (isNum(raw.profile.maxVelocity) && isNum(raw.profile.maxAcceleration)) {
      profile = { ...raw.profile, maxVelocity: raw.profile.maxVelocity, maxAcceleration: raw.profile.maxAcceleration };
    } else warn('profile');
  } else if (raw.profile != null) warn('profile');

  const setpoints: MechSetpoint[] = [];
  if (Array.isArray(raw.setpoints)) {
    raw.setpoints.forEach((s, i) => {
      if (isObj(s) && typeof s.name === 'string' && isNum(s.value)) setpoints.push({ ...s, name: s.name, value: s.value });
      else warn(`setpoints[${i}]`);
    });
  } else if (raw.setpoints !== undefined) warn('setpoints');

  let output: MechOutput | null = null;
  if (isObj(raw.output)) {
    const o = raw.output;
    const lastWritten: Record<string, number> = {};
    if (isObj(o.lastWritten)) for (const [k, v] of Object.entries(o.lastWritten)) if (isNum(v)) lastWritten[k] = v;
    if (o.path !== undefined && o.path !== 'A' && o.path !== 'B' && o.path !== 'C') warn('output.path');
    output = {
      ...o,
      path: o.path === 'A' || o.path === 'C' ? o.path : 'B',
      file: typeof o.file === 'string' && o.file ? o.file : null,
      lastWritten,
    };
  } else if (raw.output != null) warn('output');

  const homing = (HOMING_KINDS as readonly unknown[]).includes(raw.homing) ? (raw.homing as HomingKind) : null;
  if (raw.homing != null && homing === null) warn('homing');
  const units = isMechanismUnits(raw.units) ? raw.units : base.units;
  if (raw.units !== undefined && !isMechanismUnits(raw.units)) warn('units');
  const ticksPerUnit = isNum(raw.ticksPerUnit) ? raw.ticksPerUnit : null;
  if (raw.ticksPerUnit != null && ticksPerUnit === null) warn('ticksPerUnit');

  const common = {
    ...raw, // unknown keys survive
    type,
    motors,
    limitSwitch: str(raw.limitSwitch, 'limitSwitch'),
    units,
    ticksPerUnit,
    calibration,
    limits,
    homing,
    gains,
    profile,
    setpoints,
    output,
  };
  const opt = common as Record<string, unknown>;
  if (raw.limitSwitchEnd !== undefined) {
    opt.limitSwitchEnd = raw.limitSwitchEnd === 'max' ? 'max' : 'min';
    if (raw.limitSwitchEnd !== 'max' && raw.limitSwitchEnd !== 'min') warn('limitSwitchEnd');
  }
  for (const k of ['servo', 'feed', 'checkedAt', 'editedAt', 'savedAt', 'mountedOn', 'feedbackInput'] as const) {
    if (raw[k] !== undefined) opt[k] = str(raw[k], k);
  }
  // item 11 S46: absent stays absent, so an older file saves unchanged
  if (raw.hasFeedback !== undefined) {
    opt.hasFeedback = raw.hasFeedback === true;
    if (typeof raw.hasFeedback !== 'boolean') warn('hasFeedback');
  }
  if (raw.servoRange !== undefined) {
    const r = raw.servoRange;
    opt.servoRange = isObj(r) && isNum(r.min) && isNum(r.max) ? { min: r.min, max: r.max } : null;
    if (r !== null && opt.servoRange === null) warn('servoRange');
  }

  if (version === 1) {
    const v1 = { ...common, version: 1 as const };
    delete (v1 as Record<string, unknown>).physics;
    return { ok: true, value: v1 as KineticMechanismV1, warnings };
  }
  return { ok: true, value: { ...common, version: 2, physics: parsePhysics(raw.physics, warn) } as KineticMechanism, warnings };
}

function parseTagged(v: unknown, what: string, warn: (w: string) => void): Tagged {
  if (v == null) return { value: null, source: null };
  if (isObj(v) && (v.value === null || isNum(v.value)) && (v.source === null || isProvenance(v.source))) {
    return { ...v, value: v.value as number | null, source: v.source as Provenance | null };
  }
  warn(what);
  return { value: null, source: null };
}

function parsePhysics(raw: unknown, warn: (w: string) => void): MechPhysics {
  const p = defaultPhysics();
  if (raw == null) return p;
  if (!isObj(raw)) {
    warn('physics');
    return p;
  }
  const out: MechPhysics = { ...(raw as object), ...p };
  if (typeof raw.motor === 'string' && raw.motor) out.motor = raw.motor;
  else if (raw.motor != null && raw.motor !== '') warn('physics.motor');
  if (raw.motorOther != null) {
    const t = raw.motorOther;
    const ok = (v: unknown) => v == null || (isNum(v) && v > 0);
    if (isObj(t) && ok(t.freeRpm) && ok(t.encoderCountsPerRev) && (t.source == null || t.source === 'typed')) {
      out.motorOther = {
        ...t,
        freeRpm: isNum(t.freeRpm) ? t.freeRpm : null,
        encoderCountsPerRev: isNum(t.encoderCountsPerRev) ? t.encoderCountsPerRev : null,
        source: 'typed',
      };
    } else {
      warn('physics.motorOther');
      delete out.motorOther;
    }
  }
  if (isNum(raw.motorCount) && raw.motorCount >= 1) out.motorCount = Math.round(raw.motorCount);
  else if (raw.motorCount !== undefined) warn('physics.motorCount');
  if (isNum(raw.gearing) && raw.gearing > 0) out.gearing = raw.gearing;
  else if (raw.gearing !== undefined) warn('physics.gearing');
  if (isNum(raw.spoolDiameterIn) && raw.spoolDiameterIn > 0) out.spoolDiameterIn = raw.spoolDiameterIn;
  else if (raw.spoolDiameterIn != null) warn('physics.spoolDiameterIn');
  out.movingMassLb = parseTagged(raw.movingMassLb, 'physics.movingMassLb', warn);
  out.moiLbIn2 = parseTagged(raw.moiLbIn2, 'physics.moiLbIn2', warn);
  if (isObj(raw.comOffsetIn)) {
    const c = raw.comOffsetIn;
    const n = (v: unknown) => (isNum(v) ? v : null);
    if ([c.x, c.y, c.z].some((v) => v != null && !isNum(v)) || (c.source != null && !isProvenance(c.source))) {
      warn('physics.comOffsetIn');
    }
    out.comOffsetIn = { x: n(c.x), y: n(c.y), z: n(c.z), source: isProvenance(c.source) ? c.source : null };
  } else if (raw.comOffsetIn != null) warn('physics.comOffsetIn');
  return out;
}
