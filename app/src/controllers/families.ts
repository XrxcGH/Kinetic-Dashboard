// Controller families (CONTROLLERS-SPEC section 3.2): five drawn geometries and nine variants.  A variant reuses its
// family's geometry and changes only the names.  Brand names appear only as nominative text ("Xbox One / Series").
// PlayStation names never show a bare "X": the face buttons read "Cross (A)", "Square (X)", and so on, because the SDK
// field x is Square on a PlayStation pad.  Pure: node --test loads it.
import type { ControlId } from '@shared/protocol';
import type { FamilyId, FamilyVariant } from './types';
import { AXIS_PARENT, GENERIC_NAMES } from './controlIds.ts';
import type { ControlGeom, FamilyGeom } from './geometry/shapes.ts';
import { XBOX_GEOM } from './geometry/xbox.ts';
import { PLAYSTATION_GEOM } from './geometry/playstation.ts';
import { F310_GEOM } from './geometry/f310.ts';
import { SWITCH_GEOM } from './geometry/switch.ts';
import { GENERIC_GEOM } from './geometry/generic.ts';

export type { FamilyId, FamilyVariant } from './types';
export type { ControlGeom, ControlKind, FamilyGeom, GlyphShape } from './geometry/shapes.ts';

export interface FamilyDef {
  id: FamilyId;
  variant: FamilyVariant;
  /** "Xbox One / Series" */
  name: string;
  /** Body only, e.g. [640, 440]. */
  viewBox: [number, number];
  /** Outline and grip paths (decorative). */
  body: string[];
  /** Every control the family draws (the axis ids are drawn at their stick; see controlIds AXIS_PARENT). */
  controls: ControlGeom[];
  /** Physical names: "Cross (A)", "L1", "View", "Options", "Create"...  Every ControlId has one. */
  names: Record<ControlId, string>;
  /** A short note about the SDK names, shown with the diagram. */
  sdkNote?: string;
  hasTouchpad: boolean;
}

export const FAMILY_VARIANTS: readonly FamilyVariant[] = [
  'xbox', 'xbox360', 'xboxone', 'ds4', 'dualsense', 'ps4compat', 'f310', 'switchpro', 'generic',
];

const GEOM: Record<FamilyId, FamilyGeom> = {
  xbox: XBOX_GEOM,
  playstation: PLAYSTATION_GEOM,
  f310: F310_GEOM,
  switch: SWITCH_GEOM,
  generic: GENERIC_GEOM,
};

const XBOX_SHARED: Partial<Record<ControlId, string>> = {
  left_stick_button: 'Left stick click (LS)',
  right_stick_button: 'Right stick click (RS)',
};

const PS_SHARED: Partial<Record<ControlId, string>> = {
  a: 'Cross (A)',
  b: 'Circle (B)',
  x: 'Square (X)',
  y: 'Triangle (Y)',
  left_bumper: 'L1',
  right_bumper: 'R1',
  left_trigger: 'L2',
  right_trigger: 'R2',
  start: 'Options',
  guide: 'PS',
  left_stick_button: 'L3',
  right_stick_button: 'R3',
};

const PS_NOTE = 'SDK names: Cross is a, Circle is b, Square is x, and Triangle is y.';

interface VariantSpec {
  id: FamilyId;
  name: string;
  names: Partial<Record<ControlId, string>>;
  sdkNote?: string;
}

const VARIANTS: Record<FamilyVariant, VariantSpec> = {
  xbox: {
    id: 'xbox',
    name: 'Xbox',
    names: { ...XBOX_SHARED, back: 'Back (View)', start: 'Start (Menu)', guide: 'Guide' },
  },
  xbox360: { id: 'xbox', name: 'Xbox 360', names: { ...XBOX_SHARED, back: 'Back', start: 'Start', guide: 'Guide' } },
  xboxone: { id: 'xbox', name: 'Xbox One / Series', names: { ...XBOX_SHARED, back: 'View', start: 'Menu', guide: 'Guide' } },
  ds4: { id: 'playstation', name: 'PlayStation DualShock 4', names: { ...PS_SHARED, back: 'Share' }, sdkNote: PS_NOTE },
  dualsense: { id: 'playstation', name: 'PlayStation DualSense', names: { ...PS_SHARED, back: 'Create' }, sdkNote: PS_NOTE },
  ps4compat: {
    id: 'playstation',
    name: 'PlayStation (DS4-compatible driver)',
    names: { ...PS_SHARED, back: 'Share (Create)' },
    sdkNote: PS_NOTE,
  },
  f310: {
    id: 'f310',
    name: 'Logitech F310',
    names: { ...XBOX_SHARED, back: 'Back', start: 'Start', guide: 'Logitech' },
    sdkNote: 'Use X mode (the switch on the back). The Mode button swaps the D-pad and the left stick.',
  },
  switchpro: {
    id: 'switch',
    name: 'Nintendo Switch Pro',
    names: {
      a: 'B (SDK a)',
      b: 'A (SDK b)',
      x: 'Y (SDK x)',
      y: 'X (SDK y)',
      left_bumper: 'L',
      right_bumper: 'R',
      left_trigger: 'ZL',
      right_trigger: 'ZR',
      back: 'Minus',
      start: 'Plus',
      guide: 'Home',
      left_stick_button: 'Left stick click (LS)',
      right_stick_button: 'Right stick click (RS)',
    },
    sdkNote: 'Buttons are named by position: the bottom button (B on this controller) is SDK a.',
  },
  generic: {
    id: 'generic',
    name: 'Generic controller',
    names: { ...XBOX_SHARED },
    sdkNote: 'Names follow the SDK (Xbox layout). Check each button with the test.',
  },
};

function build(variant: FamilyVariant): FamilyDef {
  const v = VARIANTS[variant];
  const g = GEOM[v.id];
  return {
    id: v.id,
    variant,
    name: v.name,
    viewBox: g.viewBox,
    body: g.body,
    controls: g.controls,
    names: { ...GENERIC_NAMES, ...v.names },
    sdkNote: v.sdkNote,
    hasTouchpad: g.controls.some((c) => c.id === 'touchpad'),
  };
}

export const FAMILIES: Readonly<Record<FamilyVariant, FamilyDef>> = Object.fromEntries(
  FAMILY_VARIANTS.map((v) => [v, build(v)]),
) as Record<FamilyVariant, FamilyDef>;

export function isFamilyVariant(v: unknown): v is FamilyVariant {
  return typeof v === 'string' && (FAMILY_VARIANTS as readonly string[]).includes(v);
}

/** The family to draw: the user's choice wins, then the detected one, then Xbox (both name sets). */
export function resolveFamily(choice: FamilyVariant | 'auto' | undefined, detected?: FamilyVariant | null): FamilyDef {
  if (choice && choice !== 'auto' && isFamilyVariant(choice)) return FAMILIES[choice];
  if (detected && isFamilyVariant(detected)) return FAMILIES[detected];
  return FAMILIES.xbox;
}

/** Options for the family picker: "Auto (Xbox)" first, then every variant by name. */
export function familyChoices(detected?: FamilyVariant | null): { value: FamilyVariant | 'auto'; label: string }[] {
  const auto = resolveFamily('auto', detected);
  return [{ value: 'auto', label: `Auto (${auto.name})` }, ...FAMILY_VARIANTS.map((v) => ({ value: v, label: FAMILIES[v].name }))];
}

/** The control a binding is drawn at: an axis id is drawn at its stick; null when the family does not have it. */
export function drawnControl(family: FamilyDef, control: string): ControlGeom | null {
  const id = AXIS_PARENT[control as ControlId] ?? control;
  return family.controls.find((c) => c.id === id) ?? null;
}

/** The physical name of a control on this family ("Cross (A)", "LB"); an unknown control keeps its own text. */
export function controlName(family: FamilyDef, control: string): string {
  return family.names[control as ControlId] ?? control;
}

/** "LB + A", "L1 + Cross (A)": the modifiers first, then the control. */
export function comboName(family: FamilyDef, control: string, withIds?: readonly string[]): string {
  return [...(withIds ?? []), control].map((c) => controlName(family, c)).join(' + ');
}

/**
 * The family for an SDK Gamepad.Type name from the robot (Kinetic/Gamepad<n>/Type): XBOX_360 → xbox (both name sets;
 * One/Series pads may report it too), LOGITECH_F310 → f310, SONY_PS4* → ps4compat (a DualShock 4, a DualSense, or a
 * clone).  null for UNKNOWN or "" (the user's choice applies, default Xbox).
 */
export function familyFromType(type: string | null | undefined): FamilyVariant | null {
  const t = (type ?? '').trim().toUpperCase();
  if (t === 'XBOX_360') return 'xbox';
  if (t === 'LOGITECH_F310') return 'f310';
  if (t.startsWith('SONY_PS4')) return 'ps4compat';
  return null;
}
