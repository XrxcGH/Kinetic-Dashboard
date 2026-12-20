// The 3D view's camera views (ROBOT3D-SPEC §3 "Cameras", §3b; item 8 plan S11, C13): the view presets, the camera
// math behind each view, the keys, the animated transition, and the versioned saved-view format.
//
// Views, as in AdvantageScope:
// - Orbit field: the camera circles a point on the field. Drag to turn around it, right-drag (or Shift+drag) to pan,
//   scroll to zoom. W, A, S, and D move; I, J, K, and L look around (the camera turns in place); Q and E go down and up.
// - Orbit robot: the camera circles the robot and moves with it (it does not turn with it).
// - Top: straight down on the field, the red alliance wall on the left (the 2D field's Top view).
// - Alliance station (AdvantageScope's Driver Station view; labeled so it is not read as the Driver Station app): a
//   driver's eye behind an alliance wall. Two stations per alliance (1 at the audience end, 2 at the far
//   end), or Auto, which takes the alliance the page gives (the Auto Builder project's alliance).
// - Follow: a chase camera behind the robot that turns with it.
// - Robot camera: what a camera point (POI) on the robot sees, with its field of view. A field-relative override pose
//   (a turret camera publishes where it points on the field) takes the POI's place while it is given.
// Any manual move in Top, Alliance station, or Robot camera turns the view into Orbit field from where the camera is.
//
// Units and axes: the world is `sceneFrame.ts`'s (meters, +Y up, origin at the field center). Every eye point and
// direction that starts in field or robot inches goes through sceneFrame's helpers (pedroToWorld, frameToWorld,
// frameDirToWorld, poseToWorld, poseMatrix, worldToFrame) only, so 'pedro' and 'ftc' are honored exactly like the 2D
// field (C13) and no second frame conversion exists here.
//
// Orbit parameters: offset = eye - target = distance * (cos(el) sin(az), sin(el), cos(el) cos(az)); az 0 puts the camera
// on the audience side (world +Z) looking away from the audience, el up from the horizon.
//
// Pure and node-importable: no DOM, no three.js; relative runtime imports carry the .ts suffix.
import type { Poi } from '../../../shared/robot3d.ts';
import { pickFileTag, stampFileTag, type FileTag } from '../../../shared/fileTag.ts';
import { directionFromYawPitch, mat4FromYawPitchRoll, mat4TransformDirection, poiDirection, poiMatrix } from '../../../shared/robot3dFrames.ts';
import {
  fieldWorldBounds, frameDirToWorld, frameToWorld, pedroToWorld, poseMatrix, poseToWorld, transformDirection, transformPoint,
  worldToFrame, worldToIn, inToWorld, type FieldFrame, type ScenePose, type Vec3,
} from './sceneFrame.ts';

export type { FieldFrame, ScenePose, Vec3 };

// ---------------------------------------------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------------------------------------------

export type ViewKind = 'orbitField' | 'orbitRobot' | 'top' | 'driverStation' | 'follow' | 'fixedCamera';

export const VIEW_KINDS: readonly ViewKind[] = ['orbitField', 'orbitRobot', 'top', 'driverStation', 'follow', 'fixedCamera'];

export interface ViewPreset {
  id: ViewKind;
  /** Picker label. */
  label: string;
  /** One sentence for the picker's tooltip and the screen-reader description. */
  title: string;
  /** Needs a robot pose. */
  needsRobot: boolean;
}

export const VIEW_PRESETS: readonly ViewPreset[] = [
  {
    id: 'orbitField',
    label: 'Orbit field',
    title: 'Circle the field: drag to turn, right-drag to pan, and scroll to zoom.',
    needsRobot: false,
  },
  { id: 'orbitRobot', label: 'Orbit robot', title: 'Circle the robot as it drives.', needsRobot: true },
  { id: 'top', label: 'Top', title: 'Look straight down, with the red alliance wall on the left.', needsRobot: false },
  { id: 'driverStation', label: 'Alliance station', title: 'See the field from where a drive team stands.', needsRobot: false },
  { id: 'follow', label: 'Follow', title: 'Ride behind the robot and turn with it.', needsRobot: true },
  { id: 'fixedCamera', label: 'Robot camera', title: 'See what a camera on the robot sees.', needsRobot: true },
];

/** The preset for a view. */
export function viewPreset(kind: ViewKind): ViewPreset {
  return VIEW_PRESETS.find((p) => p.id === kind) ?? VIEW_PRESETS[0];
}

export function isViewKind(v: unknown): v is ViewKind {
  return typeof v === 'string' && (VIEW_KINDS as readonly string[]).includes(v);
}

export const VIEW_MESSAGES = {
  needsRobot: 'This view needs a robot pose. Connect to the robot or play a recording.',
  needsCamera: 'This view needs a camera point on the robot. Add one in the robot model.',
} as const;

export type ViewAvailability = { ok: true } | { ok: false; reason: keyof typeof VIEW_MESSAGES; message: string };

/** Whether a view can show now, and why not in words. */
export function viewAvailability(kind: ViewKind, has: { robot: boolean; camera: boolean; override?: boolean }): ViewAvailability {
  if (kind === 'fixedCamera') {
    if (has.override) return { ok: true };
    if (!has.robot) return { ok: false, reason: 'needsRobot', message: VIEW_MESSAGES.needsRobot };
    if (!has.camera) return { ok: false, reason: 'needsCamera', message: VIEW_MESSAGES.needsCamera };
    return { ok: true };
  }
  if (viewPreset(kind).needsRobot && !has.robot) return { ok: false, reason: 'needsRobot', message: VIEW_MESSAGES.needsRobot };
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------------------------
// Camera poses and limits
// ---------------------------------------------------------------------------------------------------------------

/** A camera in the world: where it is, what it looks at, which way is up, and the vertical field of view. */
export interface CameraPose {
  eye: Vec3;
  target: Vec3;
  up: Vec3;
  /** Vertical field of view, degrees (three's PerspectiveCamera.fov). */
  fovDeg: number;
}

export const WORLD_UP: Vec3 = [0, 1, 0];

/** Set FOV range (degrees, vertical). */
export const FOV_MIN_DEG = 10;
export const FOV_MAX_DEG = 120;
export const DEFAULT_FOV_DEG = 50;

export function clampFov(deg: number): number {
  if (!Number.isFinite(deg)) return DEFAULT_FOV_DEG;
  return Math.min(FOV_MAX_DEG, Math.max(FOV_MIN_DEG, deg));
}

/** Orbit distance range (meters). */
export const DISTANCE_MIN = 0.25;
export const DISTANCE_MAX = 25;
/** Orbit elevation range (radians); Top sits at the top of it (exactly 90 degrees would leave no screen up). */
export const ELEVATION_MIN = (-60 * Math.PI) / 180;
export const ELEVATION_MAX = (89.9 * Math.PI) / 180;
/** How far past the field edge an orbit target may wander (meters), and its height range. */
export const TARGET_MARGIN = 3;
export const TARGET_Y_MIN = -0.5;
export const TARGET_Y_MAX = 5;

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function vAdd(a: readonly number[], b: readonly number[]): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
export function vSub(a: readonly number[], b: readonly number[]): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function vScale(a: readonly number[], s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}
export function vDot(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function vLength(a: readonly number[]): number {
  return Math.hypot(a[0], a[1], a[2]);
}
export function vUnit(a: readonly number[], fallback: Vec3 = [0, 0, -1]): Vec3 {
  const l = vLength(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [...fallback];
}

/** `up` made perpendicular to `forward` (both unit); world up, then world -Z, when they are parallel. */
export function orthoUp(forward: readonly number[], up: readonly number[]): Vec3 {
  const f = vUnit(forward);
  for (const u of [up, WORLD_UP, [0, 0, -1]]) {
    const v = vSub(u, vScale(f, vDot(u, f)));
    if (vLength(v) > 1e-6) return vUnit(v);
  }
  return [0, 1, 0];
}

// ---------------------------------------------------------------------------------------------------------------
// Orbit
// ---------------------------------------------------------------------------------------------------------------

export interface Orbit {
  target: Vec3;
  /** Meters. */
  distance: number;
  /** Radians; 0 = the camera on the audience side (world +Z). */
  azimuth: number;
  /** Radians up from the horizon. */
  elevation: number;
}

/** The unit offset from target to eye for an azimuth and elevation. */
export function orbitDirection(azimuth: number, elevation: number): Vec3 {
  const c = Math.cos(elevation);
  return [c * Math.sin(azimuth) + 0, Math.sin(elevation) + 0, c * Math.cos(azimuth) + 0];
}

export function orbitEye(o: Orbit): Vec3 {
  return vAdd(o.target, vScale(orbitDirection(o.azimuth, o.elevation), o.distance));
}

/** The orbit that puts the camera at `eye` looking at `target`. */
export function orbitFromEye(eye: readonly number[], target: readonly number[]): Orbit {
  const d = vSub(eye, target);
  const distance = Math.max(vLength(d), 1e-6);
  return {
    target: [target[0], target[1], target[2]],
    distance,
    azimuth: Math.atan2(d[0], d[2]),
    elevation: Math.asin(clamp(d[1] / distance, -1, 1)),
  };
}

/** The orbit with its numbers inside the limits for a field of side S (inches). */
export function clampOrbit(o: Orbit, S: number): Orbit {
  const h = fieldWorldBounds(S).halfSize + TARGET_MARGIN;
  return {
    target: [clamp(o.target[0], -h, h), clamp(o.target[1], TARGET_Y_MIN, TARGET_Y_MAX), clamp(o.target[2], -h, h)],
    distance: clamp(o.distance, DISTANCE_MIN, DISTANCE_MAX),
    azimuth: wrapAngle(o.azimuth),
    elevation: clamp(o.elevation, ELEVATION_MIN, ELEVATION_MAX),
  };
}

function wrapAngle(a: number): number {
  const t = Math.PI * 2;
  let r = ((a % t) + t) % t;
  if (r > Math.PI) r -= t;
  return r + 0;
}

export function orbitPose(o: Orbit, fovDeg: number): CameraPose {
  return { eye: orbitEye(o), target: [...o.target], up: [...WORLD_UP], fovDeg };
}

/** The opening Orbit field view: from behind the audience wall, a little to the red side. */
export const DEFAULT_ORBIT = { azimuthDeg: -8, elevationDeg: 30, fieldWidths: 1.45 } as const;

/** The opening (and reset) Orbit field view for a field of side S inches. */
export function defaultOrbit(S: number): Orbit {
  return {
    target: [0, 0, 0],
    distance: inToWorld(S) * DEFAULT_ORBIT.fieldWidths,
    azimuth: DEFAULT_ORBIT.azimuthDeg * DEG,
    elevation: DEFAULT_ORBIT.elevationDeg * DEG,
  };
}

/** World meters per screen pixel at the orbit target, for a view `heightPx` tall. */
export function worldPerPixel(distance: number, fovDeg: number, heightPx: number): number {
  return (2 * distance * Math.tan((fovDeg * DEG) / 2)) / Math.max(1, heightPx);
}

/** The camera's right and forward directions in the ground plane (unit), for an azimuth. */
export function groundAxes(azimuth: number): { right: Vec3; forward: Vec3 } {
  return {
    right: [Math.cos(azimuth) + 0, 0, -Math.sin(azimuth) + 0],
    forward: [-Math.sin(azimuth) + 0, 0, -Math.cos(azimuth) + 0],
  };
}

/** Drag to turn: the camera circles the target (`dx`, `dy` in radians; a drag down raises the camera). */
export function orbitRotate(o: Orbit, dAz: number, dEl: number): Orbit {
  // A drag never takes the camera below the target's horizon, but a view that is already there (from looking up) stays.
  const lo = dEl < 0 ? Math.min(o.elevation, 1 * DEG) : ELEVATION_MIN;
  return { ...o, azimuth: wrapAngle(o.azimuth + dAz), elevation: clamp(o.elevation + dEl, lo, ELEVATION_MAX) };
}

/** Look around: the camera turns in place (the target moves around the eye). */
export function orbitLook(o: Orbit, dAz: number, dEl: number): Orbit {
  const eye = orbitEye(o);
  const azimuth = wrapAngle(o.azimuth + dAz);
  const elevation = clamp(o.elevation + dEl, ELEVATION_MIN, ELEVATION_MAX);
  return { ...o, azimuth, elevation, target: vSub(eye, vScale(orbitDirection(azimuth, elevation), o.distance)) };
}

/** Pan by screen pixels: the target slides in the ground plane so the field follows the pointer. */
export function orbitPan(o: Orbit, dxPx: number, dyPx: number, fovDeg: number, heightPx: number): Orbit {
  const k = worldPerPixel(o.distance, fovDeg, heightPx);
  const { right, forward } = groundAxes(o.azimuth);
  return { ...o, target: vAdd(o.target, vAdd(vScale(right, -dxPx * k), vScale(forward, dyPx * k))) };
}

/** Move the target and eye together: `fwd` and `side` in the ground plane, `rise` straight up (meters). */
export function orbitMove(o: Orbit, fwd: number, side: number, rise: number): Orbit {
  const { right, forward } = groundAxes(o.azimuth);
  return { ...o, target: vAdd(o.target, vAdd(vAdd(vScale(forward, fwd), vScale(right, side)), [0, rise, 0])) };
}

/** Zoom by a factor (more than 1 moves away). */
export function orbitZoom(o: Orbit, factor: number): Orbit {
  if (!Number.isFinite(factor) || factor <= 0) return o;
  return { ...o, distance: clamp(o.distance * factor, DISTANCE_MIN, DISTANCE_MAX) };
}

/** The zoom factor for a wheel event's deltaY (pixels; deltaMode 1 = lines, 2 = pages). */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(clamp(px, -400, 400) * 0.0015);
}

// ---------------------------------------------------------------------------------------------------------------
// Top
// ---------------------------------------------------------------------------------------------------------------

/** Room around the field in the Top view (a fraction of the half field). */
export const TOP_MARGIN = 0.08;

/** The Top view as an orbit: the whole field in view (for the view's aspect), the red alliance wall on the left. */
export function topOrbit(S: number, fovDeg: number, aspect = 1): Orbit {
  const h = fieldWorldBounds(S).halfSize * (1 + TOP_MARGIN);
  const t = Math.tan((clampFov(fovDeg) * DEG) / 2);
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const distance = Math.max(h / t, h / (t * a));
  return { target: [0, 0, 0], distance: clamp(distance, DISTANCE_MIN, DISTANCE_MAX), azimuth: 0, elevation: ELEVATION_MAX };
}

// ---------------------------------------------------------------------------------------------------------------
// Alliance stations (driver stations)
// ---------------------------------------------------------------------------------------------------------------

export type Alliance = 'red' | 'blue';
export type StationNumber = 1 | 2;
export const STATION_NUMBERS: readonly StationNumber[] = [1, 2];

export interface DriverStationChoice {
  /** 'auto' takes the alliance the page gives (the Auto Builder project's). */
  alliance: Alliance | 'auto';
  station: StationNumber;
}

export const DEFAULT_STATION: DriverStationChoice = { alliance: 'auto', station: 1 };

export const STATION_LABEL: Readonly<Record<StationNumber, string>> = {
  1: 'Station 1 (audience end)',
  2: 'Station 2 (far end)',
};

export const ALLIANCE_CHOICE_LABEL: Readonly<Record<Alliance | 'auto', string>> = {
  auto: 'Auto (from the alliance)',
  red: 'Red alliance',
  blue: 'Blue alliance',
};

/** A driver's eye: this far behind the alliance wall (in). */
export const STATION_BACK_IN = 30;
/** Station 1 sits this far from the wall's middle toward the audience, station 2 as far away from it (in). */
export const STATION_SIDE_IN = 24;
/** Eye height above the tile top (in): a standing driver. */
export const STATION_EYE_IN = 66;

export function resolveStation(choice: DriverStationChoice, autoAlliance: Alliance = 'red'): { alliance: Alliance; station: StationNumber } {
  return { alliance: choice.alliance === 'auto' ? autoAlliance : choice.alliance, station: choice.station };
}

/**
 * The driver's eye in Pedro inches (z up). The red alliance wall is Pedro x = 0 and the blue one x = S
 * (`field/routePlan.ts`); Pedro +y runs away from the audience.
 */
function stationEyePedro(S: number, alliance: Alliance, station: StationNumber): Vec3 {
  const x = alliance === 'red' ? -STATION_BACK_IN : S + STATION_BACK_IN;
  const y = S / 2 + (station === 1 ? -STATION_SIDE_IN : STATION_SIDE_IN);
  return [x, y, STATION_EYE_IN];
}

/** The driver's eye in the world (meters). */
export function driverStationEyeWorld(S: number, alliance: Alliance, station: StationNumber): Vec3 {
  return pedroToWorld(S, stationEyePedro(S, alliance, station));
}

/** The driver's eye in `frame` inches (z up), read back from the world through sceneFrame. */
export function driverStationEye(frame: FieldFrame | undefined, S: number, alliance: Alliance, station: StationNumber): Vec3 {
  return worldToFrame(frame, S, driverStationEyeWorld(S, alliance, station));
}

/** The Alliance station view: the eye looking at the middle of the field on the tile top. */
export function driverStationPose(S: number, choice: DriverStationChoice, autoAlliance: Alliance, fovDeg: number): CameraPose {
  const { alliance, station } = resolveStation(choice, autoAlliance);
  return { eye: driverStationEyeWorld(S, alliance, station), target: pedroToWorld(S, [S / 2, S / 2, 0]), up: [...WORLD_UP], fovDeg };
}

// ---------------------------------------------------------------------------------------------------------------
// Robot views
// ---------------------------------------------------------------------------------------------------------------

/** A robot pose and the frame its numbers are in. */
export interface RobotPoseInput {
  pose: ScenePose;
  frame: FieldFrame;
}

/** Orbit robot looks at this height on the robot (in). */
export const ORBIT_ROBOT_TARGET_Z_IN = 6;
export const DEFAULT_ORBIT_ROBOT = { distance: 1.6, azimuthDeg: -20, elevationDeg: 30 } as const;

export function defaultOrbitRobot(): Omit<Orbit, 'target'> {
  return {
    distance: DEFAULT_ORBIT_ROBOT.distance,
    azimuth: DEFAULT_ORBIT_ROBOT.azimuthDeg * DEG,
    elevation: DEFAULT_ORBIT_ROBOT.elevationDeg * DEG,
  };
}

/** Orbit robot: the orbit centered on the robot (it moves with the robot, it does not turn with it). */
export function orbitRobotPose(S: number, robot: RobotPoseInput, o: Omit<Orbit, 'target'>, fovDeg: number): CameraPose {
  const target = poseToWorld(robot.frame, S, { ...robot.pose, z: ORBIT_ROBOT_TARGET_Z_IN }).position;
  return orbitPose({ ...o, target }, fovDeg);
}

/** Follow looks at this point in the robot frame (in; ahead of the pose point, a little up). */
export const FOLLOW_TARGET_IN: Vec3 = [12, 0, 6];
/** Follow's orbit is in the robot frame: azimuth 0 = straight behind, positive toward the robot's right (the camera
 *  circles to its own right, as in Orbit robot). */
export const DEFAULT_FOLLOW = { distance: 1.5, azimuthDeg: 0, elevationDeg: 20 } as const;

export function defaultFollow(): Omit<Orbit, 'target'> {
  return { distance: DEFAULT_FOLLOW.distance, azimuth: DEFAULT_FOLLOW.azimuthDeg * DEG, elevation: DEFAULT_FOLLOW.elevationDeg * DEG };
}

/** Follow (chase): behind the robot, turning with it. */
export function followPose(S: number, robot: RobotPoseInput, o: Omit<Orbit, 'target'>, fovDeg: number): CameraPose {
  const m = poseMatrix(robot.frame, S, robot.pose);
  const d = worldToIn(o.distance);
  const c = Math.cos(o.elevation);
  // Robot frame: +X forward, +Y left, +Z up; behind = -X.
  const eyeRobot = vAdd(FOLLOW_TARGET_IN, [-d * c * Math.cos(o.azimuth), -d * c * Math.sin(o.azimuth), d * Math.sin(o.elevation)]);
  return { eye: transformPoint(m, eyeRobot), target: transformPoint(m, FOLLOW_TARGET_IN), up: [...WORLD_UP], fovDeg };
}

/** A camera pose given on the field (a turret camera publishes where it points): `frame` inches and degrees. */
export interface CameraOverridePose {
  x: number;
  y: number;
  z: number;
  /** Heading in the frame (counter-clockwise, 0 = the frame's +x). */
  yawDeg: number;
  /** Up positive. */
  pitchDeg: number;
  rollDeg?: number;
}

export interface CameraOverrideInput {
  pose: CameraOverridePose;
  frame: FieldFrame;
}

/** The camera POI to use: the one with `id`, else the first camera POI. */
export function pickCameraPoi(pois: readonly Poi[] | null | undefined, id?: string | null): Poi | null {
  if (!pois?.length) return null;
  const cams = pois.filter((p) => p.type === 'camera');
  return (id ? cams.find((p) => p.id === id) : undefined) ?? cams[0] ?? null;
}

/** How far ahead of a fixed camera its look-at point sits (meters; only the direction matters). */
const FIXED_LOOK_M = 1;

/**
 * Robot camera: the POI's eye and direction on the robot at its pose, or the field-relative override when given (it wins).
 * The field of view is the POI's vertical FOV when it has one, else `fovDeg`. null when neither source is there.
 */
export function fixedCameraPose(
  S: number,
  input: { robot?: RobotPoseInput | null; poi?: Poi | null; override?: CameraOverrideInput | null },
  fovDeg: number,
): CameraPose | null {
  const fov = input.poi?.camera && Number.isFinite(input.poi.camera.vfovDeg) ? clampFov(input.poi.camera.vfovDeg) : fovDeg;
  const ov = input.override;
  if (ov) {
    const p = ov.pose;
    const eye = frameToWorld(ov.frame, S, [p.x, p.y, p.z]);
    const fwd = vUnit(frameDirToWorld(ov.frame, directionFromYawPitch(p.yawDeg, p.pitchDeg), 1));
    const upFrame = mat4TransformDirection(mat4FromYawPitchRoll(p.yawDeg, p.pitchDeg, p.rollDeg ?? 0), [0, 0, 1]);
    const up = orthoUp(fwd, frameDirToWorld(ov.frame, upFrame, 1));
    return { eye, target: vAdd(eye, vScale(fwd, FIXED_LOOK_M)), up, fovDeg: fov };
  }
  const { robot, poi } = input;
  if (!robot || !poi) return null;
  const m = poseMatrix(robot.frame, S, robot.pose);
  const eye = transformPoint(m, [poi.xIn, poi.yIn, poi.zIn]);
  const fwd = vUnit(transformDirection(m, poiDirection(poi)));
  const up = orthoUp(fwd, transformDirection(m, mat4TransformDirection(poiMatrix(poi), [0, 0, 1])));
  return { eye, target: vAdd(eye, vScale(fwd, FIXED_LOOK_M)), up, fovDeg: fov };
}

/**
 * The orbit to continue from when a manual move leaves a fixed view: the same eye, looking where the camera looks,
 * around the point where its line of sight meets the tile top (or 3 m ahead when it does not, or meets it far away).
 */
export function orbitFromPose(p: CameraPose, S: number): Orbit {
  const f = vUnit(vSub(p.target, p.eye));
  let dist = 3;
  if (f[1] < -1e-3) {
    const t = -p.eye[1] / f[1];
    if (t > 0 && t < DISTANCE_MAX) dist = t;
  }
  const o = orbitFromEye(p.eye, vAdd(p.eye, vScale(f, Math.max(dist, DISTANCE_MIN))));
  return clampOrbit(o, S);
}

// ---------------------------------------------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------------------------------------------

export type CameraKey = 'forward' | 'back' | 'left' | 'right' | 'down' | 'up' | 'lookUp' | 'lookDown' | 'lookLeft' | 'lookRight';

/** Physical key positions (KeyboardEvent.code), so the letters sit in the same place on any keyboard layout. */
const KEY_CODES: Readonly<Record<string, CameraKey>> = {
  KeyW: 'forward',
  KeyS: 'back',
  KeyA: 'left',
  KeyD: 'right',
  KeyQ: 'down',
  KeyE: 'up',
  KeyI: 'lookUp',
  KeyK: 'lookDown',
  KeyJ: 'lookLeft',
  KeyL: 'lookRight',
};

/** The parts of a KeyboardEvent `cameraKeyOf` reads. */
export interface KeyLike {
  code?: string;
  key?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
}

/**
 * The camera key a key press is, or null. Only the ten plain letters count: any press with Ctrl, Command, or Alt is the
 * app's (its shortcuts), and so is every other key (Esc stays the Drive Station's STOP, Tab moves the focus, digits switch
 * tabs, and ? opens the shortcut list). Shift is allowed: it moves faster.
 */
export function cameraKeyOf(e: KeyLike): CameraKey | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
  if (e.code && KEY_CODES[e.code]) return KEY_CODES[e.code];
  if (!e.code && typeof e.key === 'string' && e.key.length === 1) return KEY_CODES[`Key${e.key.toUpperCase()}`] ?? null;
  return null;
}

/** The keys as rows for a help list (keys, then what they do). */
export const CAMERA_KEY_ROWS: readonly { keys: string; what: string }[] = [
  { keys: 'Drag', what: 'Turn around the field, or around the robot' },
  { keys: 'Right-drag / Shift+drag', what: 'Pan across the field' },
  { keys: 'Scroll', what: 'Zoom in or out' },
  { keys: 'W / A / S / D', what: 'Move forward, left, back, or right (zoom and circle in the robot views)' },
  { keys: 'Q / E', what: 'Move down or up' },
  { keys: 'I / J / K / L', what: 'Look up, left, down, or right' },
  { keys: 'Shift', what: 'Hold to move faster' },
];

/**
 * Keys 1 to 6 (G47, Queen Bee input F15) pick a view from anywhere on the 3D Field page, the 3D view included (digits
 * are never camera keys), except while typing in a field: 1 the audience view (`reset`: the first Orbit field view,
 * from the audience side), 2 and 3 the red and blue Alliance station, 4 Top, 5 Follow, 6 Robot camera. The page
 * remembers the last one.
 */
export interface ViewPresetKey {
  key: string;
  view: 'reset' | Extract<ViewKind, 'driverStation' | 'top' | 'follow' | 'fixedCamera'>;
  /** The Alliance station's alliance (keys 2 and 3). */
  alliance?: Alliance;
  /** What the key shows, for the help. */
  label: string;
}

export const VIEW_PRESET_KEYS: readonly ViewPresetKey[] = [
  { key: '1', view: 'reset', label: 'Audience: the default view from the audience side' },
  { key: '2', view: 'driverStation', alliance: 'red', label: 'Red alliance station' },
  { key: '3', view: 'driverStation', alliance: 'blue', label: 'Blue alliance station' },
  { key: '4', view: 'top', label: 'Top' },
  { key: '5', view: 'follow', label: 'Follow' },
  { key: '6', view: 'fixedCamera', label: 'Robot camera' },
];

/** The view preset a key press picks: a plain 1 to 6 (top row or keypad; no modifier, not a repeat), else null. */
export function viewPresetKeyOf(e: KeyLike & { shiftKey?: boolean; repeat?: boolean }): ViewPresetKey | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing || e.repeat) return null;
  const digit = /^(Digit|Numpad)([1-6])$/.exec(e.code ?? '')?.[2] ?? (!e.code && e.key && /^[1-6]$/.test(e.key) ? e.key : null);
  return digit ? (VIEW_PRESET_KEYS.find((p) => p.key === digit) ?? null) : null;
}

/** Keyboard rates: move speed (meters a second per meter of orbit distance, with limits), turn rate, zoom rate. */
export const KEY_RATES = { movePerDistance: 0.8, moveMin: 0.5, moveMax: 6, lookRadPerSec: Math.PI / 2, zoomPerSec: 1.2, fast: 3 } as const;

/** The ten keys' effect on an orbit over `dt` seconds (Orbit field: move and look). */
export function keyMoveOrbit(o: Orbit, held: ReadonlySet<CameraKey>, dt: number, fast = false): Orbit {
  if (!held.size || !(dt > 0)) return o;
  const boost = fast ? KEY_RATES.fast : 1;
  const v = clamp(o.distance * KEY_RATES.movePerDistance, KEY_RATES.moveMin, KEY_RATES.moveMax) * boost * dt;
  const axis = (pos: CameraKey, neg: CameraKey) => (held.has(pos) ? 1 : 0) - (held.has(neg) ? 1 : 0);
  let out = orbitMove(o, axis('forward', 'back') * v, axis('right', 'left') * v, axis('up', 'down') * v);
  const r = KEY_RATES.lookRadPerSec * boost * dt;
  // Look left turns the view counter-clockwise seen from above (azimuth up); look up lowers the camera's elevation.
  const dAz = axis('lookLeft', 'lookRight') * r;
  const dEl = axis('lookDown', 'lookUp') * r;
  if (dAz || dEl) out = orbitLook(out, dAz, dEl);
  return out;
}

/** The ten keys in the robot views (Orbit robot, Follow): W and S zoom, A and D circle, Q and E lower and raise, and
 *  I, J, K, and L circle so the view turns the way the key looks (as in Orbit field: L turns the view right, I tilts it
 *  up). */
export function keyMoveRobotOrbit<T extends Omit<Orbit, 'target'>>(o: T, held: ReadonlySet<CameraKey>, dt: number, fast = false): T {
  if (!held.size || !(dt > 0)) return o;
  const boost = fast ? KEY_RATES.fast : 1;
  const axis = (pos: CameraKey, neg: CameraKey) => (held.has(pos) ? 1 : 0) - (held.has(neg) ? 1 : 0);
  const r = KEY_RATES.lookRadPerSec * boost * dt;
  const zoom = Math.exp(axis('back', 'forward') * KEY_RATES.zoomPerSec * boost * dt);
  // Look right swings the camera to its left around the robot, so the view turns right; look up lowers the camera.
  const dAz = (axis('right', 'left') + axis('lookLeft', 'lookRight')) * r;
  const dEl = (axis('up', 'down') + axis('lookDown', 'lookUp')) * r;
  return {
    ...o,
    distance: clamp(o.distance * zoom, DISTANCE_MIN, DISTANCE_MAX),
    azimuth: wrapAngle(o.azimuth + dAz),
    elevation: clamp(o.elevation + dEl, ELEVATION_MIN, ELEVATION_MAX),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------------------------------------------

/** How long a view change animates (ms); 0 under reduced motion. */
export const TRANSITION_MS = 450;

/** The length of a transition: none under prefers-reduced-motion, or when there is nothing to animate from. */
export function transitionMs(reducedMotion: boolean, hasFrom = true): number {
  return reducedMotion || !hasFrom ? 0 : TRANSITION_MS;
}

export function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function lerp3(a: readonly number[], b: readonly number[], t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** The pose `t` (0 to 1, already eased) of the way from `a` to `b`. */
export function lerpCameraPose(a: CameraPose, b: CameraPose, t: number): CameraPose {
  if (t >= 1) return clonePose(b);
  if (t <= 0) return clonePose(a);
  return {
    eye: lerp3(a.eye, b.eye, t),
    target: lerp3(a.target, b.target, t),
    up: vUnit(lerp3(a.up, b.up, t), [...b.up] as Vec3),
    fovDeg: a.fovDeg + (b.fovDeg - a.fovDeg) * t,
  };
}

export function clonePose(p: CameraPose): CameraPose {
  return { eye: [...p.eye], target: [...p.target], up: [...p.up], fovDeg: p.fovDeg };
}

/**
 * The camera `elapsedMs` into a transition of `durationMs` from `from` to `to` (which a robot view recomputes every
 * frame). A zero duration (reduced motion) is `to` at once. `done` says the transition is over.
 */
export function transitionAt(from: CameraPose, to: CameraPose, elapsedMs: number, durationMs: number): { pose: CameraPose; done: boolean } {
  if (!(durationMs > 0) || elapsedMs >= durationMs) return { pose: clonePose(to), done: true };
  return { pose: lerpCameraPose(from, to, easeInOutCubic(Math.max(0, elapsedMs) / durationMs)), done: false };
}

// ---------------------------------------------------------------------------------------------------------------
// Saved views
// ---------------------------------------------------------------------------------------------------------------

/** One saved view. Format major 1; a file from a newer major is refused. */
export const SAVED_VIEW_FORMAT = 'kinetic.view3d/1';
/** A list of saved views (what a page stores). */
export const SAVED_VIEWS_FORMAT = 'kinetic.views3d/1';
export const SAVED_VIEW_MAJOR = 1;
export const SAVED_VIEW_NAME_MAX = 40;
export const SAVED_VIEWS_MAX = 20;
/** Saved coordinates must lie within this many meters of the field center. */
export const SAVED_COORD_MAX = 100;

/**
 * A saved view. `eye` and `target` are the camera when it was saved (world meters, so the frame never matters); Orbit
 * field and Top come back from them, and every other view falls back to them when it cannot show. `orbit` holds the
 * robot views' offsets (Orbit robot: world; Follow: robot frame), `station` the Alliance station, `poiId` the Robot camera.
 */
export interface SavedView {
  format: typeof SAVED_VIEW_FORMAT;
  name: string;
  kind: ViewKind;
  /** The Set FOV (vertical degrees); a Robot camera still shows with its POI's own FOV when it has one. */
  fovDeg: number;
  eye: Vec3;
  target: Vec3;
  orbit?: { distance: number; azimuthDeg: number; elevationDeg: number };
  station?: DriverStationChoice;
  poiId?: string;
}

export type SavedViewParse = { ok: true; view: SavedView } | { ok: false; error: string };

/** A saved view, checked (the name trimmed and cut to the limit). */
export function makeSavedView(v: Omit<SavedView, 'format'>): SavedView {
  const out: SavedView = {
    format: SAVED_VIEW_FORMAT,
    name: v.name.trim().slice(0, SAVED_VIEW_NAME_MAX),
    kind: v.kind,
    fovDeg: clampFov(v.fovDeg),
    eye: [...v.eye],
    target: [...v.target],
  };
  if (v.orbit) out.orbit = { ...v.orbit };
  if (v.station) out.station = { ...v.station };
  if (v.poiId) out.poiId = v.poiId;
  return out;
}

export function savedViewToJson(v: SavedView): string {
  return JSON.stringify(v);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function formatMajor(v: unknown, base: string): number | null {
  if (typeof v !== 'string' || !v.startsWith(`${base}/`)) return null;
  const m = /^(\d+)(?:\.\d+)*$/.exec(v.slice(base.length + 1));
  return m ? Number(m[1]) : null;
}

function vec(v: unknown): Vec3 | null {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(finite)) return null;
  if (v.some((n) => Math.abs(n as number) > SAVED_COORD_MAX)) return null;
  return [v[0] as number, v[1] as number, v[2] as number];
}

/** A saved view from JSON text or a parsed value; refuses anything it cannot trust, with the reason in words. */
export function parseSavedView(raw: unknown): SavedViewParse {
  let o: unknown = raw;
  if (typeof raw === 'string') {
    try {
      o = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'The saved view is not valid JSON.' };
    }
  }
  if (!isObj(o)) return { ok: false, error: 'The saved view is not an object.' };
  const major = formatMajor(o.format, 'kinetic.view3d');
  if (major === null || major < SAVED_VIEW_MAJOR) return { ok: false, error: 'This is not a Kinetic saved view.' };
  if (major !== SAVED_VIEW_MAJOR) return { ok: false, error: 'This saved view comes from a newer Kinetic. Update Kinetic to open it.' };
  if (typeof o.name !== 'string' || !o.name.trim()) return { ok: false, error: 'The saved view has no name.' };
  if (o.name.trim().length > SAVED_VIEW_NAME_MAX) return { ok: false, error: `The saved view's name is longer than ${SAVED_VIEW_NAME_MAX} characters.` };
  if (!isViewKind(o.kind)) return { ok: false, error: 'The saved view names a view Kinetic does not know.' };
  if (!finite(o.fovDeg) || o.fovDeg < FOV_MIN_DEG || o.fovDeg > FOV_MAX_DEG) {
    return { ok: false, error: `The saved view's field of view is not between ${FOV_MIN_DEG} and ${FOV_MAX_DEG} degrees.` };
  }
  const eye = vec(o.eye);
  const target = vec(o.target);
  if (!eye || !target) return { ok: false, error: 'The saved view has a camera position that is not three numbers near the field.' };
  if (vLength(vSub(eye, target)) < 1e-3) return { ok: false, error: 'The saved view looks at the point it stands on.' };
  const view: SavedView = { format: SAVED_VIEW_FORMAT, name: o.name.trim(), kind: o.kind, fovDeg: o.fovDeg, eye, target };
  if (o.kind === 'orbitRobot' || o.kind === 'follow') {
    const ob = o.orbit;
    if (!isObj(ob) || !finite(ob.distance) || !finite(ob.azimuthDeg) || !finite(ob.elevationDeg)) {
      return { ok: false, error: 'The saved robot view has no distance and angles.' };
    }
    if (ob.distance < DISTANCE_MIN || ob.distance > DISTANCE_MAX || Math.abs(ob.elevationDeg) > 90 || Math.abs(ob.azimuthDeg) > 360) {
      return { ok: false, error: 'The saved robot view has a distance or an angle out of range.' };
    }
    view.orbit = { distance: ob.distance, azimuthDeg: ob.azimuthDeg, elevationDeg: ob.elevationDeg };
  }
  if (o.kind === 'driverStation') {
    const st = o.station;
    const okAlliance = isObj(st) && (st.alliance === 'auto' || st.alliance === 'red' || st.alliance === 'blue');
    if (!okAlliance || (st.station !== 1 && st.station !== 2)) return { ok: false, error: 'The saved alliance station view has no station.' };
    view.station = { alliance: st.alliance as DriverStationChoice['alliance'], station: st.station as StationNumber };
  }
  if (o.poiId !== undefined) {
    if (typeof o.poiId !== 'string' || o.poiId.length > 200) return { ok: false, error: 'The saved view names a camera point that is not text.' };
    if (o.kind === 'fixedCamera' && o.poiId) view.poiId = o.poiId;
  }
  return { ok: true, view };
}

export interface SavedViewList extends Partial<FileTag> {
  format: typeof SAVED_VIEWS_FORMAT;
  views: SavedView[];
}

/** The list a page stores; `tag`: its program and units tag (item 12 plan P19), written only when it is not FTC's. */
export function savedViewsToJson(views: readonly SavedView[], tag?: Partial<FileTag> | null): string {
  const list: SavedViewList = { format: SAVED_VIEWS_FORMAT, views: views.slice(0, SAVED_VIEWS_MAX).map((v) => makeSavedView(v)) };
  return JSON.stringify(stampFileTag(list, tag));
}

/**
 * A stored list: the views that parse (up to the limit, names unique: a later twin is dropped) and an error for each one
 * that does not. A list in another format, or from a newer major, gives no views and one error.
 */
export function parseSavedViews(raw: unknown): { views: SavedView[]; errors: string[]; tag?: Partial<FileTag> } {
  let o: unknown = raw;
  if (typeof raw === 'string') {
    try {
      o = JSON.parse(raw);
    } catch {
      return { views: [], errors: ['The saved views are not valid JSON.'] };
    }
  }
  if (!isObj(o) || !Array.isArray(o.views)) return { views: [], errors: ['These are not Kinetic saved views.'] };
  const major = formatMajor(o.format, 'kinetic.views3d');
  if (major === null || major < SAVED_VIEW_MAJOR) return { views: [], errors: ['These are not Kinetic saved views.'] };
  if (major !== SAVED_VIEW_MAJOR) return { views: [], errors: ['These saved views come from a newer Kinetic. Update Kinetic to open them.'] };
  const views: SavedView[] = [];
  const errors: string[] = [];
  const names = new Set<string>();
  for (const item of o.views) {
    const r = parseSavedView(item);
    if (!r.ok) {
      errors.push(r.error);
      continue;
    }
    const key = r.view.name.toLowerCase();
    if (names.has(key)) {
      errors.push(`Two saved views are named "${r.view.name}"; the second one was left out.`);
      continue;
    }
    if (views.length >= SAVED_VIEWS_MAX) {
      errors.push(`Only ${SAVED_VIEWS_MAX} saved views are kept; the rest were left out.`);
      break;
    }
    names.add(key);
    views.push(r.view);
  }
  const tag = pickFileTag(o);
  return Object.keys(tag).length ? { views, errors, tag } : { views, errors };
}

/** Degrees and radians for the saved orbit. */
export function savedOrbitOf(o: Omit<Orbit, 'target'>): NonNullable<SavedView['orbit']> {
  return { distance: o.distance, azimuthDeg: o.azimuth / DEG, elevationDeg: o.elevation / DEG };
}

export function orbitOfSaved(s: NonNullable<SavedView['orbit']>): Omit<Orbit, 'target'> {
  return {
    distance: clamp(s.distance, DISTANCE_MIN, DISTANCE_MAX),
    azimuth: wrapAngle(s.azimuthDeg * DEG),
    elevation: clamp(s.elevationDeg * DEG, ELEVATION_MIN, ELEVATION_MAX),
  };
}
