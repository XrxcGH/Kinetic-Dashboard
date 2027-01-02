// Articulated components of the robot model:
// parts of the model that turn about a pivot and axis, or slide along an axis, by a robot value
// (`Component` in shared/robot3d.ts), live or replayed.
//
// - Value: model value = topic value x scale + offset, in the component's units, then held inside `min` and `max` when
//   the file gives them (`componentModelValue`). "Reverse direction" is a negative scale (`componentReversed`,
//   `withReversed`). With no value yet (no topic, or no sample), a component stands at its zero, as the file drew it.
// - Speed topics: a component with `speed` reads a topic in units per second. Its value is the speed summed over time
//   (robot/history.ts `speedSumAt`), then scale, offset, and limits as above. It depends only on the samples up to the
//   time shown, so a pause, a seek, and any replay speed give the same pose. A speed counts until the next sample, only
//   while an OpMode runs, and not past a lost link or a removed topic. It has no target ghost.
// - Pose: `componentMatrix` turns a model value into a robot-frame matrix (inches, +X forward, +Y left, +Z up): a turn
//   about the axis through the pivot (right-hand: a positive angle turns counter-clockwise seen from the axis tip), or a
//   slide along the axis. `poseComponents` chains them: a component that rides on a parent moves with it (parent first,
//   then its own motion), so an arm on a turret turns with the turret. A parent that is missing or makes a loop is left
//   out (shared/robot3d.ts `componentParentLoop`), and the component rides on the robot.
// - Smooth live motion: an off-by-default setting that eases each component toward its newest live value
//   (`ComponentSmoother`, an exponential approach with a `SMOOTH_TIME_MS` time constant). It never runs in a replay,
//   which shows each recorded value as it is (sample and hold, as AdvantageScope does). It smooths components only, not
//   the robot pose (decided).
// - Apply: `ComponentRig` moves the model's nodes in the 3D view. A component moves the nodes named by its parts (a GLB
//   node per part, or the one node shared/cad/glbWrite.ts writes per component, found by its `kineticComponent` extra).
//   The nodes live in the GLB's own space (meters, under the model frame's alignment matrix), so the robot-frame motion
//   is carried into that space for each node. It reads and writes only `matrix.elements`, names, and `userData`, so it
//   works on three.js objects and on plain test objects alike.
// - At a limit: a component held at its `min` or `max` is tinted (`LIMIT_TINT`) in the 3D view, and the
//   panel says which limit in words, so the tint is never the only sign.
// - Target ghost: a component with an optional `targetTopic` (a key the file may carry; read with
//   `componentTargetTopic`) also draws a see-through copy of its parts at the target value, next to the measured one. The
//   target value goes through the same scale, offset, and limits as `topic`. It rides on the measured parents.
// - POIs on a component: `posedPoi(poi, components, read, tSec)` places a POI that
//   rides on a component (`Poi.component`) where that component holds it at a time, for the camera check and the Robot
//   camera view. In the 3D view, the rig publishes its poses on the model frame (`COMPONENT_POSES_KEY`) and moves the
//   scene's follower groups (`FOLLOWERS_KEY`, poiObjects.ts), so the points, rays, and view cones move with the parts.
// - The `cameraPose` role (robot-frame camera pose, `readCameraPose`) places a camera the robot reports itself; it
//   wins over the POI's own offsets (cameraControls.ts `cameraOverride`, the camera check).
// - The Parts list (`partRows`, PartsPanel.tsx): the parts that never move are grouped by color when the list renders,
//   so one switch shows or hides a whole color whatever the file holds; a NOSIMPLIFY part (kept as its own node by
//   shared/cad/glbWrite.ts, like a camera) and each moving part stay one row each.
//
// Pure and node-importable: no DOM, no three.js import (relative runtime imports carry .ts).
import { ANGLE_UNITS, componentParentLoop } from '../../../shared/robot3d.ts';
import type { AngleUnits, Component, ComponentUnits, LengthUnits, PartInfo, Poi, Vec3 } from '../../../shared/robot3d.ts';
import { roleMetaOf, topicsByRole, type TopicInfo } from '../../../shared/protocol.ts';
import {
  INCHES_PER, mat4FromYawPitchRoll, mat4Identity, mat4Invert, mat4Multiply, mat4RotationAxis, mat4TransformDirection, mat4TransformPoint, mat4Translation,
  normalize, vecLength, yawPitchFromDirection, yawPitchRollOf,
} from '../../../shared/robot3dFrames.ts';
import type { Mat4 } from '../../../shared/robot3dFrames.ts';
import { getSeries, latestTime, speedSumAt } from '../../robot/history.ts';

// ------------------------------------------------------------------------------------------------ values

/** Which limit holds the value now, or null. */
export type ComponentLimit = 'min' | 'max' | null;

export interface ComponentValue {
  /** The model value in the component's units (held inside its limits), or null with no topic value. */
  value: number | null;
  /** The limit that holds it, or null. */
  atLimit: ComponentLimit;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** True when "Reverse direction" is on: a negative scale. */
export function componentReversed(c: Pick<Component, 'scale'>): boolean {
  return c.scale < 0;
}

/** The component with "Reverse direction" set (the sign of its scale; a scale of 0 stays 0). */
export function withReversed<T extends Pick<Component, 'scale'>>(c: T, reversed: boolean): T {
  if (componentReversed(c) === reversed || c.scale === 0) return c;
  return { ...c, scale: -c.scale };
}

/** Holds a model value inside the component's limits. */
export function clampComponentValue(c: Pick<Component, 'min' | 'max'>, value: number): ComponentValue {
  if (finite(c.min) && value < c.min) return { value: c.min, atLimit: 'min' };
  if (finite(c.max) && value > c.max) return { value: c.max, atLimit: 'max' };
  return { value, atLimit: null };
}

/** The model value for a topic value: value x scale + offset, held inside the limits (null with no number). */
export function componentModelValue(c: Pick<Component, 'scale' | 'offset' | 'min' | 'max'>, topicValue: unknown): ComponentValue {
  if (!finite(topicValue)) return { value: null, atLimit: null };
  return clampComponentValue(c, topicValue * c.scale + c.offset);
}

/**
 * What a component's scale and offset apply to, at `tSec` (undefined = now): the topic's value, or for a speed topic the
 * speed summed up to then ("now" is the robot time of the newest sample, so a silent robot's parts stand still).
 */
export function componentInput(c: Pick<Component, 'topic' | 'speed'>, read: TopicReader, tSec?: number): unknown {
  if (!c.topic) return undefined;
  return c.speed ? speedSumAt(getSeries(c.topic), tSec ?? latestTime()) : read(c.topic, tSec);
}

/** A turning speed component's value as the panel reads it: within half a turn of zero, unless it has a limit. */
export function wrappedValue(c: Pick<Component, 'kind' | 'units' | 'speed' | 'min' | 'max'>, value: number): number {
  if (!c.speed || c.kind !== 'rotate' || c.min !== undefined || c.max !== undefined) return value;
  const half = c.units === 'rad' ? Math.PI : 180;
  return value - 2 * half * Math.round(value / (2 * half));
}

function isAngle(units: ComponentUnits): units is AngleUnits {
  return (ANGLE_UNITS as readonly string[]).includes(units);
}

/** A model value in radians (`rotate`) or inches (`slide`). Units that do not fit the kind read as degrees or inches. */
export function componentAmount(c: Pick<Component, 'kind' | 'units'>, value: number): number {
  if (c.kind === 'rotate') return c.units === 'rad' ? value : (value * Math.PI) / 180;
  return isAngle(c.units) ? value : value * INCHES_PER[c.units as LengthUnits];
}

/** The unit word for a component's value (the panel's readout). */
export function componentUnitText(units: ComponentUnits): string {
  return units === 'deg' ? '°' : ` ${units}`;
}

// ------------------------------------------------------------------------------------------------ pose

/**
 * The robot-frame matrix of one component at a model value (its own motion only): a turn about the axis through the
 * pivot, or a slide along the axis. The identity for a zero-length axis (the parser never lets one through).
 */
export function componentMatrix(c: Pick<Component, 'kind' | 'units' | 'pivotIn' | 'axis'>, value: number): Mat4 {
  if (!(vecLength(c.axis) > 0) || !finite(value)) return mat4Identity();
  const amount = componentAmount(c, value);
  if (c.kind === 'slide') {
    const [x, y, z] = normalize(c.axis);
    return mat4Translation(x * amount, y * amount, z * amount);
  }
  const [px, py, pz] = c.pivotIn;
  return mat4Multiply(mat4Translation(px, py, pz), mat4Multiply(mat4RotationAxis(c.axis, amount), mat4Translation(-px, -py, -pz)));
}

/** The parent each component rides on, by name: null for the robot, or when its parent is missing or makes a loop. */
export function effectiveParents(components: readonly Pick<Component, 'name' | 'parent'>[]): Map<string, string | null> {
  const names = new Set(components.map((c) => c.name));
  const out = new Map<string, string | null>();
  for (const c of components) {
    if (out.has(c.name)) continue;
    const p = c.parent;
    out.set(c.name, p !== undefined && p !== c.name && names.has(p) && !componentParentLoop(components, c.name) ? p : null);
  }
  return out;
}

/** The components with every parent before its children (file order otherwise). A repeated name keeps the first. */
export function componentOrder<T extends Pick<Component, 'name' | 'parent'>>(components: readonly T[]): T[] {
  const parents = effectiveParents(components);
  const byName = new Map<string, T>();
  for (const c of components) if (!byName.has(c.name)) byName.set(c.name, c);
  const out: T[] = [];
  const done = new Set<string>();
  const visit = (c: T) => {
    if (done.has(c.name)) return;
    done.add(c.name);
    const p = parents.get(c.name);
    const parent = p ? byName.get(p) : undefined;
    if (parent) visit(parent);
    out.push(c);
  };
  for (const c of byName.values()) visit(c);
  return out;
}

/** The components `name` may ride on: every other component that does not ride on it (no loop), in file order. */
export function parentChoices(components: readonly Pick<Component, 'name' | 'parent'>[], name: string): string[] {
  return components.filter((c) => c.name !== name && !componentParentLoop(components, name, c.name)).map((c) => c.name);
}

/** The names of the components that ride on `name`, directly or through others. */
export function componentDescendants(components: readonly Pick<Component, 'name' | 'parent'>[], name: string): string[] {
  const parents = effectiveParents(components);
  const out: string[] = [];
  for (const c of components) {
    for (let p = parents.get(c.name); p; p = parents.get(p)) {
      if (p === name) {
        out.push(c.name);
        break;
      }
    }
  }
  return out;
}

/** What `poseComponents` works out once per list: the parent of each component and the order to pose them in. */
export interface ComponentPlan<T extends Pick<Component, 'name' | 'parent'>> {
  parents: Map<string, string | null>;
  order: T[];
}

/** The plan for a list. Keep it while the list is the same object (the stores replace a list, never change it). */
export function componentPlan<T extends Pick<Component, 'name' | 'parent'>>(components: readonly T[]): ComponentPlan<T> {
  return { parents: effectiveParents(components), order: componentOrder(components) };
}

export interface ComponentPose extends ComponentValue {
  name: string;
  /** Its own motion (robot frame). */
  local: Mat4;
  /** Its motion with its parents' (robot frame): what moves its parts. */
  matrix: Mat4;
}

/**
 * Every component's pose, parents first. `valueOf` gives each component's model value (already held inside its limits,
 * see `componentModelValue`), or null to stand at its zero. `plan` is the list's `componentPlan`, kept by a caller that
 * poses the same list on every frame.
 */
export function poseComponents<T extends Component>(
  components: readonly T[],
  valueOf: (c: T) => ComponentValue | number | null,
  plan: ComponentPlan<T> = componentPlan(components),
): Map<string, ComponentPose> {
  const { parents, order } = plan;
  const out = new Map<string, ComponentPose>();
  for (const c of order) {
    const raw = valueOf(c);
    const v: ComponentValue = raw === null || typeof raw === 'number' ? { value: finite(raw) ? raw : null, atLimit: null } : raw;
    const local = v.value === null ? mat4Identity() : componentMatrix(c, v.value);
    const p = parents.get(c.name);
    const parent = p ? out.get(p) : undefined;
    out.set(c.name, { name: c.name, value: v.value, atLimit: v.atLimit, local, matrix: parent ? mat4Multiply(parent.matrix, local) : local });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ robot values

/** The robot's topics and values now (live or replayed), as the 3D view reads them. */
export interface RobotValues {
  topics: Record<string, TopicInfo>;
  values: Record<string, unknown>;
}

let valuesReader: (() => RobotValues | null) | null = null;

/**
 * Where the 3D view's moving parts read robot values outside React (the target ghost, the `cameraPose` role in the
 * Robot camera view): the page sets the robot store's reader once; node tests pass values directly instead.
 */
export function setRobotValuesReader(read: (() => RobotValues | null) | null): void {
  valuesReader = read;
}

/** The robot values now, or null when no reader is set (or it fails). */
export function robotValuesNow(): RobotValues | null {
  try {
    return valuesReader?.() ?? null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------------------------------ target ghost

/**
 * A component's target topic: the optional `targetTopic` key of the file (text; empty or absent = none). It is kept by
 * `parseRobot3d` with the other keys it does not list.
 */
export function componentTargetTopic(c: Pick<Component, 'name' | 'speed'> & { targetTopic?: unknown }): string {
  return !c.speed && typeof c.targetTopic === 'string' ? c.targetTopic.trim() : '';
}

/** How far a target must be from the measured value for its ghost to show (radians for a turn, inches for a slide). */
export const GHOST_MIN_RAD = 0.005;
export const GHOST_MIN_IN = 0.05;

/**
 * The robot-frame matrix of a component's parts at its target value, riding on its measured parents, or null with no
 * target value, or when the target is about where the parts are (the ghost would only hide inside them).
 */
export function targetMatrix(
  c: Component,
  targetValue: unknown,
  measured: Pick<ComponentPose, 'value'> | undefined,
  parentMatrix: Mat4 | null,
): Mat4 | null {
  const t = componentModelValue(c, targetValue);
  if (t.value === null) return null;
  const now = measured?.value ?? 0;
  const gap = Math.abs(componentAmount(c, t.value) - componentAmount(c, now));
  if (gap < (c.kind === 'rotate' ? GHOST_MIN_RAD : GHOST_MIN_IN)) return null;
  const local = componentMatrix(c, t.value);
  return parentMatrix ? mat4Multiply(parentMatrix, local) : local;
}

// ------------------------------------------------------------------------------------------------ the cameraPose role

/** A camera's pose relative to the robot, in the robot3d.ts POI axes (inches; degrees). */
export interface RobotCameraPose {
  xIn: number;
  yIn: number;
  zIn: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
}

/**
 * The value of a `cameraPose` topic (the camera's pose relative to the robot, robot frame): `[x, y, z, yaw,
 * pitch]` or `[x, y, z, yaw, pitch, roll]`, inches and degrees on the POI axes (+X forward, +Y left, +Z up from the
 * floor; yaw left positive, pitch up positive), or an object with the POI's keys (`xIn` ... `rollDeg`). Null for anything
 * else, or for a value that is not a finite number.
 */
export function readCameraPose(v: unknown): RobotCameraPose | null {
  let a: unknown[] | null = null;
  if (Array.isArray(v) || ArrayBuffer.isView(v)) a = Array.from(v as ArrayLike<unknown>);
  else if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    a = [o.xIn, o.yIn, o.zIn, o.yawDeg, o.pitchDeg, o.rollDeg ?? 0];
  }
  if (!a || a.length < 5 || a.length > 6) return null;
  const n = a.map((x) => (typeof x === 'number' ? x : NaN));
  if (!n.every(Number.isFinite)) return null;
  return { xIn: n[0], yIn: n[1], zIn: n[2], yawDeg: n[3], pitchDeg: n[4], rollDeg: n[5] ?? 0 };
}

/**
 * The `cameraPose` topic for a camera POI: the one whose group is named like the POI (any case), else the only one the
 * robot publishes when it names no group (a group named after another camera never moves this one). Undefined when
 * there is none.
 */
export function cameraPoseTopic(topics: Record<string, TopicInfo>, poiName = ''): string | undefined {
  const all = topicsByRole(topics, 'cameraPose');
  const groupOf = (n: string) => String(roleMetaOf(topics[n]).group ?? '').trim().toLowerCase();
  const want = poiName.trim().toLowerCase();
  const named = want ? all.find((n) => groupOf(n) === want) : undefined;
  if (named) return named;
  return all.length === 1 && !groupOf(all[0]) ? all[0] : undefined;
}

/** The camera pose the robot reports now for a camera POI (by `cameraPoseTopic`), or null. */
export function reportedCameraPose(rv: RobotValues | null, poiName = ''): RobotCameraPose | null {
  if (!rv) return null;
  const topic = cameraPoseTopic(rv.topics, poiName);
  return topic ? readCameraPose(rv.values[topic]) : null;
}

// ------------------------------------------------------------------------------------------------ POIs on a component

type PoiPlace = Pick<Poi, 'xIn' | 'yIn' | 'zIn' | 'yawDeg' | 'pitchDeg' | 'rollDeg' | 'direction' | 'component'>;

function isIdentity(m: Mat4): boolean {
  const id = mat4Identity();
  for (let i = 0; i < 16; i++) if (Math.abs(m[i] - id[i]) > 1e-12) return false;
  return true;
}

/**
 * The POI moved by a robot-frame matrix (a component's pose): its position, and its aim and roll turned with it (an
 * explicit `direction` turns too). The result rides on the robot (no `component`), so it is never moved twice. The
 * identity gives back the same object.
 */
export function poiWithMatrix<P extends PoiPlace>(poi: P, m: Mat4): P {
  if (isIdentity(m)) return poi;
  const aim = poi.direction ? yawPitchFromDirection(poi.direction) : { yawDeg: poi.yawDeg, pitchDeg: poi.pitchDeg };
  const turned = yawPitchRollOf(mat4Multiply(m, mat4FromYawPitchRoll(aim.yawDeg, aim.pitchDeg, poi.rollDeg)));
  const [xIn, yIn, zIn] = mat4TransformPoint(m, [poi.xIn, poi.yIn, poi.zIn]);
  const out: P = { ...poi, xIn, yIn, zIn, yawDeg: turned.yawDeg, pitchDeg: turned.pitchDeg, rollDeg: turned.rollDeg };
  if (poi.direction) out.direction = mat4TransformDirection(m, poi.direction) as Vec3;
  delete out.component;
  return out;
}

/** The POI at a camera pose the robot reports (its offsets, aim, and roll replaced; its camera fields kept). */
export function poiAtCameraPose<P extends PoiPlace>(poi: P, pose: RobotCameraPose): P {
  const out: P = { ...poi, ...pose };
  delete out.direction;
  delete out.component;
  return out;
}

/** Reads a topic's value at `tSec` (robot seconds), or now when `tSec` is undefined. */
export type TopicReader = (topic: string, tSec?: number) => unknown;

/**
 * Where a POI is at `tSec` (robot seconds; undefined = now). A POI that rides on a component (`Poi.component`) moves with
 * it and with the components it rides on, each at its value then (`read(topic, tSec)`, held inside its limits; a
 * component with no value stands at its zero). A POI on no component, or on one no component is named after, is given
 * back as it is. `plan` is the list's `componentPlan`, for a caller that poses the same list often.
 */
export function posedPoi<P extends PoiPlace>(poi: P, components: readonly Component[], read: TopicReader, tSec?: number, plan?: ComponentPlan<Component>): P {
  const on = poi.component;
  if (!on || !components.some((c) => c.name === on)) return poi;
  const poses = poseComponents(components, (c) => componentModelValue(c, componentInput(c, read, tSec)), plan);
  const m = poses.get(on)?.matrix;
  return m ? poiWithMatrix(poi, m) : poi;
}

/**
 * A camera POI where the robot has it now (the camera check): at the camera pose the robot reports for it (the
 * `cameraPose` role) when there is one, else on its component at `tSec` (`posedPoi`; values from `read`, by default the
 * values in `rv`). Null stays null.
 */
export function cameraPoiNow<P extends PoiPlace & Pick<Poi, 'name'>>(
  poi: P | null,
  components: readonly Component[],
  rv: RobotValues | null,
  tSec?: number,
  read?: TopicReader,
): P | null {
  if (!poi) return null;
  const reported = reportedCameraPose(rv, poi.name);
  if (reported) return poiAtCameraPose(poi, reported);
  return posedPoi(poi, components, read ?? ((topic) => rv?.values[topic]), tSec);
}

/** Sample and hold: a time series' value at `tSec` (the last sample at or before it), or undefined before the first. */
export function seriesValueAt(s: { t: ArrayLike<number>; v: ArrayLike<number> } | undefined, tSec: number): number | undefined {
  if (!s || !s.t.length || !Number.isFinite(tSec) || tSec < s.t[0]) return undefined;
  let lo = 0;
  let hi = s.t.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s.t[mid] <= tSec) lo = mid;
    else hi = mid - 1;
  }
  return s.v[lo];
}

/** The model frame's user data key that holds the poses the rig applied last (a `Map` of `ComponentPose` by name). */
export const COMPONENT_POSES_KEY = 'kineticComponentPoses';
/** The scene root's user data key that holds the follower groups (a `Set`): each rides on `userData[FOLLOW_KEY]`. */
export const FOLLOWERS_KEY = 'kineticFollowers';
/** A follower group's user data key: the name of the component it rides on. */
export const FOLLOW_KEY = 'kineticRidesOn';
/** The name of the robot model's frame node (robotMesh.ts). */
export const MODEL_FRAME_NAME = 'robot3d.modelFrame';

/** What a scene lookup needs (a three.js `Object3D` fits). */
export interface SceneNodeLike {
  parent?: SceneNodeLike | null;
  userData: Record<string, unknown>;
  getObjectByName?(name: string): SceneNodeLike | undefined;
}

/** The top of the scene graph a node is in. */
export function sceneRootOf<T extends SceneNodeLike>(n: T): SceneNodeLike {
  let r: SceneNodeLike = n;
  while (r.parent) r = r.parent;
  return r;
}

/** The component poses the rig applied last in the scene that holds `node`, or null (no model, or no components). */
export function componentPosesIn(node: SceneNodeLike | null | undefined): ReadonlyMap<string, Pick<ComponentPose, 'matrix' | 'value' | 'atLimit'>> | null {
  if (!node) return null;
  const frame = sceneRootOf(node).getObjectByName?.(MODEL_FRAME_NAME);
  const poses = frame?.userData?.[COMPONENT_POSES_KEY];
  return poses instanceof Map ? poses : null;
}

/** The follower groups of a scene (created on first use). */
export function sceneFollowers(node: SceneNodeLike): Set<FollowerNode> {
  const root = sceneRootOf(node);
  let set = root.userData[FOLLOWERS_KEY];
  if (!(set instanceof Set)) {
    set = new Set<FollowerNode>();
    root.userData[FOLLOWERS_KEY] = set;
  }
  return set as Set<FollowerNode>;
}

/** A group that rides on a component: its matrix is that component's pose (robot frame), under a robot-frame parent. */
export interface FollowerNode extends SceneNodeLike {
  matrix: { elements: number[] | Float32Array };
  matrixAutoUpdate: boolean;
  matrixWorldNeedsUpdate: boolean;
}

/** Puts a follower where its component is (`m`), or at the component's zero (null). */
export function placeFollower(f: FollowerNode, m: Mat4 | null): void {
  const src = m ?? mat4Identity();
  const el = f.matrix.elements;
  for (let i = 0; i < 16; i++) el[i] = src[i];
  f.matrixAutoUpdate = false;
  f.matrixWorldNeedsUpdate = true;
}

// ------------------------------------------------------------------------------------------------ smooth live motion

/** "Smooth live motion" eases toward each new value with this time constant (ms): about 95% there in 240 ms. */
export const SMOOTH_TIME_MS = 80;
/** Closer than this (model units) counts as there. */
const SMOOTH_DONE = 1e-3;
/**
 * The first step toward a new value after the parts stood still: about one display frame (ms). The time since the last
 * drawn frame can be long by then (the view draws only on a change), and would make that step a jump.
 */
export const SMOOTH_FIRST_STEP_MS = 1000 / 60;

/** One step of the exponential approach from `prev` toward `target` over `dtMs`. */
export function smoothValue(prev: number, target: number, dtMs: number, timeMs: number = SMOOTH_TIME_MS): number {
  if (!finite(prev) || !(timeMs > 0)) return target;
  if (!(dtMs > 0)) return prev;
  const next = prev + (target - prev) * (1 - Math.exp(-dtMs / timeMs));
  return Math.abs(target - next) < SMOOTH_DONE ? target : next;
}

/**
 * Eases each component's value toward its target while live motion is smoothed; otherwise (off, or a replay) hands the
 * targets back as they are. `moving` says whether another frame is needed to finish.
 */
export class ComponentSmoother {
  private readonly shown = new Map<string, number>();
  private lastMs: number | null = null;
  moving = false;

  /** The values to show now. `smooth` is true only for live data with the setting on. */
  step(targets: ReadonlyMap<string, number | null>, nowMs: number, smooth: boolean): Map<string, number | null> {
    const gap = this.lastMs === null ? 0 : nowMs - this.lastMs;
    const dt = this.moving ? gap : Math.min(gap, SMOOTH_FIRST_STEP_MS);
    this.lastMs = nowMs;
    const out = new Map<string, number | null>();
    let moving = false;
    for (const [name, target] of targets) {
      if (target === null) {
        this.shown.delete(name);
        out.set(name, null);
        continue;
      }
      const prev = this.shown.get(name);
      const v = smooth && prev !== undefined ? smoothValue(prev, target, dt) : target;
      if (v !== target) moving = true;
      this.shown.set(name, v);
      out.set(name, v);
    }
    for (const name of [...this.shown.keys()]) if (!targets.has(name)) this.shown.delete(name);
    this.moving = moving;
    return out;
  }

  reset(): void {
    this.shown.clear();
    this.lastMs = null;
    this.moving = false;
  }
}

// ------------------------------------------------------------------------------------------------ apply to the model

/** What `ComponentRig` needs of a scene node (three.js `Object3D` fits). The optional members are for the tint and the ghost. */
export interface RigNode {
  name: string;
  userData: Record<string, unknown>;
  children: RigNode[];
  matrix: { elements: number[] | Float32Array };
  matrixAutoUpdate: boolean;
  matrixWorldNeedsUpdate: boolean;
  /** Composes `matrix` from position, rotation, and scale (three.js); absent = `matrix` is already current. */
  updateMatrix?(): void;
  parent?: RigNode | null;
  visible?: boolean;
  /** A mesh's material (or materials). */
  material?: RigMaterial | RigMaterial[];
  /** Copies the node and its children (three.js shares geometry and materials). */
  clone?(recursive?: boolean): RigNode;
  add?(child: RigNode): unknown;
  remove?(child: RigNode): unknown;
  getObjectByName?(name: string): RigNode | undefined;
  raycast?: unknown;
}

/** What the tint and the ghost need of a material (three.js materials fit). */
export interface RigMaterial {
  clone(): RigMaterial;
  dispose?(): void;
  transparent?: boolean;
  opacity?: number;
  depthWrite?: boolean;
  emissive?: { set(color: string): unknown };
  emissiveIntensity?: number;
  color?: { set(color: string): unknown };
}

/** The tint of a component held at a limit (an amber that reads on both the light and dark scene). */
export const LIMIT_TINT = '#f2a33a';
/** How strongly the tint shows on a lit material (its emissive intensity). */
export const LIMIT_TINT_STRENGTH = 0.55;
/** How see-through a target ghost is. */
export const GHOST_OPACITY = 0.35;

interface RigTarget {
  node: RigNode;
  /** The node's matrix as loaded. */
  base: Mat4;
  /** Robot frame from the node's parent space (model frame x the ancestors), and its inverse. */
  toRobot: Mat4;
  fromRobot: Mat4;
  /** The see-through copy at the target value, once made. */
  ghost?: RigNode | null;
}

/** The names a node answers to: its own and the file's (three's GLTFLoader keeps the unsanitized name in userData.name). */
function nodeNames(n: RigNode): string[] {
  const file = typeof n.userData?.name === 'string' ? n.userData.name : null;
  return file && file !== n.name ? [n.name, file] : [n.name];
}

function localOf(n: RigNode): Mat4 {
  if (n.matrixAutoUpdate && n.updateMatrix) n.updateMatrix();
  return Array.from(n.matrix.elements);
}

function eachNode(n: RigNode, fn: (n: RigNode) => void): void {
  fn(n);
  for (const c of n.children ?? []) eachNode(c, fn);
}

const materialsOf = (m: RigMaterial | RigMaterial[] | undefined): RigMaterial[] => (Array.isArray(m) ? m : m ? [m] : []);

/**
 * Moves the model's nodes for each component (see the file comment). `modelFrame` is the node whose matrix takes the
 * GLB's coordinates to robot-frame inches (robotMesh.ts `robot3d.modelFrame`). A node belongs to the first component
 * that names it; a node under a node that moves already moves with it.
 */
export class ComponentRig {
  private readonly targets = new Map<string, RigTarget[]>();
  private readonly comps = new Map<string, Component>();
  private readonly parents: Map<string, string | null>;
  /** The materials as loaded, of each mesh now tinted, and the tinted copies (one per loaded material). */
  private readonly tinted = new Map<RigNode, RigMaterial | RigMaterial[]>();
  /** The components tinted now (so a frame with no change walks no nodes). */
  private readonly tintedComps = new Set<string>();
  private readonly tintCopies = new Map<RigMaterial, RigMaterial>();
  private readonly ghostMaterials: RigMaterial[] = [];
  readonly modelFrame: RigNode;

  constructor(modelFrame: RigNode, components: readonly (Pick<Component, 'name' | 'parts'> & Partial<Component>)[]) {
    this.modelFrame = modelFrame;
    const owner = new Map<string, string>();
    for (const c of components) {
      if (!this.comps.has(c.name)) this.comps.set(c.name, c as Component);
      for (const p of c.parts) if (!owner.has(`p:${p}`)) owner.set(`p:${p}`, c.name);
      if (!owner.has(`c:${c.name}`)) owner.set(`c:${c.name}`, c.name);
    }
    this.parents = effectiveParents(components);
    const model = localOf(modelFrame);
    const walk = (n: RigNode, above: Mat4) => {
      for (const child of n.children) {
        if (child.userData?.kineticGhost) continue;
        const tag = child.userData?.kineticComponent;
        let comp: string | undefined = typeof tag === 'string' ? owner.get(`c:${tag}`) : undefined;
        if (!comp) for (const name of nodeNames(child)) comp ??= owner.get(`p:${name}`);
        const base = localOf(child);
        if (comp) {
          const fromRobot = mat4Invert(above);
          if (fromRobot) {
            const list = this.targets.get(comp) ?? [];
            list.push({ node: child, base, toRobot: above, fromRobot });
            this.targets.set(comp, list);
          }
          continue; // its children move with it
        }
        walk(child, mat4Multiply(above, base));
      }
    };
    walk(modelFrame, model);
  }

  /** The components that found at least one node. */
  found(): string[] {
    return [...this.targets.keys()];
  }

  /**
   * Places every found node for these poses (a component with no pose goes back to its zero), tints the components held
   * at a limit, draws the target ghosts from `values` (default: the robot values now), publishes the poses on the model
   * frame, and moves the scene's follower groups.
   */
  apply(poses: ReadonlyMap<string, Pick<ComponentPose, 'matrix'> & Partial<ComponentPose>>, values: RobotValues | null = robotValuesNow()): void {
    for (const [name, list] of this.targets) {
      const pose = poses.get(name);
      const m = pose?.matrix;
      for (const t of list) this.write(t.node, m ? this.nodeMatrix(t, m) : t.base);
      this.tint(name, list, !!pose?.atLimit);
      this.ghosts(name, list, poses, values);
    }
    this.modelFrame.userData[COMPONENT_POSES_KEY] = poses;
    this.moveFollowers(poses);
  }

  /** Puts every node back where it was loaded, as it was loaded (no tint, no ghost), and the followers at their zero. */
  reset(): void {
    for (const [name, list] of this.targets) {
      for (const t of list) {
        this.write(t.node, t.base);
        this.dropGhost(t);
      }
      this.tint(name, list, false);
    }
    for (const m of this.tintCopies.values()) m.dispose?.();
    this.tintCopies.clear();
    for (const m of this.ghostMaterials.splice(0)) m.dispose?.();
    delete this.modelFrame.userData[COMPONENT_POSES_KEY];
    this.moveFollowers(new Map());
  }

  private nodeMatrix(t: RigTarget, m: Mat4): Mat4 {
    return mat4Multiply(t.fromRobot, mat4Multiply(m, mat4Multiply(t.toRobot, t.base)));
  }

  private write(node: RigNode, m: Mat4) {
    const el = node.matrix.elements;
    for (let i = 0; i < 16; i++) el[i] = m[i];
    node.matrixAutoUpdate = false;
    node.matrixWorldNeedsUpdate = true;
  }

  /** Tints (or puts back) the meshes of a component's nodes. */
  private tint(name: string, list: readonly RigTarget[], on: boolean) {
    if (on === this.tintedComps.has(name)) return;
    if (on) this.tintedComps.add(name);
    else this.tintedComps.delete(name);
    for (const t of list) {
      eachNode(t.node, (n) => {
        if (!n.material) return;
        const loaded = this.tinted.get(n);
        if (!on) {
          if (loaded !== undefined) {
            n.material = loaded;
            this.tinted.delete(n);
          }
          return;
        }
        if (loaded !== undefined) return;
        this.tinted.set(n, n.material);
        const copy = (m: RigMaterial) => {
          let c = this.tintCopies.get(m);
          if (!c) {
            c = m.clone();
            if (c.emissive) {
              c.emissive.set(LIMIT_TINT);
              c.emissiveIntensity = LIMIT_TINT_STRENGTH;
            } else c.color?.set(LIMIT_TINT);
            this.tintCopies.set(m, c);
          }
          return c;
        };
        n.material = Array.isArray(n.material) ? n.material.map(copy) : copy(n.material);
      });
    }
  }

  /** Shows, moves, or hides a component's target ghost. */
  private ghosts(name: string, list: RigTarget[], poses: ReadonlyMap<string, Pick<ComponentPose, 'matrix'> & Partial<ComponentPose>>, values: RobotValues | null) {
    const c = this.comps.get(name);
    const topic = c ? componentTargetTopic(c) : '';
    if (!c || !topic) {
      for (const t of list) this.dropGhost(t);
      return;
    }
    const parent = this.parents.get(name);
    const parentMatrix = parent ? poses.get(parent)?.matrix ?? null : null;
    const m = targetMatrix(c, values?.values[topic], poses.get(name) as Pick<ComponentPose, 'value'> | undefined, parentMatrix);
    for (const t of list) {
      if (!m) {
        if (t.ghost) t.ghost.visible = false;
        continue;
      }
      const g = t.ghost ?? this.makeGhost(t);
      if (!g) continue;
      g.visible = true;
      this.write(g, this.nodeMatrix(t, m));
    }
  }

  /** A see-through copy of a node, beside it under the same parent; null when the node cannot be copied. */
  private makeGhost(t: RigTarget): RigNode | null {
    const src = t.node;
    if (!src.clone || !src.parent?.add) {
      t.ghost = null;
      return null;
    }
    const g = src.clone(true);
    const loaded: RigNode[] = [];
    eachNode(src, (n) => loaded.push(n));
    let i = 0;
    const made = new Map<RigMaterial, RigMaterial>();
    const ghostOf = (m: RigMaterial) => {
      let c = made.get(m);
      if (!c) {
        c = m.clone();
        c.transparent = true;
        c.opacity = GHOST_OPACITY;
        c.depthWrite = false;
        made.set(m, c);
        this.ghostMaterials.push(c);
      }
      return c;
    };
    eachNode(g, (n) => {
      const from = loaded[i++];
      n.name = `${n.name}.target`;
      n.userData = { ...n.userData, kineticGhost: true };
      delete n.userData.name;
      delete n.userData.kineticComponent;
      // the ghost is never picked when placing a point on the model
      if ('raycast' in n) n.raycast = () => undefined;
      // from the materials as loaded (never a tinted copy)
      const mat = (from && this.tinted.get(from)) ?? n.material;
      if (mat) n.material = Array.isArray(mat) ? mat.map(ghostOf) : ghostOf(mat);
    });
    src.parent.add(g);
    t.ghost = g;
    return g;
  }

  private dropGhost(t: RigTarget) {
    const g = t.ghost;
    t.ghost = undefined;
    if (!g) return;
    if (g.parent?.remove) g.parent.remove(g);
    else g.parent = null;
  }

  /** Puts each follower group of the scene where its component is (at the component's zero without a pose). */
  private moveFollowers(poses: ReadonlyMap<string, Pick<ComponentPose, 'matrix'>>) {
    const set = sceneRootOf(this.modelFrame).userData[FOLLOWERS_KEY];
    if (!(set instanceof Set)) return;
    for (const f of set as Set<FollowerNode>) {
      if (!f.parent) {
        set.delete(f);
        continue;
      }
      const on = f.userData[FOLLOW_KEY];
      placeFollower(f, typeof on === 'string' ? poses.get(on)?.matrix ?? null : null);
    }
  }
}

// ------------------------------------------------------------------------------------------------ the Parts list

/** One row of the list: the static parts of one color, one NOSIMPLIFY part, or one moving part. */
export interface PartRowData {
  key: string;
  /** The part names the row's switch shows or hides. */
  names: string[];
  label: string;
  color: string;
  triangles: number;
  /** How many of `names` are hidden. */
  hidden: number;
  noSimplify: boolean;
  /** The component that moves it, for a moving part. */
  component: string | null;
}

/**
 * The rows of the Parts list (PartsPanel.tsx; the static merge happens here, at render time, so hiding one
 * color always works): the static parts grouped by color, in the order each color first shows, with each NOSIMPLIFY
 * part its own row where it shows (it is its own node, so it can be hidden alone), then the moving parts in file order.
 * A color with one part is labeled with that part's name.
 */
export function partRows(parts: readonly PartInfo[], components: readonly Pick<Component, 'name' | 'parts'>[] = []): PartRowData[] {
  const movedBy = new Map<string, string>();
  const present = new Set<string>();
  for (const p of parts) present.add(p.name);
  for (const c of components) {
    // A component's own name marks a row only for its grouped node (glbWrite `componentGroups`): one whose parts were
    // joined into it, so none of them is listed. Otherwise a static part that shares the name would read as moving.
    if (!c.parts.some((n) => present.has(n)) && !movedBy.has(c.name)) movedBy.set(c.name, c.name);
    for (const n of c.parts) if (!movedBy.has(n)) movedBy.set(n, c.name);
  }
  // static groups in the order they first show: a color's parts, or one NOSIMPLIFY part
  const groups = new Map<string, PartInfo[]>();
  const moving: PartRowData[] = [];
  for (const p of parts) {
    const by = movedBy.get(p.name);
    if (by !== undefined) {
      moving.push({ key: `part:${p.name}`, names: [p.name], label: p.name, color: p.color, triangles: p.triangles, hidden: p.hidden ? 1 : 0, noSimplify: p.noSimplify, component: by });
      continue;
    }
    const key = p.noSimplify ? `part:${p.name}` : `color:${p.color.toLowerCase()}`;
    const list = groups.get(key);
    if (list) list.push(p);
    else groups.set(key, [p]);
  }
  const rows: PartRowData[] = [];
  for (const [key, list] of groups) {
    let triangles = 0;
    let hidden = 0;
    for (const p of list) {
      triangles += p.triangles;
      if (p.hidden) hidden++;
    }
    rows.push({
      key: list.length === 1 ? `part:${list[0].name}` : key,
      names: list.map((p) => p.name),
      label: list.length === 1 ? list[0].name : `Color ${list[0].color.toLowerCase()}`,
      color: list[0].color,
      triangles,
      hidden,
      noSimplify: list.some((p) => p.noSimplify),
      component: null,
    });
  }
  return [...rows, ...moving];
}
