/**
 * The robot model sidecar `robot3d.json`, format `kinetic.robot3d/1`: the types, a tolerant
 * parser, and the camera presets.
 *
 * The sidecar sits next to the optimized robot GLB (in the project folder `TeamCode/src/main/assets/kinetic/robot/`, or
 * the app data folder when there is no project) and holds the import choices (alignment, quality, the part list), the
 * points of interest (POIs), and the articulated components. Robot code reads only the POIs (`KineticRobot.poi`).
 *
 * POI coordinates are in the robot frame: origin at the tracking point (the odometry pose point), +X forward, +Y left,
 * +Z up from the floor, inches. Angles are degrees: yaw counter-clockwise from +X (left positive), pitch up positive,
 * roll right-hand about the POI's forward axis. `robot3dFrames.ts` converts these to frame-center mechanism points, to
 * field poses, and to direction vectors.
 *
 * `parseRobot3d` never throws. It keeps every key it does not know (at every level), so a newer Kinetic's additions
 * survive a save from this version, and it lists each bad value with its path (`pois[2].camera.resolution[0]`) while
 * putting the default in its place, so one bad field never hides the rest of the file.
 *
 * Pure and node-importable: no runtime imports, no DOM, no I/O.
 */

// ------------------------------------------------------------------------------------------------ constants

/** The format string this version writes. */
export const ROBOT3D_FORMAT = 'kinetic.robot3d/1';
/** The format major this version reads; a file with another major is refused with a plain message. */
export const ROBOT3D_FORMAT_MAJOR = 1;

export type Vec3 = [number, number, number];

export type PoiType = 'camera' | 'intake' | 'shooterExit' | 'sensor' | 'wheel' | 'centerOfMass' | 'custom';
export const POI_TYPES: readonly PoiType[] = ['camera', 'intake', 'shooterExit', 'sensor', 'wheel', 'centerOfMass', 'custom'];

/** Plain-language names for each POI type (sentence case). */
export const POI_TYPE_LABEL: Record<PoiType, string> = {
  camera: 'Camera',
  intake: 'Intake',
  shooterExit: 'Shooter exit',
  sensor: 'Sensor',
  wheel: 'Wheel',
  centerOfMass: 'Center of mass',
  custom: 'Custom',
};

/**
 * The default marker color for each POI type when the file gives none. The editor checks label contrast against the
 * scene and the panel itself, so these only need to be distinct from each other.
 */
export const POI_TYPE_COLOR: Record<PoiType, string> = {
  camera: '#2f80ed',
  intake: '#27ae60',
  shooterExit: '#eb5757',
  sensor: '#9b51e0',
  wheel: '#828282',
  centerOfMass: '#f2c94c',
  custom: '#56ccf2',
};

export type ComponentKind = 'rotate' | 'slide';
export const COMPONENT_KINDS: readonly ComponentKind[] = ['rotate', 'slide'];

/** Units of a component's topic value: angles for `rotate`, lengths for `slide`. */
export type AngleUnits = 'deg' | 'rad';
export type LengthUnits = 'in' | 'mm' | 'm';
export type ComponentUnits = AngleUnits | LengthUnits;
export const ANGLE_UNITS: readonly AngleUnits[] = ['deg', 'rad'];
export const LENGTH_UNITS: readonly LengthUnits[] = ['in', 'mm', 'm'];

/** Which model axis pointed up in the source file (CAD tools differ: most are Z-up, glTF is Y-up). */
export type UpAxis = 'z' | 'y';
export const UP_AXES: readonly UpAxis[] = ['z', 'y'];

export type QualityPreset = 'low' | 'medium' | 'high' | 'original';
export const QUALITY_PRESETS: readonly QualityPreset[] = ['low', 'medium', 'high', 'original'];
/** Triangle budgets per preset; `original` has no budget (null). Medium is the default. */
export const QUALITY_TRIANGLES: Record<QualityPreset, number | null> = {
  low: 50_000,
  medium: 150_000,
  high: 400_000,
  original: null,
};

/** The color a part gets when the file gives none (a neutral gray). */
export const DEFAULT_PART_COLOR = '#a0a4a8';

// ------------------------------------------------------------------------------------------------ camera presets

export interface CameraPreset {
  /** Stable id stored in `Poi.camera.preset`. */
  id: string;
  /** Display name. */
  name: string;
  hfovDeg: number;
  vfovDeg: number;
  /** [width, height] in pixels. */
  resolution: [number, number];
}

/**
 * Limelight 3A. Field of view 54.5 x 42 degrees, sensor resolution 640 x 480, from the manufacturer's Limelight 3A
 * getting-started page (https://docs.limelightvision.io/docs/docs-limelight/getting-started/limelight-3a,
 * checked on 2026-12-02; the simulator uses the same numbers for its
 * simulated camera preset). These are datasheet values, not a calibration of any one unit; a team that has calibrated
 * its camera should type its own FOV.
 */
export const LIMELIGHT_3A: CameraPreset = {
  id: 'limelight3a',
  name: 'Limelight 3A',
  hfovDeg: 54.5,
  vfovDeg: 42,
  resolution: [640, 480],
};

export const CAMERA_PRESETS: readonly CameraPreset[] = [LIMELIGHT_3A];

/** The preset with this id, or undefined. */
export function cameraPreset(id: string | undefined | null): CameraPreset | undefined {
  return id ? CAMERA_PRESETS.find((p) => p.id === id) : undefined;
}

// ------------------------------------------------------------------------------------------------ types

/** Unknown keys are kept on every object so files from a newer Kinetic round-trip through this one. */
interface Extra {
  [key: string]: unknown;
}

export interface PoiCamera extends Extra {
  hfovDeg: number;
  vfovDeg: number;
  /** [width, height] in pixels. */
  resolution: [number, number];
  /** A `CameraPreset.id` when the values came from a preset. */
  preset?: string;
}

/** A point of interest, in the robot frame (tracking-point origin, +X forward, +Y left, +Z up, inches; degrees). */
export interface Poi extends Extra {
  /** Unique within the file; stable across renames. */
  id: string;
  /** What team code asks for (`KineticRobot.poi("Camera")`). */
  name: string;
  type: PoiType;
  /** `#rrggbb`. */
  color: string;
  /** Text drawn next to the marker; empty = the name. */
  label: string;
  xIn: number;
  yIn: number;
  zIn: number;
  yawDeg: number;
  /** -90 to 90 (up positive); an upside-down mount keeps its pitch in range and adds roll 180. */
  pitchDeg: number;
  rollDeg: number;
  /** An explicit direction (robot frame, any length but not zero). Absent = the direction of yaw and pitch. */
  direction?: Vec3;
  /** Field of view and resolution, for camera POIs. */
  camera?: PoiCamera;
  /**
   * The articulated component this point rides on, by its `name` (a camera on a turret turns with the turret).
   * Absent = it rides on the robot. The offsets above are where the point sits with that component at its zero. A name
   * no component has is listed by `parseRobot3d` and left out.
   */
  component?: string;
  visible: boolean;
  notes: string;
}

/** A set of model parts that moves with a topic: rotates about a pivot and axis, or slides along an axis. */
export interface Component extends Extra {
  name: string;
  /** Part names (`PartInfo.name`). */
  parts: string[];
  kind: ComponentKind;
  /** The pivot (rotate) or the slide's zero point, robot frame, inches. */
  pivotIn: Vec3;
  /** Rotation axis or slide direction, robot frame (any length but not zero). */
  axis: Vec3;
  /** The topic whose value drives it; empty = not bound yet. */
  topic: string;
  /**
   * Model value = topic value x scale + offset, in `units`. "Reverse direction" is a negative scale (there is no
   * separate field), so a positive topic value turns or slides the other way.
   */
  scale: number;
  offset: number;
  /** Angle units for `rotate`, length units for `slide`. */
  units: ComponentUnits;
  /**
   * The topic is a speed, in `units` per second: the model value is the speed summed over time, x scale + offset.
   * Absent = the topic is the position.
   */
  speed?: boolean;
  /**
   * The component this one rides on, by its `name` (an arm on a turret moves with the turret). Absent = it rides on the
   * robot. A name no component has, or a loop of parents, is listed by `parseRobot3d` and left out.
   */
  parent?: string;
  /** Limits on the model value, in `units` (absent = no limit); the view never moves the parts past them. */
  min?: number;
  max?: number;
}

/** How the imported model was placed in the robot frame. `matrix` is authoritative; the rest records the choices. */
export interface Alignment extends Extra {
  /** Model coordinates (in `units`) to robot-frame inches: 16 numbers, column-major (three.js and glTF order). */
  matrix: number[];
  /** The model file's length unit. */
  units: LengthUnits;
  upAxis: UpAxis;
  /** The model-space direction chosen as robot forward (any length but not zero). */
  forward: Vec3;
  /** Height of the floor plane above the model's lowest point, inches (0 = the lowest point is the floor). */
  floorOffsetIn: number;
}

export interface Quality extends Extra {
  preset: QualityPreset;
  /** Triangles in the saved GLB. */
  triangles: number;
  /** Triangles in the source model before simplifying. */
  originalTriangles: number;
}

export interface PartInfo extends Extra {
  name: string;
  /** `#rrggbb`. */
  color: string;
  triangles: number;
  hidden: boolean;
  /** Never simplified (AdvantageScope's NOSIMPLIFY convention). */
  noSimplify: boolean;
}

export interface Robot3d extends Extra {
  format: string;
  /** Display name of the model. */
  name: string;
  /** The GLB file name next to the sidecar, or null when no model has been imported (POIs only). */
  model: string | null;
  alignment: Alignment;
  quality: Quality;
  parts: PartInfo[];
  pois: Poi[];
  components: Component[];
}

export interface Robot3dError {
  /** Where in the file, for example `pois[2].camera.resolution[0]` (empty = the whole file). */
  path: string;
  message: string;
}

export interface Robot3dParse {
  /** The sidecar with defaults in place of bad or missing values; null only when the input is not a robot3d file. */
  value: Robot3d | null;
  errors: Robot3dError[];
}

// ------------------------------------------------------------------------------------------------ defaults

/** The 4 x 4 identity, column-major. */
export function identityMatrix(): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function defaultAlignment(): Alignment {
  return { matrix: identityMatrix(), units: 'in', upAxis: 'z', forward: [1, 0, 0], floorOffsetIn: 0 };
}

export function defaultQuality(): Quality {
  return { preset: 'medium', triangles: 0, originalTriangles: 0 };
}

/** An empty sidecar (no model, no POIs). */
export function emptyRobot3d(name = ''): Robot3d {
  return {
    format: ROBOT3D_FORMAT,
    name,
    model: null,
    alignment: defaultAlignment(),
    quality: defaultQuality(),
    parts: [],
    pois: [],
    components: [],
  };
}

/** Camera fields from a preset. */
export function cameraFromPreset(preset: CameraPreset): PoiCamera {
  return { hfovDeg: preset.hfovDeg, vfovDeg: preset.vfovDeg, resolution: [preset.resolution[0], preset.resolution[1]], preset: preset.id };
}

/** A new POI at the robot origin with the type's defaults (camera POIs get the Limelight 3A preset). */
export function newPoi(id: string, type: PoiType, name: string = POI_TYPE_LABEL[type]): Poi {
  const poi: Poi = {
    id,
    name,
    type,
    color: POI_TYPE_COLOR[type],
    label: '',
    xIn: 0,
    yIn: 0,
    zIn: 0,
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    visible: true,
    notes: '',
  };
  if (type === 'camera') poi.camera = cameraFromPreset(LIMELIGHT_3A);
  return poi;
}

/** An id not used by any POI in `pois`, built from `base` (`camera`, `camera-2`, ...). */
export function uniquePoiId(pois: readonly Pick<Poi, 'id'>[], base: string): string {
  const used = new Set(pois.map((p) => p.id));
  const stem = base.trim() || 'poi';
  if (!used.has(stem)) return stem;
  for (let n = 2; ; n++) if (!used.has(`${stem}-${n}`)) return `${stem}-${n}`;
}

/** The POI with this name (trimmed, case-insensitive), else the one with this id; undefined when neither matches. */
export function findPoi(r: Pick<Robot3d, 'pois'>, nameOrId: string): Poi | undefined {
  const key = nameOrId.trim().toLowerCase();
  return r.pois.find((p) => p.name.trim().toLowerCase() === key) ?? r.pois.find((p) => p.id === nameOrId);
}

/** The text a POI's marker shows: its label, or its name when the label is empty. */
export function poiLabelText(poi: Pick<Poi, 'label' | 'name'>): string {
  return poi.label.trim() || poi.name;
}

/** The sidecar as file text: two-space indent and a final newline. Unknown keys are written back as read. */
export function robot3dToJson(r: Robot3d): string {
  return `${JSON.stringify(r, null, 2)}\n`;
}

// ------------------------------------------------------------------------------------------------ parser

type Obj = Record<string, unknown>;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const FORMAT_RE = /^kinetic\.robot3d\/(\d+)$/;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function at(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

function idx(path: string, i: number): string {
  return `${path}[${i}]`;
}

function describe(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'a list';
  if (typeof v === 'string') return `"${v.length > 40 ? `${v.slice(0, 40)}…` : v}"`;
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'not a finite number';
  return typeof v === 'object' ? 'an object' : String(v);
}

/** Copies the keys of `o` that are not in `known`, so unknown keys survive a round trip. */
function extras(o: Obj, known: readonly string[]): Obj {
  const out: Obj = {};
  for (const k of Object.keys(o)) if (!known.includes(k)) out[k] = o[k];
  return out;
}

/** Collects errors. Every reader returns the default when the value is missing (no error) or bad (one error). */
class Reader {
  errors: Robot3dError[] = [];

  err(path: string, message: string): void {
    this.errors.push({ path, message });
  }

  str(o: Obj, key: string, path: string, def: string, required = false): string {
    const v = o[key];
    if (v === undefined) {
      if (required) this.err(at(path, key), 'Missing. Expected text.');
      return def;
    }
    if (typeof v !== 'string') {
      this.err(at(path, key), `Expected text, found ${describe(v)}.`);
      return def;
    }
    return v;
  }

  num(o: Obj, key: string, path: string, def: number, opts: { required?: boolean; min?: number; max?: number; int?: boolean; above?: number; below?: number } = {}): number {
    const v = o[key];
    const p = at(path, key);
    if (v === undefined) {
      if (opts.required) this.err(p, 'Missing. Expected a number.');
      return def;
    }
    return this.checkNum(v, p, def, opts);
  }

  checkNum(v: unknown, p: string, def: number, opts: { min?: number; max?: number; int?: boolean; above?: number; below?: number } = {}): number {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      this.err(p, `Expected a number, found ${describe(v)}.`);
      return def;
    }
    if (opts.int && !Number.isInteger(v)) {
      this.err(p, `Expected a whole number, found ${v}.`);
      return def;
    }
    if (opts.min !== undefined && v < opts.min) {
      this.err(p, `Expected ${opts.min} or more, found ${v}.`);
      return def;
    }
    if (opts.max !== undefined && v > opts.max) {
      this.err(p, `Expected ${opts.max} or less, found ${v}.`);
      return def;
    }
    if (opts.above !== undefined && v <= opts.above) {
      this.err(p, `Expected more than ${opts.above}, found ${v}.`);
      return def;
    }
    if (opts.below !== undefined && v >= opts.below) {
      this.err(p, `Expected less than ${opts.below}, found ${v}.`);
      return def;
    }
    return v;
  }

  bool(o: Obj, key: string, path: string, def: boolean): boolean {
    const v = o[key];
    if (v === undefined) return def;
    if (typeof v !== 'boolean') {
      this.err(at(path, key), `Expected true or false, found ${describe(v)}.`);
      return def;
    }
    return v;
  }

  oneOf<T extends string>(o: Obj, key: string, path: string, allowed: readonly T[], def: T): T {
    const v = o[key];
    if (v === undefined) return def;
    if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
      this.err(at(path, key), `Expected one of ${listOr(allowed)}, found ${describe(v)}.`);
      return def;
    }
    return v as T;
  }

  color(o: Obj, key: string, path: string, def: string): string {
    const v = o[key];
    if (v === undefined) return def;
    if (typeof v !== 'string' || !HEX_COLOR.test(v)) {
      this.err(at(path, key), `Expected a color like #2f80ed, found ${describe(v)}.`);
      return def;
    }
    return v;
  }

  /** Three finite numbers; `nonZero` also refuses [0, 0, 0] (a direction). */
  vec3(o: Obj, key: string, path: string, def: Vec3, nonZero: boolean): Vec3 {
    const v = o[key];
    const p = at(path, key);
    if (v === undefined) return [def[0], def[1], def[2]];
    if (!Array.isArray(v) || v.length !== 3) {
      this.err(p, `Expected a list of three numbers, found ${describe(v)}.`);
      return [def[0], def[1], def[2]];
    }
    const before = this.errors.length;
    const out = v.map((n, i) => this.checkNum(n, idx(p, i), def[i])) as Vec3;
    if (this.errors.length > before) return [def[0], def[1], def[2]];
    if (nonZero && out[0] === 0 && out[1] === 0 && out[2] === 0) {
      this.err(p, 'Expected a direction, found [0, 0, 0].');
      return [def[0], def[1], def[2]];
    }
    return out;
  }

  /** The object at `key`, or undefined (with an error when present but not an object). */
  obj(o: Obj, key: string, path: string): Obj | undefined {
    const v = o[key];
    if (v === undefined) return undefined;
    if (!isObj(v)) {
      this.err(at(path, key), `Expected an object, found ${describe(v)}.`);
      return undefined;
    }
    return v;
  }

  /** The list at `key`, or [] (with an error when present but not a list). */
  arr(o: Obj, key: string, path: string): unknown[] {
    const v = o[key];
    if (v === undefined) return [];
    if (!Array.isArray(v)) {
      this.err(at(path, key), `Expected a list, found ${describe(v)}.`);
      return [];
    }
    return v;
  }
}

function listOr(items: readonly string[]): string {
  if (items.length <= 2) return items.join(' or ');
  return `${items.slice(0, -1).join(', ')}, or ${items[items.length - 1]}`;
}

const ROBOT_KEYS = ['format', 'name', 'model', 'alignment', 'quality', 'parts', 'pois', 'components'] as const;
const ALIGNMENT_KEYS = ['matrix', 'units', 'upAxis', 'forward', 'floorOffsetIn'] as const;
const QUALITY_KEYS = ['preset', 'triangles', 'originalTriangles'] as const;
const PART_KEYS = ['name', 'color', 'triangles', 'hidden', 'noSimplify'] as const;
const POI_KEYS = ['id', 'name', 'type', 'color', 'label', 'xIn', 'yIn', 'zIn', 'yawDeg', 'pitchDeg', 'rollDeg', 'direction', 'camera', 'component', 'visible', 'notes'] as const;
const CAMERA_KEYS = ['hfovDeg', 'vfovDeg', 'resolution', 'preset'] as const;
const COMPONENT_KEYS = ['name', 'parts', 'kind', 'pivotIn', 'axis', 'topic', 'scale', 'offset', 'units', 'speed', 'parent', 'min', 'max'] as const;

function readAlignment(r: Reader, o: Obj | undefined, path: string): Alignment {
  const d = defaultAlignment();
  if (!o) return d;
  let matrix = d.matrix;
  const m = o.matrix;
  const mp = at(path, 'matrix');
  if (m !== undefined) {
    if (!Array.isArray(m) || m.length !== 16) {
      r.err(mp, `Expected a list of 16 numbers (a 4 x 4 matrix, column-major), found ${describe(m)}${Array.isArray(m) ? ` of ${m.length}` : ''}.`);
    } else {
      const before = r.errors.length;
      const vals = m.map((n, i) => r.checkNum(n, idx(mp, i), d.matrix[i]));
      if (r.errors.length === before) {
        if (vals[3] !== 0 || vals[7] !== 0 || vals[11] !== 0 || vals[15] !== 1) {
          r.err(mp, 'Expected the last row to be 0, 0, 0, 1 (entries 3, 7, 11, and 15).');
        } else matrix = vals;
      }
    }
  }
  return {
    ...extras(o, ALIGNMENT_KEYS),
    matrix,
    units: r.oneOf(o, 'units', path, LENGTH_UNITS, d.units),
    upAxis: r.oneOf(o, 'upAxis', path, UP_AXES, d.upAxis),
    forward: r.vec3(o, 'forward', path, d.forward, true),
    floorOffsetIn: r.num(o, 'floorOffsetIn', path, d.floorOffsetIn),
  };
}

function readQuality(r: Reader, o: Obj | undefined, path: string): Quality {
  const d = defaultQuality();
  if (!o) return d;
  return {
    ...extras(o, QUALITY_KEYS),
    preset: r.oneOf(o, 'preset', path, QUALITY_PRESETS, d.preset),
    triangles: r.num(o, 'triangles', path, 0, { min: 0, int: true }),
    originalTriangles: r.num(o, 'originalTriangles', path, 0, { min: 0, int: true }),
  };
}

function readPart(r: Reader, o: Obj, path: string, i: number): PartInfo {
  return {
    ...extras(o, PART_KEYS),
    name: r.str(o, 'name', path, `Part ${i + 1}`, true),
    color: r.color(o, 'color', path, DEFAULT_PART_COLOR),
    triangles: r.num(o, 'triangles', path, 0, { min: 0, int: true }),
    hidden: r.bool(o, 'hidden', path, false),
    noSimplify: r.bool(o, 'noSimplify', path, false),
  };
}

function readCamera(r: Reader, o: Obj, path: string): PoiCamera {
  const d = LIMELIGHT_3A;
  const cam: PoiCamera = {
    ...extras(o, CAMERA_KEYS),
    hfovDeg: r.num(o, 'hfovDeg', path, d.hfovDeg, { required: true, above: 0, below: 180 }),
    vfovDeg: r.num(o, 'vfovDeg', path, d.vfovDeg, { required: true, above: 0, below: 180 }),
    resolution: [d.resolution[0], d.resolution[1]],
  };
  const res = o.resolution;
  const rp = at(path, 'resolution');
  if (res === undefined) r.err(rp, 'Missing. Expected [width, height] in pixels.');
  else if (!Array.isArray(res) || res.length !== 2) r.err(rp, `Expected [width, height] in pixels, found ${describe(res)}.`);
  else {
    const before = r.errors.length;
    const w = r.checkNum(res[0], idx(rp, 0), d.resolution[0], { min: 1, int: true });
    const h = r.checkNum(res[1], idx(rp, 1), d.resolution[1], { min: 1, int: true });
    if (r.errors.length === before) cam.resolution = [w, h];
  }
  if (o.preset !== undefined) {
    const p = r.str(o, 'preset', path, '');
    if (p) cam.preset = p;
  }
  return cam;
}

/** The id a POI entry gets: its trimmed `id`, or `poi-<n>` when that is missing, empty, or not text. */
function poiIdOf(o: Obj, i: number): string {
  return (typeof o.id === 'string' ? o.id.trim() : '') || `poi-${i + 1}`;
}

function readPoi(r: Reader, o: Obj, path: string, i: number): Poi {
  r.str(o, 'id', path, '', true); // lists a missing or bad id
  const id = poiIdOf(o, i);
  const type = r.oneOf(o, 'type', path, POI_TYPES, 'custom');
  const poi: Poi = {
    ...extras(o, POI_KEYS),
    id,
    name: r.str(o, 'name', path, id, true),
    type,
    color: r.color(o, 'color', path, POI_TYPE_COLOR[type]),
    label: r.str(o, 'label', path, ''),
    xIn: r.num(o, 'xIn', path, 0, { required: true }),
    yIn: r.num(o, 'yIn', path, 0, { required: true }),
    zIn: r.num(o, 'zIn', path, 0, { required: true }),
    yawDeg: r.num(o, 'yawDeg', path, 0),
    pitchDeg: r.num(o, 'pitchDeg', path, 0, { min: -90, max: 90 }),
    rollDeg: r.num(o, 'rollDeg', path, 0),
    visible: r.bool(o, 'visible', path, true),
    notes: r.str(o, 'notes', path, ''),
  };
  if (o.direction !== undefined) {
    const before = r.errors.length;
    const dir = r.vec3(o, 'direction', path, [1, 0, 0], true);
    if (r.errors.length === before) poi.direction = dir;
  }
  const cam = r.obj(o, 'camera', path);
  if (cam) poi.camera = readCamera(r, cam, at(path, 'camera'));
  // absent when the file has none, so an older file reads (and writes) exactly as before
  if (o.component !== undefined) {
    const component = r.str(o, 'component', path, '').trim();
    if (component) poi.component = component;
  }
  return poi;
}

function readComponent(r: Reader, o: Obj, path: string, i: number): Component {
  const kind = r.oneOf(o, 'kind', path, COMPONENT_KINDS, 'rotate');
  const parts: string[] = [];
  const pp = at(path, 'parts');
  r.arr(o, 'parts', path).forEach((p, j) => {
    if (typeof p === 'string') parts.push(p);
    else r.err(idx(pp, j), `Expected a part name, found ${describe(p)}.`);
  });
  const allowedUnits: readonly ComponentUnits[] = kind === 'rotate' ? ANGLE_UNITS : LENGTH_UNITS;
  const c: Component = {
    ...extras(o, COMPONENT_KEYS),
    name: r.str(o, 'name', path, `Component ${i + 1}`, true),
    parts,
    kind,
    pivotIn: r.vec3(o, 'pivotIn', path, [0, 0, 0], false),
    axis: r.vec3(o, 'axis', path, kind === 'rotate' ? [0, 0, 1] : [1, 0, 0], true),
    topic: r.str(o, 'topic', path, ''),
    scale: r.num(o, 'scale', path, 1),
    offset: r.num(o, 'offset', path, 0),
    units: r.oneOf(o, 'units', path, allowedUnits, kind === 'rotate' ? 'deg' : 'in'),
  };
  // the optional keys stay absent when the file has none, so an older file reads (and writes) exactly as before
  if (o.speed !== undefined) {
    if (o.speed === true) c.speed = true;
    else if (o.speed !== false) r.err(at(path, 'speed'), `Expected true or false, found ${describe(o.speed)}.`);
  }
  if (o.parent !== undefined) {
    const parent = r.str(o, 'parent', path, '').trim();
    if (parent) c.parent = parent;
  }
  const limit = (key: 'min' | 'max'): number | undefined => {
    if (o[key] === undefined) return undefined;
    const before = r.errors.length;
    const v = r.num(o, key, path, 0);
    return r.errors.length === before ? v : undefined;
  };
  const min = limit('min');
  const max = limit('max');
  if (min !== undefined) c.min = min;
  if (max !== undefined) {
    if (min !== undefined && max < min) r.err(at(path, 'max'), `Expected ${min} or more (the lower limit), found ${max}. The upper limit was left out.`);
    else c.max = max;
  }
  return c;
}

/** A component name not used in `components`, built from `base` (`Arm`, `Arm 2`, ...). */
export function uniqueComponentName(components: readonly Pick<Component, 'name'>[], base: string): string {
  const used = new Set(components.map((c) => c.name));
  const stem = base.trim() || 'Component';
  if (!used.has(stem)) return stem;
  for (let n = 2; ; n++) if (!used.has(`${stem} ${n}`)) return `${stem} ${n}`;
}

/**
 * The loop of parents through `name`, when following parents from it comes back to it: the names in order, starting
 * and ending with `name` (`['Arm', 'Turret', 'Arm']`). `parent` replaces the component's own parent (to check a change
 * before making it; null = none). Null when there is no loop. A parent no component has ends the walk (no loop).
 */
export function componentParentLoop(components: readonly Pick<Component, 'name' | 'parent'>[], name: string, parent?: string | null): string[] | null {
  const byName = new Map<string, Pick<Component, 'name' | 'parent'>>();
  for (const c of components) if (!byName.has(c.name)) byName.set(c.name, c);
  const chain = [name];
  const seen = new Set<string>([name]);
  let next = parent === undefined ? byName.get(name)?.parent : parent ?? undefined;
  while (next !== undefined) {
    chain.push(next);
    if (next === name) return chain;
    // a loop that does not pass through `name` is not this component's to report
    if (seen.has(next)) return null;
    seen.add(next);
    const c = byName.get(next);
    if (!c) return null;
    next = c.parent;
  }
  return null;
}

/** The plain sentence for a loop of parents (`componentParentLoop`'s names). */
export function componentLoopText(loop: readonly string[]): string {
  if (loop.length <= 2) return `"${loop[0]}" cannot ride on itself.`;
  const pairs: string[] = [];
  for (let k = 0; k + 1 < loop.length; k++) pairs.push(`"${loop[k]}" rides on "${loop[k + 1]}"`);
  return `The parents make a loop: ${listAnd(pairs)}.`;
}

function listAnd(items: readonly string[]): string {
  if (items.length <= 2) return items.join(' and ');
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/**
 * The file-level component checks, after each component is read: a repeated name is renamed (parents name components,
 * so names stay unique; a parent that named the repeated name means the first one), and a parent that no component has,
 * or one that makes a loop, is left out. Each is listed at its component's path.
 */
function checkComponents(r: Reader, components: Component[], paths: Map<Component, string>): void {
  const names = new Set<string>();
  for (const c of components) {
    if (names.has(c.name)) {
      const renamed = uniqueComponentName(components, c.name);
      r.err(at(paths.get(c) ?? '', 'name'), `The name "${c.name}" is used by another component. This one was renamed "${renamed}".`);
      c.name = renamed;
    }
    names.add(c.name);
  }
  for (const c of components) {
    if (c.parent === undefined) continue;
    const p = at(paths.get(c) ?? '', 'parent');
    if (c.parent === c.name) {
      r.err(p, `${componentLoopText([c.name, c.name])} The parent was left out.`);
      delete c.parent;
    } else if (!names.has(c.parent)) {
      r.err(p, `No component is named "${c.parent}". The parent was left out.`);
      delete c.parent;
    } else {
      const loop = componentParentLoop(components, c.name);
      if (loop) {
        r.err(p, `${componentLoopText(loop)} This parent was left out.`);
        delete c.parent;
      }
    }
  }
}

/** Reads each list entry that is an object; any other entry is dropped and listed. */
function readList<T>(r: Reader, list: unknown[], path: string, what: string, read: (o: Obj, p: string, i: number) => T): T[] {
  const out: T[] = [];
  list.forEach((item, i) => {
    const p = idx(path, i);
    if (!isObj(item)) r.err(p, `Expected ${what} (an object), found ${describe(item)}. It was left out.`);
    else out.push(read(item, p, i));
  });
  return out;
}

/**
 * Reads a `robot3d.json` (the parsed value, or its text). Never throws.
 *
 * `value` is null only when the input is not a robot3d sidecar (not an object, not JSON, a missing or different
 * format, or another format major). Otherwise every bad value is replaced by its default and listed in `errors` with its
 * path; missing optional values take their defaults silently; unknown keys are kept at every level; a list entry that
 * is not an object is dropped and listed; a repeated POI id is renamed (`camera-2`) and listed, so ids stay unique; and
 * so is a repeated component name (`Arm 2`), while a component parent that no component has, or that makes a loop, is
 * left out and listed (a file with no parents reads exactly as before), and so is a POI's `component` that no component
 * has.
 */
export function parseRobot3d(raw: unknown): Robot3dParse {
  const r = new Reader();
  let data: unknown = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch (e) {
      return { value: null, errors: [{ path: '', message: `Not valid JSON: ${e instanceof Error ? e.message : String(e)}` }] };
    }
  }
  if (!isObj(data)) return { value: null, errors: [{ path: '', message: `Expected an object, found ${describe(data)}.` }] };

  const fmt = data.format;
  if (fmt === undefined) return { value: null, errors: [{ path: 'format', message: `Missing. Expected "${ROBOT3D_FORMAT}".` }] };
  const m = typeof fmt === 'string' ? FORMAT_RE.exec(fmt) : null;
  if (!m) return { value: null, errors: [{ path: 'format', message: `Expected "${ROBOT3D_FORMAT}", found ${describe(fmt)}.` }] };
  if (Number(m[1]) !== ROBOT3D_FORMAT_MAJOR) {
    return {
      value: null,
      errors: [{ path: 'format', message: `This file is format version ${m[1]}; this version of Kinetic reads version ${ROBOT3D_FORMAT_MAJOR}. Update Kinetic to open it.` }],
    };
  }

  // Read in file order so the errors list in the order a reader meets them.
  const name = r.str(data, 'name', '', '');
  let model: string | null = null;
  if (data.model !== undefined && data.model !== null) {
    if (typeof data.model === 'string') model = data.model || null;
    else r.err('model', `Expected a file name or null, found ${describe(data.model)}.`);
  }
  const alignment = readAlignment(r, r.obj(data, 'alignment', ''), 'alignment');
  const quality = readQuality(r, r.obj(data, 'quality', ''), 'quality');
  const parts = readList(r, r.arr(data, 'parts', ''), 'parts', 'a part', (o, p, i) => readPart(r, o, p, i));
  // Every id in the file is taken up front, so a renamed duplicate never collides with a later POI's id.
  const poiList = r.arr(data, 'pois', '');
  const taken = new Set(poiList.flatMap((o, i) => (isObj(o) ? [poiIdOf(o, i)] : [])));
  const kept = new Set<string>();
  const poiPaths = new Map<Poi, string>();
  const pois = readList(r, poiList, 'pois', 'a POI', (o, p, i) => {
    const poi = readPoi(r, o, p, i);
    poiPaths.set(poi, p);
    if (kept.has(poi.id)) {
      const renamed = uniquePoiId([...taken].map((id) => ({ id })), poi.id);
      r.err(at(p, 'id'), `The id "${poi.id}" is used by another POI. This one was renamed "${renamed}".`);
      poi.id = renamed;
      taken.add(renamed);
    }
    kept.add(poi.id);
    return poi;
  });
  const componentPaths = new Map<Component, string>();
  const components = readList(r, r.arr(data, 'components', ''), 'components', 'a component', (o, p, i) => {
    const c = readComponent(r, o, p, i);
    componentPaths.set(c, p);
    return c;
  });
  checkComponents(r, components, componentPaths);
  // a POI that rides on a component no component is named after rides on the robot
  const componentNames = new Set(components.map((c) => c.name));
  pois.forEach((poi) => {
    if (poi.component === undefined || componentNames.has(poi.component)) return;
    r.err(at(poiPaths.get(poi) ?? '', 'component'), `No component is named "${poi.component}". The point rides on the robot.`);
    delete poi.component;
  });

  const value: Robot3d = { ...extras(data, ROBOT_KEYS), format: ROBOT3D_FORMAT, name, model, alignment, quality, parts, pois, components };
  return { value, errors: r.errors };
}
