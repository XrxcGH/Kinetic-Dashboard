// Bindings data model (CONTROLLERS-SPEC section 3.4): the app setting `controls` (ControlsSettings), tolerant
// normalization (migration from absent to version 1), which profile and map are shown, and every edit as a pure
// function (settings in, settings out).  bindingsStore.ts holds the live copy and saves it; node --test checks this.
import type { BindMode, BindSource, Binding, ControlMap, ControlProfile, ControlsSettings, PadMap } from './types';
import { bindingKey, defaultModeFor, isControlId, parseCombo, type ControlId } from './controlIds.ts';
import { isFamilyVariant } from './families.ts';

/** App setting key (settings.json, shared by every window). */
export const CONTROLS_KEY = 'controls';
/** App setting key of this laptop's profile tombstones (profile id → delete time, ms); written to controls.json too. */
export const CONTROLS_REMOVED_KEY = 'controlsRemoved';
/** The map every profile starts with (opMode undefined). */
export const ALL_TELEOPS = 'All TeleOps';
export const DEFAULT_PROFILE_NAME = 'My robot';
export const DEFAULT_ROLES = { 1: 'Driver', 2: 'Operator' } as const;
/** The robot library's limits (KineticControls): action 80 characters, note 200. */
export const ACTION_MAX = 80;
export const NOTE_MAX = 200;
export const NAME_MAX = 60;

const MODES: readonly BindMode[] = ['press', 'hold', 'toggle', 'axis', 'other'];
const SOURCES: readonly BindSource[] = ['user', 'robot', 'tunable', 'scan'];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const time = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

let counter = 0;
/** A stable, unique-enough id ("b_lq3k9x2a7f"). */
export function newId(prefix: string): string {
  counter = (counter + 1) % 1296;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36).padStart(2, '0')}${Math.random().toString(36).slice(2, 7)}`;
}

export function emptySettings(): ControlsSettings {
  return { version: 1, profiles: [], activeProfileId: null, pinned: false };
}

// ------------------------------------------------------------------------------------------------ normalization

export interface NormalizeOptions {
  /** false: give every profile, map, and binding a new id (JSON import). */
  keepIds: boolean;
}

/** One binding, or null when it has no pad or control.  pad: the pad it is filed under (wins over its own field). */
export function normalizeBinding(raw: unknown, pad: 1 | 2, o: NormalizeOptions = { keepIds: true }): Binding | null {
  if (!isObj(raw)) return null;
  const combo = parseCombo(typeof raw.control === 'string' ? raw.control : '');
  if (!combo) return null;
  const withIds: ControlId[] = [...combo.with];
  if (Array.isArray(raw.with)) {
    for (const w of raw.with) {
      const p = parseCombo(typeof w === 'string' ? w : '');
      if (p && isControlId(p.control) && p.control !== combo.control && !withIds.includes(p.control)) withIds.push(p.control);
    }
  }
  const source = SOURCES.includes(raw.source as BindSource) ? (raw.source as BindSource) : 'user';
  const mode = MODES.includes(raw.mode as BindMode) ? (raw.mode as BindMode) : defaultModeFor(combo.control);
  const b: Binding = {
    id: o.keepIds && typeof raw.id === 'string' && raw.id ? raw.id : newId('b'),
    pad,
    control: combo.control,
    ...(withIds.length ? { with: withIds } : {}),
    action: str(raw.action, ACTION_MAX),
    mode,
    ...(raw.initOnly === true ? { initOnly: true } : {}),
    ...(str(raw.note, NOTE_MAX) ? { note: str(raw.note, NOTE_MAX) } : {}),
    source,
    confirmed: typeof raw.confirmed === 'boolean' ? raw.confirmed : source === 'user' || source === 'robot',
  };
  if (isObj(raw.ref)) {
    const r = raw.ref;
    const ref: NonNullable<Binding['ref']> = {};
    if (typeof r.topic === 'string') ref.topic = r.topic;
    if (typeof r.tunableId === 'string') ref.tunableId = r.tunableId;
    if (typeof r.file === 'string') ref.file = r.file;
    if (typeof r.line === 'number' && Number.isFinite(r.line)) ref.line = r.line;
    if (typeof r.snippet === 'string') ref.snippet = r.snippet.slice(0, 200);
    if (Object.keys(ref).length) b.ref = ref;
  }
  return b;
}

function normalizePad(raw: unknown, pad: 1 | 2, o: NormalizeOptions): PadMap {
  const r = isObj(raw) ? raw : {};
  const bindings = (Array.isArray(r.bindings) ? r.bindings : []).map((b) => normalizeBinding(b, pad, o)).filter((b): b is Binding => !!b);
  const seen = new Set<string>();
  const unique = bindings.filter((b) => (seen.has(b.id) ? false : (seen.add(b.id), true)));
  return {
    role: str(r.role, NAME_MAX) || DEFAULT_ROLES[pad],
    family: isFamilyVariant(r.family) ? r.family : 'auto',
    bindings: unique,
  };
}

export function normalizeMap(raw: unknown, o: NormalizeOptions = { keepIds: true }): ControlMap | null {
  if (!isObj(raw)) return null;
  const pads = isObj(raw.pads) ? raw.pads : {};
  const opMode = str(raw.opMode, 120);
  return {
    id: o.keepIds && typeof raw.id === 'string' && raw.id ? raw.id : newId('m'),
    name: str(raw.name, 120) || opMode || ALL_TELEOPS,
    ...(opMode ? { opMode } : {}),
    pads: { 1: normalizePad(pads[1] ?? pads['1'], 1, o), 2: normalizePad(pads[2] ?? pads['2'], 2, o) },
    updated: time(raw.updated),
  };
}

export function normalizeProfile(raw: unknown, o: NormalizeOptions = { keepIds: true }): ControlProfile | null {
  if (!isObj(raw)) return null;
  if (o.keepIds && (typeof raw.id !== 'string' || !raw.id)) return null;
  const maps = (Array.isArray(raw.maps) ? raw.maps : []).map((m) => normalizeMap(m, o)).filter((m): m is ControlMap => !!m);
  const robotName = str(raw.robotName, 120);
  return {
    id: o.keepIds ? (raw.id as string) : newId('p'),
    name: str(raw.name, NAME_MAX) || DEFAULT_PROFILE_NAME,
    ...(robotName ? { robotName } : {}),
    maps,
    updated: time(raw.updated),
  };
}

/** The app setting as stored (absent, an older shape, or damaged) → a valid version 1 ControlsSettings. */
export function migrateControls(raw: unknown): ControlsSettings {
  if (!isObj(raw)) return emptySettings();
  const profiles: ControlProfile[] = [];
  const ids = new Set<string>();
  for (const p of Array.isArray(raw.profiles) ? raw.profiles : []) {
    const n = normalizeProfile(p);
    if (n && !ids.has(n.id)) {
      ids.add(n.id);
      profiles.push(n);
    }
  }
  const active = typeof raw.activeProfileId === 'string' && ids.has(raw.activeProfileId) ? raw.activeProfileId : null;
  return { version: 1, profiles, activeProfileId: active, pinned: raw.pinned === true };
}

/** Tombstones: profile id → delete time (ms). */
export function normalizeRemoved(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObj(raw)) return out;
  for (const [k, v] of Object.entries(raw)) if (k && time(v) > 0) out[k] = time(v);
  return out;
}

// ------------------------------------------------------------------------------------------------ which profile and map

/** Section 3.4: pinned → the active profile; else the one for this robot's name; else the active one; else none. */
export function chooseProfile(s: ControlsSettings, robotName?: string | null): ControlProfile | null {
  const active = s.profiles.find((p) => p.id === s.activeProfileId) ?? null;
  if (s.pinned && active) return active;
  const name = (robotName ?? '').trim();
  if (name) {
    const forRobot = s.profiles.find((p) => p.robotName === name);
    if (forRobot) return forRobot;
  }
  return active ?? null;
}

/** The map chosen in the OpMode picker; else the one for the active OpMode; else "All TeleOps"; else the first. */
export function chooseMap(p: ControlProfile | null, chosenMapId?: string | null, activeOpMode?: string | null): ControlMap | null {
  if (!p) return null;
  if (chosenMapId) {
    const m = p.maps.find((x) => x.id === chosenMapId);
    if (m) return m;
  }
  if (activeOpMode) {
    const m = p.maps.find((x) => x.opMode === activeOpMode);
    if (m) return m;
  }
  return p.maps.find((x) => !x.opMode) ?? p.maps[0] ?? null;
}

export function newMap(now: number, opMode?: string): ControlMap {
  return {
    id: newId('m'),
    name: opMode || ALL_TELEOPS,
    ...(opMode ? { opMode } : {}),
    pads: { 1: { role: DEFAULT_ROLES[1], family: 'auto', bindings: [] }, 2: { role: DEFAULT_ROLES[2], family: 'auto', bindings: [] } },
    updated: now,
  };
}

export function newProfile(name: string, now: number, robotName?: string): ControlProfile {
  const n = name.trim().slice(0, NAME_MAX) || DEFAULT_PROFILE_NAME;
  return { id: newId('p'), name: n, ...(robotName ? { robotName } : {}), maps: [newMap(now)], updated: now };
}

/** The shown profile, created ("My robot", or the robot's name) on the first edit and made active. */
export function ensureProfile(s: ControlsSettings, robotName: string | null | undefined, now: number): { settings: ControlsSettings; profile: ControlProfile } {
  const found = chooseProfile(s, robotName);
  if (found) return { settings: s, profile: found };
  const name = (robotName ?? '').trim();
  const p = newProfile(name || DEFAULT_PROFILE_NAME, now, name || undefined);
  return { settings: { ...s, profiles: [...s.profiles, p], activeProfileId: p.id }, profile: p };
}

// ------------------------------------------------------------------------------------------------ edits

function touchProfile(s: ControlsSettings, profileId: string, now: number, fn: (p: ControlProfile) => ControlProfile): ControlsSettings {
  return { ...s, profiles: s.profiles.map((p) => (p.id === profileId ? { ...fn(p), updated: now } : p)) };
}

function touchMap(s: ControlsSettings, profileId: string, mapId: string, now: number, fn: (m: ControlMap) => ControlMap): ControlsSettings {
  return touchProfile(s, profileId, now, (p) => ({ ...p, maps: p.maps.map((m) => (m.id === mapId ? { ...fn(m), updated: now } : m)) }));
}

export function findMap(s: ControlsSettings, profileId: string, mapId: string): ControlMap | null {
  return s.profiles.find((p) => p.id === profileId)?.maps.find((m) => m.id === mapId) ?? null;
}

/** A map for an OpMode ("Add map for <active OpMode>"); returns the existing one when there is one. */
export function addMapForOpMode(s: ControlsSettings, profileId: string, opMode: string, now: number): { settings: ControlsSettings; map: ControlMap } {
  const p = s.profiles.find((x) => x.id === profileId);
  const existing = p?.maps.find((m) => m.opMode === opMode);
  if (!p || existing) return { settings: s, map: existing ?? newMap(now, opMode) };
  const map = newMap(now, opMode);
  return { settings: touchProfile(s, profileId, now, (x) => ({ ...x, maps: [...x.maps, map] })), map };
}

/** The binding as the user saved it: source user and confirmed (section 6.1).  Replaces the same id or adds it. */
export function userEdit(b: Binding): Binding {
  return { ...b, source: 'user', confirmed: true };
}

/** Adds or replaces (by id) a binding on its pad.  The binding's pad decides where it goes. */
export function upsertBinding(s: ControlsSettings, profileId: string, mapId: string, b: Binding, now: number): ControlsSettings {
  return touchMap(s, profileId, mapId, now, (m) => {
    const pads = { 1: { ...m.pads[1] }, 2: { ...m.pads[2] } };
    // remove it from either pad first (an edit may move it to the other pad)
    for (const k of [1, 2] as const) pads[k].bindings = pads[k].bindings.filter((x) => x.id !== b.id);
    const target = m.pads[b.pad].bindings.findIndex((x) => x.id === b.id);
    const list = pads[b.pad].bindings.slice();
    if (target >= 0) list.splice(target, 0, b);
    else list.push(b);
    pads[b.pad].bindings = list;
    return { ...m, pads };
  });
}

/** Removes a binding; returns it and where it was, for "Binding deleted · Undo". */
export function deleteBinding(
  s: ControlsSettings,
  profileId: string,
  mapId: string,
  bindingId: string,
  now: number,
): { settings: ControlsSettings; removed: { binding: Binding; index: number } | null } {
  const m = findMap(s, profileId, mapId);
  if (!m) return { settings: s, removed: null };
  for (const k of [1, 2] as const) {
    const index = m.pads[k].bindings.findIndex((b) => b.id === bindingId);
    if (index >= 0) {
      const binding = m.pads[k].bindings[index];
      const settings = touchMap(s, profileId, mapId, now, (x) => ({
        ...x,
        pads: { ...x.pads, [k]: { ...x.pads[k], bindings: x.pads[k].bindings.filter((b) => b.id !== bindingId) } },
      }));
      return { settings, removed: { binding, index } };
    }
  }
  return { settings: s, removed: null };
}

/** Puts a deleted binding back where it was (Undo). */
export function restoreBinding(s: ControlsSettings, profileId: string, mapId: string, removed: { binding: Binding; index: number }, now: number): ControlsSettings {
  return touchMap(s, profileId, mapId, now, (m) => {
    const k = removed.binding.pad;
    if (m.pads[k].bindings.some((b) => b.id === removed.binding.id)) return m;
    const list = m.pads[k].bindings.slice();
    list.splice(Math.min(removed.index, list.length), 0, removed.binding);
    return { ...m, pads: { ...m.pads, [k]: { ...m.pads[k], bindings: list } } };
  });
}

/** Confirms a guess (tunable or scan) as it is. */
export function confirmBinding(s: ControlsSettings, profileId: string, mapId: string, bindingId: string, now: number): ControlsSettings {
  return touchMap(s, profileId, mapId, now, (m) => ({
    ...m,
    pads: {
      1: { ...m.pads[1], bindings: m.pads[1].bindings.map((b) => (b.id === bindingId ? { ...b, confirmed: true } : b)) },
      2: { ...m.pads[2], bindings: m.pads[2].bindings.map((b) => (b.id === bindingId ? { ...b, confirmed: true } : b)) },
    },
  }));
}

/** The role text ("Driver") or the family choice of one pad. */
export function updatePad(s: ControlsSettings, profileId: string, mapId: string, pad: 1 | 2, patch: Partial<Pick<PadMap, 'role' | 'family'>>, now: number): ControlsSettings {
  return touchMap(s, profileId, mapId, now, (m) => {
    const next = { ...m.pads[pad] };
    if (patch.role !== undefined) next.role = patch.role.trim().slice(0, NAME_MAX) || DEFAULT_ROLES[pad];
    if (patch.family !== undefined) next.family = patch.family === 'auto' || isFamilyVariant(patch.family) ? patch.family : 'auto';
    return { ...m, pads: { ...m.pads, [pad]: next } };
  });
}

export function addProfile(s: ControlsSettings, p: ControlProfile): ControlsSettings {
  return { ...s, profiles: [...s.profiles, p], activeProfileId: p.id };
}

export function renameProfile(s: ControlsSettings, profileId: string, name: string, now: number): ControlsSettings {
  const n = name.trim().slice(0, NAME_MAX);
  if (!n) return s;
  return touchProfile(s, profileId, now, (p) => ({ ...p, name: n }));
}

/** "Use this profile for this robot": robotName = the connected robot's name (or none). */
export function setProfileRobot(s: ControlsSettings, profileId: string, robotName: string | null, now: number): ControlsSettings {
  return touchProfile(s, profileId, now, (p) => {
    const next: ControlProfile = { ...p };
    if (robotName) next.robotName = robotName;
    else delete next.robotName;
    return next;
  });
}

/** A copy with new ids, "<name> copy", made active. */
export function duplicateProfile(s: ControlsSettings, profileId: string, now: number): ControlsSettings {
  const src = s.profiles.find((p) => p.id === profileId);
  if (!src) return s;
  const copy = normalizeProfile({ ...src, name: `${src.name} copy`.slice(0, NAME_MAX), updated: now }, { keepIds: false });
  if (!copy) return s;
  delete copy.robotName;
  return addProfile(s, { ...copy, updated: now });
}

/** Deletes a profile and records its tombstone (so a teammate's older copy in controls.json does not bring it back). */
export function deleteProfile(
  s: ControlsSettings,
  removed: Record<string, number>,
  profileId: string,
  now: number,
): { settings: ControlsSettings; removed: Record<string, number> } {
  if (!s.profiles.some((p) => p.id === profileId)) return { settings: s, removed };
  const profiles = s.profiles.filter((p) => p.id !== profileId);
  const activeProfileId = s.activeProfileId === profileId ? (profiles[0]?.id ?? null) : s.activeProfileId;
  return { settings: { ...s, profiles, activeProfileId, pinned: activeProfileId ? s.pinned : false }, removed: { ...removed, [profileId]: now } };
}

export function setActiveProfile(s: ControlsSettings, profileId: string): ControlsSettings {
  return s.profiles.some((p) => p.id === profileId) ? { ...s, activeProfileId: profileId } : s;
}

export function setPinned(s: ControlsSettings, pinned: boolean): ControlsSettings {
  return { ...s, pinned };
}

/** Every binding of a map, pad 1 first. */
export function mapBindings(m: ControlMap | null | undefined): Binding[] {
  return m ? [...m.pads[1].bindings, ...m.pads[2].bindings] : [];
}

/** Is a binding with the same pad, control, and modifiers already in the map (other than `exceptId`)? */
export function hasBindingKey(m: ControlMap, b: Pick<Binding, 'pad' | 'control' | 'with'>, exceptId?: string): boolean {
  const k = bindingKey(b);
  return mapBindings(m).some((x) => x.id !== exceptId && bindingKey(x) === k);
}
