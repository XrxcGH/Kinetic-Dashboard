/**
 * Alignment math for imported robot models (ROBOT3D-SPEC §1 "Units and axes", item 8 S7 and C10).
 *
 * The import's alignment step places a model (a `MeshDoc` in its file's own units and axes) in the robot frame of
 * `shared/robot3dFrames.ts`: origin at the tracking point on the floor, +X forward, +Y left, +Z up, inches. This module
 * holds the pure math behind that step; the import dialog (item 8 S16) shows the choices and stores the result as the
 * sidecar's `Alignment` (`shared/robot3d.ts`).
 *
 * - Units: `guessUnits` compares the model's plan size with the configured frame in each of in, mm, and m and keeps the
 *   closest. A unit the file states (STEP and 3MF are exact, glTF is meters: `MeshDoc.units`) skips the guess.
 * - Up axis: Z up (CAD programs, STL, STEP) or Y up (glTF). A Y-up model turns a quarter turn about +X, so its +Y
 *   becomes +Z and its +Z becomes -Y (`upAxisMatrix`).
 * - Forward: one of the model's own axes (`ForwardAxis`: +X, -X, +Y, -Y, +Z, or -Z, never the up axis) or a picked face
 *   normal (`forwardFromFaceNormal`), stored in model space as `Alignment.forward`. The model turns about the up axis so
 *   that direction points along robot +X.
 * - Origin: the tracking point. The frame center is the middle of the model's plan box (or `centerIn`), and the tracking
 *   point is `trackingOffset` from it, so a model point at the frame center lands at -trackingOffset in the robot frame
 *   (C10: mechanism point = POI + trackingOffset, `frameCenterToTracking`).
 * - Floor: the model's lowest point plus `floorOffsetIn` is z = 0.
 * - Size: `sizeCheck` compares the aligned box with the frame (and the frame plus bumpers) and returns one plain
 *   sentence when either side is off by more than 1 in, or null when it fits.
 *
 * The matrix (`Alignment.matrix`, column-major) is T(origin and floor) * Rz(forward) * R(up axis) * S(units to inches).
 * The GLB stores meters (`glbWrite.ts`), so pass `glbScaleFor(alignment)` as the writer's `scale`; the renderer
 * (`field/3d/robotMesh.ts` `modelToRobotMatrix`) scales the meters back to `units` before this matrix.
 *
 * Pure and node-importable: relative imports only, no DOM, no three.js.
 */
import { metersPerUnit } from './glbWrite.ts';
import type { BBox, Point3 } from './meshDoc.ts';
import { defaultAlignment, LENGTH_UNITS } from '../robot3d.ts';
import type { Alignment, LengthUnits, UpAxis, Vec3 } from '../robot3d.ts';
import {
  frameCenterToTracking,
  INCHES_PER,
  mat4Chain,
  mat4RotationX,
  mat4RotationZ,
  mat4Scale,
  mat4TransformPoint,
  mat4Translation,
  normalize,
  vecLength,
} from '../robot3dFrames.ts';
import type { Mat4, TrackingOffset } from '../robot3dFrames.ts';

// ------------------------------------------------------------------------------------------------ constants and types

/** The size check warns when the model is off by more than this on either side (inches). */
export const SIZE_TOLERANCE_IN = 1;
/** The frame side assumed when the robot configuration gives none (inches; the FTC sizing cube). */
export const DEFAULT_FRAME_IN = 18;
/**
 * A unit guess is sure when the model's plan size is within this factor of the frame's (either way). The units are at
 * least 25.4 times apart, so a real robot lands near 1 in exactly one unit; a guess outside this range should be asked.
 */
export const UNIT_GUESS_SURE_FACTOR = 3;
/**
 * A picked face whose normal is within about 10 degrees of straight up or down (horizontal part below sin 10 degrees)
 * does not say which way is forward.
 */
export const FACE_MIN_HORIZONTAL = Math.sin((10 * Math.PI) / 180);

/** The frame without bumpers (inches): w side to side (robot y), l front to back (robot x), as `FieldProject.frameIn`. */
export interface FrameSize {
  w: number;
  l: number;
}

/** One of the model's own axes, chosen as robot forward. */
export type ForwardAxis = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';
export const FORWARD_AXES: readonly ForwardAxis[] = ['+x', '-x', '+y', '-y', '+z', '-z'];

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

// ------------------------------------------------------------------------------------------------ boxes

function boxIsEmpty(b: BBox): boolean {
  return !(b.min[0] <= b.max[0] && b.min[1] <= b.max[1] && b.min[2] <= b.max[2]);
}

function boxSize(b: BBox): Point3 {
  if (boxIsEmpty(b)) return [0, 0, 0];
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
}

/** The eight corners of a box. */
export function bboxCorners(b: BBox): Point3[] {
  const out: Point3[] = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) out.push([x, y, z]);
  return out;
}

/**
 * The box around `b` after `m`. Exact when `m` turns by quarter turns only (the axis choices); for any other turn (a
 * picked face) it is the box around the turned box, a little larger than the model: pass the vertices to
 * `transformPositionsBBox` for the exact one.
 */
export function transformBBox(m: Mat4, b: BBox): BBox {
  if (boxIsEmpty(b)) return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  return pointsBox(bboxCorners(b).map((c) => mat4TransformPoint(m, c)));
}

/** The exact box around every vertex (flat x, y, z arrays, one per part) after `m`. */
export function transformPositionsBBox(m: Mat4, parts: Iterable<ArrayLike<number>>): BBox {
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

// ------------------------------------------------------------------------------------------------ units

export interface UnitGuess {
  units: LengthUnits;
  /** True when the units were guessed from the size; false when the file stated them. */
  guessed: boolean;
  /**
   * True when the model's plan size in `units` is within `UNIT_GUESS_SURE_FACTOR` of the frame (always true for stated
   * units). When false the import should ask.
   */
  sure: boolean;
  /** The model's larger plan side in `units` over the frame's larger side (inches); null for an empty box. */
  ratio: number | null;
}

export interface UnitGuessOptions {
  /** The unit the file states (`MeshDoc.units`): used as is, no guess. */
  known?: LengthUnits | null;
  /** The model's up axis (default `z`): the plan is the other two axes. */
  upAxis?: UpAxis | null;
}

/** The model's two plan sides (in its own units) for an up axis. */
export function planSides(b: BBox, upAxis: UpAxis = 'z'): [number, number] {
  const [x, y, z] = boxSize(b);
  return upAxis === 'y' ? [x, z] : [x, y];
}

/** The frame's larger side (inches), or `DEFAULT_FRAME_IN` when the frame has no usable size. */
function frameMaxSide(frame: FrameSize | null | undefined): number {
  const w = frame && pos(frame.w) ? frame.w : 0;
  const l = frame && pos(frame.l) ? frame.l : 0;
  return Math.max(w, l) || DEFAULT_FRAME_IN;
}

/**
 * The model's length unit: the stated one when the file has it (STEP and 3MF are exact, glTF is meters), else the one
 * of in, mm, and m that makes the model's larger plan side closest (by ratio) to the configured frame's larger side.
 * An 18 x 18 in robot drawn in millimeters (about 457 x 457) is guessed as mm. With no frame, an 18 in square.
 */
export function guessUnits(bbox: BBox, frame?: FrameSize | null, options: UnitGuessOptions = {}): UnitGuess {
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

/** The `scale` to pass to `writeGlb` (`glbWrite.ts`) so the GLB holds meters for these units. */
export function glbScaleFor(alignment: Pick<Alignment, 'units'>): number {
  return metersPerUnit(alignment.units);
}

// ------------------------------------------------------------------------------------------------ axes

/** The up axis to use: the file's when it states one (glTF Y up, 3MF Z up), else Z up (CAD programs, STL, STEP). */
export function resolveUpAxis(stated: UpAxis | null | undefined): UpAxis {
  return stated === 'y' ? 'y' : 'z';
}

/** The quarter turn that makes a model's up axis +Z: identity for Z up; +90 degrees about +X for Y up. */
export function upAxisMatrix(upAxis: UpAxis): Mat4 {
  return upAxis === 'y' ? mat4RotationX(Math.PI / 2) : mat4Chain();
}

/** The model-space unit vector of an axis choice. */
export function forwardAxisVector(axis: ForwardAxis): Vec3 {
  return [...AXIS_VECTORS[axis]] as Vec3;
}

/** The axis choices that can be forward for an up axis (the four that are not up or down). */
export function forwardAxesFor(upAxis: UpAxis): ForwardAxis[] {
  return FORWARD_AXES.filter((a) => !a.endsWith(upAxis));
}

/** The model-space up direction. */
function upVector(upAxis: UpAxis): Vec3 {
  return upAxis === 'y' ? [0, 1, 0] : [0, 0, 1];
}

/** The part of a model-space direction that lies in the plan (the up part removed); not normalized. */
function planPart(v: readonly number[], upAxis: UpAxis): Vec3 {
  const u = upVector(upAxis);
  const d = v[0] * u[0] + v[1] * u[1] + v[2] * u[2];
  return [v[0] - d * u[0], v[1] - d * u[1], v[2] - d * u[2]];
}

/**
 * Robot forward from a picked face's normal (model space, any length): the normal flattened into the plan and made unit
 * length. Null when the face is within about 10 degrees of flat (a top or bottom face says nothing about forward).
 */
export function forwardFromFaceNormal(normal: readonly number[], upAxis: UpAxis): Vec3 | null {
  if (!normal || normal.length < 3 || !normal.slice(0, 3).every(fin)) return null;
  const n = vecLength(normal);
  if (!(n > 0)) return null;
  const flat = planPart(normal, upAxis);
  if (vecLength(flat) / n < FACE_MIN_HORIZONTAL) return null;
  return normalize(flat);
}

/**
 * The turn about +Z (radians) that brings a model-space forward direction, once the up axis is +Z, onto robot +X. A
 * direction with no plan part keeps the model's own +X forward (yaw 0).
 */
export function forwardYawRad(forward: readonly number[], upAxis: UpAxis): number {
  const flat = forwardFromFaceNormal(forward, upAxis);
  if (!flat) return 0;
  const d = mat4TransformPoint(upAxisMatrix(upAxis), flat);
  return -Math.atan2(d[1], d[0]);
}

/** The rotation from model axes to robot axes: Rz(forward) * R(up axis). */
export function orientationMatrix(upAxis: UpAxis, forward: readonly number[]): Mat4 {
  return mat4Chain(mat4RotationZ(forwardYawRad(forward, upAxis)), upAxisMatrix(upAxis));
}

// ------------------------------------------------------------------------------------------------ the alignment

export interface AlignInput {
  /** The model's box in its own units and axes (`docBBox`). */
  bbox: BBox;
  /** The vertices (flat x, y, z per part), for an exact box when forward is not along an axis. Optional. */
  positions?: Iterable<ArrayLike<number>>;
  units: LengthUnits;
  upAxis: UpAxis;
  /** Robot forward in model space: an axis choice or a direction (from `forwardFromFaceNormal`). Default +X. */
  forward?: ForwardAxis | readonly number[];
  /** Floor height above the model's lowest point (inches). Default 0. */
  floorOffsetIn?: number;
  /** The tracking point from the frame center (`KRobotConfig.trackingOffset`, inches). Default none. */
  trackingOffset?: TrackingOffset | null;
  /**
   * The frame center in plan after units and turns (inches, before any shift), when it is not the middle of the plan
   * box (for example a model with an arm out to one side). Default: the box center.
   */
  centerIn?: { xIn: number; yIn: number } | null;
}

export interface AlignResult {
  alignment: Alignment;
  /** The model's box in the robot frame (inches): origin at the tracking point, floor at z = 0. */
  robotBBox: BBox;
}

/** The forward choice as a model-space vector. */
function forwardVector(f: ForwardAxis | readonly number[] | undefined): Vec3 {
  if (f === undefined) return [1, 0, 0];
  if (typeof f === 'string') return forwardAxisVector(f);
  return [f[0], f[1], f[2]];
}

/**
 * The alignment for the import's choices: units to inches, the up axis to +Z, forward to +X, the tracking point to the
 * origin, and the floor to z = 0. A forward with no plan part falls back to the model's +X.
 */
export function alignModel(input: AlignInput): AlignResult {
  const units = input.units;
  const upAxis = resolveUpAxis(input.upAxis);
  // Forward as the plan direction the turn uses (a tilted face normal is flattened), so the record matches the matrix.
  const forward = forwardFromFaceNormal(forwardVector(input.forward), upAxis) ?? [1, 0, 0];
  const floorOffsetIn = fin(input.floorOffsetIn) ? input.floorOffsetIn : 0;

  // Units and turns first; the box there sets the center and the floor.
  const turn = mat4Chain(orientationMatrix(upAxis, forward), mat4Scale(INCHES_PER[units]));
  const turned = input.positions ? transformPositionsBBox(turn, input.positions) : transformBBox(turn, input.bbox);
  const empty = boxIsEmpty(turned);
  const cx = input.centerIn && fin(input.centerIn.xIn) ? input.centerIn.xIn : empty ? 0 : (turned.min[0] + turned.max[0]) / 2;
  const cy = input.centerIn && fin(input.centerIn.yIn) ? input.centerIn.yIn : empty ? 0 : (turned.min[1] + turned.max[1]) / 2;
  const lowest = empty ? 0 : turned.min[2];

  // The frame center goes to -trackingOffset (C10); the floor plane goes to z = 0.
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

/** The model's box in the robot frame for a stored alignment (see `transformBBox` on exactness). */
export function alignedBBox(alignment: Pick<Alignment, 'matrix'>, bbox: BBox): BBox {
  return transformBBox(alignment.matrix, bbox);
}

// ------------------------------------------------------------------------------------------------ size check

/**
 * Inches for a sentence: two decimals, no trailing zeros. One decimal could hide the difference that set off the
 * warning (19.04 in would read as 19 in against an 18 in frame).
 */
function inchText(v: number): string {
  const r = Math.round(v * 100) / 100;
  return `${Object.is(r, -0) ? 0 : r} in`;
}

function fits(len: number, wid: number, l: number, w: number): boolean {
  return Math.abs(len - l) <= SIZE_TOLERANCE_IN + EPS && Math.abs(wid - w) <= SIZE_TOLERANCE_IN + EPS;
}

/**
 * Compares the aligned model (`bbox` in robot-frame inches: x front to back, y side to side) with the robot
 * configuration's frame and bumpers. Null when the model is within 1 in of the frame, or of the frame plus bumpers, on
 * both sides (a model may be drawn with or without its bumpers). Otherwise one plain sentence with both sizes in inches
 * and what to check. Null as well when there is nothing to compare (an empty box or no frame size).
 */
export function sizeCheck(bbox: BBox, frame: FrameSize | null | undefined, bumper: number | null | undefined): string | null {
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
