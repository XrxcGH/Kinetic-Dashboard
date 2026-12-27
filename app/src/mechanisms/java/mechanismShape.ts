// What a mechanism's kind decides in its generated class: motors, units, tolerances, gains, and the words for its ends.
import type { AnyKineticMechanism, GainKey, GainSource, MechMotor, MechanismType, MechanismUnits } from '../types.ts';

/** The at-target band each unit starts with (a starting point; the student retunes it). */
export const POSITION_TOLERANCE: Record<MechanismUnits, number> = { in: 0.5, deg: 2, rev: 0.01, ticks: 20 };
export const VELOCITY_TOLERANCE: Record<MechanismUnits, number> = { in: 1, deg: 10, rev: 0.5, ticks: 40 };
/** Seconds a servo move takes before its command finishes (a servo does not report where it is). */
export const SERVO_MOVE_S = 0.5;
/**
 * An analog-feedback servo, checked like a turret: its at-target band (servo positions), the most seconds
 * a move may take before its command stops waiting, and the feedback volts it starts with at servo positions 0 and 1
 * (the usual 0 to 3.3 V of an analog input; the student measures both ends).
 */
export const FEEDBACK_SERVO = { tolerance: 0.02, moveS: 1.0, voltsAt0: 0, voltsAt1: 3.3 } as const;

export const UNIT_SUFFIX: Record<MechanismUnits, string> = { in: 'IN', deg: 'DEG', rev: 'REV', ticks: 'TICKS' };
export const UNIT_WORDS: Record<MechanismUnits, string> = { in: 'inches', deg: 'degrees', rev: 'revolutions', ticks: 'encoder ticks' };
export const LIBRARY_TYPE: Record<Exclude<MechanismType, 'servo'>, string> = {
  lift: 'LIFT', arm: 'ARM', turret: 'TURRET', flywheel: 'FLYWHEEL', roller: 'ROLLER',
};

interface MotorVar {
  motor: MechMotor;
  field: string; // Java field: motor, follower, follower2, …
  constant: string; // MOTOR, FOLLOWER, FOLLOWER_2, …
}

/** Leader first (the first motor not marked follower), then every other motor as a follower in list order. */
export function motorVars(m: AnyKineticMechanism): MotorVar[] {
  const lead = m.motors.find((x) => !x.follower) ?? m.motors[0];
  const rest = m.motors.filter((x) => x !== lead);
  const out: MotorVar[] = lead ? [{ motor: lead, field: 'motor', constant: 'MOTOR' }] : [];
  rest.forEach((motor, i) => {
    out.push({ motor, field: i === 0 ? 'follower' : `follower${i + 1}`, constant: i === 0 ? 'FOLLOWER' : `FOLLOWER_${i + 1}` });
  });
  return out;
}

export const isVelocityType = (t: MechanismType): boolean => t === 'flywheel' || t === 'roller';

/** How the comments name the zero end and the two directions (a turret turns; it has no bottom, up, or down). */
export interface EndWords {
  stop: string; // the end stop at zero
  toZero: string; // drive direction toward zero
  toFar: string; // drive direction toward the far end
}
export const endWords = (t: MechanismType): EndWords =>
  t === 'turret'
    ? { stop: 'zero end stop', toZero: 'toward zero', toFar: 'toward the far end' }
    : { stop: 'bottom stop', toZero: 'down', toFar: 'up' };

/** The Setpoint enum's value field: the unit for positions (`in`, `deg`), `<unit>PerSec` for speeds, `position` for servos. */
export function setpointField(m: Pick<AnyKineticMechanism, 'type' | 'units'>): string {
  if (m.type === 'servo') return 'position';
  return isVelocityType(m.type) ? `${m.units}PerSec` : m.units;
}

/** ASCII units of a volt gain (the file stays plain ASCII for OnBot Java). Velocity types control speed, not position. */
export function gainUnitsAscii(k: GainKey, u: MechanismUnits, velocity: boolean): string {
  if (k === 'kS' || k === 'kG') return 'V';
  if (!velocity) {
    if (k === 'kV' || k === 'kD') return `V/(${u}/s)`;
    if (k === 'kA') return `V/(${u}/s^2)`;
    if (k === 'kP') return `V/${u}`;
    return `V/(${u}*s)`; // kI
  }
  if (k === 'kV' || k === 'kP') return `V/(${u}/s)`;
  if (k === 'kA' || k === 'kD') return `V/(${u}/s^2)`;
  return `V/${u}`; // kI
}

/** Feedforward first, then feedback; KG only when the mechanism has gravity. */
export function gainOrder(m: AnyKineticMechanism): GainKey[] {
  const keys: GainKey[] = ['kS', 'kG', 'kV', 'kA', 'kP', 'kI', 'kD'];
  return m.gains.gravity === 'NONE' ? keys.filter((k) => k !== 'kG') : keys;
}

export const gainConst = (k: GainKey): string => k.toUpperCase();

export function sourceNote(source: GainSource): string {
  switch (source) {
    case 'holdProbe':
    case 'fit':
      return 'measured; gains are starting points';
    case 'tuned':
      return 'tuned on the robot';
    case 'typed':
      return 'typed gains; tune them on the robot';
    default:
      return 'gains not tuned yet';
  }
}
