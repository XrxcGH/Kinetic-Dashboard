// Servo range finder (MECHANISM-TOOLS-SPEC §4.8 (e), item 7a A5): the numbers behind components/ServoRangeFinder.tsx,
// used by the Hardware page's servo cards and the Mechanisms wizard's Servo positions Calibrate step.  Fine jog (0.005
// and 0.01), Mark min and Mark max, clamping to the marked range, named presets (uppercase Java constants, unique), the
// optional PWM range of a ServoImplEx (500 to 2,500 µs; the SDK default is 600 to 2,400), analog feedback from a
// feedback servo's wire, and the order the robot needs the range commands in (KineticDeviceTester refuses a minimum that
// is not below the maximum at every step).  Pure module: runtime imports only through relative .ts paths, so node tests
// load it by type stripping.
import { DEVICE_TESTER_CHECKS } from '../../shared/protocol.ts';

/** The fine jog steps (§4.8 (e)); the slider moves by the smaller one. */
export const SERVO_JOG_STEPS = [0.005, 0.01] as const;
/** Quick positions on the servo card (clamped to the marked range like every command). */
export const SERVO_QUICK = [0, 0.25, 0.5, 0.75, 1] as const;

/** A servo's safe range, 0 to 1, min below max. */
export interface ServoRange {
  min: number;
  max: number;
}
/** The marks while the range is being found (either may be missing). */
export interface ServoMarks {
  min: number | null;
  max: number | null;
}
/** A named position: an uppercase Java constant (the wizard's Setpoint enum, or a constant in the team's code). */
export interface ServoPreset {
  name: string;
  value: number;
}

/** A servo position: inside 0 to 1, rounded to 0.001 (the jog's 0.005 steps stay exact).  NaN and junk: null. */
export function roundPosition(p: number): number | null {
  if (typeof p !== 'number' || !Number.isFinite(p)) return null;
  const c = Math.max(0, Math.min(1, p));
  return Math.round(c * 1000) / 1000;
}

/** A valid range (both ends 0 to 1, min below max), or null. */
export function validRange(r: ServoRange | ServoMarks | null | undefined): ServoRange | null {
  if (!r) return null;
  const { min, max } = r;
  if (typeof min !== 'number' || typeof max !== 'number' || !Number.isFinite(min) || !Number.isFinite(max)) return null;
  return min >= 0 && max <= 1 && min < max ? { min, max } : null;
}

/** A position inside 0 to 1 and, when one is marked, the range (what the robot does with servoMin and servoMax too). */
export function clampToRange(p: number, range: ServoRange | null | undefined): number {
  const r = validRange(range);
  const q = roundPosition(p) ?? (r ? r.min : 0);
  return r ? Math.max(r.min, Math.min(r.max, q)) : q;
}

/** One jog: `delta` from `from`, clamped. */
export function jogPosition(from: number, delta: number, range: ServoRange | null | undefined): number {
  return clampToRange(from + delta, range);
}

/** Mark the commanded position as the min or the max. */
export function markRange(marks: ServoMarks, which: 'min' | 'max', at: number): ServoMarks {
  const p = roundPosition(at);
  return { ...marks, [which]: p };
}

/** The marked range, or why there is none yet (a sentence for the card). */
export function rangeFromMarks(marks: ServoMarks): { ok: true; range: ServoRange } | { ok: false; why: string } {
  if (marks.min == null && marks.max == null) return { ok: false, why: 'Jog to each end the servo can reach without pushing on anything, and mark it.' };
  if (marks.min == null) return { ok: false, why: 'Mark min too: jog to the other end and press Mark min.' };
  if (marks.max == null) return { ok: false, why: 'Mark max too: jog to the other end and press Mark max.' };
  if (marks.min >= marks.max) return { ok: false, why: `Min (${posText(marks.min)}) must be below max (${posText(marks.max)}). Mark them again.` };
  return { ok: true, range: { min: marks.min, max: marks.max } };
}

/** A position for the card: three decimals ("0.350"). */
export function posText(p: number | null | undefined): string {
  return typeof p === 'number' && Number.isFinite(p) ? p.toFixed(3) : '—';
}

// ------------------------------------------------------------------------------------------------ the robot's clamp

export type ClampProp = 'servoMin' | 'servoMax';

/**
 * The servoMin and servoMax commands that set the robot's clamp to `range` (null: no clamp, 0 to 1) from whatever it
 * had: the minimum goes to 0 first, so the new maximum is always above it, then the new minimum is below the new maximum.
 */
export function clampCommands(range: ServoRange | null | undefined): [ClampProp, number][] {
  const r = validRange(range);
  if (!r) return [['servoMin', 0], ['servoMax', 1]];
  return [['servoMin', 0], ['servoMax', r.max], ['servoMin', r.min]];
}

// ------------------------------------------------------------------------------------------------ presets

const CONST_IDENT = /^[A-Z][A-Z0-9_]*$/;

/**
 * What a typed name becomes: trimmed, words joined by underscores, camelCase split, capitals ("low basket" and
 * "lowBasket" become LOW_BASKET).  The result may still be invalid (a leading digit): presetNameProblem says why.
 */
export function normalizePresetName(text: string): string {
  return String(text)
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_')
    .toUpperCase();
}

/**
 * Why a preset name is not usable, or null when it is: an uppercase Java constant (capital letters, digits, and
 * underscores, starting with a letter; never a keyword, since every Java keyword is lowercase), unique on this servo.
 */
export function presetNameProblem(name: string, others: readonly string[]): string | null {
  if (!name) return 'Give the position a name, for example OPEN.';
  if (!CONST_IDENT.test(name)) return `"${name}" must be capital letters, digits, and underscores, starting with a letter (for example OPEN or LOW_BASKET).`;
  if (others.includes(name)) return `${name} is already a position of this servo. Pick another name.`;
  return null;
}

/** True when `name` is usable as an uppercase Java constant (the preset rule without the uniqueness check). */
export function isPresetName(name: string): boolean {
  return CONST_IDENT.test(name);
}

/** The problem of each preset (null when fine): its name, a name used twice, or a value outside the marked range. */
export function presetProblems(presets: readonly ServoPreset[], range: ServoRange | null | undefined): (string | null)[] {
  const r = validRange(range);
  return presets.map((p, i) => {
    const name = presetNameProblem(p.name, presets.slice(0, i).map((q) => q.name));
    if (name) return name;
    if (!Number.isFinite(p.value) || p.value < 0 || p.value > 1) return `${p.name} must be a position from 0 to 1.`;
    if (r && (p.value < r.min || p.value > r.max)) return `${p.name} (${posText(p.value)}) is outside the marked range (${posText(r.min)} to ${posText(r.max)}).`;
    return null;
  });
}

/** Adds a preset (the name normalized; the value rounded), or says why not. */
export function addPreset(presets: readonly ServoPreset[], typed: string, value: number): { ok: true; presets: ServoPreset[]; name: string } | { ok: false; why: string } {
  const name = normalizePresetName(typed);
  const why = presetNameProblem(name, presets.map((p) => p.name));
  if (why) return { ok: false, why };
  const v = roundPosition(value);
  if (v == null) return { ok: false, why: 'Move the servo first: a position is saved where it was told to go.' };
  return { ok: true, presets: [...presets, { name, value: v }], name };
}

/** The presets of a stored value, keeping only well-formed entries (a hand-edited or old value never breaks the card). */
export function parsePresets(raw: unknown): ServoPreset[] {
  if (!Array.isArray(raw)) return [];
  const out: ServoPreset[] = [];
  for (const x of raw) {
    if (x && typeof x === 'object' && typeof (x as ServoPreset).name === 'string' && typeof (x as ServoPreset).value === 'number' && Number.isFinite((x as ServoPreset).value)) {
      out.push({ name: (x as ServoPreset).name, value: (x as ServoPreset).value });
    }
  }
  return out;
}

/**
 * The range and presets as Java constants for the team's code ("Copy as Java"; nothing is sent).  The servo's
 * configuration name goes in a comment only, so any name works.
 */
export function presetsJava(servo: string, range: ServoRange | null | undefined, presets: readonly ServoPreset[]): string {
  const r = validRange(range);
  const lines = [`// Servo "${servo.replace(/[\r\n]/g, ' ')}": positions from the Kinetic range finder (0 to 1, commanded).`];
  if (r) {
    lines.push(`public static final double MIN_POSITION = ${posText(r.min)};`);
    lines.push(`public static final double MAX_POSITION = ${posText(r.max)};`);
  }
  for (const p of presets) if (isPresetName(p.name)) lines.push(`public static final double ${p.name} = ${posText(p.value)};`);
  return lines.join('\n') + '\n';
}

// ------------------------------------------------------------------------------------------------ PWM range

/** The PWM limits the tester accepts and the SDK default (µs), from DEVICE_TESTER_CHECKS. */
export const PWM_US = {
  min: DEVICE_TESTER_CHECKS.pwmMinUs,
  max: DEVICE_TESTER_CHECKS.pwmMaxUs,
  defaultLow: DEVICE_TESTER_CHECKS.pwmDefaultLowUs,
  defaultHigh: DEVICE_TESTER_CHECKS.pwmDefaultHighUs,
} as const;

export interface PwmRange {
  low: number;
  high: number;
}

export const PWM_DEFAULT: Readonly<PwmRange> = { low: PWM_US.defaultLow, high: PWM_US.defaultHigh };

/** Why a typed PWM range is refused, or null (whole µs, inside the tester's limits, low below high). */
export function pwmRangeProblem(r: PwmRange): string | null {
  const { low, high } = r;
  if (!Number.isFinite(low) || !Number.isFinite(high)) return 'Type both ends in microseconds.';
  if (low < PWM_US.min || high > PWM_US.max || low > PWM_US.max || high < PWM_US.min) return `Each end must be ${PWM_US.min} to ${PWM_US.max.toLocaleString('en-US')} µs.`;
  if (low >= high) return 'The low end must be below the high end.';
  return null;
}

/** True when the range is wider than the SDK default (the case the warning is about). */
export function pwmWiderThanDefault(r: PwmRange): boolean {
  return r.low < PWM_US.defaultLow || r.high > PWM_US.defaultHigh;
}

/**
 * The pwmLow and pwmHigh commands from the range the robot has (`from`) to `to`, in an order where low stays below
 * high after each one; only the ends that change.
 */
export function pwmCommands(from: PwmRange, to: PwmRange): ['pwmLow' | 'pwmHigh', number][] {
  const out: ['pwmLow' | 'pwmHigh', number][] = [];
  const low = to.low !== from.low;
  const high = to.high !== from.high;
  // the new low is at or above the old high: raise the high first
  if (low && high && to.low >= from.high) return [['pwmHigh', to.high], ['pwmLow', to.low]];
  if (low) out.push(['pwmLow', to.low]);
  if (high) out.push(['pwmHigh', to.high]);
  return out;
}

// ------------------------------------------------------------------------------------------------ analog feedback

/** A feedback servo's analog wire reads about 0 V at one end of its travel and this at the other. */
export const FEEDBACK_MAX_VOLTS = 3.3;

/** The measured position (0 to 1) of a feedback wire reading `volts`, or null without a reading. */
export function feedbackPosition(volts: unknown, maxVolts = FEEDBACK_MAX_VOLTS): number | null {
  if (typeof volts !== 'number' || !Number.isFinite(volts) || !(maxVolts > 0)) return null;
  return roundPosition(volts / maxVolts);
}
