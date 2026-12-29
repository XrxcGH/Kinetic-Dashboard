// Field components: parts of the FIELD, not the robot, that turn or slide, such as a see-saw or a gate.
// They live in the field frame and move with a value that comes live or from a replay through a topic, which the automatic binding (autoBind.ts) names
// `Field/Elements/<componentId>`.
//
// Where they come from, per field preset:
//   - The season pack: a `fieldComponents` block keyed by component id, applied when the pack's `fieldPreset` is the
//     preset the 3D view draws. Its `parts` name the nodes of Kinetic's own field (fieldMesh.ts names every primitive by
//     its id, such as `cell.<id>`, `plate.<id>`, or `tag.<n>`), so the generic field moves them as simple shapes.
//   - A local sidecar next to a local .glb or .gltf field model (officialFieldMesh.ts imports both; they stay on this
//     computer). Its components win over the pack's with the same id, and they name the model's own nodes.
//
// The sidecar (the schema; a component reuses robot3d.json's `Component` keys, shared/robot3d.ts):
//
//   {
//     "format": "kinetic.fieldComponents/1",
//     "modelUnits": "m",
//     "fieldComponents": {
//       "gateLeft": {
//         "label": "Left gate",
//         "parts": ["Gate_Left", "Gate_Left_Latch"],
//         "kind": "rotate",
//         "pivotIn": [0, -12.75, 43.95],
//         "axis": [0, 1, 0],
//         "units": "rad",
//         "min": -0.5236,
//         "max": 0.5236,
//         "drawnAt": -0.5236
//       }
//     }
//   }
//
//   format      optional; "kinetic.fieldComponents/1".
//   modelUnits  optional; the model file's length unit: "m" (default, glTF's own), "mm", or "in". The model is placed like
//               the official field import: origin at the field center on the tile top, +X toward blue, +Y up, +Z toward
//               the audience.
//   Per component (the key is its id, letters, digits, "_" and "-", starting with a letter):
//   parts       the names of the model's nodes that move (exact, or as three.js spells them: spaces become "_").
//   kind        "rotate" (default) about `axis` through `pivotIn`, or "slide" along `axis`.
//   pivotIn     the pivot (or the slide's zero point), inches, in `frame`. Default [0, 0, 0].
//   axis        the turn axis (right-hand rule) or the slide direction, in `frame`; any length but not zero.
//   frame       "ftc" (default: the FTC field frame, origin at the center, +y from the red wall toward blue) or "pedro".
//   units       "rad" (default) or "deg" for rotate; "in" (default), "mm", or "m" for slide.
//   scale, offset  model value = topic value x scale + offset (defaults 1 and 0).
//   min, max    limits on the model value; the parts never move past them.
//   drawnAt     the model value at which the file draws the parts (default 0). A CAD field drawn in its match-start
//               state, with a see-saw tipped to one side, gives that tip here, so a value of 0 shows it level.
//   topic       optional; empty means `Field/Elements/<id>` under any log prefix, or a topic tagged
//               {"role":"fieldComponent","component":"<id>"}.
//   parent      optional; another field component this one rides on (its parts must not sit inside the parent's).
//   label       optional; the name the panel shows (the id otherwise).
//
// The topic's value: a number is the rotate or slide amount, through scale, offset, and limits. A Pose3d (a stride-7
// [x, y, z (in), qw, qx, qy, qz] array, or a pose [x, y, heading]) is the absolute pose of the component's pivot frame in
// the topic's frame (`meta.frame`, else "ftc"): at the pivot with no turn, the parts stand as a number value of 0 shows
// them (level for a see-saw drawn tipped, through `drawnAt`), so a pose and a number agree. With no value yet, the parts
// stand as drawn.
//
// `FieldComponentsDriver` moves the nodes in a 3D view: a group placed first under the field's root that applies the
// newest values each time the scene updates its matrices (the view renders when the robot values change), so no frame
// callback is needed. It reads and writes only matrices, names, and parents.
//
// Node-importable: three's DOM-free Group only, zustand, and pure modules (relative runtime imports carry .ts).
import { Group, PropertyBinding, type Object3D } from 'three';
import { create } from 'zustand';
import { ANGLE_UNITS, LENGTH_UNITS, type Component, type ComponentKind, type ComponentUnits, type LengthUnits, type Vec3 } from '../../../shared/robot3d.ts';
import type { TopicInfo } from '../../../shared/protocol.ts';
import {
  mat4Identity, mat4Invert, mat4Multiply, mat4RotationZ, mat4TransformDirection, mat4TransformPoint, mat4Translation, vecLength, type Mat4,
} from '../../../shared/robot3dFrames.ts';
import { componentModelValue, componentMatrix, componentOrder, effectiveParents, robotValuesNow, type ComponentValue, type RobotValues } from './components.ts';
import type { FieldFrame } from './sceneFrame.ts';
import { signed } from '../../lib/num.ts';

// ------------------------------------------------------------------------------------------------ the schema

export const FIELD_COMPONENTS_FORMAT = 'kinetic.fieldComponents/1';
/** The topic prefix of a field component's value. */
export const FIELD_ELEMENTS_PREFIX = 'Field/Elements/';
/** The role (topic metadata) of a field component's value, with `component` naming the id. */
export const FIELD_COMPONENT_ROLE = 'fieldComponent';
/** The sidecar names looked for next to a local field model: a fixed name, or the model's name with this ending. */
export const FIELD_SIDECAR_NAME = 'field3d.local.json';
export const FIELD_SIDECAR_SUFFIX = '.field3d.json';

const ID_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** One field component: robot3d.json's `Component` (its `name` is the id) plus the field keys. */
export interface FieldComponentDef extends Component {
  /** The frame of `pivotIn` and `axis`. */
  frame: FieldFrame;
  /** The model value at which the model draws the parts. */
  drawnAt: number;
  /** The panel's name for it (the id when the file gives none). */
  label: string;
  /** Where it came from. */
  source: 'season' | 'sidecar';
}

export interface FieldComponentsParse {
  list: FieldComponentDef[];
  /** Plain sentences, one per problem (the component is left out, or the key falls back to its default). */
  errors: string[];
}

const COMPONENT_KEYS = new Set(['label', 'parts', 'kind', 'pivotIn', 'axis', 'frame', 'units', 'scale', 'offset', 'min', 'max', 'drawnAt', 'topic', 'parent']);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function vec3Of(v: unknown): Vec3 | null {
  return Array.isArray(v) && v.length === 3 && v.every(finite) ? [v[0], v[1], v[2]] : null;
}

/** Reads a `fieldComponents` block (an object keyed by component id), from the season pack or a sidecar. */
export function parseFieldComponentsBlock(block: unknown, source: FieldComponentDef['source']): FieldComponentsParse {
  const list: FieldComponentDef[] = [];
  const errors: string[] = [];
  if (block === undefined || block === null) return { list, errors };
  if (!isObj(block)) return { list, errors: ['"fieldComponents" should be an object keyed by component id.'] };
  for (const [id, raw] of Object.entries(block)) {
    const at = `"${id}"`;
    if (!ID_RE.test(id)) {
      errors.push(`${at} is not a component id (letters, digits, "_" and "-", starting with a letter), so it was left out.`);
      continue;
    }
    if (!isObj(raw)) {
      errors.push(`${at} should be an object, so it was left out.`);
      continue;
    }
    const parts = Array.isArray(raw.parts) ? raw.parts.filter((p): p is string => typeof p === 'string' && p.trim() !== '').map((p) => p.trim()) : [];
    if (!parts.length) {
      errors.push(`${at} lists no parts, so it was left out.`);
      continue;
    }
    const kind: ComponentKind = raw.kind === 'slide' ? 'slide' : 'rotate';
    if (raw.kind !== undefined && raw.kind !== 'rotate' && raw.kind !== 'slide') errors.push(`${at}: "kind" should be "rotate" or "slide"; "rotate" was used.`);
    const allowed: readonly ComponentUnits[] = kind === 'rotate' ? ANGLE_UNITS : LENGTH_UNITS;
    let units: ComponentUnits = kind === 'rotate' ? 'rad' : 'in';
    if (raw.units !== undefined) {
      if ((allowed as readonly unknown[]).includes(raw.units)) units = raw.units as ComponentUnits;
      else errors.push(`${at}: "units" should be one of ${allowed.join(', ')}; ${units} was used.`);
    }
    let axis: Vec3 = kind === 'rotate' ? [0, 0, 1] : [1, 0, 0];
    if (raw.axis !== undefined) {
      const a = vec3Of(raw.axis);
      if (a && vecLength(a) > 0) axis = a;
      else {
        errors.push(`${at}: "axis" should be three numbers, not all zero, so it was left out.`);
        continue;
      }
    }
    let pivotIn: Vec3 = [0, 0, 0];
    if (raw.pivotIn !== undefined) {
      const p = vec3Of(raw.pivotIn);
      if (p) pivotIn = p;
      else errors.push(`${at}: "pivotIn" should be three numbers in inches; [0, 0, 0] was used.`);
    }
    const num = (key: string, d: number): number => {
      if (raw[key] === undefined) return d;
      if (finite(raw[key])) return raw[key] as number;
      errors.push(`${at}: "${key}" should be a number; ${d} was used.`);
      return d;
    };
    const frame: FieldFrame = raw.frame === 'pedro' ? 'pedro' : 'ftc';
    if (raw.frame !== undefined && raw.frame !== 'ftc' && raw.frame !== 'pedro') errors.push(`${at}: "frame" should be "ftc" or "pedro"; "ftc" was used.`);
    const extras: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) if (!COMPONENT_KEYS.has(k)) extras[k] = v;
    const def: FieldComponentDef = {
      ...extras,
      name: id,
      parts,
      kind,
      pivotIn,
      axis,
      topic: typeof raw.topic === 'string' ? raw.topic.trim() : '',
      scale: num('scale', 1),
      offset: num('offset', 0),
      units,
      frame,
      drawnAt: num('drawnAt', 0),
      label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : id,
      source,
    };
    if (typeof raw.parent === 'string' && raw.parent.trim()) def.parent = raw.parent.trim();
    const min = raw.min === undefined ? undefined : num('min', 0);
    const max = raw.max === undefined ? undefined : num('max', 0);
    if (min !== undefined && finite(raw.min)) def.min = min;
    if (max !== undefined && finite(raw.max)) {
      if (def.min !== undefined && max < def.min) errors.push(`${at}: "max" is below "min", so the upper limit was left out.`);
      else def.max = max;
    }
    list.push(def);
  }
  return { list, errors };
}

export interface FieldSidecar extends FieldComponentsParse {
  /** The model file's length unit. */
  modelUnits: LengthUnits;
}

/** Reads a local sidecar (see the file comment). */
export function parseFieldSidecar(raw: unknown): FieldSidecar {
  if (!isObj(raw)) return { list: [], errors: ['The components file should hold one JSON object.'], modelUnits: 'm' };
  const errors: string[] = [];
  if (raw.format !== undefined && raw.format !== FIELD_COMPONENTS_FORMAT) errors.push(`"format" should be "${FIELD_COMPONENTS_FORMAT}".`);
  let modelUnits: LengthUnits = 'm';
  if (raw.modelUnits !== undefined) {
    if ((LENGTH_UNITS as readonly unknown[]).includes(raw.modelUnits)) modelUnits = raw.modelUnits as LengthUnits;
    else errors.push('"modelUnits" should be "m", "mm", or "in"; "m" was used.');
  }
  const block = parseFieldComponentsBlock(raw.fieldComponents, 'sidecar');
  return { list: block.list, errors: [...errors, ...block.errors], modelUnits };
}

/** The pack's components for a preset: none unless the pack's `fieldPreset` is that preset. */
export function seasonFieldComponents(pack: { fieldPreset?: unknown; fieldComponents?: unknown } | null | undefined, presetId: string): FieldComponentsParse {
  if (!pack || pack.fieldPreset !== presetId) return { list: [], errors: [] };
  return parseFieldComponentsBlock(pack.fieldComponents, 'season');
}

/** The pack's list with the sidecar's components in place of the ones with the same id (sidecar ones added after). */
export function mergeFieldComponents(season: readonly FieldComponentDef[], sidecar: readonly FieldComponentDef[]): FieldComponentDef[] {
  const local = new Map(sidecar.map((c) => [c.name, c]));
  const out = season.map((c) => local.get(c.name) ?? c);
  const seen = new Set(season.map((c) => c.name));
  for (const c of sidecar) if (!seen.has(c.name)) out.push(c);
  return out;
}

// ------------------------------------------------------------------------------------------------ frames and values

/** A field frame's inches to Pedro inches: identity for 'pedro'; for 'ftc' px = y + S/2, py = S/2 - x (routePlan.ts). */
export function frameToPedroMatrix(frame: FieldFrame, S: number): Mat4 {
  if (frame !== 'ftc') return mat4Identity();
  return [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, S / 2, S / 2, 0, 1];
}

/** A rotation matrix from a unit quaternion (w, x, y, z; normalized here). */
export function mat4FromQuaternion(w: number, x: number, y: number, z: number): Mat4 {
  const n = Math.hypot(w, x, y, z) || 1;
  w /= n;
  x /= n;
  y /= n;
  z /= n;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y), 0,
    2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x), 0,
    2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ];
}

/** The value a component reads: an amount (rotate or slide), an absolute pose, or nothing. */
export type FieldComponentReading =
  | { kind: 'amount'; value: ComponentValue }
  | { kind: 'pose'; /** [x, y, z, qw, qx, qy, qz] or [x, y, heading], inches and radians */ pose: number[]; frame: FieldFrame }
  | { kind: 'none' };

/** Reads a topic value for a component (see the file comment). */
export function readFieldComponent(def: Pick<Component, 'scale' | 'offset' | 'min' | 'max'>, v: unknown, info?: TopicInfo): FieldComponentReading {
  if (finite(v)) {
    const value = componentModelValue(def, v);
    return value.value === null ? { kind: 'none' } : { kind: 'amount', value };
  }
  if (Array.isArray(v) && v.every(finite)) {
    const frame: FieldFrame = info?.meta?.frame === 'pedro' ? 'pedro' : 'ftc';
    if (v.length === 7) return { kind: 'pose', pose: v as number[], frame };
    if (v.length === 3 && (info?.kind === 'pose' || info?.meta?.struct === 'Pose3d' || info?.meta?.struct === 'Pose2d')) return { kind: 'pose', pose: v as number[], frame };
  }
  return { kind: 'none' };
}

/**
 * The topic a component reads, or null: its `topic` when it has one; else a topic tagged with the field component role and its id;
 * else `Field/Elements/<id>` itself, or under a log prefix (the fewest prefix levels, then the shortest name). Ids
 * compare without case.
 */
const depth = (name: string) => name.split('/').length;

export function fieldComponentTopic(def: Pick<Component, 'name' | 'topic'>, topics: Readonly<Record<string, TopicInfo>>): string | null {
  if (def.topic) return def.topic;
  const id = def.name.toLowerCase();
  for (const name in topics) {
    const m = topics[name]?.meta;
    if (m?.role === FIELD_COMPONENT_ROLE && typeof m.component === 'string' && m.component.toLowerCase() === id) return name;
  }
  const want = `${FIELD_ELEMENTS_PREFIX}${def.name}`.toLowerCase();
  let best: string | null = null;
  for (const name in topics) {
    const n = name.toLowerCase();
    if (n === want) return name;
    if (n.endsWith(`/${want}`) && (best === null || depth(name) < depth(best) || (depth(name) === depth(best) && name.length < best.length))) best = name;
  }
  return best;
}

/**
 * One component's own motion in Pedro inches (field frame), from a reading, for a field of side S: the identity with
 * no value, a turn or slide by (model value - drawnAt), or the pose's rigid move of the pivot frame from the value-0
 * state (the parts first turned or slid by -drawnAt).
 */
export function fieldComponentMotion(def: FieldComponentDef, reading: FieldComponentReading, S: number): Mat4 {
  if (reading.kind === 'none') return mat4Identity();
  const A = frameToPedroMatrix(def.frame, S);
  const pivot = mat4TransformPoint(A, def.pivotIn);
  const moving = { kind: def.kind, units: def.units, pivotIn: pivot, axis: mat4TransformDirection(A, def.axis) };
  if (reading.kind === 'amount') {
    if (reading.value.value === null) return mat4Identity();
    return componentMatrix(moving, reading.value.value - def.drawnAt);
  }
  const Af = frameToPedroMatrix(reading.frame, S);
  const AfInv = mat4Invert(Af) ?? mat4Identity();
  const pf = mat4TransformPoint(AfInv, pivot);
  const p = reading.pose;
  const pose =
    p.length === 7
      ? mat4Multiply(mat4Translation(p[0], p[1], p[2]), mat4FromQuaternion(p[3], p[4], p[5], p[6]))
      : mat4Multiply(mat4Translation(p[0], p[1], pf[2]), mat4RotationZ(p[2]));
  const rigid = mat4Multiply(mat4Multiply(Af, pose), mat4Multiply(mat4Translation(-pf[0], -pf[1], -pf[2]), AfInv));
  return def.drawnAt ? mat4Multiply(rigid, componentMatrix(moving, -def.drawnAt)) : rigid;
}

/** What the motion step needs of the robot values (`RobotValues` of components.ts). */
export type FieldValuesReader = () => RobotValues | null;

/** Every component's whole motion (its parents' first), Pedro inches, with `readValue` giving each one's reading. */
export function fieldComponentMotions(
  list: readonly FieldComponentDef[],
  S: number,
  readValue: (def: FieldComponentDef) => FieldComponentReading,
): Map<string, Mat4> {
  const parents = effectiveParents(list);
  const out = new Map<string, Mat4>();
  for (const c of componentOrder(list)) {
    const own = fieldComponentMotion(c, readValue(c), S);
    const p = parents.get(c.name);
    const pm = p ? out.get(p) : undefined;
    out.set(c.name, pm ? mat4Multiply(pm, own) : own);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ the store

export type FieldModelKind = 'generic' | 'official' | 'local';

export interface SeasonFieldSource {
  packId: string;
  packName: string;
  fieldPreset: string;
  list: FieldComponentDef[];
  errors: string[];
}

export interface LocalFieldSource extends FieldSidecar {
  /** The sidecar's file name ('' when the model has none). */
  name: string;
}

interface FieldComponentsStore {
  /** The active season pack's block (null with no pack, or a pack with no field preset). */
  season: SeasonFieldSource | null;
  /** Per preset: the local model's sidecar. */
  local: Record<string, LocalFieldSource | undefined>;
  /** Per preset and model kind: whether each component found a node of the model shown (the driver writes it). */
  found: Record<string, Record<string, boolean> | undefined>;
}

export const useFieldComponents = create<FieldComponentsStore>(() => ({ season: null, local: {}, found: {} }));

let lastPack: unknown = undefined;

/** The active season pack (a validated pack, or null), from the page (lib/season.ts). Same pack again is a no-op. */
export function setSeasonFieldPack(pack: { id?: unknown; name?: unknown; fieldPreset?: unknown; fieldComponents?: unknown } | null | undefined): void {
  if (pack === lastPack) return;
  lastPack = pack;
  if (!pack || typeof pack.fieldPreset !== 'string') {
    if (useFieldComponents.getState().season !== null) useFieldComponents.setState({ season: null });
    return;
  }
  const r = seasonFieldComponents(pack, pack.fieldPreset);
  useFieldComponents.setState({
    season: { packId: String(pack.id ?? ''), packName: String(pack.name ?? ''), fieldPreset: pack.fieldPreset, list: r.list, errors: r.errors },
  });
}

/** A preset's local sidecar (null when its local model has none, or there is no local model). */
export function setLocalFieldComponents(presetId: string, source: LocalFieldSource | null): void {
  useFieldComponents.setState((s) => ({ local: { ...s.local, [presetId]: source ?? undefined } }));
}

const EMPTY: readonly FieldComponentDef[] = [];
const activeCache = new Map<string, { season: SeasonFieldSource | null; local: LocalFieldSource | undefined; list: readonly FieldComponentDef[] }>();

/** The components for a preset's view: the pack's, plus the sidecar's on a local model. The same array while unchanged. */
export function activeFieldComponents(presetId: string, model: FieldModelKind): readonly FieldComponentDef[] {
  const s = useFieldComponents.getState();
  const season = s.season && s.season.fieldPreset === presetId ? s.season : null;
  const local = model === 'local' ? s.local[presetId] : undefined;
  const key = `${presetId}|${model}`;
  const hit = activeCache.get(key);
  if (hit && hit.season === season && hit.local === local) return hit.list;
  const list = local ? mergeFieldComponents(season?.list ?? [], local.list) : season?.list ?? EMPTY;
  activeCache.set(key, { season, local, list });
  return list;
}

function writeFound(key: string, found: Record<string, boolean>): void {
  const prev = useFieldComponents.getState().found[key];
  if (prev && Object.keys(prev).length === Object.keys(found).length && Object.entries(found).every(([k, v]) => prev[k] === v)) return;
  useFieldComponents.setState((s) => ({ found: { ...s.found, [key]: found } }));
}

/** The `found` key of a preset's model. */
export function foundKey(presetId: string, model: FieldModelKind): string {
  return `${presetId}|${model}`;
}

// ------------------------------------------------------------------------------------------------ nodes

/** The name three.js's glTF loader gives a node name (spaces to "_", reserved characters removed). */
export function loaderNodeName(name: string): string {
  return PropertyBinding.sanitizeNodeName(name);
}

/** What the driver needs of a scene node (a three.js `Object3D` fits). */
export interface FieldNode {
  name: string;
  parent: FieldNode | null;
  children: FieldNode[];
  matrix: { elements: number[] };
  matrixAutoUpdate: boolean;
  matrixWorldNeedsUpdate: boolean;
  updateMatrix?(): void;
}

/** Every node under `root` by name (the first one of each name), the root left out. */
export function nodesByName(root: FieldNode): Map<string, FieldNode> {
  const out = new Map<string, FieldNode>();
  const walk = (n: FieldNode) => {
    for (const c of n.children) {
      if (c.name && !out.has(c.name)) out.set(c.name, c);
      walk(c);
    }
  };
  walk(root);
  return out;
}

/** A part name's node: the name itself, else as the glTF loader spells it. */
export function findPart(byName: ReadonlyMap<string, FieldNode>, part: string): FieldNode | undefined {
  return byName.get(part) ?? byName.get(loaderNodeName(part));
}

/** The node names of the components' parts and every node above them, under `root` (the "Omit game pieces named" pattern never hides these). */
export function protectedNodes(root: FieldNode, list: readonly Pick<Component, 'parts'>[]): Set<FieldNode> {
  const byName = nodesByName(root);
  const out = new Set<FieldNode>();
  for (const c of list) {
    for (const part of c.parts) {
      for (let n: FieldNode | null | undefined = findPart(byName, part); n && n !== root; n = n.parent) out.add(n);
    }
  }
  return out;
}

export interface RigEntry {
  node: FieldNode;
  base: number[];
  autoUpdate: boolean;
  /** The node's parent space to Pedro inches, and back. */
  toPedro: Mat4;
  fromPedro: Mat4;
  component: string;
}

/** The matrix of a node (composed from its position, rotation, and scale when it updates itself). */
function localMatrix(n: FieldNode): number[] {
  if (n.matrixAutoUpdate) n.updateMatrix?.();
  return n.matrix.elements.slice();
}

/**
 * The moving nodes of a list under `root`, each with its parent space in Pedro inches (`rootToPedro` is the root's
 * space). A node named by two components moves with the first. Returns the found map too (by component id).
 */
export function buildFieldRig(root: FieldNode, rootToPedro: Mat4, list: readonly FieldComponentDef[]): { entries: RigEntry[]; found: Record<string, boolean> } {
  const byName = nodesByName(root);
  const entries: RigEntry[] = [];
  const found: Record<string, boolean> = {};
  const used = new Set<FieldNode>();
  for (const c of list) {
    found[c.name] = false;
    for (const part of c.parts) {
      const node = findPart(byName, part);
      if (!node || used.has(node)) continue;
      used.add(node);
      found[c.name] = true;
      let toPedro = mat4Identity();
      for (let p = node.parent; p && p !== root; p = p.parent) toPedro = mat4Multiply(localMatrix(p), toPedro);
      toPedro = mat4Multiply(rootToPedro, toPedro);
      entries.push({ node, base: localMatrix(node), autoUpdate: node.matrixAutoUpdate, toPedro, fromPedro: mat4Invert(toPedro) ?? mat4Identity(), component: c.name });
    }
  }
  return { entries, found };
}

/** Puts every rig node where its component's motion says (null or missing: as drawn). */
export function applyFieldRig(entries: readonly RigEntry[], motions: ReadonlyMap<string, Mat4> | null): void {
  for (const e of entries) {
    const m = motions?.get(e.component);
    const el = m ? mat4Multiply(mat4Multiply(e.fromPedro, mat4Multiply(m, e.toPedro)), e.base) : e.base;
    e.node.matrixAutoUpdate = false;
    const dst = e.node.matrix.elements;
    for (let i = 0; i < 16; i++) dst[i] = el[i];
    e.node.matrixWorldNeedsUpdate = true;
  }
}

/** Puts every rig node back as drawn, updating itself again as before. */
export function resetFieldRig(entries: readonly RigEntry[]): void {
  applyFieldRig(entries, null);
  for (const e of entries) e.node.matrixAutoUpdate = e.autoUpdate;
}

// ------------------------------------------------------------------------------------------------ the driver

export interface FieldComponentsDriverOptions {
  /** The node the parts are looked up under. */
  root: Object3D;
  /** The root's own space to Pedro inches. */
  rootToPedro: Mat4;
  /** The field side, inches. */
  size: number;
  /** The components now (the same array while unchanged). */
  components(): readonly FieldComponentDef[];
  /** The robot values now (default: components.ts robotValuesNow, live or replayed). */
  read?: FieldValuesReader;
  /** Where to record which components found a node ('' records nothing). */
  foundKey?: string;
}

/** The driver's name in the scene graph. */
export const FIELD_COMPONENTS_NODE = 'field3d.components';

/**
 * Moves the field components' nodes under `root` (see the file comment). Add it as the FIRST child of `root` or of an
 * ancestor of the moving nodes, so it runs before they update their world matrices.
 */
export class FieldComponentsDriver extends Group {
  private readonly opts: FieldComponentsDriverOptions;
  private list: readonly FieldComponentDef[] | null = null;
  private entries: RigEntry[] = [];
  private lastValues: unknown = undefined;
  private lastTopics: unknown = undefined;
  private topicCache = new Map<string, string | null>();
  private released = false;

  constructor(opts: FieldComponentsDriverOptions) {
    super();
    this.name = FIELD_COMPONENTS_NODE;
    this.opts = opts;
  }

  /** Applies the newest values (cheap when nothing changed). */
  step(): void {
    if (this.released) return;
    const list = this.opts.components();
    let rebuilt = false;
    if (list !== this.list) {
      resetFieldRig(this.entries);
      this.list = list;
      const rig = list.length ? buildFieldRig(this.opts.root as unknown as FieldNode, this.opts.rootToPedro, list) : { entries: [], found: {} };
      this.entries = rig.entries;
      if (this.opts.foundKey) writeFound(this.opts.foundKey, rig.found);
      rebuilt = true;
    }
    if (!this.entries.length) return;
    const rv = (this.opts.read ?? robotValuesNow)();
    const values = rv?.values;
    const topics = rv?.topics;
    if (!rebuilt && values === this.lastValues && topics === this.lastTopics) return;
    if (topics !== this.lastTopics) this.topicCache.clear();
    this.lastValues = values;
    this.lastTopics = topics;
    if (!rv) return applyFieldRig(this.entries, null);
    const motions = fieldComponentMotions(list, this.opts.size, (c) => {
      let topic = this.topicCache.get(c.name);
      if (topic === undefined) {
        topic = fieldComponentTopic(c, rv.topics);
        this.topicCache.set(c.name, topic);
      }
      return topic ? readFieldComponent(c, rv.values[topic], rv.topics[topic]) : { kind: 'none' };
    });
    applyFieldRig(this.entries, motions);
  }

  override updateMatrixWorld(force?: boolean): void {
    this.step();
    super.updateMatrixWorld(force);
  }

  /** Puts the nodes back as drawn and stops for good (the field object keeps them). */
  release(): void {
    this.released = true;
    resetFieldRig(this.entries);
    this.entries = [];
    this.list = null;
  }
}

/** A driver placed first under `opts.root`. */
export function addFieldComponentsDriver(opts: FieldComponentsDriverOptions): FieldComponentsDriver {
  const d = new FieldComponentsDriver(opts);
  const root = opts.root;
  root.add(d);
  const i = root.children.indexOf(d);
  if (i > 0) {
    root.children.splice(i, 1);
    root.children.unshift(d);
  }
  return d;
}

// ------------------------------------------------------------------------------------------------ the panel's words

/** A reading as the panel shows it: degrees for a turn, inches for a slide, or "Pose". */
export function fieldComponentReadout(def: Pick<FieldComponentDef, 'kind' | 'units'>, reading: FieldComponentReading): string {
  if (reading.kind === 'none') return '';
  if (reading.kind === 'pose') return 'Pose';
  const v = reading.value.value ?? 0;
  if (def.kind === 'rotate') {
    const deg = def.units === 'rad' ? (v * 180) / Math.PI : v;
    return `${signed(deg, 1, false)}°`;
  }
  return `${signed(v, 2, false)} ${def.units}`;
}
