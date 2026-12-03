// Drive Tuning units and conversions (DRIVE-TUNING-SPEC §3.13, §3.9, §3.12). Road Runner 1.0 keeps feedforward in volts
// and tick units (the drive divides kV and kA by inPerTick); the Kinetic follower keeps it in motor power per in/s (power
// units) unless its project is in volts mode; Pedro 3's coast kV is already power per in/s. Feedback gains are not
// converted: RR's are robot-frame axial and lateral gains with velocity-error terms, Kinetic's are shared field-frame
// translation gains, so they are not one-to-one (§3.13). Every function returns NaN for invalid input (a zero or
// non-finite inPerTick or a non-positive voltage) instead of throwing, so a bad input can never become a written value.
// Pure module, tested in node.

/** Nominal battery voltage used to turn volts into power units unless the project is in volts mode. */
export const NOMINAL_VOLTS = 12;
/** Exact pound to kilogram factor (Pedro 2 wants the robot mass in kilograms). */
export const KG_PER_LB = 0.45359237;
/** Millimeters per inch (Pinpoint offsets are sent to the device in millimeters). */
export const MM_PER_IN = 25.4;

const okScale = (x: number): boolean => Number.isFinite(x) && x !== 0;
const okVolts = (v: number): boolean => Number.isFinite(v) && v > 0;

/** RR kV (V per tick/s) → Kinetic kV (power per in/s): (kV / inPerTick) / V. */
export function rrKvToPower(kV: number, inPerTick: number, volts: number = NOMINAL_VOLTS): number {
  return okScale(inPerTick) && okVolts(volts) ? kV / inPerTick / volts : NaN;
}

/** RR kA (V per tick/s²) → Kinetic kA (power per in/s²): (kA / inPerTick) / V. */
export function rrKaToPower(kA: number, inPerTick: number, volts: number = NOMINAL_VOLTS): number {
  return okScale(inPerTick) && okVolts(volts) ? kA / inPerTick / volts : NaN;
}

/** RR kS (V) → Kinetic kStatic (power): kS / V. */
export function rrKsToPower(kS: number, volts: number = NOMINAL_VOLTS): number {
  return okVolts(volts) ? kS / volts : NaN;
}

/** Kinetic kV (power per in/s) → RR kV (V per tick/s): kV × V × inPerTick. */
export function powerKvToRr(kV: number, inPerTick: number, volts: number = NOMINAL_VOLTS): number {
  return okScale(inPerTick) && okVolts(volts) ? kV * volts * inPerTick : NaN;
}

/** Kinetic kA (power per in/s²) → RR kA (V per tick/s²): kA × V × inPerTick. */
export function powerKaToRr(kA: number, inPerTick: number, volts: number = NOMINAL_VOLTS): number {
  return okScale(inPerTick) && okVolts(volts) ? kA * volts * inPerTick : NaN;
}

/** Kinetic kStatic (power) → RR kS (V): kStatic × V. */
export function powerKsToRr(kStatic: number, volts: number = NOMINAL_VOLTS): number {
  return okVolts(volts) ? kStatic * volts : NaN;
}

/** Volts-mode feedforward (V per unit) → power units: x / V. */
export function voltsToPower(x: number, volts: number = NOMINAL_VOLTS): number {
  return okVolts(volts) ? x / volts : NaN;
}

/** Power-units feedforward → volts mode (V per unit): x × V. */
export function powerToVolts(x: number, volts: number = NOMINAL_VOLTS): number {
  return okVolts(volts) ? x * volts : NaN;
}

/** Pedro 3 coast kV (power per in/s, 1/K) → Kinetic kV: the same number (§3.13: comparable directly). */
export function pedroCoastKvToPower(coastKv: number): number {
  return Number.isFinite(coastKv) ? coastKv : NaN;
}

/** RR ticks → inches: ticks × inPerTick (shown in inches, written in ticks). */
export function ticksToInches(ticks: number, inPerTick: number): number {
  return Number.isFinite(inPerTick) ? ticks * inPerTick : NaN;
}

/** Inches → RR ticks: inches / inPerTick. */
export function inchesToTicks(inches: number, inPerTick: number): number {
  return okScale(inPerTick) ? inches / inPerTick : NaN;
}

export function lbToKg(lb: number): number {
  return lb * KG_PER_LB;
}

export function kgToLb(kg: number): number {
  return kg / KG_PER_LB;
}

export function inToMm(inches: number): number {
  return inches * MM_PER_IN;
}

export function mmToIn(mm: number): number {
  return mm / MM_PER_IN;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Angle wrapped into (−π, π]. */
export function wrapAngle(rad: number): number {
  if (!Number.isFinite(rad)) return NaN;
  let a = rad % (2 * Math.PI);
  if (a <= -Math.PI) a += 2 * Math.PI;
  else if (a > Math.PI) a -= 2 * Math.PI;
  return a;
}

/** RR 0.5 `LATERAL_MULTIPLIER` from 1.0-style results (§3.9): inPerTick / lateralInPerTick. */
export function rr05LateralMultiplier(inPerTick: number, lateralInPerTick: number): number {
  return Number.isFinite(inPerTick) && okScale(lateralInPerTick) ? inPerTick / lateralInPerTick : NaN;
}

/** Track width in inches from RR's `trackWidthTicks` (RR kinematics uses inPerTick × trackWidthTicks). */
export function trackWidthInches(trackWidthTicks: number, inPerTick: number): number {
  return ticksToInches(trackWidthTicks, inPerTick);
}
