// WPILOG files (INTEROP-SPEC §6.6, item 10 S15): a writer and a reader for the WPILib data log format, written from the
// published format description only (no code from WPILib or AdvantageScope).
//
// The format, as this module writes and reads it (all integers little-endian):
//   File header: the 6 ASCII bytes "WPILOG", a 2-byte version (0x0100 = 1.0: minor byte first, then major), a 4-byte
//   length, and that many bytes of UTF-8 "extra header" text (free-form).
//   Then records, back to back. Each record starts with a 1-byte length field: bits 0-1 = entry id length - 1 (1 to 4
//   bytes), bits 2-3 = payload size length - 1 (1 to 4 bytes), bits 4-6 = timestamp length - 1 (1 to 8 bytes), bit 7 =
//   unused (0). Then the entry id, the payload size, and the timestamp (microseconds), each in the length the field
//   gives, then the payload.
//   Entry id 0 is the control entry. A control payload starts with a 1-byte kind: 0 = Start (4-byte entry id, then the
//   entry name, the type name, and the metadata, each as a 4-byte length and UTF-8 bytes), 1 = Finish (4-byte entry id),
//   2 = Set metadata (4-byte entry id, then the metadata as a 4-byte length and UTF-8 bytes). An entry id may be started
//   again after it is finished.
//   Data payloads by type: double = 8-byte IEEE 754; float = 4-byte IEEE 754; int64 = 8-byte signed; boolean = 1 byte
//   (0 or 1); string and json = UTF-8 bytes (no length: the payload size is the length); double[], float[], int64[], and
//   boolean[] = the elements back to back; string[] = a 4-byte count, then each string as a 4-byte length and UTF-8
//   bytes. Any other type (raw, struct, msgpack, ...) is read as its raw bytes.
//
// Metadata is a string; Kinetic writes JSON objects there (parseWpilogMetadata reads them back).
// Pure TypeScript with no DOM use, so node --test runs it directly.

/** The only version this module writes and reads: 1.0. */
export const WPILOG_VERSION = 0x0100;

const MAGIC = 'WPILOG';

/** Types the writer accepts. */
export const WPILOG_WRITE_TYPES = ['double', 'boolean', 'string', 'json', 'double[]', 'string[]', 'boolean[]'] as const;

export type WpilogWriteType = (typeof WPILOG_WRITE_TYPES)[number];

/** A decoded record value. Types the reader does not decode (raw, struct, ...) give their payload bytes. */
export type WpilogValue = number | boolean | string | number[] | string[] | boolean[] | Uint8Array;

/** A file the reader refuses (not WPILOG, an unknown version, or a cut-off header), with a message for people. */
export class WpilogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WpilogError';
  }
}

const encoder = new TextEncoder();
// ignoreBOM: keep a leading U+FEFF in a string (the default decoder drops it, so the text would not round trip).
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/** Metadata as written: a string as is, any other value as JSON text. */
function metadataText(metadata: unknown): string {
  if (metadata === undefined || metadata === null) return '';
  return typeof metadata === 'string' ? metadata : JSON.stringify(metadata);
}

/** The metadata JSON object, or null when the text is empty, not JSON, or not an object. */
export function parseWpilogMetadata(text: string): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const o = JSON.parse(text) as unknown;
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------------------------------ writer

/** A growing byte buffer with little-endian writes. */
class ByteSink {
  private buf: Uint8Array;
  private view: DataView;
  length = 0;

  /** `initial`: the starting capacity (small for one payload, so a long export does not allocate 1 KiB per value). */
  constructor(initial = 1024) {
    this.buf = new Uint8Array(Math.max(1, initial));
    this.view = new DataView(this.buf.buffer);
  }

  private room(n: number): void {
    if (this.length + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.length + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  u8(v: number): void {
    this.room(1);
    this.buf[this.length++] = v & 0xff;
  }

  /** An unsigned integer in `n` bytes (n 1 to 8; values up to Number.MAX_SAFE_INTEGER). */
  uint(v: number, n: number): void {
    this.room(n);
    let rest = v;
    for (let i = 0; i < n; i++) {
      this.buf[this.length++] = rest % 256;
      rest = Math.floor(rest / 256);
    }
  }

  u32(v: number): void {
    this.uint(v, 4);
  }

  f64(v: number): void {
    this.room(8);
    this.view.setFloat64(this.length, v, true);
    this.length += 8;
  }

  bytes(b: Uint8Array): void {
    this.room(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
  }

  /** A 4-byte length, then the UTF-8 bytes. */
  lenString(s: string): void {
    const b = encoder.encode(s);
    this.u32(b.length);
    this.bytes(b);
  }

  result(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

/** The fewest bytes (at least 1, at most `max`) that hold the unsigned integer `v`. */
function byteLength(v: number, max: number): number {
  let n = 1;
  let rest = Math.floor(v / 256);
  while (rest > 0 && n < max) {
    n++;
    rest = Math.floor(rest / 256);
  }
  return n;
}

/** A timestamp as whole microseconds (a fraction is rounded); throws for one that is negative, not finite, or too big. */
function checkTimestamp(us: number): number {
  if (!Number.isFinite(us) || us < 0 || us > Number.MAX_SAFE_INTEGER) {
    throw new RangeError(`A WPILOG timestamp must be microseconds from 0 up to Number.MAX_SAFE_INTEGER; got ${us}.`);
  }
  return Math.round(us);
}

function isWriteType(type: string): type is WpilogWriteType {
  return (WPILOG_WRITE_TYPES as readonly string[]).includes(type);
}

/** The payload bytes of one value, or null when the value does not fit the type. */
function encodeValue(type: WpilogWriteType, value: unknown): Uint8Array | null {
  const out = new ByteSink(16);
  switch (type) {
    case 'double':
      if (typeof value !== 'number') return null;
      out.f64(value);
      break;
    case 'boolean':
      if (typeof value !== 'boolean') return null;
      out.u8(value ? 1 : 0);
      break;
    case 'string':
      if (typeof value !== 'string') return null;
      return encoder.encode(value);
    case 'json':
      if (value === undefined) return null;
      return encoder.encode(typeof value === 'string' ? value : JSON.stringify(value));
    case 'double[]':
      if (!Array.isArray(value) || !value.every((x) => typeof x === 'number')) return null;
      for (const x of value as number[]) out.f64(x);
      break;
    case 'string[]':
      if (!Array.isArray(value) || !value.every((x) => typeof x === 'string')) return null;
      out.u32(value.length);
      for (const s of value as string[]) out.lenString(s);
      break;
    case 'boolean[]':
      if (!Array.isArray(value) || !value.every((x) => typeof x === 'boolean')) return null;
      for (const b of value as boolean[]) out.u8(b ? 1 : 0);
      break;
  }
  return out.result();
}

/**
 * Writes a WPILOG file in memory. Start an entry (`start` gives its id), append values to it with microsecond
 * timestamps, then take the bytes with `toBytes`. Records are written in call order; readers do not need them sorted,
 * but Kinetic's own exports append in time order.
 */
export class WpilogWriter {
  private readonly out = new ByteSink();
  private readonly open = new Map<number, WpilogWriteType>();
  private nextId = 1;

  constructor(extraHeader = '') {
    for (let i = 0; i < MAGIC.length; i++) this.out.u8(MAGIC.charCodeAt(i));
    this.out.uint(WPILOG_VERSION, 2);
    this.out.lenString(extraHeader);
  }

  private record(id: number, us: number, payload: Uint8Array): void {
    const t = checkTimestamp(us);
    const idLen = byteLength(id, 4);
    const sizeLen = byteLength(payload.length, 4);
    const tsLen = byteLength(t, 8);
    this.out.u8((idLen - 1) | ((sizeLen - 1) << 2) | ((tsLen - 1) << 4));
    this.out.uint(id, idLen);
    this.out.uint(payload.length, sizeLen);
    this.out.uint(t, tsLen);
    this.out.bytes(payload);
  }

  /** Starts an entry and returns its id. `metadata`: a string, or any value written as JSON (Kinetic writes objects). */
  start(name: string, type: WpilogWriteType, metadata?: unknown, us = 0): number {
    if (!isWriteType(type)) throw new TypeError(`The WPILOG writer does not write type "${String(type)}".`);
    checkTimestamp(us); // before taking an id, so a refused call changes nothing
    const id = this.nextId++;
    const p = new ByteSink(64);
    p.u8(0);
    p.u32(id);
    p.lenString(name);
    p.lenString(type);
    p.lenString(metadataText(metadata));
    this.record(0, us, p.result());
    this.open.set(id, type);
    return id;
  }

  /** Replaces an open entry's metadata. */
  setMetadata(id: number, metadata: unknown, us = 0): void {
    this.typeOf(id);
    const p = new ByteSink();
    p.u8(2);
    p.u32(id);
    p.lenString(metadataText(metadata));
    this.record(0, us, p.result());
  }

  /** Finishes an entry; appending to it afterward throws. */
  finish(id: number, us = 0): void {
    this.typeOf(id);
    const p = new ByteSink();
    p.u8(1);
    p.u32(id);
    this.record(0, us, p.result());
    this.open.delete(id);
  }

  private typeOf(id: number): WpilogWriteType {
    const type = this.open.get(id);
    if (!type) throw new RangeError(`WPILOG entry ${id} is not open.`);
    return type;
  }

  /**
   * Appends one value to an open entry. The value must fit the entry's type (a number for double, a string for string,
   * an array of numbers for double[], and so on; json takes JSON text or any value to write as JSON); otherwise this
   * throws a TypeError and writes nothing.
   */
  append(id: number, value: unknown, us: number): void {
    const type = this.typeOf(id);
    const payload = encodeValue(type, value);
    if (!payload) throw new TypeError(`A value of entry ${id} does not fit its type ${type}.`);
    this.record(id, us, payload);
  }

  /** The file so far. The writer stays usable. */
  toBytes(): Uint8Array {
    return this.out.result();
  }
}

// ------------------------------------------------------------------------------------------------ reader

/** One timestamped value of an entry. `us` is microseconds. */
export interface WpilogRecord {
  us: number;
  value: WpilogValue;
}

/** One entry of a file: one Start record and the data records that follow it until its Finish (if any). */
export interface WpilogEntry {
  id: number;
  name: string;
  type: string;
  /** The latest metadata (Set metadata records replace it). */
  metadata: string;
  startUs: number;
  /** Absent when the file never finishes the entry. */
  finishUs?: number;
  records: WpilogRecord[];
}

export interface WpilogFile {
  /** 0x0100. */
  version: number;
  extraHeader: string;
  /** Entries in the order of their Start records. */
  entries: WpilogEntry[];
  /**
   * Records that could not be used: a data record for an entry that is not open, a payload that does not fit the
   * entry's type, or a malformed control record.
   */
  badRecords: number;
  /** true when the file ends in the middle of a record (a log cut off by a power loss, for example). */
  truncated: boolean;
}

/** Decodes one payload by type name, or returns null when the payload does not fit the type. */
function decodeValue(type: string, b: Uint8Array): WpilogValue | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const fixed = (size: number, read: (at: number) => number): number[] | null => {
    if (b.length % size !== 0) return null;
    const out: number[] = [];
    for (let at = 0; at < b.length; at += size) out.push(read(at));
    return out;
  };
  const f64 = (at: number) => view.getFloat64(at, true);
  const f32 = (at: number) => view.getFloat32(at, true);
  const i64 = (at: number) => Number(view.getBigInt64(at, true));
  switch (type) {
    case 'double':
      return b.length === 8 ? f64(0) : null;
    case 'float':
      return b.length === 4 ? f32(0) : null;
    case 'int64':
      return b.length === 8 ? i64(0) : null;
    case 'boolean':
      return b.length === 1 ? b[0] !== 0 : null;
    case 'string':
    case 'json':
      return decoder.decode(b);
    case 'double[]':
      return fixed(8, f64);
    case 'float[]':
      return fixed(4, f32);
    case 'int64[]':
      return fixed(8, i64);
    case 'boolean[]':
      return Array.from(b, (x) => x !== 0);
    case 'string[]': {
      if (b.length < 4) return null;
      const count = view.getUint32(0, true);
      const out: string[] = [];
      let at = 4;
      for (let i = 0; i < count; i++) {
        if (at + 4 > b.length) return null;
        const len = view.getUint32(at, true);
        at += 4;
        if (at + len > b.length) return null;
        out.push(decoder.decode(b.subarray(at, at + len)));
        at += len;
      }
      return at === b.length ? out : null;
    }
    default:
      return b.slice();
  }
}

/** Little-endian unsigned integer of `n` bytes at `at` (exact up to Number.MAX_SAFE_INTEGER). */
function readUint(b: Uint8Array, at: number, n: number): number {
  let v = 0;
  for (let i = n - 1; i >= 0; i--) v = v * 256 + b[at + i];
  return v;
}

/** Reads a control payload's 4-byte-length strings in order; null when one runs past the end. */
function lenStrings(b: Uint8Array, at: number, count: number): { strings: string[]; end: number } | null {
  const strings: string[] = [];
  for (let i = 0; i < count; i++) {
    if (at + 4 > b.length) return null;
    const len = readUint(b, at, 4);
    at += 4;
    if (at + len > b.length) return null;
    strings.push(decoder.decode(b.subarray(at, at + len)));
    at += len;
  }
  return { strings, end: at };
}

/**
 * Reads a whole WPILOG file. Throws a WpilogError, with a message for people, when the file is not WPILOG, is a
 * version other than 1.0, or its header is cut off. A file cut off later is read up to the last whole record
 * (`truncated`).
 */
export function readWpilog(data: Uint8Array | ArrayBuffer): WpilogFile {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (b.length < MAGIC.length || decoder.decode(b.subarray(0, MAGIC.length)) !== MAGIC) {
    throw new WpilogError('This is not a WPILOG file: it does not start with the WPILOG header.');
  }
  if (b.length < 12) throw new WpilogError('This WPILOG file is cut off inside its header.');
  const version = readUint(b, 6, 2);
  if (version !== WPILOG_VERSION) {
    throw new WpilogError(
      `This WPILOG file is version ${version >> 8}.${version & 0xff}, and Kinetic reads version 1.0 only. ` +
        'Save the log again with a tool that writes version 1.0.',
    );
  }
  const extraLen = readUint(b, 8, 4);
  if (12 + extraLen > b.length) throw new WpilogError('This WPILOG file is cut off inside its header.');
  const extraHeader = decoder.decode(b.subarray(12, 12 + extraLen));

  const entries: WpilogEntry[] = [];
  const open = new Map<number, WpilogEntry>();
  let badRecords = 0;
  let truncated = false;
  let at = 12 + extraLen;
  while (at < b.length) {
    const lens = b[at];
    const idLen = (lens & 0x3) + 1;
    const sizeLen = ((lens >> 2) & 0x3) + 1;
    const tsLen = ((lens >> 4) & 0x7) + 1;
    const headLen = 1 + idLen + sizeLen + tsLen;
    if (at + headLen > b.length) {
      truncated = true;
      break;
    }
    const id = readUint(b, at + 1, idLen);
    const size = readUint(b, at + 1 + idLen, sizeLen);
    const us = readUint(b, at + 1 + idLen + sizeLen, tsLen);
    const start = at + headLen;
    if (start + size > b.length) {
      truncated = true;
      break;
    }
    const payload = b.subarray(start, start + size);
    at = start + size;

    if (id !== 0) {
      const entry = open.get(id);
      const value = entry ? decodeValue(entry.type, payload) : null;
      if (entry && value !== null) entry.records.push({ us, value });
      else badRecords++;
      continue;
    }
    // A control record.
    if (payload.length < 5) {
      badRecords++;
      continue;
    }
    const kind = payload[0];
    const target = readUint(payload, 1, 4);
    if (kind === 0) {
      const s = lenStrings(payload, 5, 3);
      if (!s || target === 0 || open.has(target)) {
        badRecords++;
        continue;
      }
      const [name, type, metadata] = s.strings;
      const entry: WpilogEntry = { id: target, name, type, metadata, startUs: us, records: [] };
      entries.push(entry);
      open.set(target, entry);
    } else if (kind === 1) {
      const entry = open.get(target);
      if (!entry) {
        badRecords++;
        continue;
      }
      entry.finishUs = us;
      open.delete(target);
    } else if (kind === 2) {
      const entry = open.get(target);
      const s = lenStrings(payload, 5, 1);
      if (!entry || !s) {
        badRecords++;
        continue;
      }
      entry.metadata = s.strings[0];
    } else {
      badRecords++;
    }
  }
  return { version, extraHeader, entries, badRecords, truncated };
}

// ------------------------------------------------------------------------------------------------ build header
// --- i3-prov (R35, QB-F16) --- the robot code build in the extra header (INTEROP-SPEC §6.6)

/** The robot code build a Kinetic export names in its extra header: a subset of the robot's `kinetic/build.json`. */
export interface WpilogBuild {
  /** Full git commit hash. */
  commit: string;
  branch?: string;
  /** The checkout had uncommitted changes when the robot app was built. */
  dirty?: boolean;
  /** ISO-8601 build time. */
  time?: string;
}

/** The extra header text Kinetic writes when the recording carries no build. */
export const KINETIC_EXTRA_HEADER = 'Kinetic';

/** Longest branch or time text read back from a header (a foreign file can hold anything). */
const BUILD_TEXT_MAX = 200;

/**
 * The extra header for a Kinetic export: `Kinetic` when there is no build with a commit, else the JSON object
 * `{"source":"kinetic","build":{"commit","branch","dirty","time"}}` (only the fields the build has, in that order). The
 * builder's user and computer names and the commit message are left out, so a shared file does not carry them.
 */
export function kineticExtraHeader(build: { commit?: unknown; branch?: unknown; dirty?: unknown; time?: unknown } | null | undefined): string {
  if (!build || typeof build.commit !== 'string' || !build.commit) return KINETIC_EXTRA_HEADER;
  const b: WpilogBuild = { commit: build.commit };
  if (typeof build.branch === 'string' && build.branch) b.branch = build.branch;
  if (typeof build.dirty === 'boolean') b.dirty = build.dirty;
  if (typeof build.time === 'string' && build.time) b.time = build.time;
  return JSON.stringify({ source: 'kinetic', build: b });
}

/** The build a Kinetic extra header names (kineticExtraHeader), or null for any other header. */
export function readKineticBuild(extraHeader: string): WpilogBuild | null {
  const o = parseWpilogMetadata(extraHeader.trim());
  if (!o || o.source !== 'kinetic') return null;
  const raw = o.build;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.commit !== 'string' || !/^[0-9a-f]{4,64}$/i.test(r.commit)) return null;
  const b: WpilogBuild = { commit: r.commit };
  if (typeof r.branch === 'string' && r.branch) b.branch = r.branch.slice(0, BUILD_TEXT_MAX);
  if (typeof r.dirty === 'boolean') b.dirty = r.dirty;
  if (typeof r.time === 'string' && r.time) b.time = r.time.slice(0, BUILD_TEXT_MAX);
  return b;
}
// --- end i3-prov ---
