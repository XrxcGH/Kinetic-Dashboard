// WPILib struct values in WPILOG files (INTEROP-SPEC §6.6; G47 simple 3D playback; the decode half of R37 S11a): the
// fixed-layout decoders for the WPILib geometry types, and the check of a file's `.schema/struct:<Name>` entries
// against those layouts. Written from WPILib's published struct schemas only (no code from WPILib or AdvantageScope).
//
// A struct entry's type is "struct:<Name>" (one value) or "struct:<Name>[]" (values back to back). The writer also
// logs each schema once, as an entry named ".schema/struct:<Name>" of type "structschema" whose record is the schema
// text, such as "Translation2d translation;Rotation2d rotation". Every type below is made of 8-byte little-endian
// IEEE 754 doubles only, in schema order:
//
//   Translation2d  "double x;double y"                                    16 bytes  [x, y]  (meters)
//   Rotation2d     "double value"                                          8 bytes  [angle]  (radians, CCW)
//   Pose2d         "Translation2d translation;Rotation2d rotation"        24 bytes  [x, y, angle]
//   Translation3d  "double x;double y;double z"                           24 bytes  [x, y, z]
//   Quaternion     "double w;double x;double y;double z"                  32 bytes  [w, x, y, z]
//   Rotation3d     "Quaternion q"                                         32 bytes  [w, x, y, z]
//   Pose3d         "Translation3d translation;Rotation3d rotation"        56 bytes  [x, y, z, w, qx, qy, qz]
//
// The schema entries only confirm these layouts: a type not listed here is never guessed from its schema, and a
// listed type whose schema (or a nested type's schema) in the file says something else is refused with the reason.
// A file with no schema entry for a listed type is read with the layout above (WPILib's layouts are fixed).
//
// Pure TypeScript with no DOM use, so node --test runs it directly.

/** The WPILOG type of a schema entry. */
export const STRUCT_SCHEMA_TYPE = 'structschema';

/** The entry-name prefix of schema entries (".schema/struct:Pose2d"). */
export const STRUCT_SCHEMA_PREFIX = '.schema/';

/** The struct types Kinetic decodes. */
export const STRUCT_NAMES = ['Translation2d', 'Rotation2d', 'Pose2d', 'Translation3d', 'Quaternion', 'Rotation3d', 'Pose3d'] as const;

export type StructName = (typeof STRUCT_NAMES)[number];

/** WPILib's schema text for each type. */
export const STRUCT_SCHEMA: Readonly<Record<StructName, string>> = {
  Translation2d: 'double x;double y',
  Rotation2d: 'double value',
  Pose2d: 'Translation2d translation;Rotation2d rotation',
  Translation3d: 'double x;double y;double z',
  Quaternion: 'double w;double x;double y;double z',
  Rotation3d: 'Quaternion q',
  Pose3d: 'Translation3d translation;Rotation3d rotation',
};

/** Bytes per value. */
export const STRUCT_SIZE: Readonly<Record<StructName, number>> = {
  Translation2d: 16,
  Rotation2d: 8,
  Pose2d: 24,
  Translation3d: 24,
  Quaternion: 32,
  Rotation3d: 32,
  Pose3d: 56,
};

/** true for a type this module decodes. */
export function isStructName(name: string): name is StructName {
  return (STRUCT_NAMES as readonly string[]).includes(name);
}

/** A WPILOG type "struct:<Name>" or "struct:<Name>[]" split up; null when the type is not a struct type. */
export function parseStructType(type: string): { name: string; array: boolean } | null {
  const m = /^struct:([^[\]]+)(\[\])?$/.exec(type);
  return m ? { name: m[1], array: !!m[2] } : null;
}

/** The struct name a schema entry describes (".schema/struct:Pose2d" -> "Pose2d"); null for any other entry. */
export function schemaEntryStruct(entryName: string): string | null {
  if (!entryName.startsWith(STRUCT_SCHEMA_PREFIX)) return null;
  const t = parseStructType(entryName.slice(STRUCT_SCHEMA_PREFIX.length));
  return t && !t.array ? t.name : null;
}

/**
 * A schema's member declarations, as "type name" strings with single spaces ("double x"), in order. Whitespace and
 * empty declarations (a trailing ";") do not matter; anything else (array sizes, bit fields, enums, defaults) is kept
 * as written, so it never matches a fixed layout by accident.
 */
export function schemaMembers(text: string): string[] {
  return text
    .split(';')
    .map((d) => d.trim().replace(/\s+/g, ' '))
    .filter((d) => d.length > 0);
}

/** true when the schema text declares the same members as WPILib's layout for the type. */
export function schemaMatches(name: StructName, text: string): boolean {
  const want = schemaMembers(STRUCT_SCHEMA[name]);
  const got = schemaMembers(text);
  return want.length === got.length && want.every((d, i) => d === got[i]);
}

/** The struct types a type is built from (Pose3d -> Translation3d, Rotation3d, Quaternion), the type itself first. */
function structTree(name: StructName): StructName[] {
  const out: StructName[] = [name];
  for (const d of schemaMembers(STRUCT_SCHEMA[name])) {
    const t = d.split(' ')[0];
    if (isStructName(t)) for (const n of structTree(t)) if (!out.includes(n)) out.push(n);
  }
  return out;
}

/**
 * Why a struct type cannot be read with the schemas a file carries (`schemas`: struct name -> schema text), or null
 * when it can. A type Kinetic does not decode gives a reason whatever its schema says; a known type gives one only
 * when the file's schema for it, or for a type inside it, differs from WPILib's layout.
 */
export function structProblem(name: string, schemas: ReadonlyMap<string, string>): string | null {
  if (!isStructName(name)) return `Kinetic does not read type struct:${name}`;
  for (const n of structTree(name)) {
    const text = schemas.get(n);
    if (text !== undefined && !schemaMatches(n, text)) {
      return `its struct:${n} schema in the file ("${text}") is not WPILib's layout ("${STRUCT_SCHEMA[n]}")`;
    }
  }
  return null;
}

/**
 * Decodes one payload: one value, or (`array`) zero or more values back to back. Each value is its doubles in schema
 * order (see the table at the top). null when the payload's length does not fit the type.
 */
export function decodeStruct(name: StructName, bytes: Uint8Array, array = false): number[][] | null {
  const size = STRUCT_SIZE[name];
  if (array ? bytes.length % size !== 0 : bytes.length !== size) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: number[][] = [];
  for (let at = 0; at < bytes.length; at += size) {
    const v: number[] = [];
    for (let i = 0; i < size; i += 8) v.push(view.getFloat64(at + i, true));
    out.push(v);
  }
  return out;
}

/**
 * The yaw (rotation about +z, radians, counter-clockwise seen from above) of a unit quaternion [w, x, y, z]: the
 * z angle of WPILib's Rotation3d (extrinsic roll, then pitch, then yaw).
 */
export function quaternionYaw(w: number, x: number, y: number, z: number): number {
  return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
}
