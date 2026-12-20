// Bindings I/O (CONTROLLERS-SPEC sections 3.4 and 6.6): JSON export and import of one profile, CSV (RFC 4180, UTF-8
// with a BOM for Excel), "Copy as Java" (Kinetic.controls), and the project copy controls.json (Q4): projectFileText,
// parseProjectFile, mergeProjectProfiles, and projectDiff.  Pure: node --test loads it.
import type { Binding, ControlMap, ControlProfile, ControlsProjectFile, ControlsSettings } from './types';
import { pickFileTag, stampFileTag, type FileTag } from '../../shared/fileTag.ts';
import { bindingKey, formatCombo } from './controlIds.ts';
import { controlName, type FamilyDef } from './families.ts';
import { mapBindings, normalizeProfile, normalizeRemoved } from './bindingsModel.ts';

export type ParseOutcome<T> = { ok: true; value: T; warnings: string[] } | { ok: false; error: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

function parseJson(text: string, what: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text.replace(/^\uFEFF/, '')) };
  } catch (e) {
    return { ok: false, error: `${what} is not valid JSON (${e instanceof Error ? e.message : String(e)}).` };
  }
}

// ------------------------------------------------------------------------------------------------ canonical shape

/** A binding with its keys in a fixed order (so files are byte-stable). */
function canonicalBinding(b: Binding): Binding {
  const out: Binding = { id: b.id, pad: b.pad, control: b.control } as Binding;
  if (b.with?.length) out.with = [...b.with];
  out.action = b.action;
  out.mode = b.mode;
  if (b.initOnly) out.initOnly = true;
  if (b.note) out.note = b.note;
  out.source = b.source;
  out.confirmed = b.confirmed;
  if (b.ref) {
    const r: NonNullable<Binding['ref']> = {};
    if (b.ref.topic !== undefined) r.topic = b.ref.topic;
    if (b.ref.tunableId !== undefined) r.tunableId = b.ref.tunableId;
    if (b.ref.file !== undefined) r.file = b.ref.file;
    if (b.ref.line !== undefined) r.line = b.ref.line;
    if (b.ref.snippet !== undefined) r.snippet = b.ref.snippet;
    if (Object.keys(r).length) out.ref = r;
  }
  return out;
}

function canonicalMap(m: ControlMap, keep: (b: Binding) => boolean): ControlMap {
  const pad = (k: 1 | 2) => ({ role: m.pads[k].role, family: m.pads[k].family, bindings: m.pads[k].bindings.filter(keep).map(canonicalBinding) });
  return { id: m.id, name: m.name, ...(m.opMode ? { opMode: m.opMode } : {}), pads: { 1: pad(1), 2: pad(2) }, updated: m.updated };
}

function canonicalProfile(p: ControlProfile, keep: (b: Binding) => boolean): ControlProfile {
  return {
    id: p.id,
    name: p.name,
    ...(p.robotName ? { robotName: p.robotName } : {}),
    maps: p.maps.map((m) => canonicalMap(m, keep)),
    updated: p.updated,
  };
}

const confirmedOnly = (b: Binding) => b.confirmed;

// ------------------------------------------------------------------------------------------------ JSON export and import

/** {"kinetic":"controls","version":1,"profile":…}: unconfirmed guesses left out unless includeUnconfirmed. */
export function profileJsonText(p: ControlProfile, o: { includeUnconfirmed?: boolean } = {}): string {
  const keep = o.includeUnconfirmed ? () => true : confirmedOnly;
  return `${JSON.stringify({ kinetic: 'controls', version: 1, profile: canonicalProfile(p, keep) }, null, 2)}\n`;
}

/** Validates an exported profile and gives every profile, map, and binding a new id.  Unknown controls are kept. */
export function parseProfileJson(text: string): ParseOutcome<ControlProfile> {
  const j = parseJson(text, 'The file');
  if (!j.ok) return j;
  const raw = j.value;
  if (!isObj(raw) || raw.kinetic !== 'controls') return { ok: false, error: 'This is not a Kinetic controls file.' };
  if (raw.version !== 1) return { ok: false, error: `Controls file version ${String(raw.version)} is not supported. Update Kinetic.` };
  // a controls.json (profiles[]) is accepted too: its first profile
  const src = isObj(raw.profile) ? raw.profile : Array.isArray(raw.profiles) ? raw.profiles[0] : undefined;
  const p = normalizeProfile(src, { keepIds: false });
  if (!p) return { ok: false, error: 'The file has no profile.' };
  const warnings: string[] = [];
  if (!p.maps.length) warnings.push('The profile has no maps.');
  return { ok: true, value: p, warnings };
}

/** The local profile with the same name (case-insensitive), the import's "merge or replace" question. */
export function findProfileByName(s: ControlsSettings, name: string): ControlProfile | null {
  const n = name.trim().toLowerCase();
  return s.profiles.find((p) => p.name.trim().toLowerCase() === n) ?? null;
}

/**
 * Adds an imported profile.  On a name collision: 'replace' swaps the content (keeping the local id), 'merge' (the
 * default) merges maps by OpMode and name, and inside a map the imported binding wins on the same pad, control, and
 * modifiers.  The result is made active.
 */
export function importProfile(s: ControlsSettings, imported: ControlProfile, mode: 'merge' | 'replace', now: number): ControlsSettings {
  const existing = findProfileByName(s, imported.name);
  if (!existing) return { ...s, profiles: [...s.profiles, { ...imported, updated: now }], activeProfileId: imported.id };
  let next: ControlProfile;
  if (mode === 'replace') {
    next = { ...imported, id: existing.id, updated: now };
  } else {
    const maps = existing.maps.map((m) => ({ ...m }));
    for (const im of imported.maps) {
      const i = maps.findIndex((m) => (m.opMode ?? '') === (im.opMode ?? '') && m.name === im.name);
      if (i < 0) {
        maps.push(im);
        continue;
      }
      const m = maps[i];
      const pad = (k: 1 | 2) => {
        const incoming = new Set(im.pads[k].bindings.map(bindingKey));
        return { ...m.pads[k], bindings: [...m.pads[k].bindings.filter((b) => !incoming.has(bindingKey(b))), ...im.pads[k].bindings] };
      };
      maps[i] = { ...m, pads: { 1: pad(1), 2: pad(2) }, updated: now };
    }
    next = { ...existing, maps, updated: now };
  }
  return { ...s, profiles: s.profiles.map((p) => (p.id === existing.id ? next : p)), activeProfileId: existing.id };
}

// ------------------------------------------------------------------------------------------------ CSV

export const CSV_HEADER = ['pad', 'role', 'control', 'physical', 'modifiers', 'action', 'mode', 'init_only', 'note', 'source', 'confirmed'];

/** RFC 4180: quote a field that holds a comma, a quote, CR, or LF (or starts or ends with a space); double the quotes. */
export function csvField(v: string | number | boolean): string {
  const s = String(v);
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** One map as CSV: UTF-8 with a BOM (Excel), CRLF line ends.  Physical names follow each pad's family. */
export function bindingsCsv(m: ControlMap, familyFor: (pad: 1 | 2) => FamilyDef, o: { includeUnconfirmed?: boolean } = {}): string {
  const rows: string[] = [CSV_HEADER.join(',')];
  for (const k of [1, 2] as const) {
    const fam = familyFor(k);
    for (const b of m.pads[k].bindings) {
      if (!b.confirmed && !o.includeUnconfirmed) continue;
      rows.push(
        [
          k,
          m.pads[k].role,
          b.control,
          controlName(fam, b.control),
          (b.with ?? []).join('+'),
          b.action,
          b.mode,
          b.initOnly ? 'yes' : 'no',
          b.note ?? '',
          b.source,
          b.confirmed ? 'yes' : 'no',
        ]
          .map(csvField)
          .join(','),
      );
    }
  }
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

// ------------------------------------------------------------------------------------------------ Copy as Java

/** A Java string literal: escapes \ and " (and line breaks and tabs); non-ASCII is kept (UTF-8 source). */
export function javaString(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`;
}

const JAVA_MODE: Record<string, string> = { press: '.press()', hold: '.hold()', toggle: '.toggle()', axis: '.axis()' };

/**
 * Kinetic.controls("Driver TeleOp")
 *     .driver("left_stick", "Drive").axis()
 *     .operator("dpad_left", "Red alliance").press().initOnly();
 */
export function copyAsJava(m: ControlMap, o: { includeUnconfirmed?: boolean } = {}): string {
  // a map for every OpMode (no opMode, "All TeleOps") is the robot's Default map, which the app shows for any OpMode
  const lines = [m.opMode ? `Kinetic.controls(${javaString(m.name)})` : 'Kinetic.controls()'];
  if (m.opMode && m.opMode !== m.name) lines.push(`    .opMode(${javaString(m.opMode)})`);
  for (const b of mapBindings(m)) {
    if (!b.confirmed && !o.includeUnconfirmed) continue;
    let line = `    .${b.pad === 1 ? 'driver' : 'operator'}(${javaString(formatCombo(b.control, b.with))}, ${javaString(b.action)})`;
    line += JAVA_MODE[b.mode] ?? `.mode(${javaString(b.mode)})`;
    if (b.initOnly) line += '.initOnly()';
    if (b.note) line += `.note(${javaString(b.note)})`;
    lines.push(line);
  }
  return `${lines.join('\n')};`;
}

// ------------------------------------------------------------------------------------------------ controls.json (Q4)

/**
 * The project file text: stable key order, 2-space indent, trailing newline, confirmed bindings only, and never
 * pinned or activeProfileId (they are per laptop).  removed: tombstones, written only when there are any.  tag: the
 * file's program and units tag (item 12 plan P19), written last and only when it is not the FTC default.
 */
export function projectFileText(s: Pick<ControlsSettings, 'profiles'>, removed?: Record<string, number>, tag?: Partial<FileTag> | null): string {
  const file: ControlsProjectFile = { kinetic: 'controls', version: 1, profiles: s.profiles.map((p) => canonicalProfile(p, confirmedOnly)) };
  const r = normalizeRemoved(removed);
  const keys = Object.keys(r).sort();
  if (keys.length) file.removed = Object.fromEntries(keys.map((k) => [k, r[k]]));
  return `${JSON.stringify(stampFileTag(file, tag), null, 2)}\n`;
}

/** Validates controls.json.  Ids are kept as they are (they must match across laptops); unknown controls are kept. */
export function parseProjectFile(text: string): ParseOutcome<ControlsProjectFile> {
  const j = parseJson(text, 'controls.json');
  if (!j.ok) return j;
  const raw = j.value;
  if (!isObj(raw) || raw.kinetic !== 'controls') return { ok: false, error: 'controls.json is not a Kinetic controls file.' };
  if (raw.version !== 1) return { ok: false, error: `controls.json version ${String(raw.version)} is not supported. Update Kinetic.` };
  if (!Array.isArray(raw.profiles)) return { ok: false, error: 'controls.json has no profiles list.' };
  const warnings: string[] = [];
  const profiles: ControlProfile[] = [];
  const ids = new Set<string>();
  raw.profiles.forEach((p, i) => {
    const n = normalizeProfile(p, { keepIds: true });
    if (!n) warnings.push(`Profile ${i + 1} has no id and was skipped.`);
    else if (ids.has(n.id)) warnings.push(`Profile "${n.name}" appears twice; the first copy is used.`);
    else {
      ids.add(n.id);
      profiles.push(n);
    }
  });
  const removed = normalizeRemoved(raw.removed);
  return { ok: true, value: { kinetic: 'controls', version: 1, profiles, ...(Object.keys(removed).length ? { removed } : {}), ...pickFileTag(raw) }, warnings };
}

/** The newest delete time per profile id from both sides. */
export function mergeTombstones(a: Record<string, number> | undefined, b: Record<string, number> | undefined): Record<string, number> {
  const out: Record<string, number> = { ...(a ?? {}) };
  for (const [k, v] of Object.entries(b ?? {})) out[k] = Math.max(out[k] ?? 0, v);
  return out;
}

/** The file's profile with this laptop's unconfirmed guesses re-attached by map id (they never go into the file). */
function withLocalGuesses(filePro: ControlProfile, local: ControlProfile): ControlProfile {
  const maps = filePro.maps.map((fm) => {
    const lm = local.maps.find((m) => m.id === fm.id);
    if (!lm) return fm;
    const pad = (k: 1 | 2) => {
      const ids = new Set(fm.pads[k].bindings.map((b) => b.id));
      const guesses = lm.pads[k].bindings.filter((b) => !b.confirmed && !ids.has(b.id));
      return guesses.length ? { ...fm.pads[k], bindings: [...fm.pads[k].bindings, ...guesses] } : fm.pads[k];
    };
    return { ...fm, pads: { 1: pad(1), 2: pad(2) } };
  });
  return { ...filePro, maps };
}

/**
 * Merges controls.json into the app settings copy (Q4, P16).  Per profile id the newer `updated` wins; a profile on
 * only one side is kept, unless a tombstone at least as new as its `updated` removes it; local unconfirmed bindings
 * survive when the file's profile wins.  pinned stays; activeProfileId stays unless its profile was removed.
 * changed: the names of the profiles added, replaced, or removed on this laptop (empty = nothing changed).
 */
export function mergeProjectProfiles(
  local: ControlsSettings,
  file: ControlsProjectFile,
  localRemoved: Record<string, number> = {},
): { settings: ControlsSettings; removed: Record<string, number>; changed: string[] } {
  const removed = mergeTombstones(localRemoved, file.removed);
  const fileById = new Map(file.profiles.map((p) => [p.id, p]));
  const profiles: ControlProfile[] = [];
  const changed: string[] = [];
  for (const lp of local.profiles) {
    const fp = fileById.get(lp.id);
    if (fp) {
      fileById.delete(lp.id);
      // a hand- or git-merged file can hold the profile and its tombstone: a delete newer than both copies wins
      const gone = removed[lp.id];
      if (gone !== undefined && gone >= Math.max(lp.updated, fp.updated)) {
        changed.push(lp.name);
        continue;
      }
      if (fp.updated > lp.updated) {
        profiles.push(withLocalGuesses(fp, lp));
        changed.push(fp.name);
      } else profiles.push(lp);
      continue;
    }
    const t = removed[lp.id];
    if (t !== undefined && t >= lp.updated) {
      changed.push(lp.name);
      continue;
    }
    profiles.push(lp);
  }
  for (const fp of fileById.values()) {
    const t = removed[fp.id];
    if (t !== undefined && t >= fp.updated) continue;
    profiles.push(fp);
    changed.push(fp.name);
  }
  const active = profiles.some((p) => p.id === local.activeProfileId) ? local.activeProfileId : (profiles[0]?.id ?? null);
  return {
    settings: { version: 1, profiles, activeProfileId: active, pinned: active ? local.pinned : false },
    removed,
    changed: [...new Set(changed)],
  };
}

/** What a save changes in the file, by profile name (the save dialog lists every add, change, and removal). */
export function projectDiff(before: ControlsProjectFile | null, after: ControlsProjectFile): { added: string[]; changed: string[]; removed: string[] } {
  const prev = new Map((before?.profiles ?? []).map((p) => [p.id, p]));
  const added: string[] = [];
  const changed: string[] = [];
  for (const p of after.profiles) {
    const old = prev.get(p.id);
    if (!old) added.push(p.name);
    else if (JSON.stringify(canonicalProfile(old, confirmedOnly)) !== JSON.stringify(canonicalProfile(p, confirmedOnly))) changed.push(p.name);
    prev.delete(p.id);
  }
  return { added, changed, removed: [...prev.values()].map((p) => p.name) };
}
