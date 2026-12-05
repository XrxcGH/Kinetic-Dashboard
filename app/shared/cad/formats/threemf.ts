/**
 * 3MF reader (ROBOT3D-SPEC §1 "3MF if cheap", item 8 S5).
 *
 * A 3MF file is a zip of XML parts. This module carries its own small zip reader (stored and deflate entries, no zip64,
 * no encryption) that inflates with the standard `DecompressionStream('deflate-raw')`, which current Node (Electron
 * 33's Node 20.18, so the utility process too) and every current browser provide, so 3MF imports on the desktop and in
 * the browser dev server alike. The XML is scanned with regular expressions (no `DOMParser` in Node).
 *
 * Read: the root model part (from `_rels/.rels`, else `3D/3dmodel.model`), mesh objects, components (also across model
 * parts, the production extension's `path`, as Bambu Studio and PrusaSlicer write), build items with their transforms,
 * and colors from base materials and color groups (per object and per triangle; a triangle takes its first corner's
 * color). One part per object instance and color. Units come from the model's `unit` (micron and centimeter are
 * converted to millimeters, foot to inches); 3MF is Z up. Support objects are skipped.
 */
import { colorFromHex, colorToHex, decodeText, makeDoc, makePart, MeshFormatError, toBytes } from '../meshDoc.ts';
import type { BinaryInput, Color3, MeshDoc, MeshPart } from '../meshDoc.ts';
import type { LengthUnits } from '../../robot3d.ts';

// Messages for the import dialog (sentence case, American English; the copy lint reads these constants).
const ENCRYPTED = 'This 3MF file is encrypted, so Kinetic cannot read it.';
const CUT_SHORT = 'This 3MF file is cut short. Export the model again.';
const BAD_COMPRESSION = 'This 3MF file uses a compression method Kinetic cannot read. Export the model again.';
const NO_INFLATE = 'Kinetic cannot unpack 3MF files here. Use the desktop app, or export the model as STL.';
const CANNOT_UNPACK = 'Kinetic could not unpack this 3MF file. Export the model again.';
const NOT_3MF = 'This file is not a 3MF file. Export the model as 3MF or STL and try again.';
const TOO_LARGE = 'This 3MF file is too large for Kinetic to read. Export the model as STL.';
const BAD_NUMBER = 'This 3MF file has a vertex that is not a number. Export the model again.';
const BAD_INDEX = 'This 3MF file uses a vertex that does not exist. Export the model again.';

// ------------------------------------------------------------------------------------------------ zip

interface ZipEntry {
  name: string;
  read(): Promise<Uint8Array>;
}

/** The entries of a zip archive, by name. Throws a `MeshFormatError` for anything this reader does not handle. */
function readZip(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw notThreeMf();
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  if (p === 0xffffffff || count === 0xffff) throw tooLarge();
  const out = new Map<string, ZipEntry>();
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.byteLength || view.getUint32(p, true) !== 0x02014b50) throw notThreeMf();
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const csize = view.getUint32(p + 20, true);
    const nlen = view.getUint16(p + 28, true);
    const xlen = view.getUint16(p + 30, true);
    const clen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = decodeName(bytes.subarray(p + 46, p + 46 + nlen), (flags & 0x800) !== 0);
    p += 46 + nlen + xlen + clen;
    if (csize === 0xffffffff || local === 0xffffffff) throw tooLarge();
    out.set(normalizePath(name), {
      name,
      async read() {
        if (flags & 1) throw new MeshFormatError(ENCRYPTED, 'unsupported');
        if (local + 30 > bytes.byteLength || view.getUint32(local, true) !== 0x04034b50) throw notThreeMf();
        const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
        if (start + csize > bytes.byteLength) throw new MeshFormatError(CUT_SHORT, 'truncated');
        const data = bytes.subarray(start, start + csize);
        if (method === 0) return data;
        if (method === 8) return inflateRaw(data);
        throw new MeshFormatError(BAD_COMPRESSION, 'unsupported');
      },
    });
  }
  return out;
}

function decodeName(bytes: Uint8Array, utf8: boolean): string {
  if (utf8) return decodeText(bytes);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

/** Zip and 3MF part names compared without a leading slash, with forward slashes, ignoring case. */
function normalizePath(name: string): string {
  return name.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  let stream: DecompressionStream;
  try {
    // Older runtimes lack the class or its 'deflate-raw' format (the constructor throws a TypeError).
    stream = new DecompressionStream('deflate-raw');
  } catch (err) {
    throw new MeshFormatError(NO_INFLATE, 'unsupported', { cause: err });
  }
  const writer = stream.writable.getWriter();
  // Write and close without waiting: the reader below drains the output, so a large entry cannot stall.
  writer.write(data).catch(() => undefined);
  writer.close().catch(() => undefined);
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } catch (err) {
    throw new MeshFormatError(CANNOT_UNPACK, 'unreadable', { cause: err });
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out;
}

function notThreeMf(): MeshFormatError {
  return new MeshFormatError(NOT_3MF, 'notThisFormat');
}

function tooLarge(): MeshFormatError {
  return new MeshFormatError(TOO_LARGE, 'unsupported');
}

// ------------------------------------------------------------------------------------------------ XML

interface Tag {
  name: string;
  close: boolean;
  selfClose: boolean;
  attrs: Record<string, string>;
}

/** Each start, end, and empty tag in order, with local names (namespace prefixes dropped) for tags and attributes. */
function* tags(xml: string): Generator<Tag> {
  const text = xml.replace(/<!--[\s\S]*?-->/g, '');
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    yield { name: localName(m[2]), close: m[1] === '/', selfClose: m[4] === '/', attrs: attributes(m[3]) };
  }
}

function attributes(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let m = re.exec(src); m; m = re.exec(src)) out[localName(m[1])] = unescapeXml(m[2] ?? m[3] ?? '');
  return out;
}

function localName(name: string): string {
  const i = name.lastIndexOf(':');
  return i < 0 ? name : name.slice(i + 1);
}

function unescapeXml(s: string): string {
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (all, e: string) => {
    const k = e.toLowerCase();
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'amp') return '&';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    const code = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : all;
  });
}

// ------------------------------------------------------------------------------------------------ model

/** A 3MF affine transform in row-vector form: x' = x m00 + y m10 + z m20 + m30, and so on (12 numbers). */
type Transform = number[];
const IDENTITY: Transform = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

interface MeshObject {
  id: string;
  name: string;
  type: string;
  pid: string;
  pindex: number;
  vertices: number[];
  /** v1, v2, v3 per triangle. */
  triangles: number[];
  /** The property group and index per triangle (-1 = the object's default). */
  triPid: string[];
  triP1: number[];
  components: { objectId: string; path: string; transform: Transform }[];
}

interface Model {
  unit: string;
  objects: Map<string, MeshObject>;
  /** Property group id to colors (base materials and color groups). */
  colors: Map<string, (Color3 | null)[]>;
  build: { objectId: string; path: string; transform: Transform }[];
}

function parseTransform(src: string | undefined): Transform {
  if (!src) return IDENTITY;
  const v = src.trim().split(/\s+/).map(Number);
  return v.length === 12 && v.every(Number.isFinite) ? v : IDENTITY;
}

/** a then b (row vectors: p a b). */
function compose(a: Transform, b: Transform): Transform {
  const out = new Array<number>(12);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      let v = r === 3 ? b[9 + c] : 0;
      for (let k = 0; k < 3; k++) v += a[r * 3 + k] * b[k * 3 + c];
      out[r * 3 + c] = v;
    }
  }
  return out;
}

function determinant(t: Transform): number {
  return t[0] * (t[4] * t[8] - t[5] * t[7]) - t[1] * (t[3] * t[8] - t[5] * t[6]) + t[2] * (t[3] * t[7] - t[4] * t[6]);
}

function parseColor(src: string | undefined): Color3 | null {
  if (!src) return null;
  const m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(src.trim());
  return m ? colorFromHex(`#${m[1]}`) : null;
}

function parseModel(xml: string): Model {
  const model: Model = { unit: 'millimeter', objects: new Map(), colors: new Map(), build: [] };
  let obj: MeshObject | null = null;
  let group: (Color3 | null)[] | null = null;
  let inBuild = false;
  for (const t of tags(xml)) {
    if (t.close) {
      if (t.name === 'object' && obj) {
        model.objects.set(obj.id, obj);
        obj = null;
      } else if (t.name === 'basematerials' || t.name === 'colorgroup') group = null;
      else if (t.name === 'build') inBuild = false;
      continue;
    }
    const a = t.attrs;
    switch (t.name) {
      case 'model':
        if (a.unit) model.unit = a.unit.toLowerCase();
        break;
      case 'basematerials':
      case 'colorgroup':
        group = [];
        if (a.id) model.colors.set(a.id, group);
        if (t.selfClose) group = null;
        break;
      case 'base':
        group?.push(parseColor(a.displaycolor));
        break;
      case 'color':
        group?.push(parseColor(a.color));
        break;
      case 'object':
        obj = {
          id: a.id ?? '',
          name: a.name ?? '',
          type: (a.type ?? 'model').toLowerCase(),
          pid: a.pid ?? '',
          pindex: a.pindex !== undefined ? Number(a.pindex) : 0,
          vertices: [],
          triangles: [],
          triPid: [],
          triP1: [],
          components: [],
        };
        if (t.selfClose) {
          model.objects.set(obj.id, obj);
          obj = null;
        }
        break;
      case 'vertex':
        if (obj) {
          const x = Number(a.x), y = Number(a.y), z = Number(a.z);
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
            throw new MeshFormatError(BAD_NUMBER, 'badNumber');
          }
          obj.vertices.push(x, y, z);
        }
        break;
      case 'triangle':
        if (obj) {
          obj.triangles.push(Number(a.v1), Number(a.v2), Number(a.v3));
          obj.triPid.push(a.pid ?? '');
          obj.triP1.push(a.p1 !== undefined ? Number(a.p1) : -1);
        }
        break;
      case 'component':
        obj?.components.push({ objectId: a.objectid ?? '', path: a.path ?? '', transform: parseTransform(a.transform) });
        break;
      case 'build':
        inBuild = !t.selfClose;
        break;
      case 'item':
        if (inBuild) model.build.push({ objectId: a.objectid ?? '', path: a.path ?? '', transform: parseTransform(a.transform) });
        break;
    }
  }
  return model;
}

const UNIT_SCALE: Record<string, { units: LengthUnits; scale: number }> = {
  micron: { units: 'mm', scale: 0.001 },
  millimeter: { units: 'mm', scale: 1 },
  centimeter: { units: 'mm', scale: 10 },
  inch: { units: 'in', scale: 1 },
  foot: { units: 'in', scale: 12 },
  meter: { units: 'm', scale: 1 },
};

// ------------------------------------------------------------------------------------------------ reader

/** Warnings. */
const UNKNOWN_UNIT = 'This 3MF file names a unit Kinetic does not know, so millimeters were assumed.';
const TOO_DEEP = 'Some components nest too deeply and were skipped.';

/** True when the bytes start like a zip archive (3MF is a zip). */
export function isZip(data: BinaryInput): boolean {
  const b = toBytes(data);
  return b.byteLength >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

export interface ThreeMfOptions {
  /** Part name for an object without one. Default `Object`. */
  name?: string;
}

/** Reads a 3MF file. Throws a `MeshFormatError` with a sentence for the import dialog. */
export async function parse3mf(data: BinaryInput, options: ThreeMfOptions = {}): Promise<MeshDoc> {
  const bytes = toBytes(data);
  if (!isZip(bytes)) throw notThreeMf();
  const zip = readZip(bytes);
  const fallbackName = options.name?.trim() || 'Object';

  // The root model part, from the package relationships.
  let rootPath = '3d/3dmodel.model';
  const rels = zip.get('_rels/.rels');
  if (rels) {
    for (const t of tags(decodeText(await rels.read()))) {
      if (t.name === 'Relationship' && /\/3dmodel$/i.test(t.attrs.Type ?? '') && t.attrs.Target) {
        rootPath = normalizePath(t.attrs.Target);
        break;
      }
    }
  }

  const models = new Map<string, Model>();
  const loadModel = async (path: string): Promise<Model> => {
    const key = normalizePath(path);
    const cached = models.get(key);
    if (cached) return cached;
    const entry = zip.get(key);
    if (!entry) throw notThreeMf();
    const model = parseModel(decodeText(await entry.read()));
    models.set(key, model);
    return model;
  };

  const root = await loadModel(rootPath);
  const unit = UNIT_SCALE[root.unit] ?? UNIT_SCALE.millimeter;
  const warnings: string[] = [];
  if (!UNIT_SCALE[root.unit]) warnings.push(UNKNOWN_UNIT);

  const parts: MeshPart[] = [];
  let depthWarned = false;
  const emit = async (model: Model, objectId: string, transform: Transform, depth: number): Promise<void> => {
    const obj = model.objects.get(objectId);
    if (!obj || obj.type === 'support' || obj.type === 'solidsupport') return;
    if (depth > 16) {
      if (!depthWarned) warnings.push(TOO_DEEP);
      depthWarned = true;
      return;
    }
    if (obj.vertices.length && obj.triangles.length) parts.push(...meshParts(model, obj, transform, unit.scale, fallbackName));
    for (const c of obj.components) {
      const childModel = c.path ? await loadModel(c.path) : model;
      await emit(childModel, c.objectId, compose(c.transform, transform), depth + 1);
    }
  };
  for (const item of root.build) {
    const model = item.path ? await loadModel(item.path) : root;
    await emit(model, item.objectId, item.transform, 0);
  }
  return makeDoc('3mf', parts, { units: unit.units, upAxis: 'z', warnings });
}

function meshParts(model: Model, obj: MeshObject, transform: Transform, scale: number, fallbackName: string): MeshPart[] {
  const vcount = obj.vertices.length / 3;
  const colorOf = (pid: string, index: number): Color3 | null => model.colors.get(pid)?.[index] ?? null;
  const objectColor = colorOf(obj.pid, obj.pindex);

  // Group triangles by color key ('' = no color given).
  const byColor = new Map<string, { color: Color3 | null; tris: number[] }>();
  for (let t = 0; t < obj.triangles.length / 3; t++) {
    const pid = obj.triPid[t] || obj.pid;
    const color = obj.triP1[t] >= 0 ? colorOf(pid, obj.triP1[t]) ?? objectColor : objectColor;
    const key = color ? colorToHex(color) : '';
    let g = byColor.get(key);
    if (!g) {
      g = { color, tris: [] };
      byColor.set(key, g);
    }
    for (let k = 0; k < 3; k++) {
      const v = obj.triangles[t * 3 + k];
      if (!Number.isInteger(v) || v < 0 || v >= vcount) {
        throw new MeshFormatError(BAD_INDEX, 'badIndex');
      }
      g.tris.push(v);
    }
  }

  const flip = determinant(transform) < 0;
  const m = transform;
  const name = obj.name || `${fallbackName} ${obj.id}`;
  const out: MeshPart[] = [];
  for (const [key, g] of byColor) {
    const local = new Map<number, number>();
    const pos: number[] = [];
    const indices = new Uint32Array(g.tris.length);
    for (let i = 0; i < g.tris.length; i++) {
      const v = g.tris[i];
      let l = local.get(v);
      if (l === undefined) {
        l = local.size;
        local.set(v, l);
        const x = obj.vertices[v * 3], y = obj.vertices[v * 3 + 1], z = obj.vertices[v * 3 + 2];
        pos.push(
          (x * m[0] + y * m[3] + z * m[6] + m[9]) * scale,
          (x * m[1] + y * m[4] + z * m[7] + m[10]) * scale,
          (x * m[2] + y * m[5] + z * m[8] + m[11]) * scale,
        );
      }
      indices[i] = l;
    }
    if (flip) {
      for (let i = 0; i + 2 < indices.length; i += 3) {
        const t = indices[i + 1];
        indices[i + 1] = indices[i + 2];
        indices[i + 2] = t;
      }
    }
    const partName = byColor.size > 1 && key ? `${name} ${key}` : name;
    out.push(makePart(partName, Float32Array.from(pos), indices, g.color ? { color: g.color } : {}));
  }
  return out;
}
