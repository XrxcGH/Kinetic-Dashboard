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
//
// Node-importable: three's DOM-free classes, zustand, and pure modules (relative runtime imports carry .ts); the native
// bridge (lib/ipc.ts) loads only when a GLB or the info is read.
import { Group, type Mesh, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { create } from 'zustand';
import type { OfficialFieldInfo } from '../../../shared/ipc.ts';
import { mat4Chain, mat4Scale, type Mat4 } from '../../../shared/robot3dFrames.ts';
import { field3dPreset, type Field3dPreset } from './fieldModel.ts';
import { disposeObject } from './renderer.ts';
import { meshoptDecoder } from './robotMesh.ts';
import { INCHES_PER_WORLD, pedroToWorldMatrix } from './sceneFrame.ts';

/** Plain messages (sentence case, American English; the copy lint reads these constants). */
export const OFFICIAL_FIELD_MESSAGES = {
  loadFailed: 'The official field could not be loaded, so the view shows Kinetic’s field. Import it again, or turn it off.',
  desktopOnly: 'Importing the official field works in the Kinetic desktop app.',
} as const;

/** localStorage: { [presetId]: true } for the presets whose official field is on. */
export const OFFICIAL_FIELD_KEY = 'kinetic.field3d.officialField';

// ---------------------------------------------------------------------------------------------------------------
// Placement (pure)
// ---------------------------------------------------------------------------------------------------------------

/** The official CAD frame (inches) to Pedro inches, column-major: px = X + H, py = H - Z, pz = Y. */
export function officialCadToPedroMatrix(halfSize: number): Mat4 {
  return [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, halfSize, halfSize, 0, 1];
}

/** The GLB (official CAD frame, meters) to the world (meters, y up), for a scene of side S inches. */
export function officialGlbToWorldMatrix(preset: Pick<Field3dPreset, 'officialCad'>, S: number): Mat4 {
  return mat4Chain(pedroToWorldMatrix(S), officialCadToPedroMatrix(preset.officialCad.halfSize), mat4Scale(INCHES_PER_WORLD));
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

const BLANK: Omit<OfficialFieldPresetState, 'on'> = { info: null, checked: false, load: 'idle', message: '' };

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
    patchOfficialField(presetId, { info, checked: true });
    return info;
  } catch {
    patchOfficialField(presetId, { info: null, checked: true });
    return null;
  } finally {
    asking.delete(presetId);
  }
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

let loader: GLTFLoader | null = null;

async function gltfLoader(): Promise<GLTFLoader> {
  await meshoptDecoder.ready;
  if (!loader) {
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(meshoptDecoder as Parameters<GLTFLoader['setMeshoptDecoder']>[0]);
  }
  return loader;
}

/** Reads a GLB into a group placed in the world (see the file comment). Rejects when the bytes are not a readable glTF. */
export async function officialFieldObject(bytes: Uint8Array, preset: Pick<Field3dPreset, 'officialCad'>, S: number): Promise<Object3D> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const gltf = await (await gltfLoader()).parseAsync(copy.buffer, '');
  const root = new Group();
  root.name = 'field3d.official';
  const frame = new Group();
  frame.name = 'field3d.officialFrame';
  frame.matrixAutoUpdate = false;
  frame.matrix.fromArray(officialGlbToWorldMatrix(preset, S));
  gltf.scene.traverse((o: Object3D) => {
    if ((o as Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  frame.add(gltf.scene);
  root.add(frame);
  return root;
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
    const info = st.info;
    if (!info?.cached || !info.glbPath) return showNone();
    const S = opts.size();
    const key = `${presetId}|${info.glbPath}|${info.modified ?? 0}|${S}`;
    if (key === shown || key === pending || key === failed) return;
    pending = key;
    const mine = ++token;
    if (st.load !== 'loading') patchOfficialField(presetId, { load: 'loading', message: '' });
    glbBytes(info)
      .then((bytes) => officialFieldObject(bytes, preset, S))
      .then(
        (object) => {
          if (disposed || mine !== token) {
            disposeObject(object);
            return;
          }
          pending = null;
          failed = null;
          shown = key;
          opts.onObject(object);
          patchOfficialField(presetId, { load: 'loaded', message: '' });
        },
        () => {
          if (disposed || mine !== token) return;
          pending = null;
          failed = key;
          if (shown !== null) {
            shown = null;
            opts.onObject(null);
          }
          patchOfficialField(presetId, { load: 'error', message: OFFICIAL_FIELD_MESSAGES.loadFailed });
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
