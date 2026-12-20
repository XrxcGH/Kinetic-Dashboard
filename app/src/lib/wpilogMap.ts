// Kinetic topics and recordings to WPILOG entries and back (INTEROP-SPEC §6.6, item 10 S15). The byte format is in
// lib/wpilog.ts; this file decides what goes in it.
//
//   - Entry name = "/" + topic name ("Shooter/Velocity" -> "/Shooter/Velocity"). Importing strips one leading "/";
//     a name without one (another tool's, such as "DS:enabled") is kept as the topic name.
//   - Types: numbers -> double, booleans -> boolean, text -> string, numeric arrays -> double[], text arrays ->
//     string[], boolean arrays -> boolean[], and json topics (field overlays, routes) -> json.  Program-agnostic (plan
//     item 12 P8): NT4 topics keep their type (int -> int64, float -> float, their arrays, and raw, msgpack, protobuf,
//     and struct topics as their bytes, under their own type name).
//   - Poses (kind "pose") -> double[] [x, y, θ], in meters and radians by default (option: inches). A pose is read in
//     its topic's units: meters when meta.units is "m", else inches (Kinetic's FTC poses); the fourth pose element
//     (AprilTags in view) is not exported.
//   - Metadata: a JSON object {"source":"kinetic", ...} with the topic's kind, role, group, units, and frame (pose, path,
//     field, and route topics; any frame name), the keys that are set. A pose's units are "m" or "in", whichever the
//     export used.
//   - Recording marks (PRACTICE-MATCH-SPEC §4.9, ParsedRecording.marks) -> one string entry "Kinetic/Marks" (no leading
//     "/", so no topic can collide with it), one record per mark at its time. Each record is the mark as JSON, the
//     recording file's mark object: {"kind", "label", "data"?}. Imported back as marks; a record that is plain text
//     (another tool's) becomes a note.
//
// Timestamps: microseconds from the earliest time in the recording (its first message, mark, or loop-rate sample).
// Pure TypeScript (type-only imports from the app; runtime imports with the .ts suffix), so node --test runs it.
import type { TopicInfo, TopicKind, TopicType, TopicValue } from '@shared/protocol';
import type { ReplayEntry } from '../robot/store';
import { toMark, type Mark, type RecordingMark } from '../robot/events.ts';
import { isWpilogBytesType, parseWpilogMetadata, WpilogWriter, type WpilogAnyWriteType, type WpilogFile, type WpilogValue } from './wpilog.ts';

/** The one entry that holds a recording's marks. */
export const WPILOG_MARKS_ENTRY = 'Kinetic/Marks';

/** The metadata `source` Kinetic writes, so an import knows which conventions (pose units) apply. */
export const WPILOG_SOURCE = 'kinetic';

/** Meters per inch (exact). */
export const METERS_PER_INCH = 0.0254;

export type PoseUnits = 'm' | 'in';

/** The entry name of a topic: "/" + the topic name. */
export function entryName(topic: string): string {
  return '/' + topic;
}

/** The topic name of an entry: the name without one leading "/". */
export function topicName(entry: string): string {
  return entry.startsWith('/') ? entry.slice(1) : entry;
}

/** The WPILOG type of a topic type that is not the same name in WPILOG (NT4's int and float). */
const ENTRY_TYPE_RENAMED: Readonly<Record<string, WpilogAnyWriteType>> = {
  int: 'int64',
  'int[]': 'int64[]',
  float: 'float',
  'float[]': 'float[]',
};

/** Kinetic's topic types, written under the same name. */
const SAME_NAME: ReadonlySet<string> = new Set(['double', 'boolean', 'string', 'double[]', 'string[]', 'boolean[]', 'json']);

/**
 * The WPILOG type of a topic type: Kinetic's types share names; NT4's int and float become int64 and float; raw,
 * msgpack, protobuf, and struct types keep their name (bytes).  null for a type with no WPILOG equivalent.
 */
export function entryTypeOf(type: TopicType | string): WpilogAnyWriteType | null {
  if (SAME_NAME.has(type)) return type as WpilogAnyWriteType;
  return ENTRY_TYPE_RENAMED[type] ?? (isWpilogBytesType(type) ? type : null);
}

/** The WPILOG type for a value seen before (or without) its topic's announcement. */
function typeOfValue(v: unknown): WpilogAnyWriteType | null {
  if (v instanceof Uint8Array) return 'raw';
  if (typeof v === 'number') return 'double';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'string') return 'string';
  if (Array.isArray(v)) {
    if (v.every((x) => typeof x === 'number')) return 'double[]';
    if (v.every((x) => typeof x === 'string')) return 'string[]';
    if (v.every((x) => typeof x === 'boolean')) return 'boolean[]';
    return null;
  }
  if (v && typeof v === 'object') return 'json';
  return null;
}

/** Topic kinds whose meta.frame is exported. */
const FRAMED: ReadonlySet<TopicKind> = new Set<TopicKind>(['pose', 'path', 'field', 'route']);

/** The entry metadata of a topic (keys only when set). */
export function topicMetadata(t: TopicInfo | undefined, poseUnits: PoseUnits = 'm'): Record<string, unknown> {
  const md: Record<string, unknown> = { source: WPILOG_SOURCE };
  if (!t) return md;
  const meta = (t.meta ?? {}) as Record<string, unknown>;
  if (t.kind && t.kind !== 'value') md.kind = t.kind;
  if (typeof meta.role === 'string') md.role = meta.role;
  if (typeof meta.group === 'string') md.group = meta.group;
  if (t.kind === 'pose') md.units = poseUnits;
  else if (typeof meta.units === 'string') md.units = meta.units;
  if (t.kind && FRAMED.has(t.kind) && typeof meta.frame === 'string' && meta.frame) md.frame = meta.frame;
  return md;
}

/** The units a pose topic's values are in: meters when its meta.units says "m", else inches (Kinetic's FTC poses). */
export function poseSourceUnits(t: TopicInfo | undefined): PoseUnits {
  return (t?.meta as Record<string, unknown> | undefined)?.units === 'm' ? 'm' : 'in';
}

/**
 * A pose value [x, y, heading, tags?] (in `from` units, inches by default, and radians) as the exported [x, y, θ] in
 * `units`; null when not a pose.
 */
export function poseToEntry(v: unknown, units: PoseUnits = 'm', from: PoseUnits = 'in'): number[] | null {
  if (!Array.isArray(v) || v.length < 3 || !v.slice(0, 3).every((x) => typeof x === 'number')) return null;
  const k = units === from ? 1 : units === 'm' ? METERS_PER_INCH : 1 / METERS_PER_INCH;
  return [v[0] * k, v[1] * k, v[2]];
}

/** An exported pose [x, y, θ] back to Kinetic's [x, y, heading] in inches; null when not a pose. */
export function poseFromEntry(v: unknown, units: PoseUnits = 'm'): number[] | null {
  if (!Array.isArray(v) || v.length < 3 || !v.slice(0, 3).every((x) => typeof x === 'number')) return null;
  const k = units === 'm' ? METERS_PER_INCH : 1;
  return [v[0] / k, v[1] / k, v[2]];
}

/** One mark as the text of a Kinetic/Marks record: the recording file's mark object as JSON. */
export function markToText(m: Mark): string {
  return JSON.stringify(m.data === undefined ? { kind: m.kind, label: m.label } : { kind: m.kind, label: m.label, data: m.data });
}

/**
 * A Kinetic/Marks record back to a mark. JSON of a known kind gives that mark; plain text gives a note with the text as
 * its label; JSON of a kind this version does not know (a newer Kinetic's), or anything else, gives null (skipped).
 */
export function markFromText(text: string): Mark | null {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return text ? { kind: 'note', label: text } : null;
  }
  return toMark(o);
}

// ------------------------------------------------------------------------------------------------ export

export interface WpilogExportOptions {
  /** Pose position units: meters (the default, what AdvantageScope expects) or inches. */
  poseUnits?: PoseUnits;
  /** The file's extra header text. Default "Kinetic". */
  extraHeader?: string;
}

/** What an export wrote and what it left out. */
export interface WpilogExportResult {
  bytes: Uint8Array;
  /** The recording time (`lt`, ms) that is timestamp 0 in the file. */
  baseLt: number;
  /** Entry names written, in file order (topics first, then Kinetic/Marks when there are marks). */
  entries: string[];
  /** Topics not exported, with the reason in plain words. */
  skipped: { name: string; reason: string }[];
  /** Values that did not fit their topic's type (for example text arriving on a number topic), left out. */
  skippedValues: number;
  /** Data records written (marks included). */
  records: number;
}

interface PendingRecord {
  ms: number;
  id: number;
  value: unknown;
}

/**
 * A recording (its messages and marks) as a WPILOG file. Every announced topic becomes an entry, plus any topic that
 * only sent values (typed from its first value); each value becomes a record, loop-rate samples (`h`) one record each,
 * timed like the Recording viewer's plot (`extractSeries`). Records are written in time order.
 */
export function recordingToWpilog(
  rec: { entries: readonly ReplayEntry[]; marks?: readonly RecordingMark[] },
  opts: WpilogExportOptions = {},
): WpilogExportResult {
  const poseUnits = opts.poseUnits ?? 'm';
  const info = new Map<string, TopicInfo>();
  const order: string[] = [];
  const seen = new Set<string>();
  const see = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    order.push(name);
  };
  // Pass 1: topic information (the first announcement of each name wins) and first-seen order.
  for (const { m } of rec.entries) {
    if (m.t === 'topics' || m.t === 'announce') {
      for (const t of m.topics) {
        if (!t || typeof t.name !== 'string') continue;
        see(t.name);
        if (!info.has(t.name)) info.set(t.name, t);
      }
    } else if (m.t === 'values') {
      for (const name of Object.keys(m.v ?? {})) see(name);
      for (const name of Object.keys(m.h ?? {})) see(name);
    }
  }
  const firstValue = new Map<string, unknown>();
  for (const { m } of rec.entries) {
    if (m.t !== 'values') continue;
    for (const [name, v] of Object.entries(m.v ?? {})) if (!firstValue.has(name)) firstValue.set(name, v);
  }

  const writer = new WpilogWriter(opts.extraHeader ?? 'Kinetic');
  const ids = new Map<string, { id: number; type: WpilogAnyWriteType; pose: boolean; from: PoseUnits }>();
  const entries: string[] = [];
  const skipped: { name: string; reason: string }[] = [];
  for (const name of order) {
    const t = info.get(name);
    const type = t ? entryTypeOf(t.type) : typeOfValue(firstValue.get(name));
    if (!type) {
      skipped.push({ name, reason: t ? `its type ${String(t.type)} has no WPILOG equivalent` : 'its values have no WPILOG type' });
      continue;
    }
    const pose = t?.kind === 'pose';
    const entryType: WpilogAnyWriteType = pose ? 'double[]' : type;
    const id = writer.startAny(entryName(name), entryType, topicMetadata(t, poseUnits));
    ids.set(name, { id, type: entryType, pose, from: poseSourceUnits(t) });
    entries.push(entryName(name));
  }

  // Pass 2: values, timed in recording ms (lt), then sorted and rebased.
  const pending: PendingRecord[] = [];
  let skippedValues = 0;
  const push = (ms: number, name: string, value: unknown) => {
    const e = ids.get(name);
    if (!e) return;
    // The robot sends NaN in a number array as null (JSON has no NaN; "NaN = not set" in Limelight/det and mechanism
    // State arrays): write it back as NaN, so such a record is kept rather than left out.
    const raw = !e.pose && (e.type === 'double[]' || e.type === 'float[]') && Array.isArray(value) ? value.map((x) => (x === null ? NaN : x)) : value;
    const v = e.pose ? poseToEntry(raw, poseUnits, e.from) : e.type === 'json' && typeof raw !== 'string' ? JSON.stringify(raw) : raw;
    if (v === null || v === undefined || !fits(e.type, v)) {
      skippedValues++;
      return;
    }
    pending.push({ ms, id: e.id, value: v });
  };
  for (const { lt, m } of rec.entries) {
    if (m.t !== 'values') continue;
    const h = m.h ?? {};
    for (const [name, hist] of Object.entries(h)) {
      if (!Array.isArray(hist)) continue;
      for (const pair of hist) {
        if (Array.isArray(pair) && typeof pair[0] === 'number') push(lt + (pair[0] - m.ts), name, pair[1]);
      }
    }
    for (const [name, v] of Object.entries(m.v ?? {})) {
      if (Array.isArray(h[name]) && h[name].length) continue; // h already holds the latest sample
      push(lt, name, v);
    }
  }
  const marks = rec.marks ?? [];
  let marksId = 0;
  if (marks.length) {
    marksId = writer.start(WPILOG_MARKS_ENTRY, 'string', { source: WPILOG_SOURCE, format: 'mark' });
    entries.push(WPILOG_MARKS_ENTRY);
    for (const mk of marks) pending.push({ ms: mk.lt, id: marksId, value: markToText(mk) });
  }

  let baseLt = rec.entries.length ? rec.entries[0].lt : marks.length ? marks[0].lt : 0;
  for (const p of pending) if (p.ms < baseLt) baseLt = p.ms;
  // Stable sort: records at the same time keep message order.
  pending.sort((a, b) => a.ms - b.ms);
  for (const p of pending) writer.append(p.id, p.value, Math.max(0, Math.round((p.ms - baseLt) * 1000)));
  return { bytes: writer.toBytes(), baseLt, entries, skipped, skippedValues, records: pending.length };
}

/** true when the value is one the writer takes for the type. */
function fits(type: WpilogAnyWriteType, v: unknown): boolean {
  if (isWpilogBytesType(type)) return v instanceof Uint8Array;
  switch (type) {
    case 'double':
    case 'float':
      return typeof v === 'number';
    case 'int64':
      return typeof v === 'number' && Number.isSafeInteger(v);
    case 'float[]':
      return Array.isArray(v) && v.every((x) => typeof x === 'number');
    case 'int64[]':
      return Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isSafeInteger(x));
    case 'boolean':
      return typeof v === 'boolean';
    case 'string':
    case 'json':
      return typeof v === 'string';
    case 'double[]':
      return Array.isArray(v) && v.every((x) => typeof x === 'number');
    case 'string[]':
      return Array.isArray(v) && v.every((x) => typeof x === 'string');
    case 'boolean[]':
      return Array.isArray(v) && v.every((x) => typeof x === 'boolean');
  }
}

// ------------------------------------------------------------------------------------------------ import

/** WPILOG types an import keeps, and the Kinetic topic type each becomes. */
const TOPIC_TYPE: Record<string, TopicType> = {
  double: 'double',
  float: 'double',
  int64: 'double',
  boolean: 'boolean',
  string: 'string',
  json: 'json',
  'double[]': 'double[]',
  'float[]': 'double[]',
  'int64[]': 'double[]',
  'string[]': 'string[]',
  'boolean[]': 'boolean[]',
};

/** One imported topic: its information and its samples in time order (`us`: microseconds from the file's 0). */
export interface ImportedTopic {
  topic: TopicInfo;
  samples: { us: number; value: TopicValue }[];
}

/** One imported mark, timed in microseconds from the file's 0. */
export interface ImportedMark extends Mark {
  us: number;
}

export interface WpilogImport {
  extraHeader: string;
  /** Topics in the order of their first Start record; entries started again under the same name are merged. */
  topics: ImportedTopic[];
  /** Marks from the Kinetic/Marks entry, in time order. */
  marks: ImportedMark[];
  /** Entry names kept (topics, and Kinetic/Marks when present). */
  kept: string[];
  /** Entries left out, with the reason in plain words. */
  skipped: { name: string; reason: string }[];
  /** Records left out: unreadable ones (`WpilogFile.badRecords`), poses that are not [x, y, θ], and unknown mark kinds. */
  skippedRecords: number;
  /** The file ends in the middle of a record. */
  truncated: boolean;
}

/** The topic information an imported entry stands for, from its metadata. */
function importedTopic(name: string, type: TopicType, md: Record<string, unknown> | null): TopicInfo {
  const t: TopicInfo = { name, type, writable: false };
  if (!md) return t;
  const meta: Record<string, unknown> = {};
  const kind = typeof md.kind === 'string' ? (md.kind as TopicKind) : undefined;
  if (kind) t.kind = kind;
  if (typeof md.role === 'string') meta.role = md.role;
  if (typeof md.group === 'string') meta.group = md.group;
  // A Kinetic pose's units are the export's choice; after the import it is inches again, so they are not kept.
  if (typeof md.units === 'string' && !(kind === 'pose' && md.source === WPILOG_SOURCE)) meta.units = md.units;
  if (md.frame === 'ftc' || md.frame === 'pedro') meta.frame = md.frame;
  if (Object.keys(meta).length) t.meta = meta as TopicInfo['meta'];
  return t;
}

/** A decoded record value as a topic value (json text parsed when it is JSON). */
function topicValue(type: string, v: WpilogValue): TopicValue {
  if (type === 'json' && typeof v === 'string') {
    try {
      return JSON.parse(v) as TopicValue;
    } catch {
      return v;
    }
  }
  // NaN in a number array back to null, as the robot sends it (the inverse of recordingToWpilog)
  if (type === 'double[]' && Array.isArray(v)) return (v as number[]).map((x) => (Number.isNaN(x) ? null : x));
  return v as TopicValue;
}

/**
 * A read WPILOG file (`readWpilog`) as Kinetic topics and marks: the inverse of `recordingToWpilog` (poses back to
 * inches when Kinetic wrote them, marks back from Kinetic/Marks), and a best-effort reading of other tools' files.
 * Types with no Kinetic equivalent (raw, struct, and the like) are skipped, with the reason.
 */
export function wpilogToKinetic(file: WpilogFile): WpilogImport {
  const byName = new Map<string, ImportedTopic>();
  const topics: ImportedTopic[] = [];
  const marks: ImportedMark[] = [];
  const kept: string[] = [];
  const skipped: { name: string; reason: string }[] = [];
  let skippedRecords = file.badRecords;
  const keep = (name: string) => {
    if (!kept.includes(name)) kept.push(name);
  };

  for (const e of file.entries) {
    if (e.name === WPILOG_MARKS_ENTRY && e.type === 'string') {
      keep(e.name);
      for (const r of e.records) {
        const mk = typeof r.value === 'string' ? markFromText(r.value) : null;
        if (mk) marks.push({ ...mk, us: r.us });
        else skippedRecords++;
      }
      continue;
    }
    const name = topicName(e.name);
    const type = TOPIC_TYPE[e.type];
    if (!name) {
      skipped.push({ name: e.name, reason: 'it has no name' });
      continue;
    }
    if (!type) {
      skipped.push({ name: e.name, reason: `Kinetic does not read type ${e.type || '(none)'}` });
      continue;
    }
    const md = parseWpilogMetadata(e.metadata);
    let it = byName.get(name);
    if (it && it.topic.type !== type) {
      skipped.push({ name: e.name, reason: `it was started again as ${e.type}, a different type` });
      continue;
    }
    if (!it) {
      it = { topic: importedTopic(name, type, md), samples: [] };
      byName.set(name, it);
      topics.push(it);
    }
    keep(e.name);
    const kineticPose = md?.source === WPILOG_SOURCE && md.kind === 'pose';
    const units: PoseUnits = md?.units === 'in' ? 'in' : 'm';
    for (const r of e.records) {
      if (kineticPose) {
        const p = poseFromEntry(r.value, units);
        if (p) it.samples.push({ us: r.us, value: p });
        else skippedRecords++;
      } else {
        it.samples.push({ us: r.us, value: topicValue(e.type, r.value) });
      }
    }
  }
  for (const t of topics) t.samples.sort((a, b) => a.us - b.us);
  marks.sort((a, b) => a.us - b.us);
  return { extraHeader: file.extraHeader, topics, marks, kept, skipped, skippedRecords, truncated: file.truncated };
}
