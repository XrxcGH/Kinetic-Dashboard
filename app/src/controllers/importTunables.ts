// Suggested labels from tunables (CONTROLLERS-SPEC section 6.3): zero robot changes, for a team whose constants hold a
// gamepad-button enum (for example a field SHOOT_BUTTON = DPAD_UP in a constants class).  Every suggestion is an
// unconfirmed guess (source tunable) until the user confirms or edits it.  Teams without such enums get none.
// Pure: node --test loads it.
import type { TunableField } from '@shared/protocol';
import type { Binding, ControlMap } from './types';
import { isControlId, isDigitalControl, normalizeControl } from './controlIds.ts';
import { NOTE_MAX, newId } from './bindingsModel.ts';

/** An enum counts as a gamepad button enum when this many of its names are distinct digital controls. */
export const MIN_BUTTON_NAMES = 6;

/** Is this field an enum of gamepad buttons, set to a control? */
export function isControlEnum(f: Pick<TunableField, 'type' | 'enumValues' | 'value'>): boolean {
  if (f.type !== 'enum' || !Array.isArray(f.enumValues)) return false;
  const ids = new Set<string>();
  for (const v of f.enumValues) {
    const n = normalizeControl(v);
    if (n && isControlId(n) && isDigitalControl(n)) ids.add(n);
  }
  if (ids.size < MIN_BUTTON_NAMES) return false;
  const value = typeof f.value === 'string' ? normalizeControl(f.value) : null;
  return !!value && isControlId(value);
}

/** SHOOT_BUTTON → "Shoot", FIELD_CENTRIC_TOGGLE → "Field centric toggle", shootButton → "Shoot". */
export function tunableLabel(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  while (words.length > 1 && ['button', 'btn', 'key', 'bind'].includes(words[words.length - 1])) words.pop();
  const text = words.join(' ');
  return text ? text[0].toUpperCase() + text.slice(1) : name;
}

export interface TunableSuggestion {
  binding: Binding;
  /** The class path ("RobotConstants.Controls"): the suggested map name. */
  group: string;
  fieldId: string;
}

/**
 * Suggestions from every gamepad-button enum field.  docs: Javadoc text per field id (source.fieldDocs, Electron with a
 * project folder), used as the note.  The pad is not known, so it is 1 (the row says "Gamepad not known. Check it.").
 */
export function suggestFromTunables(fields: readonly TunableField[], docs: Readonly<Record<string, string>> = {}): TunableSuggestion[] {
  const out: TunableSuggestion[] = [];
  for (const f of fields) {
    if (!isControlEnum(f)) continue;
    const control = normalizeControl(f.value as string) as string;
    const note = (docs[f.id] ?? '').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
    out.push({
      group: f.group,
      fieldId: f.id,
      binding: {
        id: newId('b'),
        pad: 1,
        control,
        action: tunableLabel(f.name),
        mode: /toggle/i.test(f.name) ? 'toggle' : 'press',
        ...(note ? { note } : {}),
        source: 'tunable',
        confirmed: false,
        ref: { tunableId: f.id },
      },
    });
  }
  return out;
}

/**
 * Puts suggestions into a map.  A guess already there for the same tunable MOVES when the tunable's value changed
 * (moved, so the row can say "Updated from tunable"); a binding the user confirmed or edited is never touched.
 */
export function applyTunableSuggestions(
  map: ControlMap,
  suggestions: readonly TunableSuggestion[],
  now: number,
): { map: ControlMap; added: string[]; moved: string[]; unchanged: string[] } {
  const pads = { 1: { ...map.pads[1], bindings: map.pads[1].bindings.slice() }, 2: { ...map.pads[2], bindings: map.pads[2].bindings.slice() } };
  const added: string[] = [];
  const moved: string[] = [];
  const unchanged: string[] = [];
  const all = () => [...pads[1].bindings, ...pads[2].bindings];
  for (const s of suggestions) {
    const existing = all().find((b) => b.ref?.tunableId === s.fieldId);
    if (!existing) {
      pads[s.binding.pad].bindings.push({ ...s.binding, id: newId('b') });
      added.push(s.fieldId);
      continue;
    }
    if (existing.source !== 'tunable' || existing.confirmed || existing.control === s.binding.control) {
      unchanged.push(s.fieldId);
      continue;
    }
    const k = existing.pad;
    pads[k].bindings = pads[k].bindings.map((b) => {
      if (b.id !== existing.id) return b;
      const next: Binding = { ...b, control: s.binding.control };
      delete next.with;
      return next;
    });
    moved.push(s.fieldId);
  }
  const changed = added.length + moved.length > 0;
  return { map: changed ? { ...map, pads, updated: now } : map, added, moved, unchanged };
}
