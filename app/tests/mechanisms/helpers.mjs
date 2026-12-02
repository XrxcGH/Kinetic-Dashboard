// Shared fixtures for the mechanism wizard model tests (not a test file itself).
import { newMechanism } from '../../src/mechanisms/types.ts';

/** The MECHANISM-TOOLS-SPEC §3.8 example `kinetic` object, as it would sit in kinetic.project.json. */
export const SPEC_EXAMPLE = {
  version: 2, type: 'lift',
  motors: [{ name: 'liftLeft', direction: 'FORWARD', encoder: true }, { name: 'liftRight', direction: 'REVERSE', follower: true }],
  limitSwitch: 'liftDown', units: 'in', ticksPerUnit: 112.4,
  calibration: { zeroTicks: 0, topTicks: 3147, encoderSign: 1, horizontalTicks: null, measuredAt: '2026-12-05' },
  limits: { min: 0.8, max: 27.2, maxPower: 0.8 },
  homing: 'limitSwitch',
  gains: { kP: 0.9, kI: 0, kD: 0.02, kS: 0.14, kV: 0.31, kA: 0, kG: 0.62, gravity: 'STATIC', source: 'holdProbe' },
  profile: { maxVelocity: 30, maxAcceleration: 80 },
  setpoints: [{ name: 'INTAKE', value: 0.8 }, { name: 'LOW', value: 10 }, { name: 'HIGH', value: 26 }],
  physics: {
    motor: 'gobilda-5203-312', motorCount: 2, gearing: 1.0, spoolDiameterIn: 1.5,
    movingMassLb: { value: 3.1, source: 'typed' },
    comOffsetIn: { x: 0, y: -4, z: 10, source: 'typed' },
    moiLbIn2: { value: null, source: null },
  },
  output: {
    path: 'B', file: 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/mechanisms/LiftMechanism.java',
    lastWritten: { KG: 0.62, KP: 0.9 },
  },
};

/** A complete, valid lift (the spec example with a profile inside the 10 V budget). */
export function validLift() {
  const m = structuredClone(SPEC_EXAMPLE);
  m.profile = { maxVelocity: 25, maxAcceleration: 80 };
  return m;
}

/** A complete, valid arm in degrees: 180° of travel at 10 ticks per degree, horizontal at 90°. */
export function validArm() {
  return {
    ...newMechanism('arm'),
    motors: [{ name: 'arm', direction: 'FORWARD', encoder: true }],
    ticksPerUnit: 10,
    calibration: { zeroTicks: 0, topTicks: 1800, encoderSign: 1, horizontalTicks: 900, measuredAt: '2026-12-05' },
    limits: { min: 10, max: 170, maxPower: 1 },
    homing: 'stall',
    gains: { kP: 0.05, kI: 0, kD: 0.001, kS: 0.2, kV: 0.02, kA: 0.001, kG: 1.1, gravity: 'COSINE', source: 'holdProbe' },
    setpoints: [{ name: 'STOW', value: 15 }, { name: 'SCORE', value: 120 }],
  };
}

export const errorsOf = (issues) => issues.filter((i) => i.level === 'error');
export const warningsOf = (issues) => issues.filter((i) => i.level === 'warning');
export const fieldsOf = (issues) => issues.map((i) => i.field);
