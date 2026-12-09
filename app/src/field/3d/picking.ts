// Placing points of interest on the robot model (ROBOT3D-SPEC §2 "Place by clicking the model"; item 8 plan S18).
//
// The math is pure and comes first (node tests load it), all in the robot frame: inches from the tracking point, +X
// forward, +Y left, +Z up (`shared/robot3dFrames.ts`).
// - Ray hits: `rayTriangle` (Moller-Trumbore, both faces) and `pickTriangles` (the nearest hit on a triangle list).
// - Snapping (Shift, or the panel's "Always snap"): `snapOnTriangle` moves a hit to the nearest vertex, edge midpoint,
//   or face center of the triangle it hit.
// - Dragging: `dragOnSurface` takes each new hit, and keeps the last point when the pointer leaves the model, so a
//   dragged point never leaves the surface.
// - The direction arrow (gizmo): `gizmoDirection` turns the pointer ray into a direction from the point (where the ray
//   meets a sphere around the point, or the nearest point of the ray when it misses), and `aimOf` gives its yaw and pitch.
// - Keyboard nudges for non-mouse users: `nudgeDelta` maps the arrow keys and Page Up and Page Down to steps of 0.25 in
//   (Shift: 1 in) along the robot axes (Up Arrow +X forward, Left Arrow +Y left, Page Up +Z up), and `nudged` applies one.
//
// The three.js glue is thin: `ModelPicker` casts three's Raycaster at the robot's meshes (visible ones only) and hands
// back the hit and its triangle in the robot frame, through the inverse of the robot root's world matrix.
//
// Node-importable: three's DOM-free classes and pure modules only, relative runtime imports with .ts, no DOM.
import { Matrix4, Raycaster, Vector2, Vector3, type BufferAttribute, type Camera, type InterleavedBufferAttribute, type Mesh, type Object3D } from 'three';
import type { Vec3 } from '../../../shared/robot3d.ts';
import { mat4Invert, mat4TransformDirection, mat4TransformPoint, yawPitchFromDirection, type Mat4 } from '../../../shared/robot3dFrames.ts';

// ---------------------------------------------------------------------------------------------------------------
// Vectors (pure)
// ---------------------------------------------------------------------------------------------------------------

const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: readonly number[], b: readonly number[]): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: readonly number[], k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: readonly number[], b: readonly number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dist2 = (a: readonly number[], b: readonly number[]): number => {
  const d = sub(a, b);
  return dot(d, d);
};

/** A number rounded to 0.001 (the POI editor shows three decimals); -0 becomes 0. */
export function round3(v: number): number {
  return Math.round(v * 1000) / 1000 + 0;
}

/** A point rounded to 0.001 in. */
export function round3Vec(p: readonly number[]): Vec3 {
  return [round3(p[0]), round3(p[1]), round3(p[2])];
}

// ---------------------------------------------------------------------------------------------------------------
// Ray hits (pure)
// ---------------------------------------------------------------------------------------------------------------

export type Triangle = [Vec3, Vec3, Vec3];

/**
 * Where the ray `origin + t * dir` meets the triangle a, b, c (either face): t > 0, or null when it misses or runs
 * parallel to it. `dir` need not be a unit vector (t is in its lengths).
 */
export function rayTriangle(origin: readonly number[], dir: readonly number[], a: readonly number[], b: readonly number[], c: readonly number[]): number | null {
  const e1 = sub(b, a);
  const e2 = sub(c, a);
  const p = cross(dir, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const s = sub(origin, a);
  const u = dot(s, p) * inv;
  const EPS = 1e-9;
  if (u < -EPS || u > 1 + EPS) return null;
  const q = cross(s, e1);
  const v = dot(dir, q) * inv;
  if (v < -EPS || u + v > 1 + EPS) return null;
  const t = dot(e2, q) * inv;
  return t > EPS ? t : null;
}

/** A hit on a surface: the point, the triangle it lies on, and how far along the ray. */
export interface SurfaceHit {
  point: Vec3;
  triangle: Triangle;
  t: number;
}

/**
 * The nearest hit of a ray on a triangle list: `positions` holds x, y, z per vertex and `index` three vertex numbers per
 * triangle (absent: every three vertices are one triangle). Null when the ray hits none.
 */
export function pickTriangles(origin: readonly number[], dir: readonly number[], positions: ArrayLike<number>, index?: ArrayLike<number> | null): SurfaceHit | null {
  const count = index ? Math.floor(index.length / 3) : Math.floor(positions.length / 9);
  const vtx = (i: number): Vec3 => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  let best: SurfaceHit | null = null;
  for (let f = 0; f < count; f++) {
    const ia = index ? index[f * 3] : f * 3;
    const ib = index ? index[f * 3 + 1] : f * 3 + 1;
    const ic = index ? index[f * 3 + 2] : f * 3 + 2;
    const a = vtx(ia);
    const b = vtx(ib);
    const c = vtx(ic);
    const t = rayTriangle(origin, dir, a, b, c);
    if (t !== null && (!best || t < best.t)) best = { point: add(origin, scale(dir, t)), triangle: [a, b, c], t };
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------
// Snapping (pure)
// ---------------------------------------------------------------------------------------------------------------

export type SnapKind = 'vertex' | 'edgeMidpoint' | 'faceCenter';

/** The words for a snap (the snap marker's label and the panel's status line). */
export const SNAP_KIND_TEXT: Record<SnapKind, string> = {
  vertex: 'vertex',
  edgeMidpoint: 'edge midpoint',
  faceCenter: 'face center',
};

/** The same with its article ("snapped to an edge midpoint"). */
export const SNAP_KIND_PHRASE: Record<SnapKind, string> = {
  vertex: 'a vertex',
  edgeMidpoint: 'an edge midpoint',
  faceCenter: 'a face center',
};

export interface SnapPoint {
  kind: SnapKind;
  point: Vec3;
}

/** The points a hit on this triangle can snap to: its three vertices, three edge midpoints, and its center. */
export function snapPoints(tri: readonly [readonly number[], readonly number[], readonly number[]]): SnapPoint[] {
  const [a, b, c] = tri;
  const mid = (p: readonly number[], q: readonly number[]): Vec3 => scale(add(p, q), 0.5);
  return [
    { kind: 'vertex', point: [a[0], a[1], a[2]] },
    { kind: 'vertex', point: [b[0], b[1], b[2]] },
    { kind: 'vertex', point: [c[0], c[1], c[2]] },
    { kind: 'edgeMidpoint', point: mid(a, b) },
    { kind: 'edgeMidpoint', point: mid(b, c) },
    { kind: 'edgeMidpoint', point: mid(c, a) },
    { kind: 'faceCenter', point: scale(add(add(a, b), c), 1 / 3) },
  ];
}

/** The snap point of the triangle nearest to `p` (ties go to a vertex, then an edge midpoint). */
export function snapOnTriangle(p: readonly number[], tri: readonly [readonly number[], readonly number[], readonly number[]]): SnapPoint {
  let best: SnapPoint | null = null;
  let bestD = Infinity;
  for (const s of snapPoints(tri)) {
    const d = dist2(p, s.point);
    if (d < bestD - 1e-12) {
      best = s;
      bestD = d;
    }
  }
  return best as SnapPoint;
}

/** Where a click puts the point: the hit itself, or its snap point when snapping. */
export interface PlaceResult {
  point: Vec3;
  /** What it snapped to, or null (no snap). */
  snap: SnapKind | null;
}

/** The place for a hit, snapped when `snap` is true. */
export function placeFromHit(hit: Pick<SurfaceHit, 'point' | 'triangle'>, snap: boolean): PlaceResult {
  if (!snap) return { point: [hit.point[0], hit.point[1], hit.point[2]], snap: null };
  const s = snapOnTriangle(hit.point, hit.triangle);
  return { point: s.point, snap: s.kind };
}

/** One step of a drag: the new place, and whether the pointer is on the model. */
export interface DragStep extends PlaceResult {
  onModel: boolean;
}

/**
 * One pointer move of a drag along the surface: the new hit (snapped when asked), or, when the pointer is off the
 * model, the point where it was, so the point stays on the surface.
 */
export function dragOnSurface(prev: readonly number[], hit: Pick<SurfaceHit, 'point' | 'triangle'> | null, snap: boolean): DragStep {
  if (!hit) return { point: [prev[0], prev[1], prev[2]], snap: null, onModel: false };
  return { ...placeFromHit(hit, snap), onModel: true };
}

/** The distance (in) from `p` to the plane of a triangle (0 for a point on it). */
export function distanceToPlane(p: readonly number[], tri: readonly [readonly number[], readonly number[], readonly number[]]): number {
  const n = cross(sub(tri[1], tri[0]), sub(tri[2], tri[0]));
  const len = Math.hypot(n[0], n[1], n[2]);
  return len > 0 ? Math.abs(dot(sub(p, tri[0]), n)) / len : Math.sqrt(dist2(p, tri[0]));
}

// ---------------------------------------------------------------------------------------------------------------
// The direction arrow (pure)
// ---------------------------------------------------------------------------------------------------------------

/** The direction arrow's length (in): its tip is the handle the pointer drags. */
export const GIZMO_LENGTH_IN = 8;

/** How close (CSS px) the pointer must be to the arrow's tip to grab it. */
export const GIZMO_GRAB_PX = 14;

/**
 * The direction from `center` toward the pointer ray: where the ray first meets the sphere of `radius` around the point
 * (the near side), or, when it misses the sphere, the ray's nearest point to the center. Null when that point is the
 * center itself.
 */
export function gizmoDirection(center: readonly number[], origin: readonly number[], dir: readonly number[], radius = GIZMO_LENGTH_IN): Vec3 | null {
  const dd = dot(dir, dir);
  if (!(dd > 0)) return null;
  const oc = sub(origin, center);
  const b = dot(oc, dir);
  const c = dot(oc, oc) - radius * radius;
  const disc = b * b - dd * c;
  let t: number;
  if (disc >= 0) {
    const s = Math.sqrt(disc);
    const t0 = (-b - s) / dd;
    const t1 = (-b + s) / dd;
    t = t0 > 0 ? t0 : t1 > 0 ? t1 : -b / dd;
  } else t = -b / dd;
  const p = add(origin, scale(dir, t));
  const v = sub(p, center);
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 1e-9 ? [v[0] / len, v[1] / len, v[2] / len] : null;
}

/** The yaw and pitch (degrees, rounded to 0.1) of a direction, as the POI stores them. */
export function aimOf(direction: readonly number[]): { yawDeg: number; pitchDeg: number } {
  const { yawDeg, pitchDeg } = yawPitchFromDirection(direction);
  const r = (v: number) => Math.round(v * 10) / 10 + 0;
  return { yawDeg: r(yawDeg), pitchDeg: Math.max(-90, Math.min(90, r(pitchDeg))) };
}

// ---------------------------------------------------------------------------------------------------------------
// Keyboard nudges (pure)
// ---------------------------------------------------------------------------------------------------------------

/** One nudge (in) and with Shift held. */
export const NUDGE_STEP_IN = 0.25;
export const NUDGE_FAST_IN = 1;

export type NudgeKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'PageUp' | 'PageDown';

/** The nudges in panel order: the key, its unit step in the robot frame, the button's word, and the key's name. */
export const NUDGES: readonly { key: NudgeKey; axis: Vec3; word: string; keyName: string }[] = [
  { key: 'ArrowUp', axis: [1, 0, 0], word: 'Forward', keyName: 'Up arrow' },
  { key: 'ArrowDown', axis: [-1, 0, 0], word: 'Back', keyName: 'Down arrow' },
  { key: 'ArrowLeft', axis: [0, 1, 0], word: 'Left', keyName: 'Left arrow' },
  { key: 'ArrowRight', axis: [0, -1, 0], word: 'Right', keyName: 'Right arrow' },
  { key: 'PageUp', axis: [0, 0, 1], word: 'Up', keyName: 'Page up' },
  { key: 'PageDown', axis: [0, 0, -1], word: 'Down', keyName: 'Page down' },
];

/** The step (in, robot frame) of a key: 0.25 in, 1 in with Shift; null for any other key. */
export function nudgeDelta(key: string, shift: boolean): Vec3 | null {
  const n = NUDGES.find((x) => x.key === key);
  if (!n) return null;
  const step = shift ? NUDGE_FAST_IN : NUDGE_STEP_IN;
  return [n.axis[0] * step + 0, n.axis[1] * step + 0, n.axis[2] * step + 0];
}

/** A POI position moved by `delta` (rounded to 0.001 in). */
export function nudged(p: { xIn: number; yIn: number; zIn: number }, delta: readonly number[]): { xIn: number; yIn: number; zIn: number } {
  return { xIn: round3(p.xIn + delta[0]), yIn: round3(p.yIn + delta[1]), zIn: round3(p.zIn + delta[2]) };
}

// ---------------------------------------------------------------------------------------------------------------
// Frames (pure)
// ---------------------------------------------------------------------------------------------------------------

/** A world ray (meters) in the robot frame (inches) through the inverse of the robot's matrix; null when it has none. */
export function rayToRobot(robotMatrix: ArrayLike<number>, origin: readonly number[], dir: readonly number[]): { origin: Vec3; dir: Vec3 } | null {
  const inv = mat4Invert(Array.from(robotMatrix) as Mat4);
  if (!inv) return null;
  return { origin: mat4TransformPoint(inv, origin), dir: mat4TransformDirection(inv, dir) };
}

// ---------------------------------------------------------------------------------------------------------------
// three.js glue
// ---------------------------------------------------------------------------------------------------------------

/** A hit on the robot model, in the robot frame. */
export interface ModelHit {
  point: Vec3;
  triangle: Triangle;
}

/** Shown: the object and every parent up to (not past) `root` are visible. */
function shownUpTo(o: Object3D, root: Object3D): boolean {
  for (let p: Object3D | null = o; p; p = p.parent) {
    if (!p.visible) return false;
    if (p === root) return true;
  }
  return true;
}

/** Brings the world matrices of `root` and its parts up to date (the root's matrix is set by hand, not auto-updated). */
function freshWorld(root: Object3D) {
  root.parent?.updateWorldMatrix(true, false);
  root.updateMatrixWorld(true);
}

/** Casts the pointer at the robot's meshes. One per view (it keeps its scratch objects). */
export class ModelPicker {
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly inv = new Matrix4();
  private readonly v = new Vector3();

  /** The pointer's world ray (meters) at normalized device x, y (-1 to 1) for `camera`. */
  worldRay(camera: Camera, ndcX: number, ndcY: number): { origin: Vec3; dir: Vec3 } {
    this.ndc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.ndc, camera);
    const r = this.raycaster.ray;
    return { origin: [r.origin.x, r.origin.y, r.origin.z], dir: [r.direction.x, r.direction.y, r.direction.z] };
  }

  /** The pointer's ray in the robot frame (inches) of `root` (the robot mesh's root). */
  robotRay(root: Object3D, camera: Camera, ndcX: number, ndcY: number): { origin: Vec3; dir: Vec3 } | null {
    freshWorld(root);
    const w = this.worldRay(camera, ndcX, ndcY);
    return rayToRobot(root.matrixWorld.elements, w.origin, w.dir);
  }

  /** The nearest hit of the pointer on the robot's visible meshes, in the robot frame; null when it misses. */
  pick(root: Object3D, camera: Camera, ndcX: number, ndcY: number): ModelHit | null {
    freshWorld(root);
    this.ndc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.ndc, camera);
    const hits = this.raycaster.intersectObject(root, true);
    this.inv.copy(root.matrixWorld).invert();
    for (const h of hits) {
      const mesh = h.object as Mesh;
      if (!mesh.isMesh || !h.face || !shownUpTo(mesh, root)) continue;
      const pos = mesh.geometry.getAttribute('position') as BufferAttribute | InterleavedBufferAttribute | undefined;
      if (!pos) continue;
      const corner = (i: number): Vec3 => {
        this.v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(this.inv);
        return [this.v.x, this.v.y, this.v.z];
      };
      const triangle: Triangle = [corner(h.face.a), corner(h.face.b), corner(h.face.c)];
      this.v.copy(h.point).applyMatrix4(this.inv);
      return { point: [this.v.x, this.v.y, this.v.z], triangle };
    }
    return null;
  }
}
