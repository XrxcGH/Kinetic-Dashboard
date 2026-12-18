// The object types of the 3D Field page's Objects list (ROBOT3D-SPEC §3b "Object list UX"; item 8 plan S26): what each
// kind of object draws, the robot data it reads, and a plain check of whether a topic fits it.
//
// - Robot and ghost read a pose topic: [x, y, heading], with x and y in inches and the heading in radians, in the
//   topic's meta.frame (else the app's Field frame), read by `poseObjects.ts` `readPose`, the reader the pose layers and
//   the Field widget use. A robot is a solid box the size of the robot shown; a ghost is a see-through one.
// - A trajectory reads a path topic ([x0, y0, x1, y1, …] in inches, kind 'path') or a route plan (kind 'route', read
//   by `field/routePlan.ts` `parseRoutePlan`; its drive steps are the ribbon), and draws a ribbon on the floor the way
//   `planObjects.ts` draws planned routes.
// - A component set reads a number list with four numbers per part, relative to its robot: x forward, y left, and z up in
//   inches from the robot's tracking point (the robot frame of `shared/robot3dFrames.ts`), then yaw in radians
//   ([x, y, z, yaw, x, y, z, yaw, …]); a Kinetic double[] topic carries it. Each part is a small box that moves with
//   its robot (a robot object in the list, else the main robot pose).
//
// `checkObjectTopic` says in words why a topic does not fit ("Field/Auto is a route plan, and a robot needs a pose
// topic: ..."), so the list refuses it with that reason. Registration point: `OBJECT_TYPE_LIST` below, one entry per
// type. 8 S27 (and QB-G2, G44) appends six types there, so a saved list keeps them on load; their drawers, the pure
// readers they draw from, and the functions G47's automatic binding calls are in `extraObjects.ts`, which registers the
// drawers through `objectObjects.ts` `registerObjectDrawer` when it loads:
// - Vision target lines read the ids of the AprilTags a camera sees (a number list, the `tagIds` role of a Kinetic
//   vision group) and draw a line from the robot's camera point to each of the field's tags with that id.
// - AprilTags read a tag-pose topic: eight numbers per tag, [id, x, y, z, qw, qx, qy, qz], inches and the FTC SDK tag
//   quaternion (the Tag map's convention: x right, y down, z into the tag), in the topic's frame.
// - Game pieces read three numbers per piece ([x, y, z], the piece's center in inches, QB-G2) or seven ([x, y, z, qw,
//   qx, qy, qz], QB-G44), in the topic's frame. `pieceStride` says which: meta.stride (3 or 7) or a struct name in the
//   topic's type or meta.struct (Pose3d is 7, Translation3d is 3) first; else the length (a multiple of only one of 3
//   and 7 is that stride); a multiple of both (21, 42, …) is 7 only when every quaternion is a unit one, else 3.
// - A heatmap reads a pose topic and shades the floor by where its poses have been (its history).
// - Axes read a pose topic, or a 3D pose of seven numbers [x, y, z, qw, qx, qy, qz].
// - A 3D trajectory reads three numbers per point ([x, y, z] in inches, the same shape as game pieces) and draws one
//   tube through them (a shot's flight; an empty list draws nothing).
//
// Pure and node-importable: relative runtime imports with .ts, erasable TypeScript only.
import type { TopicInfo } from '../../../shared/protocol.ts';
import { rankPoseTopics } from '../../robot/poseRank.ts';
import { asFieldFrame, parseRoutePlan, type RoutePlanView } from '../routePlan.ts';
import { readPose } from './poseObjects.ts';
import type { FieldFrame, ScenePose } from './sceneFrame.ts';

// ---------------------------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------------------------

/** The icons an object can show (names from components/icons; ObjectsPanel.tsx checks them against IconName). */
export const OBJECT_ICONS = ['robot', 'box', 'route', 'grid', 'record', 'camera', 'rocket', 'globe', 'pencil', 'eye', 'chart'] as const;
export type ObjectIconName = (typeof OBJECT_ICONS)[number];

/** The words for each icon (the icon picker's options and screen readers). */
export const OBJECT_ICON_LABEL: Readonly<Record<ObjectIconName, string>> = {
  robot: 'Robot',
  box: 'Box',
  route: 'Route',
  grid: 'Grid',
  record: 'Dot',
  camera: 'Camera',
  rocket: 'Rocket',
  globe: 'Globe',
  pencil: 'Pencil',
  eye: 'Eye',
  chart: 'Chart',
};

/** Whether a topic fits a type, and why not in words. */
export type ObjectFit = { ok: true } | { ok: false; reason: string };

/** How a type is drawn (`objectObjects.ts` has one drawer per name; 8 S27 registers more). */
export type ObjectDrawKind = 'robot' | 'ghost' | 'trajectory' | 'components' | 'visionLines' | 'aprilTags' | 'pieces' | 'heatmap' | 'axes' | 'arc' | (string & {});

export interface ObjectTypeDef {
  id: string;
  /** Sentence case. */
  label: string;
  icon: ObjectIconName;
  /** The data it expects, in words (the "?" help and the refusal reasons). */
  expects: string;
  /** What it looks like in the 3D view, in words (the "?" help). */
  looks: string;
  /** The drawer in objectObjects.ts. */
  draw: ObjectDrawKind;
  /** It moves with a robot object (the list's parent choice). */
  needsRobot?: boolean;
  /** Whether a topic fits, with the reason when it does not. `info` may be missing (a recording's value only). */
  check(name: string, info: TopicInfo | undefined, value: unknown): ObjectFit;
}

// ---------------------------------------------------------------------------------------------------------------
// Topic shapes (the readers the pose and plan layers use)
// ---------------------------------------------------------------------------------------------------------------

/** What a topic carries, as far as the object types care. */
export type TopicShape = 'pose' | 'path' | 'route' | 'field' | 'numbers' | 'number' | 'text' | 'boolean' | 'json' | 'none';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNumArray = (v: unknown): v is number[] => Array.isArray(v) && v.every(isNum);

/** The shape of a topic: its kind first (pose, path, route, field), else its value, else its type. */
export function topicShape(info: TopicInfo | undefined, value: unknown): TopicShape {
  const kind = info?.kind;
  if (kind === 'pose' || kind === 'path' || kind === 'route' || kind === 'field') return kind;
  if (value !== undefined && value !== null) {
    if (isNumArray(value)) return 'numbers';
    if (isNum(value)) return 'number';
    if (typeof value === 'boolean') return 'boolean';
    if (typeof value === 'string') return parseRoutePlan(value) ? 'route' : 'text';
    if (typeof value === 'object' && !Array.isArray(value)) return parseRoutePlan(value) ? 'route' : 'json';
    return 'json';
  }
  switch (info?.type) {
    case 'double[]':
      return 'numbers';
    case 'double':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'string':
      return 'text';
    case 'json':
      return 'json';
    default:
      return info ? 'json' : 'none';
  }
}

/** A topic's shape in words, for a reason: "a route plan", "a list of 6 numbers", "no value yet". */
export function shapeWords(shape: TopicShape, value: unknown): string {
  switch (shape) {
    case 'pose':
      return 'a pose';
    case 'path':
      return 'a path';
    case 'route':
      return 'a route plan';
    case 'field':
      return 'a field drawing';
    case 'numbers':
      return isNumArray(value) ? `a list of ${value.length} ${value.length === 1 ? 'number' : 'numbers'}` : 'a number list';
    case 'number':
      return 'one number';
    case 'text':
      return 'text';
    case 'boolean':
      return 'a true or false value';
    case 'json':
      return 'structured data';
    default:
      return 'not on the robot now';
  }
}

/** A pose value [x, y, heading?] (inches, radians), or null (`poseObjects.ts` readPose). */
export function poseOf(value: unknown): ScenePose | null {
  return readPose(value);
}

/** The frame a topic's numbers are in: its meta.frame, else `fallback`. */
export function frameOfTopic(info: TopicInfo | undefined, fallback: FieldFrame): FieldFrame {
  return asFieldFrame(info?.meta?.frame) ?? fallback;
}

/** A trajectory's paths ([x0, y0, x1, y1, …] each) and their frame: a path value, or a route plan's drive steps. */
export interface TrajectoryPaths {
  paths: number[][];
  frame: FieldFrame;
}

/** The paths a trajectory draws from a topic's value (empty when there is none yet). */
export function trajectoryPaths(info: TopicInfo | undefined, value: unknown, fallback: FieldFrame): TrajectoryPaths {
  const frame = frameOfTopic(info, fallback);
  if (isNumArray(value)) return { paths: value.length >= 4 ? [value.slice(0, value.length - (value.length % 2))] : [], frame };
  const plan: RoutePlanView | null = value === undefined || value === null ? null : parseRoutePlan(value);
  if (!plan) return { paths: [], frame };
  const paths: number[][] = [];
  for (const s of plan.steps) if (s.kind === 'drive' && Array.isArray(s.path) && s.path.length >= 4) paths.push(s.path);
  return { paths, frame: plan.frame ?? frame };
}

/** One part of a component set: robot-frame inches (x forward, y left, z up) and yaw (radians, left positive). */
export interface ComponentPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** Numbers per part of a component set. */
export const COMPONENT_STRIDE = 4;

/** The parts of a component set from its number list (a trailing partial part is left out). */
export function componentPoses(value: unknown): ComponentPose[] {
  if (!isNumArray(value)) return [];
  const out: ComponentPose[] = [];
  for (let i = 0; i + COMPONENT_STRIDE <= value.length; i += COMPONENT_STRIDE) out.push({ x: value[i], y: value[i + 1], z: value[i + 2], yaw: value[i + 3] });
  return out;
}

/** Numbers per piece of a game-piece list: a position (QB-G2), or a position and a quaternion w, x, y, z (QB-G44). */
export type PieceStride = 3 | 7;

/** Numbers per tag of an AprilTags topic: the id, the position, and the SDK quaternion w, x, y, z. */
export const TAG_POSE_STRIDE = 8;

const UNIT_QUAT_TOLERANCE = 0.02;

/** True when numbers 3 to 6 of every group of seven make a unit quaternion (w, x, y, z). */
function unitQuaternions(v: readonly number[]): boolean {
  if (v.length === 0) return false;
  for (let i = 0; i + 7 <= v.length; i += 7) if (Math.abs(Math.hypot(v[i + 3], v[i + 4], v[i + 5], v[i + 6]) - 1) > UNIT_QUAT_TOLERANCE) return false;
  return true;
}

/** The struct a topic says it carries (its type, or meta.struct), as 3 or 7 numbers per item, or null. */
function structStride(info: TopicInfo | undefined): PieceStride | null {
  const words = `${info?.type ?? ''} ${typeof info?.meta?.struct === 'string' ? info.meta.struct : ''}`;
  if (/Pose3d/i.test(words)) return 7;
  if (/Translation3d/i.test(words)) return 3;
  return null;
}

/**
 * Numbers per piece of a game-piece list (see the file comment): meta.stride, then a struct name, then the length; a
 * length that is a multiple of neither is null (it does not fit).
 */
export function pieceStride(info: TopicInfo | undefined, value: unknown): PieceStride | null {
  const meta = info?.meta?.stride;
  if (meta === 3 || meta === 7) return meta;
  const named = structStride(info);
  if (named) return named;
  if (!isNumArray(value)) return 3;
  const by3 = value.length % 3 === 0;
  const by7 = value.length % 7 === 0;
  if (by3 && by7) return value.length > 0 && unitQuaternions(value) ? 7 : 3;
  if (by7) return 7;
  if (by3) return 3;
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------------------------------------------

const POSE_DATA = 'a pose topic: [x, y, heading], with x and y in inches and the heading in radians';
const TRAJECTORY_DATA = 'a path topic ([x0, y0, x1, y1, …] in inches) or a route plan';
const COMPONENT_DATA = 'a number list with four numbers per part: x forward, y left, and z up in inches from the tracking point, then yaw in radians';

function refuse(name: string, shape: TopicShape, value: unknown, typeWord: string, data: string): ObjectFit {
  const what = shape === 'none' ? `${name} is not on the robot now` : `${name} is ${shapeWords(shape, value)}`;
  return { ok: false, reason: `${what}, and ${typeWord} needs ${data}.` };
}

function checkPose(typeWord: string) {
  return (name: string, info: TopicInfo | undefined, value: unknown): ObjectFit => {
    const shape = topicShape(info, value);
    const has = value !== undefined && value !== null;
    if (shape === 'pose' && (!has || readPose(value))) return { ok: true };
    if (shape === 'numbers' && (!has || (isNumArray(value) && value.length >= 2 && value.length <= 4 && readPose(value)))) return { ok: true };
    return refuse(name, shape, value, typeWord, POSE_DATA);
  };
}

function checkTrajectory(name: string, info: TopicInfo | undefined, value: unknown): ObjectFit {
  const shape = topicShape(info, value);
  const has = value !== undefined && value !== null;
  if (shape === 'route' && (!has || parseRoutePlan(value))) return { ok: true };
  if ((shape === 'path' || shape === 'numbers') && (!has || (isNumArray(value) && value.length >= 4 && value.length % 2 === 0))) return { ok: true };
  return refuse(name, shape, value, 'a trajectory', TRAJECTORY_DATA);
}

function checkComponents(name: string, info: TopicInfo | undefined, value: unknown): ObjectFit {
  const shape = topicShape(info, value);
  const has = value !== undefined && value !== null;
  if (shape === 'numbers' && (!has || (isNumArray(value) && value.length % COMPONENT_STRIDE === 0))) return { ok: true };
  return refuse(name, shape, value, 'a component set', COMPONENT_DATA);
}

const TAG_ID_DATA = 'the ids of the AprilTags a camera sees: a number list such as [12, 14]';
const TAG_POSE_DATA = 'a number list with eight numbers per tag: the id, x, y, and z in inches, then the quaternion w, x, y, and z';
const PIECE_DATA = 'a number list with three numbers per piece (x, y, and z in inches) or seven (x, y, z, then the quaternion w, x, y, and z)';
const POINTS_DATA = 'a number list with three numbers per point: x, y, and z in inches';
const AXES_DATA = 'a pose topic ([x, y, heading]) or a 3D pose of seven numbers (x, y, z, then the quaternion w, x, y, and z)';

const isWhole = (v: unknown): boolean => (isNum(v) && Number.isInteger(v) && v >= 0) || (typeof v === 'string' && /^\s*\d+\s*$/.test(v));

function checkTagIds(name: string, info: TopicInfo | undefined, value: unknown): ObjectFit {
  const shape = topicShape(info, value);
  const has = value !== undefined && value !== null;
  if (!has && (shape === 'numbers' || info?.meta?.role === 'tagIds')) return { ok: true };
  if (Array.isArray(value) && (shape === 'numbers' || shape === 'json') && value.every(isWhole)) return { ok: true };
  return refuse(name, shape, value, 'vision target lines', TAG_ID_DATA);
}

/** Every tag of a tag-pose list has a whole id and a unit quaternion. */
function tagPosesFit(v: readonly number[]): boolean {
  for (let i = 0; i + TAG_POSE_STRIDE <= v.length; i += TAG_POSE_STRIDE) {
    if (!isWhole(v[i]) || Math.abs(Math.hypot(v[i + 4], v[i + 5], v[i + 6], v[i + 7]) - 1) > UNIT_QUAT_TOLERANCE) return false;
  }
  return true;
}

function checkTagPoses(name: string, info: TopicInfo | undefined, value: unknown): ObjectFit {
  const shape = topicShape(info, value);
  const has = value !== undefined && value !== null;
  if (shape === 'numbers' && (!has || (isNumArray(value) && value.length % TAG_POSE_STRIDE === 0 && tagPosesFit(value)))) return { ok: true };
  return refuse(name, shape, value, 'AprilTags', TAG_POSE_DATA);
}

function checkPieces(name: string, info: TopicInfo | undefined, value: unknown): ObjectFit {
  const shape = topicShape(info, value);
  const has = value !== undefined && value !== null;
  const stride = pieceStride(info, value);
  if (shape === 'numbers' && (!has || (isNumArray(value) && stride !== null && value.length % stride === 0))) return { ok: true };
  return refuse(name, shape, value, 'game pieces', PIECE_DATA);
}

function checkPoints(name: string, info: TopicInfo | undefined, value: unknown): ObjectFit {
  const shape = topicShape(info, value);
  const has = value !== undefined && value !== null;
  if (shape === 'numbers' && (!has || (isNumArray(value) && value.length % 3 === 0))) return { ok: true };
  return refuse(name, shape, value, 'a 3D trajectory', POINTS_DATA);
}

function checkAxes(name: string, info: TopicInfo | undefined, value: unknown): ObjectFit {
  if (checkPose('axes')(name, info, value).ok) return { ok: true };
  const shape = topicShape(info, value);
  if ((shape === 'numbers' || shape === 'pose') && isNumArray(value) && value.length === 7) return { ok: true };
  return refuse(name, shape, value, 'axes', AXES_DATA);
}

// ---------------------------------------------------------------------------------------------------------------
// The registry (8 S27 appended its six types after the component set)
// ---------------------------------------------------------------------------------------------------------------

export const OBJECT_TYPE_LIST: ObjectTypeDef[] = [
  { id: 'robot', label: 'Robot', icon: 'robot', draw: 'robot', expects: `A pose topic: [x, y, heading], with x and y in inches and the heading in radians, in the topic's frame.`, looks: 'A solid box the size of the robot shown, with a front marker.', check: checkPose('a robot') },
  { id: 'ghost', label: 'Ghost', icon: 'box', draw: 'ghost', expects: `A pose topic: [x, y, heading], with x and y in inches and the heading in radians, in the topic's frame.`, looks: 'A see-through box the size of the robot shown.', check: checkPose('a ghost') },
  { id: 'trajectory', label: 'Trajectory', icon: 'route', draw: 'trajectory', expects: 'A path topic ([x0, y0, x1, y1, …] in inches) or a route plan topic (its drive steps).', looks: 'A ribbon on the floor with an arrow at its end.', check: checkTrajectory },
  { id: 'componentSet', label: 'Component set', icon: 'grid', draw: 'components', needsRobot: true, expects: 'A number list with four numbers per part: x forward, y left, and z up in inches from the tracking point, then yaw in radians ([x, y, z, yaw, …]).', looks: 'A small box for each part that moves with its robot (a robot object, else the main robot pose).', check: checkComponents },
  { id: 'visionTargets', label: 'Vision target lines', icon: 'camera', draw: 'visionLines', needsRobot: true, expects: 'The ids of the AprilTags a camera sees: a number list such as [12, 14] (the tags topic of a Kinetic vision group).', looks: 'A line from the robot’s camera point to each of the field’s tags with those ids (from the robot’s center when the model has no camera point).', check: checkTagIds },
  { id: 'aprilTags', label: 'AprilTags', icon: 'grid', draw: 'aprilTags', expects: 'A number list with eight numbers per tag: the id, then x, y, and z in inches, then the quaternion w, x, y, and z of the FTC SDK tag frame (as in the Tag map), in the topic’s frame.', looks: 'A black tag square with a white margin at each pose, on a backing in the object’s color.', check: checkTagPoses },
  { id: 'gamePieces', label: 'Game pieces', icon: 'record', draw: 'pieces', expects: 'A number list with three numbers per piece (x, y, and z of its center in inches) or seven (x, y, z, then the quaternion w, x, y, and z), in the topic’s frame.', looks: 'A ball for each piece: the season’s size when the topic or the object names a game piece (Field/Pieces/<piece>), else the size you choose, in the object’s color.', check: checkPieces },
  { id: 'heatmap', label: 'Heatmap', icon: 'chart', draw: 'heatmap', expects: `A pose topic: [x, y, heading], with x and y in inches and the heading in radians, in the topic's frame.`, looks: 'The floor shaded in the object’s color, darker where the pose has spent more time.', check: checkPose('a heatmap') },
  { id: 'axes', label: 'Axes', icon: 'globe', draw: 'axes', expects: 'A pose topic ([x, y, heading]), or a 3D pose of seven numbers: x, y, and z in inches, then the quaternion w, x, y, and z, in the topic’s frame.', looks: 'Three arrows at the pose: x forward in red, y left in green, and z up in blue.', check: checkAxes },
  { id: 'trajectory3d', label: '3D trajectory', icon: 'rocket', draw: 'arc', expects: 'A number list with three numbers per point: x, y, and z in inches, in the topic’s frame (such as a shot’s flight). An empty list draws nothing.', looks: 'A tube through the points, with a ball at the last one.', check: checkPoints },
];

/** Adds a type (8 S27's way in, besides appending to the list above); a type with the same id is replaced. */
export function registerObjectType(def: ObjectTypeDef): void {
  const i = OBJECT_TYPE_LIST.findIndex((t) => t.id === def.id);
  if (i >= 0) OBJECT_TYPE_LIST[i] = def;
  else OBJECT_TYPE_LIST.push(def);
}

/** The type with this id, or undefined. */
export function objectType(id: string): ObjectTypeDef | undefined {
  return OBJECT_TYPE_LIST.find((t) => t.id === id);
}

/** Whether a topic fits a type, with the reason when it does not (an unknown type never fits). */
export function checkObjectTopic(typeId: string, name: string, info: TopicInfo | undefined, value: unknown): ObjectFit {
  const def = objectType(typeId);
  if (!def) return { ok: false, reason: 'Kinetic does not know this kind of object.' };
  if (!name.trim()) return { ok: false, reason: 'Choose a topic first.' };
  return def.check(name, info, value);
}

/**
 * The topics that fit a type, best first: for the pose types the ranked pose topics first (the main pose leads, as in
 * the Field widget), then the rest A to Z.
 */
export function fittingTopics(typeId: string, topics: Readonly<Record<string, TopicInfo>>, values: Readonly<Record<string, unknown>>): string[] {
  const def = objectType(typeId);
  if (!def) return [];
  const names = Object.keys(topics).sort();
  const fits = names.filter((n) => def.check(n, topics[n], values[n]).ok);
  if (def.draw !== 'robot' && def.draw !== 'ghost') return fits;
  const ranked = rankPoseTopics(topics as Record<string, TopicInfo>).filter((n) => fits.includes(n));
  return [...ranked, ...fits.filter((n) => !ranked.includes(n))];
}

/** The first type a topic fits (a dropped topic's type), preferring `preferred`; null with every type's reason. */
export function firstFittingType(name: string, info: TopicInfo | undefined, value: unknown, preferred?: string): { type: string } | { type: null; reason: string } {
  const order = preferred ? [preferred, ...OBJECT_TYPE_LIST.map((t) => t.id).filter((id) => id !== preferred)] : OBJECT_TYPE_LIST.map((t) => t.id);
  for (const id of order) if (checkObjectTopic(id, name, info, value).ok) return { type: id };
  const shape = topicShape(info, value);
  const what = shape === 'none' ? `${name} is not on the robot now` : `${name} is ${shapeWords(shape, value)}`;
  return { type: null, reason: `${what}, and no kind of object reads that. Open the help (?) to see the data each one needs.` };
}

/** The default label of a new object: the last part of its topic's name ("Field/Robot" gives "Robot"). */
export function defaultObjectLabel(topic: string): string {
  const parts = topic.split('/').filter(Boolean);
  return (parts[parts.length - 1] ?? topic).trim() || topic;
}
