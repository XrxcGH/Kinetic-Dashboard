// The pure 3D field model (ROBOT3D-SPEC §3; item 8 plan S4, C6, C7, C15). `fieldScene3d(presetId, frame)` turns a
// preset's 3D data (`field/presets/<id>.3d.ts`) into a flat list of primitives (box, prism, cylinder, plate, tag) that
// the renderer (item 8 S10, `fieldMesh.ts`) draws. A preset without 3D data, and the plain field, get tiles and walls only.
//
// Units are inches. Coordinates are in the frame asked for: 'pedro' (the drawing frame, origin at the red / audience
// inside corner of the perimeter, z up from the tile top) or 'ftc' (the official FTC field frame, centered); both use
// `field/routePlan.ts`'s conversion, with z unchanged.
//
// AprilTags (C6): tag poses come from the four sticker plates (center, normal, 17 x 5 in) plus the SDK offsets along the
// sticker, ids ascending from left to right as seen by someone facing the cell's opening (audience cells from the
// audience, far cells from the far wall): +x for the audience cells, -x for the far ones. That rule does not change when
// a cell tips. The real order is not in the CAD, so every tag carries the note "The tag order on the sticker has not
// been checked on a real field yet". When `field/tagLayouts.ts` (VISION V13) gives tag poses, they should come from it
// instead. Tags are drawn as bordered squares with the id (C15), not patterns.
//
// Pure and framework-free: no DOM, no React; relative runtime imports carry the .ts suffix so node --test imports it.
import { FIELD_PRESETS, fieldPreset } from '../presets/index.ts';
import { BIOBUZZ_2026_3D } from '../presets/biobuzz2026.3d.ts';
import { pedroPointToFrame, pedroVectorToFrame, type FieldFrame } from '../routePlan.ts';

// ---------------------------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------------------------

export type Vec3 = readonly [number, number, number];
export type Vec2 = readonly [number, number];
export type Alliance3d = 'red' | 'blue';
export type CellState = 'up' | 'down';

/** What a primitive belongs to (for layers, colors, and picking). */
export type Field3dPart = 'tile' | 'wall' | 'hive' | 'cell' | 'plate' | 'tag' | 'tape' | 'flower';
/** How the renderer should shade it; colors are the renderer's choice (alliance colors come from `alliance`). */
export type Field3dMaterial = 'tile' | 'aluminum' | 'polycarbonate' | 'structure' | 'cell' | 'sticker' | 'tag' | 'tape' | 'pipe';

interface PrimitiveBase {
  /** Stable id, for example `cell.red1`, `wall.red.panel`, `tag.34`. */
  id: string;
  part: Field3dPart;
  material: Field3dMaterial;
  alliance: Alliance3d | null;
  /** Where the numbers came from (the preset block's citation). */
  source: string;
}

/** An axis-aligned box. */
export interface Box3d extends PrimitiveBase {
  kind: 'box';
  min: Vec3;
  max: Vec3;
  /** HIVE cells only: the see-saw state the box was measured in. */
  state?: CellState;
  /** HIVE cells only: the tag ids on the cell's sticker. */
  tagIds?: readonly number[];
}

/** A polygon in the xy plane extruded from z0 to z1. */
export interface Prism3d extends PrimitiveBase {
  kind: 'prism';
  points: readonly Vec2[];
  z0: number;
  z1: number;
}

/** A cylinder from `base` along the unit vector `axis` for `length`. */
export interface Cylinder3d extends PrimitiveBase {
  kind: 'cylinder';
  base: Vec3;
  axis: Vec3;
  length: number;
  r: number;
}

/** A thin flat rectangle: center, unit normal (the face that shows), and the unit direction of its width. */
export interface Plate3d extends PrimitiveBase {
  kind: 'plate';
  center: Vec3;
  normal: Vec3;
  widthAxis: Vec3;
  widthIn: number;
  heightIn: number;
  thicknessIn: number;
}

/** One AprilTag: a square of side `sizeIn` on its sticker, drawn with a border and its id (C15). */
export interface Tag3d extends PrimitiveBase {
  kind: 'tag';
  tagId: number;
  /** The cell id whose sticker carries the tag. */
  cell: string;
  center: Vec3;
  normal: Vec3;
  widthAxis: Vec3;
  sizeIn: number;
  /** Shown with the tag wherever its pose matters. */
  note: string;
}

export type Field3dPrimitive = Box3d | Prism3d | Cylinder3d | Plate3d | Tag3d;

/** A preset's 3D data, in Pedro inches (see `field/presets/biobuzz2026.3d.ts`). */
export interface Field3dPreset {
  presetId: string;
  size: number;
  tiles: { topZ: number; thickness: number; inset: number; seams: readonly number[]; source: string };
  perimeter: {
    floorZ: number;
    railInset: number;
    polycarbonateZ: readonly [number, number];
    topRailZ: number;
    pinsZ: number;
    /** How far the perimeter's outer edge sits outside the polycarbonate face. */
    outerOffset: number;
    source: string;
  };
  hive: {
    frameBox: { min: Vec3; max: Vec3 };
    footBars: readonly { id: string; min: Vec3; max: Vec3 }[];
    topBar: { id: string; min: Vec3; max: Vec3 };
    axles: readonly { alliance: Alliance3d; at: Vec3; axis: Vec3 }[];
    source: string;
  };
  cells: readonly {
    id: string;
    alliance: Alliance3d;
    side: 'audience' | 'far';
    state: CellState;
    tagIds: readonly number[];
    box: { min: Vec3; max: Vec3 };
    plate: { center: Vec3; normal: Vec3 };
    openingNormal: Vec3;
    openingCentroid: Vec3;
    centroidSource: string;
    source: string;
  }[];
  sticker: { widthIn: number; heightIn: number; thicknessIn: number; source: string };
  tags: { sizeIn: number; offsetsIn: readonly number[]; orderNote: string; source: string };
  flowers: {
    centers: readonly { id: string; wall: 'red' | 'blue' | 'audience' | 'far'; at: Vec2 }[];
    pipeZ: readonly [number, number];
    topZ: number;
    radiusIn: number;
    source: string;
  };
  tape: readonly { id: string; alliance: Alliance3d | null; min: Vec2; max: Vec2; z: number; source: string }[];
  officialCad: { downloadUrl: string; version: string; units: 'inch'; halfSize: number; map: string; source: string };
}

export interface Field3dScene {
  /** The preset drawn, or 'plain'. */
  presetId: string;
  frame: FieldFrame;
  /** Field side length, wall face to wall face (inches). */
  size: number;
  tiles: number;
  /** Tile seam positions along either axis, in `frame` (the seams are symmetric about the field center). */
  tileSeams: number[];
  primitives: Field3dPrimitive[];
  /** Parts the data has no measured numbers for, so the model leaves them out. */
  notes: string[];
}

export interface Field3dOptions {
  /** Plain field side length in inches (the Field widget's plain tiles are 12 ft). */
  plainSizeIn?: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------------------------------------------

/** 3D data by 2D preset id. Presets missing here get tiles and walls only. */
export const FIELD_3D_PRESETS: Readonly<Record<string, Field3dPreset>> = { [BIOBUZZ_2026_3D.presetId]: BIOBUZZ_2026_3D };

/** The plain field's default side: 6 x 6 tiles, 12 ft (Settings > Project calls it "Plain tiles (12 ft, 6 × 6)"). */
export const PLAIN_FIELD_SIZE_IN = 144;

/** The 3D data for a preset id, or undefined. */
export function field3dPreset(presetId: string | undefined): Field3dPreset | undefined {
  const p = fieldPreset(presetId);
  return p ? FIELD_3D_PRESETS[p.id] : undefined;
}

/** A point measured in the official field CAD's frame (inches) converted to Pedro inches (frame.md). */
export function officialCadToPedro(preset: Field3dPreset, p: Vec3): Vec3 {
  const H = preset.officialCad.halfSize;
  return [p[0] + H, H - p[2], p[1]];
}

/** A direction in the official field CAD's frame converted to Pedro (frame.md: (NX, -NZ, NY)). */
export function officialCadDirToPedro(d: Vec3): Vec3 {
  return [d[0], -d[2], d[1]];
}

// ---------------------------------------------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------------------------------------------

const UP: Vec3 = [0, 0, 1];
const X: Vec3 = [1, 0, 0];
const Y: Vec3 = [0, 1, 0];

const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function unit(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]);
  // `+ 0` turns -0 into 0, so consumers comparing vectors never see a negative zero.
  return n > 0 ? [v[0] / n + 0, v[1] / n + 0, v[2] / n + 0] : [0, 0, 0];
}

/**
 * The direction along a cell's sticker that runs left to right for someone facing the cell's opening (looking along
 * minus its horizontal part, z up): up x openingNormal, flattened. The opening stays on its side of the HIVE whether the
 * cell is UP or DOWN, so the axis does not depend on the see-saw state: +x for the audience cells, -x for the far ones.
 * (A sticker's own normal would not do: a DOWN cell's sticker faces the other way.)
 */
export function stickerRightAxis(openingNormal: Vec3): Vec3 {
  const r = unit(cross(UP, openingNormal));
  return r[0] === 0 && r[1] === 0 && r[2] === 0 ? X : r;
}

/** The perimeter (rails, polycarbonate, top rail) of a field of side S, as boxes. */
function wallBoxes(S: number, per: Field3dPreset['perimeter']): Box3d[] {
  const o = per.outerOffset;
  const ri = per.railInset;
  const [pz0, pz1] = per.polycarbonateZ;
  const out: Box3d[] = [];
  const bands: { name: string; z0: number; z1: number; inset: number; material: Field3dMaterial }[] = [
    { name: 'bottomRail', z0: per.floorZ, z1: pz0, inset: ri, material: 'aluminum' },
    { name: 'panel', z0: pz0, z1: pz1, inset: 0, material: 'polycarbonate' },
    { name: 'topRail', z0: pz1, z1: per.topRailZ, inset: ri, material: 'aluminum' },
  ];
  for (const b of bands) {
    // Red (x = 0) and blue (x = S) walls run the full outer length; the audience and far walls fit between them.
    out.push({ kind: 'box', id: `wall.red.${b.name}`, part: 'wall', material: b.material, alliance: 'red', source: per.source,
      min: [-o, -o, b.z0], max: [b.inset, S + o, b.z1] });
    out.push({ kind: 'box', id: `wall.blue.${b.name}`, part: 'wall', material: b.material, alliance: 'blue', source: per.source,
      min: [S - b.inset, -o, b.z0], max: [S + o, S + o, b.z1] });
    out.push({ kind: 'box', id: `wall.audience.${b.name}`, part: 'wall', material: b.material, alliance: null, source: per.source,
      min: [b.inset, -o, b.z0], max: [S - b.inset, b.inset, b.z1] });
    out.push({ kind: 'box', id: `wall.far.${b.name}`, part: 'wall', material: b.material, alliance: null, source: per.source,
      min: [b.inset, S - b.inset, b.z0], max: [S - b.inset, S + o, b.z1] });
  }
  return out;
}

function tileSlab(S: number, tiles: Field3dPreset['tiles']): Box3d {
  return { kind: 'box', id: 'tiles', part: 'tile', material: 'tile', alliance: null, source: tiles.source,
    min: [tiles.inset, tiles.inset, tiles.topZ - tiles.thickness], max: [S - tiles.inset, S - tiles.inset, tiles.topZ] };
}

/** The tag primitives for one cell's sticker (C6): plate center + SDK offsets along the sticker's right axis. */
export function stickerTags(preset: Field3dPreset, cellId: string): Tag3d[] {
  const cell = preset.cells.find((c) => c.id === cellId);
  if (!cell) return [];
  const n = unit(cell.plate.normal);
  const right = stickerRightAxis(cell.openingNormal);
  return cell.tagIds.map((tagId, i) => ({
    kind: 'tag', id: `tag.${tagId}`, part: 'tag', material: 'tag', alliance: cell.alliance,
    source: `${preset.tags.source}; ${cell.source}`,
    tagId, cell: cell.id, center: add(cell.plate.center, right, preset.tags.offsetsIn[i] ?? 0), normal: n, widthAxis: right,
    sizeIn: preset.tags.sizeIn, note: preset.tags.orderNote,
  }));
}

/** Every primitive of a preset's 3D data, in Pedro inches. */
function presetPrimitives(d: Field3dPreset): Field3dPrimitive[] {
  const S = d.size;
  const prims: Field3dPrimitive[] = [tileSlab(S, d.tiles), ...wallBoxes(S, d.perimeter)];

  for (const t of d.tape) {
    const w = t.max[0] - t.min[0];
    const h = t.max[1] - t.min[1];
    const alongX = w >= h;
    prims.push({ kind: 'plate', id: t.id, part: 'tape', material: 'tape', alliance: t.alliance, source: t.source,
      center: [(t.min[0] + t.max[0]) / 2, (t.min[1] + t.max[1]) / 2, t.z], normal: UP, widthAxis: alongX ? X : Y,
      widthIn: alongX ? w : h, heightIn: alongX ? h : w, thicknessIn: 0 });
  }

  for (const f of d.hive.footBars) {
    prims.push({ kind: 'box', id: f.id, part: 'hive', material: 'structure', alliance: null, source: d.hive.source, min: f.min, max: f.max });
  }
  prims.push({ kind: 'box', id: d.hive.topBar.id, part: 'hive', material: 'structure', alliance: null, source: d.hive.source,
    min: d.hive.topBar.min, max: d.hive.topBar.max });

  for (const c of d.cells) {
    prims.push({ kind: 'box', id: `cell.${c.id}`, part: 'cell', material: 'cell', alliance: c.alliance, source: c.source,
      min: c.box.min, max: c.box.max, state: c.state, tagIds: c.tagIds });
    const n = unit(c.plate.normal);
    prims.push({ kind: 'plate', id: `plate.${c.id}`, part: 'plate', material: 'sticker', alliance: c.alliance,
      source: `${d.sticker.source}; ${c.source}`, center: c.plate.center, normal: n, widthAxis: stickerRightAxis(c.openingNormal),
      widthIn: d.sticker.widthIn, heightIn: d.sticker.heightIn, thicknessIn: d.sticker.thicknessIn });
    prims.push(...stickerTags(d, c.id));
  }

  const [z0, z1] = d.flowers.pipeZ;
  for (const f of d.flowers.centers) {
    prims.push({ kind: 'cylinder', id: f.id, part: 'flower', material: 'pipe', alliance: null, source: d.flowers.source,
      base: [f.at[0], f.at[1], z0], axis: UP, length: z1 - z0, r: d.flowers.radiusIn });
  }
  return prims;
}

// Plain sentences (they may be shown in the 3D view), so they name no private file.
const NOT_MODELED = [
  'HIVE uprights and side braces are not drawn: Kinetic has no measured sizes for them yet.',
  'HIVE axles are not drawn: only their pivot points are measured (hive.axles in the preset data), not their length or diameter.',
  'Flower bases are not drawn: their height is not measured yet, so the flower pipes start at 4.254 in above the tiles.',
];

// --- frame conversion ------------------------------------------------------------------------------------------

function pointTo(frame: FieldFrame, S: number, p: Vec3): Vec3 {
  const [x, y] = pedroPointToFrame(frame, S, p[0], p[1]);
  return [x, y, p[2]];
}
function vecTo(frame: FieldFrame, v: Vec3): Vec3 {
  const [x, y] = pedroVectorToFrame(frame, v[0], v[1]);
  return [x, y, v[2]];
}

/** A primitive in Pedro inches moved into `frame` (a quarter turn plus a shift for 'ftc'; z unchanged). */
export function primitiveToFrame(p: Field3dPrimitive, frame: FieldFrame, S: number): Field3dPrimitive {
  if (frame === 'pedro') return p;
  switch (p.kind) {
    case 'box': {
      const a = pointTo(frame, S, p.min);
      const b = pointTo(frame, S, p.max);
      return { ...p, min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), p.min[2]], max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), p.max[2]] };
    }
    case 'prism':
      return { ...p, points: p.points.map(([x, y]) => pedroPointToFrame(frame, S, x, y)) };
    case 'cylinder':
      return { ...p, base: pointTo(frame, S, p.base), axis: vecTo(frame, p.axis) };
    case 'plate':
    case 'tag':
      return { ...p, center: pointTo(frame, S, p.center), normal: vecTo(frame, p.normal), widthAxis: vecTo(frame, p.widthAxis) };
  }
}

/**
 * The 3D scene of a field preset in `frame`. Undefined means the current season's field (like the 2D widget); 'plain'
 * or an id Kinetic does not know gives plain tiles, 6 x 6, `opts.plainSizeIn` (default 144) on a side. A preset
 * without 3D data gets tiles and walls only.
 */
export function fieldScene3d(presetId: string | undefined, frame: FieldFrame = 'pedro', opts: Field3dOptions = {}): Field3dScene {
  const preset2d = fieldPreset(presetId);
  const data = preset2d ? FIELD_3D_PRESETS[preset2d.id] : undefined;
  let size: number;
  let tiles: number;
  let seams: number[];
  let prims: Field3dPrimitive[];
  let notes: string[];
  if (preset2d && data) {
    size = data.size;
    tiles = preset2d.tiles;
    seams = [...data.tiles.seams];
    prims = presetPrimitives(data);
    notes = [...NOT_MODELED, `AprilTags: ${data.tags.orderNote}.`];
  } else {
    // Plain tiles, or a preset with no 3D data: the standard FTC perimeter (BIOBUZZ's measured heights) around tiles.
    const std = BIOBUZZ_2026_3D;
    const plainTiles = FIELD_PRESETS.find((p) => p.id === 'plain')?.tiles ?? 6;
    const asked = opts.plainSizeIn;
    size = preset2d ? preset2d.size : asked !== undefined && Number.isFinite(asked) && asked > 0 ? asked : PLAIN_FIELD_SIZE_IN;
    tiles = preset2d ? preset2d.tiles : plainTiles;
    seams = Array.from({ length: tiles - 1 }, (_, i) => ((i + 1) * size) / tiles);
    prims = [tileSlab(size, std.tiles), ...wallBoxes(size, std.perimeter)];
    notes = [];
  }
  const S = size;
  return {
    presetId: preset2d ? preset2d.id : 'plain',
    frame,
    size: S,
    tiles,
    tileSeams: frame === 'ftc' ? seams.map((s) => s - S / 2).sort((a, b) => a - b) : seams,
    primitives: prims.map((p) => primitiveToFrame(p, frame, S)),
    notes,
  };
}
