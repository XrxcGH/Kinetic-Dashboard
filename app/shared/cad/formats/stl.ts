/**
 * STL reader, ASCII and binary (ROBOT3D-SPEC §1, item 8 S5).
 *
 * ASCII: every `solid ... endsolid` block becomes a part named after its solid (some CAD programs write one solid per
 * body); a loop with more than three vertices is split into a fan of triangles. Binary: one part, or one part per face
 * color when the file uses either 15-bit color convention (VisCAM and SolidView: bit 15 set means the face has a color,
 * red in the high bits; Materialise Magics: a `COLOR=` header, bit 15 clear means the face has a color, red in the low
 * bits). A binary file whose header starts with `solid` (common) is still read as binary, because the size check runs
 * first.
 *
 * STL has no units and no up axis (`units` and `upAxis` are null) and no shared vertices: every triangle has its own
 * three, so run `weldDoc` (or `prepareMeshDoc`) before simplifying.
 */
import {
  DEFAULT_COLOR,
  colorToHex,
  decodeText,
  makeDoc,
  makePart,
  MeshFormatError,
  toBytes,
} from '../meshDoc.ts';
import type { BinaryInput, Color3, MeshDoc, MeshPart } from '../meshDoc.ts';

// Messages for the import dialog (sentence case, American English; the copy lint reads these constants).
const NOT_STL = 'This file is not an STL file. Export the model as STL and try again.';
const NO_TRIANGLES = 'This file has no triangles to import.';
const STL_BAD_NUMBER = 'This STL file has a vertex that is not a number. Export it again from the CAD program.';

export interface StlOptions {
  /** Part name when the file gives none (usually the file name without its extension). Default `Model`. */
  name?: string;
}

const HEADER = 80;
const FACE = 50;

/** Warning for a binary file longer than its face count says. */
const EXTRA_BYTES = 'Extra bytes at the end of this STL file were ignored.';

/** True for a binary STL: the face count matches the size, or the start does not read as ASCII STL. */
export function isBinaryStl(data: BinaryInput): boolean {
  const bytes = toBytes(data);
  if (bytes.byteLength < HEADER + 4) return false;
  const faces = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(HEADER, true);
  if (HEADER + 4 + faces * FACE === bytes.byteLength) return true;
  if (looksAscii(bytes)) return false;
  return faces > 0 && HEADER + 4 + faces * FACE <= bytes.byteLength;
}

function looksAscii(bytes: Uint8Array): boolean {
  const head = latin1(bytes.subarray(0, Math.min(bytes.byteLength, 1024)));
  // A UTF-8 byte order mark reads as three Latin-1 characters.
  return /^(?:\xef\xbb\xbf)?\s*solid\b/.test(head) && /\b(facet|endsolid)\b/.test(head);
}

function latin1(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

/** Reads an STL file (either kind). Throws a `MeshFormatError` with a sentence for the import dialog. */
export function parseStl(data: BinaryInput, options: StlOptions = {}): MeshDoc {
  const bytes = toBytes(data);
  const name = options.name?.trim() || 'Model';
  if (isBinaryStl(bytes)) return parseBinary(bytes, name);
  if (looksAscii(bytes)) return parseAscii(decodeText(bytes), name);
  throw new MeshFormatError(NOT_STL, 'notThisFormat');
}

// ------------------------------------------------------------------------------------------------ binary

function parseBinary(bytes: Uint8Array, name: string): MeshDoc {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const faces = view.getUint32(HEADER, true);
  if (faces === 0) throw new MeshFormatError(NO_TRIANGLES, 'empty');
  const warnings: string[] = [];
  if (HEADER + 4 + faces * FACE < bytes.byteLength) warnings.push(EXTRA_BYTES);

  // Header color: Materialise Magics writes `COLOR=` followed by red, green, blue, and alpha bytes.
  const header = bytes.subarray(0, HEADER);
  const at = latin1(header).indexOf('COLOR=');
  const magics = at >= 0 && at + 10 <= HEADER;
  const fallback: Color3 = magics ? [header[at + 6] / 255, header[at + 7] / 255, header[at + 8] / 255] : DEFAULT_COLOR;

  // Group faces by color: key = the 15 color bits (red, green, blue order), -1 = the fallback color.
  const keyOf = new Int32Array(faces);
  const counts = new Map<number, number>();
  const order: number[] = [];
  for (let f = 0; f < faces; f++) {
    const attr = view.getUint16(HEADER + 4 + f * FACE + 48, true);
    let key = -1;
    if (magics && !(attr & 0x8000)) key = ((attr & 31) << 10) | (attr & (31 << 5)) | ((attr >> 10) & 31);
    else if (!magics && attr & 0x8000) key = attr & 0x7fff;
    keyOf[f] = key;
    const n = counts.get(key);
    if (n === undefined) order.push(key);
    counts.set(key, (n ?? 0) + 1);
  }

  const parts: MeshPart[] = [];
  for (const key of order) {
    const n = counts.get(key) ?? 0;
    const positions = new Float32Array(n * 9);
    let o = 0;
    for (let f = 0; f < faces; f++) {
      if (keyOf[f] !== key) continue;
      const base = HEADER + 4 + f * FACE + 12; // skip the stored normal
      for (let k = 0; k < 9; k++) positions[o++] = view.getFloat32(base + k * 4, true);
    }
    checkFinite(positions);
    const color: Color3 = key < 0 ? fallback : [((key >> 10) & 31) / 31, ((key >> 5) & 31) / 31, (key & 31) / 31];
    const partName = order.length === 1 ? name : `${name} ${colorToHex(color)}`;
    parts.push(makePart(partName, positions, null, { color }));
  }
  return makeDoc('stl', parts, { warnings });
}

function checkFinite(positions: Float32Array): void {
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) {
      throw new MeshFormatError(STL_BAD_NUMBER, 'badNumber');
    }
  }
}

// ------------------------------------------------------------------------------------------------ ASCII

function parseAscii(text: string, name: string): MeshDoc {
  const parts: MeshPart[] = [];
  let partName = '';
  let open = false;
  let tris: number[] = [];
  let loop: number[] = [];

  const flushLoop = () => {
    const m = loop.length / 3;
    for (let k = 1; k + 1 < m; k++) {
      tris.push(loop[0], loop[1], loop[2]);
      tris.push(loop[k * 3], loop[k * 3 + 1], loop[k * 3 + 2]);
      tris.push(loop[k * 3 + 3], loop[k * 3 + 4], loop[k * 3 + 5]);
    }
    loop = [];
  };
  const flushPart = () => {
    flushLoop();
    if (tris.length) {
      const fallback = parts.length ? `${name} ${parts.length + 1}` : name;
      parts.push(makePart(partName || fallback, Float32Array.from(tris)));
    }
    tris = [];
    open = false;
  };

  const re = /\b(endsolid|solid|endloop|endfacet|vertex)\b([^\r\n]*)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const word = m[1];
    if (word === 'vertex') {
      const nums = m[2].trim().split(/\s+/);
      if (nums.length < 3) throw badVertex();
      for (let k = 0; k < 3; k++) {
        const v = Number(nums[k]);
        if (!Number.isFinite(v)) throw badVertex();
        loop.push(v);
      }
    } else if (word === 'endloop' || word === 'endfacet') {
      flushLoop();
    } else if (word === 'solid') {
      if (open) flushPart();
      partName = m[2].trim();
      open = true;
    } else {
      flushPart();
    }
  }
  flushPart();
  return makeDoc('stl', parts);
}

function badVertex(): MeshFormatError {
  return new MeshFormatError(STL_BAD_NUMBER, 'badNumber');
}
