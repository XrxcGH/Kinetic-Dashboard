// The homing contract, and how long homing may take.
import type { AnyKineticMechanism, MechPhysics } from '../types.ts';
import type { CatalogMotor } from '../../../shared/motorCatalog.ts';
import { javaNumber } from './javaText.ts';

/**
 * Stall and limit-switch homing (the contract shared with the robot's Homing check and the simulator): drive toward the zero end at HOME_VOLTS until |velocity| <= HOME_STALL_TPS for HOME_STALL_S (stall) or the
 * switch reads pressed (limit switch), and give up after the homing timeout: at least HOME_TIMEOUT_S, longer for a tall
 * or slow mechanism (HOME_STALL_S plus HOME_TRAVEL_MARGIN times the travel at the homing speed), at most
 * HOME_TIMEOUT_MAX_S (see homeTimeout).  The robot's MechanismTests.homeTimeoutS uses the same rule with the speed it
 * measures while homing.
 */
export const HOMING = {
  volts: 1.5, stallTps: 20, stallS: 0.3, timeoutS: 3.0, maxTimeoutS: 10.0, travelMargin: 1.5,
} as const;

/** Where the homing speed in homeTimeout came from. */
export type HomingSpeedSource = 'gains' | 'motor';

export interface HomeTimeout {
  /** Seconds the generated home() waits before it gives up (HOME_TIMEOUT_S in the class), 0.1 s steps. */
  seconds: number;
  /** The calibrated travel in encoder ticks, or null without a calibration. */
  travelTicks: number | null;
  /** The homing speed in encoder ticks per second, or null when neither the gains nor the motor give one. */
  peakTps: number | null;
  source: HomingSpeedSource | null;
}

/**
 * The speed homing reaches at HOME_VOLTS, in encoder ticks per second, or null when it is not known.  From the gains
 * when kV is known: (HOME_VOLTS - kS) / kV.  Otherwise from the motor (catalog or typed): its free speed scaled to
 * HOME_VOLTS less kS, which is the encoder's no-load speed (encoder counts are per output-shaft turn, so the gearing
 * after the motor does not matter).  Gravity's help on the way down is left out (a top switch's homing volts add KG,
 * which cancels gravity on the way up), so the speed errs slow and the timeout errs long: a long wait only means a
 * blocked mechanism pushes at 1.5 V a little longer, while a short one fails homing on a tall lift.
 */
export function homingSpeedTps(
  m: AnyKineticMechanism,
  motors?: readonly CatalogMotor[],
): { tps: number; source: HomingSpeedSource } | null {
  const g = m.gains;
  const kS = Number.isFinite(g.kS) && g.kS > 0 ? g.kS : 0;
  const volts = HOMING.volts - kS;
  if (!(volts > 0)) return null;
  const tpu = m.units === 'ticks' ? 1 : m.ticksPerUnit;
  if (Number.isFinite(g.kV) && g.kV > 0 && tpu != null && Number.isFinite(tpu) && tpu > 0) {
    const tps = (volts / g.kV) * tpu;
    if (Number.isFinite(tps) && tps > 0) return { tps, source: 'gains' };
  }
  const ph: MechPhysics | undefined = m.physics;
  let rpm: number | null = null;
  let counts: number | null = null;
  let nominal = 12;
  if (ph?.motor) {
    const c = motors?.find((x) => x.id === ph.motor);
    if (c) {
      rpm = c.freeRpm;
      counts = c.encoderCountsPerRev;
      if (c.nominalVolts > 0) nominal = c.nominalVolts;
    }
  } else if (ph?.motorOther) {
    rpm = ph.motorOther.freeRpm;
    counts = ph.motorOther.encoderCountsPerRev;
  }
  if (rpm == null || counts == null || !(rpm > 0) || !(counts > 0)) return null;
  const tps = (rpm / 60) * counts * (volts / nominal);
  return Number.isFinite(tps) && tps > 0 ? { tps, source: 'motor' } : null;
}

/**
 * How long the generated home() waits before it gives up: clamp(HOME_STALL_S + HOME_TRAVEL_MARGIN * travel / speed,
 * HOME_TIMEOUT_S, HOME_TIMEOUT_MAX_S), rounded up to 0.1 s, from the calibrated travel and the homing speed
 * (homingSpeedTps).  HOME_TIMEOUT_S when either is unknown or the speed is at most HOME_STALL_TPS (the robot's
 * MechanismTests.homeTimeoutS rule).  At 1.5 V a lift covers only about 13 in in 3 s, so a tall lift needs longer.
 */
export function homeTimeout(m: AnyKineticMechanism, motors?: readonly CatalogMotor[]): HomeTimeout {
  const c = m.calibration;
  const travel = c ? Math.abs(c.topTicks - c.zeroTicks) : NaN;
  const travelTicks = Number.isFinite(travel) && travel > 0 ? travel : null;
  const speed = homingSpeedTps(m, motors);
  const peakTps = speed ? speed.tps : null;
  const source = speed ? speed.source : null;
  if (travelTicks == null || peakTps == null || !(peakTps > HOMING.stallTps)) {
    return { seconds: HOMING.timeoutS, travelTicks, peakTps, source };
  }
  const raw = HOMING.stallS + (HOMING.travelMargin * travelTicks) / peakTps;
  const up = Math.ceil(raw * 10 - 1e-9) / 10;
  const seconds = Math.min(HOMING.maxTimeoutS, Math.max(HOMING.timeoutS, up));
  return { seconds, travelTicks, peakTps, source };
}

/** The comment above HOME_TIMEOUT_S in the generated class (plain ASCII, at most 120 columns). */
export function homeTimeoutComment(t: HomeTimeout): string {
  const lo = HOMING.timeoutS.toFixed(0);
  const hi = HOMING.maxTimeoutS.toFixed(0);
  if (t.travelTicks == null || t.peakTps == null || !(t.peakTps > HOMING.stallTps)) {
    return `    // HOME_TIMEOUT_S: the shortest wait (${lo} s); the travel or the homing speed was not known when this was written`;
  }
  const from = t.source === 'gains' ? 'from KS and KV' : 'from the motor';
  return `    // HOME_TIMEOUT_S = ${javaNumber(HOMING.stallS)} s + ${javaNumber(HOMING.travelMargin)} x the travel (${Math.round(t.travelTicks)} ticks)` +
    ` / ${Math.round(t.peakTps)} ticks/s (${from}), kept within ${lo} to ${hi} s`;
}
