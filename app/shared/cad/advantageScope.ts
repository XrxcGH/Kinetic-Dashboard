/**
 * AdvantageScope robot asset folders (ROBOT3D-SPEC §3b, item 8 S25): the `config.json` of a `Robot_<Name>/` folder,
 * read tolerantly and written back, and the conversions between it and Kinetic's robot model sidecar (`robot3d.ts`).
 *
 * AdvantageScope’s convention (its custom assets documentation and its renderer’s source, read only, nothing copied):
 * - `model.glb` holds the robot without its articulated components; `model_<n>.glb` holds component n.
 * - The GLB's numbers are used as they are (meters; AdvantageScope's robot frame is +X forward, +Y left, +Z up, origin at
 *   the published pose on the floor). `rotations` turn the model first, then `position` moves it (meters).
 * - A rotation list is applied in order about the fixed axes (extrinsic): the matrix is R(last) x ... x R(first).
 * - A camera's `rotations` turn a view that looks along +X with +Z up; `position` is in meters from the robot origin.
 *   `fov` is the horizontal field of view in degrees (documented as horizontal; the vertical one comes from the
 *   resolution's aspect).
 * - With no component poses, a component draws with the robot's `rotations` and `position`. With poses, its
 *   `zeroedRotations` and `zeroedPosition` first bring the component's own origin to the robot origin, then the pose
 *   moves it.
 * - A mesh whose name has `NOSIMPLIFY` is never simplified.
 *
 * Kinetic's robot frame is the same as AdvantageScope's (inches from the tracking point at the floor, +X forward, +Y
 * left, +Z up), and a Kinetic camera point's yaw, pitch, and roll make the same matrix as AdvantageScope's camera
 * rotations: Rz(yaw) x Ry(-pitch) x Rx(roll). So Kinetic exports with the saved alignment baked into the vertices
 * (meters) and writes `rotations` [] and `position` [0, 0, 0]; each component's `zeroedPosition` is minus its pivot, so
 * a later `Field/Robot/Components` Pose3d list (robot-relative, in the sidecar's component order) lines up.
 *
 * Pure and node-importable: no I/O, no DOM.
 */
import { POI_TYPE_COLOR, uniqueComponentName, uniquePoiId } from '../robot3d.ts';
import type { Component, Poi, Robot3d, Vec3 } from '../robot3d.ts';
import {
  mat4Identity, mat4Invert, mat4Multiply, mat4RotationX, mat4RotationY, mat4RotationZ, mat4TransformPoint, mat4Translation, yawPitchFromDirection,
  yawPitchRollOf,
} from '../robot3dFrames.ts';
import type { Mat4 } from '../robot3dFrames.ts';

// ------------------------------------------------------------------------------------------------ names and files

/** The folder name prefix AdvantageScope looks for. */
export const ASCOPE_FOLDER_PREFIX = 'Robot_';
export const ASCOPE_CONFIG = 'config.json';
export const ASCOPE_MODEL = 'model.glb';
/** model_<n>.glb: component n. */
export function ascopeComponentFile(n: number): string {
  return `model_${n}.glb`;
}

/** Meters per inch. */
export const METERS_PER_INCH = 0.0254;

export function inchesToMeters(v: number): number {
  return v * METERS_PER_INCH;
}

export function metersToInches(v: number): number {
  return v / METERS_PER_INCH;
}

/** A model name usable in a file name: no path or reserved characters, trimmed (empty becomes "Model"). */
export function cleanModelName(name: string): string {
  const out = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .trim();
  return out || 'Model';
}

/** The folder name for a model: `Robot_` and the name with letters, digits, `-`, and `_` only (at most 64 of them). */
export function ascopeFolderName(name: string): string {
  const safe = cleanModelName(name)
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return `${ASCOPE_FOLDER_PREFIX}${safe || 'Model'}`;
}

/** The model name of a folder: its name without `Robot_`, underscores as spaces. */
export function modelNameOfFolder(folderName: string): string {
  const base = folderName.startsWith(ASCOPE_FOLDER_PREFIX) ? folderName.slice(ASCOPE_FOLDER_PREFIX.length) : folderName;
  return cleanModelName(base.replace(/_+/g, ' '));
}

/**
 * The temporary names an export uses next to the folder it writes: `<folder>.<pid>.<random>.tmp` (the new folder until
 * it is complete) and `<folder>.<pid>.<random>.old` (the folder it replaces, until the new one is in place).
 */
export function ascopeTempName(folder: string, pid: number, rand: string, kind: 'tmp' | 'old'): string {
  return `${folder}.${pid}.${rand}.${kind}`;
}

/** The parts of a temporary name, or null when `name` is not one. */
export function parseAscopeTempName(name: string): { folder: string; pid: number; kind: 'tmp' | 'old' } | null {
  const m = /^(Robot_[^\\/]+?)\.(\d+)\.([a-z0-9]{1,12})\.(tmp|old)$/.exec(name);
  return m ? { folder: m[1], pid: Number(m[2]), kind: m[4] as 'tmp' | 'old' } : null;
}

// ------------------------------------------------------------------------------------------------ config.json

export type AscopeAxis = 'x' | 'y' | 'z';

export interface AscopeRotation {
  axis: AscopeAxis;
  degrees: number;
}

export interface AscopeCamera {
  name: string;
  rotations: AscopeRotation[];
  /** Meters from the robot origin. */
  position: Vec3;
  /** [width, height] in pixels. */
  resolution: [number, number];
  /** Horizontal field of view, degrees. */
  fov: number;
  [key: string]: unknown;
}

export interface AscopeComponent {
  zeroedRotations: AscopeRotation[];
  /** Meters. */
  zeroedPosition: Vec3;
  [key: string]: unknown;
}

export interface AscopeRobotConfig {
  name: string;
  isFTC: boolean;
  disableSimplification: boolean;
  rotations: AscopeRotation[];
  /** Meters, applied after the rotations. */
  position: Vec3;
  cameras: AscopeCamera[];
  components: AscopeComponent[];
  [key: string]: unknown;
}

export interface AscopeProblem {
  /** Where in the file, for example `cameras[0].fov` (empty = the whole file). */
  path: string;
  message: string;
}

export interface AscopeParse {
  /** The config with defaults in place of bad values; null only when the text is not a config object at all. */
  value: AscopeRobotConfig | null;
  problems: AscopeProblem[];
}

/** Used when a camera's resolution is missing or bad (AdvantageScope's own fallback aspect is 4:3). */
export const DEFAULT_ASCOPE_RESOLUTION: [number, number] = [640, 480];
/** Used when a camera's fov is missing or bad. */
export const DEFAULT_ASCOPE_FOV = 70;

const NOT_JSON = 'This config.json is not valid JSON.';
const NOT_OBJECT = 'This config.json does not hold a robot configuration.';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const at = (path: string, key: string | number) => (typeof key === 'number' ? `${path}[${key}]` : path ? `${path}.${key}` : key);

function parseRotations(v: unknown, path: string, problems: AscopeProblem[]): AscopeRotation[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) {
    problems.push({ path, message: 'Expected a list of rotations. No rotation was used.' });
    return [];
  }
  const out: AscopeRotation[] = [];
  v.forEach((r, i) => {
    const axis = isObject(r) ? r.axis : undefined;
    const degrees = isObject(r) ? r.degrees : undefined;
    if ((axis === 'x' || axis === 'y' || axis === 'z') && finite(degrees)) out.push({ axis, degrees });
    else problems.push({ path: at(path, i), message: 'Expected an axis of x, y, or z and a number of degrees. This rotation was left out.' });
  });
  return out;
}

function parseVec3(v: unknown, path: string, problems: AscopeProblem[]): Vec3 {
  if (v === undefined) return [0, 0, 0];
  if (Array.isArray(v) && v.length === 3 && v.every(finite)) return [v[0], v[1], v[2]];
  problems.push({ path, message: 'Expected three numbers in meters. [0, 0, 0] was used.' });
  return [0, 0, 0];
}

function parseCamera(v: unknown, i: number, problems: AscopeProblem[]): AscopeCamera | null {
  const path = at('cameras', i);
  if (!isObject(v)) {
    problems.push({ path, message: 'Expected a camera. It was left out.' });
    return null;
  }
  const name = typeof v.name === 'string' && v.name.trim() ? v.name.trim() : `Camera ${i + 1}`;
  if (!(typeof v.name === 'string' && v.name.trim())) problems.push({ path: at(path, 'name'), message: `Expected a name. "${name}" was used.` });
  let resolution: [number, number] = [DEFAULT_ASCOPE_RESOLUTION[0], DEFAULT_ASCOPE_RESOLUTION[1]];
  const r = v.resolution;
  if (Array.isArray(r) && r.length === 2 && r.every((n) => finite(n) && n > 0)) resolution = [r[0], r[1]];
  else problems.push({ path: at(path, 'resolution'), message: `Expected a width and height in pixels. ${resolution[0]} by ${resolution[1]} was used.` });
  let fov = DEFAULT_ASCOPE_FOV;
  if (finite(v.fov) && v.fov > 0 && v.fov < 180) fov = v.fov;
  else problems.push({ path: at(path, 'fov'), message: `Expected a field of view between 0 and 180 degrees. ${fov} degrees was used.` });
  return {
    ...v,
    name,
    rotations: parseRotations(v.rotations, at(path, 'rotations'), problems),
    position: parseVec3(v.position, at(path, 'position'), problems),
    resolution,
    fov,
  };
}

function parseComponent(v: unknown, i: number, problems: AscopeProblem[]): AscopeComponent {
  const path = at('components', i);
  if (!isObject(v)) {
    problems.push({ path, message: 'Expected a component. Its zero was taken as the robot origin.' });
    return { zeroedRotations: [], zeroedPosition: [0, 0, 0] };
  }
  return {
    ...v,
    zeroedRotations: parseRotations(v.zeroedRotations, at(path, 'zeroedRotations'), problems),
    zeroedPosition: parseVec3(v.zeroedPosition, at(path, 'zeroedPosition'), problems),
  };
}

/**
 * Reads a robot `config.json` (text or parsed). Never throws: each bad value is listed with its path and replaced by a
 * default, unknown keys are kept, and a component that is not an object still keeps its place (its index names its
 * model file). Null only when the input is not an object.
 */
export function parseAscopeConfig(raw: unknown): AscopeParse {
  let v = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw.replace(/^﻿/, ''));
    } catch {
      return { value: null, problems: [{ path: '', message: NOT_JSON }] };
    }
  }
  if (!isObject(v)) return { value: null, problems: [{ path: '', message: NOT_OBJECT }] };
  const problems: AscopeProblem[] = [];
  const name = typeof v.name === 'string' ? v.name.trim() : '';
  if (!name) problems.push({ path: 'name', message: 'Expected the robot’s name. The folder name was used.' });
  const list = (key: 'cameras' | 'components'): unknown[] => {
    const x = v[key];
    if (x === undefined) return [];
    if (Array.isArray(x)) return x;
    problems.push({ path: key, message: `Expected a list of ${key}. None was used.` });
    return [];
  };
  const cameras = list('cameras')
    .map((c, i) => parseCamera(c, i, problems))
    .filter((c): c is AscopeCamera => c !== null);
  const components = list('components').map((c, i) => parseComponent(c, i, problems));
  return {
    value: {
      ...v,
      name,
      isFTC: v.isFTC === true,
      disableSimplification: v.disableSimplification === true,
      rotations: parseRotations(v.rotations, 'rotations', problems),
      position: parseVec3(v.position, 'position', problems),
      cameras,
      components,
    },
    problems,
  };
}

/** The config as file text: the known keys first, in AdvantageScope's documented order, two-space indent, final newline. */
export function ascopeConfigToJson(c: AscopeRobotConfig): string {
  const { name, isFTC, disableSimplification, rotations, position, cameras, components, ...rest } = c;
  const ordered = {
    name,
    isFTC,
    disableSimplification,
    rotations,
    position,
    cameras: cameras.map(({ name: n, rotations: r, position: p, resolution, fov, ...more }) => ({ name: n, rotations: r, position: p, resolution, fov, ...more })),
    components: components.map(({ zeroedRotations, zeroedPosition, ...more }) => ({ zeroedRotations, zeroedPosition, ...more })),
    ...rest,
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

// ------------------------------------------------------------------------------------------------ rotations

const DEG = Math.PI / 180;

/** Rounds away float noise for the file (1e-6 of a degree or a meter). */
export function tidy(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return r === 0 ? 0 : r;
}

/** The rotation of a list (degrees, fixed axes, in order): R(last) x ... x R(first). */
export function rotationsToMatrix(rotations: readonly AscopeRotation[]): Mat4 {
  let m = mat4Identity();
  for (const r of rotations) {
    const rad = r.degrees * DEG;
    const step = r.axis === 'x' ? mat4RotationX(rad) : r.axis === 'y' ? mat4RotationY(rad) : mat4RotationZ(rad);
    m = mat4Multiply(step, m);
  }
  return m;
}

/** The transform of rotations then a position (meters): T(position) x R(rotations). */
export function ascopeTransform(rotations: readonly AscopeRotation[], position: readonly number[]): Mat4 {
  return mat4Multiply(mat4Translation(position[0], position[1], position[2]), rotationsToMatrix(rotations));
}

/**
 * The rotation list for a Kinetic yaw, pitch, and roll (degrees): Rz(yaw) x Ry(-pitch) x Rx(roll), so roll about x
 * first, then -pitch about y, then yaw about z. Zero turns are left out.
 */
export function rotationsFromYawPitchRoll(yawDeg: number, pitchDeg: number, rollDeg: number): AscopeRotation[] {
  const out: AscopeRotation[] = [];
  const add = (axis: AscopeAxis, degrees: number) => {
    const d = tidy(degrees);
    if (d !== 0) out.push({ axis, degrees: d });
  };
  add('x', rollDeg);
  add('y', -pitchDeg);
  add('z', yawDeg);
  return out;
}

/** The yaw, pitch, and roll (degrees) of a rotation list (Kinetic's order; see `yawPitchRollOf`). */
export function yawPitchRollOfRotations(rotations: readonly AscopeRotation[]): { yawDeg: number; pitchDeg: number; rollDeg: number } {
  const r = yawPitchRollOf(rotationsToMatrix(rotations));
  return { yawDeg: tidy(r.yawDeg), pitchDeg: tidy(r.pitchDeg), rollDeg: tidy(r.rollDeg) };
}

// ------------------------------------------------------------------------------------------------ cameras

/** The vertical field of view (degrees) of a pinhole camera with this horizontal one and resolution. */
export function verticalFovDeg(hfovDeg: number, resolution: readonly [number, number] | readonly number[]): number {
  const [w, h] = resolution;
  if (!(w > 0 && h > 0)) return hfovDeg;
  return (2 * Math.atan(Math.tan((hfovDeg * DEG) / 2) * (h / w))) / DEG;
}

/** A Kinetic camera point for an AdvantageScope camera (robot frame, inches; the id is unique among `pois`). */
export function poiFromAscopeCamera(cam: AscopeCamera, pois: readonly Pick<Poi, 'id' | 'name'>[]): Poi {
  const { yawDeg, pitchDeg, rollDeg } = yawPitchRollOfRotations(cam.rotations);
  const names = new Set(pois.map((p) => p.name.trim().toLowerCase()));
  const base = cam.name.trim() || 'Camera';
  let name = base;
  for (let n = 2; names.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  return {
    id: uniquePoiId(pois, 'camera'),
    name,
    type: 'camera',
    color: POI_TYPE_COLOR.camera,
    label: '',
    xIn: tidy(metersToInches(cam.position[0])),
    yIn: tidy(metersToInches(cam.position[1])),
    zIn: tidy(metersToInches(cam.position[2])),
    yawDeg,
    pitchDeg,
    rollDeg,
    camera: {
      hfovDeg: tidy(cam.fov),
      vfovDeg: tidy(verticalFovDeg(cam.fov, cam.resolution)),
      resolution: [cam.resolution[0], cam.resolution[1]],
    },
    visible: true,
    notes: '',
  };
}

/** The AdvantageScope camera of a Kinetic camera point (an explicit direction wins over yaw and pitch, as in Kinetic). */
export function ascopeCameraFromPoi(poi: Poi): AscopeCamera {
  const aim = poi.direction ? yawPitchFromDirection(poi.direction) : { yawDeg: poi.yawDeg, pitchDeg: poi.pitchDeg };
  const cam = poi.camera;
  return {
    name: poi.name,
    rotations: rotationsFromYawPitchRoll(aim.yawDeg, aim.pitchDeg, poi.rollDeg),
    position: [tidy(inchesToMeters(poi.xIn)), tidy(inchesToMeters(poi.yIn)), tidy(inchesToMeters(poi.zIn))],
    resolution: cam ? [cam.resolution[0], cam.resolution[1]] : [DEFAULT_ASCOPE_RESOLUTION[0], DEFAULT_ASCOPE_RESOLUTION[1]],
    fov: tidy(cam ? cam.hfovDeg : DEFAULT_ASCOPE_FOV),
  };
}

/** The points an export writes as cameras: camera points with a camera block, in file order. */
export function exportCameraPois(pois: readonly Poi[]): Poi[] {
  return pois.filter((p) => p.type === 'camera' && !!p.camera);
}

// ------------------------------------------------------------------------------------------------ components

/** The zeroed transform's inverse taken to the robot: where component n's own origin sits with no pose (meters). */
export function ascopeComponentPivot(base: Mat4, comp: Pick<AscopeComponent, 'zeroedRotations' | 'zeroedPosition'>): Vec3 {
  const zeroed = ascopeTransform(comp.zeroedRotations, comp.zeroedPosition);
  const back = mat4Invert(zeroed) ?? mat4Identity();
  return mat4TransformPoint(base, mat4TransformPoint(back, [0, 0, 0]));
}

/**
 * A Kinetic component for AdvantageScope component n: named "Component <n + 1>" (unique), turning about +Z through the
 * pivot its zeroed transform names, with no topic yet (AdvantageScope drives components by poses; Kinetic by one robot
 * value, which the team sets in Components).
 */
export function componentFromAscope(n: number, comp: AscopeComponent, base: Mat4, parts: string[], others: readonly Pick<Component, 'name'>[]): Component {
  const p = ascopeComponentPivot(base, comp);
  return {
    name: uniqueComponentName(others, `Component ${n + 1}`),
    parts: [...parts],
    kind: 'rotate',
    pivotIn: [tidy(metersToInches(p[0])), tidy(metersToInches(p[1])), tidy(metersToInches(p[2]))],
    axis: [0, 0, 1],
    topic: '',
    scale: 1,
    offset: 0,
    units: 'deg',
  };
}

/** AdvantageScope's entry for a Kinetic component: no zeroed turn, and minus the pivot (meters), so its origin is the pivot. */
export function ascopeComponentOf(c: Pick<Component, 'pivotIn'>): AscopeComponent {
  return { zeroedRotations: [], zeroedPosition: [tidy(-inchesToMeters(c.pivotIn[0])), tidy(-inchesToMeters(c.pivotIn[1])), tidy(-inchesToMeters(c.pivotIn[2]))] };
}

// ------------------------------------------------------------------------------------------------ the export

/** The config an export writes for a saved sidecar: robot-frame vertices, so no turn and no shift. */
export function ascopeConfigFor(sidecar: Pick<Robot3d, 'name' | 'pois' | 'components' | 'quality'>): AscopeRobotConfig {
  return {
    name: cleanModelName(sidecar.name),
    isFTC: true,
    disableSimplification: sidecar.quality?.preset === 'original',
    rotations: [],
    position: [0, 0, 0],
    cameras: exportCameraPois(sidecar.pois).map(ascopeCameraFromPoi),
    components: sidecar.components.map(ascopeComponentOf),
  };
}

/**
 * The names a part read back from a GLB answers to: its own, and, for a node with several primitives (the reader names
 * those "<node> (<material>)"), the node's name.
 */
export function partNamesOf(readName: string): string[] {
  const m = /^(.*) \(([^()]*)\)$/.exec(readName);
  return m && m[1] ? [readName, m[1]] : [readName];
}

export interface PartPlan {
  /** True for a part the sidecar hides (the export skips it, as the Parts list promises). */
  hidden: boolean;
  /** The sidecar component (index) whose parts name it, or -1 for a part that never moves. */
  component: number;
}

/**
 * Where each part read back from the saved GLB goes: skipped (hidden), into model_<n>.glb (the first component that
 * names it by a part name, or by its own name for a node written per component), or into model.glb.
 */
export function planParts(sidecar: Pick<Robot3d, 'parts' | 'components'>, readNames: readonly string[]): PartPlan[] {
  const hidden = new Set(sidecar.parts.filter((p) => p.hidden).map((p) => p.name));
  const owner = new Map<string, number>();
  sidecar.components.forEach((c, k) => {
    for (const p of c.parts) if (!owner.has(`p:${p}`)) owner.set(`p:${p}`, k);
    if (!owner.has(`c:${c.name}`)) owner.set(`c:${c.name}`, k);
  });
  return readNames.map((read) => {
    const names = partNamesOf(read);
    let component = -1;
    for (const n of names) {
      const k = owner.get(`p:${n}`) ?? owner.get(`c:${n}`);
      if (k !== undefined) {
        component = k;
        break;
      }
    }
    return { hidden: names.some((n) => hidden.has(n)), component };
  });
}

// ------------------------------------------------------------------------------------------------ the import preview

/** cad.export's alignment for the preview (shared/ipc.ts CadExportAlignment, written out to keep this module pure). */
export interface AscopePreviewAlignment {
  units: 'm';
  upAxis: 'z';
  forward: '+x';
  floorOffsetIn: number;
  trackingOffset: { xIn: number; yIn: number } | null;
}

/**
 * Where Kinetic puts an imported AdvantageScope model, the same way Align and save does for any import (shared/cad/
 * align.ts alignModel: the middle of the plan box at minus the tracking offset), keeping AdvantageScope's floor (the
 * floor offset undoes the lowest point): the preview's alignment, and the plan shift (inches) that moves the folder's
 * cameras and pivots with the model. `bbox` is the import's box in inches ([minX, minY, minZ, maxX, maxY, maxZ]).
 */
export function ascopePreviewPlacement(
  bbox: readonly number[],
  tracking: { xIn: number; yIn: number } | null,
): { alignment: AscopePreviewAlignment; shiftIn: [number, number] } {
  const ok = bbox.length === 6 && bbox.every((v) => Number.isFinite(v));
  const cx = ok ? (bbox[0] + bbox[3]) / 2 : 0;
  const cy = ok ? (bbox[1] + bbox[4]) / 2 : 0;
  const lowest = ok ? bbox[2] : 0;
  const to = tracking && Number.isFinite(tracking.xIn) && Number.isFinite(tracking.yIn) ? { xIn: tracking.xIn, yIn: tracking.yIn } : null;
  return {
    alignment: { units: 'm', upAxis: 'z', forward: '+x', floorOffsetIn: tidy(-lowest), trackingOffset: to },
    shiftIn: [tidy(-cx - (to?.xIn ?? 0)), tidy(-cy - (to?.yIn ?? 0))],
  };
}

/** The seed's camera points and component pivots moved by a plan shift (inches). */
export function shiftSeed<T extends { pois: Poi[]; components: Component[] }>(seed: T, shiftIn: readonly [number, number]): T {
  const [dx, dy] = shiftIn;
  return {
    ...seed,
    pois: seed.pois.map((p) => ({ ...p, xIn: tidy(p.xIn + dx), yIn: tidy(p.yIn + dy) })),
    components: seed.components.map((c) => ({ ...c, pivotIn: [tidy(c.pivotIn[0] + dx), tidy(c.pivotIn[1] + dy), c.pivotIn[2]] as Vec3 })),
  };
}
