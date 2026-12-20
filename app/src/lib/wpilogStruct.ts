// WPILib struct entries in WPILOG files, both ways and in either length unit (plan item 12 P7): the write half of the
// struct support (lib/struct.ts decodes; this file encodes), the schema entries a struct entry needs, and reading struct
// entries back as numbers in meters or in inches.  Structs hold meters and radians (WPILib's units); a caller that
// works in inches (FTC) or meters (FRC) says which with `units`, and only the length members are converted.
// The NT4 transport (plan S4 and S5) decodes the same bytes with the same module (lib/struct.ts), so the two readers
// cannot drift apart.
//
// Pure TypeScript with no DOM use, so node --test runs it directly.
import {
  STRUCT_SCHEMA,
  STRUCT_SCHEMA_PREFIX,
  STRUCT_SCHEMA_TYPE,
  STRUCT_SIZE,
  decodeStruct,
  isStructName,
  parseStructType,
  schemaEntryStruct,
  schemaMembers,
  structProblem,
  type StructName,
} from './struct.ts';
import type { WpilogFile, WpilogWriter } from './wpilog.ts';

/** Meters per inch (exact). */
const METERS_PER_INCH = 0.0254;

/** The length units a caller works in. */
export type LengthUnits = 'm' | 'in';

/**
 * Which doubles of each type are lengths (meters in the struct), by index in schema order.  The rest are angles
 * (radians) or quaternion parts, which no unit changes.
 */
export const STRUCT_LENGTHS: Readonly<Record<StructName, readonly number[]>> = {
  Translation2d: [0, 1],
  Rotation2d: [],
  Pose2d: [0, 1],
  Translation3d: [0, 1, 2],
  Quaternion: [],
  Rotation3d: [],
  Pose3d: [0, 1, 2],
};

/** One value (its doubles in schema order) from struct meters to `units`. */
export function structToUnits(name: StructName, value: readonly number[], units: LengthUnits): number[] {
  if (units === 'm') return value.slice();
  const out = value.slice();
  for (const i of STRUCT_LENGTHS[name]) out[i] = value[i] / METERS_PER_INCH;
  return out;
}

/** One value (its doubles in schema order) from `units` to struct meters. */
export function structFromUnits(name: StructName, value: readonly number[], units: LengthUnits): number[] {
  if (units === 'm') return value.slice();
  const out = value.slice();
  for (const i of STRUCT_LENGTHS[name]) out[i] = value[i] * METERS_PER_INCH;
  return out;
}

/**
 * The payload of one struct record: each value's doubles in schema order, little-endian, back to back (one value, or
 * an array of them).  Throws for a value with the wrong number of doubles.
 */
export function encodeStruct(name: StructName, values: readonly (readonly number[])[]): Uint8Array {
  const size = STRUCT_SIZE[name];
  const n = size / 8;
  const out = new Uint8Array(size * values.length);
  const view = new DataView(out.buffer);
  values.forEach((v, k) => {
    if (v.length !== n) throw new RangeError(`A ${name} has ${n} numbers; got ${v.length}.`);
    for (let i = 0; i < n; i++) view.setFloat64(k * size + i * 8, v[i], true);
  });
  return out;
}

/** The struct types a type is built from, the type itself first (Pose2d -> Pose2d, Translation2d, Rotation2d). */
export function structTypesOf(name: StructName): StructName[] {
  const out: StructName[] = [name];
  for (const d of schemaMembers(STRUCT_SCHEMA[name])) {
    const t = d.split(' ')[0];
    if (isStructName(t)) for (const x of structTypesOf(t)) if (!out.includes(x)) out.push(x);
  }
  return out;
}

/** Schema entries each writer has written already, so a struct type's schema goes into a file once. */
const schemasWritten = new WeakMap<WpilogWriter, Set<StructName>>();

/**
 * Starts a struct entry ("struct:<Name>", or "struct:<Name>[]" with `array`) and returns its id.  The schema entries
 * of the type and of every type inside it (".schema/struct:<Name>", type "structschema", the schema text) are written
 * first, once per writer, as WPILib's own logs do.
 */
export function startStructEntry(writer: WpilogWriter, entry: string, name: StructName, array = false, metadata?: unknown, us = 0): number {
  let done = schemasWritten.get(writer);
  if (!done) schemasWritten.set(writer, (done = new Set()));
  for (const t of structTypesOf(name).reverse()) {
    if (done.has(t)) continue;
    const id = writer.startAny(`${STRUCT_SCHEMA_PREFIX}struct:${t}`, STRUCT_SCHEMA_TYPE, '', us);
    writer.append(id, new TextEncoder().encode(STRUCT_SCHEMA[t]), us);
    done.add(t);
  }
  return writer.startAny(entry, `struct:${name}${array ? '[]' : ''}`, metadata, us);
}

/** Appends struct values given in `units` (one value, or an array entry's values) to an entry from startStructEntry. */
export function appendStruct(writer: WpilogWriter, id: number, name: StructName, values: readonly (readonly number[])[], units: LengthUnits, us: number): void {
  writer.append(id, encodeStruct(name, values.map((v) => structFromUnits(name, v, units))), us);
}

/** The struct schemas a file carries: struct name -> schema text (the last record of each ".schema/struct:" entry). */
export function fileStructSchemas(file: WpilogFile): Map<string, string> {
  const out = new Map<string, string>();
  const text = new TextDecoder('utf-8');
  for (const e of file.entries) {
    if (e.type !== STRUCT_SCHEMA_TYPE) continue;
    const name = schemaEntryStruct(e.name);
    const last = e.records[e.records.length - 1]?.value;
    if (name && last instanceof Uint8Array) out.set(name, text.decode(last));
  }
  return out;
}

/** One struct entry of a file, read in `units`. */
export interface StructEntryRead {
  /** The entry name as written. */
  entry: string;
  name: StructName;
  array: boolean;
  /** Each record's values (one value, or an array's values), each value's doubles in schema order, in `units`. */
  records: { us: number; values: number[][] }[];
  /** Records whose payload does not fit the type. */
  badRecords: number;
}

/**
 * The file's struct entries that Kinetic decodes (lib/struct.ts), read in `units`, and the others with the reason (a
 * type Kinetic does not decode, or a schema in the file that is not WPILib's layout).
 */
export function readStructEntries(file: WpilogFile, units: LengthUnits): { entries: StructEntryRead[]; skipped: { entry: string; reason: string }[] } {
  const schemas = fileStructSchemas(file);
  const entries: StructEntryRead[] = [];
  const skipped: { entry: string; reason: string }[] = [];
  for (const e of file.entries) {
    const st = parseStructType(e.type);
    if (!st) continue;
    const problem = structProblem(st.name, schemas);
    if (problem || !isStructName(st.name)) {
      skipped.push({ entry: e.name, reason: problem ?? `Kinetic does not read type ${e.type}` });
      continue;
    }
    const name = st.name;
    const read: StructEntryRead = { entry: e.name, name, array: st.array, records: [], badRecords: 0 };
    for (const r of e.records) {
      const vals = r.value instanceof Uint8Array ? decodeStruct(name, r.value, st.array) : null;
      if (!vals) read.badRecords++;
      else read.records.push({ us: r.us, values: vals.map((v) => structToUnits(name, v, units)) });
    }
    entries.push(read);
  }
  return { entries, skipped };
}
