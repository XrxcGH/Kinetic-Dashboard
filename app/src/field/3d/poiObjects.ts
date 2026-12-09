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
// Everything is built in the robot frame (inches, +X forward, +Y left, +Z up, origin at the tracking point), in a group
// whose matrix is the robot root's (robot inches to world meters), so the points ride with the robot.
//
// Node-importable: three's DOM-free classes and pure modules only, relative runtime imports with .ts, no DOM.
import {
  BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, OctahedronGeometry, SphereGeometry, TetrahedronGeometry, TorusGeometry, Vector3, type Object3D,
} from 'three';
import { poiLabelText, type Poi, type PoiType, type Vec3 } from '../../../shared/robot3d.ts';
import { mat4FromYawPitchRoll, mat4TransformDirection, poiDirection, yawPitchFromDirection } from '../../../shared/robot3dFrames.ts';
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
export function poiLabels(specs: readonly PoiMarkerSpec[], robotMatrix: ArrayLike<number>, snap: PoiSnapMarker | null = null, snapColor = '#2f80ed'): SceneLabel[] {
  const m = Array.from(robotMatrix);
  const out: SceneLabel[] = [];
  for (const s of specs) {
    const lift = POI_LABEL_LIFT_IN * (s.selected ? POI_MARKER_SELECTED_SCALE : 1);
    out.push({
      id: `poi:${s.id}`,
      kind: 'poi',
      text: s.text,
      at: transformPoint(m, [s.position[0], s.position[1], s.position[2] + lift]),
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
}

/** The labels the page lays out for the layer (empty when it is not built). */
export function poiLayerLabels(object: Object3D | null | undefined): SceneLabel[] {
  const l = (object?.userData as Partial<PoiLayerUserData> | undefined)?.labels;
  return Array.isArray(l) ? l : [];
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

/** Builds the objects of the markers in `root` (robot frame). */
function fillMarkers(root: Group, specs: readonly PoiMarkerSpec[], snap: PoiSnapMarker | null, colors: PoiLayerColors) {
  for (const s of specs) {
    const mat = new MeshBasicMaterial({ color: s.color, depthTest: false, transparent: true, opacity: 0.95 });
    const marker = new Mesh(markerGeometry(s.type, POI_MARKER_IN * (s.selected ? POI_MARKER_SELECTED_SCALE : 1)), mat);
    marker.name = `poi.marker.${s.id}`;
    marker.position.set(s.position[0], s.position[1], s.position[2]);
    marker.renderOrder = 10;
    marker.userData = { poiId: s.id, type: s.type };
    root.add(marker);

    const lineMat = new LineBasicMaterial({ color: s.color, depthTest: false, transparent: true, opacity: 0.9 });
    const rayGeo = new BufferGeometry();
    rayGeo.setAttribute('position', new Float32BufferAttribute([...s.ray.origin, ...s.ray.end], 3));
    const ray = new LineSegments(rayGeo, lineMat);
    ray.name = `poi.ray.${s.id}`;
    ray.renderOrder = 9;
    root.add(ray);

    // the arrowhead (the placed point's is the direction arrow's handle, larger)
    const head = s.selected ? POI_MARKER_IN * 1.4 : POI_MARKER_IN * 0.8;
    const cone = new Mesh(new ConeGeometry(head * 0.4, head, 12), mat);
    cone.name = `poi.arrow.${s.id}`;
    const d = s.ray.direction;
    cone.position.set(s.ray.end[0] - (d[0] * head) / 2, s.ray.end[1] - (d[1] * head) / 2, s.ray.end[2] - (d[2] * head) / 2);
    cone.quaternion.setFromUnitVectors(UP_Y, VEC.set(d[0], d[1], d[2]));
    cone.renderOrder = 10;
    root.add(cone);

    if (s.selected) {
      const ring = new Mesh(new TorusGeometry(POI_MARKER_IN * POI_MARKER_SELECTED_SCALE * 0.85, 0.12, 8, 32), new MeshBasicMaterial({ color: colors.highlight, depthTest: false, transparent: true }));
      ring.name = `poi.ring.${s.id}`;
      ring.position.copy(marker.position);
      ring.renderOrder = 11;
      root.add(ring);
      const handle = new Mesh(new SphereGeometry(0.55, 12, 8), new MeshBasicMaterial({ color: colors.highlight, depthTest: false, transparent: true }));
      handle.name = `poi.handle.${s.id}`;
      handle.position.set(s.ray.origin[0] + d[0] * GIZMO_LENGTH_IN, s.ray.origin[1] + d[1] * GIZMO_LENGTH_IN, s.ray.origin[2] + d[2] * GIZMO_LENGTH_IN);
      handle.renderOrder = 12;
      root.add(handle);
    }

    if (s.frustum) {
      const fGeo = new BufferGeometry();
      fGeo.setAttribute('position', new Float32BufferAttribute(frustumSegments(s.frustum), 3));
      const frustum = new LineSegments(fGeo, new LineBasicMaterial({ color: s.color, transparent: true, opacity: 0.85 }));
      frustum.name = `poi.frustum.${s.id}`;
      root.add(frustum);
    }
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

/**
 * The 'pois' layer: a group in the robot frame (its matrix is the robot root's) holding the markers, rays, view cones,
 * the placed point's arrow, and the snap marker; its `userData.labels` are the DOM labels for the page.
 */
export function createPoiLayer<Ctx = unknown>(src: PoiLayerSource): LayerImpl<Ctx> {
  let key = '';
  let pois: readonly Poi[] | null = null;
  return {
    build() {
      const g = new Group();
      g.name = 'field3d.pois';
      g.matrixAutoUpdate = false;
      g.userData = { labels: [], specs: [] } satisfies PoiLayerUserData;
      key = '';
      pois = null;
      return g;
    },
    update(object) {
      const g = object as Group;
      const m = src.robotMatrix();
      const list = src.pois();
      const sel = src.selectedId();
      const snap = src.snap();
      const colors = src.colors();
      let changed = false;
      const nextKey = `${sel ?? ''}|${snap ? `${snap.point.join(',')}|${snap.kind ?? ''}` : ''}|${colors.highlight}|${colors.snap}|${m ? '1' : '0'}`;
      if (list !== pois || nextKey !== key) {
        pois = list;
        key = nextKey;
        clearMarkers(g);
        const specs = m ? poiMarkerSpecs(list, sel) : [];
        if (m) fillMarkers(g, specs, snap, colors);
        (g.userData as PoiLayerUserData).specs = specs;
        changed = true;
      }
      if (m && !sameMatrix(g.matrix.elements, m)) {
        g.matrix.fromArray(Array.from(m));
        g.matrixWorldNeedsUpdate = true;
        changed = true;
      }
      if (changed) {
        const specs = (g.userData as PoiLayerUserData).specs;
        (g.userData as PoiLayerUserData).labels = m ? poiLabels(specs, m, snap, colors.snap) : [];
      }
      return changed;
    },
  };
}
