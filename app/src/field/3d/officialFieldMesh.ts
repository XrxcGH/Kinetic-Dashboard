// FIRST's official field CAD in the 3D view (Robot 3D, item 8 S29, ROBOT3D-SPEC §3c). The user imports it on this
// computer (pages/field3d/OfficialFieldDialog.tsx, cad.importOfficialField); the main process keeps the GLB in
// <userData>/field-cad (electron/cad/officialField.ts). Kinetic never ships it: until the user imports it and turns it
// on, the view draws Kinetic's own field (fieldMesh.ts).
//
// - The store (`useOfficialField`): per preset, whether the user turned the official field on (kept on this computer),
//   what cad.officialFieldInfo said (imported or not, size, date), whether a view has loaded it, and a plain message.
//   The view and the dialog share it.
// - The binding (`bindOfficialField`): one per 3D view (the page's and each 3D Field widget's, Field3dView.tsx
//   Field3dScene). When the store says the official field is on and imported for the view's preset, it reads the GLB
//   (fs.readBinary) and hands the view a group to draw in place of the field meshes; when it is off, missing, or fails
//   to load, it hands back null and the view draws its own field again (never a blank field), with the message in the
//   store.
// - Placement: the GLB holds the CAD's own frame in meters (origin at the field center on the tile top, +X toward blue,
//   +Y up, +Z toward the audience). `officialGlbToWorldMatrix` scales it to inches, maps it to Pedro with the preset's
//   officialCad map (fieldModel.ts officialCadToPedro: px = X + H, py = H - Z, pz = Y), and then to the world
//   (sceneFrame.ts pedroToWorldMatrix).
// - A local glTF field (QB-G43): the user may import their own .glb or .gltf in place of the official CAD. It keeps its
//   named nodes, so field components (fieldComponents.ts) can move them, and its sidecar (field3d.local.json, or
//   <model>.field3d.json, next to the model) lists them. The renderer copies the model into the same <userData>/field-cad
//   (`local-field-<presetId>.glb`, a .gltf packed into one GLB with its buffers and images, and a `.json` that records it), so
//   it is never in a project, a repository, an export, or a log. Importing one kind clears the other: a preset shows one
//   field model. Placement is the official GLB's frame, in the sidecar's `modelUnits` (meters by default).
// - Omit game pieces (QB-G45): at import the user may give a name pattern; model nodes whose names contain any of its
//   comma-separated words (`*` matches any text, case ignored) are hidden. Field components and the nodes above them are
//   never hidden.
//
// Node-importable: three's DOM-free classes, zustand, and pure modules (relative runtime imports carry .ts); the native
// bridge (lib/ipc.ts) loads only when a GLB or the info is read.
import { Group, type Mesh, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { create } from 'zustand';
import type { OfficialFieldInfo } from '../../../shared/ipc.ts';
import type { LengthUnits } from '../../../shared/robot3d.ts';
import { INCHES_PER, mat4Chain, mat4Scale, type Mat4 } from '../../../shared/robot3dFrames.ts';
import { baseName, dirName, joinPath } from '../../lib/paths.ts';
import {
  activeFieldComponents, addFieldComponentsDriver, foundKey, parseFieldSidecar, protectedNodes, setLocalFieldComponents, FIELD_SIDECAR_NAME,
  FIELD_SIDECAR_SUFFIX, type FieldComponentDef, type FieldModelKind, type FieldNode, type LocalFieldSource,
} from './fieldComponents.ts';
import { field3dPreset, type Field3dPreset } from './fieldModel.ts';
import { disposeObject } from './renderer.ts';
import { meshoptDecoder } from './robotMesh.ts';
import { pedroToWorldMatrix } from './sceneFrame.ts';

/** Plain messages (sentence case, American English; the copy lint reads these constants). */
export const OFFICIAL_FIELD_MESSAGES = {
  loadFailed: 'The official field could not be loaded, so the view shows Kinetic’s field. Import it again, or turn it off.',
  localLoadFailed: 'Your field model could not be loaded, so the view shows Kinetic’s field. Import it again, or turn it off.',
  desktopOnly: 'Importing the official field works in the Kinetic desktop app.',
  notGlb: 'This file is not a GLB model. Export the field as .glb or .gltf, then import it again.',
  notGltf: 'This file is not a glTF model. Export the field as .glb or .gltf, then import it again.',
  unreadable: 'Kinetic could not read this model. Export it again as .glb or .gltf without Draco compression, then import it again.',
  tooBig: 'This model is larger than 32 MB. Export it with simpler meshes or smaller textures, then import it again.',
  outsideFolder: (uri: string) => `The model refers to ${uri}, outside its folder. Keep its files next to it, then import it again.`,
  sidecarUnreadable: (name: string) => `${name} is not valid JSON, so the field has no components from it.`,
} as const;

/** The file names of a local glTF field in <userData>/field-cad. */
export const LOCAL_FIELD_PREFIX = 'local-field-';
export const LOCAL_FIELD_FORMAT = 'kinetic.localField/1';
export const FIELD_CAD_FOLDER = 'field-cad';
/** The largest local model the view can read back (the desktop app's file read limit). */
export const LOCAL_FIELD_MAX_BYTES = 32 * 1024 * 1024;

/** localStorage: { [presetId]: true } for the presets whose official field is on. */
export const OFFICIAL_FIELD_KEY = 'kinetic.field3d.officialField';

// ---------------------------------------------------------------------------------------------------------------
// Placement (pure)
// ---------------------------------------------------------------------------------------------------------------

/** The official CAD frame (inches) to Pedro inches, column-major: px = X + H, py = H - Z, pz = Y. */
export function officialCadToPedroMatrix(halfSize: number): Mat4 {
  return [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, halfSize, halfSize, 0, 1];
}

/** The GLB (official CAD frame, in `units`: meters for the official import) to Pedro inches. */
export function officialGlbToPedroMatrix(preset: Pick<Field3dPreset, 'officialCad'>, units: LengthUnits = 'm'): Mat4 {
  return mat4Chain(officialCadToPedroMatrix(preset.officialCad.halfSize), mat4Scale(INCHES_PER[units]));
}

/** The GLB (official CAD frame, meters unless `units` says otherwise) to the world (meters, y up), for a scene of side S inches. */
export function officialGlbToWorldMatrix(preset: Pick<Field3dPreset, 'officialCad'>, S: number, units: LengthUnits = 'm'): Mat4 {
  return mat4Chain(pedroToWorldMatrix(S), officialGlbToPedroMatrix(preset, units));
}

/** True when the preset has an official field CAD to import (its officialCad block). */
export function officialFieldAvailable(presetId: string | undefined): boolean {
  return !!field3dPreset(presetId)?.officialCad;
}

// ---------------------------------------------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------------------------------------------

export type OfficialFieldLoad = 'idle' | 'loading' | 'loaded' | 'error';

export interface OfficialFieldPresetState {
  /** The user's choice (kept on this computer). */
  on: boolean;
  /** What cad.officialFieldInfo said, or null before it was asked (or outside the desktop app). */
  info: OfficialFieldInfo | null;
  /** True once the info was asked (or cannot be: a plain browser). */
  checked: boolean;
  /** Whether a view has drawn it. */
  load: OfficialFieldLoad;
  /** A plain line for the dialog ('' when all is well). */
  message: string;
  /** The local glTF field (QB-G43), or null; it is drawn in place of the official import. */
  local: LocalFieldInfo | null;
  /** Parts the omit pattern hid in the model drawn last. */
  omitted: number;
  /** Bumped to read the local model and its sidecar again. */
  localRev: number;
}

/** A local glTF field (its .json in <userData>/field-cad, with the path of the copy). */
export interface LocalFieldInfo {
  presetId: string;
  /** The copy in <userData>/field-cad (always a GLB). */
  path: string;
  /** The kind of the file the user chose. */
  kind: 'glb' | 'gltf';
  /** The file the user chose (its name, and its path there for the sidecar). */
  sourceName: string;
  sourcePath: string;
  bytes: number;
  modified: number;
  /** The sidecar found next to the model at import ('' for none), and its contents then (used if it is gone later). */
  sidecarPath: string;
  sidecar: unknown;
  /** The omit pattern (QB-G45). */
  omit: string;
}

interface OfficialFieldStore {
  presets: Record<string, OfficialFieldPresetState>;
}

function readOn(): Record<string, boolean> {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(OFFICIAL_FIELD_KEY) : null;
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Record<string, boolean> = {};
    for (const [k, on] of Object.entries(v as Record<string, unknown>)) if (on === true) out[k] = true;
    return out;
  } catch {
    return {};
  }
}

function writeOn(presets: Record<string, OfficialFieldPresetState>) {
  const out: Record<string, boolean> = {};
  for (const [k, s] of Object.entries(presets)) if (s.on) out[k] = true;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(OFFICIAL_FIELD_KEY, JSON.stringify(out));
  } catch {
    /* private mode: kept for this session */
  }
}

const savedOn = readOn();

export const useOfficialField = create<OfficialFieldStore>(() => ({ presets: {} }));

const BLANK: Omit<OfficialFieldPresetState, 'on'> = { info: null, checked: false, load: 'idle', message: '', local: null, omitted: 0, localRev: 0 };

/** A preset's state (a fresh one, off unless saved on, for a preset not seen yet). */
export function officialFieldState(presetId: string): OfficialFieldPresetState {
  return useOfficialField.getState().presets[presetId] ?? { ...BLANK, on: savedOn[presetId] === true };
}

/** Changes a preset's state (the audit states set made-up states the same way). */
export function patchOfficialField(presetId: string, patch: Partial<OfficialFieldPresetState>): void {
  useOfficialField.setState((s) => {
    const presets = { ...s.presets, [presetId]: { ...officialFieldState(presetId), ...patch } };
    if (patch.on !== undefined) writeOn(presets);
    return { presets };
  });
}

/** Turns the official field on or off for a preset (kept on this computer). */
export function setOfficialFieldOn(presetId: string, on: boolean): void {
  patchOfficialField(presetId, on ? { on } : { on, load: 'idle', message: '' });
}

/** New info after an import or a clear: the views load the new GLB, or go back to their own field. */
export function setOfficialFieldInfo(presetId: string, info: OfficialFieldInfo | null): void {
  dropBytes();
  patchOfficialField(presetId, { info, checked: true, load: 'idle', message: '' });
}

const asking = new Set<string>();

/** Asks the main process whether the preset's official field is imported (a plain browser has none). */
export async function refreshOfficialFieldInfo(presetId: string): Promise<OfficialFieldInfo | null> {
  if (asking.has(presetId)) return officialFieldState(presetId).info;
  asking.add(presetId);
  try {
    const { isElectron, native } = await import('../../lib/ipc.ts');
    if (!isElectron) {
      patchOfficialField(presetId, { info: null, checked: true });
      return null;
    }
    const info = await native.cad.officialFieldInfo(presetId);
    const local = await readLocalFieldInfo(presetId).catch(() => null);
    patchOfficialField(presetId, { info, local, checked: true });
    return info;
  } catch {
    patchOfficialField(presetId, { info: null, checked: true });
    return null;
  } finally {
    asking.delete(presetId);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The local glTF field (QB-G43): import, info, clear (renderer side, through the fs bridge)
// ---------------------------------------------------------------------------------------------------------------

/** The local field's file names: the model copy (by kind) and the .json that records it. */
export function localFieldFileNames(presetId: string): { glb: string; json: string } {
  const base = `${LOCAL_FIELD_PREFIX}${presetId}`;
  return { glb: `${base}.glb`, json: `${base}.json` };
}

/** The kind of a model file by its extension, or null. */
export function localFieldKind(file: string): 'glb' | 'gltf' | null {
  const m = /\.(glb|gltf)$/i.exec(file);
  return m ? (m[1].toLowerCase() as 'glb' | 'gltf') : null;
}

/** The sidecar paths looked for next to a model, in order. */
export function sidecarCandidates(modelPath: string): string[] {
  const dir = dirName(modelPath);
  const stem = baseName(modelPath).replace(/\.(glb|gltf)$/i, '');
  return [joinPath(dir, FIELD_SIDECAR_NAME), joinPath(dir, `${stem}${FIELD_SIDECAR_SUFFIX}`)];
}

/** True when bytes start with the GLB magic "glTF". */
export function isGlb(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 12 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46;
}

/** A glTF resource uri relative to the model's folder (no scheme, no absolute path, no ".."), decoded, or null. */
export function relativeResource(uri: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(uri) || uri.startsWith('/') || uri.startsWith('\\')) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(uri);
  } catch {
    return null;
  }
  if (rel.split(/[\\/]+/).some((p) => p === '..') || /^[A-Za-z]:/.test(rel)) return null;
  return rel;
}

function bytesOfBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

type GltfJson = {
  buffers?: { uri?: string; byteLength?: number }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number }[];
  images?: { uri?: string; mimeType?: string; bufferView?: number }[];
};

/**
 * A .gltf packed into one GLB: every buffer and image (a data uri, or a file relative to the model's folder read with
 * `readBinary`) goes into the binary chunk, so the copy needs nothing next to it. A file outside the folder is refused
 * with a plain sentence.
 */
export async function gltfToGlb(text: string, modelPath: string, readBinary: (p: string) => Promise<Uint8Array>): Promise<Uint8Array> {
  let json: GltfJson;
  try {
    json = JSON.parse(text) as GltfJson;
  } catch {
    throw new Error(OFFICIAL_FIELD_MESSAGES.notGltf);
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error(OFFICIAL_FIELD_MESSAGES.notGltf);
  const dir = dirName(modelPath);
  const load = async (uri: string): Promise<Uint8Array> => {
    if (uri.startsWith('data:')) {
      const comma = uri.indexOf(',');
      if (comma < 0) throw new Error(OFFICIAL_FIELD_MESSAGES.notGltf);
      const head = uri.slice(5, comma);
      const body = uri.slice(comma + 1);
      return head.endsWith(';base64') ? bytesOfBase64(body) : new TextEncoder().encode(decodeURIComponent(body));
    }
    const rel = relativeResource(uri);
    if (!rel) throw new Error(OFFICIAL_FIELD_MESSAGES.outsideFolder(uri));
    return readBinary(joinPath(dir, rel));
  };
  const parts: Uint8Array[] = [];
  let size = 0;
  const push = (bytes: Uint8Array): number => {
    const at = size;
    parts.push(bytes);
    size += bytes.byteLength;
    const pad = (4 - (size % 4)) % 4;
    if (pad) {
      parts.push(new Uint8Array(pad));
      size += pad;
    }
    return at;
  };
  const bases: number[] = [];
  for (const b of json.buffers ?? []) {
    if (typeof b.uri !== 'string') throw new Error(OFFICIAL_FIELD_MESSAGES.notGltf);
    bases.push(push(await load(b.uri)));
  }
  for (const v of json.bufferViews ?? []) {
    const base = bases[v.buffer];
    if (base === undefined) throw new Error(OFFICIAL_FIELD_MESSAGES.notGltf);
    v.byteOffset = (v.byteOffset ?? 0) + base;
    v.buffer = 0;
  }
  for (const im of json.images ?? []) {
    if (typeof im.uri !== 'string') continue;
    const ext = /\.(\w+)$/.exec(im.uri)?.[1]?.toLowerCase();
    const bytes = await load(im.uri);
    json.bufferViews ??= [];
    json.bufferViews.push({ buffer: 0, byteOffset: push(bytes), byteLength: bytes.byteLength });
    im.bufferView = json.bufferViews.length - 1;
    im.mimeType ??= ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/png';
    delete im.uri;
  }
  if (size > 0) json.buffers = [{ byteLength: size }];
  else delete json.buffers;
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  if (jsonPad) {
    const padded = new Uint8Array(jsonBytes.byteLength + jsonPad).fill(0x20);
    padded.set(jsonBytes);
    jsonBytes = padded;
  }
  const total = 12 + 8 + jsonBytes.byteLength + (size > 0 ? 8 + size : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.byteLength, true);
  dv.setUint32(16, CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  if (size > 0) {
    let at = 20 + jsonBytes.byteLength;
    dv.setUint32(at, size, true);
    dv.setUint32(at + 4, CHUNK_BIN, true);
    at += 8;
    for (const p of parts) {
      out.set(p, at);
      at += p.byteLength;
    }
  }
  return out;
}

async function fieldCadDir(): Promise<string> {
  const { native } = await import('../../lib/ipc.ts');
  return joinPath((await native.app.info()).userDataDir, FIELD_CAD_FOLDER);
}

/** The local field's info from its .json, or null when there is none (or outside the desktop app). */
export async function readLocalFieldInfo(presetId: string): Promise<LocalFieldInfo | null> {
  const { isElectron, native } = await import('../../lib/ipc.ts');
  if (!isElectron) return null;
  const dir = await fieldCadDir();
  const names = localFieldFileNames(presetId);
  const jsonPath = joinPath(dir, names.json);
  if (!(await native.fs.exists(jsonPath))) return null;
  const meta = JSON.parse(await native.fs.readText(jsonPath)) as Partial<LocalFieldInfo> & { format?: string; file?: string };
  if (meta.format !== LOCAL_FIELD_FORMAT || (meta.kind !== 'glb' && meta.kind !== 'gltf')) return null;
  const path = joinPath(dir, names.glb);
  const st = await native.fs.stat(path);
  if (!st || st.dir) return null;
  return {
    presetId,
    path,
    kind: meta.kind,
    sourceName: typeof meta.sourceName === 'string' ? meta.sourceName : '',
    sourcePath: typeof meta.sourcePath === 'string' ? meta.sourcePath : '',
    bytes: st.size,
    modified: st.modified,
    sidecarPath: typeof meta.sidecarPath === 'string' ? meta.sidecarPath : '',
    sidecar: meta.sidecar ?? null,
    omit: typeof meta.omit === 'string' ? meta.omit : '',
  };
}

async function writeLocalMeta(info: LocalFieldInfo): Promise<void> {
  const { native } = await import('../../lib/ipc.ts');
  const dir = await fieldCadDir();
  const meta = {
    format: LOCAL_FIELD_FORMAT,
    note: 'A field model imported on this computer. Kinetic keeps it here only: never in a project, a repository, an export, or a log.',
    presetId: info.presetId,
    kind: info.kind,
    file: baseName(info.path),
    sourceName: info.sourceName,
    sourcePath: info.sourcePath,
    sidecarPath: info.sidecarPath,
    sidecar: info.sidecar,
    omit: info.omit,
    importedAt: new Date().toISOString(),
  };
  await native.fs.writeText(joinPath(dir, localFieldFileNames(info.presetId).json), JSON.stringify(meta, null, 2));
}

/** Reads the sidecar next to a model (the first candidate that exists): its path and parsed JSON, or nothing. */
async function findSidecar(modelPath: string): Promise<{ path: string; raw: unknown } | null> {
  const { native } = await import('../../lib/ipc.ts');
  for (const p of sidecarCandidates(modelPath)) {
    if (!(await native.fs.exists(p))) continue;
    const text = await native.fs.readText(p);
    try {
      return { path: p, raw: JSON.parse(text) as unknown };
    } catch {
      return { path: p, raw: { unreadable: true } };
    }
  }
  return null;
}

/**
 * Imports a local .glb or .gltf for a preset (QB-G43): checks it reads, copies it into <userData>/field-cad with its
 * sidecar's contents and the omit pattern, and clears the preset's official import (one field model per preset).
 * Throws a plain sentence when it cannot.
 */
export async function importLocalField(presetId: string, file: string, omit: string): Promise<LocalFieldInfo> {
  const { native } = await import('../../lib/ipc.ts');
  const kind = localFieldKind(file);
  if (!kind) throw new Error(OFFICIAL_FIELD_MESSAGES.notGltf);
  const dir = await fieldCadDir();
  const names = localFieldFileNames(presetId);
  let data: Uint8Array;
  if (kind === 'glb') {
    data = await native.fs.readBinary(file);
    if (!isGlb(data)) throw new Error(OFFICIAL_FIELD_MESSAGES.notGlb);
  } else {
    data = await gltfToGlb(await native.fs.readText(file), file, (p) => native.fs.readBinary(p));
  }
  if (data.byteLength > LOCAL_FIELD_MAX_BYTES) throw new Error(OFFICIAL_FIELD_MESSAGES.tooBig);
  try {
    await parseGltf(data);
  } catch {
    throw new Error(OFFICIAL_FIELD_MESSAGES.unreadable);
  }
  const side = await findSidecar(file);
  await native.fs.mkdir(dir);
  const path = joinPath(dir, names.glb);
  await native.fs.writeBinary(path, data);
  const st = await native.fs.stat(path);
  const info: LocalFieldInfo = {
    presetId,
    path,
    kind,
    sourceName: baseName(file),
    sourcePath: file,
    bytes: st?.size ?? data.byteLength,
    modified: st?.modified ?? Date.now(),
    sidecarPath: side?.path ?? '',
    sidecar: side?.raw ?? null,
    omit: omit.trim(),
  };
  await writeLocalMeta(info);
  await native.cad.officialFieldClear(presetId).catch(() => undefined);
  return info;
}

/** Changes the omit pattern of the preset's local field (its .json), and draws the model again. */
export async function setLocalFieldOmit(presetId: string, omit: string): Promise<void> {
  const local = officialFieldState(presetId).local;
  if (!local || local.omit === omit.trim()) return;
  const next = { ...local, omit: omit.trim() };
  await writeLocalMeta(next);
  dropBytes();
  patchOfficialField(presetId, { local: next, load: 'idle', message: '' });
}

/** Reads the local field's sidecar again (from next to the model) and draws the model again. */
export async function reloadLocalFieldComponents(presetId: string): Promise<void> {
  const st = officialFieldState(presetId);
  const local = st.local;
  if (!local) return;
  const side = local.sourcePath ? await findSidecar(local.sourcePath).catch(() => null) : null;
  let next = local;
  if (side && (side.path !== local.sidecarPath || JSON.stringify(side.raw) !== JSON.stringify(local.sidecar))) {
    next = { ...local, sidecarPath: side.path, sidecar: side.raw };
    await writeLocalMeta(next).catch(() => undefined);
  }
  dropBytes();
  patchOfficialField(presetId, { local: next, localRev: st.localRev + 1, load: 'idle', message: '' });
}

/** Removes the preset's local field (to the Recycle Bin) and its components. */
export async function clearLocalField(presetId: string): Promise<void> {
  const { isElectron, native } = await import('../../lib/ipc.ts');
  if (isElectron) {
    const dir = await fieldCadDir();
    for (const n of Object.values(localFieldFileNames(presetId))) {
      const p = joinPath(dir, n);
      if (await native.fs.exists(p)) await native.fs.trash(p);
    }
  }
  dropBytes();
  setLocalFieldComponents(presetId, null);
  patchOfficialField(presetId, { local: null, omitted: 0, load: 'idle', message: '' });
}

/** New local info after an import (the official import is cleared at the same time). */
export function setLocalFieldInfo(presetId: string, local: LocalFieldInfo | null): void {
  dropBytes();
  patchOfficialField(presetId, { local, info: { presetId, cached: false }, checked: true, load: 'idle', message: '', omitted: 0 });
}

// ---------------------------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------------------------

const bytesCache = new Map<string, Promise<Uint8Array>>();

function dropBytes() {
  bytesCache.clear();
}

/** The GLB's bytes, read once per import for every view (fs.readBinary). */
function glbBytes(info: OfficialFieldInfo): Promise<Uint8Array> {
  const key = `${info.glbPath}|${info.modified ?? 0}`;
  let p = bytesCache.get(key);
  if (!p) {
    p = import('../../lib/ipc.ts').then(({ native }) => native.fs.readBinary(info.glbPath as string));
    bytesCache.set(key, p);
    p.catch(() => bytesCache.delete(key));
  }
  return p;
}

/** The local model's GLB bytes, read once per import for every view. */
function localBytes(info: LocalFieldInfo): Promise<Uint8Array> {
  const key = `${info.path}|${info.modified}`;
  let p = bytesCache.get(key);
  if (!p) {
    p = import('../../lib/ipc.ts').then(({ native }) => native.fs.readBinary(info.path));
    bytesCache.set(key, p);
    p.catch(() => bytesCache.delete(key));
  }
  return p;
}

let loader: GLTFLoader | null = null;

async function gltfLoader(): Promise<GLTFLoader> {
  await meshoptDecoder.ready;
  if (!loader) {
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(meshoptDecoder as Parameters<GLTFLoader['setMeshoptDecoder']>[0]);
  }
  return loader;
}

async function parseGltf(data: Uint8Array) {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return (await gltfLoader()).parseAsync(copy.buffer, '');
}

/**
 * A matcher for the omit pattern (QB-G45): comma-separated words, each matched anywhere in a node name, `*` for any
 * text, case ignored. Null for an empty pattern.
 */
export function omitMatcher(pattern: string): ((name: string) => boolean) | null {
  const words = pattern.split(',').map((w) => w.trim()).filter(Boolean);
  if (!words.length) return null;
  // a space and an underscore match each other: three's glTF loader spells a node's spaces as underscores
  const res = words.map((w) => new RegExp(w.split('*').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ _]/g, '[ _]')).join('.*'), 'i'));
  return (name) => !!name && res.some((r) => r.test(name));
}

/** Hides the nodes under `root` the pattern matches, never one in `keep`. Returns how many it hid (not counting nodes under a hidden one). */
export function omitNodes(root: Object3D, pattern: string, keep: ReadonlySet<unknown>): number {
  const match = omitMatcher(pattern);
  if (!match) return 0;
  let n = 0;
  const walk = (o: Object3D) => {
    for (const c of o.children) {
      if (!keep.has(c) && match(c.name)) {
        c.visible = false;
        n++;
        continue;
      }
      walk(c);
    }
  };
  walk(root);
  return n;
}

export interface FieldObjectOptions {
  /** The model's length unit (the official import is meters). */
  units?: LengthUnits;
  /** The omit pattern (QB-G45). */
  omit?: string;
  /** With a preset id, the field components of that preset move in the model (fieldComponents.ts). */
  presetId?: string;
  model?: FieldModelKind;
  /** The components (default: the preset's active ones for `model`). */
  components?: () => readonly FieldComponentDef[];
}

/** Reads a GLB into a group placed in the world (see the file comment). Rejects when it is not a readable glTF. */
export async function officialFieldObject(
  bytes: Uint8Array,
  preset: Pick<Field3dPreset, 'officialCad'>,
  S: number,
  opts: FieldObjectOptions = {},
): Promise<Object3D> {
  const gltf = await parseGltf(bytes);
  const root = new Group();
  root.name = 'field3d.official';
  const frame = new Group();
  frame.name = 'field3d.officialFrame';
  frame.matrixAutoUpdate = false;
  frame.matrix.fromArray(officialGlbToWorldMatrix(preset, S, opts.units));
  gltf.scene.traverse((o: Object3D) => {
    if ((o as Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  frame.add(gltf.scene);
  root.add(frame);
  const presetId = opts.presetId;
  const model = opts.model ?? 'official';
  const components = opts.components ?? (presetId ? () => activeFieldComponents(presetId, model) : null);
  let omitted = 0;
  if (opts.omit) omitted = omitNodes(gltf.scene, opts.omit, protectedNodes(gltf.scene as unknown as FieldNode, components?.() ?? []));
  root.userData.omitted = omitted;
  if (components) {
    addFieldComponentsDriver({
      root: frame,
      rootToPedro: officialGlbToPedroMatrix(preset, opts.units),
      size: S,
      components,
      foundKey: presetId ? foundKey(presetId, model) : '',
    });
  }
  return root;
}

/** The sidecar of a local field as the components store keeps it (read from next to the model, else the copy). */
async function localSidecar(info: LocalFieldInfo): Promise<LocalFieldSource | null> {
  let raw = info.sidecar;
  let path = info.sidecarPath;
  if (info.sourcePath) {
    const side = await findSidecar(info.sourcePath).catch(() => null);
    if (side) {
      raw = side.raw;
      path = side.path;
    }
  }
  if (!path || raw === null || raw === undefined) return null;
  const name = baseName(path);
  if (typeof raw === 'object' && (raw as { unreadable?: unknown }).unreadable === true && Object.keys(raw as object).length === 1) {
    return { list: [], errors: [OFFICIAL_FIELD_MESSAGES.sidecarUnreadable(name)], modelUnits: 'm', name };
  }
  return { ...parseFieldSidecar(raw), name };
}

/** A local field's group, with its sidecar's components in the store first. */
async function localFieldObject(info: LocalFieldInfo, preset: Pick<Field3dPreset, 'officialCad'>, S: number): Promise<Object3D> {
  const side = await localSidecar(info);
  setLocalFieldComponents(info.presetId, side);
  const data = await localBytes(info);
  return officialFieldObject(data, preset, S, { units: side?.modelUnits ?? 'm', omit: info.omit, presetId: info.presetId, model: 'local' });
}

export interface OfficialFieldBinding {
  /** Forgets what is shown (the view dropped it) and checks again. */
  reset(): void;
  dispose(): void;
}

export interface OfficialFieldBindingOptions {
  presetId(): string;
  /** The view's field side, inches. */
  size(): number;
  /** Draw this in place of the field meshes (the view owns it from then on), or null for the field meshes. */
  onObject(object: Object3D | null): void;
}

/** One view's link to the store (see the file comment). */
export function bindOfficialField(opts: OfficialFieldBindingOptions): OfficialFieldBinding {
  let disposed = false;
  let token = 0;
  let shown: string | null = null;
  let pending: string | null = null;
  let failed: string | null = null;

  const showNone = () => {
    token++;
    pending = null;
    if (shown === null) return;
    shown = null;
    opts.onObject(null);
  };

  const sync = () => {
    if (disposed) return;
    const presetId = opts.presetId();
    const preset = field3dPreset(presetId);
    const st = officialFieldState(presetId);
    if (!preset?.officialCad || !st.on) {
      // turning it on again tries a failed GLB again
      failed = null;
      return showNone();
    }
    if (!st.checked) {
      void refreshOfficialFieldInfo(presetId);
      return;
    }
    const local = st.local;
    const info = st.info;
    if (local ? !local.path : !info?.cached || !info.glbPath) return showNone();
    const S = opts.size();
    const key = local
      ? `local|${presetId}|${local.path}|${local.modified}|${local.omit}|${st.localRev}|${S}`
      : `${presetId}|${info?.glbPath}|${info?.modified ?? 0}|${S}`;
    if (key === shown || key === pending || key === failed) return;
    pending = key;
    const mine = ++token;
    if (st.load !== 'loading') patchOfficialField(presetId, { load: 'loading', message: '' });
    const made = local
      ? localFieldObject(local, preset, S)
      : glbBytes(info as OfficialFieldInfo).then((bytes) => officialFieldObject(bytes, preset, S, { presetId, model: 'official' }));
    made.then(
      (object) => {
        if (disposed || mine !== token) {
          disposeObject(object);
          return;
        }
        pending = null;
        failed = null;
        shown = key;
        opts.onObject(object);
        const omitted = typeof object.userData.omitted === 'number' ? object.userData.omitted : 0;
        patchOfficialField(presetId, { load: 'loaded', message: '', omitted });
      },
      () => {
        if (disposed || mine !== token) return;
        pending = null;
        failed = key;
        if (shown !== null) {
          shown = null;
          opts.onObject(null);
        }
        patchOfficialField(presetId, { load: 'error', message: local ? OFFICIAL_FIELD_MESSAGES.localLoadFailed : OFFICIAL_FIELD_MESSAGES.loadFailed });
      },
    );
  };

  const unsubscribe = useOfficialField.subscribe(sync);
  sync();
  return {
    reset() {
      token++;
      shown = null;
      pending = null;
      sync();
    },
    dispose() {
      disposed = true;
      token++;
      unsubscribe();
    },
  };
}
