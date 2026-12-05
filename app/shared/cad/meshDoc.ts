/**
 * The mesh document: one in-memory part list that every CAD format reads into (ROBOT3D-SPEC §1, item 8 S5).
 *
 * Every reader (`formats/stl.ts`, `formats/obj.ts`, `formats/gltf.ts`, `formats/threemf.ts`, and the STEP reader of
 * item 8 S9) returns a `MeshDoc`: a list of parts, each with a name, a color, a flat position array, a triangle index
 * array, a bounding box, and the AdvantageScope `NOSIMPLIFY` flag. The downscaling steps before simplification live
 * here too, so the desktop utility process and the browser worker run the same code:
 *
 * - `dropTinyParts`: drop parts whose bounding box diagonal is below a threshold (fasteners), with a toggle.
 * - `mergeByColor`: join parts of one color into one part (the `fieldcad/tool/glb.mjs` pattern), keeping `NOSIMPLIFY`
 *   parts and any named parts (articulated components) separate.
 * - `weldPart` / `weldDoc`: share vertices that sit at the same place, and drop the triangles that collapse.
 * - `computeNormals`: area-weighted vertex normals.
 * - `prepareMeshDoc`: the four in order, with triangle and vertex counts before and after.
 *
 * Colors are sRGB components from 0 to 1 (what a CAD program shows, and what the sidecar stores as `#rrggbb`). glTF
 * stores linear colors; `formats/gltf.ts` and the GLB writer convert with `srgbToLinear` and `linearToSrgb`. Positions
 * are in the file's own units (`MeshDoc.units`, null when the format does not say; the alignment step guesses them).
 *
 * Pure and runtime-neutral: no DOM, no `fs`, no `Buffer`. Readers take an `ArrayBuffer` or a `Uint8Array`, so the same
 * module runs in Node, in an Electron utility process, and in a browser Web Worker.
 */
import { parseHex, toHex } from '../colorMath.ts';
import { DEFAULT_PART_COLOR } from '../robot3d.ts';
import type { LengthUnits, PartInfo, UpAxis } from '../robot3d.ts';

// Messages for the import dialog (sentence case, American English; the copy lint reads these constants).
const PART_BAD_VERTEX = 'A part in this file has an incomplete vertex.';
const PART_BAD_TRIANGLE = 'A part in this file has an incomplete triangle.';
const PART_BAD_INDEX = 'A part in this file uses a vertex that does not exist.';
const NO_TRIANGLES = 'This file has no triangles to import.';

// ------------------------------------------------------------------------------------------------ types

/** sRGB red, green, and blue, each from 0 to 1. */
export type Color3 = [number, number, number];
export type Point3 = [number, number, number];

/** An axis-aligned bounding box. An empty box has `min` above `max` (see `emptyBBox`). */
export interface BBox {
  min: Point3;
  max: Point3;
}

export type MeshFormat = 'stl' | 'obj' | 'gltf' | '3mf' | 'step' | 'iges';

export interface MeshPart {
  name: string;
  color: Color3;
  /** x, y, z per vertex, in the document's units. */
  positions: Float32Array;
  /** Three vertex indices per triangle, counter-clockwise seen from outside. */
  indices: Uint32Array;
  bbox: BBox;
  /** Never simplified and never merged (AdvantageScope's `NOSIMPLIFY` naming convention). */
  noSimplify: boolean;
  /** The names of the parts that `mergeByColor` joined into this one (absent for a part that was not merged). */
  sources?: string[];
  /** x, y, z per vertex, unit length (from `computeNormals`; absent until computed). */
  normals?: Float32Array;
}

export interface MeshDoc {
  format: MeshFormat;
  /** The units the positions are in, when the file says (glTF meters, 3MF and STEP exact); null = guess later. */
  units: LengthUnits | null;
  /** The file's up axis, when the format defines one (glTF Y up, 3MF Z up); null = ask or guess later. */
  upAxis: UpAxis | null;
  parts: MeshPart[];
  /** Plain sentences about things the reader skipped or assumed (shown under the import summary). */
  warnings: string[];
}

/** What every reader accepts: the file's bytes. */
export type BinaryInput = ArrayBuffer | ArrayBufferView;

/** Files that sit next to the main file (an OBJ's `.mtl`, a glTF's `.bin`), by file name or relative path. */
export type ResourceMap = Record<string, BinaryInput | string>;

export type MeshErrorCode =
  | 'empty'
  | 'notThisFormat'
  | 'badNumber'
  | 'badIndex'
  | 'truncated'
  | 'missingResource'
  | 'unsupported'
  | 'unreadable';

/** A reader's refusal, with a plain sentence the import dialog can show as is. */
export class MeshFormatError extends Error {
  code: MeshErrorCode;
  constructor(message: string, code: MeshErrorCode, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MeshFormatError';
    this.code = code;
  }
}

// ------------------------------------------------------------------------------------------------ bytes and text

/** The bytes of an `ArrayBuffer` or any typed array or `DataView`, without copying. */
export function toBytes(data: BinaryInput): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Uint8Array(data);
}

/** UTF-8 text (a byte order mark is dropped). */
export function decodeText(data: BinaryInput | string): string {
  if (typeof data === 'string') return data;
  return new TextDecoder('utf-8').decode(toBytes(data));
}

/** The last path segment of a file name or URI, without a query. */
export function baseName(path: string): string {
  const clean = path.split(/[?#]/)[0];
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] ?? clean;
}

/**
 * Finds a side file by the URI the main file uses: an exact key, then the decoded URI, then the base name ignoring
 * case (a person picks files, not folders, so paths rarely match).
 */
export function findResource(resources: ResourceMap | undefined, uri: string): BinaryInput | string | undefined {
  if (!resources) return undefined;
  if (uri in resources) return resources[uri];
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    // keep the raw URI
  }
  if (decoded in resources) return resources[decoded];
  const want = baseName(decoded).toLowerCase();
  for (const key of Object.keys(resources)) if (baseName(key).toLowerCase() === want) return resources[key];
  return undefined;
}

// ------------------------------------------------------------------------------------------------ colors

/** `robot3d.ts` `DEFAULT_PART_COLOR` as a `Color3`: the color of a part whose file gives none. */
export const DEFAULT_COLOR: Color3 = colorFromHex(DEFAULT_PART_COLOR) ?? [0.63, 0.64, 0.66];

/** `#rrggbb` to a `Color3`, or null. */
export function colorFromHex(hex: string | null | undefined): Color3 | null {
  const rgb = parseHex(hex);
  return rgb ? [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255] : null;
}

/** A `Color3` to lowercase `#rrggbb`. */
export function colorToHex(c: Color3): string {
  return toHex([clamp01(c[0]) * 255, clamp01(c[1]) * 255, clamp01(c[2]) * 255]);
}

/** The merge key of a color: three decimals per component (`glb.mjs`). */
export function colorKey(c: Color3): string {
  return c.map((v) => clamp01(v).toFixed(3)).join(',');
}

export function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(v: number): number {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

export function colorSrgbToLinear(c: Color3): Color3 {
  return [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2])];
}

export function colorLinearToSrgb(c: Color3): Color3 {
  return [linearToSrgb(c[0]), linearToSrgb(c[1]), linearToSrgb(c[2])];
}

function copyColor(c: Color3): Color3 {
  return [c[0], c[1], c[2]];
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

// ------------------------------------------------------------------------------------------------ names

const NOSIMPLIFY = /nosimplify/i;

/** True when a part, mesh, or node name carries AdvantageScope's `NOSIMPLIFY` marker (any case). */
export function isNoSimplifyName(name: string | null | undefined): boolean {
  return !!name && NOSIMPLIFY.test(name);
}

// ------------------------------------------------------------------------------------------------ boxes

export function emptyBBox(): BBox {
  return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
}

export function bboxIsEmpty(b: BBox): boolean {
  return !(b.min[0] <= b.max[0] && b.min[1] <= b.max[1] && b.min[2] <= b.max[2]);
}

/** The box around every vertex of a position array. */
export function computeBBox(positions: ArrayLike<number>): BBox {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  return { min: [x0, y0, z0], max: [x1, y1, z1] };
}

export function unionBBox(a: BBox, b: BBox): BBox {
  return {
    min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
    max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])],
  };
}

/** Width, depth, and height of a box (zeros for an empty box). */
export function bboxSize(b: BBox): Point3 {
  if (bboxIsEmpty(b)) return [0, 0, 0];
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
}

export function bboxDiagonal(b: BBox): number {
  const [x, y, z] = bboxSize(b);
  return Math.hypot(x, y, z);
}

// ------------------------------------------------------------------------------------------------ parts and documents

export interface PartOptions {
  color?: Color3;
  /** Default: from the name (`isNoSimplifyName`). */
  noSimplify?: boolean;
  sources?: string[];
}

/**
 * A part from positions and triangle indices (no indices = every three vertices are a triangle). Throws a
 * `MeshFormatError` when an index points past the last vertex or the arrays are not whole triples.
 */
export function makePart(
  name: string,
  positions: Float32Array,
  indices?: Uint32Array | null,
  options: PartOptions = {},
): MeshPart {
  const vertexCount = Math.floor(positions.length / 3);
  if (positions.length % 3 !== 0) throw new MeshFormatError(PART_BAD_VERTEX, 'truncated');
  let idx = indices ?? null;
  if (!idx) {
    idx = new Uint32Array(vertexCount - (vertexCount % 3));
    for (let i = 0; i < idx.length; i++) idx[i] = i;
  }
  if (idx.length % 3 !== 0) throw new MeshFormatError(PART_BAD_TRIANGLE, 'truncated');
  for (let i = 0; i < idx.length; i++) {
    if (idx[i] >= vertexCount) throw new MeshFormatError(PART_BAD_INDEX, 'badIndex');
  }
  const part: MeshPart = {
    name,
    color: copyColor(options.color ?? DEFAULT_COLOR),
    positions,
    indices: idx,
    bbox: computeBBox(positions),
    noSimplify: options.noSimplify ?? isNoSimplifyName(name),
  };
  if (options.sources) part.sources = [...options.sources];
  return part;
}

export interface DocOptions {
  units?: LengthUnits | null;
  upAxis?: UpAxis | null;
  warnings?: string[];
}

/** A document from parts. Parts without triangles are left out; a document with no triangles at all is refused. */
export function makeDoc(format: MeshFormat, parts: MeshPart[], options: DocOptions = {}): MeshDoc {
  const kept = parts.filter((p) => p.indices.length >= 3);
  if (!kept.length) throw new MeshFormatError(NO_TRIANGLES, 'empty');
  return { format, units: options.units ?? null, upAxis: options.upAxis ?? null, parts: kept, warnings: options.warnings ?? [] };
}

export function partTriangles(part: MeshPart): number {
  return Math.floor(part.indices.length / 3);
}

export function partVertices(part: MeshPart): number {
  return Math.floor(part.positions.length / 3);
}

export function docTriangles(doc: MeshDoc): number {
  let n = 0;
  for (const p of doc.parts) n += partTriangles(p);
  return n;
}

export function docVertices(doc: MeshDoc): number {
  let n = 0;
  for (const p of doc.parts) n += partVertices(p);
  return n;
}

export function docBBox(doc: MeshDoc): BBox {
  let b = emptyBBox();
  for (const p of doc.parts) b = unionBBox(b, p.bbox);
  return b;
}

/** The sidecar part list (`robot3d.json` `parts`) for a document, every part shown. */
export function partInfos(doc: MeshDoc): PartInfo[] {
  return doc.parts.map((p) => ({
    name: p.name,
    color: colorToHex(p.color),
    triangles: partTriangles(p),
    hidden: false,
    noSimplify: p.noSimplify,
  }));
}

// ------------------------------------------------------------------------------------------------ tiny parts

/** Default tiny-part threshold: 2 percent of the whole model's bounding box diagonal (screws and nuts on a robot). */
export const TINY_PART_RATIO = 0.02;

export interface TinyOptions {
  /** Threshold as a fraction of the whole model's bounding box diagonal. Default `TINY_PART_RATIO`. */
  ratio?: number;
  /** Threshold in model units; used instead of `ratio` when given. */
  size?: number;
}

export interface TinyResult {
  doc: MeshDoc;
  /** Names of the dropped parts, in file order. */
  dropped: string[];
  droppedTriangles: number;
  /** The threshold used, in model units. */
  threshold: number;
}

/**
 * Drops parts whose bounding box diagonal is below the threshold. `NOSIMPLIFY` parts always stay, and the document is
 * returned unchanged when only `NOSIMPLIFY` parts would be left (a model made only of small parts is still a model).
 */
export function dropTinyParts(doc: MeshDoc, options: TinyOptions = {}): TinyResult {
  const threshold = options.size ?? (options.ratio ?? TINY_PART_RATIO) * bboxDiagonal(docBBox(doc));
  const kept: MeshPart[] = [];
  const dropped: string[] = [];
  let droppedTriangles = 0;
  for (const p of doc.parts) {
    if (!p.noSimplify && bboxDiagonal(p.bbox) < threshold) {
      dropped.push(p.name);
      droppedTriangles += partTriangles(p);
    } else kept.push(p);
  }
  if (!kept.some((p) => !p.noSimplify)) return { doc, dropped: [], droppedTriangles: 0, threshold };
  return { doc: { ...doc, parts: kept }, dropped, droppedTriangles, threshold };
}

// ------------------------------------------------------------------------------------------------ merge by color

export interface MergeOptions {
  /** Part names that stay their own part (articulated components). `NOSIMPLIFY` parts always stay separate. */
  keep?: Iterable<string>;
}

/**
 * Joins the parts of each color into one part named after its color (`Color #3a3f44`), recording the joined names in
 * `sources`. A color used by one part keeps that part as it is. Order: by each color's first part in the file.
 */
export function mergeByColor(doc: MeshDoc, options: MergeOptions = {}): MeshDoc {
  const keep = new Set(options.keep ?? []);
  const out: (MeshPart | MeshPart[])[] = [];
  const groups = new Map<string, MeshPart[]>();
  for (const p of doc.parts) {
    if (p.noSimplify || keep.has(p.name)) {
      out.push(p);
      continue;
    }
    const key = colorKey(p.color);
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
      out.push(list);
    }
    list.push(p);
  }
  const parts = out.map((entry) => (Array.isArray(entry) ? joinParts(entry) : entry));
  return { ...doc, parts };
}

function joinParts(list: MeshPart[]): MeshPart {
  if (list.length === 1) return list[0];
  let nv = 0, ni = 0;
  for (const p of list) {
    nv += p.positions.length;
    ni += p.indices.length;
  }
  const positions = new Float32Array(nv);
  const indices = new Uint32Array(ni);
  let vo = 0, io = 0;
  let bbox = emptyBBox();
  const sources: string[] = [];
  for (const p of list) {
    positions.set(p.positions, vo);
    const base = vo / 3;
    for (let k = 0; k < p.indices.length; k++) indices[io + k] = p.indices[k] + base;
    vo += p.positions.length;
    io += p.indices.length;
    bbox = unionBBox(bbox, p.bbox);
    for (const s of p.sources ?? [p.name]) sources.push(s);
  }
  const color = copyColor(list[0].color);
  return { name: `Color ${colorToHex(color)}`, color, positions, indices, bbox, noSimplify: false, sources };
}

// ------------------------------------------------------------------------------------------------ weld

/** Default weld tolerance: a millionth of the part's bounding box diagonal (absorbs float noise, never real detail). */
export const WELD_RATIO = 1e-6;

/**
 * Shares vertices that snap to the same point of a grid with `tolerance` spacing (model units; default `WELD_RATIO` of
 * the part's diagonal; 0 = exactly equal positions only) and drops triangles that collapse to a line or a point. Two
 * vertices closer than `tolerance` can still fall on either side of a grid line and stay apart, which only matters for
 * a tolerance far above float noise. Vertex order follows first use. Normals are dropped (compute
 * them again after welding).
 */
export function weldPart(part: MeshPart, tolerance?: number): MeshPart {
  const src = part.positions;
  const n = Math.floor(src.length / 3);
  const tol = tolerance ?? WELD_RATIO * bboxDiagonal(part.bbox);
  const inv = tol > 0 ? 1 / tol : 0;
  let size = 16;
  while (size < n * 2) size <<= 1;
  const mask = size - 1;
  const table = new Int32Array(size).fill(-1);
  const keys = new Float64Array(n * 3);
  const remap = new Uint32Array(n);
  const out = new Float32Array(n * 3);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const x = src[i * 3], y = src[i * 3 + 1], z = src[i * 3 + 2];
    const qx = inv ? Math.round(x * inv) : x;
    const qy = inv ? Math.round(y * inv) : y;
    const qz = inv ? Math.round(z * inv) : z;
    let h = (Math.imul(hashPart(qx), 73856093) ^ Math.imul(hashPart(qy), 19349663) ^ Math.imul(hashPart(qz), 83492791)) & mask;
    for (;;) {
      const slot = table[h];
      if (slot < 0) {
        table[h] = count;
        keys[count * 3] = qx;
        keys[count * 3 + 1] = qy;
        keys[count * 3 + 2] = qz;
        out[count * 3] = x;
        out[count * 3 + 1] = y;
        out[count * 3 + 2] = z;
        remap[i] = count++;
        break;
      }
      if (keys[slot * 3] === qx && keys[slot * 3 + 1] === qy && keys[slot * 3 + 2] === qz) {
        remap[i] = slot;
        break;
      }
      h = (h + 1) & mask;
    }
  }
  const idx = part.indices;
  const tris = new Uint32Array(idx.length);
  let t = 0;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = remap[idx[i]], b = remap[idx[i + 1]], c = remap[idx[i + 2]];
    if (a === b || b === c || a === c) continue;
    tris[t++] = a;
    tris[t++] = b;
    tris[t++] = c;
  }
  const welded: MeshPart = {
    ...part,
    positions: out.slice(0, count * 3),
    indices: tris.slice(0, t),
  };
  delete welded.normals;
  return welded;
}

/** A 32-bit integer from a number for hashing (low bits of integers, the float's bits mixed for fractions). */
function hashPart(v: number): number {
  if (Number.isInteger(v) && Math.abs(v) < 2 ** 31) return v | 0;
  const hi = Math.floor(v / 4294967296);
  return (v - hi * 4294967296) ^ hi ^ Math.floor((v % 1) * 1e9);
}

export function weldDoc(doc: MeshDoc, tolerance?: number): MeshDoc {
  return { ...doc, parts: doc.parts.map((p) => weldPart(p, tolerance)) };
}

// ------------------------------------------------------------------------------------------------ normals

/** Smooth vertex normals, each the area-weighted sum of its triangles' normals, unit length (+Z for a lone vertex). */
export function computeNormals(positions: ArrayLike<number>, indices: ArrayLike<number>): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    // The cross product's length is twice the triangle's area, so the sum is area weighted.
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    normals[a] += nx;
    normals[a + 1] += ny;
    normals[a + 2] += nz;
    normals[b] += nx;
    normals[b + 1] += ny;
    normals[b + 2] += nz;
    normals[c] += nx;
    normals[c + 1] += ny;
    normals[c + 2] += nz;
  }
  for (let v = 0; v + 2 < normals.length; v += 3) {
    const len = Math.hypot(normals[v], normals[v + 1], normals[v + 2]);
    if (len > 0) {
      normals[v] /= len;
      normals[v + 1] /= len;
      normals[v + 2] /= len;
    } else normals[v + 2] = 1;
  }
  return normals;
}

/** Every part with `normals` filled in. */
export function withNormals(doc: MeshDoc): MeshDoc {
  return { ...doc, parts: doc.parts.map((p) => ({ ...p, normals: computeNormals(p.positions, p.indices) })) };
}

// ------------------------------------------------------------------------------------------------ pipeline

export interface PrepareOptions {
  /** Drop parts below the tiny-part threshold. Default true. */
  dropTiny?: boolean;
  tiny?: TinyOptions;
  /** Join parts of one color. Default true. */
  merge?: boolean;
  /** Part names that stay their own part when merging (articulated components). */
  keep?: Iterable<string>;
  /** Share coincident vertices. Default true. */
  weld?: boolean;
  /** Weld tolerance in model units (default per part, `WELD_RATIO`). */
  weldTolerance?: number;
  /** Compute vertex normals at the end. Default false (the simplifier runs first and computes them after). */
  normals?: boolean;
}

export interface PrepareStats {
  partsIn: number;
  partsOut: number;
  trianglesIn: number;
  trianglesOut: number;
  verticesIn: number;
  verticesOut: number;
  /** Names of the parts the tiny-part step dropped. */
  dropped: string[];
  droppedTriangles: number;
  /** Tiny-part threshold in model units (0 when the step is off). */
  tinyThreshold: number;
}

/** The steps before simplification, in order: drop tiny parts, merge by color, weld, and (optionally) normals. */
export function prepareMeshDoc(doc: MeshDoc, options: PrepareOptions = {}): { doc: MeshDoc; stats: PrepareStats } {
  const stats: PrepareStats = {
    partsIn: doc.parts.length,
    partsOut: 0,
    trianglesIn: docTriangles(doc),
    trianglesOut: 0,
    verticesIn: docVertices(doc),
    verticesOut: 0,
    dropped: [],
    droppedTriangles: 0,
    tinyThreshold: 0,
  };
  let d = doc;
  if (options.dropTiny ?? true) {
    const r = dropTinyParts(d, options.tiny);
    d = r.doc;
    stats.dropped = r.dropped;
    stats.droppedTriangles = r.droppedTriangles;
    stats.tinyThreshold = r.threshold;
  }
  if (options.merge ?? true) d = mergeByColor(d, { keep: options.keep });
  if (options.weld ?? true) d = weldDoc(d, options.weldTolerance);
  if (options.normals) d = withNormals(d);
  stats.partsOut = d.parts.length;
  stats.trianglesOut = docTriangles(d);
  stats.verticesOut = docVertices(d);
  return { doc: d, stats };
}
