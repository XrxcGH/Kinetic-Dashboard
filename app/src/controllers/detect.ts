// Family detection from a browser Gamepad.id, and the standard-mapping conversion to PadInput (CONTROLLERS-SPEC
// section 5.1).  Raw values: no deadzone here (the diagram and the drift check need raw values).  Pure: works on
// plain objects shaped like Gamepad, so node --test can pass fakes; laptopInput.ts feeds it the real ones.
import type { ControlId } from '@shared/protocol';
import type { FamilyVariant, PadInput } from './types';

export interface Detection {
  variant: FamilyVariant;
  /** A short explanation shown with the detected family. */
  note?: string;
  /** Something the user should fix (F310 in D mode). */
  warning?: string;
  /** The pad has no standard mapping in this browser: show the raw view. */
  raw: boolean;
  vendor?: string;
  product?: string;
}

export const XINPUT_NOTE =
  'Xbox-compatible (XInput): Xbox 360, Xbox One / Series, and a Logitech F310 in X mode look the same here.';
export const F310_D_MODE_WARNING = 'Your F310 is in D (DirectInput) mode. Set the switch on the back to X.';

/** Vendor and product ids from Chromium ("... Vendor: 054c Product: 09cc)") or Firefox ("054c-09cc-Wireless Controller"). */
export function vendorProduct(id: string): { vendor?: string; product?: string } {
  const chromium = /vendor:\s*([0-9a-f]{4}).*?product:\s*([0-9a-f]{4})/i.exec(id);
  if (chromium) return { vendor: chromium[1].toLowerCase(), product: chromium[2].toLowerCase() };
  const firefox = /^\s*([0-9a-f]{1,4})-([0-9a-f]{1,4})-/i.exec(id);
  if (firefox) return { vendor: firefox[1].toLowerCase().padStart(4, '0'), product: firefox[2].toLowerCase().padStart(4, '0') };
  return {};
}

/** detectFamily(Gamepad.id, Gamepad.mapping).  The user's family choice always wins over this. */
export function detectFamily(id: string | null | undefined, mapping: string | null | undefined): Detection {
  const text = id ?? '';
  const standard = mapping === 'standard';
  const vp = vendorProduct(text);
  const base = { raw: !standard, ...vp };
  if (/xinput/i.test(text)) return { ...base, variant: 'xbox', note: XINPUT_NOTE };
  const { vendor, product } = vp;
  if (vendor === '054c') {
    if (product === '05c4' || product === '09cc') return { ...base, variant: 'ds4' };
    if (product === '0ce6' || product === '0df2') return { ...base, variant: 'dualsense' };
  }
  if (vendor === '046d' && product === 'c216') return { ...base, variant: 'f310', warning: F310_D_MODE_WARNING };
  if (vendor === '046d' && product === 'c21d') return { ...base, variant: 'xbox', note: XINPUT_NOTE };
  if (vendor === '057e' && product === '2009') return { ...base, variant: 'switchpro' };
  return { ...base, variant: 'generic' };
}

// ------------------------------------------------------------------------------------------------ standard mapping

/** The parts of a Gamepad the conversion reads (a real Gamepad, or a fake in tests). */
export interface GamepadLike {
  id: string;
  index: number;
  mapping: string;
  connected: boolean;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}

/** W3C standard mapping: button index → SDK field (16 = guide; 17 = touchpad on PlayStation pads only). */
export const STANDARD_BUTTONS: readonly (ControlId | null)[] = [
  'a', 'b', 'x', 'y',
  'left_bumper', 'right_bumper',
  null, null, // triggers: analog, from buttons[6|7].value
  'back', 'start',
  'left_stick_button', 'right_stick_button',
  'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right',
  'guide',
];

const PS_VARIANTS: ReadonlySet<FamilyVariant> = new Set(['ds4', 'dualsense', 'ps4compat']);

function finite(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * PadInput from a standard-mapping pad.  Axes 0-3 pass through (W3C negative = up, the same as the SDK); triggers come
 * from buttons[6|7].value; buttons[17] is the touchpad for PlayStation variants and ignored otherwise (it stays in the
 * raw view).  A non-standard pad still gets these indices (best effort) plus the raw arrays.
 */
export function fromGamepad(gp: GamepadLike, variant: FamilyVariant): PadInput {
  const btn = (i: number) => gp.buttons[i];
  const value = (i: number) => {
    const b = btn(i);
    if (!b) return 0;
    return clamp(finite(b.value) || (b.pressed ? 1 : 0), 0, 1);
  };
  const buttons: Partial<Record<ControlId, boolean>> = {};
  STANDARD_BUTTONS.forEach((id, i) => {
    if (id) buttons[id] = !!btn(i)?.pressed;
  });
  if (PS_VARIANTS.has(variant)) buttons.touchpad = !!btn(17)?.pressed;
  const axis = (i: number) => clamp(finite(gp.axes[i]), -1, 1);
  const input: PadInput = {
    axes: { lx: axis(0), ly: axis(1), rx: axis(2), ry: axis(3) },
    triggers: { lt: value(6), rt: value(7) },
    buttons,
  };
  if (gp.mapping !== 'standard') {
    input.raw = {
      buttons: gp.buttons.map((b) => finite(b?.value) || (b?.pressed ? 1 : 0)),
      axes: gp.axes.map(finite),
      mapping: gp.mapping,
    };
  }
  return input;
}
