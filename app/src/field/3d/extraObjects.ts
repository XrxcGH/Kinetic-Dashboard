// The 3D Field page's further object types (ROBOT3D-SPEC §3b "Object list UX"; item 8 plan S27, QB-G2, QB-G44): the
// drawers of vision target lines, AprilTags from a tag-pose topic, game pieces, a floor heatmap, axes, and a 3D
// trajectory, the pure readers they draw from, and small functions G47's automatic binding calls. The types themselves
// (their ids, the data each expects, and the topic check) are in `objectTypes.ts` OBJECT_TYPE_LIST, so a saved list keeps
// them on load; this file registers their drawers through `objectObjects.ts` `registerObjectDrawer` when it loads (the
// Objects panel imports it, and so does anything that calls the functions below).
//
// For G47's automatic binding (r3-posesrc), with no Objects panel and nothing saved:
// - `createPieceObject({ topic, elementId, alliance, elements })`: a game-pieces object for `Field/Pieces/<elementId>`
//   or `Field/Pieces/<elementId>/<Red|Blue>`. Without `elementId` it reads the element and alliance from the topic name
//   (`pieceRefFromTopic`). With the season pack's elements it takes the element's color (`elementColor`: its colorName,
//   or the alliance color for "alliance color") and its diameter; otherwise a gray ball of DEFAULT_PIECE_DIAMETER_IN.
// - `createArcObject({ topic })`: a 3D trajectory object for `Field/Shots/<name>` (an empty list draws nothing).
// - `createExtraObject(type, topic)`: any type of this file (`EXTRA_OBJECT_TYPE_IDS`) with its default look.
// Each returns an `ObjectEntry` (the piece one with its `piece` model) that `ObjectList.sync` draws like a listed one.
// Their ids start with "auto:", so they never meet the Objects list's "obj-<n>" ids. Pass `extra` (below) on the input.
//
// What the drawers read besides the topics and values (`ExtraObjectContext`, passed as `input.extra`; the Objects panel
// builds it with `extraObjectContext`): the robot model's camera points (robot inches), the field's tags (Pedro inches,
// the Camera check's tag list: the tag layout, else the 3D field model), the tag size, the season pack's elements, the
// per-object piece settings, and the pose history (`trail`) for heatmaps. Without it, vision lines start at the robot's
// center and find no tags, pieces take the default size, and heatmaps draw nothing.
//
// - Vision target lines: a thin line from the camera point (the camera whose name is the topic's meta.group, else the
//   first camera point; the robot's center without one) to each of the field's tags whose id the topic lists, on the
//   robot object chosen (else the main robot pose).
// - AprilTags: each tag a black square with a white margin on a thin backing in the object's color, facing out of the
//   printed face (the SDK tag frame: x right, y down, z into the tag, as the Tag map's layouts).
// - Game pieces: one instanced sphere mesh per object, so hundreds of pieces cost one draw call and the mesh is rebuilt
//   only when the color, the size, or the capacity tier (PIECE_CAPACITY_TIERS) changes; each sync only rewrites the
//   instance matrices. A seven-number piece is turned by its quaternion (a sphere looks the same; local piece models
//   are 1.10.0).
// - Heatmap: a square on the floor the size of the field, a HEATMAP_CELLS x HEATMAP_CELLS texture whose alpha follows
//   the square root of the time spent in each cell (`heatmapBins`), in the object's color.
// - Axes: three arrows of AXES_LENGTH_IN at the pose: x red, y green, and z blue (the usual order).
// - 3D trajectory: a tube through the points (a centripetal Catmull-Rom curve, so it passes through each one) and a
//   ball at the last point; one point draws the ball only.
//
// Node-importable: three's DOM-free classes, zustand, and pure modules only, relative runtime imports with .ts, no DOM.
import {
  BoxGeometry, CatmullRomCurve3, ConeGeometry, CylinderGeometry, DataTexture, DoubleSide, Group, InstancedMesh, LinearFilter, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PlaneGeometry, RGBAFormat, SphereGeometry, SRGBColorSpace, TubeGeometry, Vector3, type Material,
} from 'three';
import { create } from 'zustand';
import type { TopicInfo } from '../../../shared/protocol.ts';
import type { Poi } from '../../../shared/robot3d.ts';
import { readJSON, writeJSON } from '../../lib/storage.ts';
import { tagIdList } from '../../robot/roles.ts';
import { framePointToPedro } from '../routePlan.ts';
import { matrixFromQuaternion } from '../tagLayouts.ts';
import { isCameraPoi } from './cameraCheck.ts';
import { OBJECT_LABEL_LIFT_IN, registerObjectDrawer, type ObjectDrawContext, type ObjectDrawer, type ObjectSceneInput } from './objectObjects.ts';
import { OBJECT_PALETTE, type ObjectEntry } from './objectStore.ts';
import { TAG_POSE_STRIDE, defaultObjectLabel, frameOfTopic, objectType, pieceStride, poseOf, type ObjectIconName } from './objectTypes.ts';
import { WORLD_PER_INCH, frameDirToWorld, frameToWorld, pedroToWorld, poseMatrix, transformPoint, type FieldFrame, type Mat4, type Vec3 } from './sceneFrame.ts';
import { parseDecimal } from '../../lib/num.ts';

// ---------------------------------------------------------------------------------------------------------------
// Sizes and colors
// ---------------------------------------------------------------------------------------------------------------

/** A game piece's diameter when neither the object nor the season names one (in). */
export const DEFAULT_PIECE_DIAMETER_IN = 4;
/** The diameters a piece object accepts (in). */
export const PIECE_DIAMETER_RANGE_IN = { min: 0.25, max: 48 } as const;
/** Instance capacities of a piece mesh: it is rebuilt only when the count moves to another tier. More are not drawn. */
export const PIECE_CAPACITY_TIERS = [64, 512, 4096, 32768] as const;
/** A piece's color when nothing names one (the palette's gray). */
export const DEFAULT_PIECE_COLOR = '#828282';
/** A 3D trajectory's color when its creator names none (the palette's orange). */
export const DEFAULT_ARC_COLOR = '#f2994a';
/** The heatmap's cells along each side of the field. */
export const HEATMAP_CELLS = 36;
/** Heights above the tiles (in): the heatmap sits under the planned routes (0.15), the trail (0.3), and the ribbons (0.45). */
export const HEATMAP_LIFT_IN = 0.08;
/** The heatmap's opacity: an empty cell 0, a visited one from `min` up to `max` (the busiest). */
export const HEATMAP_ALPHA = { min: 0.12, max: 0.8 } as const;
/** Line and tube radii (in). */
export const VISION_LINE_RADIUS_IN = 0.25;
export const ARC_TUBE_RADIUS_IN = 0.4;
export const ARC_END_RADIUS_IN = 1.2;
/** The most lines one vision object draws. */
export const VISION_LINES_MAX = 64;
/** Axes: arrow length, shaft radius, and tip size (in). */
export const AXES_LENGTH_IN = 12;
export const AXES_SHAFT_IN = 0.35;
export const AXES_TIP = { radiusIn: 1, lengthIn: 2.5 } as const;
/** Axis colors: x red, y green, z blue (the palette's). */
export const AXIS_COLORS = { x: '#eb5757', y: '#27ae60', z: '#2f80ed' } as const;
/** An AprilTag's size when the field names none (the black square's edge, in). */
export const DEFAULT_TAG_SIZE_IN = 4;
/** A tag's white margin and backing, as multiples of its black square; their thickness and spacing along the normal (in). */
export const TAG_LOOK = { margin: 1.25, backing: 1.45, thicknessIn: 0.04, stepIn: 0.05 } as const;

/** The color names a season pack's elements use, as palette colors ("alliance color" takes the alliance's). */
export const PIECE_COLOR_NAMES: Readonly<Record<string, string>> = {
  yellow: '#f2c94c',
  orange: '#f2994a',
  green: '#27ae60',
  purple: '#bb6bd9',
  red: '#eb5757',
  blue: '#2f80ed',
  'light blue': '#56ccf2',
  gray: '#828282',
  grey: '#828282',
  white: '#f2f2f2',
  black: '#333333',
};

/** The type ids of this file, in OBJECT_TYPE_LIST order. */
export const EXTRA_OBJECT_TYPE_IDS = ['visionTargets', 'aprilTags', 'gamePieces', 'heatmap', 'axes', 'trajectory3d'] as const;
export type ExtraObjectTypeId = (typeof EXTRA_OBJECT_TYPE_IDS)[number];

// ---------------------------------------------------------------------------------------------------------------
// What the drawers read besides topics and values
// ---------------------------------------------------------------------------------------------------------------

export type PieceAlliance = 'red' | 'blue';

/** A camera point of the robot model: its name and position in robot inches (+X forward, +Y left, +Z up). */
export interface ExtraCamera {
  name: string;
  at: Vec3;
}

/** A field tag: its id and center in Pedro inches (z up). */
export interface ExtraTag {
  id: number;
  center: Vec3;
}

/** A season element as a piece object reads it (shared/season.ts Element). */
export interface PieceElement {
  id: string;
  label: string;
  diameterIn?: number;
  colorName?: string;
}

/** What a listed piece object keeps besides its entry: the element it shows (null: none) and its diameter (in). */
export interface PieceSettings {
  /** The topic the settings were made for (they apply only while the object reads it). */
  topic: string;
  /** Absent: the element the topic names; null: no season element. */
  elementId?: string | null;
  diameterIn?: number;
}

/** A pose history point (robot/poseTrail.ts PosePoint), in its topic's frame and inches. */
export interface TrailPoint {
  x: number;
  y: number;
  t?: number;
}

export interface ExtraObjectContext {
  cameras: readonly ExtraCamera[];
  tags: readonly ExtraTag[];
  tagSizeIn: number;
  elements: readonly PieceElement[];
  /** The Objects list's piece settings by object id. */
  pieceSettings: Readonly<Record<string, PieceSettings>>;
  /** The pose history of a topic, oldest first (heatmaps); absent = none. */
  trail?: (topic: string) => readonly TrailPoint[];
  /** Changes whenever anything above but the trail changes (a drawer's deps). */
  key: string;
}

/** The objects' input with the context (`ObjectList.sync` passes it through to the drawers as it is). */
export type ExtraSceneInput = ObjectSceneInput & { extra?: ExtraObjectContext };

/** A context from its parts (missing parts empty), with its key. */
export function extraObjectContext(parts: Partial<Omit<ExtraObjectContext, 'key'>> = {}): ExtraObjectContext {
  const cameras = parts.cameras ?? [];
  const tags = parts.tags ?? [];
  const tagSizeIn = parts.tagSizeIn && parts.tagSizeIn > 0 ? parts.tagSizeIn : DEFAULT_TAG_SIZE_IN;
  const elements = parts.elements ?? [];
  const pieceSettings = parts.pieceSettings ?? {};
  const r = (v: number) => Math.round(v * 100) / 100;
  const key = JSON.stringify([
    cameras.map((c) => [c.name, ...c.at.map(r)]),
    tags.map((t) => [t.id, ...t.center.map(r)]),
    tagSizeIn,
    elements.map((e) => [e.id, e.label, e.diameterIn ?? null, e.colorName ?? '']),
    pieceSettings,
  ]);
  return { cameras, tags, tagSizeIn, elements, pieceSettings, trail: parts.trail, key };
}

/** The empty context (no camera points, tags, elements, settings, or history). */
export const EMPTY_EXTRA_CONTEXT: ExtraObjectContext = extraObjectContext();

/** The context on an input, or the empty one. */
export function extraOf(input: ObjectSceneInput): ExtraObjectContext {
  return (input as ExtraSceneInput).extra ?? EMPTY_EXTRA_CONTEXT;
}

/** The shown camera points of a POI list (with a field of view and a resolution), in list order. */
export function cameraPoints(pois: readonly Poi[]): ExtraCamera[] {
  return pois.filter((p) => p.visible !== false && isCameraPoi(p)).map((p) => ({ name: p.name, at: [p.xIn, p.yIn, p.zIn] }));
}

/** The camera a vision object starts from: the one named by the topic's meta.group or the topic's first part, else the first. */
export function pickCamera(cameras: readonly ExtraCamera[], topic: string, info: TopicInfo | undefined): ExtraCamera | null {
  const want = [typeof info?.meta?.group === 'string' ? info.meta.group : '', topic.split('/')[0] ?? ''].map((s) => s.trim().toLowerCase()).filter(Boolean);
  return cameras.find((c) => want.includes(c.name.trim().toLowerCase())) ?? cameras[0] ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// Readers (pure)
// ---------------------------------------------------------------------------------------------------------------

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNumArray = (v: unknown): v is number[] => Array.isArray(v) && v.every(isNum);

/** One game piece: its center (inches, in the topic's frame) and, from a seven-number list, its quaternion [w, x, y, z]. */
export interface PiecePose {
  x: number;
  y: number;
  z: number;
  q?: [number, number, number, number];
}

/** The pieces of a game-piece list and the stride read (`objectTypes.ts` pieceStride); a trailing partial piece is left out. */
export function parsePieces(info: TopicInfo | undefined, value: unknown): { stride: 3 | 7; pieces: PiecePose[] } {
  const stride = pieceStride(info, value) ?? 3;
  if (!isNumArray(value)) return { stride, pieces: [] };
  const pieces: PiecePose[] = [];
  for (let i = 0; i + stride <= value.length; i += stride) {
    const p: PiecePose = { x: value[i], y: value[i + 1], z: value[i + 2] };
    if (stride === 7) p.q = [value[i + 3], value[i + 4], value[i + 5], value[i + 6]];
    pieces.push(p);
  }
  return { stride, pieces };
}

/** The points of a 3D trajectory ([x, y, z] each, inches); a trailing partial point is left out. */
export function arcPoints(value: unknown): Vec3[] {
  if (!isNumArray(value)) return [];
  const out: Vec3[] = [];
  for (let i = 0; i + 3 <= value.length; i += 3) out.push([value[i], value[i + 1], value[i + 2]]);
  return out;
}

/** One tag of an AprilTags topic: id, position (inches), and the SDK quaternion. */
export interface TagPose {
  id: number;
  x: number;
  y: number;
  z: number;
  qw: number;
  qx: number;
  qy: number;
  qz: number;
}

/** The tags of a tag-pose topic (eight numbers each); a trailing partial tag is left out. */
export function parseTagPoses(value: unknown): TagPose[] {
  if (!isNumArray(value)) return [];
  const out: TagPose[] = [];
  for (let i = 0; i + TAG_POSE_STRIDE <= value.length; i += TAG_POSE_STRIDE) {
    out.push({ id: value[i], x: value[i + 1], y: value[i + 2], z: value[i + 3], qw: value[i + 4], qx: value[i + 5], qy: value[i + 6], qz: value[i + 7] });
  }
  return out;
}

/** The tag ids a vision topic lists (whole numbers; `robot/roles.ts` tagIdList reads numbers and digit strings). */
export function visionTagIds(value: unknown): number[] {
  const out: number[] = [];
  for (const s of tagIdList(value)) {
    const n = Number(s);
    if (Number.isInteger(n) && n >= 0 && !out.includes(n)) out.push(n);
  }
  return out;
}

/** A 3D pose of seven numbers [x, y, z, qw, qx, qy, qz], or null. */
export function pose3dOf(value: unknown): { x: number; y: number; z: number; q: [number, number, number, number] } | null {
  if (!isNumArray(value) || value.length !== 7) return null;
  return { x: value[0], y: value[1], z: value[2], q: [value[3], value[4], value[5], value[6]] };
}

/** The busy-ness of each heatmap cell: counts by cell (row = Pedro y, column = Pedro x), the largest, and the busiest cell. */
export interface HeatmapBins {
  cells: number;
  counts: Float32Array;
  max: number;
  /** Index of the busiest cell (row * cells + column), or -1 with no point on the field. */
  hottest: number;
}

/** Bins pose history points (inches, in `frame`) into `cells` x `cells` squares over the field (side S); points off the field are left out. */
export function heatmapBins(points: readonly TrailPoint[], frame: FieldFrame, S: number, cells = HEATMAP_CELLS): HeatmapBins {
  const counts = new Float32Array(cells * cells);
  let max = 0;
  let hottest = -1;
  if (!(S > 0)) return { cells, counts, max, hottest };
  for (const p of points) {
    if (!isNum(p.x) || !isNum(p.y)) continue;
    const [px, py] = framePointToPedro(frame, S, p.x, p.y);
    if (px < 0 || py < 0 || px > S || py > S) continue;
    const col = Math.min(cells - 1, Math.floor((px / S) * cells));
    const row = Math.min(cells - 1, Math.floor((py / S) * cells));
    const i = row * cells + col;
    const c = ++counts[i];
    if (c > max) {
      max = c;
      hottest = i;
    }
  }
  return { cells, counts, max, hottest };
}

/** A cell's opacity (0 to 1): 0 when empty, else from HEATMAP_ALPHA.min to .max by the square root of its share of the busiest. */
export function heatmapAlpha(count: number, max: number): number {
  if (!(count > 0) || !(max > 0)) return 0;
  return HEATMAP_ALPHA.min + (HEATMAP_ALPHA.max - HEATMAP_ALPHA.min) * Math.sqrt(Math.min(1, count / max));
}

// ---------------------------------------------------------------------------------------------------------------
// Game piece models (pure)
// ---------------------------------------------------------------------------------------------------------------

/** The element and alliance a topic names: the part after "Pieces" (else any part that is an element id), and a Red or Blue part. */
export function pieceRefFromTopic(topic: string, elements: readonly Pick<PieceElement, 'id'>[]): { elementId: string | null; alliance: PieceAlliance | null } {
  const parts = topic.split('/').map((s) => s.trim()).filter(Boolean);
  const lower = parts.map((s) => s.toLowerCase());
  const match = (s: string | undefined) => (s === undefined ? undefined : elements.find((e) => e.id.toLowerCase() === s.toLowerCase())?.id);
  const at = lower.lastIndexOf('pieces');
  let elementId: string | null = null;
  if (at >= 0 && at + 1 < parts.length) elementId = match(parts[at + 1]) ?? (lower[at + 1] === 'red' || lower[at + 1] === 'blue' ? null : parts[at + 1]);
  if (!elementId) elementId = parts.map(match).find((id): id is string => !!id) ?? null;
  const side = lower.find((s) => s === 'red' || s === 'blue');
  return { elementId, alliance: side === 'red' || side === 'blue' ? side : null };
}

/** An element's color: its colorName as a palette color ("alliance color" takes the alliance's), or null when unknown. */
export function elementColor(element: Pick<PieceElement, 'colorName'> | null | undefined, alliance: PieceAlliance | null): string | null {
  const name = (element?.colorName ?? '').trim().toLowerCase();
  if (!name) return null;
  if (name.includes('alliance')) return alliance ? PIECE_COLOR_NAMES[alliance] : null;
  if (PIECE_COLOR_NAMES[name]) return PIECE_COLOR_NAMES[name];
  const last = name.split(/\s+/).at(-1) ?? '';
  return PIECE_COLOR_NAMES[last] ?? null;
}

/** A piece object made by `createPieceObject`: its piece model travels with it. */
export interface PieceObjectEntry extends ObjectEntry {
  piece?: { elementId: string | null; alliance: PieceAlliance | null; diameterIn?: number };
}

/** What a piece object draws: the element (or none), its alliance, and the diameter, with where the size came from. */
export interface PieceModel {
  element: PieceElement | null;
  alliance: PieceAlliance | null;
  diameterIn: number;
  sizeFrom: 'object' | 'season' | 'default';
}

const goodDiameter = (d: unknown): d is number => isNum(d) && d >= PIECE_DIAMETER_RANGE_IN.min && d <= PIECE_DIAMETER_RANGE_IN.max;

/** The season element with an id, in any case (G47: `Field/Pieces/<elementId>` is case-insensitive), or null. */
export function findElement(elements: readonly PieceElement[], id: string | null | undefined): PieceElement | null {
  if (!id) return null;
  const want = id.toLowerCase();
  return elements.find((e) => e.id.toLowerCase() === want) ?? null;
}

/**
 * A piece object's model: its own `piece` (G47), else the Objects list's settings for it (while it reads the same
 * topic), else the element the topic names; the diameter the object's, else the element's, else the default.
 */
export function resolvePieceModel(entry: Pick<PieceObjectEntry, 'id' | 'topic' | 'piece'>, ctx: ExtraObjectContext): PieceModel {
  const saved = ctx.pieceSettings[entry.id];
  const settings = entry.piece ?? (saved && saved.topic === entry.topic ? saved : undefined);
  const ref = pieceRefFromTopic(entry.topic, ctx.elements);
  const elementId = settings && settings.elementId !== undefined ? settings.elementId : ref.elementId;
  const element = findElement(ctx.elements, elementId);
  const alliance = (entry.piece?.alliance ?? null) || ref.alliance;
  if (goodDiameter(settings?.diameterIn)) return { element, alliance, diameterIn: settings.diameterIn, sizeFrom: 'object' };
  if (goodDiameter(element?.diameterIn)) return { element, alliance, diameterIn: element.diameterIn, sizeFrom: 'season' };
  return { element, alliance, diameterIn: DEFAULT_PIECE_DIAMETER_IN, sizeFrom: 'default' };
}

/** Why a diameter typed in cannot be used (empty when it can). */
export function pieceDiameterProblem(text: string): string {
  const v = parseDecimal(text);
  return goodDiameter(v) ? '' : `Use a diameter from ${PIECE_DIAMETER_RANGE_IN.min} to ${PIECE_DIAMETER_RANGE_IN.max} inches.`;
}

/** The capacity tier for `n` pieces (the most a mesh holds before it is rebuilt larger). */
export function pieceCapacity(n: number): number {
  return PIECE_CAPACITY_TIERS.find((t) => n <= t) ?? PIECE_CAPACITY_TIERS[PIECE_CAPACITY_TIERS.length - 1];
}

// ---------------------------------------------------------------------------------------------------------------
// The Objects list's piece settings (kept on this computer)
// ---------------------------------------------------------------------------------------------------------------

/** Where the piece settings are kept on this computer. */
export const PIECE_SETTINGS_KEY = 'kinetic.field3d.objectPieces';

/** Saved settings, checked: entries that are not settings are dropped, and a bad diameter is left out. */
export function pieceSettingsFromSaved(v: unknown): Record<string, PieceSettings> {
  const out: Record<string, PieceSettings> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [id, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const o = raw as Record<string, unknown>;
    if (typeof o.topic !== 'string' || !o.topic) continue;
    const s: PieceSettings = { topic: o.topic };
    if (o.elementId === null || (typeof o.elementId === 'string' && o.elementId)) s.elementId = o.elementId as string | null;
    if (goodDiameter(o.diameterIn)) s.diameterIn = o.diameterIn;
    out[id] = s;
  }
  return out;
}

export interface PieceSettingsState {
  byId: Record<string, PieceSettings>;
  /** Sets an object's element (null: none; undefined: the topic's) and diameter (null: the element's), for its topic. */
  set(id: string, topic: string, patch: { elementId?: string | null; diameterIn?: number | null }): void;
  /** Forgets an object's settings. */
  forget(id: string): void;
}

export const usePieceSettings = create<PieceSettingsState>((set, get) => {
  const commit = (byId: Record<string, PieceSettings>) => {
    set({ byId });
    writeJSON(PIECE_SETTINGS_KEY, byId);
  };
  return {
    byId: pieceSettingsFromSaved(readJSON<unknown>(PIECE_SETTINGS_KEY, null)),
    set(id, topic, patch) {
      const was = get().byId[id];
      const next: PieceSettings = was && was.topic === topic ? { ...was } : { topic };
      if ('elementId' in patch) {
        if (patch.elementId === undefined) delete next.elementId;
        else next.elementId = patch.elementId;
      }
      if ('diameterIn' in patch) {
        if (patch.diameterIn === null || patch.diameterIn === undefined) delete next.diameterIn;
        else if (goodDiameter(patch.diameterIn)) next.diameterIn = patch.diameterIn;
      }
      commit({ ...get().byId, [id]: next });
    },
    forget(id) {
      if (!(id in get().byId)) return;
      const byId = { ...get().byId };
      delete byId[id];
      commit(byId);
    },
  };
});

// ---------------------------------------------------------------------------------------------------------------
// Objects without the list (G47's automatic binding)
// ---------------------------------------------------------------------------------------------------------------

const ALLIANCE_WORD: Record<PieceAlliance, string> = { red: 'Red', blue: 'Blue' };
const HEX = /^#[0-9a-f]{6}$/;

/** An object of any type of this file, with its type's icon, shown, on the main robot pose. */
export function createExtraObject(type: ExtraObjectTypeId, topic: string, opts: { id?: string; label?: string; color?: string } = {}): ObjectEntry {
  const color = opts.color && HEX.test(opts.color.toLowerCase()) ? opts.color.toLowerCase() : type === 'trajectory3d' ? DEFAULT_ARC_COLOR : OBJECT_PALETTE[0].hex;
  return {
    id: opts.id ?? `auto:${type}:${topic}`,
    type,
    topic,
    label: opts.label?.trim() || defaultObjectLabel(topic),
    color,
    icon: (objectType(type)?.icon ?? 'box') as ObjectIconName,
    visible: true,
    robotId: null,
  };
}

/** A game-pieces object for a topic (see the file comment): the element and alliance given, else the topic's. */
export function createPieceObject(opts: {
  topic: string;
  elementId?: string | null;
  alliance?: PieceAlliance | null;
  elements?: readonly PieceElement[];
  diameterIn?: number;
  id?: string;
  label?: string;
  color?: string;
}): PieceObjectEntry {
  const elements = opts.elements ?? [];
  const ref = pieceRefFromTopic(opts.topic, elements);
  const elementId = opts.elementId !== undefined ? opts.elementId : ref.elementId;
  const alliance = opts.alliance !== undefined ? opts.alliance : ref.alliance;
  const element = findElement(elements, elementId);
  const name = element?.label ?? elementId ?? defaultObjectLabel(opts.topic);
  const label = opts.label?.trim() || (alliance ? `${name} (${ALLIANCE_WORD[alliance]})` : name);
  const color = opts.color && HEX.test(opts.color.toLowerCase()) ? opts.color.toLowerCase() : elementColor(element, alliance) ?? DEFAULT_PIECE_COLOR;
  const entry: PieceObjectEntry = { ...createExtraObject('gamePieces', opts.topic, { id: opts.id, label, color }), piece: { elementId: element?.id ?? elementId ?? null, alliance: alliance ?? null } };
  if (goodDiameter(opts.diameterIn) && entry.piece) entry.piece.diameterIn = opts.diameterIn;
  return entry;
}

/** A 3D trajectory object for a topic (a shot's flight: `Field/Shots/<name>`). */
export function createArcObject(opts: { topic: string; id?: string; label?: string; color?: string }): ObjectEntry {
  return createExtraObject('trajectory3d', opts.topic, opts);
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry helpers (pure)
// ---------------------------------------------------------------------------------------------------------------

type Mat3Cols = [Vec3, Vec3, Vec3];

/** The world directions (unit-free) of a frame's x, y, and z axes. */
export function frameAxesToWorld(frame: FieldFrame): Mat3Cols {
  return [frameDirToWorld(frame, [1, 0, 0], 1), frameDirToWorld(frame, [0, 1, 0], 1), frameDirToWorld(frame, [0, 0, 1], 1)];
}

const mulCols = (d: Mat3Cols, v: readonly number[]): Vec3 => [
  d[0][0] * v[0] + d[1][0] * v[1] + d[2][0] * v[2] + 0,
  d[0][1] * v[0] + d[1][1] * v[1] + d[2][1] * v[2] + 0,
  d[0][2] * v[0] + d[1][2] * v[1] + d[2][2] * v[2] + 0,
];

/** A quaternion [w, x, y, z] in a frame as the world directions of its x, y, and z axes. */
export function quaternionAxesToWorld(axes: Mat3Cols, q: readonly number[]): Mat3Cols {
  const m = matrixFromQuaternion({ qw: q[0], qx: q[1], qy: q[2], qz: q[3] });
  return [mulCols(axes, [m[0], m[3], m[6]]), mulCols(axes, [m[1], m[4], m[7]]), mulCols(axes, [m[2], m[5], m[8]])];
}

/** The matrix of a 3D pose (robot inches to world meters): its quaternion's axes and its position in `frame`. */
export function pose3dMatrix(frame: FieldFrame, S: number, p: { x: number; y: number; z: number; q: readonly number[] }): Mat4 {
  const [cx, cy, cz] = quaternionAxesToWorld(frameAxesToWorld(frame), p.q);
  const t = frameToWorld(frame, S, [p.x, p.y, p.z]);
  const k = WORLD_PER_INCH;
  return [cx[0] * k, cx[1] * k, cx[2] * k, 0, cy[0] * k, cy[1] * k, cy[2] * k, 0, cz[0] * k, cz[1] * k, cz[2] * k, 0, t[0], t[1], t[2], 1];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: readonly number[], b: readonly number[]): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: readonly number[]): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: readonly number[]): Vec3 => {
  const n = norm(a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};

/** Writes a column-major matrix with columns x, y, z (already scaled) and translation t at `at`. */
function writeCols(out: Float32Array | number[], at: number, x: readonly number[], y: readonly number[], z: readonly number[], t: readonly number[]): void {
  out[at] = x[0];
  out[at + 1] = x[1];
  out[at + 2] = x[2];
  out[at + 3] = 0;
  out[at + 4] = y[0];
  out[at + 5] = y[1];
  out[at + 6] = y[2];
  out[at + 7] = 0;
  out[at + 8] = z[0];
  out[at + 9] = z[1];
  out[at + 10] = z[2];
  out[at + 11] = 0;
  out[at + 12] = t[0];
  out[at + 13] = t[1];
  out[at + 14] = t[2];
  out[at + 15] = 1;
}

/** The matrix of a unit cylinder (y from 0 to 1, radius 1) stretched from `a` to `b` (world) with radius `r`; null when they meet. */
export function segmentMatrix(a: Vec3, b: Vec3, r: number): number[] | null {
  const d = sub(b, a);
  const len = norm(d);
  if (!(len > 1e-9)) return null;
  const yu = unit(d);
  const ref = Math.abs(yu[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const xu = unit(cross(yu, ref));
  const zu = cross(xu, yu);
  const out = new Array<number>(16);
  writeCols(out, 0, [xu[0] * r, xu[1] * r, xu[2] * r], d, [zu[0] * r, zu[1] * r, zu[2] * r], a);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Drawers (three.js; registered below)
// ---------------------------------------------------------------------------------------------------------------

const objName = (e: Pick<ObjectEntry, 'id'>) => `field3d.object.${e.id}`;
const lift = (p: Vec3, inches: number): Vec3 => [p[0], p[1] + inches * WORLD_PER_INCH, p[2]];

/** An instanced mesh that frees its instance buffers with its material (`renderer.ts` disposeObject frees materials). */
function instanced(geometry: SphereGeometry | CylinderGeometry | BoxGeometry, material: Material, capacity: number, name: string): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, capacity);
  mesh.name = name;
  mesh.count = 0;
  mesh.frustumCulled = false;
  material.addEventListener('dispose', () => mesh.dispose());
  return mesh;
}

/** The robot center (robot inches) a vision object without a camera point starts from: the middle of the robot shown. */
function robotCenter(ctx: ObjectDrawContext): Vec3 {
  const s = ctx.shape;
  return [(s.min[0] + s.max[0]) / 2, (s.min[1] + s.max[1]) / 2, (s.min[2] + s.max[2]) / 2];
}

const visionDrawer: ObjectDrawer = {
  deps: (e) => [e.color],
  build(e) {
    const geo = new CylinderGeometry(1, 1, 1, 8, 1, false);
    geo.translate(0, 0.5, 0);
    return instanced(geo, new MeshBasicMaterial({ color: e.color, transparent: true, opacity: 0.85, depthWrite: false }), VISION_LINES_MAX, objName(e));
  },
  place(o, e, ctx) {
    const mesh = o as InstancedMesh;
    const extra = extraOf(ctx.input);
    const m = ctx.robotMatrix(e.robotId);
    const ids = visionTagIds(ctx.input.values[e.topic]);
    const cam = pickCamera(extra.cameras, e.topic, ctx.input.topics[e.topic]);
    const startIn = cam ? cam.at : robotCenter(ctx);
    let n = 0;
    if (m) {
      const start = transformPoint(m, startIn);
      const arr = mesh.instanceMatrix.array as Float32Array;
      for (const id of ids) {
        if (n >= VISION_LINES_MAX) break;
        const tag = extra.tags.find((t) => t.id === id);
        if (!tag) continue;
        const mat = segmentMatrix(start, pedroToWorld(ctx.input.S, tag.center), VISION_LINE_RADIUS_IN * WORLD_PER_INCH);
        if (!mat) continue;
        arr.set(mat, n * 16);
        n++;
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (!m || n === 0) return null;
    return transformPoint(m, [startIn[0], startIn[1], startIn[2] + OBJECT_LABEL_LIFT_IN]);
  },
};

const tagsDrawer: ObjectDrawer = {
  deps: (e, ctx) => [e.color, extraOf(ctx.input).tagSizeIn],
  build(e) {
    const g = new Group();
    g.name = objName(e);
    const box = () => new BoxGeometry(1, 1, 1);
    g.add(
      instanced(box(), new MeshBasicMaterial({ color: e.color }), VISION_LINES_MAX, `${g.name}.backing`),
      instanced(box(), new MeshBasicMaterial({ color: '#ffffff' }), VISION_LINES_MAX, `${g.name}.margin`),
      instanced(box(), new MeshBasicMaterial({ color: '#111111' }), VISION_LINES_MAX, `${g.name}.square`),
    );
    return g;
  },
  place(o, e, ctx) {
    const extra = extraOf(ctx.input);
    const frame = frameOfTopic(ctx.input.topics[e.topic], ctx.input.frame);
    const axes = frameAxesToWorld(frame);
    const tags = parseTagPoses(ctx.input.values[e.topic]).slice(0, VISION_LINES_MAX);
    const k = WORLD_PER_INCH;
    const size = extra.tagSizeIn;
    const layers = o.children as InstancedMesh[];
    const look = [
      { side: size * TAG_LOOK.backing, out: -TAG_LOOK.stepIn },
      { side: size * TAG_LOOK.margin, out: 0 },
      { side: size, out: TAG_LOOK.stepIn },
    ];
    const th = TAG_LOOK.thicknessIn * k;
    let first: Vec3 | null = null;
    for (let i = 0; i < tags.length; i++) {
      const t = tags[i];
      const [cx, , cz] = quaternionAxesToWorld(axes, [t.qw, t.qx, t.qy, t.qz]);
      const n = unit([-cz[0], -cz[1], -cz[2]]);
      const u = unit(cx);
      const v = cross(n, u);
      const c = frameToWorld(frame, ctx.input.S, [t.x, t.y, t.z]);
      first ??= c;
      for (let j = 0; j < look.length; j++) {
        const s = look[j].side * k;
        const out = look[j].out * k;
        const at = [c[0] + n[0] * out, c[1] + n[1] * out, c[2] + n[2] * out];
        writeCols(layers[j].instanceMatrix.array as Float32Array, i * 16, [u[0] * s, u[1] * s, u[2] * s], [v[0] * s, v[1] * s, v[2] * s], [n[0] * th, n[1] * th, n[2] * th], at);
      }
    }
    for (const l of layers) {
      l.count = tags.length;
      l.instanceMatrix.needsUpdate = true;
    }
    return first ? lift(first, size / 2 + OBJECT_LABEL_LIFT_IN) : null;
  },
};

const piecesDrawer: ObjectDrawer = {
  deps(e, ctx) {
    const model = resolvePieceModel(e as PieceObjectEntry, extraOf(ctx.input));
    const v = ctx.input.values[e.topic];
    const stride = pieceStride(ctx.input.topics[e.topic], v) ?? 3;
    const n = Array.isArray(v) ? Math.floor(v.length / stride) : 0;
    return [e.color, model.diameterIn, pieceCapacity(n)];
  },
  build(e, ctx) {
    const v = ctx.input.values[e.topic];
    const stride = pieceStride(ctx.input.topics[e.topic], v) ?? 3;
    const capacity = pieceCapacity(Array.isArray(v) ? Math.floor(v.length / stride) : 0);
    const mesh = instanced(new SphereGeometry(1, 24, 16), new MeshStandardMaterial({ color: e.color, roughness: 0.55, metalness: 0 }), capacity, objName(e));
    mesh.userData = { capacity };
    return mesh;
  },
  place(o, e, ctx) {
    const mesh = o as InstancedMesh;
    const { pieces } = parsePieces(ctx.input.topics[e.topic], ctx.input.values[e.topic]);
    const frame = frameOfTopic(ctx.input.topics[e.topic], ctx.input.frame);
    const r = (resolvePieceModel(e as PieceObjectEntry, extraOf(ctx.input)).diameterIn / 2) * WORLD_PER_INCH;
    const axes = frameAxesToWorld(frame);
    const n = Math.min(pieces.length, (mesh.userData as { capacity: number }).capacity);
    const arr = mesh.instanceMatrix.array as Float32Array;
    for (let i = 0; i < n; i++) {
      const p = pieces[i];
      const [cx, cy, cz] = p.q ? quaternionAxesToWorld(axes, p.q) : axes;
      writeCols(arr, i * 16, [cx[0] * r, cx[1] * r, cx[2] * r], [cy[0] * r, cy[1] * r, cy[2] * r], [cz[0] * r, cz[1] * r, cz[2] * r], frameToWorld(frame, ctx.input.S, [p.x, p.y, p.z]));
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (n === 0) return null;
    return [arr[12], arr[13] + r + OBJECT_LABEL_LIFT_IN * WORLD_PER_INCH, arr[14]];
  },
};

/** Writes a heatmap's texture from its bins in `color` (#rrggbb). */
export function heatmapPixels(bins: HeatmapBins, color: string, out: Uint8Array = new Uint8Array(bins.cells * bins.cells * 4)): Uint8Array {
  const n = parseInt(color.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  for (let i = 0; i < bins.counts.length; i++) {
    out[i * 4] = rgb[0];
    out[i * 4 + 1] = rgb[1];
    out[i * 4 + 2] = rgb[2];
    out[i * 4 + 3] = Math.round(255 * heatmapAlpha(bins.counts[i], bins.max));
  }
  return out;
}

const heatmapDrawer: ObjectDrawer = {
  deps: (e, ctx) => [e.color, ctx.input.S],
  build(e, ctx) {
    const S = ctx.input.S;
    const data = new Uint8Array(HEATMAP_CELLS * HEATMAP_CELLS * 4);
    const tex = new DataTexture(data, HEATMAP_CELLS, HEATMAP_CELLS, RGBAFormat);
    tex.magFilter = LinearFilter;
    tex.minFilter = LinearFilter;
    tex.colorSpace = SRGBColorSpace;
    tex.needsUpdate = true;
    const geo = new PlaneGeometry(S * WORLD_PER_INCH, S * WORLD_PER_INCH);
    geo.rotateX(-Math.PI / 2);
    const mat = new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const mesh = new Mesh(geo, mat);
    mesh.name = objName(e);
    mesh.position.set(0, HEATMAP_LIFT_IN * WORLD_PER_INCH, 0);
    mesh.userData = { sig: '', anchor: null as Vec3 | null };
    return mesh;
  },
  place(o, e, ctx) {
    const mesh = o as Mesh;
    const ud = mesh.userData as { sig: string; anchor: Vec3 | null };
    const points = extraOf(ctx.input).trail?.(e.topic) ?? [];
    const frame = frameOfTopic(ctx.input.topics[e.topic], ctx.input.frame);
    const a = points[0];
    const z = points[points.length - 1];
    const sig = points.length ? `${frame}|${points.length}|${a.x},${a.y}|${z.x},${z.y},${z.t ?? ''}` : '';
    if (sig !== ud.sig) {
      ud.sig = sig;
      const S = ctx.input.S;
      const bins = heatmapBins(points, frame, S);
      const tex = (mesh.material as MeshBasicMaterial).map as DataTexture;
      heatmapPixels(bins, e.color, tex.image.data as Uint8Array);
      tex.needsUpdate = true;
      if (bins.hottest < 0) ud.anchor = null;
      else {
        const cell = S / HEATMAP_CELLS;
        const row = Math.floor(bins.hottest / HEATMAP_CELLS);
        const col = bins.hottest % HEATMAP_CELLS;
        ud.anchor = pedroToWorld(S, [(col + 0.5) * cell, (row + 0.5) * cell, HEATMAP_LIFT_IN + OBJECT_LABEL_LIFT_IN]);
      }
    }
    return ud.anchor;
  },
};

/** One arrow along +`axis` in robot inches: a shaft and a cone tip. */
function arrow(axis: 0 | 1 | 2, color: string, name: string): Group {
  const g = new Group();
  g.name = name;
  const mat = new MeshBasicMaterial({ color });
  const shaftLen = AXES_LENGTH_IN - AXES_TIP.lengthIn;
  const shaft = new Mesh(new CylinderGeometry(AXES_SHAFT_IN, AXES_SHAFT_IN, shaftLen, 10), mat);
  shaft.position.set(0, shaftLen / 2, 0);
  const tip = new Mesh(new ConeGeometry(AXES_TIP.radiusIn, AXES_TIP.lengthIn, 16), mat);
  tip.position.set(0, shaftLen + AXES_TIP.lengthIn / 2, 0);
  g.add(shaft, tip);
  // the cylinder and cone point along +Y: turn them onto +X or +Z
  if (axis === 0) g.rotation.set(0, 0, -Math.PI / 2);
  if (axis === 2) g.rotation.set(Math.PI / 2, 0, 0);
  return g;
}

const axesDrawer: ObjectDrawer = {
  deps: (e) => [e.color],
  build(e) {
    const root = new Group();
    root.name = objName(e);
    root.matrixAutoUpdate = false;
    root.add(arrow(0, AXIS_COLORS.x, `${root.name}.x`), arrow(1, AXIS_COLORS.y, `${root.name}.y`), arrow(2, AXIS_COLORS.z, `${root.name}.z`));
    return root;
  },
  place(o, e, ctx) {
    const info = ctx.input.topics[e.topic];
    const value = ctx.input.values[e.topic];
    const frame = frameOfTopic(info, ctx.input.frame);
    const p3 = pose3dOf(value);
    const p = p3 ? null : poseOf(value);
    const m = p3 ? pose3dMatrix(frame, ctx.input.S, p3) : p ? poseMatrix(frame, ctx.input.S, p) : null;
    if (!m) return null;
    o.matrix.fromArray(m);
    o.matrixWorldNeedsUpdate = true;
    return transformPoint(m, [0, 0, AXES_LENGTH_IN + OBJECT_LABEL_LIFT_IN]);
  },
};

/** A key that changes with what a 3D trajectory draws (its points, frame, and field), so a value sent again keeps the tube. */
function arcKey(e: Pick<ObjectEntry, 'topic'>, input: ObjectSceneInput): string {
  const v = input.values[e.topic];
  return `${frameOfTopic(input.topics[e.topic], input.frame)}|${input.S}|${isNumArray(v) ? v.join(',') : ''}`;
}

const arcDrawer: ObjectDrawer = {
  deps: (e, ctx) => [e.color, arcKey(e, ctx.input)],
  build(e, ctx) {
    const g = new Group();
    g.name = objName(e);
    const frame = frameOfTopic(ctx.input.topics[e.topic], ctx.input.frame);
    const pts = arcPoints(ctx.input.values[e.topic]).map((p) => new Vector3(...frameToWorld(frame, ctx.input.S, p)));
    const mat = new MeshStandardMaterial({ color: e.color, roughness: 0.5, metalness: 0 });
    if (pts.length >= 2) {
      const curve = new CatmullRomCurve3(pts, false, 'centripetal');
      const tube = new Mesh(new TubeGeometry(curve, Math.min(600, Math.max(16, (pts.length - 1) * 6)), ARC_TUBE_RADIUS_IN * WORLD_PER_INCH, 10, false), mat);
      tube.name = `${g.name}.tube`;
      g.add(tube);
    }
    let end: Vec3 | null = null;
    if (pts.length) {
      const last = pts[pts.length - 1];
      const ball = new Mesh(new SphereGeometry(ARC_END_RADIUS_IN * WORLD_PER_INCH, 20, 14), mat);
      ball.name = `${g.name}.end`;
      ball.position.copy(last);
      g.add(ball);
      end = [last.x, last.y + (ARC_END_RADIUS_IN + OBJECT_LABEL_LIFT_IN) * WORLD_PER_INCH, last.z];
    } else mat.dispose();
    g.userData = { end };
    return g;
  },
  place(o) {
    return (o.userData as { end: Vec3 | null }).end;
  },
};

/** The drawers of this file by draw kind (`objectTypes.ts` ObjectTypeDef.draw). */
export const EXTRA_OBJECT_DRAWERS: Readonly<Record<string, ObjectDrawer>> = {
  visionLines: visionDrawer,
  aprilTags: tagsDrawer,
  pieces: piecesDrawer,
  heatmap: heatmapDrawer,
  axes: axesDrawer,
  arc: arcDrawer,
};

for (const [draw, drawer] of Object.entries(EXTRA_OBJECT_DRAWERS)) registerObjectDrawer(draw, drawer);

