/**
 * glTF 2.0 reader, binary (`.glb`) and JSON (`.gltf` with its `.bin` files), through glTF Transform (ROBOT3D-SPEC §1
 * and §3b, item 8 S5).
 *
 * One part per mesh primitive in the default scene, in scene order, with the node's world transform applied (so
 * quantized positions from `KHR_mesh_quantization` come out in meters). The part is named after its node (or its mesh);
 * a mesh with several primitives adds the material name. A part is `NOSIMPLIFY` when its node, its mesh, or any parent
 * node has that marker in its name (AdvantageScope's convention). Colors are the materials' base color factors,
 * converted from glTF's linear values to sRGB; textures are not sampled. `EXT_meshopt_compression` files (Kinetic's own
 * GLB, C8) are decoded; Draco files are refused with next steps.
 *
 * glTF is meters with Y up, so `units` is `m` and `upAxis` is `y`. Lines and points are skipped.
 */
import { GLB_BUFFER, Logger, WebIO } from '@gltf-transform/core';
import type { Document, JSONDocument, Mesh, Node, Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import {
  colorLinearToSrgb,
  DEFAULT_COLOR,
  decodeText,
  findResource,
  isNoSimplifyName,
  makeDoc,
  makePart,
  MeshFormatError,
  toBytes,
} from '../meshDoc.ts';
import type { BinaryInput, Color3, MeshDoc, MeshPart, ResourceMap } from '../meshDoc.ts';

// Messages for the import dialog (sentence case, American English; the copy lint reads these constants).
const NOT_GLTF = 'This file is not a glTF file. Export the model as GLB and try again.';
const GLB_CUT_SHORT = 'This GLB file is cut short. Export the model again.';
const OLD_GLTF = 'This glTF file is an old version that Kinetic cannot read. Export it as glTF 2.0 (GLB).';
const DRACO = 'This glTF file uses Draco compression, which Kinetic cannot read. Export it again without Draco.';
/** Followed by the missing file's name. */
const MISSING_FILE = 'This glTF file keeps its data in another file. Choose both files, or export one GLB file. Missing:';
const GLTF_UNREADABLE = 'Kinetic could not read this glTF file. Export the model again as GLB.';

export interface GltfOptions {
  /** The `.bin` files (and images, which are not needed) of a `.gltf`, by the URI the file uses. */
  resources?: ResourceMap;
}

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

const TRIANGLES = 4;
const TRIANGLE_STRIP = 5;
const TRIANGLE_FAN = 6;

/** Warning when lines or points were left out. */
const SKIPPED_LINES = 'Lines and points in this file were skipped.';

/** True when the bytes start with the GLB magic number. */
export function isGlb(data: BinaryInput): boolean {
  const b = toBytes(data);
  return b.byteLength >= 12 && new DataView(b.buffer, b.byteOffset, 12).getUint32(0, true) === GLB_MAGIC;
}

interface JsonDoc {
  json: GltfJson;
  resources: Record<string, Uint8Array>;
}

interface GltfJson {
  asset?: { version?: string };
  extensionsUsed?: string[];
  buffers?: { uri?: string }[];
  images?: { uri?: string }[];
  [key: string]: unknown;
}

/** The buffer URIs a `.gltf` needs that are not inside it (not `data:` URIs), so a picker can ask for them. */
export function gltfExternalFiles(data: BinaryInput | string): string[] {
  if (typeof data !== 'string' && isGlb(data)) return [];
  const json = parseJson(decodeText(data));
  return (json.buffers ?? []).map((b) => b.uri).filter((u): u is string => !!u && !u.startsWith('data:'));
}

function parseJson(text: string): GltfJson {
  try {
    const json: unknown = JSON.parse(text);
    if (json && typeof json === 'object' && !Array.isArray(json)) return json as GltfJson;
  } catch {
    // fall through to the refusal
  }
  throw new MeshFormatError(NOT_GLTF, 'notThisFormat');
}

function readGlb(bytes: Uint8Array): JsonDoc {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // GLB version 1 (glTF 1.0 binary) has a different chunk layout.
  if (view.getUint32(4, true) !== 2) throw new MeshFormatError(OLD_GLTF, 'unsupported');
  const length = Math.min(view.getUint32(8, true), bytes.byteLength);
  let json: GltfJson | null = null;
  const resources: Record<string, Uint8Array> = {};
  let p = 12;
  while (p + 8 <= length) {
    const size = view.getUint32(p, true);
    const type = view.getUint32(p + 4, true);
    const start = p + 8;
    if (start + size > length) throw new MeshFormatError(GLB_CUT_SHORT, 'truncated');
    const chunk = bytes.subarray(start, start + size);
    if (type === CHUNK_JSON) json = parseJson(decodeText(chunk));
    else if (type === CHUNK_BIN && !resources[GLB_BUFFER]) resources[GLB_BUFFER] = chunk;
    p = start + size + ((4 - (size % 4)) % 4);
  }
  if (!json) throw new MeshFormatError(NOT_GLTF, 'notThisFormat');
  return { json, resources };
}

let io: WebIO | null = null;

async function getIO(): Promise<WebIO> {
  await MeshoptDecoder.ready;
  if (!io) {
    io = new WebIO()
      .setLogger(new Logger(Logger.Verbosity.ERROR))
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  }
  return io;
}

/** Reads a GLB or glTF file. Throws a `MeshFormatError` with a sentence for the import dialog. */
export async function parseGltf(data: BinaryInput | string, options: GltfOptions = {}): Promise<MeshDoc> {
  const jsonDoc: JsonDoc =
    typeof data !== 'string' && isGlb(data) ? readGlb(toBytes(data)) : { json: parseJson(decodeText(data)), resources: {} };
  const { json } = jsonDoc;

  const version = String(json.asset?.version ?? '');
  if (!version.startsWith('2')) {
    throw new MeshFormatError(OLD_GLTF, 'unsupported');
  }
  if (json.extensionsUsed?.includes('KHR_draco_mesh_compression')) {
    throw new MeshFormatError(DRACO, 'unsupported');
  }
  for (const b of json.buffers ?? []) {
    if (!b.uri || b.uri.startsWith('data:') || b.uri in jsonDoc.resources) continue;
    const file = findResource(options.resources, b.uri);
    if (file === undefined) {
      throw new MeshFormatError(`${MISSING_FILE} ${b.uri}`, 'missingResource');
    }
    jsonDoc.resources[b.uri] = typeof file === 'string' ? new TextEncoder().encode(file) : toBytes(file);
  }
  // Images are not used; an empty placeholder keeps a missing one from failing the read.
  for (const img of json.images ?? []) {
    if (!img.uri || img.uri.startsWith('data:') || img.uri in jsonDoc.resources) continue;
    const file = findResource(options.resources, img.uri);
    jsonDoc.resources[img.uri] = file === undefined || typeof file === 'string' ? new Uint8Array(0) : toBytes(file);
  }

  let doc: Document;
  try {
    doc = await (await getIO()).readJSON(jsonDoc as unknown as JSONDocument);
  } catch (err) {
    throw new MeshFormatError(GLTF_UNREADABLE, 'unreadable', { cause: err });
  }
  return docFromGltf(doc);
}

function docFromGltf(doc: Document): MeshDoc {
  const root = doc.getRoot();
  const parts: MeshPart[] = [];
  let skipped = 0;
  const scene = root.getDefaultScene() ?? root.listScenes()[0] ?? null;

  const addMesh = (mesh: Mesh, matrix: ArrayLike<number> | null, nodeName: string, inheritedNoSimplify: boolean) => {
    const prims = mesh.listPrimitives();
    const base = nodeName || mesh.getName() || `Part ${parts.length + 1}`;
    const noSimplify = inheritedNoSimplify || isNoSimplifyName(mesh.getName());
    prims.forEach((prim, i) => {
      const part = partFromPrimitive(prim, matrix, prims.length > 1 ? `${base} (${prim.getMaterial()?.getName() || i + 1})` : base, noSimplify);
      if (part) parts.push(part);
      else skipped++;
    });
  };

  if (scene) {
    const visit = (node: Node, inherited: boolean) => {
      const flagged = inherited || isNoSimplifyName(node.getName());
      const mesh = node.getMesh();
      if (mesh) addMesh(mesh, node.getWorldMatrix(), node.getName(), flagged);
      for (const child of node.listChildren()) visit(child, flagged);
    };
    for (const node of scene.listChildren()) visit(node, false);
  } else {
    for (const mesh of root.listMeshes()) addMesh(mesh, null, '', false);
  }

  const warnings: string[] = [];
  if (skipped) warnings.push(SKIPPED_LINES);
  return makeDoc('gltf', parts, { units: 'm', upAxis: 'y', warnings });
}

function partFromPrimitive(prim: Primitive, matrix: ArrayLike<number> | null, name: string, noSimplify: boolean): MeshPart | null {
  const mode = prim.getMode();
  if (mode !== TRIANGLES && mode !== TRIANGLE_STRIP && mode !== TRIANGLE_FAN) return null;
  const pos = prim.getAttribute('POSITION');
  if (!pos) return null;
  const count = pos.getCount();
  const positions = new Float32Array(count * 3);
  const el = [0, 0, 0];
  const m = matrix;
  for (let i = 0; i < count; i++) {
    pos.getElement(i, el);
    const x = el[0], y = el[1], z = el[2];
    if (m) {
      positions[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
      positions[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      positions[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    } else {
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
    }
  }

  const source = prim.getIndices()?.getArray();
  let order: ArrayLike<number>;
  if (source) order = source;
  else {
    const seq = new Uint32Array(count);
    for (let i = 0; i < count; i++) seq[i] = i;
    order = seq;
  }
  const indices = toTriangles(order, mode);
  // A mirrored node (negative determinant) turns triangles inside out; swap two corners to keep them facing out.
  if (m && determinant3(m) < 0) {
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const t = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = t;
    }
  }
  if (!indices.length) return null;

  const factor = prim.getMaterial()?.getBaseColorFactor();
  const color: Color3 = factor ? colorLinearToSrgb([factor[0], factor[1], factor[2]]) : DEFAULT_COLOR;
  return makePart(name, positions, indices, { color, noSimplify: noSimplify || undefined });
}

function toTriangles(order: ArrayLike<number>, mode: number): Uint32Array {
  if (mode === TRIANGLES) return Uint32Array.from(order);
  const n = order.length;
  const out = new Uint32Array(Math.max(0, n - 2) * 3);
  let t = 0;
  for (let i = 0; i + 2 < n; i++) {
    let a: number, b: number, c: number;
    if (mode === TRIANGLE_FAN) {
      a = order[0];
      b = order[i + 1];
      c = order[i + 2];
    } else if (i % 2 === 0) {
      a = order[i];
      b = order[i + 1];
      c = order[i + 2];
    } else {
      a = order[i + 1];
      b = order[i];
      c = order[i + 2];
    }
    if (a === b || b === c || a === c) continue;
    out[t++] = a;
    out[t++] = b;
    out[t++] = c;
  }
  return out.slice(0, t);
}

function determinant3(m: ArrayLike<number>): number {
  return m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
}
