// The points of interest in the 3D field (ROBOT3D-SPEC §2; item 8 plan S18, C14): the builder of the reserved 'pois'
// layer (layers.ts). Each visible POI of the robot model gets
// - a marker in its color, shaped by its type (the type's icon in 3D: a box for a camera, a cone pointing down for an
//   intake, a cone pointing up for a shooter exit, a diamond for a sensor, a disk for a wheel, a ball for the center of
//   mass, and a pyramid for a custom point), so the type never rests on color alone,
// - a ray along its direction (`Poi.direction` when set, else its yaw and pitch: `shared/robot3dFrames.ts`
//   `poiDirection`) with an arrowhead, longer for a camera (its optical axis),
// - for a camera POI, its view cone (frustum) from `PoiCamera`: the horizontal and vertical field of view, turned by
//   the POI's yaw, pitch, and roll, with the far rectangle split into the camera's pixel aspect,
// - a DOM label (C14: WebGL text is invisible to the UI audit): the POI's label text (`poiLabelText`, else its name),
//   laid out by the page with labels.ts (`SceneLabel`, `layoutLabels`, the fieldView.ts Placer and readableInk). The
//   chip's ink is the POI color moved toward the theme text until it reads at 4.5:1, the same rule as poiStore's
//   `poiLabelInks` (the tests check it in both themes).
// The point being placed (picking.ts) is drawn larger with a ring, and its ray becomes the direction arrow with a
// handle at the tip; the snap marker shows where Shift would snap, with a label that says what it snapped to.
//
// A point that rides on a component (`Poi.component`, K12-25 and QB-G5, r3-comp2) is drawn in a follower group
// (components.ts `FOLLOW_KEY`): the component rig moves that group with the parts, so the marker, ray, and view cone
// turn with a turret, and its label follows (`poiLayerLabels` reads the group each frame).
//
// The View cone switch (the camera toolbar; `setViewCone`, kept per project, off by default): when on, each camera POI
// draws its whole view cone out to the camera's range (`cameraRangeIn`) in place of the short frustum, translucent with
// a crisp outline, and the AprilTags the camera reports now (its fiducial results, live or replayed; cameraCheck.ts
// `readMeasured`) get a square outline in the camera's color on the field. A tag inside the cone that the camera does
// not report gets none. The switch shows and hides the objects at once (they are built either way).
//
// Everything is built in the robot frame (inches, +X forward, +Y left, +Z up, origin at the tracking point), in a group
// whose matrix is the robot root's (robot inches to world meters), so the points ride with the robot.
//
// Node-importable: three's DOM-free classes and pure modules only, relative runtime imports with .ts, no DOM.
import {
  BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, OctahedronGeometry, RingGeometry, SphereGeometry, TetrahedronGeometry, TorusGeometry, Vector3, type Object3D,
} from 'three';
import { poiLabelText, type Poi, type PoiType, type Vec3 } from '../../../shared/robot3d.ts';
import { mat4FromYawPitchRoll, mat4Multiply, mat4TransformDirection, poiDirection, yawPitchFromDirection } from '../../../shared/robot3dFrames.ts';
import type { TopicInfo } from '../../../shared/protocol.ts';
import { cameraGroupFor, readMeasured } from './cameraCheck.ts';
import { FOLLOW_KEY, componentPosesIn, placeFollower, sceneFollowers, type FollowerNode } from './components.ts';
import type { LayerImpl } from './layers.ts';
import type { SceneLabel } from './labels.ts';
import { GIZMO_LENGTH_IN, SNAP_KIND_TEXT, type SnapKind } from './picking.ts';
import { disposeObject } from './renderer.ts';
import { transformPoint } from './sceneFrame.ts';

// ---------------------------------------------------------------------------------------------------------------
// Sizes (inches)
// ---------------------------------------------------------------------------------------------------------------

/** The marker's size, and the placed point's (larger). */
export const POI_MARKER_IN = 1.2;
export const POI_MARKER_SELECTED_SCALE = 1.5;
/** A ray's length, and a camera's (its optical axis). */
export const POI_RAY_IN = 6;
export const POI_CAMERA_RAY_IN = 30;
/** How deep the camera's view cone is drawn. */
export const POI_FRUSTUM_DEPTH_IN = 24;
/**
 * How far a camera's whole view cone reaches when the camera gives no range (`PoiCamera.maxRangeIn`, an optional key):
 * one field side, about where a 640 x 480 camera stops finding a field AprilTag.
 */
export const POI_VIEW_CONE_RANGE_IN = 144;
/** How see-through the view cone's sides are, and its outline. */
export const POI_VIEW_CONE_FILL_OPACITY = 0.1;
export const POI_VIEW_CONE_LINE_OPACITY = 0.9;
/** How far above a marker its label's anchor sits. */
export const POI_LABEL_LIFT_IN = 1.5;
/** Label priorities (the page places higher first; a POI label is dropped, never forced, when no spot is free). */
export const POI_LABEL_PRIO = { poi: 60, selected: 92, snap: 94 } as const;

// ---------------------------------------------------------------------------------------------------------------
// Geometry (pure)
// ---------------------------------------------------------------------------------------------------------------

/** A POI's ray: from its position along its unit direction (robot frame, inches). */
export interface PoiRay {
  origin: Vec3;
  direction: Vec3;
  end: Vec3;
}

/** The ray of a POI, `lengthIn` long. */
export function poiRay(poi: Pick<Poi, 'xIn' | 'yIn' | 'zIn' | 'yawDeg' | 'pitchDeg' | 'direction'>, lengthIn: number): PoiRay {
  const d = poiDirection(poi);
  const origin: Vec3 = [poi.xIn, poi.yIn, poi.zIn];
  return { origin, direction: d, end: [origin[0] + d[0] * lengthIn, origin[1] + d[1] * lengthIn, origin[2] + d[2] * lengthIn] };
}

/** A camera's view cone: the apex (the POI), the four far corners, and what it was made from. */
export interface PoiFrustum {
  apex: Vec3;
  /** Far corners in order: top left, top right, bottom right, bottom left (as the camera sees them; left is +Y). */
  corners: [Vec3, Vec3, Vec3, Vec3];
  /** The far rectangle's center (on the optical axis). */
  center: Vec3;
  depthIn: number;
  hfovDeg: number;
  vfovDeg: number;
  resolution: [number, number];
}

/**
 * The view cone of a camera POI, `depthIn` deep along its optical axis; null for a POI without camera fields. The
 * corners sit at forward `depthIn`, left and right `depthIn * tan(hfov / 2)`, up and down `depthIn * tan(vfov / 2)` in
 * the camera's own frame, turned by its yaw, pitch (from `direction` when set), and roll.
 */
export function poiFrustum(poi: Poi, depthIn = POI_FRUSTUM_DEPTH_IN): PoiFrustum | null {
  const cam = poi.camera;
  if (!cam) return null;
  const aim = poi.direction ? yawPitchFromDirection(poi.direction) : { yawDeg: poi.yawDeg, pitchDeg: poi.pitchDeg };
  const R = mat4FromYawPitchRoll(aim.yawDeg, aim.pitchDeg, poi.rollDeg);
  const apex: Vec3 = [poi.xIn, poi.yIn, poi.zIn];
  const halfW = depthIn * Math.tan(((cam.hfovDeg / 2) * Math.PI) / 180);
  const halfH = depthIn * Math.tan(((cam.vfovDeg / 2) * Math.PI) / 180);
  const at = (l: number, u: number): Vec3 => {
    const d = mat4TransformDirection(R, [depthIn, l, u]);
    return [apex[0] + d[0], apex[1] + d[1], apex[2] + d[2]];
  };
  return {
    apex,
    corners: [at(halfW, halfH), at(-halfW, halfH), at(-halfW, -halfH), at(halfW, -halfH)],
    center: at(0, 0),
    depthIn,
    hfovDeg: cam.hfovDeg,
    vfovDeg: cam.vfovDeg,
    resolution: [cam.resolution[0], cam.resolution[1]],
  };
}

/** The view cone as line segments (x, y, z pairs): the four edges from the apex and the far rectangle. */
export function frustumSegments(f: PoiFrustum): number[] {
  const out: number[] = [];
  const seg = (a: Vec3, b: Vec3) => out.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  for (const c of f.corners) seg(f.apex, c);
  for (let i = 0; i < 4; i++) seg(f.corners[i], f.corners[(i + 1) % 4]);
  return out;
}

/** A camera's range for its whole view cone (inches): its `maxRangeIn` when the file gives a positive one, else the default. */
export function cameraRangeIn(poi: Pick<Poi, 'camera'>): number {
  const r = (poi.camera as { maxRangeIn?: unknown } | undefined)?.maxRangeIn;
  return typeof r === 'number' && Number.isFinite(r) && r > 0 ? r : POI_VIEW_CONE_RANGE_IN;
}

/** The view cone's sides as triangles (x, y, z per corner): the apex and each edge of the far rectangle. */
export function frustumTriangles(f: PoiFrustum): number[] {
  const out: number[] = [];
  for (let i = 0; i < 4; i++) {
    const a = f.corners[i];
    const b = f.corners[(i + 1) % 4];
    out.push(...f.apex, ...a, ...b);
  }
  return out;
}

/**
 * The tags a camera reports now: its fiducial ids and its primary tag, none when it says it sees nothing. With more than
 * one camera point (`onlyCamera` false), a camera reads only the vision group named like it, so one camera's tags are
 * never drawn as another's.
 */
export function reportedTagIds(
  topics: Record<string, TopicInfo> | undefined,
  values: Record<string, unknown> | undefined,
  poiName: string,
  onlyCamera = true,
): number[] {
  if (!topics || !values) return [];
  const group = cameraGroupFor(topics, poiName);
  if (!onlyCamera && group?.toLowerCase() !== poiName.trim().toLowerCase()) return [];
  const m = readMeasured(topics, values, group);
  if (m.valid === false) return [];
  const ids = new Set(m.tagIds);
  if (m.primaryId !== null) ids.add(m.primaryId);
  return [...ids].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------------------------------------------
// The View cone switch (kept per project, off by default)
// ---------------------------------------------------------------------------------------------------------------

/** localStorage key: JSON `{ [projectDir]: true }` for the projects with the View cone on ('' = no project). */
export const VIEW_CONE_KEY = 'kinetic.field3d.viewCone';
const VIEW_CONE_MAX_PROJECTS = 50;

let viewConeOn = false;
const viewConeListeners = new Set<() => void>();

/** Whether the View cone switch is on now. */
export function getViewCone(): boolean {
  return viewConeOn;
}

/** Turns the View cone on or off in every 3D view (the scene objects follow at once). */
export function setViewCone(on: boolean): void {
  if (on === viewConeOn) return;
  viewConeOn = on;
  for (const l of [...viewConeListeners]) l();
}

/** Calls `cb` when the switch changes; returns the unsubscribe. */
export function subscribeViewCone(cb: () => void): () => void {
  viewConeListeners.add(cb);
  return () => viewConeListeners.delete(cb);
}

/** Whether the saved value (`VIEW_CONE_KEY`) has the View cone on for this project folder. */
export function viewConeSaved(saved: unknown, projectDir: string): boolean {
  return !!saved && typeof saved === 'object' && !Array.isArray(saved) && (saved as Record<string, unknown>)[projectDir] === true;
}

/** The saved value with the View cone set for this project folder (off is left out; the newest projects are kept). */
export function withViewConeSaved(saved: unknown, projectDir: string, on: boolean): Record<string, true> {
  const out: Record<string, true> = {};
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    for (const [k, v] of Object.entries(saved as Record<string, unknown>)) if (v === true && k !== projectDir) out[k] = true;
  }
  if (on) out[projectDir] = true;
  const keys = Object.keys(out);
  for (const k of keys.slice(0, Math.max(0, keys.length - VIEW_CONE_MAX_PROJECTS))) delete out[k];
  return out;
}

/** What the layer draws for one POI. */
export interface PoiMarkerSpec {
  id: string;
  name: string;
  type: PoiType;
  color: string;
  /** The label text (the POI's label, else its name). */
  text: string;
  position: Vec3;
  ray: PoiRay;
  frustum: PoiFrustum | null;
  /** For a camera POI, its whole view cone out to its range (drawn while the View cone switch is on). */
  viewCone: PoiFrustum | null;
  /** The component it rides on (its objects go in a follower group), or null. */
  component: string | null;
  /** The point being placed (drawn larger, with the direction arrow). */
  selected: boolean;
}

/** The markers of the visible POIs (hidden ones are skipped), in list order. */
export function poiMarkerSpecs(pois: readonly Poi[], selectedId: string | null = null): PoiMarkerSpec[] {
  const out: PoiMarkerSpec[] = [];
  for (const p of pois) {
    if (!p.visible) continue;
    const selected = p.id === selectedId;
    const camera = p.type === 'camera' && !!p.camera;
    out.push({
      id: p.id,
      name: p.name,
      type: p.type,
      color: p.color,
      text: poiLabelText(p),
      position: [p.xIn, p.yIn, p.zIn],
      ray: poiRay(p, selected ? Math.max(GIZMO_LENGTH_IN, camera ? POI_CAMERA_RAY_IN : 0) : camera ? POI_CAMERA_RAY_IN : POI_RAY_IN),
      frustum: camera ? poiFrustum(p) : null,
      viewCone: camera ? poiFrustum(p, cameraRangeIn(p)) : null,
      component: p.component ?? null,
      selected,
    });
  }
  return out;
}

/** Where the direction arrow's handle is (robot frame): the tip of the placed point's arrow. */
export function gizmoTip(poi: Pick<Poi, 'xIn' | 'yIn' | 'zIn' | 'yawDeg' | 'pitchDeg' | 'direction'>): Vec3 {
  return poiRay(poi, GIZMO_LENGTH_IN).end;
}

/** The snap marker: where a click would put the point, and what it snapped to (null: no snap, a plain hit). */
export interface PoiSnapMarker {
  point: Vec3;
  kind: SnapKind | null;
}

/** The snap marker's label text. */
export function snapLabelText(kind: SnapKind | null): string {
  return kind ? `Snap: ${SNAP_KIND_TEXT[kind]}` : '';
}

/**
 * The DOM labels of the markers (and the snap marker), anchored in world meters through `robotMatrix` (robot inches to
 * world, column-major). `snapColor` is the snap marker's color (the theme accent).
 */
export function poiLabels(
  specs: readonly PoiMarkerSpec[],
  robotMatrix: ArrayLike<number>,
  snap: PoiSnapMarker | null = null,
  snapColor = '#2f80ed',
  componentMatrix: (name: string) => ArrayLike<number> | null = () => null,
): SceneLabel[] {
  const m = Array.from(robotMatrix);
  const out: SceneLabel[] = [];
  for (const s of specs) {
    const c = s.component ? componentMatrix(s.component) : null;
    out.push({
      id: `poi:${s.id}`,
      kind: 'poi',
      text: s.text,
      at: transformPoint(c ? mat4Multiply(m, Array.from(c)) : m, labelPoint(s)),
      color: s.color,
      prio: s.selected ? POI_LABEL_PRIO.selected : POI_LABEL_PRIO.poi,
    });
  }
  if (snap?.kind) {
    out.push({ id: 'poi:snap', kind: 'poiSnap', text: snapLabelText(snap.kind), at: transformPoint(m, snap.point), color: snapColor, prio: POI_LABEL_PRIO.snap });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// three.js objects (no DOM)
// ---------------------------------------------------------------------------------------------------------------

/** The layer's theme colors: the placed point's ring (--text) and the snap marker (--accent). */
export interface PoiLayerColors {
  highlight: string;
  snap: string;
}

/** The marker geometry of a type, about `size` inches across, centered on the point. */
export function markerGeometry(type: PoiType, size = POI_MARKER_IN): BufferGeometry {
  const r = size / 2;
  switch (type) {
    case 'camera':
      return new BoxGeometry(size * 1.2, size, size * 0.8);
    case 'intake':
      // a cone pointing down (-Z): three's cone points along +Y, and a quarter turn about X takes +Y to -Z
      return new ConeGeometry(r, size, 16).rotateX(-Math.PI / 2);
    case 'shooterExit':
      // pointing up (+Z)
      return new ConeGeometry(r, size, 16).rotateX(Math.PI / 2);
    case 'sensor':
      return new OctahedronGeometry(r * 1.15);
    case 'wheel':
      // a disk standing up, its axle along +Y (left)
      return new CylinderGeometry(r * 1.1, r * 1.1, size * 0.35, 20);
    case 'centerOfMass':
      return new SphereGeometry(r, 16, 12);
    default:
      return new TetrahedronGeometry(r * 1.2);
  }
}

/** Data the page reads from the layer's group (`object.userData`). */
export interface PoiLayerUserData {
  /** The labels to lay out this frame (world meters). */
  labels: SceneLabel[];
  /** The markers drawn (robot frame). */
  specs: PoiMarkerSpec[];
  /** The labels of points on a component, with their follower group and their point in it. */
  follow?: { label: SceneLabel; group: Object3D; point: Vec3 }[];
}

/** Where a POI's label hangs (robot frame, or its component's frame): above the marker. */
function labelPoint(s: PoiMarkerSpec): Vec3 {
  const lift = POI_LABEL_LIFT_IN * (s.selected ? POI_MARKER_SELECTED_SCALE : 1);
  return [s.position[0], s.position[1], s.position[2] + lift];
}

/**
 * The labels the page lays out for the layer (empty when it is not built). A label of a point on a component is moved
 * to where the rig has put that component now.
 */
export function poiLayerLabels(object: Object3D | null | undefined): SceneLabel[] {
  const u = object?.userData as Partial<PoiLayerUserData> | undefined;
  const l = u?.labels;
  if (!Array.isArray(l)) return [];
  if (object && u?.follow?.length) {
    const robot = Array.from(object.matrix.elements);
    for (const f of u.follow) f.label.at = transformPoint(mat4Multiply(robot, Array.from(f.group.matrix.elements)), f.point);
  }
  return l;
}

/** What the layer reads each update. */
export interface PoiLayerSource {
  /** The POIs to draw (the page's come from usePoiStore). */
  pois(): readonly Poi[];
  /** The robot root's matrix (robot inches to world meters), or null when there is no robot. */
  robotMatrix(): ArrayLike<number> | null;
  /** The point being placed, or null. */
  selectedId(): string | null;
  /** The snap marker, or null. */
  snap(): PoiSnapMarker | null;
  colors(): PoiLayerColors;
}

/**
 * Builds the objects of the markers in `root` (robot frame); a point on a component goes in a follower group placed where
 * that component is now (`poses`). Returns the follower groups.
 */
function fillMarkers(
  root: Group,
  specs: readonly PoiMarkerSpec[],
  snap: PoiSnapMarker | null,
  colors: PoiLayerColors,
  poses: ReadonlyMap<string, { matrix: number[] }> | null = null,
): Map<string, Group> {
  const followers = new Map<string, Group>();
  const coneOn = getViewCone();
  for (const s of specs) {
    let parent = root;
    if (s.component) {
      const f = new Group();
      f.name = `poi.follow.${s.id}`;
      f.userData = { [FOLLOW_KEY]: s.component, poiId: s.id };
      placeFollower(f as unknown as FollowerNode, poses?.get(s.component)?.matrix ?? null);
      root.add(f);
      followers.set(s.id, f);
      parent = f;
    }
    const mat = new MeshBasicMaterial({ color: s.color, depthTest: false, transparent: true, opacity: 0.95 });
    const marker = new Mesh(markerGeometry(s.type, POI_MARKER_IN * (s.selected ? POI_MARKER_SELECTED_SCALE : 1)), mat);
    marker.name = `poi.marker.${s.id}`;
    marker.position.set(s.position[0], s.position[1], s.position[2]);
    marker.renderOrder = 10;
    marker.userData = { poiId: s.id, type: s.type };
    parent.add(marker);

    const lineMat = new LineBasicMaterial({ color: s.color, depthTest: false, transparent: true, opacity: 0.9 });
    const rayGeo = new BufferGeometry();
    rayGeo.setAttribute('position', new Float32BufferAttribute([...s.ray.origin, ...s.ray.end], 3));
    const ray = new LineSegments(rayGeo, lineMat);
    ray.name = `poi.ray.${s.id}`;
    ray.renderOrder = 9;
    parent.add(ray);

    // the arrowhead (the placed point's is the direction arrow's handle, larger)
    const head = s.selected ? POI_MARKER_IN * 1.4 : POI_MARKER_IN * 0.8;
    const cone = new Mesh(new ConeGeometry(head * 0.4, head, 12), mat);
    cone.name = `poi.arrow.${s.id}`;
    const d = s.ray.direction;
    cone.position.set(s.ray.end[0] - (d[0] * head) / 2, s.ray.end[1] - (d[1] * head) / 2, s.ray.end[2] - (d[2] * head) / 2);
    cone.quaternion.setFromUnitVectors(UP_Y, VEC.set(d[0], d[1], d[2]));
    cone.renderOrder = 10;
    parent.add(cone);

    if (s.selected) {
      const ring = new Mesh(new TorusGeometry(POI_MARKER_IN * POI_MARKER_SELECTED_SCALE * 0.85, 0.12, 8, 32), new MeshBasicMaterial({ color: colors.highlight, depthTest: false, transparent: true }));
      ring.name = `poi.ring.${s.id}`;
      ring.position.copy(marker.position);
      ring.renderOrder = 11;
      parent.add(ring);
      const handle = new Mesh(new SphereGeometry(0.55, 12, 8), new MeshBasicMaterial({ color: colors.highlight, depthTest: false, transparent: true }));
      handle.name = `poi.handle.${s.id}`;
      handle.position.set(s.ray.origin[0] + d[0] * GIZMO_LENGTH_IN, s.ray.origin[1] + d[1] * GIZMO_LENGTH_IN, s.ray.origin[2] + d[2] * GIZMO_LENGTH_IN);
      handle.renderOrder = 12;
      parent.add(handle);
    }

    if (s.frustum) {
      const fGeo = new BufferGeometry();
      fGeo.setAttribute('position', new Float32BufferAttribute(frustumSegments(s.frustum), 3));
      const frustum = new LineSegments(fGeo, new LineBasicMaterial({ color: s.color, transparent: true, opacity: 0.85 }));
      frustum.name = `poi.frustum.${s.id}`;
      frustum.visible = !coneOn;
      parent.add(frustum);
    }

    if (s.viewCone) parent.add(viewConeObject(s.id, s.viewCone, s.color, coneOn));
  }
  if (snap) {
    const m = new Mesh(new OctahedronGeometry(0.5), new MeshBasicMaterial({ color: colors.snap, depthTest: false, transparent: true }));
    m.name = 'poi.snap';
    m.position.set(snap.point[0], snap.point[1], snap.point[2]);
    m.renderOrder = 13;
    m.userData = { snap: snap.kind };
    root.add(m);
    const ring = new Mesh(new TorusGeometry(0.9, 0.08, 6, 24), m.material);
    ring.name = 'poi.snapRing';
    ring.position.copy(m.position);
    ring.renderOrder = 13;
    root.add(ring);
  }
  return followers;
}

/** A camera's whole view cone: translucent sides and a crisp outline, shown while the View cone switch is on. */
export function viewConeObject(id: string, f: PoiFrustum, color: string, visible: boolean): Group {
  const g = new Group();
  g.name = `poi.viewCone.${id}`;
  g.visible = visible;
  const sides = new BufferGeometry();
  sides.setAttribute('position', new Float32BufferAttribute(frustumTriangles(f), 3));
  const fill = new Mesh(sides, new MeshBasicMaterial({ color, transparent: true, opacity: POI_VIEW_CONE_FILL_OPACITY, depthWrite: false, side: DoubleSide }));
  fill.name = `poi.viewCone.fill.${id}`;
  fill.renderOrder = 5;
  g.add(fill);
  const edges = new BufferGeometry();
  edges.setAttribute('position', new Float32BufferAttribute(frustumSegments(f), 3));
  const line = new LineSegments(edges, new LineBasicMaterial({ color, transparent: true, opacity: POI_VIEW_CONE_LINE_OPACITY }));
  line.name = `poi.viewCone.line.${id}`;
  line.renderOrder = 6;
  g.add(line);
  return g;
}

/** Shows the whole view cones (and the reported tags) or the short frustums, as the switch says. */
function showViewCone(root: Object3D, on: boolean): void {
  root.traverse((o) => {
    if (o.name.startsWith('poi.viewCone.') && o.parent?.name.startsWith('poi.viewCone.') !== true) o.visible = on;
    else if (o.name.startsWith('poi.frustum.')) o.visible = !on;
    else if (o.name === 'poi.tagHits') o.visible = on;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Reported tags (drawn in world space, inside the robot-frame layer group)
// ---------------------------------------------------------------------------------------------------------------

/** A tag mesh of the field (fieldMesh.ts: `userData.tagId`, a square plane facing its local +Z). */
type TagMesh = Object3D & { geometry?: { parameters?: { width?: number } } };

/** The field's tag meshes in the scene that holds `node`, by tag id. */
function findTagMeshes(node: Object3D): Map<number, TagMesh> {
  let root: Object3D = node;
  while (root.parent) root = root.parent;
  const out = new Map<number, TagMesh>();
  root.traverse((o) => {
    const id = (o.userData as { tagId?: unknown }).tagId;
    if (typeof id === 'number' && !out.has(id)) out.set(id, o as TagMesh);
  });
  return out;
}

/** The square outline of a reported tag (in the tag's own plane, a little out from its face). */
function tagHitObject(tagId: number, side: number, color: string): Mesh {
  // a 4-segment ring turned 45 degrees is a square frame; its corner radius is half the side times the square root of 2
  const r = (half: number) => half * Math.SQRT2;
  const geo = new RingGeometry(r(side * 0.56), r(side * 0.72), 4, 1, Math.PI / 4);
  geo.translate(0, 0, side * 0.02);
  const mat = new MeshBasicMaterial({ color, transparent: true, opacity: 0.95, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  const m = new Mesh(geo, mat);
  m.name = `poi.tagHit.${tagId}`;
  m.userData = { reportedTag: tagId };
  m.matrixAutoUpdate = false;
  m.renderOrder = 7;
  return m;
}

const UP_Y = new Vector3(0, 1, 0);
const VEC = new Vector3();

/** Frees and removes the markers. */
function clearMarkers(root: Group) {
  for (const c of [...root.children]) {
    c.removeFromParent();
    disposeObject(c);
  }
}

const sameMatrix = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** What the layer reads of the view's context: the robot topics and values (the reported tags). */
interface PoiLayerCtx {
  pose?: { topics?: Record<string, TopicInfo>; values?: Record<string, unknown> };
}

/**
 * The 'pois' layer: a group in the robot frame (its matrix is the robot root's) holding the markers, rays, view cones,
 * the placed point's arrow, and the snap marker; its `userData.labels` are the DOM labels for the page. Points on a
 * component sit in follower groups the component rig moves; the reported tags sit in `poi.tagHits` (world space).
 */
export function createPoiLayer<Ctx = unknown>(src: PoiLayerSource): LayerImpl<Ctx> {
  let key = '';
  let pois: readonly Poi[] | null = null;
  let followers = new Map<string, Group>();
  let tagKey = '';
  let tagMeshes: Map<number, TagMesh> | null = null;
  let offCone: (() => void) | null = null;

  const dropFollowers = (g: Object3D) => {
    if (!followers.size) return;
    const set = sceneFollowers(g as unknown as FollowerNode);
    for (const f of followers.values()) set.delete(f as unknown as FollowerNode);
    followers = new Map();
  };

  /** The outlines of the tags the cameras report now; true when they changed. */
  const placeTags = (g: Group, specs: readonly PoiMarkerSpec[], ctx: PoiLayerCtx | undefined, rebuilt: boolean, moved: boolean): boolean => {
    const topics = ctx?.pose?.topics;
    const values = ctx?.pose?.values;
    const colorOf = new Map<number, string>();
    const cams = specs.filter((s) => s.viewCone);
    for (const s of cams) for (const id of reportedTagIds(topics, values, s.name, cams.length === 1)) if (!colorOf.has(id)) colorOf.set(id, s.color);
    const nextKey = [...colorOf].map(([id, c]) => `${id}:${c}`).join(',');
    let hits = g.getObjectByName('poi.tagHits') as Group | undefined;
    if (!rebuilt && nextKey === tagKey) {
      if (!moved || !hits) return false;
      // the robot moved: the outlines stay where the tags are
      g.updateWorldMatrix(true, false);
      hits.matrix.copy(g.matrixWorld).invert();
      hits.matrixWorldNeedsUpdate = true;
      return true;
    }
    const keyChanged = nextKey !== tagKey;
    tagKey = nextKey;
    // a rebuild has cleared the old outlines already; otherwise the tags changed and they are drawn again
    const had = !!hits;
    if (hits) {
      hits.removeFromParent();
      disposeObject(hits);
    }
    if (!colorOf.size) return keyChanged || had;
    if (!tagMeshes || [...tagMeshes.values()].some((t) => !t.parent) || [...colorOf.keys()].some((id) => !tagMeshes?.has(id))) tagMeshes = findTagMeshes(g);
    hits = new Group();
    hits.name = 'poi.tagHits';
    hits.matrixAutoUpdate = false;
    hits.visible = getViewCone();
    // world space inside the robot-frame group: the inverse of the group's world matrix
    g.updateWorldMatrix(true, false);
    hits.matrix.copy(g.matrixWorld).invert();
    for (const [id, color] of colorOf) {
      const t = tagMeshes.get(id);
      if (!t) continue;
      t.updateWorldMatrix(true, false);
      const side = t.geometry?.parameters?.width ?? 1;
      const hit = tagHitObject(id, side, color);
      hit.matrix.copy(t.matrixWorld);
      hits.add(hit);
    }
    g.add(hits);
    return true;
  };

  return {
    build() {
      const g = new Group();
      g.name = 'field3d.pois';
      g.matrixAutoUpdate = false;
      g.userData = { labels: [], specs: [] } satisfies PoiLayerUserData;
      key = '';
      pois = null;
      tagKey = '';
      tagMeshes = null;
      followers = new Map();
      offCone?.();
      offCone = subscribeViewCone(() => showViewCone(g, getViewCone()));
      return g;
    },
    update(object, ctx) {
      const g = object as Group;
      const m = src.robotMatrix();
      const list = src.pois();
      const sel = src.selectedId();
      const snap = src.snap();
      const colors = src.colors();
      let changed = false;
      let rebuilt = false;
      let moved = false;
      const nextKey = `${sel ?? ''}|${snap ? `${snap.point.join(',')}|${snap.kind ?? ''}` : ''}|${colors.highlight}|${colors.snap}|${m ? '1' : '0'}`;
      if (list !== pois || nextKey !== key) {
        pois = list;
        key = nextKey;
        dropFollowers(g);
        clearMarkers(g);
        const specs = m ? poiMarkerSpecs(list, sel) : [];
        if (m) {
          followers = fillMarkers(g, specs, snap, colors, componentPosesIn(g as unknown as FollowerNode) as ReadonlyMap<string, { matrix: number[] }> | null);
          if (followers.size) {
            const set = sceneFollowers(g as unknown as FollowerNode);
            for (const f of followers.values()) set.add(f as unknown as FollowerNode);
          }
        }
        (g.userData as PoiLayerUserData).specs = specs;
        changed = true;
        rebuilt = true;
      }
      if (m && !sameMatrix(g.matrix.elements, m)) {
        g.matrix.fromArray(Array.from(m));
        g.matrixWorldNeedsUpdate = true;
        changed = true;
        moved = true;
      }
      const specs = (g.userData as PoiLayerUserData).specs;
      if (m && placeTags(g, specs, ctx as PoiLayerCtx | undefined, rebuilt, moved)) changed = true;
      if (changed) {
        const u = g.userData as PoiLayerUserData;
        u.labels = m ? poiLabels(specs, m, snap, colors.snap) : [];
        u.follow = [];
        for (let i = 0; i < specs.length; i++) {
          const f = followers.get(specs[i].id);
          if (f) u.follow.push({ label: u.labels[i], group: f, point: labelPoint(specs[i]) });
        }
      }
      return changed;
    },
    dispose(object) {
      offCone?.();
      offCone = null;
      dropFollowers(object);
      object.removeFromParent();
      disposeObject(object);
    },
  };
}
