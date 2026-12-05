/**
 * Robot frame math for the robot model sidecar (`robot3d.ts`): POIs in the robot frame, frame-center mechanism points,
 * field poses, yaw/pitch/roll, direction vectors, and 4 x 4 matrices.
 *
 * Frames (all right-handed, inches, degrees in the sidecar, radians for field headings):
 * - Robot frame (POIs): origin at the tracking point (the odometry pose point), +X forward, +Y left, +Z up from the
 *   floor.
 * - Frame center (`KMechanism`, `KRobotConfig` in `protocol.ts`): the same axes with the origin at the frame center in
 *   plan. `KRobotConfig.trackingOffset` is the tracking point measured from the frame center, so
 *   mechanism point = POI + trackingOffset (item 8 plan C10); the height is unchanged.
 * - Field: `pedro` (the drawing frame) or `ftc` (the official field frame), as `field/routePlan.ts` defines them. A
 *   pose (x, y, heading) is the tracking point on the floor. `@shared` cannot import `src/`, so the frame conversions
 *   come in as `FrameHelpers` (pass routePlan's functions); every field result is computed in `pedro` and converted to
 *   the frame asked for.
 *
 * Orientation: yaw about +Z (counter-clockwise seen from above, left positive), then pitch about the new left axis (nose
 * up positive), then roll about the new forward axis (right-hand: left side up positive). As a matrix,
 * R = Rz(yaw) * Ry(-pitch) * Rx(roll), and the POI's direction is R * [1, 0, 0] =
 * (cos pitch * cos yaw, cos pitch * sin yaw, sin pitch).
 *
 * Matrices are 16 numbers, column-major (three.js `Matrix4.elements` and glTF order): entry (row r, column c) is
 * m[c * 4 + r], and the translation is m[12], m[13], m[14].
 *
 * Pure and node-importable: no runtime imports, no DOM.
 */
import type { LengthUnits, Poi, Vec3 } from './robot3d.ts';

export type Mat4 = number[];

/** Kinetic's field frames (the same union as `FieldFrame` in `field/routePlan.ts`). */
export type Robot3dFieldFrame = 'pedro' | 'ftc';

/** The frame conversions from `field/routePlan.ts`, passed in because `@shared` cannot import `src/`. */
export interface FrameHelpers {
  framePointToPedro(frame: Robot3dFieldFrame | undefined, S: number, x: number, y: number): readonly [number, number];
  pedroPointToFrame(frame: Robot3dFieldFrame | undefined, S: number, x: number, y: number): readonly [number, number];
  frameHeadingToPedro(frame: Robot3dFieldFrame | undefined, h: number): number;
  pedroHeadingToFrame(frame: Robot3dFieldFrame | undefined, h: number): number;
}

/** A robot pose on the field: the tracking point (inches) and heading (radians, counter-clockwise, 0 = +x). */
export interface FieldPose {
  x: number;
  y: number;
  headingRad: number;
}

/** Where the pose is given and where results go. */
export interface FieldContext {
  /** The frame the pose is in. */
  frame: Robot3dFieldFrame;
  /** The field side in inches (the S of `field/routePlan.ts`). */
  fieldSizeIn: number;
  helpers: FrameHelpers;
  /** The frame results are given in; default `pedro` (the 3D scene's frame). */
  outFrame?: Robot3dFieldFrame;
}

/** A position and orientation (inches and degrees). */
export interface Pose3 {
  xIn: number;
  yIn: number;
  zIn: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
}

/** A pose in a field frame, with the direction its forward axis points (unit vector, same frame). */
export interface FieldPose3 extends Pose3 {
  direction: Vec3;
}

export interface YawPitchRoll {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
}

const DEG = Math.PI / 180;

export function degToRad(d: number): number {
  return d * DEG;
}

export function radToDeg(r: number): number {
  return r / DEG;
}

/** An angle in degrees wrapped to (-180, 180]. */
export function wrapDeg(d: number): number {
  let a = d % 360;
  if (a <= -180) a += 360;
  else if (a > 180) a -= 360;
  return a === 0 ? 0 : a; // no -0
}

/** Inches per unit. */
export const INCHES_PER: Record<LengthUnits, number> = { in: 1, mm: 1 / 25.4, m: 1000 / 25.4 };

/** A length in `units` converted to inches. */
export function toInches(v: number, units: LengthUnits): number {
  return v * INCHES_PER[units];
}

// ------------------------------------------------------------------------------------------------ vectors

export function vecLength(v: readonly number[]): number {
  return Math.hypot(v[0], v[1], v[2]);
}

/** The unit vector along `v`; [1, 0, 0] when `v` has no length. */
export function normalize(v: readonly number[]): Vec3 {
  const n = vecLength(v);
  return n > 0 ? [v[0] / n, v[1] / n, v[2] / n] : [1, 0, 0];
}

// ------------------------------------------------------------------------------------------------ 4 x 4 helpers

export function mat4Identity(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** Entry at row r, column c. */
export function mat4Get(m: Mat4, r: number, c: number): number {
  return m[c * 4 + r];
}

/** a * b (b applies first). */
export function mat4Multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  }
  return out;
}

/** The product of the matrices, the last applied first: mat4Chain(a, b, c) = a * b * c. */
export function mat4Chain(...ms: Mat4[]): Mat4 {
  return ms.reduce((acc, m) => mat4Multiply(acc, m), mat4Identity());
}

export function mat4Translation(x: number, y: number, z: number): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

/** A uniform scale (for example `INCHES_PER.mm` to turn a millimeter model into inches). */
export function mat4Scale(s: number): Mat4 {
  return [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
}

/** Rotation about +X by `rad` (right-hand). */
export function mat4RotationX(rad: number): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
}

/** Rotation about +Y by `rad` (right-hand). */
export function mat4RotationY(rad: number): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
}

/** Rotation about +Z by `rad` (right-hand). */
export function mat4RotationZ(rad: number): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** Rotation about any axis (right-hand; the axis need not be unit length). */
export function mat4RotationAxis(axis: readonly number[], rad: number): Mat4 {
  const [x, y, z] = normalize(axis);
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const t = 1 - c;
  return [
    t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0,
    t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0,
    t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0,
    0, 0, 0, 1,
  ];
}

/** The rotation for yaw, pitch, and roll (degrees): Rz(yaw) * Ry(-pitch) * Rx(roll). */
export function mat4FromYawPitchRoll(yawDeg: number, pitchDeg: number, rollDeg: number): Mat4 {
  return mat4Chain(mat4RotationZ(yawDeg * DEG), mat4RotationY(-pitchDeg * DEG), mat4RotationX(rollDeg * DEG));
}

/** Yaw, pitch, and roll (degrees) of the rotation part of `m` (no scale). At pitch +-90 the roll is 0 and yaw carries it. */
export function yawPitchRollOf(m: Mat4): YawPitchRoll {
  const r00 = m[0], r10 = m[1], r20 = m[2];
  const r01 = m[4], r11 = m[5], r21 = m[6];
  const r22 = m[10];
  const sp = Math.max(-1, Math.min(1, r20));
  const pitch = Math.asin(sp);
  if (Math.abs(sp) > 1 - 1e-12) {
    return { yawDeg: wrapDeg(radToDeg(Math.atan2(-r01, r11))), pitchDeg: radToDeg(pitch), rollDeg: 0 };
  }
  return {
    yawDeg: wrapDeg(radToDeg(Math.atan2(r10, r00))),
    pitchDeg: radToDeg(pitch),
    rollDeg: wrapDeg(radToDeg(Math.atan2(r21, r22))),
  };
}

/** The matrix that places a pose: translation * rotation. */
export function mat4FromPose(p: Pose3): Mat4 {
  const m = mat4FromYawPitchRoll(p.yawDeg, p.pitchDeg, p.rollDeg);
  m[12] = p.xIn;
  m[13] = p.yIn;
  m[14] = p.zIn;
  return m;
}

/** The pose of a rigid matrix (rotation and translation only). */
export function poseOf(m: Mat4): Pose3 {
  return { xIn: m[12], yIn: m[13], zIn: m[14], ...yawPitchRollOf(m) };
}

/** The inverse of `m`, or null when it has none. */
export function mat4Invert(m: Mat4): Mat4 | null {
  // Cofactor expansion (the same layout as the common gl-matrix routine), written for column-major input.
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const d = 1 / det;
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * d,
    (a02 * b10 - a01 * b11 - a03 * b09) * d,
    (a31 * b05 - a32 * b04 + a33 * b03) * d,
    (a22 * b04 - a21 * b05 - a23 * b03) * d,
    (a12 * b08 - a10 * b11 - a13 * b07) * d,
    (a00 * b11 - a02 * b08 + a03 * b07) * d,
    (a32 * b02 - a30 * b05 - a33 * b01) * d,
    (a20 * b05 - a22 * b02 + a23 * b01) * d,
    (a10 * b10 - a11 * b08 + a13 * b06) * d,
    (a01 * b08 - a00 * b10 - a03 * b06) * d,
    (a30 * b04 - a31 * b02 + a33 * b00) * d,
    (a21 * b02 - a20 * b04 - a23 * b00) * d,
    (a11 * b07 - a10 * b09 - a12 * b06) * d,
    (a00 * b09 - a01 * b07 + a02 * b06) * d,
    (a31 * b01 - a30 * b03 - a32 * b00) * d,
    (a20 * b03 - a21 * b01 + a22 * b00) * d,
  ];
}

/** `m` applied to a point (w = 1). */
export function mat4TransformPoint(m: Mat4, p: readonly number[]): Vec3 {
  const [x, y, z] = p;
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  const iw = w !== 0 && w !== 1 ? 1 / w : 1;
  return [
    (m[0] * x + m[4] * y + m[8] * z + m[12]) * iw,
    (m[1] * x + m[5] * y + m[9] * z + m[13]) * iw,
    (m[2] * x + m[6] * y + m[10] * z + m[14]) * iw,
  ];
}

/** `m` applied to a direction (w = 0: no translation). */
export function mat4TransformDirection(m: Mat4, v: readonly number[]): Vec3 {
  const [x, y, z] = v;
  return [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
}

// ------------------------------------------------------------------------------------------------ directions

/** The unit forward direction for yaw and pitch (degrees); roll does not move it. */
export function directionFromYawPitch(yawDeg: number, pitchDeg: number): Vec3 {
  const y = yawDeg * DEG;
  const p = pitchDeg * DEG;
  return [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), Math.sin(p)];
}

/** Yaw and pitch (degrees) of a direction. Straight up or down gives yaw 0. */
export function yawPitchFromDirection(v: readonly number[]): { yawDeg: number; pitchDeg: number } {
  const [x, y, z] = normalize(v);
  const flat = Math.hypot(x, y);
  return {
    yawDeg: flat < 1e-12 ? 0 : wrapDeg(radToDeg(Math.atan2(y, x))),
    pitchDeg: radToDeg(Math.atan2(z, flat)),
  };
}

/** The POI's unit direction in the robot frame: its `direction` when set, else the direction of its yaw and pitch. */
export function poiDirection(poi: Pick<Poi, 'yawDeg' | 'pitchDeg' | 'direction'>): Vec3 {
  return poi.direction ? normalize(poi.direction) : directionFromYawPitch(poi.yawDeg, poi.pitchDeg);
}

/** The matrix that places a POI in the robot frame (POI axes to robot frame). */
export function poiMatrix(poi: Pick<Poi, 'xIn' | 'yIn' | 'zIn' | 'yawDeg' | 'pitchDeg' | 'rollDeg'>): Mat4 {
  return mat4FromPose(poi);
}

// ------------------------------------------------------------------------------------------------ mechanism points (C10)

export interface TrackingOffset {
  xIn: number;
  yIn: number;
}

/** A mechanism point in the shape of `KMechanism` (frame center; x forward, y left; heading degrees). */
export interface MechanismPoint {
  name: string;
  xIn: number;
  yIn: number;
  headingDeg: number;
}

/** POI (tracking-point origin) to frame-center point: POI + trackingOffset. */
export function trackingToFrameCenter(p: { xIn: number; yIn: number }, trackingOffset: TrackingOffset): { xIn: number; yIn: number } {
  return { xIn: p.xIn + trackingOffset.xIn, yIn: p.yIn + trackingOffset.yIn };
}

/** Frame-center point to the robot frame (tracking-point origin): point - trackingOffset. */
export function frameCenterToTracking(p: { xIn: number; yIn: number }, trackingOffset: TrackingOffset): { xIn: number; yIn: number } {
  return { xIn: p.xIn - trackingOffset.xIn, yIn: p.yIn - trackingOffset.yIn };
}

/** The Auto Builder mechanism point for a POI (item 8 plan C10): position + trackingOffset, heading = POI yaw. */
export function poiToMechanism(poi: Pick<Poi, 'name' | 'xIn' | 'yIn' | 'yawDeg'>, trackingOffset: TrackingOffset): MechanismPoint {
  const c = trackingToFrameCenter(poi, trackingOffset);
  return { name: poi.name, xIn: c.xIn, yIn: c.yIn, headingDeg: wrapDeg(poi.yawDeg) };
}

/** The robot-frame plan position and yaw of a mechanism point (the inverse of `poiToMechanism`; height is not stored). */
export function mechanismToPoi(m: Pick<MechanismPoint, 'xIn' | 'yIn' | 'headingDeg'>, trackingOffset: TrackingOffset): { xIn: number; yIn: number; yawDeg: number } {
  const t = frameCenterToTracking(m, trackingOffset);
  return { xIn: t.xIn, yIn: t.yIn, yawDeg: wrapDeg(m.headingDeg) };
}

// ------------------------------------------------------------------------------------------------ field

/** The pose converted to pedro (the frame every field result is computed in). */
function poseToPedro(pose: FieldPose, ctx: FieldContext): FieldPose {
  const [x, y] = ctx.helpers.framePointToPedro(ctx.frame, ctx.fieldSizeIn, pose.x, pose.y);
  return { x, y, headingRad: ctx.helpers.frameHeadingToPedro(ctx.frame, pose.headingRad) };
}

/**
 * The robot frame to the pedro field frame for a pose: Translation(x, y, 0) * Rz(heading). Feed this to the 3D scene
 * (which is pedro, z up) or chain it with `poiMatrix` for a POI's field matrix.
 */
export function robotToPedroMatrix(pose: FieldPose, ctx: FieldContext): Mat4 {
  const p = poseToPedro(pose, ctx);
  const m = mat4RotationZ(p.headingRad);
  m[12] = p.x;
  m[13] = p.y;
  return m;
}

/** A pedro point to `frame` (the height is unchanged). */
function pedroToOut(p: Vec3, ctx: FieldContext): Vec3 {
  const out = ctx.outFrame ?? 'pedro';
  const [x, y] = ctx.helpers.pedroPointToFrame(out, ctx.fieldSizeIn, p[0], p[1]);
  return [x, y, p[2]];
}

/** A robot-frame point (tracking-point origin, inches) on the field for a pose, in `ctx.outFrame` (default pedro). */
export function robotPointToField(p: readonly number[], pose: FieldPose, ctx: FieldContext): Vec3 {
  return pedroToOut(mat4TransformPoint(robotToPedroMatrix(pose, ctx), p), ctx);
}

/** A field point (in `ctx.outFrame`, default pedro) in the robot frame for a pose. */
export function fieldPointToRobot(p: readonly number[], pose: FieldPose, ctx: FieldContext): Vec3 {
  const out = ctx.outFrame ?? 'pedro';
  const [px, py] = ctx.helpers.framePointToPedro(out, ctx.fieldSizeIn, p[0], p[1]);
  const inv = mat4Invert(robotToPedroMatrix(pose, ctx)) as Mat4; // a rigid motion always inverts
  return mat4TransformPoint(inv, [px, py, p[2]]);
}

/**
 * A POI on the field for a robot pose: position, field yaw/pitch/roll (yaw counter-clockwise from +x of
 * `ctx.outFrame`), and its unit direction in that frame. An explicit `direction` on the POI wins over its yaw and
 * pitch for the direction.
 */
export function poiToField(poi: Pick<Poi, 'xIn' | 'yIn' | 'zIn' | 'yawDeg' | 'pitchDeg' | 'rollDeg' | 'direction'>, pose: FieldPose, ctx: FieldContext): FieldPose3 {
  const out = ctx.outFrame ?? 'pedro';
  const robotToPedro = robotToPedroMatrix(pose, ctx);
  const pedro = poseOf(mat4Multiply(robotToPedro, poiMatrix(poi)));
  const [x, y, z] = pedroToOut([pedro.xIn, pedro.yIn, pedro.zIn], ctx);
  const yawOut = wrapDeg(radToDeg(ctx.helpers.pedroHeadingToFrame(out, pedro.yawDeg * DEG)));
  // The direction: robot frame -> pedro (the pose's rotation), then pedro -> the output frame (a turn about z).
  const dPedro = mat4TransformDirection(robotToPedro, poiDirection(poi));
  const dOut = mat4TransformDirection(mat4RotationZ(ctx.helpers.pedroHeadingToFrame(out, 0)), dPedro);
  return { xIn: x, yIn: y, zIn: z, yawDeg: yawOut, pitchDeg: pedro.pitchDeg, rollDeg: pedro.rollDeg, direction: normalize(dOut) };
}
