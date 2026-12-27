// The robot model being aligned and saved on the 3D Field page (ROBOT3D-SPEC §1 "Output"): a
// zustand store with the current model (its GLB bytes, its name, and its CAD cache key in the desktop app), its sidecar
// robot3d.json (alignment, quality, the part list with hidden parts, and the points of interest), the align step's
// choices, whether anything is not saved yet (`dirty`), and Save.
//
// - Where a model comes from: the model an Import CAD just showed (`adoptPreview`: the desktop app exports it into
//   <userData>/cad-preview/ to show it, importClient.ts; its cache key is the newest cache entry with its name, since
//   showing it used that entry last), or the saved model (`openSaved`), or any caller with the bytes (`setModel`).
// - Save (`save`) writes robot.glb and robot3d.json into <project>/TeamCode/src/main/assets/kinetic/robot/ when a
//   project folder with a TeamCode folder is set (Settings), else into <userData>/robot3d/ (`resolveSaveTarget`). The
//   GLB goes through cad.export with the align step's choices (CadExportOptions.alignment, W16-e) when the folder has
//   no GLB of this model in these units yet; a change that only touches robot3d.json (hidden parts, points, the turn,
//   the floor, or the origin) writes robot3d.json alone. The saved GLB's size is kept, with a warning above 5 MB (C8:
//   the file ships inside the robot app).
// - Points of interest (W16-f): `poiStore.ts` reads and writes them here while this model is the one shown; once the
//   model is saved, each change to the points is written into the saved robot3d.json by itself (`POI_AUTOSAVE_MS`).
// - The GLB keeps the meters it was written with (`glbUnits`), so the view gets the alignment with those units
//   (`displaySidecar`): the alignment's matrix takes the file's own numbers, whatever units they are read in.
//
// The align math twin. shared/cad/align.ts imports glbWrite.ts (for metersPerUnit), whose meshoptimizer encoder starts
// its WebAssembly as soon as it loads, and the renderer's Content-Security-Policy refuses WebAssembly (scripts/csp.mjs),
// so the renderer cannot import align.ts. The functions the align step needs are copied below unchanged (`alignTwin`),
// and tests/robot3d/modelStore.test.mjs checks them against align.ts on many inputs. A save that writes the GLB records
// the worker's alignment (cadWorker.ts runs align.ts's alignModel with the same choices on the cached model); a save
// that writes robot3d.json alone records the twin's, measured on the shown GLB (the same math on the simplified shape).
//
// Node-importable: zustand and pure modules only (relative runtime imports carry .ts); the file and CAD calls go
// through `ModelStoreIo` (`setModelStoreIo`, which the align step sets in the desktop app); three.js loads only inside
// `decodeModelGeometry`.
import { create } from 'zustand';
import { defaultAlignment, emptyRobot3d, LENGTH_UNITS, parseRobot3d, robot3dToJson } from '../../../shared/robot3d.ts';
import type { Alignment, LengthUnits, Poi, Robot3d, UpAxis, Vec3 } from '../../../shared/robot3d.ts';
import {
  frameCenterToTracking, INCHES_PER, mat4Chain, mat4RotationX, mat4RotationZ, mat4Scale, mat4TransformPoint, mat4Translation, normalize, vecLength,
} from '../../../shared/robot3dFrames.ts';
import type { Mat4, TrackingOffset } from '../../../shared/robot3dFrames.ts';
import type { BBox, Point3 } from '../../../shared/cad/meshDoc.ts';
import type { AlignInput, AlignResult, ForwardAxis, FrameSize, UnitGuess, UnitGuessOptions } from '../../../shared/cad/align.ts';
import type { CadCacheInfo, CadExportAlignment, CadExportOptions, CadExportResult } from '../../../shared/ipc.ts';
import { modelNameOf, newJobId } from './import/importProgress.ts';

// ------------------------------------------------------------------------------------------------ places and limits

/** The saved model's file names (KineticRobot.FILE_NAME for the sidecar). */
export const MODEL_GLB_NAME = 'robot.glb';
export const MODEL_SIDECAR_NAME = 'robot3d.json';
/** The folder in an FTC project the model is saved in (the robot app's assets; KineticRobot.ASSET_PATH's folder). */
export const MODEL_PROJECT_FOLDER = 'TeamCode/src/main/assets/kinetic/robot';
/** The folder under the app data folder when no project folder is set. */
export const MODEL_APP_FOLDER = 'robot3d';
/** Where the desktop import exports the model it shows (importClient.ts PREVIEW_FOLDER and PREVIEW_GLB). */
export const MODEL_PREVIEW_FOLDER = 'cad-preview';
export const MODEL_PREVIEW_GLB = 'preview.glb';
/** The GLB size above which the align step warns (shared/cad/glbWrite.ts GLB_WARN_BYTES). */
export const MODEL_WARN_BYTES = 5 * 1024 * 1024;
/** "Hide parts smaller than" starts at this size (inches). */
export const TINY_PART_DEFAULT_IN = 1;
/** A change to the points of a saved model is written this long after the last one (ms). */
export const POI_AUTOSAVE_MS = 400;
/** glTF meters per model unit (shared/cad/glbWrite.ts metersPerUnit). */
export const METERS_PER_UNIT: Record<LengthUnits, number> = { m: 1, mm: 0.001, in: 0.0254 };

/** Messages (sentence case, American English; the copy lint reads these constants). */
export const MODEL_TEXT = {
  noDesktop: 'Saving the model needs the Kinetic desktop app.',
  noModel: 'There is no model to save. Import a CAD file first.',
  needImport: 'Kinetic needs the original CAD file to save the model in other units. Import the file again, then save.',
  previewMissing: 'Kinetic could not find the model it just showed. Import the CAD file again.',
  savedMissing: 'No saved model was found in this folder.',
  sidecarUnreadable: 'The saved robot3d.json could not be read. Move it out of the folder, then save the model again.',
  canceled: 'Saving was canceled. Nothing was changed.',
  autosaveFailed: 'The points could not be written to the saved robot3d.json. Save the model again.',
} as const;

// ------------------------------------------------------------------------------------------------ the align math twin
// Copied from shared/cad/align.ts unchanged (see the file comment); tests/robot3d/modelStore.test.mjs checks each one
// against align.ts.

const SIZE_TOLERANCE_IN = 1;
const DEFAULT_FRAME_IN = 18;
/** shared/cad/align.ts UNIT_GUESS_SURE_FACTOR. */
export const UNIT_GUESS_SURE_FACTOR = 3;
const FACE_MIN_HORIZONTAL = Math.sin((10 * Math.PI) / 180);
const FORWARD_AXES: readonly ForwardAxis[] = ['+x', '-x', '+y', '-y', '+z', '-z'];
const AXIS_VECTORS: Record<ForwardAxis, Vec3> = {
  '+x': [1, 0, 0],
  '-x': [-1, 0, 0],
  '+y': [0, 1, 0],
  '-y': [0, -1, 0],
  '+z': [0, 0, 1],
  '-z': [0, 0, -1],
};
const EPS = 1e-9;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pos = (v: unknown): v is number => fin(v) && v > 0;

function boxIsEmpty(b: BBox): boolean {
  return !(b.min[0] <= b.max[0] && b.min[1] <= b.max[1] && b.min[2] <= b.max[2]);
}

function boxSize(b: BBox): Point3 {
  if (boxIsEmpty(b)) return [0, 0, 0];
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
}

function bboxCorners(b: BBox): Point3[] {
  const out: Point3[] = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) out.push([x, y, z]);
  return out;
}

function transformBBox(m: Mat4, b: BBox): BBox {
  if (boxIsEmpty(b)) return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  return pointsBox(bboxCorners(b).map((c) => mat4TransformPoint(m, c)));
}

function transformPositionsBBox(m: Mat4, parts: Iterable<ArrayLike<number>>): BBox {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const p of parts) {
    for (let i = 0; i + 2 < p.length; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2];
      const tx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const ty = m[1] * x + m[5] * y + m[9] * z + m[13];
      const tz = m[2] * x + m[6] * y + m[10] * z + m[14];
      if (tx < x0) x0 = tx;
      if (tx > x1) x1 = tx;
      if (ty < y0) y0 = ty;
      if (ty > y1) y1 = ty;
      if (tz < z0) z0 = tz;
      if (tz > z1) z1 = tz;
    }
  }
  return { min: [x0, y0, z0], max: [x1, y1, z1] };
}

function pointsBox(points: readonly Point3[]): BBox {
  const min: Point3 = [Infinity, Infinity, Infinity];
  const max: Point3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let k = 0; k < 3; k++) {
      if (p[k] < min[k]) min[k] = p[k];
      if (p[k] > max[k]) max[k] = p[k];
    }
  }
  return { min, max };
}

function planSides(b: BBox, upAxis: UpAxis = 'z'): [number, number] {
  const [x, y, z] = boxSize(b);
  return upAxis === 'y' ? [x, z] : [x, y];
}

function frameMaxSide(frame: FrameSize | null | undefined): number {
  const w = frame && pos(frame.w) ? frame.w : 0;
  const l = frame && pos(frame.l) ? frame.l : 0;
  return Math.max(w, l) || DEFAULT_FRAME_IN;
}

function guessUnits(bbox: BBox, frame?: FrameSize | null, options: UnitGuessOptions = {}): UnitGuess {
  const target = frameMaxSide(frame);
  const side = Math.max(...planSides(bbox, options.upAxis ?? 'z'));
  const known = options.known;
  if (known && LENGTH_UNITS.includes(known)) {
    return { units: known, guessed: false, sure: true, ratio: side > 0 ? (side * INCHES_PER[known]) / target : null };
  }
  if (!(side > 0) || !Number.isFinite(side)) return { units: 'in', guessed: true, sure: false, ratio: null };
  let best: LengthUnits = 'in';
  let bestScore = Infinity;
  for (const u of LENGTH_UNITS) {
    const score = Math.abs(Math.log((side * INCHES_PER[u]) / target));
    if (score < bestScore) {
      bestScore = score;
      best = u;
    }
  }
  const ratio = (side * INCHES_PER[best]) / target;
  return { units: best, guessed: true, sure: ratio <= UNIT_GUESS_SURE_FACTOR && ratio >= 1 / UNIT_GUESS_SURE_FACTOR, ratio };
}

function resolveUpAxis(stated: UpAxis | null | undefined): UpAxis {
  return stated === 'y' ? 'y' : 'z';
}

function upAxisMatrix(upAxis: UpAxis): Mat4 {
  return upAxis === 'y' ? mat4RotationX(Math.PI / 2) : mat4Chain();
}

function forwardAxisVector(axis: ForwardAxis): Vec3 {
  return [...AXIS_VECTORS[axis]] as Vec3;
}

function forwardAxesFor(upAxis: UpAxis): ForwardAxis[] {
  return FORWARD_AXES.filter((a) => !a.endsWith(upAxis));
}

function upVector(upAxis: UpAxis): Vec3 {
  return upAxis === 'y' ? [0, 1, 0] : [0, 0, 1];
}

function planPart(v: readonly number[], upAxis: UpAxis): Vec3 {
  const u = upVector(upAxis);
  const d = v[0] * u[0] + v[1] * u[1] + v[2] * u[2];
  return [v[0] - d * u[0], v[1] - d * u[1], v[2] - d * u[2]];
}

function forwardFromFaceNormal(normal: readonly number[], upAxis: UpAxis): Vec3 | null {
  if (!normal || normal.length < 3 || !normal.slice(0, 3).every(fin)) return null;
  const n = vecLength(normal);
  if (!(n > 0)) return null;
  const flat = planPart(normal, upAxis);
  if (vecLength(flat) / n < FACE_MIN_HORIZONTAL) return null;
  return normalize(flat);
}

function forwardYawRad(forward: readonly number[], upAxis: UpAxis): number {
  const flat = forwardFromFaceNormal(forward, upAxis);
  if (!flat) return 0;
  const d = mat4TransformPoint(upAxisMatrix(upAxis), flat);
  return -Math.atan2(d[1], d[0]);
}

function orientationMatrix(upAxis: UpAxis, forward: readonly number[]): Mat4 {
  return mat4Chain(mat4RotationZ(forwardYawRad(forward, upAxis)), upAxisMatrix(upAxis));
}

function forwardVector(f: ForwardAxis | readonly number[] | undefined): Vec3 {
  if (f === undefined) return [1, 0, 0];
  if (typeof f === 'string') return forwardAxisVector(f);
  return [f[0], f[1], f[2]];
}

function alignModel(input: AlignInput): AlignResult {
  const units = input.units;
  const upAxis = resolveUpAxis(input.upAxis);
  const forward = forwardFromFaceNormal(forwardVector(input.forward), upAxis) ?? [1, 0, 0];
  const floorOffsetIn = fin(input.floorOffsetIn) ? input.floorOffsetIn : 0;

  const turn = mat4Chain(orientationMatrix(upAxis, forward), mat4Scale(INCHES_PER[units]));
  const turned = input.positions ? transformPositionsBBox(turn, input.positions) : transformBBox(turn, input.bbox);
  const empty = boxIsEmpty(turned);
  const cx = input.centerIn && fin(input.centerIn.xIn) ? input.centerIn.xIn : empty ? 0 : (turned.min[0] + turned.max[0]) / 2;
  const cy = input.centerIn && fin(input.centerIn.yIn) ? input.centerIn.yIn : empty ? 0 : (turned.min[1] + turned.max[1]) / 2;
  const lowest = empty ? 0 : turned.min[2];

  const to = input.trackingOffset;
  const offset: TrackingOffset = { xIn: to && fin(to.xIn) ? to.xIn : 0, yIn: to && fin(to.yIn) ? to.yIn : 0 };
  const origin = frameCenterToTracking({ xIn: -cx, yIn: -cy }, offset);
  const shift = mat4Translation(origin.xIn, origin.yIn, -(lowest + floorOffsetIn));

  const matrix = mat4Chain(shift, turn).map((v) => (Math.abs(v) < 1e-12 ? 0 : v));
  const robotBBox: BBox = empty
    ? turned
    : {
        min: [turned.min[0] + origin.xIn, turned.min[1] + origin.yIn, turned.min[2] - lowest - floorOffsetIn],
        max: [turned.max[0] + origin.xIn, turned.max[1] + origin.yIn, turned.max[2] - lowest - floorOffsetIn],
      };
  return {
    alignment: { ...defaultAlignment(), matrix, units, upAxis, forward, floorOffsetIn },
    robotBBox,
  };
}

function inchText(v: number): string {
  const r = Math.round(v * 100) / 100;
  return `${Object.is(r, -0) ? 0 : r} in`;
}

function fits(len: number, wid: number, l: number, w: number): boolean {
  return Math.abs(len - l) <= SIZE_TOLERANCE_IN + EPS && Math.abs(wid - w) <= SIZE_TOLERANCE_IN + EPS;
}

function sizeCheck(bbox: BBox, frame: FrameSize | null | undefined, bumper: number | null | undefined): string | null {
  if (!frame || !pos(frame.w) || !pos(frame.l) || boxIsEmpty(bbox)) return null;
  const [len, wid] = boxSize(bbox);
  if (!fin(len) || !fin(wid)) return null;
  const b = pos(bumper) ? bumper : 0;
  const targets: FrameSize[] = [{ l: frame.l + 2 * b, w: frame.w + 2 * b }];
  if (b > 0) targets.push(frame);
  if (targets.some((t) => fits(len, wid, t.l, t.w))) return null;

  const outer = targets[0];
  const config = b > 0
    ? `the robot configuration says ${inchText(outer.l)} long and ${inchText(outer.w)} wide with bumpers`
    : `the robot configuration says ${inchText(outer.l)} long and ${inchText(outer.w)} wide`;
  const sizes = `The model is ${inchText(len)} long and ${inchText(wid)} wide, but ${config}.`;
  if (targets.some((t) => fits(wid, len, t.l, t.w))) {
    return `${sizes} It looks turned sideways, so check the forward direction.`;
  }
  const ratio = Math.max(len, wid) / Math.max(outer.l, outer.w);
  if (ratio > UNIT_GUESS_SURE_FACTOR || ratio < 1 / UNIT_GUESS_SURE_FACTOR) {
    return `${sizes} Check the units.`;
  }
  return `${sizes} Check the units, or update the frame size in the robot configuration.`;
}

/** shared/cad/align.ts's functions the align step uses, as copies the renderer can load (see the file comment). */
export const alignTwin = {
  alignModel,
  forwardAxesFor,
  forwardFromFaceNormal,
  guessUnits,
  resolveUpAxis,
  sizeCheck,
  transformPositionsBBox,
} as const;

// ------------------------------------------------------------------------------------------------ choices and geometry

/** Where the robot origin goes: the tracking point of the robot configuration (default), or the model's plan center. */
export type OriginChoice = 'tracking' | 'center';

/** The align step's choices (alignModel's input without the geometry). */
export interface AlignChoices {
  units: LengthUnits;
  upAxis: UpAxis;
  /** An axis of the model, or a direction from a picked face (model space). */
  forward: ForwardAxis | Vec3;
  floorOffsetIn: number;
  origin: OriginChoice;
  /** True once the units are settled (picked here, or the model was saved): the units question stays closed. */
  unitsConfirmed: boolean;
}

/** The model's own shape, read from its GLB (`decodeModelGeometry`), in the file's own numbers and axes. */
export interface ModelGeometry {
  bbox: BBox;
  /** x, y, z per vertex, one array per mesh. */
  positions: Float32Array[];
  /** Each part (GLB node) and the largest side of its box, in the file's own numbers. */
  parts: { name: string; size: number }[];
}

/** The axis whose unit vector is `v` (within 1e-9), or null. */
export function axisOf(v: readonly number[]): ForwardAxis | null {
  for (const a of FORWARD_AXES) {
    const u = AXIS_VECTORS[a];
    if (Math.abs(v[0] - u[0]) < 1e-9 && Math.abs(v[1] - u[1]) < 1e-9 && Math.abs(v[2] - u[2]) < 1e-9) return a;
  }
  return null;
}

/** The choices a stored alignment records (forward as an axis when it is one). */
export function choicesFromAlignment(a: Alignment, unitsConfirmed: boolean, origin: OriginChoice = 'tracking'): AlignChoices {
  const f = Array.isArray(a.forward) && a.forward.length === 3 ? a.forward : [1, 0, 0];
  return {
    units: a.units,
    upAxis: a.upAxis,
    forward: axisOf(f) ?? [f[0], f[1], f[2]],
    floorOffsetIn: fin(a.floorOffsetIn) ? a.floorOffsetIn : 0,
    origin,
    unitsConfirmed,
  };
}

/** alignModel's input for the choices and the shape (the origin at the tracking point, or the plan center). */
export function alignInputFor(geometry: ModelGeometry, choices: AlignChoices, tracking: TrackingOffset | null): AlignInput {
  return {
    bbox: geometry.bbox,
    positions: geometry.positions,
    units: choices.units,
    upAxis: choices.upAxis,
    forward: choices.forward,
    floorOffsetIn: choices.floorOffsetIn,
    trackingOffset: choices.origin === 'tracking' ? tracking : null,
  };
}

/** The choices as cad.export's alignment option (CadExportOptions.alignment). */
export function exportAlignmentFor(choices: AlignChoices, tracking: TrackingOffset | null): CadExportAlignment {
  const forward = typeof choices.forward === 'string' ? choices.forward : ([...choices.forward] as Vec3);
  return {
    units: choices.units,
    upAxis: choices.upAxis,
    forward,
    floorOffsetIn: choices.floorOffsetIn,
    trackingOffset: choices.origin === 'tracking' && tracking ? { xIn: tracking.xIn, yIn: tracking.yIn } : null,
  };
}

/** The sidecar the view gets: the alignment in the units the GLB's meters were written for (see the file comment). */
export function displaySidecar(sidecar: Robot3d, glbUnits: LengthUnits): Robot3d {
  return { ...sidecar, alignment: { ...sidecar.alignment, units: glbUnits } };
}

/** The model's box in the robot frame (inches) for an alignment. */
export function robotBBoxOf(geometry: ModelGeometry, alignment: Pick<Alignment, 'matrix'>): BBox {
  return transformPositionsBBox(alignment.matrix, geometry.positions);
}

/** The parts whose largest side is under `thresholdIn` inches in these units. */
export function tinyPartNames(geometry: ModelGeometry, units: LengthUnits, thresholdIn: number): string[] {
  if (!(thresholdIn > 0)) return [];
  const k = INCHES_PER[units];
  return geometry.parts.filter((p) => p.size * k < thresholdIn).map((p) => p.name);
}

/** A file size in words: "820 KB", "3.4 MB". */
export function sizeText(bytes: number): string {
  if (!(bytes >= 0)) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(Math.round((bytes / (1024 * 1024)) * 10) / 10).toFixed(1)} MB`;
}

/** True when a saved GLB of this size gets the 5 MB warning. */
export function glbTooBig(bytes: number | null | undefined): boolean {
  return typeof bytes === 'number' && bytes > MODEL_WARN_BYTES;
}

/**
 * The model's shape from its GLB (meters, written for `glbUnits`), back in the file's own numbers, with each part's
 * size. Parts are the GLB nodes named in `partNames` (the sidecar's part list); a mesh under none of them counts as
 * its own part. Loads three.js and robotMesh.ts's meshopt decoder (pure JavaScript) only when called.
 */
export async function decodeModelGeometry(bytes: ArrayBuffer | Uint8Array, glbUnits: LengthUnits, partNames: readonly string[] = []): Promise<ModelGeometry> {
  const [{ GLTFLoader }, { meshoptDecoder }, { Vector3 }] = await Promise.all([
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('./robotMesh.ts'),
    import('three'),
  ]);
  await meshoptDecoder.ready;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(meshoptDecoder as Parameters<typeof loader.setMeshoptDecoder>[0]);
  const buf = bytes instanceof ArrayBuffer ? bytes : bytes.slice().buffer;
  const gltf = await loader.parseAsync(buf, '');
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const k = 1 / METERS_PER_UNIT[glbUnits];
  const names = new Set(partNames);
  const sizes = new Map<string, BBox>();
  const positions: Float32Array[] = [];
  const all: BBox = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const v = new Vector3();
  root.traverse((o) => {
    const mesh = o as typeof o & { isMesh?: boolean; geometry?: { getAttribute(name: string): unknown } };
    if (!mesh.isMesh || !mesh.geometry) return;
    const attr = mesh.geometry.getAttribute('position') as Parameters<typeof v.fromBufferAttribute>[0] | undefined;
    if (!attr) return;
    let part = '';
    for (let x: typeof o | null = o; x && x !== root; x = x.parent) {
      const n = typeof x.userData.name === 'string' ? x.userData.name : x.name;
      if (names.has(n)) {
        part = n;
        break;
      }
    }
    if (!part) part = typeof o.userData.name === 'string' ? o.userData.name : o.name;
    const box = sizes.get(part) ?? { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    const out = new Float32Array(attr.count * 3);
    for (let i = 0; i < attr.count; i++) {
      v.fromBufferAttribute(attr, i).applyMatrix4(o.matrixWorld);
      const p = [v.x * k, v.y * k, v.z * k];
      out.set(p, i * 3);
      for (let a = 0; a < 3; a++) {
        if (p[a] < box.min[a]) box.min[a] = p[a];
        if (p[a] > box.max[a]) box.max[a] = p[a];
        if (p[a] < all.min[a]) all.min[a] = p[a];
        if (p[a] > all.max[a]) all.max[a] = p[a];
      }
    }
    sizes.set(part, box);
    positions.push(out);
  });
  const parts = [...sizes].map(([name, b]) => ({ name, size: Math.max(...boxSize(b)) }));
  return { bbox: all, positions, parts };
}

// ------------------------------------------------------------------------------------------------ files

/** Files and CAD calls (the desktop app's native API; a fake in the tests). */
export interface ModelStoreIo {
  /** The FTC project folder from Settings ('' when none). */
  projectDir(): Promise<string>;
  userDataDir(): Promise<string>;
  exists(path: string): Promise<boolean>;
  /** Creates a folder and its parents. */
  mkdir(path: string): Promise<void>;
  readText(path: string): Promise<string>;
  readBinary(path: string): Promise<Uint8Array>;
  writeText(path: string, text: string): Promise<void>;
  writeBinary(path: string, bytes: Uint8Array): Promise<void>;
  /** cad.export (absent in a browser). */
  cadExport?(key: string, options: CadExportOptions, destDir: string): Promise<CadExportResult>;
  /** cad.cacheInfo (absent in a browser). */
  cacheInfo?(): Promise<Pick<CadCacheInfo, 'entries'>>;
}

let io: ModelStoreIo | null = null;

/** Sets the file and CAD calls (null: none, as in a browser). */
export function setModelStoreIo(next: ModelStoreIo | null): void {
  io = next;
}

/** True when Save can run (the desktop app's calls are set). */
export function modelSaveAvailable(): boolean {
  return !!io;
}

/** Joins a folder and names with the folder's own separator ("\" for a Windows path written with it). */
export function joinPath(dir: string, ...names: string[]): string {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  let out = dir;
  for (const n of names.flatMap((x) => x.split('/'))) {
    if (!n) continue;
    out = out.endsWith(sep) ? out + n : out + sep + n;
  }
  return out;
}

export type SavePlace = 'project' | 'app';

export interface SaveTarget {
  place: SavePlace;
  dir: string;
  /** A project folder is set but has no TeamCode folder (so the model goes to the app data folder). */
  projectWithoutTeamCode: boolean;
}

/** The save folder: the project's assets when a project folder with TeamCode is set, else <userData>/robot3d. */
export function saveFolderFor(projectDir: string, hasTeamCode: boolean, userDataDir: string): SaveTarget {
  const project = projectDir.trim();
  if (project && hasTeamCode) return { place: 'project', dir: joinPath(project, MODEL_PROJECT_FOLDER), projectWithoutTeamCode: false };
  return { place: 'app', dir: joinPath(userDataDir, MODEL_APP_FOLDER), projectWithoutTeamCode: !!project };
}

/** Where Save writes now (reads the project folder setting). */
export async function resolveSaveTarget(files: ModelStoreIo): Promise<SaveTarget> {
  const project = ((await files.projectDir()) ?? '').trim();
  const hasTeamCode = project ? await files.exists(joinPath(project, 'TeamCode')).catch(() => false) : false;
  return saveFolderFor(project, hasTeamCode, await files.userDataDir());
}

/** The cache key of the model shown last under this name: the newest cache entry whose file has that name. */
export function pickCacheKey(entries: readonly { key: string; name?: string; modified: number }[], name: string): string | null {
  const want = name.trim();
  let best: { key: string; modified: number } | null = null;
  for (const e of entries) {
    if (!e.name || modelNameOf(e.name) !== want) continue;
    if (!best || e.modified > best.modified) best = e;
  }
  return best?.key ?? null;
}

// ------------------------------------------------------------------------------------------------ the store

/** Where the current model came from: an import just shown, the saved model, or a made-up model of the UI audit. */
export type ModelOrigin = 'import' | 'saved' | 'audit';

export interface CurrentModel {
  name: string;
  /** The GLB the view shows (and Save writes when the folder needs it and no cache key is known). */
  bytes: Uint8Array;
  /** The units the GLB's meters were written for. */
  glbUnits: LengthUnits;
  /** The CAD cache key (desktop import), or null. */
  key: string | null;
  origin: ModelOrigin;
}

export interface SavedState {
  place: SavePlace;
  dir: string;
  glbPath: string;
  jsonPath: string;
  /** The saved GLB's size. */
  bytes: number;
  /** The units the saved GLB's meters were written for. */
  glbUnits: LengthUnits;
  /** The robot3d.json on disk, as written. */
  sidecarText: string;
  /** When it was saved (ms since the epoch). */
  at: number;
}

export interface SetModelInput {
  name: string;
  bytes: Uint8Array | ArrayBuffer;
  /** The robot3d.json (parsed or as text). */
  sidecar: unknown;
  key?: string | null;
  origin: ModelOrigin;
  /** Default: the sidecar's alignment units. */
  glbUnits?: LengthUnits;
  /** The files on disk, for a model opened from its save folder. */
  saved?: SavedState | null;
}

export interface ModelStoreState {
  model: CurrentModel | null;
  /** Counts models: each setModel (and clear) changes it. */
  modelId: number;
  /** The current sidecar: the alignment Save writes (in the chosen units), the parts, and the points. */
  sidecar: Robot3d | null;
  choices: AlignChoices | null;
  /** 'choices': the alignment follows the choices; 'file': it stays as read or saved until a choice changes. */
  alignSource: 'choices' | 'file';
  /** The tracking point from the robot configuration (inches from the frame center), or null. */
  tracking: TrackingOffset | null;
  geometry: ModelGeometry | null;
  /** The model's box in the robot frame (inches), once the geometry is known. */
  robotBBox: BBox | null;
  /** The files on disk for this model, or null before the first save. */
  saved: SavedState | null;
  /** True when the current sidecar or GLB is not on disk. */
  dirty: boolean;
  saving: boolean;
  /** A plain message when the last save failed, else ''. */
  saveError: string;
  /** Counts replacements of the points not made through setPois (a model, a save); poiStore reloads on a change. */
  poisRev: number;
  /** Counts changes the view should show (alignment, hidden parts, a new GLB). */
  showRev: number;

  setModel(input: SetModelInput): void;
  clear(): void;
  setGeometry(modelId: number, geometry: ModelGeometry): void;
  setChoices(patch: Partial<AlignChoices>): void;
  setTracking(tracking: TrackingOffset | null): void;
  setPartsHidden(names: readonly string[], hidden: boolean): void;
  /** The points of the current model (from poiStore). Saved ones are written to disk on their own. */
  setPois(pois: readonly Poi[]): void;
  /**
   * Writes robot.glb and robot3d.json (see the file comment). Resolves true when they are on disk. `keep`: the points
   * and the components of the robot3d.json already in the folder stay when this model has none of its own.
   */
  save(opts?: { keep?: boolean }): Promise<boolean>;
  /** Takes the model an Import CAD just showed in the desktop app (from <userData>/cad-preview). */
  adoptPreview(name: string): Promise<boolean>;
  /** Opens the model saved in the save folder. */
  openSaved(): Promise<boolean>;
}

function bytesOf(b: Uint8Array | ArrayBuffer): Uint8Array {
  return b instanceof Uint8Array ? b : new Uint8Array(b);
}

function isDirty(sidecar: Robot3d | null, saved: SavedState | null): boolean {
  if (!sidecar) return false;
  return !saved || robot3dToJson(sidecar) !== saved.sidecarText;
}

/**
 * The written sidecar with this store's name (the model just imported names the file, not one saved there before), its
 * hidden parts, its points, and its components: never those of the model saved there before (cad.export keeps them).
 */
export function mergeSaved(written: Robot3d, ours: Robot3d): Robot3d {
  const hidden = new Set(ours.parts.filter((p) => p.hidden).map((p) => p.name));
  return {
    ...written,
    name: ours.name || written.name,
    parts: written.parts.map((p) => ({ ...p, hidden: hidden.has(p.name) })),
    pois: ours.pois,
    components: ours.components,
  };
}

function errorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

let autosaveTimer: ReturnType<typeof setTimeout> | null = null;

export const useModelStore = create<ModelStoreState>((set, get) => {
  /** The derived fields after a change of the sidecar, the geometry, or the saved files. */
  const derive = (s: Pick<ModelStoreState, 'sidecar' | 'geometry' | 'saved'>): Pick<ModelStoreState, 'dirty' | 'robotBBox'> => ({
    dirty: isDirty(s.sidecar, s.saved),
    robotBBox: s.geometry && s.sidecar ? robotBBoxOf(s.geometry, s.sidecar.alignment) : null,
  });

  /** The sidecar with the alignment of the current choices (when they lead and the shape is known). */
  const realigned = (s: ModelStoreState): Robot3d | null => {
    if (!s.sidecar || !s.geometry || !s.choices || s.alignSource !== 'choices') return s.sidecar;
    const { alignment } = alignModel(alignInputFor(s.geometry, s.choices, s.tracking));
    return { ...s.sidecar, alignment: { ...s.sidecar.alignment, ...alignment } };
  };

  /** Writes the points into the saved robot3d.json (a saved model's points save as they change). */
  const autosavePois = async () => {
    autosaveTimer = null;
    const s = get();
    const files = io;
    if (!files || !s.saved || !s.sidecar || s.saving) return;
    const onDisk = parseRobot3d(s.saved.sidecarText).value;
    if (!onDisk) return;
    const text = robot3dToJson({ ...onDisk, pois: s.sidecar.pois });
    if (text === s.saved.sidecarText) return;
    const modelId = s.modelId;
    try {
      await files.writeText(s.saved.jsonPath, text);
    } catch {
      if (get().modelId === modelId) set({ saveError: MODEL_TEXT.autosaveFailed });
      return;
    }
    const now = get();
    if (now.modelId !== modelId || !now.saved) return;
    const saved = { ...now.saved, sidecarText: text };
    set({ saved, saveError: now.saveError === MODEL_TEXT.autosaveFailed ? '' : now.saveError, ...derive({ ...now, saved }) });
  };

  return {
    model: null,
    modelId: 0,
    sidecar: null,
    choices: null,
    alignSource: 'file',
    tracking: null,
    geometry: null,
    robotBBox: null,
    saved: null,
    dirty: false,
    saving: false,
    saveError: '',
    poisRev: 0,
    showRev: 0,

    setModel(input) {
      const parsed = parseRobot3d(input.sidecar).value ?? emptyRobot3d(input.name);
      const sidecar: Robot3d = { ...parsed, name: parsed.name || input.name };
      const glbUnits = input.glbUnits ?? sidecar.alignment.units;
      const saved = input.saved ?? null;
      const s = get();
      set({
        model: { name: input.name.trim() || sidecar.name, bytes: bytesOf(input.bytes), glbUnits, key: input.key ?? null, origin: input.origin },
        modelId: s.modelId + 1,
        sidecar,
        // a fresh import takes the default origin (the tracking point); a saved model keeps its alignment until a change
        choices: choicesFromAlignment(sidecar.alignment, input.origin === 'saved'),
        alignSource: input.origin === 'saved' ? 'file' : 'choices',
        geometry: null,
        saved,
        saving: false,
        saveError: '',
        poisRev: s.poisRev + 1,
        showRev: s.showRev + 1,
        ...derive({ sidecar, geometry: null, saved }),
      });
    },

    clear() {
      const s = get();
      set({
        model: null,
        modelId: s.modelId + 1,
        sidecar: null,
        choices: null,
        alignSource: 'file',
        geometry: null,
        robotBBox: null,
        saved: null,
        dirty: false,
        saving: false,
        saveError: '',
        poisRev: s.poisRev + 1,
      });
    },

    setGeometry(modelId, geometry) {
      const s = get();
      if (modelId !== s.modelId || !s.model) return;
      const next = { ...s, geometry };
      const sidecar = realigned(next);
      set({ geometry, sidecar, showRev: sidecar !== s.sidecar ? s.showRev + 1 : s.showRev, ...derive({ ...next, sidecar }) });
    },

    setChoices(patch) {
      const s = get();
      if (!s.choices || !s.sidecar) return;
      const choices = { ...s.choices, ...patch };
      const next: ModelStoreState = { ...s, choices, alignSource: 'choices' };
      // before the shape is known, the choices that need no geometry still go into the record
      const sidecar = next.geometry
        ? realigned(next)
        : { ...s.sidecar, alignment: { ...s.sidecar.alignment, units: choices.units, upAxis: choices.upAxis, floorOffsetIn: choices.floorOffsetIn } };
      set({ choices, alignSource: 'choices', sidecar, showRev: s.showRev + 1, ...derive({ ...next, sidecar }) });
    },

    setTracking(tracking) {
      const s = get();
      const same = (a: TrackingOffset | null, b: TrackingOffset | null) => (a && b ? a.xIn === b.xIn && a.yIn === b.yIn : a === b);
      if (same(tracking, s.tracking)) return;
      const next = { ...s, tracking };
      const sidecar = realigned(next);
      set({ tracking, sidecar, showRev: sidecar !== s.sidecar ? s.showRev + 1 : s.showRev, ...derive({ ...next, sidecar }) });
    },

    setPartsHidden(names, hidden) {
      const s = get();
      if (!s.sidecar || !names.length) return;
      const want = new Set(names);
      const sidecar = { ...s.sidecar, parts: s.sidecar.parts.map((p) => (want.has(p.name) ? { ...p, hidden } : p)) };
      set({ sidecar, showRev: s.showRev + 1, ...derive({ ...s, sidecar }) });
    },

    setPois(pois) {
      const s = get();
      if (!s.sidecar) return;
      const sidecar = { ...s.sidecar, pois: pois.map((p) => JSON.parse(JSON.stringify(p)) as Poi) };
      set({ sidecar, ...derive({ ...s, sidecar }) });
      if (s.saved && io) {
        if (autosaveTimer) clearTimeout(autosaveTimer);
        autosaveTimer = setTimeout(() => void autosavePois(), POI_AUTOSAVE_MS);
      }
    },

    async save({ keep = false } = {}) {
      const s = get();
      if (!s.model || !s.sidecar) {
        set({ saveError: MODEL_TEXT.noModel });
        return false;
      }
      if (s.saving) return false;
      const files = io;
      if (!files) {
        set({ saveError: MODEL_TEXT.noDesktop });
        return false;
      }
      if (autosaveTimer) {
        clearTimeout(autosaveTimer);
        autosaveTimer = null;
      }
      const modelId = s.modelId;
      const before = s.sidecar;
      const model = s.model;
      set({ saving: true, saveError: '' });
      try {
        const target = await resolveSaveTarget(files);
        const old = keep ? parseRobot3d(await files.readText(joinPath(target.dir, MODEL_SIDECAR_NAME))).value : null;
        if (keep && !old) throw new Error(MODEL_TEXT.sidecarUnreadable);
        const ours: Robot3d = old
          ? { ...before, pois: before.pois.length ? before.pois : old.pois, components: before.components.length ? before.components : old.components }
          : before;
        await files.mkdir(target.dir);
        const glbPath = joinPath(target.dir, MODEL_GLB_NAME);
        const jsonPath = joinPath(target.dir, MODEL_SIDECAR_NAME);
        const units = ours.alignment.units;
        // the GLB on disk fits when this model was saved in this folder in these units
        const glbOnDisk = !!s.saved && s.saved.dir === target.dir && s.saved.glbUnits === units;
        let bytes = model.bytes;
        let glbUnits = model.glbUnits;
        let glbSize = glbOnDisk && s.saved ? s.saved.bytes : model.bytes.byteLength;
        let sidecar: Robot3d = ours;
        if (!glbOnDisk) {
          if (model.key && files.cadExport) {
            // the components' parts stay their own nodes, so they still move once saved (cadWorker.ts keepParts)
            const keepParts = ours.components.flatMap((c) => c.parts);
            const res = await files.cadExport(
              model.key,
              {
                jobId: newJobId('save'),
                quality: ours.quality.preset,
                fileName: MODEL_GLB_NAME,
                alignment: exportAlignmentFor(s.choices ?? choicesFromAlignment(ours.alignment, true), s.tracking),
                ...(keepParts.length ? { keepParts } : {}),
              },
              target.dir,
            );
            if (res.status !== 'ok' || !res.glbPath || !res.jsonPath) {
              if (get().modelId === modelId) set({ saving: false, saveError: MODEL_TEXT.canceled });
              return false;
            }
            const written = parseRobot3d(await files.readText(res.jsonPath)).value;
            if (!written) throw new Error(MODEL_TEXT.sidecarUnreadable);
            sidecar = mergeSaved(written, ours);
            glbSize = res.bytes ?? glbSize;
            // the view shows the saved GLB (its meters follow the new units); a GLB too big to read back keeps the old one
            const back = await files.readBinary(res.glbPath).catch(() => null);
            if (back) {
              bytes = back;
              glbUnits = written.alignment.units;
              glbSize = res.bytes ?? back.byteLength;
            }
          } else if (units === model.glbUnits) {
            await files.writeBinary(glbPath, model.bytes);
            glbSize = model.bytes.byteLength;
          } else {
            throw new Error(MODEL_TEXT.needImport);
          }
        }
        const text = robot3dToJson({ ...sidecar, model: MODEL_GLB_NAME });
        await files.writeText(jsonPath, text);
        const final = parseRobot3d(text).value ?? sidecar;
        const now = get();
        if (now.modelId !== modelId) return true;
        const saved: SavedState = { place: target.place, dir: target.dir, glbPath, jsonPath, bytes: glbSize, glbUnits: units, sidecarText: text, at: Date.now() };
        const pointsChanged = JSON.stringify(final.pois) !== JSON.stringify(now.sidecar?.pois ?? []);
        // the saved file's alignment is align.ts's own (the worker's): it stays until a choice changes
        set({
          model: { ...model, bytes, glbUnits },
          sidecar: final,
          alignSource: 'file',
          saved,
          saving: false,
          saveError: '',
          choices: now.choices ? { ...now.choices, unitsConfirmed: true } : now.choices,
          poisRev: pointsChanged ? now.poisRev + 1 : now.poisRev,
          showRev: now.showRev + 1,
          ...derive({ sidecar: final, geometry: bytes === model.bytes ? now.geometry : null, saved }),
          geometry: bytes === model.bytes ? now.geometry : null,
        });
        // a change made while saving (a point moved) is still not on disk: its points are written by themselves, as
        // every later change to a saved model's points is (poiStore no longer keeps them in localStorage)
        if (now.sidecar && now.sidecar !== before) {
          const moved = now.sidecar.pois;
          // points kept from the folder are not in the shown model yet, so a change made meanwhile must not drop them
          const kept = before.pois.length ? [] : ours.pois.filter((p) => !moved.some((q) => q.id === p.id));
          const later = { ...final, pois: [...kept, ...moved] };
          set({ sidecar: later, ...derive({ sidecar: later, geometry: get().geometry, saved }) });
          if (JSON.stringify(later.pois) !== JSON.stringify(final.pois)) {
            if (autosaveTimer) clearTimeout(autosaveTimer);
            autosaveTimer = setTimeout(() => void autosavePois(), POI_AUTOSAVE_MS);
          }
        }
        return true;
      } catch (e) {
        if (get().modelId === modelId) set({ saving: false, saveError: errorText(e) });
        return false;
      }
    },

    async adoptPreview(name) {
      const files = io;
      if (!files) return false;
      const dir = joinPath(await files.userDataDir(), MODEL_PREVIEW_FOLDER);
      let bytes: Uint8Array;
      let text: string;
      try {
        [bytes, text] = await Promise.all([files.readBinary(joinPath(dir, MODEL_PREVIEW_GLB)), files.readText(joinPath(dir, MODEL_SIDECAR_NAME))]);
      } catch {
        get().clear(); // the model before it is not the one shown, so it is not offered to save
        set({ saveError: MODEL_TEXT.previewMissing });
        return false;
      }
      const parsed = parseRobot3d(text).value;
      if (!parsed) {
        get().clear();
        set({ saveError: MODEL_TEXT.previewMissing });
        return false;
      }
      const entries = files.cacheInfo ? (await files.cacheInfo().catch(() => ({ entries: [] }))).entries : [];
      get().setModel({ name, bytes, sidecar: { ...parsed, name: parsed.name || name }, key: pickCacheKey(entries, name), origin: 'import' });
      return true;
    },

    async openSaved() {
      const files = io;
      if (!files) return false;
      const target = await resolveSaveTarget(files);
      const glbPath = joinPath(target.dir, MODEL_GLB_NAME);
      const jsonPath = joinPath(target.dir, MODEL_SIDECAR_NAME);
      let bytes: Uint8Array;
      let text: string;
      try {
        [bytes, text] = await Promise.all([files.readBinary(glbPath), files.readText(jsonPath)]);
      } catch {
        set({ saveError: MODEL_TEXT.savedMissing });
        return false;
      }
      const parsed = parseRobot3d(text).value;
      if (!parsed) {
        set({ saveError: MODEL_TEXT.sidecarUnreadable });
        return false;
      }
      const name = parsed.name || modelNameOf(MODEL_GLB_NAME);
      get().setModel({
        name,
        bytes,
        sidecar: parsed,
        key: null,
        origin: 'saved',
        saved: { place: target.place, dir: target.dir, glbPath, jsonPath, bytes: bytes.byteLength, glbUnits: parsed.alignment.units, sidecarText: robot3dToJson(parsed), at: Date.now() },
      });
      return true;
    },
  };
});

/** The points of the robot3d.json that a new project starts with: id, X, Y, Z, yaw, pitch, roll, and the camera's values. */
export const STARTER_POINTS = 'camera 6 0 8 0 0 0 {"hfovDeg":60,"vfovDeg":46.8,"resolution":[640,480]}, intake 9 0 2 0 0 0, launcher-exit -3 0 14 0 45 0';

/** Whether a robot3d.json without a robot.glb has points or components of the team's own (or cannot be read). */
function hasOwnPoints(text: string): boolean {
  const r = parseRobot3d(text).value;
  if (!r) return true;
  const points = r.pois.map((p) => [p.id, p.xIn, p.yIn, p.zIn, p.yawDeg, p.pitchDeg, p.rollDeg, ...(p.camera ? [JSON.stringify(p.camera)] : [])].join(' ')).join(', ');
  return r.components.length > 0 || (points !== '' && points !== STARTER_POINTS);
}

/**
 * What Save would replace that is not the current model's, and the folder it is in, or null: the current model was
 * saved in or opened from that folder, or nothing of the team's is there (a new project starts with a robot3d.json of
 * example points and no model).  'points': a robot3d.json with the team's own points or components, but no model.  A
 * folder that cannot be checked counts as one with a model, and a damaged robot3d.json as nothing: Save refuses it.  `points` and `components`: how many it has.
 */
export async function otherModelIn(): Promise<{ dir: string; has: 'model' | 'points'; points: number; components: number } | null> {
  const files = io;
  if (!files) return null;
  const { dir } = await resolveSaveTarget(files);
  if (useModelStore.getState().saved?.dir === dir) return null;
  const json = joinPath(dir, MODEL_SIDECAR_NAME);
  const model = await files.exists(joinPath(dir, MODEL_GLB_NAME)).catch(() => true);
  if (!model && !(await files.exists(json).catch(() => true))) return null;
  const text = await files.readText(json).catch(() => null);
  if (!model && !hasOwnPoints(text ?? '')) return null;
  const old = parseRobot3d(text ?? '').value;
  if (text !== null && !old) return null; // Save leaves a damaged file alone, and says so
  return { dir, has: model ? 'model' : 'points', points: old?.pois.length ?? 0, components: old?.components.length ?? 0 };
}

/** Whether the save folder holds a saved model (robot.glb and robot3d.json), and where that folder is. */
export async function savedModelInfo(): Promise<{ target: SaveTarget; exists: boolean } | null> {
  const files = io;
  if (!files) return null;
  const target = await resolveSaveTarget(files);
  const [glb, json] = await Promise.all([
    files.exists(joinPath(target.dir, MODEL_GLB_NAME)).catch(() => false),
    files.exists(joinPath(target.dir, MODEL_SIDECAR_NAME)).catch(() => false),
  ]);
  return { target, exists: glb && json };
}
