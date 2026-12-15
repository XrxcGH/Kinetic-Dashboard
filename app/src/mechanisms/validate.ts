// Mechanism setup validation (MECHANISM-TOOLS-SPEC §4.2.1): names, devices, calibration, soft limits, setpoints, gains,
// and the motion profile against what the motor can do at 10 V in the worst direction.  The achievable-limit math uses
// the same formulas as the library's KineticGains (§3.1).  Pure and test-importable (node --test).
import {
  GAIN_KEYS, GRAVITY_BY_TYPE, MECHANISM_TYPE_LABELS, UNIT_NAMES, canMountOnArm, deviceNames, hasServoFeedback,
  isMechanismType, isMotorType, isPositionType, parentArm, radiansPerUnit, ticksToUnits, travelUnits,
} from './types.ts';
import type { AnyKineticMechanism, MechGains } from './types.ts';

export interface Issue {
  level: 'error' | 'warning';
  field: string; // 'name', 'motors', 'motors[1]', 'calibration', 'limits', 'setpoints[0].name', 'gains.kS', 'profile', …
  message: string;
}

export interface ValidateContext {
  /** The project's other mechanisms (for unique names and shared devices). */
  others?: readonly { name: string; kinetic: AnyKineticMechanism | null }[];
  /** The robot's configured devices; omitted when not connected (device presence is then not checked). */
  live?: { motors: readonly string[]; servos: readonly string[]; digital: readonly string[] } | null;
  /** Ticks per unit measured by each sweep this session (two must agree within 3%). */
  sweeps?: readonly number[];
  /** This session's Check and Tune results (the live checks before Save). */
  session?: { directionsConfirmed: boolean; setpointsRun: readonly string[] } | null;
  /** Volts the profile may use (default 10: headroom below a 12 V battery). */
  supplyVolts?: number;
}

/** Volts budget for the profile check (§4.2.1: "within achievable limits at 10 V, worst direction"). */
export const PROFILE_SUPPLY_VOLTS = 10;
/** Soft limits are proposed this fraction of travel inside each end stop. */
export const SOFT_LIMIT_MARGIN = 0.03;
/** A soft limit closer than this fraction of travel to an end stop gets a warning (room for rounding the proposal). */
export const SOFT_LIMIT_WARN = 0.01;
/** Two sweeps must agree on ticks per unit within this fraction. */
export const SWEEP_TOLERANCE = 0.03;

// ------------------------------------------------------------------------------------------------ names

/** Java keywords and literals, plus the restricted names var, yield, record, and _ (never valid as a name here). */
export const JAVA_KEYWORDS: ReadonlySet<string> = new Set([
  'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const', 'continue', 'default',
  'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float', 'for', 'goto', 'if', 'implements', 'import',
  'instanceof', 'int', 'interface', 'long', 'native', 'new', 'package', 'private', 'protected', 'public', 'return',
  'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'try',
  'void', 'volatile', 'while', 'true', 'false', 'null', 'var', 'yield', 'record', '_',
]);

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const CONST_IDENT = /^[A-Z][A-Z0-9_]*$/;

export const isJavaIdentifier = (s: string): boolean => IDENT.test(s) && !JAVA_KEYWORDS.has(s);

/** Why a mechanism name is not usable as a Java name, or null when it is. */
export function nameProblem(name: string): string | null {
  if (!name.trim()) return 'Give the mechanism a name.';
  if (JAVA_KEYWORDS.has(name)) return `"${name}" is a Java keyword. Pick another name, for example Lift or Arm.`;
  if (!IDENT.test(name)) {
    return /^[0-9]/.test(name)
      ? 'Start the name with a letter: Java names cannot start with a digit.'
      : 'Use only letters, digits, and underscores, with no spaces (for example Lift or IntakeArm).';
  }
  return null;
}

/** Why a setpoint name is not usable as an uppercase Java constant, or null when it is. */
export function setpointNameProblem(name: string): string | null {
  if (!name) return 'Give the setpoint a name, for example HIGH.';
  if (!CONST_IDENT.test(name)) return `"${name}" must be capital letters, digits, and underscores, starting with a letter (for example HIGH or LOW_BASKET).`;
  return null;
}

// ------------------------------------------------------------------------------------------------ achievable limits

/** Largest |cos θ| for θ in [a, b] (radians). */
export function maxAbsCos(a: number, b: number): number {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (Math.ceil(lo / Math.PI) <= Math.floor(hi / Math.PI)) return 1; // a multiple of π lies inside
  return Math.max(Math.abs(Math.cos(lo)), Math.abs(Math.cos(hi)));
}

/**
 * Worst-case gravity volts (KineticGains.worstGravityVolts): 0 for NONE, kG for STATIC (a lift moving up), and
 * kG·max|cos θ| over the soft limits for COSINE.  An arm without a horizontal mark or in non-angle units gets kG, and
 * so does a wrist on an arm (item 11 S46: the arm's angle is added every loop, so it can meet any angle).
 */
export function worstGravityVolts(m: AnyKineticMechanism): number {
  const g = m.gains;
  if (g.gravity === 'NONE') return 0;
  if (g.gravity === 'STATIC' || parentArm(m)) return Math.abs(g.kG);
  const rad = radiansPerUnit(m.units);
  const c = m.calibration;
  const horizontal = c && c.horizontalTicks != null ? ticksToUnits(m, c.horizontalTicks) : null;
  const travel = travelUnits(m);
  const lo = m.limits ? m.limits.min : 0;
  const hi = m.limits ? m.limits.max : travel;
  if (rad == null || horizontal == null || hi == null) return Math.abs(g.kG);
  return Math.abs(g.kG) * maxAbsCos((lo - horizontal) * rad, (hi - horizontal) * rad);
}

type FfGains = Pick<MechGains, 'kS' | 'kV' | 'kA'>;

/** KineticGains.maxAchievableVelocity: (V − kS − g − kA·a) / kV; Infinity when kV is 0. */
export function maxAchievableVelocity(g: FfGains, supplyVolts: number, accel: number, gravityVolts: number): number {
  if (!(g.kV > 0)) return Infinity;
  return (supplyVolts - g.kS - gravityVolts - g.kA * accel) / g.kV;
}

/** KineticGains.maxAchievableAcceleration: (V − kS − g − kV·v) / kA; Infinity when kA is 0. */
export function maxAchievableAcceleration(g: FfGains, supplyVolts: number, velocity: number, gravityVolts: number): number {
  if (!(g.kA > 0)) return Infinity;
  return (supplyVolts - g.kS - gravityVolts - g.kV * velocity) / g.kA;
}

/**
 * Rounds down to `sig` significant digits (a suggestion that still passes the check after rounding).  The result is
 * clean for display (no binary artifacts such as 29.800000000000004), so show it with String(), never toFixed, which
 * can round it back up.
 */
export function floorSig(x: number, sig = 3): number {
  if (!Number.isFinite(x) || x <= 0) return x;
  const p = Math.pow(10, Math.floor(Math.log10(x)) - sig + 1);
  return Number((Math.floor(x / p + 1e-9) * p).toPrecision(sig));
}

/**
 * The achievable-limit profile suggestion: the volts left after kS and worst gravity are split evenly between speed and
 * acceleration.  maxAcceleration is null when kA is 0 (the student picks it).  Null when kV is 0 or nothing is left.
 */
export function suggestProfile(
  m: AnyKineticMechanism,
  supplyVolts = PROFILE_SUPPLY_VOLTS,
): { maxVelocity: number; maxAcceleration: number | null } | null {
  const g = m.gains;
  const headroom = supplyVolts - g.kS - worstGravityVolts(m);
  if (!(g.kV > 0) || !(headroom > 0)) return null;
  return {
    maxVelocity: floorSig(headroom / 2 / g.kV),
    maxAcceleration: g.kA > 0 ? floorSig(headroom / 2 / g.kA) : null,
  };
}

/** Soft limits SOFT_LIMIT_MARGIN inside each end of the sweep, or null without a calibration. */
export function proposeSoftLimits(m: AnyKineticMechanism): { min: number; max: number } | null {
  const t = travelUnits(m);
  if (t == null || !(t > 0)) return null;
  return { min: t * SOFT_LIMIT_MARGIN, max: t * (1 - SOFT_LIMIT_MARGIN) };
}

/** Spread of the sweeps' ticks per unit as a fraction of their mean (0 for fewer than two). */
export function sweepSpread(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return mean > 0 ? (hi - lo) / mean : Infinity;
}

// ------------------------------------------------------------------------------------------------ validation

const fmt = (x: number, d = 2): string => (Number.isFinite(x) ? Number(x.toFixed(d)).toString() : String(x));
const pct = (x: number): string => `${fmt(x * 100, 1)}%`;

export const hasErrors = (issues: readonly Issue[]): boolean => issues.some((i) => i.level === 'error');

/** Every problem with a mechanism's setup.  Errors block Save; warnings are shown and allowed. */
export function validateMechanism(name: string, m: AnyKineticMechanism, ctx: ValidateContext = {}): Issue[] {
  const out: Issue[] = [];
  const err = (field: string, message: string) => out.push({ level: 'error', field, message });
  const warn = (field: string, message: string) => out.push({ level: 'warning', field, message });

  if (!isMechanismType(m.type)) {
    err('type', 'Pick a mechanism type: lift, arm, turret, flywheel, roller, or servo positions.');
    return out;
  }
  const label = MECHANISM_TYPE_LABELS[m.type];
  const position = isPositionType(m.type);

  // name
  const np = nameProblem(name);
  if (np) err('name', np);
  const others = ctx.others ?? [];
  if (others.some((o) => o.name.toLowerCase() === name.toLowerCase())) {
    err('name', `Another mechanism is already named "${name}" (names must differ by more than capital letters).`);
  }

  // wrist on an arm (item 11 S46): shown on the Type step, so its problems use the field 'type'
  mountProblems(name, m, ctx, err);

  // devices
  const live = ctx.live ?? null;
  const mine = new Set<string>();
  const usedBy = new Map<string, string>();
  for (const o of others) {
    if (!o.kinetic) continue;
    for (const d of deviceNames(o.kinetic)) usedBy.set(d, o.name);
  }
  const checkDevice = (field: string, dev: string, list: readonly string[] | undefined, kind: string) => {
    if (mine.has(dev)) err(field, `"${dev}" is listed twice. Each device can appear once.`);
    mine.add(dev);
    if (live && list && !list.includes(dev)) {
      err(field, `No ${kind} named "${dev}" in the robot configuration. Check the name on the Driver Station.`);
    }
    const other = usedBy.get(dev);
    if (other) warn(field, `"${dev}" is already used by ${other}. Two mechanisms driving one device will fight.`);
  };

  if (isMotorType(m.type)) {
    if (m.motors.length === 0) err('motors', `Add the ${label.toLowerCase()}'s motor.`);
    // a roller may run on continuous-rotation servos (§4.1 Devices), which the configuration lists as servos
    const roller = m.type === 'roller';
    const motorList = live ? (roller ? [...live.motors, ...live.servos] : live.motors) : undefined;
    m.motors.forEach((mo, i) => {
      if (!mo.name) err(`motors[${i}]`, roller ? 'Pick a motor or a continuous-rotation servo.' : 'Pick a motor.');
      else checkDevice(`motors[${i}]`, mo.name, motorList, roller ? 'motor or servo' : 'motor');
    });
    if (m.motors.length > 0 && m.motors.every((mo) => mo.follower)) {
      err('motors', 'At least one motor must lead (not be a follower).');
    }
    const encoders = m.motors.filter((mo) => mo.encoder).length;
    if (position && encoders !== 1 && m.motors.length > 0) {
      err('motors', encoders === 0
        ? `Mark the one motor whose encoder measures the ${label.toLowerCase()}.`
        : `Mark exactly one encoder motor (${encoders} are marked).`);
    } else if (!position && encoders > 1) {
      err('motors', `Mark at most one encoder motor (${encoders} are marked).`);
    } else if (m.type === 'flywheel' && encoders === 0 && m.motors.length > 0) {
      warn('motors', 'A flywheel needs an encoder to hold its speed. Mark the motor whose encoder is plugged in.');
    }
  }
  if (m.limitSwitch) checkDevice('limitSwitch', m.limitSwitch, live?.digital, 'digital device');
  if (m.type === 'servo') {
    if (!m.servo) err('servo', 'Pick the servo.');
    else checkDevice('servo', m.servo, live?.servos, 'servo');
    // an analog-feedback servo (item 11 S46): the live list has no analog inputs, so only the name is checked
    if (hasServoFeedback(m)) {
      if (!m.feedbackInput) err('servoFeedback', 'Type the analog input the servo\'s feedback wire is plugged into, or turn off "Has position feedback."');
      else checkDevice('servoFeedback', m.feedbackInput, undefined, 'analog input');
    }
  }
  if (m.feed) {
    if (mine.has(m.feed)) err('feed', `"${m.feed}" is listed twice. Each device can appear once.`);
    else if (live && !live.motors.includes(m.feed) && !live.servos.includes(m.feed)) {
      warn('feed', `No motor or servo named "${m.feed}" in the robot configuration. Kinetic needs a feed device it can drive to test several shots in a row.`);
    }
  }

  // calibration and soft limits
  let travel: number | null = null;
  if (position) {
    const c = m.calibration;
    if (!c) err('calibration', 'Calibrate first: sweep the mechanism from end stop to end stop.');
    if (!(m.ticksPerUnit != null && Number.isFinite(m.ticksPerUnit) && m.ticksPerUnit > 0)) {
      err('ticksPerUnit', `Type how far it traveled, in ${UNIT_NAMES[m.units]}, after the sweep, so Kinetic can work out the encoder ticks per unit.`);
    }
    travel = travelUnits(m);
    if (c && travel != null && !(travel > 0)) {
      err('calibration', 'The sweep did not move: Zero and Top read the same. Sweep again, end stop to end stop.');
    }
    const sweeps = ctx.sweeps ?? [];
    if (sweeps.length === 1) warn('calibration', 'Sweep once more so Kinetic can confirm the ticks per unit.');
    else if (sweeps.length >= 2) {
      const spread = sweepSpread(sweeps);
      if (spread > SWEEP_TOLERANCE) {
        err('calibration', `The sweeps disagree by ${pct(spread)} (more than ${pct(SWEEP_TOLERANCE)}). A belt or string may be slipping; check it and sweep again.`);
      }
    }
    if (m.type === 'arm' && m.gains.gravity === 'COSINE') {
      if (!c || c.horizontalTicks == null) {
        err('calibration', m.mountedOn
          ? 'Mark horizontal in Calibrate with the wrist in line with its arm: cosine gravity needs that reading.'
          : 'Mark horizontal in Calibrate: cosine gravity needs the angle where the arm is level.');
      }
      if (radiansPerUnit(m.units) == null) err('units', 'Cosine gravity needs the arm in degrees or revolutions.');
    }

    const l = m.limits;
    if (!l) err('limits', 'Set soft limits (Kinetic proposes 3% inside each end stop).');
    else {
      if (!(l.min < l.max)) err('limits', 'The lower soft limit must be below the upper one.');
      else if (travel != null && travel > 0) {
        const eps = travel * 1e-6;
        if (l.min < -eps || l.max > travel + eps) {
          err('limits', `Soft limits must be inside the sweep (0 to ${fmt(travel)} ${m.units}).`);
        } else if (l.min < travel * SOFT_LIMIT_WARN - eps || l.max > travel * (1 - SOFT_LIMIT_WARN) + eps) {
          warn('limits', `A soft limit is within ${pct(SOFT_LIMIT_WARN)} of travel of an end stop, so an overshoot may hit the stop. Kinetic proposes ${pct(SOFT_LIMIT_MARGIN)} inside each end.`);
        }
      }
    }
    if (m.homing == null) err('homing', 'Choose how it finds zero: a limit switch, stall homing, or zero here.');
    else if (m.homing === 'limitSwitch' && !m.limitSwitch) err('homing', 'Limit-switch homing needs a limit switch. Add one in Devices or pick stall homing.');
    else if (m.homing === 'zeroHere') warn('homing', 'Zero here trusts that the mechanism sits on its bottom stop at every start. Stall homing or a limit switch is safer.');
  }
  if (m.limits && !(m.limits.maxPower > 0 && m.limits.maxPower <= 1)) {
    err('limits.maxPower', 'Max power must be more than 0 and at most 1.');
  }

  // servo range
  if (m.type === 'servo') {
    const r = m.servoRange;
    if (!r) err('servoRange', 'Find the servo\'s range in Calibrate (Mark min and Mark max).');
    else if (!(r.min >= 0 && r.max <= 1 && r.min < r.max)) err('servoRange', 'The servo range must run from a lower to a higher position between 0 and 1.');
  }

  // setpoints
  const seen = new Set<string>();
  const lo = position ? m.limits?.min : m.type === 'servo' ? m.servoRange?.min ?? 0 : undefined;
  const hi = position ? m.limits?.max : m.type === 'servo' ? m.servoRange?.max ?? 1 : undefined;
  m.setpoints.forEach((s, i) => {
    const sp = setpointNameProblem(s.name);
    if (sp) err(`setpoints[${i}].name`, sp);
    else if (seen.has(s.name)) err(`setpoints[${i}].name`, `Two setpoints are named ${s.name}. Each needs its own name.`);
    seen.add(s.name);
    if (!Number.isFinite(s.value)) err(`setpoints[${i}].value`, `Type a number for ${s.name || 'this setpoint'}.`);
    else if (lo != null && hi != null && (s.value < lo || s.value > hi)) {
      err(`setpoints[${i}].value`, `${s.name || 'This setpoint'} (${fmt(s.value)}) is outside the ${position ? 'soft limits' : 'servo range'} (${fmt(lo)} to ${fmt(hi)}).`);
    }
  });

  // gains
  const g = m.gains;
  for (const k of GAIN_KEYS) {
    if (!Number.isFinite(g[k])) err(`gains.${k}`, `${k} must be a number.`);
    else if (g[k] < 0) err(`gains.${k}`, `${k} cannot be negative. A negative gain usually means a motor direction is wrong: run Check again.`);
  }
  if (!GRAVITY_BY_TYPE[m.type].includes(g.gravity)) {
    err('gains.gravity', `A ${label.toLowerCase()} uses ${GRAVITY_BY_TYPE[m.type].join(' or ')} gravity, not ${g.gravity}.`);
  }

  // profile
  const p = m.profile;
  if (p && isMotorType(m.type)) {
    if (!(p.maxVelocity > 0) || !(p.maxAcceleration > 0)) {
      err('profile', 'Profile max velocity and max acceleration must both be more than 0.');
    } else if (out.every((i) => i.level !== 'error' || !i.field.startsWith('gains'))) {
      const v = ctx.supplyVolts ?? PROFILE_SUPPLY_VOLTS;
      const grav = worstGravityVolts(m);
      if (!(g.kV > 0) && !(g.kA > 0)) {
        warn('profile', 'The profile was not checked against the motor because kV and kA are 0. Measure them in Tune first.');
      } else {
        const need = g.kS + grav + g.kV * p.maxVelocity + g.kA * p.maxAcceleration;
        if (need > v + 1e-9) {
          const vMax = maxAchievableVelocity(g, v, p.maxAcceleration, grav);
          const aMax = maxAchievableAcceleration(g, v, p.maxVelocity, grav);
          const fixes: string[] = [];
          if (vMax > 0 && Number.isFinite(vMax)) fixes.push(`max velocity at most ${floorSig(vMax)} ${m.units}/s`);
          if (aMax > 0 && Number.isFinite(aMax)) fixes.push(`max acceleration at most ${floorSig(aMax)} ${m.units}/s²`);
          err('profile', `The profile needs ${fmt(need)} V at full speed and acceleration in the worst direction, more than the ${fmt(v)} V the motor can count on.` +
            (fixes.length ? ` Lower ${fixes.join(', or ')}.` : ' Lower both, or check kS and kG.'));
        }
      }
    }
  }

  // physics (version 2)
  if (m.version === 2) {
    const ph = m.physics;
    if (!(Number.isInteger(ph.motorCount) && ph.motorCount >= 1)) err('physics.motorCount', 'Motor count must be a whole number, 1 or more.');
    if (!(ph.gearing > 0)) err('physics.gearing', 'Gearing must be more than 0.');
    if (ph.movingMassLb.value != null && !(ph.movingMassLb.value >= 0)) err('physics.movingMassLb', 'Moving mass cannot be negative.');
    if (ph.moiLbIn2.value != null && !(ph.moiLbIn2.value >= 0)) err('physics.moiLbIn2', 'Moment of inertia cannot be negative.');
  }

  // live checks before Save
  const session = ctx.session;
  if (session) {
    if (isMotorType(m.type) && !session.directionsConfirmed) {
      err('motors', 'Confirm motor directions in Check this session before saving.');
    }
    for (const s of m.setpoints) {
      if (s.name && !session.setpointsRun.includes(s.name)) warn('setpoints', `${s.name} has not been run on the robot this session.`);
    }
  }
  return out;
}

/**
 * The "Mounted on" checks (item 11 S46): only an arm or a servo rides on an arm, never on itself, and with the project's
 * other mechanisms known (ctx.others), the parent is an existing arm and the chain of parents never comes back to it.
 */
function mountProblems(name: string, m: AnyKineticMechanism, ctx: ValidateContext, err: (field: string, message: string) => void): void {
  const parent = typeof m.mountedOn === 'string' ? m.mountedOn : '';
  if (!parent) return;
  if (!canMountOnArm(m.type)) {
    err('type', `Only an arm or a servo can be mounted on an arm. Set "Mounted on" to None for this ${MECHANISM_TYPE_LABELS[m.type].toLowerCase()}.`);
    return;
  }
  if (nameProblem(parent)) {
    err('type', `"${parent}" is not a mechanism name. Pick the arm it rides on, or None.`);
    return;
  }
  if (parent.toLowerCase() === name.toLowerCase()) {
    err('type', `${name || 'This mechanism'} cannot be mounted on itself. Pick the arm it rides on, or None.`);
    return;
  }
  const others = ctx.others;
  if (!others) return;
  const find = (n: string) => others.find((o) => o.name === n) ?? null;
  const p = find(parent);
  if (!p) {
    err('type', `No mechanism is named ${parent}. Pick the arm it rides on, or None.`);
    return;
  }
  if (!p.kinetic || p.kinetic.type !== 'arm') {
    err('type', `${parent} is not an arm. A wrist rides on an arm: pick one, or None.`);
    return;
  }
  // follow the parents up: reaching this mechanism again is a loop (a visited set stops at any other loop)
  const seen = new Set<string>([parent]);
  let cur = p.kinetic.mountedOn;
  while (typeof cur === 'string' && cur) {
    if (cur.toLowerCase() === name.toLowerCase()) {
      err('type', `${name} would end up riding on itself through ${parent}. One mechanism in that chain must sit on the robot: set its "Mounted on" to None.`);
      return;
    }
    if (seen.has(cur)) return;
    seen.add(cur);
    cur = find(cur)?.kinetic?.mountedOn;
  }
}
