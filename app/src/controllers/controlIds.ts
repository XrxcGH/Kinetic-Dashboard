// Control ids (CONTROLLERS-SPEC section 3.1): canonical names are the FTC SDK Gamepad field names.  normalizeControl()
// turns any spelling a team may type (SDK names, PlayStation and Xbox names, short names, combos) into a ControlId, and
// keeps an unknown control verbatim.  The hand-written fixture app/tests/fixtures/control-ids.json is the source of
// truth; the Java KineticControls.normalize() is tested against the same file.
// Pure: node --test loads it (type-only @shared imports, runtime imports with the .ts extension).
import type { ControlId } from '@shared/protocol';
import { CONTROL_IDS } from '../../shared/protocol.ts';

export { CONTROL_IDS };
export type { ControlId };

const ID_SET: ReadonlySet<string> = new Set<string>(CONTROL_IDS);

export function isControlId(v: unknown): v is ControlId {
  return typeof v === 'string' && ID_SET.has(v);
}

/** One stick axis, drawn at its stick (the stick's callout lists it). */
export const AXIS_IDS = ['left_stick_x', 'left_stick_y', 'right_stick_x', 'right_stick_y'] as const satisfies readonly ControlId[];
/** The whole stick an axis id belongs to. */
export const AXIS_PARENT: Readonly<Partial<Record<ControlId, ControlId>>> = {
  left_stick_x: 'left_stick',
  left_stick_y: 'left_stick',
  right_stick_x: 'right_stick',
  right_stick_y: 'right_stick',
};

/** Controls that are pressed or not (the triggers count as pressed at TRIGGER_PRESSED or more). */
export const DIGITAL_IDS = [
  'a', 'b', 'x', 'y',
  'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right',
  'left_bumper', 'right_bumper',
  'back', 'start', 'guide',
  'left_stick_button', 'right_stick_button',
  'touchpad',
] as const satisfies readonly ControlId[];

const DIGITAL_SET: ReadonlySet<string> = new Set<string>(DIGITAL_IDS);
export function isDigitalControl(id: string): boolean {
  return DIGITAL_SET.has(id);
}

/** SDK DEFAULT_TRIGGER_THRESHOLD: a trigger counts as pressed at this value or more. */
export const TRIGGER_PRESSED = 0.5;

/** The control's default mode: sticks and axes are 'axis', everything else 'press' (the Java default too). */
export function defaultModeFor(control: string): 'press' | 'axis' {
  return control === 'left_stick' || control === 'right_stick' || control in AXIS_PARENT ? 'axis' : 'press';
}

// ------------------------------------------------------------------------------------------------ normalization

/** Aliases, after lower-casing and turning spaces, '-', and '.' into '_'. */
const ALIASES: Readonly<Record<string, ControlId>> = {
  // PlayStation
  cross: 'a',
  circle: 'b',
  square: 'x',
  triangle: 'y',
  share: 'back',
  create: 'back',
  options: 'start',
  ps: 'guide',
  // other guide names
  home: 'guide',
  xbox: 'guide',
  logitech: 'guide',
  // short names
  lb: 'left_bumper',
  l1: 'left_bumper',
  rb: 'right_bumper',
  r1: 'right_bumper',
  lt: 'left_trigger',
  l2: 'left_trigger',
  rt: 'right_trigger',
  r2: 'right_trigger',
  ls: 'left_stick',
  rs: 'right_stick',
  l3: 'left_stick_button',
  lsb: 'left_stick_button',
  r3: 'right_stick_button',
  rsb: 'right_stick_button',
  view: 'back',
  select: 'back',
  minus: 'back',
  menu: 'start',
  plus: 'start',
  up: 'dpad_up',
  down: 'dpad_down',
  left: 'dpad_left',
  right: 'dpad_right',
  dpadup: 'dpad_up',
  dpaddown: 'dpad_down',
  dpadleft: 'dpad_left',
  dpadright: 'dpad_right',
};

function key(text: string): string {
  return text.trim().toLowerCase().replace(/[\s.-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
}

/**
 * The ControlId for one control name (no '+'), or the trimmed text itself when it is not a known control (kept verbatim,
 * listed as "Not on the diagram").  null for a blank string.
 */
export function normalizeControl(text: string | null | undefined): ControlId | string | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  const k = key(trimmed);
  if (ID_SET.has(k)) return k as ControlId;
  const alias = ALIASES[k] ?? ALIASES[k.replace(/_/g, '')];
  return alias ?? trimmed;
}

export interface ParsedCombo {
  /** The primary control (the last part): a ControlId, or the trimmed text of an unknown control. */
  control: ControlId | string;
  /** Known modifiers in the order written, without duplicates and without the primary control. */
  with: ControlId[];
  /** Modifier parts that are not known controls (kept so the editor can show them). */
  unknownWith: string[];
}

/** "lb+a", "left_bumper + a", "LB + RB + Y": the last part is the control, the earlier parts are modifiers.  null when blank. */
export function parseCombo(text: string | null | undefined): ParsedCombo | null {
  if (typeof text !== 'string') return null;
  const parts = text.split('+').map((p) => p.trim());
  const last = parts.pop();
  const control = normalizeControl(last);
  if (control == null) return null;
  const withIds: ControlId[] = [];
  const unknownWith: string[] = [];
  for (const p of parts) {
    const m = normalizeControl(p);
    if (m == null) continue;
    if (isControlId(m)) {
      if (m !== control && !withIds.includes(m)) withIds.push(m);
    } else if (!unknownWith.includes(m)) unknownWith.push(m);
  }
  return { control, with: withIds, unknownWith };
}

/** The SDK spelling of a combo: "left_bumper+a" (parseCombo(formatCombo(c, w)) gives c and w back). */
export function formatCombo(control: string, withIds?: readonly string[]): string {
  return [...(withIds ?? []), control].join('+');
}

/** The identity of a binding slot: same pad, same control, and the same modifiers (in any order). */
export function bindingKey(b: { pad: number; control: string; with?: readonly string[] }): string {
  const w = [...(b.with ?? [])].sort().join('+');
  return `${b.pad}|${b.control}|${w}`;
}

/** Plain names for any family (a family's own names win; see families.ts). */
export const GENERIC_NAMES: Readonly<Record<ControlId, string>> = {
  a: 'A',
  b: 'B',
  x: 'X',
  y: 'Y',
  dpad_up: 'D-pad up',
  dpad_down: 'D-pad down',
  dpad_left: 'D-pad left',
  dpad_right: 'D-pad right',
  left_bumper: 'LB',
  right_bumper: 'RB',
  left_trigger: 'LT',
  right_trigger: 'RT',
  back: 'Back',
  start: 'Start',
  guide: 'Guide',
  left_stick_button: 'Left stick click',
  right_stick_button: 'Right stick click',
  left_stick: 'Left stick',
  right_stick: 'Right stick',
  left_stick_x: 'Left stick left/right',
  left_stick_y: 'Left stick up/down',
  right_stick_x: 'Right stick left/right',
  right_stick_y: 'Right stick up/down',
  touchpad: 'Touchpad',
};
