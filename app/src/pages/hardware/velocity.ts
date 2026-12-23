// Hardware page quick wins (MECHANISM-TOOLS-SPEC §4.8 (a) and (b), item 7a A1): the numbers behind the motor card's
// hold-to-run velocity control (ticks/s with an RPM view, counts per revolution from the catalog motor picked on the
// card, or typed for "Other") and the Identify nudge.  Pure module: no React, no store, no JSON import (the page parses
// app/shared/motorCatalog.json and passes the motors in), so node tests load it by type stripping.
import { motorById, type CatalogMotor } from '../../../shared/motorCatalog.ts';
import { parseDecimal } from '../../lib/num.ts';

/** The motor picker's value for "Other (type the counts per revolution)". */
export const OTHER_MOTOR = 'other';

/** The motor picked on a card: a catalog id, OTHER_MOTOR with the typed counts per revolution, or '' (not chosen). */
export interface MotorChoice {
  motor: string;
  /** Typed encoder counts per output revolution (OTHER_MOTOR only). */
  cpr?: number | null;
}

/**
 * The slider's range when the motor's free speed is unknown: every FTC motor in the catalog reaches about this many
 * output ticks/s at free speed (a 28-count motor encoder at about 6,000 RPM, whatever the gearbox).
 */
export const TYPICAL_MAX_TICKS_PER_SEC = 2800;

/** Quick velocity values, as fractions of the motor's free speed (the hub's velocity control needs headroom above). */
export const VELOCITY_PRESETS = [-0.8, -0.5, -0.2, 0.2, 0.5, 0.8] as const;

/** Identify (§4.8 (b)): a short, gentle nudge, so the team can see which device has the name. */
export const IDENTIFY = {
  /** Motors and continuous servos: this power for `ms`, then 0. */
  power: 0.15,
  ms: 300,
  /** Positional servos: this far each way around the commanded position, then back, `servoStepMs` apart. */
  servoStep: 0.02,
  servoStepMs: 150,
} as const;

/** A typed counts per revolution: a positive number up to 100,000, or null. */
export function parseCountsPerRev(text: string): number | null {
  const n = parseDecimal(String(text));
  return Number.isFinite(n) && n > 0 && n <= 100000 ? n : null;
}

/** The catalog motor of a choice, or null (not chosen, Other, or an id this catalog does not have). */
export function choiceMotor(choice: MotorChoice, motors: CatalogMotor[]): CatalogMotor | null {
  return choice.motor && choice.motor !== OTHER_MOTOR ? motorById(motors, choice.motor) : null;
}

/** Encoder counts per output revolution for the choice, or null when unknown. */
export function countsPerRev(choice: MotorChoice, motors: CatalogMotor[]): number | null {
  if (choice.motor === OTHER_MOTOR) return choice.cpr != null && choice.cpr > 0 && Number.isFinite(choice.cpr) ? choice.cpr : null;
  return choiceMotor(choice, motors)?.encoderCountsPerRev ?? null;
}

/** The output's free speed in ticks/s for a catalog motor; TYPICAL_MAX_TICKS_PER_SEC otherwise. */
export function maxTicksPerSec(choice: MotorChoice, motors: CatalogMotor[]): number {
  const m = choiceMotor(choice, motors);
  return m ? (m.freeRpm * m.encoderCountsPerRev) / 60 : TYPICAL_MAX_TICKS_PER_SEC;
}

export const ticksToRpm = (ticksPerSec: number, cpr: number): number => (ticksPerSec * 60) / cpr;
export const rpmToTicks = (rpm: number, cpr: number): number => (rpm * cpr) / 60;

/** The slider step: about 1% of the range, a whole multiple of 10 ticks/s. */
export function velocityStep(max: number): number {
  return Math.max(10, Math.round(max / 100 / 10) * 10);
}

/** A ticks/s value rounded to the slider step and kept inside ±max. */
export function snapVelocity(ticksPerSec: number, max: number): number {
  const step = velocityStep(max);
  const lim = Math.floor(max / step) * step;
  const v = Math.round(ticksPerSec / step) * step;
  return Math.max(-lim, Math.min(lim, v)) || 0;
}

/** The quick values in ticks/s for a range of ±max. */
export function velocityPresets(max: number): number[] {
  return VELOCITY_PRESETS.map((f) => snapVelocity(f * max, max));
}

/** "+840", "−840", or "0" (a real minus sign, as the power value shows it). */
export function signed(v: number, digits = 0): string {
  const t = Math.abs(v).toFixed(digits);
  if (Number(t) === 0) return (0).toFixed(digits);
  return `${v > 0 ? '+' : '−'}${t}`;
}

/** The RPM view of a ticks/s value: "+94 RPM" (one decimal under 10 RPM), or null when the counts are unknown. */
export function rpmText(ticksPerSec: number, cpr: number | null): string | null {
  if (cpr == null || !(cpr > 0)) return null;
  const rpm = ticksToRpm(ticksPerSec, cpr);
  return `${signed(rpm, Math.abs(rpm) < 10 ? 1 : 0)} RPM`;
}

/**
 * The servo wiggle: the positions to command, IDENTIFY.servoStepMs apart, starting from `pos` (the commanded
 * position): one step up, one step down, then back.  Near an end of the 0..1 range it goes the other way first.
 */
export function servoWiggle(pos: number): number[] {
  const p = Math.max(0, Math.min(1, pos));
  const s = IDENTIFY.servoStep;
  const r = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
  return p + s > 1 ? [r(p - s), r(p + s), r(p)] : [r(p + s), r(p - s), r(p)];
}
