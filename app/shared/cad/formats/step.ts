/**
 * STEP and IGES reader (ROBOT3D-SPEC §1, item 8 S9 and C1).
 *
 * A thin wrapper over occt-import-js (OpenCascade compiled to WebAssembly, LGPL-2.1). The module is passed in, never
 * imported here: the desktop utility process (`electron/cad/cadWorker.ts`) loads it with its wasm read from disk, and the
 * node tests load the real package from node_modules or pass a fake. The browser dev server never reads STEP (C1).
 *
 * - `linearUnit: 'inch'`: occt converts every length to inches, whatever unit the file uses, so `MeshDoc.units` is
 *   `in` and the alignment step skips the unit guess.
 * - Part names come from the assembly tree: a mesh takes its node's name (the product name in the CAD program), then
 *   the mesh's own name, then the nearest named parent; a name used twice gets " 2", " 3", and so on, so every part
 *   can be picked on its own (articulated components and hiding go by name).
 * - Colors come from the B-rep faces: each face's color, else the mesh's color, else `DEFAULT_COLOR`. A mesh whose
 *   faces have more than one color is split into one part per color; the color with the most triangles keeps the plain
 *   name and the others add their hex color. occt reports linear colors (OpenCascade's `Quantity_Color`), and the mesh
 *   document holds sRGB, so they are converted with `linearToSrgb`.
 * - occt bakes every instance transform into the mesh positions (`fieldcad/tool/convert.mjs`), so parts are in the
 *   assembly's own frame.
 *
 * Pure and runtime-neutral apart from the injected module: no DOM, no `fs`, no `Buffer`.
 */
import {
  colorToHex,
  DEFAULT_COLOR,
  linearToSrgb,
  makeDoc,
  makePart,
  MeshFormatError,
  toBytes,
} from '../meshDoc.ts';
import type { BinaryInput, Color3, MeshDoc, MeshPart } from '../meshDoc.ts';

// Messages for the import dialog (sentence case, American English; the copy lint reads these constants).
const NOT_STEP = 'This file is not a STEP file. Export the model as STEP (AP214 or AP242) and try again.';
const NOT_IGES = 'This file is not an IGES file. Export the model as STEP or IGES and try again.';
const STEP_UNREADABLE =
  'This STEP file could not be read. Export it again from the CAD program as STEP AP214 or AP242, or export the model as STL.';
const IGES_UNREADABLE = 'This IGES file could not be read. Export the model as STEP or STL instead.';
const STEP_NO_SHAPES = 'This file has no solid shapes to import. Export the parts as solids, not as a drawing or a sketch.';
const SKIPPED_EMPTY = 'Some parts in this file had no surfaces and were skipped.';

/** The importer's version, part of every cache key: change it when the reader's output changes. */
export const STEP_READER_VERSION = 'step-1';

/** The occt-import-js release this reader is written for (`app/package.json`, item 8 S1). */
export const OCCT_VERSION = '0.0.23';

/** occt-import-js's triangulation parameters. */
export interface OcctParams {
  linearUnit?: 'millimeter' | 'centimeter' | 'meter' | 'inch' | 'foot';
  linearDeflectionType?: 'bounding_box_ratio' | 'absolute_value';
  linearDeflection?: number;
  angularDeflection?: number;
}

export interface OcctBrepFace {
  first: number;
  last: number;
  color: number[] | null;
}

export interface OcctMesh {
  name?: string;
  color?: number[];
  brep_faces?: OcctBrepFace[];
  attributes: { position: { array: ArrayLike<number> }; normal?: { array: ArrayLike<number> } };
  index: { array: ArrayLike<number> };
}

export interface OcctNode {
  name?: string;
  meshes?: number[];
  children?: OcctNode[];
}

export interface OcctResult {
  success: boolean;
  root?: OcctNode;
  meshes?: OcctMesh[];
}

/** The part of occt-import-js this reader calls (what `require('occt-import-js')()` resolves to). */
export interface OcctModule {
  ReadStepFile(content: Uint8Array, params: OcctParams | null): OcctResult;
  ReadIgesFile(content: Uint8Array, params: OcctParams | null): OcctResult;
}

/**
 * The triangulation used for every import: 0.1 percent of the model's size and 0.5 rad (`fieldcad/tool/convert.mjs`,
 * which read the whole field with it). The simplifier brings the triangle count down afterward.
 */
export const DEFAULT_TESSELLATION = {
  linearDeflectionType: 'bounding_box_ratio',
  linearDeflection: 0.001,
  angularDeflection: 0.5,
} as const satisfies OcctParams;

export interface StepOptions {
  /** Default `DEFAULT_TESSELLATION.linearDeflection` (a share of the model's size). */
  linearDeflection?: number;
  /** Default `DEFAULT_TESSELLATION.angularDeflection` (radians). */
  angularDeflection?: number;
  /** The name of a part when the file names none of its parents (usually the file name). Default `Part`. */
  name?: string;
}

/** The occt parameters for a read: always inches. */
export function occtParams(options: StepOptions = {}): OcctParams {
  return {
    linearUnit: 'inch',
    linearDeflectionType: DEFAULT_TESSELLATION.linearDeflectionType,
    linearDeflection: options.linearDeflection ?? DEFAULT_TESSELLATION.linearDeflection,
    angularDeflection: options.angularDeflection ?? DEFAULT_TESSELLATION.angularDeflection,
  };
}

// ------------------------------------------------------------------------------------------------ sniffing

function head(data: BinaryInput, n = 512): string {
  const bytes = toBytes(data).subarray(0, n);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

/** True when the bytes start like a STEP (ISO 10303-21) file. */
export function isStepFile(data: BinaryInput): boolean {
  return /^(?:\xef\xbb\xbf)?\s*ISO-10303-21\s*;/.test(head(data));
}

/** True when the first record reads like IGES: 80 columns with the start section letter `S` in column 73. */
export function isIgesFile(data: BinaryInput): boolean {
  const first = head(data, 200).split(/\r?\n/)[0] ?? '';
  return first.length >= 73 && first.length <= 82 && first[72] === 'S';
}

// ------------------------------------------------------------------------------------------------ reading

/** Reads a STEP file (`.step`, `.stp`) with an occt-import-js module. Throws a `MeshFormatError` with a sentence. */
export function parseStep(occt: OcctModule, data: BinaryInput, options: StepOptions = {}): MeshDoc {
  const bytes = toBytes(data);
  if (!isStepFile(bytes)) throw new MeshFormatError(NOT_STEP, 'notThisFormat');
  let result: OcctResult;
  try {
    result = occt.ReadStepFile(bytes, occtParams(options));
  } catch (e) {
    throw new MeshFormatError(STEP_UNREADABLE, 'unreadable', { cause: e });
  }
  if (!result || !result.success) throw new MeshFormatError(STEP_UNREADABLE, 'unreadable');
  return occtResultToDoc(result, 'step', options);
}

/** Reads an IGES file (`.iges`, `.igs`) with an occt-import-js module. Throws a `MeshFormatError` with a sentence. */
export function parseIges(occt: OcctModule, data: BinaryInput, options: StepOptions = {}): MeshDoc {
  const bytes = toBytes(data);
  if (!isIgesFile(bytes)) throw new MeshFormatError(NOT_IGES, 'notThisFormat');
  let result: OcctResult;
  try {
    result = occt.ReadIgesFile(bytes, occtParams(options));
  } catch (e) {
    throw new MeshFormatError(IGES_UNREADABLE, 'unreadable', { cause: e });
  }
  if (!result || !result.success) throw new MeshFormatError(IGES_UNREADABLE, 'unreadable');
  return occtResultToDoc(result, 'iges', options);
}

/**
 * An occt-import-js result as a mesh document (see the file comment for names and colors). Exported for the tests,
 * which pass hand-made results.
 */
export function occtResultToDoc(result: OcctResult, format: 'step' | 'iges', options: StepOptions = {}): MeshDoc {
  const meshes = result.meshes ?? [];
  const fallback = options.name?.trim() || 'Part';
  // Each mesh's name from the tree: its node's name, the mesh's own, or the nearest named parent.
  const names = new Array<string | null>(meshes.length).fill(null);
  const order: number[] = [];
  const walk = (node: OcctNode | undefined, parentName: string | null, depth: number): void => {
    if (!node || depth > 256) return;
    const own = cleanName(node.name);
    for (const m of node.meshes ?? []) {
      if (!Number.isInteger(m) || m < 0 || m >= meshes.length || names[m] !== null) continue;
      names[m] = own ?? cleanName(meshes[m].name) ?? parentName ?? fallback;
      order.push(m);
    }
    for (const c of node.children ?? []) walk(c, own ?? parentName, depth + 1);
  };
  walk(result.root, null, 0);
  // Meshes the tree does not reach still count, in file order.
  for (let m = 0; m < meshes.length; m++) {
    if (names[m] === null) {
      names[m] = cleanName(meshes[m].name) ?? fallback;
      order.push(m);
    }
  }

  const parts: MeshPart[] = [];
  let skipped = 0;
  for (const m of order) {
    const split = meshParts(meshes[m], names[m] ?? fallback);
    if (!split.length) skipped++;
    parts.push(...split);
  }
  const warnings: string[] = [];
  if (skipped) warnings.push(SKIPPED_EMPTY);
  if (!parts.length) throw new MeshFormatError(STEP_NO_SHAPES, 'empty');
  uniqueNames(parts);
  return makeDoc(format, parts, { units: 'in', upAxis: null, warnings });
}

function cleanName(name: string | undefined | null): string | null {
  const s = typeof name === 'string' ? name.trim() : '';
  return s ? s : null;
}

/** An occt color (linear, 0 to 1) as sRGB, or null. */
export function occtColor(c: number[] | null | undefined): Color3 | null {
  if (!Array.isArray(c) || c.length < 3 || !c.slice(0, 3).every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  return [linearToSrgb(clamp01(c[0])), linearToSrgb(clamp01(c[1])), linearToSrgb(clamp01(c[2]))];
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** One mesh as one part per face color (one part when every face has the same color). */
function meshParts(mesh: OcctMesh, name: string): MeshPart[] {
  const pos = mesh.attributes?.position?.array;
  const idx = mesh.index?.array;
  if (!pos || !idx || pos.length < 9 || idx.length < 3) return [];
  const positions = Float32Array.from(pos);
  const triangleCount = Math.floor(idx.length / 3);
  const meshColor = occtColor(mesh.color) ?? DEFAULT_COLOR;

  // The color of every triangle, from its face (faces list inclusive triangle ranges).
  const faces = mesh.brep_faces ?? [];
  const triColor = new Array<string>(triangleCount);
  const colors = new Map<string, Color3>();
  const keyOf = (c: Color3): string => {
    const k = colorToHex(c);
    if (!colors.has(k)) colors.set(k, c);
    return k;
  };
  const meshKey = keyOf(meshColor);
  triColor.fill(meshKey);
  for (const f of faces) {
    const c = occtColor(f.color);
    if (!c) continue;
    const k = keyOf(c);
    const first = Math.max(0, Math.floor(f.first));
    const last = Math.min(triangleCount - 1, Math.floor(f.last));
    for (let t = first; t <= last; t++) triColor[t] = k;
  }

  const counts = new Map<string, number>();
  for (const k of triColor) counts.set(k, (counts.get(k) ?? 0) + 1);
  if (counts.size === 1) {
    const [only] = counts.keys();
    return [makePart(name, positions, Uint32Array.from(idx, (v) => v >>> 0), { color: colors.get(only) })];
  }

  // Several colors: one part per color, each with only the vertices it uses.
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const out: MeshPart[] = [];
  for (const [k, n] of ranked) {
    const remap = new Map<number, number>();
    const outPos: number[] = [];
    const outIdx = new Uint32Array(n * 3);
    let w = 0;
    for (let t = 0; t < triangleCount; t++) {
      if (triColor[t] !== k) continue;
      for (let j = 0; j < 3; j++) {
        const v = idx[t * 3 + j] >>> 0;
        let r = remap.get(v);
        if (r === undefined) {
          r = remap.size;
          remap.set(v, r);
          outPos.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
        }
        outIdx[w++] = r;
      }
    }
    const partName = out.length === 0 ? name : `${name} ${k}`;
    out.push(makePart(partName, Float32Array.from(outPos), outIdx, { color: colors.get(k) }));
  }
  return out;
}

/** Makes part names unique in place: the second "Wheel" becomes "Wheel 2", the third "Wheel 3". */
export function uniqueNames(parts: MeshPart[]): void {
  const used = new Set<string>();
  const seen = new Map<string, number>();
  for (const p of parts) {
    if (!used.has(p.name)) {
      used.add(p.name);
      seen.set(p.name, 1);
      continue;
    }
    let n = seen.get(p.name) ?? 1;
    let candidate: string;
    do {
      n++;
      candidate = `${p.name} ${n}`;
    } while (used.has(candidate));
    seen.set(p.name, n);
    used.add(candidate);
    p.name = candidate;
  }
}
