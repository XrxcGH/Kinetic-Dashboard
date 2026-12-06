// The shared camera model (VISION-TOOLS-SPEC §4.2, ROBOT3D-SPEC §2; item 8 plan S3 and C5, PARALLEL-SCHEDULE-3 A8).
// Exactly one camera module exists: the 3D field's virtual camera, the predicted tx/ty readout, and the vision page's
// overlays all use this file. VISION's 7c S12 added `txTyToPixel` (the Camera widget's tx/ty marker mapping); V2(g)
// (7c S2, on the bench) still decides its default mapping, which stays `linear` until then. Nobody adds a second module.
//
// Units are inches and radians, except tx and ty, which are degrees like a Limelight reports them. Image coordinates
// are pixels with y down and the origin at the top-left corner of the image; pixel i spans [i, i + 1), so the image
// center is (width / 2, height / 2).
//
// Frames:
// - Field: Kinetic's 3D scene frame (`pedro` by default, z up from the tile top), the same frame the camera pose is in.
//   Every function that takes field points expects the camera pose in that same frame.
// - Camera frame: the camera's own POI axes (as in `@shared/robot3dFrames.ts`): +X along the optical axis (forward),
//   +Y to the camera's left, +Z up out of the top of the sensor. A point is in front of the camera when x > 0.
// - Orientation of the camera pose: yaw about +Z (counterclockwise from above), then pitch about the new left axis (up
//   positive), then roll about the new forward axis (right-hand: left side up positive). As a rotation,
//   R = Rz(yaw) * Ry(-pitch) * Rx(roll), the same order `robot3dFrames.ts` uses, so a POI's field pose
//   (`poiToField`) converts with `cameraPoseFromPose3`.
// - Roll moves the image: a camera mounted upside down (roll 180 degrees) sees the scene rotated half a turn, so its
//   raw pixels, and its tx and ty, come out negated.
//
// tx and ty (C5; VISION V2(g) is open): `predictTxTy` defaults to the simulator's convention (`KineticSim`'s Limelight
// block): tx = -(bearing - camera yaw), right positive; ty = atan2(target z - camera z, horizontal distance) - camera
// pitch, up positive; both in degrees, then turned by the camera roll (180 degrees negates both, the sim's
// CAMERA_RESULTS_ROLLED_180). The `pinhole` convention instead reads the angles off the camera frame
// (tx = atan2(-y, x), ty = atan2(z, x)). The two agree on the camera's vertical center line (tx 0) and drift apart off
// it: the sim's tx is a bearing in the floor plane, so for a tilted camera it reads larger than the pinhole tx, by
// about 1 / cos(elevation) near the crosshair.
// Which one a real Limelight matches is not yet checked (V2(g)).
//
// Pure and framework-free: no imports, no DOM, erasable TypeScript only, so node --test imports it directly.

// ---------------------------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------------------------

export type Vec3 = [number, number, number];

/** Pinhole intrinsics: focal lengths and principal point in pixels, and the image size. */
export interface CameraIntrinsics {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  widthPx: number;
  heightPx: number;
}

/** A field of view (radians) and the image size it covers. */
export interface CameraFov {
  hfovRad: number;
  vfovRad: number;
  widthPx: number;
  heightPx: number;
}

/** Where a camera is and where it looks: position in field inches, orientation in radians (see the file header). */
export interface CameraPose {
  x: number;
  y: number;
  z: number;
  yawRad: number;
  pitchRad: number;
  rollRad: number;
}

/** A camera: its pose on the field and its intrinsics. */
export interface CameraModel {
  pose: CameraPose;
  intrinsics: CameraIntrinsics;
}

/** A pixel position (y down). */
export interface PixelPoint {
  px: number;
  py: number;
}

/** Limelight-style angles to a target, in degrees: tx right positive, ty up positive (until V2(g) settles them). */
export interface TxTy {
  txDeg: number;
  tyDeg: number;
}

/** `sim`: KineticSim's formula (the default). `pinhole`: the angles of the point in the camera frame. */
export type TxTyConvention = 'sim' | 'pinhole';

/**
 * How `txTyToPixel` turns tx and ty into a pixel. `linear`: the angle is a fraction of the half field of view, so the
 * image edge is half the FOV (the Camera widget's marker; the default until V2(g)). `pinhole`: x = cx + fx * tan(tx).
 */
export type TxTyMapping = 'linear' | 'pinhole';

/**
 * A tag's pose in the field: the center of its black square, the unit normal of its printed face (pointing out of the
 * face, toward a camera that can read it), and optionally `widthAxis`, the unit direction from the tag's left edge to
 * its right edge as seen by someone facing the tag. Without `widthAxis` the tag stands upright: its top edge is
 * toward +z (for a face-up or face-down tag, whose normal is vertical, the width runs along +x). The field model's
 * `Tag3d` (`field/3d/fieldModel.ts`) fits this shape.
 */
export interface TagPose {
  center: readonly number[];
  normal: readonly number[];
  widthAxis?: readonly number[];
}

/** A line of sight from a camera position to a target, in the field frame. */
export interface LineOfSight {
  /** Distance in the floor plane (inches). */
  horizontalIn: number;
  /** Straight-line distance (inches). */
  rangeIn: number;
  /** Angle above the horizontal (radians, up positive). */
  elevationRad: number;
  /** Direction in the floor plane (radians, counterclockwise from +x). */
  bearingRad: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Small vector helpers
// ---------------------------------------------------------------------------------------------------------------

const DEG = Math.PI / 180;
const EPS = 1e-9;

function sub(a: readonly number[], b: readonly number[]): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: readonly number[], b: readonly number[]): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function scaleAdd(a: readonly number[], v: readonly number[], s: number): Vec3 {
  return [a[0] + v[0] * s, a[1] + v[1] * s, a[2] + v[2] * s];
}

function unit(v: readonly number[]): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n > 0 ? [v[0] / n, v[1] / n, v[2] / n] : [0, 0, 0];
}

/** An angle wrapped to (-pi, pi]. */
function wrapRad(a: number): number {
  let r = a % (2 * Math.PI);
  if (r <= -Math.PI) r += 2 * Math.PI;
  else if (r > Math.PI) r -= 2 * Math.PI;
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// Intrinsics and field of view
// ---------------------------------------------------------------------------------------------------------------

/** Focal lengths and principal point (the image center) from the field of view (radians) and the resolution. */
export function intrinsicsFromFov(hfovRad: number, vfovRad: number, widthPx: number, heightPx: number): CameraIntrinsics {
  return {
    fx: widthPx / 2 / Math.tan(hfovRad / 2),
    fy: heightPx / 2 / Math.tan(vfovRad / 2),
    cx: widthPx / 2,
    cy: heightPx / 2,
    widthPx,
    heightPx,
  };
}

/** The field of view (radians) the intrinsics cover, edge to edge (an off-center principal point is allowed). */
export function fovFromIntrinsics(intrinsics: CameraIntrinsics): CameraFov {
  const { fx, fy, cx, cy, widthPx, heightPx } = intrinsics;
  return {
    hfovRad: Math.atan(cx / fx) + Math.atan((widthPx - cx) / fx),
    vfovRad: Math.atan(cy / fy) + Math.atan((heightPx - cy) / fy),
    widthPx,
    heightPx,
  };
}

/** Intrinsics from a camera POI's values or a camera preset (`hfovDeg`, `vfovDeg`, `resolution` in `@shared/robot3d.ts`). */
export function intrinsicsFromCameraSpec(spec: { hfovDeg: number; vfovDeg: number; resolution: readonly number[] }): CameraIntrinsics {
  return intrinsicsFromFov(spec.hfovDeg * DEG, spec.vfovDeg * DEG, spec.resolution[0], spec.resolution[1]);
}

/** A camera pose from a pose in inches and degrees (the `Pose3` / `FieldPose3` shape `robot3dFrames.poiToField` returns). */
export function cameraPoseFromPose3(p: { xIn: number; yIn: number; zIn: number; yawDeg: number; pitchDeg: number; rollDeg: number }): CameraPose {
  return { x: p.xIn, y: p.yIn, z: p.zIn, yawRad: p.yawDeg * DEG, pitchRad: p.pitchDeg * DEG, rollRad: p.rollDeg * DEG };
}

// ---------------------------------------------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------------------------------------------

/**
 * The camera's axes in the field frame: forward (the optical axis), left, and up, each a unit vector. These are the
 * columns of R = Rz(yaw) * Ry(-pitch) * Rx(roll).
 */
export function cameraAxes(pose: CameraPose): { forward: Vec3; left: Vec3; up: Vec3 } {
  const cy = Math.cos(pose.yawRad), sy = Math.sin(pose.yawRad);
  const cp = Math.cos(pose.pitchRad), sp = Math.sin(pose.pitchRad);
  const cr = Math.cos(pose.rollRad), sr = Math.sin(pose.rollRad);
  // Before roll: forward f0, left l0, up u0 (yaw, then pitch up about the left axis).
  const f0: Vec3 = [cp * cy, cp * sy, sp];
  const l0: Vec3 = [-sy, cy, 0];
  const u0: Vec3 = [-sp * cy, -sp * sy, cp];
  // Roll about forward (left side up positive): left turns toward up.
  return {
    forward: f0,
    left: [l0[0] * cr + u0[0] * sr, l0[1] * cr + u0[1] * sr, l0[2] * cr + u0[2] * sr],
    up: [u0[0] * cr - l0[0] * sr, u0[1] * cr - l0[1] * sr, u0[2] * cr - l0[2] * sr],
  };
}

/** A field point (inches) in the camera frame (x forward, y left, z up; inches). */
export function fieldToCamera(camera: CameraModel, pointIn: readonly number[]): Vec3 {
  const { forward, left, up } = cameraAxes(camera.pose);
  const d = sub(pointIn, [camera.pose.x, camera.pose.y, camera.pose.z]);
  return [dot(d, forward), dot(d, left), dot(d, up)];
}

/** A camera-frame point (inches) in the field frame. */
export function cameraToField(camera: CameraModel, pointCam: readonly number[]): Vec3 {
  const { forward, left, up } = cameraAxes(camera.pose);
  let p: Vec3 = [camera.pose.x, camera.pose.y, camera.pose.z];
  p = scaleAdd(p, forward, pointCam[0]);
  p = scaleAdd(p, left, pointCam[1]);
  return scaleAdd(p, up, pointCam[2]);
}

// ---------------------------------------------------------------------------------------------------------------
// Projection
// ---------------------------------------------------------------------------------------------------------------

/**
 * A point in the camera frame (inches; x forward, y left, z up) to pixels, or null when it is not in front of the
 * camera. Points outside the image still project (check them with `isInImage`). Only the intrinsics are used.
 */
export function projectPoint(camera: CameraModel, pointIn: readonly number[]): PixelPoint | null {
  const [x, y, z] = pointIn;
  if (!(x > EPS)) return null;
  const k = camera.intrinsics;
  return { px: k.cx - (k.fx * y) / x, py: k.cy - (k.fy * z) / x };
}

/** A field point (inches) to pixels, or null when it is behind the camera. */
export function projectFieldPoint(camera: CameraModel, pointIn: readonly number[]): PixelPoint | null {
  return projectPoint(camera, fieldToCamera(camera, pointIn));
}

/** True when a pixel lies inside the image (edges included). */
export function isInImage(camera: CameraModel, p: PixelPoint): boolean {
  const k = camera.intrinsics;
  return p.px >= 0 && p.px <= k.widthPx && p.py >= 0 && p.py <= k.heightPx;
}

/** The tag's unit width axis (left edge to right edge, as seen facing it) and up axis, both in its face plane. */
export function tagAxes(tagPose: TagPose): { right: Vec3; up: Vec3; normal: Vec3 } {
  const n = unit(tagPose.normal);
  let right: Vec3;
  if (tagPose.widthAxis) {
    // Keep only the part in the face plane.
    right = unit(scaleAdd(tagPose.widthAxis, n, -dot(tagPose.widthAxis, n)));
  } else {
    const upWorld = scaleAdd([0, 0, 1], n, -n[2]); // +z flattened into the face plane
    right = Math.hypot(upWorld[0], upWorld[1], upWorld[2]) > 1e-6 ? unit(cross(upWorld, n)) : [1, 0, 0];
  }
  return { right, up: unit(cross(n, right)), normal: n };
}

/**
 * The four corners of a tag's black square (side `tagSizeIn`) in the field frame, in the SDK corner order: the
 * AprilTag library's order, which the FTC SDK keeps (`AprilTagDetection.corners`): bottom-left, bottom-right,
 * top-right, top-left, as seen by someone facing the upright tag.
 */
export function tagCorners(tagPose: TagPose, tagSizeIn: number): Vec3[] {
  const { right, up } = tagAxes(tagPose);
  const h = tagSizeIn / 2;
  const at = (sr: number, su: number): Vec3 => scaleAdd(scaleAdd(tagPose.center, right, sr * h), up, su * h);
  return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
}

/**
 * The four tag corners in pixels, in the SDK corner order (see `tagCorners`), or null when any corner is behind the
 * camera. Corners outside the image still project. A tag seen from behind still projects (its corners then run the
 * other way round); check `incidenceRad` to tell whether it can be read.
 */
export function projectTagCorners(camera: CameraModel, tagPose: TagPose, tagSizeIn: number): PixelPoint[] | null {
  const out: PixelPoint[] = [];
  for (const c of tagCorners(tagPose, tagSizeIn)) {
    const p = projectFieldPoint(camera, c);
    if (!p) return null;
    out.push(p);
  }
  return out;
}

/** The unit direction (field frame) that a pixel looks along. */
export function pixelRay(camera: CameraModel, px: number, py: number): Vec3 {
  const k = camera.intrinsics;
  const { forward, left, up } = cameraAxes(camera.pose);
  const yl = -(px - k.cx) / k.fx;
  const zu = -(py - k.cy) / k.fy;
  return unit(scaleAdd(scaleAdd(forward, left, yl), up, zu));
}

/**
 * The floor point (z = `floorZ`, default 0, the tile top) a pixel looks at, or null when the pixel's ray does not reach
 * the floor in front of the camera (at or above the horizon, or the camera at or below the floor).
 */
export function rayToFloor(camera: CameraModel, px: number, py: number, floorZ = 0): Vec3 | null {
  const h = camera.pose.z - floorZ;
  if (!(h > EPS)) return null;
  const d = pixelRay(camera, px, py);
  if (!(d[2] < -EPS)) return null;
  const t = h / -d[2];
  return [camera.pose.x + d[0] * t, camera.pose.y + d[1] * t, floorZ];
}

// ---------------------------------------------------------------------------------------------------------------
// Line of sight, incidence, and predicted tx/ty
// ---------------------------------------------------------------------------------------------------------------

/** Distances and angles from a camera position to a target (both field inches). */
export function lineOfSight(cameraIn: readonly number[], targetIn: readonly number[]): LineOfSight {
  const d = sub(targetIn, cameraIn);
  const horizontalIn = Math.hypot(d[0], d[1]);
  return {
    horizontalIn,
    rangeIn: Math.hypot(d[0], d[1], d[2]),
    elevationRad: Math.atan2(d[2], horizontalIn),
    bearingRad: Math.atan2(d[1], d[0]),
  };
}

/**
 * The angle (radians) between a tag's face normal and the direction from the tag to the camera: 0 is head-on, pi / 2
 * edge-on, and more than pi / 2 means the camera is behind the face.
 */
export function incidenceRad(cameraIn: readonly number[], targetIn: readonly number[], normal: readonly number[]): number {
  const look = unit(sub(cameraIn, targetIn));
  const c = dot(look, unit(normal));
  return Math.acos(Math.max(-1, Math.min(1, c)));
}

/**
 * Predicted Limelight tx and ty (degrees) for a field target, in the simulator's convention by default (see the file
 * header): tx right positive, ty up positive, turned by the camera roll. With `pinhole`, the angles come from the
 * target's position in the camera frame, and the result is null when the target is behind the camera. The `sim`
 * convention always answers (like the sim, a target straight above the camera counts as 1e-6 in away).
 */
export function predictTxTy(camera: CameraModel, targetIn: readonly number[], convention: TxTyConvention = 'sim'): TxTy | null {
  if (convention === 'pinhole') {
    const [x, y, z] = fieldToCamera(camera, targetIn);
    if (!(x > EPS)) return null;
    return { txDeg: Math.atan2(-y, x) / DEG, tyDeg: Math.atan2(z, x) / DEG };
  }
  const p = camera.pose;
  const d = sub(targetIn, [p.x, p.y, p.z]);
  const flat = Math.max(1e-6, Math.hypot(d[0], d[1]));
  const tx0 = -wrapRad(Math.atan2(d[1], d[0]) - p.yawRad) / DEG;
  const ty0 = (Math.atan2(d[2], flat) - p.pitchRad) / DEG;
  // A rolled camera sees the scene turned the other way: the (tx, ty) vector turns by the roll. `+ 0` turns -0 into 0.
  const cr = Math.cos(p.rollRad), sr = Math.sin(p.rollRad);
  return { txDeg: tx0 * cr - ty0 * sr + 0, tyDeg: tx0 * sr + ty0 * cr + 0 };
}

/**
 * The pixel (y down) where a Limelight-style tx and ty (degrees; tx right positive, ty up positive, the sim's convention,
 * as `predictTxTy` returns them) land in the camera's image: the Camera widget's target marker. Only the intrinsics are
 * used. The result can lie outside the image (check it with `isInImage`); it is null when an angle is not a finite
 * number, or for `pinhole` when an angle reaches 90 degrees (the point would be at infinity).
 *
 * - `linear` (the default): x = cx + tx / (hfov / 2) * (w / 2), y = cy - ty / (vfov / 2) * (h / 2), with the FOV from
 *   `fovFromIntrinsics`. This is the marker's mapping since it was first drawn.
 * - `pinhole`: x = cx + fx * tan(tx), y = cy - fy * tan(ty), the mapping `projectPoint` implies for
 *   `predictTxTy(camera, target, 'pinhole')`. The two agree at the principal point and at the image edges (half the
 *   FOV); between them pinhole puts an angle nearer the center (about 3% of the half width at most for a 54.5-degree
 *   FOV), and past the edges farther out.
 *
 * The camera roll is not applied here: tx and ty are already in the image frame, because `predictTxTy` turns the
 * (tx, ty) vector by the roll (and the pinhole angles are read off the rolled camera axes), and a rolled Limelight
 * reports its angles in its own, rolled image. Turning them again would count the roll twice.
 *
 * Which mapping (and which ty sign) a real Limelight matches is still open: VISION V2(g)'s desk part (7c S1) confirmed
 * degrees from the crosshair only, so `linear` stays the default until the bench part (7c S2) settles it.
 */
export function txTyToPixel(camera: CameraModel, txDeg: number, tyDeg: number, mapping: TxTyMapping = 'linear'): PixelPoint | null {
  if (!Number.isFinite(txDeg) || !Number.isFinite(tyDeg)) return null;
  const k = camera.intrinsics;
  if (mapping === 'pinhole') {
    if (!(Math.abs(txDeg) < 90) || !(Math.abs(tyDeg) < 90)) return null;
    return { px: k.cx + k.fx * Math.tan(txDeg * DEG), py: k.cy - k.fy * Math.tan(tyDeg * DEG) };
  }
  const fov = fovFromIntrinsics(k);
  return {
    px: k.cx + (txDeg * DEG) / (fov.hfovRad / 2) * (k.widthPx / 2),
    py: k.cy - (tyDeg * DEG) / (fov.vfovRad / 2) * (k.heightPx / 2),
  };
}
