// The align math twin. shared/cad/align.ts imports glbWrite.ts (for metersPerUnit), whose meshoptimizer encoder starts
// its WebAssembly as soon as it loads, and the renderer's Content-Security-Policy refuses WebAssembly (scripts/csp.mjs),
// so the renderer cannot import align.ts. The functions the align step needs are copied here unchanged (`alignTwin`),
// and tests/robot3d/modelStore.test.mjs checks them against align.ts on many inputs.
import { defaultAlignment, LENGTH_UNITS, type LengthUnits, type UpAxis, type Vec3 } from '../../../shared/robot3d.ts';
import {
  frameCenterToTracking, INCHES_PER, mat4Chain, mat4RotationX, mat4RotationZ, mat4Scale, mat4TransformPoint,
  mat4Translation, normalize, vecLength, type Mat4, type TrackingOffset,
} from '../../../shared/robot3dFrames.ts';
import type { BBox, Point3 } from '../../../shared/cad/meshDoc.ts';
import type { AlignInput, AlignResult, ForwardAxis, FrameSize, UnitGuess, UnitGuessOptions } from '../../../shared/cad/align.ts';


const SIZE_TOLERANCE_IN = 1;
const DEFAULT_FRAME_IN = 18;
/** shared/cad/align.ts UNIT_GUESS_SURE_FACTOR. */
export const UNIT_GUESS_SURE_FACTOR = 3;
const FACE_MIN_HORIZONTAL = Math.sin((10 * Math.PI) / 180);
export const FORWARD_AXES: readonly ForwardAxis[] = ['+x', '-x', '+y', '-y', '+z', '-z'];
export const AXIS_VECTORS: Record<ForwardAxis, Vec3> = {
  '+x': [1, 0, 0],
  '-x': [-1, 0, 0],
  '+y': [0, 1, 0],
  '-y': [0, -1, 0],
  '+z': [0, 0, 1],
  '-z': [0, 0, -1],
};
const EPS = 1e-9;
export const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pos = (v: unknown): v is number => fin(v) && v > 0;

function boxIsEmpty(b: BBox): boolean {
  return !(b.min[0] <= b.max[0] && b.min[1] <= b.max[1] && b.min[2] <= b.max[2]);
}

export function boxSize(b: BBox): Point3 {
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

export function alignModel(input: AlignInput): AlignResult {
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
