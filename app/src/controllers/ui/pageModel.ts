// Pure helpers of the Controllers page (CONTROLLERS-SPEC sections 4.1, 5.1, 6.1 to 6.4): the remembered page state
// (`kinetic.controllers.ui`), which source is shown, which laptop pad is shown as gamepad 1 and 2, where an edit lands
// (the shown profile and map, created on the first edit), scan hits as unconfirmed bindings, and the table's source
// badge.  No React and no DOM, so node --test loads it (tests/controllers/pageModel.test.mjs).
import type { ControlScanHit } from '@shared/ipc';
import type { Binding, ControlMap, ControlsSettings } from '../types';
import type { ViewRow } from '../importRobot.ts';
import { ACTION_MAX, NOTE_MAX, chooseMap, ensureProfile, hasBindingKey, newId, newMap } from '../bindingsModel.ts';
import { bindingKey, isControlId, normalizeControl, parseCombo, type ControlId } from '../controlIds.ts';
import { DEADZONE_LAPTOP, DEADZONE_ROBOT } from '../checks.ts';

export const UI_KEY = 'kinetic.controllers.ui';

export type PadSourceName = 'laptop' | 'robot';

/** What the page remembers on this laptop (localStorage, every access wrapped by the caller). */
export interface ControllersUi {
  /** The user's explicit choice; it always wins.  Absent = the default (section 4.1). */
  source?: PadSourceName;
  /** "Announce presses" (off by default). */
  announce: boolean;
  /** The laptop pad index shown as gamepad 1 and 2 (null = the default: the first two connected pads). */
  laptop: { 1: number | null; 2: number | null };
  /** Deadzone per source, as the drift check last applied it. */
  deadzone: { laptop: number; robot: number };
}

export function defaultUi(): ControllersUi {
  return { announce: false, laptop: { 1: null, 2: null }, deadzone: { laptop: DEADZONE_LAPTOP, robot: DEADZONE_ROBOT } };
}

const dz = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 0.5 ? Math.round(v * 100) / 100 : fallback);
const idx = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 16 ? v : null);

/** Whatever was stored (absent, an older shape, or damaged) → a valid ControllersUi. */
export function normalizeUi(raw: unknown): ControllersUi {
  const d = defaultUi();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return d;
  const r = raw as Record<string, unknown>;
  const lap = (r.laptop && typeof r.laptop === 'object' ? r.laptop : {}) as Record<string, unknown>;
  const z = (r.deadzone && typeof r.deadzone === 'object' ? r.deadzone : {}) as Record<string, unknown>;
  return {
    ...(r.source === 'laptop' || r.source === 'robot' ? { source: r.source } : {}),
    announce: r.announce === true,
    laptop: { 1: idx(lap[1] ?? lap['1']), 2: idx(lap[2] ?? lap['2']) },
    deadzone: { laptop: dz(z.laptop, d.deadzone.laptop), robot: dz(z.robot, d.deadzone.robot) },
  };
}

/** Section 4.1: the saved choice always wins; otherwise Robot when connected and the robot reports gamepads. */
export function shownSource(saved: PadSourceName | undefined, connected: boolean, gamepadFeature: boolean): PadSourceName {
  if (saved) return saved;
  return connected && gamepadFeature ? 'robot' : 'laptop';
}

/**
 * Which laptop pad is shown in each slot: the user's pick when that pad is connected, otherwise the first connected
 * pads not already shown (so two pads default to gamepad 1 and 2).  null = no pad for that slot.
 */
export function laptopSlots(connected: readonly number[], picks: { 1: number | null; 2: number | null }): { 1: number | null; 2: number | null } {
  const has = (i: number | null): i is number => i != null && connected.includes(i);
  const one = has(picks[1]) ? picks[1] : null;
  const two = has(picks[2]) && picks[2] !== one ? picks[2] : null;
  const free = connected.filter((i) => i !== one && i !== two);
  const s1 = one ?? free.shift() ?? null;
  const s2 = two ?? free.filter((i) => i !== s1).shift() ?? null;
  return { 1: s1, 2: s2 };
}

// ------------------------------------------------------------------------------------------------ where edits land

/**
 * The profile and map an edit goes to: the shown profile (created as "My robot", or the robot's name, on the first
 * edit) and the given map, else the map for the running OpMode, else "All TeleOps" (added when the profile has none).
 */
export function editTarget(
  s: ControlsSettings,
  robotName: string | null,
  activeOpMode: string | null,
  mapId: string | null,
  now: number,
): { settings: ControlsSettings; profileId: string; map: ControlMap } {
  const e = ensureProfile(s, robotName, now);
  let settings = e.settings;
  let profile = e.profile;
  let map = (mapId && profile.maps.find((m) => m.id === mapId)) || chooseMap(profile, null, activeOpMode);
  if (!map) {
    map = newMap(now);
    const withMap = { ...profile, maps: [...profile.maps, map], updated: now };
    settings = { ...settings, profiles: settings.profiles.map((p) => (p.id === profile.id ? withMap : p)) };
    profile = withMap;
  }
  return { settings, profileId: profile.id, map };
}

/** Puts a changed map back into its profile. */
export function replaceMap(s: ControlsSettings, profileId: string, map: ControlMap, now: number): ControlsSettings {
  return {
    ...s,
    profiles: s.profiles.map((p) => (p.id === profileId ? { ...p, maps: p.maps.map((m) => (m.id === map.id ? map : m)), updated: now } : p)),
  };
}

// ------------------------------------------------------------------------------------------------ source scan

/** One scan hit as an unconfirmed guess (source scan).  A hit without a known pad goes to gamepad 1 with a note. */
export function scanHitBinding(hit: ControlScanHit): Binding | null {
  const combo = parseCombo(hit.control);
  if (!combo) return null;
  const withIds: ControlId[] = [...combo.with];
  for (const w of hit.with ?? []) {
    const m = normalizeControl(w);
    if (m && isControlId(m) && m !== combo.control && !withIds.includes(m)) withIds.push(m);
  }
  const action = (hit.action || '').replace(/\s+/g, ' ').trim().slice(0, ACTION_MAX);
  const note = hit.pad == null ? 'Gamepad not known. Check it.' : '';
  return {
    id: newId('b'),
    pad: hit.pad ?? 1,
    control: combo.control,
    ...(withIds.length ? { with: withIds } : {}),
    action: action || `Code: ${hit.snippet}`.slice(0, ACTION_MAX),
    mode: hit.mode,
    ...(note ? { note: note.slice(0, NOTE_MAX) } : {}),
    source: 'scan',
    confirmed: false,
    ref: { file: hit.file, line: hit.line, snippet: hit.snippet.slice(0, 200) },
  };
}

/** Hits grouped by OpMode, the preferred OpMode first, then by name. */
export function scanGroups(hits: readonly ControlScanHit[], preferred?: string | null): { opMode: string; hits: ControlScanHit[] }[] {
  const by = new Map<string, ControlScanHit[]>();
  for (const h of hits) {
    const k = h.opMode || 'Unknown OpMode';
    const list = by.get(k);
    if (list) list.push(h);
    else by.set(k, [h]);
  }
  return [...by.entries()]
    .map(([opMode, list]) => ({ opMode, hits: list }))
    .sort((a, b) => (a.opMode === preferred ? -1 : b.opMode === preferred ? 1 : a.opMode.localeCompare(b.opMode)));
}

/**
 * Adds hits to a map as guesses.  A hit is skipped when the map already has a binding for the same pad, control, and
 * modifiers (the user's labels and earlier guesses are never replaced), or when two hits land on the same slot.
 */
export function importScanHits(map: ControlMap, hits: readonly ControlScanHit[], now: number): { map: ControlMap; added: number; skipped: number } {
  const pads = { 1: { ...map.pads[1], bindings: map.pads[1].bindings.slice() }, 2: { ...map.pads[2], bindings: map.pads[2].bindings.slice() } };
  const seen = new Set<string>();
  let added = 0;
  let skipped = 0;
  for (const h of hits) {
    const b = scanHitBinding(h);
    if (!b) {
      skipped++;
      continue;
    }
    const k = bindingKey(b);
    if (seen.has(k) || hasBindingKey({ ...map, pads }, b)) {
      skipped++;
      continue;
    }
    seen.add(k);
    pads[b.pad].bindings.push(b);
    added++;
  }
  return { map: added ? { ...map, pads, updated: now } : map, added, skipped };
}

// ------------------------------------------------------------------------------------------------ table badges

export interface SourceBadge {
  text: string;
  tone: 'ok' | 'info' | 'warn' | 'off';
  /** The longer explanation (tooltip and screen-reader text). */
  detail?: string;
}

/** The source badge of a table row. */
export function sourceBadge(row: ViewRow): SourceBadge {
  const b = row.binding;
  if (row.origin === 'robot') return { text: 'From robot', tone: 'info', detail: 'Declared by the robot code (Kinetic.controls); edit it to keep your own copy.' };
  if (!b.confirmed) {
    if (b.source === 'tunable') return { text: 'Unconfirmed guess', tone: 'warn', detail: 'From a tunable. The gamepad is not known, so check it.' };
    const where = b.ref?.file ? ` (${b.ref.file.split(/[\\/]/).pop()}${b.ref.line ? `:${b.ref.line}` : ''})` : '';
    return { text: 'Unconfirmed guess', tone: 'warn', detail: `Found in your code${where}; check it.` };
  }
  if (b.source === 'robot') return { text: 'Copied from robot', tone: 'off' };
  return { text: 'Yours', tone: 'ok' };
}

/** "1 guess", "3 unconfirmed guesses". */
export function guessText(n: number, prefix = ''): string {
  return `${n} ${prefix}${n === 1 ? 'guess' : 'guesses'}`;
}
