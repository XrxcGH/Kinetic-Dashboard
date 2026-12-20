// The 3D Field page's Objects list (ROBOT3D-SPEC §3b "Object list UX"; item 8 plan S26): AdvantageScope-style objects
// drawn on top of the built-in layers, each one a type from `objectTypes.ts` and a robot topic.
//
// - A zustand store with the list (type, topic, label, color, icon, shown, and a component set's robot), kept on this
//   computer through `lib/storage.ts` (as the 3D view's other settings are) under `kinetic.field3d.objects`.
// - Add: by dropping a topic on the panel, or with the panel's "Add object" picker (the keyboard path). A topic of the
//   wrong shape is refused with the type's reason (`objectTypes.ts` checkObjectTopic), and nothing is added.
// - Each object: show or hide (the eye), color from the palette or a custom #rrggbb, icon, label, order (drag, or Move
//   up and Move down), and delete; Clear all empties the list (the panel asks first).
// - The label ink (`objectLabelInks`) is the object's color moved toward the theme's text color until it reads at 4.5:1
//   on the panel color (shared/colorMath.ts), checked in the light and dark themes.
//
// The reducers are pure and exported (the tests call them); the store's actions are thin wrappers that save after each
// change. A saved entry of an unknown type, or one that is not an object, is dropped on load.
//
// Node-importable: zustand and pure modules only, relative runtime imports with .ts; localStorage only when present.
import { create } from 'zustand';
import { contrast, parseHex, toHex, untilContrast, type Rgb } from '../../../shared/colorMath.ts';
import type { TopicInfo } from '../../../shared/protocol.ts';
import { readJSON, writeJSON } from '../../lib/storage.ts';
import { OBJECT_ICONS, checkObjectTopic, defaultObjectLabel, objectType, type ObjectIconName } from './objectTypes.ts';

// ------------------------------------------------------------------------------------------------ the entries

/** Where the list is kept on this computer. */
export const OBJECTS_STORAGE_KEY = 'kinetic.field3d.objects';

/** One object of the list. */
export interface ObjectEntry {
  /** Unique in the list ("obj-1", "obj-2", ...). */
  id: string;
  /** An `objectTypes.ts` type id. */
  type: string;
  /** The robot topic it reads. */
  topic: string;
  /** Its name in the list and on its label in the 3D view. */
  label: string;
  /** #rrggbb. */
  color: string;
  icon: ObjectIconName;
  visible: boolean;
  /** A component set's robot: the id of a robot object in the list, or null for the main robot pose. */
  robotId: string | null;
}

/** The colors offered (with names for screen readers); a new object takes the next one. */
export const OBJECT_PALETTE: readonly { hex: string; name: string }[] = [
  { hex: '#2f80ed', name: 'Blue' },
  { hex: '#f2994a', name: 'Orange' },
  { hex: '#27ae60', name: 'Green' },
  { hex: '#bb6bd9', name: 'Purple' },
  { hex: '#eb5757', name: 'Red' },
  { hex: '#56ccf2', name: 'Light blue' },
  { hex: '#f2c94c', name: 'Yellow' },
  { hex: '#828282', name: 'Gray' },
];

const HEX = /^#[0-9a-f]{6}$/;
const ICONS = new Set<string>(OBJECT_ICONS);

/** Why a color cannot be used (empty when it can). */
export function objectColorProblem(text: string): string {
  return HEX.test(text.trim().toLowerCase()) ? '' : 'Use a color like #2f80ed: a # and six digits or letters a to f.';
}

/** A saved entry, checked: null when it is not an object of a known type. */
export function entryFromSaved(v: unknown): ObjectEntry | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== 'string' || !o.id || typeof o.type !== 'string' || !objectType(o.type)) return null;
  if (typeof o.topic !== 'string' || !o.topic.trim()) return null;
  const def = objectType(o.type);
  const color = typeof o.color === 'string' && HEX.test(o.color.toLowerCase()) ? o.color.toLowerCase() : OBJECT_PALETTE[0].hex;
  return {
    id: o.id,
    type: o.type,
    topic: o.topic,
    label: typeof o.label === 'string' && o.label.trim() ? o.label.trim() : defaultObjectLabel(o.topic),
    color,
    icon: typeof o.icon === 'string' && ICONS.has(o.icon) ? (o.icon as ObjectIconName) : (def?.icon ?? 'box'),
    visible: o.visible !== false,
    robotId: typeof o.robotId === 'string' && o.robotId ? o.robotId : null,
  };
}

/** The saved list, checked: unknown and broken entries dropped, ids made unique, robot links to missing robots cleared. */
export function objectsFromSaved(v: unknown): ObjectEntry[] {
  const raw = Array.isArray(v) ? v : v && typeof v === 'object' && Array.isArray((v as { objects?: unknown }).objects) ? (v as { objects: unknown[] }).objects : [];
  const out: ObjectEntry[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    const e = entryFromSaved(item);
    if (!e || ids.has(e.id)) continue;
    ids.add(e.id);
    out.push(e);
  }
  return out.map((e) => (e.robotId && !out.some((r) => r.id === e.robotId && objectType(r.type)?.draw === 'robot') ? { ...e, robotId: null } : e));
}

/** What the list keeps (the entries as they are). */
export function objectsToSaved(list: readonly ObjectEntry[]): { objects: ObjectEntry[] } {
  return { objects: list.map((e) => ({ ...e })) };
}

/** The next free id ("obj-<n>"). */
export function nextObjectId(list: readonly ObjectEntry[]): string {
  let n = 0;
  for (const e of list) {
    const m = /^obj-(\d+)$/.exec(e.id);
    if (m) n = Math.max(n, Number(m[1]));
  }
  return `obj-${n + 1}`;
}

/** The color a new object takes: the first palette color no object uses, else the next one in turn. */
export function nextObjectColor(list: readonly ObjectEntry[]): string {
  const used = new Set(list.map((e) => e.color));
  return (OBJECT_PALETTE.find((c) => !used.has(c.hex)) ?? OBJECT_PALETTE[list.length % OBJECT_PALETTE.length]).hex;
}

// ------------------------------------------------------------------------------------------------ reducers (pure)

/** What to add: a type and a topic (with the topic's info and value now, for the check). */
export interface ObjectAddInput {
  type: string;
  topic: string;
  info?: TopicInfo | undefined;
  value?: unknown;
  label?: string;
  color?: string;
  icon?: ObjectIconName;
}

export type ObjectAddResult = { ok: true; list: ObjectEntry[]; entry: ObjectEntry } | { ok: false; list: ObjectEntry[]; reason: string };

/** Adds an object at the end of the list, or refuses it with the type's reason (the list stays as it was). */
export function addObject(list: readonly ObjectEntry[], input: ObjectAddInput): ObjectAddResult {
  const fit = checkObjectTopic(input.type, input.topic, input.info, input.value);
  if (!fit.ok) return { ok: false, list: [...list], reason: fit.reason };
  const def = objectType(input.type);
  const color = input.color && HEX.test(input.color.toLowerCase()) ? input.color.toLowerCase() : nextObjectColor(list);
  // a component set moves with the last robot object, if there is one
  const robot = def?.needsRobot ? [...list].reverse().find((e) => objectType(e.type)?.draw === 'robot') : undefined;
  const entry: ObjectEntry = {
    id: nextObjectId(list),
    type: input.type,
    topic: input.topic,
    label: input.label?.trim() || defaultObjectLabel(input.topic),
    color,
    icon: input.icon && ICONS.has(input.icon) ? input.icon : (def?.icon ?? 'box'),
    visible: true,
    robotId: robot?.id ?? null,
  };
  return { ok: true, list: [...list, entry], entry };
}

/** A change to one object (id and type stay). */
export type ObjectPatch = Partial<Pick<ObjectEntry, 'label' | 'color' | 'icon' | 'visible' | 'robotId'>>;

/** Applies a patch; a color that is not #rrggbb, an unknown icon, an empty label, or a robot that is not a robot object leaves that field as it was. */
export function patchObject(list: readonly ObjectEntry[], id: string, patch: ObjectPatch): ObjectEntry[] {
  return list.map((e) => {
    if (e.id !== id) return e;
    const next = { ...e };
    if (patch.label !== undefined && patch.label.trim()) next.label = patch.label.trim();
    if (patch.color !== undefined && HEX.test(patch.color.trim().toLowerCase())) next.color = patch.color.trim().toLowerCase();
    if (patch.icon !== undefined && ICONS.has(patch.icon)) next.icon = patch.icon;
    if (patch.visible !== undefined) next.visible = !!patch.visible;
    if (patch.robotId !== undefined) {
      const r = patch.robotId === null ? null : list.find((x) => x.id === patch.robotId && x.id !== id && objectType(x.type)?.draw === 'robot');
      if (r !== undefined) next.robotId = r ? r.id : null;
    }
    return next;
  });
}

/** Moves an object to `index` (clamped); the others keep their order. */
export function moveObjectTo(list: readonly ObjectEntry[], id: string, index: number): ObjectEntry[] {
  const from = list.findIndex((e) => e.id === id);
  if (from < 0) return [...list];
  const out = [...list];
  const [e] = out.splice(from, 1);
  const to = Math.max(0, Math.min(out.length, Math.round(index)));
  out.splice(to, 0, e);
  return out;
}

/** Moves an object up (-1) or down (+1) one place; at the end it stays. */
export function moveObject(list: readonly ObjectEntry[], id: string, delta: -1 | 1): ObjectEntry[] {
  const from = list.findIndex((e) => e.id === id);
  if (from < 0) return [...list];
  return moveObjectTo(list, id, from + delta);
}

/** Deletes an object; component sets that moved with it move with the main robot pose. */
export function removeObject(list: readonly ObjectEntry[], id: string): ObjectEntry[] {
  return list.filter((e) => e.id !== id).map((e) => (e.robotId === id ? { ...e, robotId: null } : e));
}

/** Empties the list. */
export function clearObjects(): ObjectEntry[] {
  return [];
}

// ------------------------------------------------------------------------------------------------ label ink

export type ObjectTheme = 'light' | 'dark';

/** The panel and text colors of the default themes (app/src/styles/brand.css --panel and --text; a test compares). */
export const OBJECT_LABEL_THEMES: Record<ObjectTheme, { bg: string; ink: string }> = {
  light: { bg: '#fdfbff', ink: '#1e1530' },
  dark: { bg: '#1f1832', ink: '#f5f1fb' },
};

/** WCAG AA for label text. */
export const OBJECT_LABEL_MIN_CONTRAST = 4.5;

export interface ObjectLabelInk {
  ink: string;
  ratio: number;
  ok: boolean;
}

/** The label ink of `color` on `bg`: the color moved toward the theme's text color until it reads at 4.5:1. */
export function objectLabelInk(color: string, bg: string, themeInk: string): ObjectLabelInk {
  const c = parseHex(color);
  const b = parseHex(bg);
  const k = parseHex(themeInk);
  if (!c || !b || !k) return { ink: themeInk, ratio: b && k ? contrast(k, b) : 1, ok: !!(b && k) && contrast(k, b) >= OBJECT_LABEL_MIN_CONTRAST };
  // the ratio of the color as written (#rrggbb), so a rounded channel can never read as passing when it does not
  let hex = toHex(untilContrast(c, b, k, OBJECT_LABEL_MIN_CONTRAST));
  for (let target = OBJECT_LABEL_MIN_CONTRAST + 0.05; contrast(parseHex(hex) as Rgb, b) < OBJECT_LABEL_MIN_CONTRAST && target < 21; target += 0.05) {
    hex = toHex(untilContrast(c, b, k, target));
  }
  const ink = parseHex(hex) as Rgb;
  const ratio = contrast(ink, b);
  return { ink: hex, ratio, ok: ratio >= OBJECT_LABEL_MIN_CONTRAST - 1e-9 };
}

/** The label ink of a color in the light and the dark theme. */
export function objectLabelInks(color: string): Record<ObjectTheme, ObjectLabelInk> {
  return {
    light: objectLabelInk(color, OBJECT_LABEL_THEMES.light.bg, OBJECT_LABEL_THEMES.light.ink),
    dark: objectLabelInk(color, OBJECT_LABEL_THEMES.dark.bg, OBJECT_LABEL_THEMES.dark.ink),
  };
}

// ------------------------------------------------------------------------------------------------ the store

export interface ObjectStoreState {
  objects: ObjectEntry[];
  /** Adds an object, or refuses it with the reason (nothing changes). */
  add(input: ObjectAddInput): ObjectAddResult;
  patch(id: string, patch: ObjectPatch): void;
  setVisible(id: string, visible: boolean): void;
  move(id: string, delta: -1 | 1): void;
  moveTo(id: string, index: number): void;
  remove(id: string): void;
  clear(): void;
  /** Replaces the list (checked like a saved one; the UI audit's made-up lists). */
  replace(list: unknown): void;
  /** Reads the list kept on this computer again. */
  reload(): void;
}

/** The list kept on this computer (checked). */
export function loadSavedObjects(): ObjectEntry[] {
  return objectsFromSaved(readJSON<unknown>(OBJECTS_STORAGE_KEY, null));
}

export const useObjectStore = create<ObjectStoreState>((set, get) => {
  const commit = (objects: ObjectEntry[]) => {
    if (objects.length === get().objects.length && objects.every((e, i) => e === get().objects[i])) return;
    set({ objects });
    writeJSON(OBJECTS_STORAGE_KEY, objectsToSaved(objects));
  };
  return {
    objects: loadSavedObjects(),
    add(input) {
      const r = addObject(get().objects, input);
      if (r.ok) commit(r.list);
      return r;
    },
    patch: (id, p) => commit(patchObject(get().objects, id, p)),
    setVisible: (id, visible) => commit(patchObject(get().objects, id, { visible })),
    move: (id, delta) => commit(moveObject(get().objects, id, delta)),
    moveTo: (id, index) => commit(moveObjectTo(get().objects, id, index)),
    remove: (id) => commit(removeObject(get().objects, id)),
    clear: () => commit(clearObjects()),
    replace: (list) => commit(objectsFromSaved(list)),
    reload: () => set({ objects: loadSavedObjects() }),
  };
});
