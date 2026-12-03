// The three example setups whose generated code is checked in as robot/examples/mechanisms/*Mechanism.java (the golden
// files).  Generic device names only.  Not a test file itself; used by codegen.golden.test.mjs and codegenNames.test.mjs.
import { newMechanism } from '../../src/mechanisms/types.ts';

/** Two-motor lift with a limit switch at the bottom (MECHANISM-TOOLS-SPEC §3.8, with a profile inside 10 V). */
export function exampleLift() {
  return {
    ...newMechanism('lift'),
    motors: [
      { name: 'liftLeft', direction: 'FORWARD', encoder: true },
      { name: 'liftRight', direction: 'REVERSE', follower: true },
    ],
    limitSwitch: 'liftDown',
    units: 'in',
    ticksPerUnit: 112.4,
    calibration: { zeroTicks: 0, topTicks: 3147, encoderSign: 1, horizontalTicks: null, measuredAt: '2026-12-05' },
    limits: { min: 0.8, max: 27.2, maxPower: 0.8 },
    homing: 'limitSwitch',
    gains: { kP: 0.9, kI: 0, kD: 0.02, kS: 0.14, kV: 0.31, kA: 0, kG: 0.62, gravity: 'STATIC', source: 'holdProbe' },
    profile: { maxVelocity: 25, maxAcceleration: 80 },
    setpoints: [{ name: 'INTAKE', value: 0.8 }, { name: 'LOW', value: 10 }, { name: 'HIGH', value: 26 }],
  };
}

/** One-motor arm in degrees with cosine gravity and stall homing: 180° of travel, level at 90°. */
export function exampleArm() {
  return {
    ...newMechanism('arm'),
    motors: [{ name: 'arm', direction: 'REVERSE', encoder: true }],
    units: 'deg',
    ticksPerUnit: 7.7,
    calibration: { zeroTicks: 0, topTicks: 1386, encoderSign: 1, horizontalTicks: 693, measuredAt: '2026-12-05' },
    limits: { min: 5, max: 175, maxPower: 0.7 },
    homing: 'stall',
    gains: { kP: 0.04, kI: 0, kD: 0.001, kS: 0.18, kV: 0.021, kA: 0.0009, kG: 0.95, gravity: 'COSINE', source: 'holdProbe' },
    profile: { maxVelocity: 180, maxAcceleration: 360 },
    setpoints: [{ name: 'STOW', value: 10 }, { name: 'INTAKE', value: 20 }, { name: 'SCORE', value: 120 }],
  };
}

/** One-motor flywheel in encoder ticks per second (no gravity, no homing). */
export function exampleFlywheel() {
  return {
    ...newMechanism('flywheel'),
    motors: [{ name: 'flywheel', direction: 'FORWARD', encoder: true }],
    units: 'ticks',
    ticksPerUnit: 1,
    gains: { kP: 0.004, kI: 0, kD: 0, kS: 0.12, kV: 0.0042, kA: 0.0006, kG: 0, gravity: 'NONE', source: 'fit' },
    setpoints: [{ name: 'NEAR', value: 1300 }, { name: 'FAR', value: 1700 }],
  };
}

/** Name → setup, in golden-file order. */
export const EXAMPLES = { Lift: exampleLift, Arm: exampleArm, Flywheel: exampleFlywheel };

/** The date the golden files were generated with (the golden test masks it anyway). */
export const GOLDEN_DATE = '2026-12-05';
