// The 3D scene frame (ROBOT3D-SPEC §3, §3b; item 8 plan S10, C13): field coordinates (Pedro or FTC inches, z up) to
// three.js world coordinates and back.
//
// World (three.js): meters, +Y up, right-handed, origin at the field center on the tile top. The world is fixed to the
// physical field, so the scene looks the same whichever frame the data uses; only the numbers going in and out change,
// exactly like the 2D Field widget (which always draws in Pedro and converts data per frame).
//   world X = (pedro x - S/2) * 0.0254     (from the red wall toward blue)
//   world Y =  z * 0.0254                   (up from the tile top)
//   world Z = -(pedro y - S/2) * 0.0254    (toward the audience: Pedro +y runs away from the audience)
// A Pedro heading h (radians, counter-clockwise seen from above, 0 = +x) is a world rotation of h about +Y, because a
// rotation of h about +Y takes world +X to (cos h, 0, -sin h), the image of Pedro (cos h, sin h, 0).
//
// Frames (C13): 'pedro' and 'ftc' go through `field/routePlan.ts`'s helpers only (framePointToPedro, pedroPointToFrame,
// frameHeadingToPedro, pedroHeadingToFrame, pedroVectorToFrame), so the 3D view honors the frame exactly like the 2D field.
// The robot frame (POIs, `shared/robot3dFrames.ts`) is +X forward, +Y left, +Z up, inches, origin at the tracking point.
//
// Matrices are 16 numbers, column-major (three.js `Matrix4.elements` order, `matrix.fromArray(m)`).
//
// Pure and node-importable: no DOM, no three.js; relative runtime imports carry the .ts suffix.
import {
  framePointToPedro, frameHeadingToPedro, pedroHeadingToFrame, pedroPointToFrame, pedroVectorToFrame, type FieldFrame,
} from '../routePlan.ts';

export type { FieldFrame };
export type Vec3 = [number, number, number];
export type Mat4 = number[];

/** World units (meters) per inch. */
export const WORLD_PER_INCH = 0.0254;
/** Inches per world unit (meter). */
export const INCHES_PER_WORLD = 1 / WORLD_PER_INCH;

/** A field pose: position in inches in its frame, heading in radians (counter-clockwise, 0 = +x of that frame). */
export interface ScenePose {
  x: number;
  y: number;
  heading: number;
  /** Height of the pose point above the tile top, inches (default 0: on the floor). */
  z?: number;
}

/** A pose in the three.js world: position (meters) and the rotation about world +Y (radians). */
export interface WorldPose {
  position: Vec3;
  /** Rotation about world +Y, radians, wrapped to (-pi, pi]. Equals the Pedro heading. */
  yaw: number;
  /** The same rotation as a quaternion [x, y, z, w] (three.js `Quaternion.fromArray`). */
  quaternion: [number, number, number, number];
}

/** Inches to world units. */
export function inToWorld(inches: number): number {
  return inches * WORLD_PER_INCH;
}

/** World units to inches. */
export function worldToIn(world: number): number {
  return world * INCHES_PER_WORLD;
}

/** An angle wrapped to (-pi, pi]. */
export function wrapRad(a: number): number {
  if (!Number.isFinite(a)) return a;
  const t = Math.PI * 2;
  let r = ((a % t) + t) % t; // [0, 2 pi)
  if (r > Math.PI) r -= t;
  return r + 0; // no negative zero
}

// --- points and directions -------------------------------------------------------------------------------------

/** A Pedro point (inches, z up) in the world (meters, y up). S = field side (inches). */
export function pedroToWorld(S: number, p: readonly number[]): Vec3 {
  const k = WORLD_PER_INCH;
  return [(p[0] - S / 2) * k + 0, (p[2] ?? 0) * k + 0, -(p[1] - S / 2) * k + 0];
}

/** A world point (meters) as a Pedro point (inches). */
export function worldToPedro(S: number, w: readonly number[]): Vec3 {
  const k = INCHES_PER_WORLD;
  return [w[0] * k + S / 2, -w[2] * k + S / 2, w[1] * k + 0];
}

/** A point in `frame` (inches, z up) in the world. */
export function frameToWorld(frame: FieldFrame | undefined, S: number, p: readonly number[]): Vec3 {
  const [x, y] = framePointToPedro(frame, S, p[0], p[1]);
  return pedroToWorld(S, [x, y, p[2] ?? 0]);
}

/** A world point as a point in `frame` (inches, z up). */
export function worldToFrame(frame: FieldFrame | undefined, S: number, w: readonly number[]): Vec3 {
  const pd = worldToPedro(S, w);
  const [x, y] = pedroPointToFrame(frame, S, pd[0], pd[1]);
  return [x + 0, y + 0, pd[2]];
}

/** A Pedro direction (or displacement, inches) in the world (meters). Pass `scale` 1 to keep the length unitless. */
export function pedroDirToWorld(d: readonly number[], scale = WORLD_PER_INCH): Vec3 {
  return [d[0] * scale + 0, (d[2] ?? 0) * scale + 0, -d[1] * scale + 0];
}

/** A world direction as a Pedro direction. Pass `scale` 1 to keep the length unitless. */
export function worldDirToPedro(w: readonly number[], scale = INCHES_PER_WORLD): Vec3 {
  return [w[0] * scale + 0, -w[2] * scale + 0, w[1] * scale + 0];
}

/** The Pedro image of a direction in `frame` (a rotation; no shift), found from routePlan's helpers. */
function frameDirToPedro(frame: FieldFrame | undefined, dx: number, dy: number): [number, number] {
  // pedroVectorToFrame is a rotation, so its inverse is its transpose: read its columns from the unit vectors.
  const [ax, ay] = pedroVectorToFrame(frame, 1, 0);
  const [bx, by] = pedroVectorToFrame(frame, 0, 1);
  return [ax * dx + ay * dy, bx * dx + by * dy];
}

/** A direction (or displacement) in `frame` in the world. Pass `scale` 1 to keep the length unitless. */
export function frameDirToWorld(frame: FieldFrame | undefined, d: readonly number[], scale = WORLD_PER_INCH): Vec3 {
  const [x, y] = frameDirToPedro(frame, d[0], d[1]);
  return pedroDirToWorld([x, y, d[2] ?? 0], scale);
}

/** A world direction as a direction in `frame`. Pass `scale` 1 to keep the length unitless. */
export function worldDirToFrame(frame: FieldFrame | undefined, w: readonly number[], scale = INCHES_PER_WORLD): Vec3 {
  const pd = worldDirToPedro(w, scale);
  const [x, y] = pedroVectorToFrame(frame, pd[0], pd[1]);
  return [x + 0, y + 0, pd[2]];
}

// --- poses -----------------------------------------------------------------------------------------------------

/** The quaternion [x, y, z, w] of a rotation of `yaw` radians about world +Y. */
export function yawQuaternion(yaw: number): [number, number, number, number] {
  const h = yaw / 2;
  return [0, Math.sin(h) + 0, 0, Math.cos(h)];
}

/** A field pose in `frame` as a world pose. */
export function poseToWorld(frame: FieldFrame | undefined, S: number, pose: ScenePose): WorldPose {
  const yaw = wrapRad(frameHeadingToPedro(frame, pose.heading));
  return { position: frameToWorld(frame, S, [pose.x, pose.y, pose.z ?? 0]), yaw, quaternion: yawQuaternion(yaw) };
}

/** A world position and yaw (about +Y) as a field pose in `frame` (heading wrapped to (-pi, pi]). */
export function worldToPose(frame: FieldFrame | undefined, S: number, position: readonly number[], yaw: number): Required<ScenePose> {
  const [x, y, z] = worldToFrame(frame, S, position);
  return { x, y, z, heading: wrapRad(pedroHeadingToFrame(frame, yaw)) };
}

/** The world yaw (about +Y) of a unit-free world direction's horizontal part; 0 when it has none. */
export function worldYawOf(dir: readonly number[]): number {
  const x = dir[0];
  const z = dir[2];
  return x === 0 && z === 0 ? 0 : wrapRad(Math.atan2(-z, x));
}

// --- matrices --------------------------------------------------------------------------------------------------

/**
 * The matrix taking points in `frame` (inches, z up) to the world (meters, y up). A group holding geometry built in
 * frame coordinates uses it as its matrix (`group.matrixAutoUpdate = false; group.matrix.fromArray(m)`).
 */
export function frameToWorldMatrix(frame: FieldFrame | undefined, S: number): Mat4 {
  const k = WORLD_PER_INCH;
  // The frame-to-Pedro map is affine in x and y: read it from routePlan's helper at three points.
  const o = framePointToPedro(frame, S, 0, 0);
  const ex = framePointToPedro(frame, S, 1, 0);
  const ey = framePointToPedro(frame, S, 0, 1);
  const ax = [ex[0] - o[0], ex[1] - o[1]];
  const ay = [ey[0] - o[0], ey[1] - o[1]];
  // Pedro (px, py, pz) -> world k * (px - S/2, pz, -(py - S/2)).
  return [
    ax[0] * k + 0, 0, -ax[1] * k + 0, 0,
    ay[0] * k + 0, 0, -ay[1] * k + 0, 0,
    0, k, 0, 0,
    (o[0] - S / 2) * k + 0, 0, -(o[1] - S / 2) * k + 0, 1,
  ];
}

/** The matrix taking Pedro points (inches) to the world. */
export function pedroToWorldMatrix(S: number): Mat4 {
  return frameToWorldMatrix('pedro', S);
}

/**
 * The matrix taking robot-frame points (inches; +X forward, +Y left, +Z up; origin at the pose point) to the world, for
 * a robot at `pose` in `frame`. A robot model built in robot-frame inches uses it as its matrix.
 */
export function poseMatrix(frame: FieldFrame | undefined, S: number, pose: ScenePose): Mat4 {
  const k = WORLD_PER_INCH;
  const [px, py] = framePointToPedro(frame, S, pose.x, pose.y);
  const h = frameHeadingToPedro(frame, pose.heading);
  const c = Math.cos(h);
  const s = Math.sin(h);
  // Robot r -> Pedro (px + c rx - s ry, py + s rx + c ry, z + rz) -> world.
  return [
    c * k + 0, 0, -s * k + 0, 0,
    -s * k + 0, 0, -c * k + 0, 0,
    0, k, 0, 0,
    (px - S / 2) * k + 0, (pose.z ?? 0) * k + 0, -(py - S / 2) * k + 0, 1,
  ];
}

/** A 4 x 4 column-major matrix applied to a point. */
export function transformPoint(m: Mat4, p: readonly number[]): Vec3 {
  const x = p[0];
  const y = p[1];
  const z = p[2] ?? 0;
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12] + 0,
    m[1] * x + m[5] * y + m[9] * z + m[13] + 0,
    m[2] * x + m[6] * y + m[10] * z + m[14] + 0,
  ];
}

/** A 4 x 4 column-major matrix applied to a direction (no translation). */
export function transformDirection(m: Mat4, d: readonly number[]): Vec3 {
  const x = d[0];
  const y = d[1];
  const z = d[2] ?? 0;
  return [m[0] * x + m[4] * y + m[8] * z + 0, m[1] * x + m[5] * y + m[9] * z + 0, m[2] * x + m[6] * y + m[10] * z + 0];
}

// --- field extents ---------------------------------------------------------------------------------------------

/** The field's tile area in the world: x and z from -S/2 to S/2 inches (in meters), centered on the origin. */
export function fieldWorldBounds(S: number): { min: Vec3; max: Vec3; center: Vec3; halfSize: number } {
  const h = (S / 2) * WORLD_PER_INCH;
  return { min: [-h, 0, -h], max: [h, 0, h], center: [0, 0, 0], halfSize: h };
}
