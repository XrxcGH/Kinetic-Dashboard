// REV hub (Lynx) encoder velocity repair (DRIVE-TUNING-SPEC §3.5 RAMP_FORWARD; MECHANISM-TOOLS-SPEC §4.4.2(b)).
// A Control or Expansion Hub counts encoder edges over a 50 ms window, so its velocity is always a multiple of 20 counts/s,
// and it reports that velocity as a 16-bit number, so a fast wheel wraps around. Road Runner's tuning pages undo the wrap
// with a position-derived estimate; this module does the same math (written for Kinetic from the description in Run C):
//   1. keep the low 16 bits of the reported value;
//   2. the true value is a multiple of 20, and 65536 ≡ 16 (mod 20), so the low bits' remainder mod 20 gives the number of
//      wraps mod 5: add that many × 65536;
//   3. add the multiple of 5 × 65536 that brings the result closest to the position-derived estimate.
// The estimate only has to be within ±163 840 counts/s of the truth. Hub encoders only: Pinpoint, OTOS, and OctoQuad
// velocities are not 16-bit hub values and must not be "repaired". Pure module, tested in node.
import { velocityFromPosition, MIN_VELOCITY_WINDOW_S } from '../characterize/derivative.ts';

/** Hub velocity quantum: one count per 50 ms window = 20 counts/s. */
export const LYNX_VELOCITY_QUANTUM = 20;
/** Size of the 16-bit wrap. */
export const LYNX_WRAP = 0x10000;
/** The estimate-based step of the repair: 5 wraps (the remainder trick recovers the wrap count mod 5). */
export const LYNX_REPAIR_STEP = 5 * LYNX_WRAP;

/** A true hub velocity (counts/s) rounded to the 20 counts/s quantum, as the hub measures it. */
export function quantizeLynxVelocity(v: number): number {
  return Math.round(v / LYNX_VELOCITY_QUANTUM) * LYNX_VELOCITY_QUANTUM;
}

/** What a hub reports for a true velocity (counts/s): quantized, then wrapped into a signed 16-bit number. */
export function lynxReportedVelocity(v: number): number {
  const q = quantizeLynxVelocity(v);
  const u = ((q % LYNX_WRAP) + LYNX_WRAP) % LYNX_WRAP;
  return u >= 0x8000 ? u - LYNX_WRAP : u;
}

/**
 * Undo the 16-bit wrap of one reported hub velocity, given an estimate of the true value (counts/s) from the encoder's
 * position. The reported value may be signed or unsigned 16-bit. NaN when either input is not finite.
 */
export function inverseOverflow(reported: number, estimate: number): number {
  if (!Number.isFinite(reported) || !Number.isFinite(estimate)) return NaN;
  let real = Math.round(reported) & 0xffff;
  real += ((real % LYNX_VELOCITY_QUANTUM) / 4) * LYNX_WRAP;
  real += Math.round((estimate - real) / LYNX_REPAIR_STEP) * LYNX_REPAIR_STEP;
  return real;
}

/**
 * Position-derived velocity estimate for the repair: the two-sided difference (pos[i+1] − pos[i−1]) / (t[i+1] − t[i−1])
 * inside the series and the one-sided difference at the ends. NaN where no positive time step exists.
 */
export function positionEstimate(t: ArrayLike<number>, pos: ArrayLike<number>): number[] {
  if (t.length !== pos.length) throw new RangeError('positionEstimate: t and pos must have the same length');
  const n = t.length;
  const out: number[] = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const j = Math.max(0, i - 1);
    const k = Math.min(n - 1, i + 1);
    const dt = t[k] - t[j];
    if (k > j && dt > 0) out[i] = (pos[k] - pos[j]) / dt;
  }
  return out;
}

/** Repair every reported hub velocity of a series (same length as `t`; NaN where no estimate exists). */
export function repairLynxVelocities(
  t: ArrayLike<number>,
  pos: ArrayLike<number>,
  reported: ArrayLike<number>,
): number[] {
  if (t.length !== pos.length || t.length !== reported.length) {
    throw new RangeError('repairLynxVelocities: t, pos, and reported must have the same length');
  }
  const est = positionEstimate(t, pos);
  const out: number[] = new Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = inverseOverflow(reported[i], est[i]);
  return out;
}

/** One encoder's samples. */
export interface EncoderSeries {
  /** Position in ticks (or the sensor's own unit). */
  pos: ArrayLike<number>;
  /** The device's own velocity, when it reports one. */
  vel?: ArrayLike<number>;
  /** True for a REV hub encoder port: its velocity gets the 16-bit repair. Pinpoint, OTOS, and OctoQuad: false. */
  lynx?: boolean;
}

export type VelocitySource = 'lynx-repaired' | 'device' | 'position';

export interface EncoderVelocity {
  vel: number[];
  source: VelocitySource;
}

/**
 * The velocity Kinetic fits for one encoder: a hub velocity after the overflow repair, another device's own velocity
 * as reported, or (when the device reports none) the position-derived velocity over at least `minWindowS` (50 ms).
 */
export function encoderVelocity(
  t: ArrayLike<number>,
  enc: EncoderSeries,
  minWindowS: number = MIN_VELOCITY_WINDOW_S,
): EncoderVelocity {
  if (enc.pos.length !== t.length) throw new RangeError('encoderVelocity: pos must have the same length as t');
  if (enc.vel) {
    if (enc.vel.length !== t.length) throw new RangeError('encoderVelocity: vel must have the same length as t');
    if (enc.lynx) return { vel: repairLynxVelocities(t, enc.pos, enc.vel), source: 'lynx-repaired' };
    return { vel: Array.from(enc.vel, (v) => (Number.isFinite(v) ? v : NaN)), source: 'device' };
  }
  return { vel: velocityFromPosition(t, enc.pos, minWindowS), source: 'position' };
}
