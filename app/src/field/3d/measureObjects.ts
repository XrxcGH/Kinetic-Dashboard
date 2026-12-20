// The Measure panel's objects in the 3D view (item 8 plan S19): the labeled dimension line of the chosen row and the
// manual pose marker, plus the panel's view state (which point, which pose source, the manual pose, the chosen row).
//
// - Dimension line: a solid rod in a straight line from the point to the target, a ball at each end, and the two legs
//   of its right triangle dashed (along the floor's direction at the point's height, then straight up or down to the
//   target), so the floor distance and the rise both read. The label is a DOM chip (C14) at the rod's middle, laid out
//   by the page (`measureLabel`); this file draws nothing in text.
// - Manual pose marker: a ring on the floor at the pose with an arrow out to a round handle along the heading. Drag the
//   ring to move the pose and the handle to turn it (`pickManualHandle`, `dragManualPose`; the page turns pointer
//   events into floor points with `floorHit`).
// - Everything draws over the field (no depth test, after the field), so a target inside a part still shows. Colors come
//   from the caller (theme tokens: the accent for the line, the theme text for the marker).
//
// The view state (`useMeasureView`) is for this session only (nothing is saved): a measurement is a quick look.
//
// Node-importable: three's DOM-free classes and zustand only, relative runtime imports with .ts, no DOM.
import {
  BufferGeometry, CylinderGeometry, Float32BufferAttribute, Group, Line, LineDashedMaterial, Mesh, MeshBasicMaterial, Quaternion, RingGeometry, CircleGeometry,
  ShapeGeometry, Shape, SphereGeometry, Vector3, type Object3D,
} from 'three';
import { create } from 'zustand';
import { disposeObject } from './renderer.ts';
import { pedroToWorld, WORLD_PER_INCH, type Vec3 } from './sceneFrame.ts';

// ------------------------------------------------------------------------------------------------ view state

export type MeasurePoseMode = 'robot' | 'manual';

/** A pose in Pedro inches and radians (counter-clockwise, 0 = +x). */
export interface PedroPose {
  x: number;
  y: number;
  heading: number;
}

export interface MeasureViewState {
  /** The point measured from (a POI id or measure.ts TRACKING_POINT_ID); '' = the first point. */
  fromId: string;
  /** 'robot' follows the robot store (live or the replay open); 'manual' uses `manual`. */
  mode: MeasurePoseMode;
  /** The manual pose (null until Manual is first chosen). */
  manual: PedroPose | null;
  /** The row drawn in the view: a row id, undefined = the first row, null = none. */
  selectedId: string | null | undefined;
  setFrom(id: string): void;
  setMode(mode: MeasurePoseMode, seed?: PedroPose | null): void;
  setManual(pose: PedroPose): void;
  /** Chooses a row to draw; choosing the drawn row again hides the line. */
  toggleRow(id: string, drawnId: string | null): void;
}

export const useMeasureView = create<MeasureViewState>((set, get) => ({
  fromId: '',
  mode: 'robot',
  manual: null,
  selectedId: undefined,
  setFrom: (id) => set({ fromId: id }),
  setMode: (mode, seed) => {
    const s = get();
    set({ mode, manual: mode === 'manual' && !s.manual ? seed ?? null : s.manual });
  },
  setManual: (pose) => set({ manual: { x: pose.x, y: pose.y, heading: pose.heading } }),
  toggleRow: (id, drawnId) => set({ selectedId: id === drawnId ? null : id }),
}));

// ------------------------------------------------------------------------------------------------ geometry (pure)

/** The dimension line of a row in world meters: point, target, the corner of the triangle, and the label anchor. */
export interface DimensionSpec {
  from: Vec3;
  to: Vec3;
  /** Above or below the target at the point's height (the corner of the right triangle). */
  corner: Vec3;
  /** The rod's middle, where the chip goes. */
  mid: Vec3;
}

/** The dimension line from `from` to `to` (Pedro inches) on a field of side S; null when the two points meet. */
export function dimensionSpec(from: readonly number[], to: readonly number[], S: number): DimensionSpec | null {
  if (!from.every(Number.isFinite) || !to.every(Number.isFinite)) return null;
  if (Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) < 1e-6) return null;
  return {
    from: pedroToWorld(S, from),
    to: pedroToWorld(S, to),
    corner: pedroToWorld(S, [to[0], to[1], from[2]]),
    mid: pedroToWorld(S, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2]),
  };
}

/** Where a ray (world meters, y up) meets the floor (the tile top, y = 0); null when it points level or up. */
export function floorHit(origin: readonly number[], dir: readonly number[]): Vec3 | null {
  if (!(dir[1] < -1e-9)) return null;
  const t = -origin[1] / dir[1];
  if (!(t >= 0)) return null;
  return [origin[0] + dir[0] * t, 0, origin[2] + dir[2] * t];
}

/** The marker's sizes (in): the ring's radius, the handle's distance from the center and its radius. */
export const MANUAL_MARKER = { ringIn: 9, tipIn: 16, handleIn: 2.5 } as const;
/** How far from the handle or inside the ring a press still grabs it (in). */
export const MANUAL_GRAB_SLACK_IN = 2;

/** The manual pose's handle (Pedro inches on the floor). */
export function manualTip(pose: PedroPose): [number, number] {
  return [pose.x + Math.cos(pose.heading) * MANUAL_MARKER.tipIn, pose.y + Math.sin(pose.heading) * MANUAL_MARKER.tipIn];
}

export type ManualHandle = 'move' | 'turn';

/** What a press at a floor point (Pedro inches) grabs: the handle turns, the ring and inside it move, else nothing. */
export function pickManualHandle(pose: PedroPose, at: readonly number[]): ManualHandle | null {
  const [tx, ty] = manualTip(pose);
  if (Math.hypot(at[0] - tx, at[1] - ty) <= MANUAL_MARKER.handleIn + MANUAL_GRAB_SLACK_IN) return 'turn';
  if (Math.hypot(at[0] - pose.x, at[1] - pose.y) <= MANUAL_MARKER.ringIn + MANUAL_GRAB_SLACK_IN) return 'move';
  return null;
}

/**
 * The manual pose after a drag to a floor point (Pedro inches): 'move' keeps the offset the press grabbed at
 * (`grab` = press point minus the pose) and stays on the field; 'turn' points the heading at the point.
 */
export function dragManualPose(pose: PedroPose, handle: ManualHandle, at: readonly number[], S: number, grab: readonly number[] = [0, 0]): PedroPose {
  if (handle === 'turn') {
    const dx = at[0] - pose.x;
    const dy = at[1] - pose.y;
    return Math.hypot(dx, dy) < 1e-6 ? pose : { x: pose.x, y: pose.y, heading: Math.atan2(dy, dx) };
  }
  const clamp = (v: number) => Math.min(S, Math.max(0, v));
  return { x: clamp(at[0] - grab[0]), y: clamp(at[1] - grab[1]), heading: pose.heading };
}

// ------------------------------------------------------------------------------------------------ objects

export interface MeasureColors {
  /** The dimension line (--accent). */
  line: string;
  /** The manual pose marker (--text). */
  marker: string;
}

/** What to draw now: the chosen row's line (Pedro inches) and the manual pose, each optional. */
export interface MeasureDraw {
  S: number;
  line: { from: Vec3; to: Vec3 } | null;
  manual: PedroPose | null;
}

/** Rod and ball sizes (in), the dash pattern (in), and the lift of the marker off the tiles (in). */
export const MEASURE_SIZES = { rodIn: 0.3, ballIn: 0.9, dashIn: [1.5, 1] as const, liftIn: 0.3 } as const;

const RENDER_ORDER = 14;
const UP = new Vector3(0, 1, 0);

function overlay(color: string, opacity = 0.95): MeshBasicMaterial {
  return new MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity });
}

/** The node names, so tests and the page can find the parts. */
export const MEASURE_NODES = { root: 'field3d.measure', line: 'measure.line', marker: 'measure.manual' } as const;

/** The objects of the Measure panel in a 3D view. Add `root` to the scene; `update` each frame something changed. */
export class MeasureObjects {
  readonly root = new Group();
  private readonly line = new Group();
  private readonly marker = new Group();
  private readonly rod: Mesh;
  private readonly ends: [Mesh, Mesh];
  private readonly legs: Line;
  private readonly legMat: LineDashedMaterial;
  private readonly arrow: Mesh;
  private readonly tipHandle: Mesh;

  constructor(colors: MeasureColors) {
    const k = WORLD_PER_INCH;
    this.root.name = MEASURE_NODES.root;
    this.line.name = MEASURE_NODES.line;
    this.marker.name = MEASURE_NODES.marker;

    // a unit rod along +y, scaled to the line's length and turned onto it
    this.rod = new Mesh(new CylinderGeometry(MEASURE_SIZES.rodIn * k, MEASURE_SIZES.rodIn * k, 1, 10, 1), overlay(colors.line));
    const ball = new SphereGeometry(MEASURE_SIZES.ballIn * k, 14, 10);
    this.ends = [new Mesh(ball, overlay(colors.line)), new Mesh(ball.clone(), overlay(colors.line))];
    this.legMat = new LineDashedMaterial({ color: colors.line, dashSize: MEASURE_SIZES.dashIn[0] * k, gapSize: MEASURE_SIZES.dashIn[1] * k, depthTest: false, transparent: true, opacity: 0.85 });
    this.legs = new Line(new BufferGeometry(), this.legMat);
    for (const o of [this.rod, ...this.ends, this.legs]) {
      o.renderOrder = RENDER_ORDER;
      this.line.add(o);
    }

    // the marker: built at the origin facing +x in the floor plane (world x, -z), placed by its group's matrix
    const ring = new Mesh(new RingGeometry((MANUAL_MARKER.ringIn - 0.8) * k, MANUAL_MARKER.ringIn * k, 48), overlay(colors.marker, 0.9));
    ring.rotation.x = -Math.PI / 2;
    const shaft = new Shape();
    const w = 0.5 * k;
    const r0 = MANUAL_MARKER.ringIn * k;
    const r1 = (MANUAL_MARKER.tipIn - MANUAL_MARKER.handleIn) * k;
    shaft.moveTo(r0, -w);
    shaft.lineTo(r1, -w);
    shaft.lineTo(r1, w);
    shaft.lineTo(r0, w);
    shaft.closePath();
    this.arrow = new Mesh(new ShapeGeometry(shaft), overlay(colors.marker, 0.9));
    this.arrow.rotation.x = -Math.PI / 2;
    this.tipHandle = new Mesh(new CircleGeometry(MANUAL_MARKER.handleIn * k, 24), overlay(colors.marker, 0.9));
    this.tipHandle.rotation.x = -Math.PI / 2;
    this.tipHandle.position.set(MANUAL_MARKER.tipIn * k, 0, 0);
    for (const o of [ring, this.arrow, this.tipHandle]) {
      o.renderOrder = RENDER_ORDER;
      this.marker.add(o);
    }

    this.line.visible = false;
    this.marker.visible = false;
    this.root.add(this.line, this.marker);
  }

  /** Draws `d` (hides what it leaves out). Returns the line's spec (world meters) for the label, or null. */
  update(d: MeasureDraw): DimensionSpec | null {
    const spec = d.line ? dimensionSpec(d.line.from, d.line.to, d.S) : null;
    this.line.visible = !!spec;
    if (spec) {
      const a = new Vector3(...spec.from);
      const b = new Vector3(...spec.to);
      const along = b.clone().sub(a);
      const len = along.length();
      this.rod.position.copy(a).addScaledVector(along, 0.5);
      this.rod.scale.set(1, len, 1);
      this.rod.quaternion.copy(new Quaternion().setFromUnitVectors(UP, along.normalize()));
      this.ends[0].position.copy(a);
      this.ends[1].position.copy(b);
      this.legs.geometry.dispose();
      this.legs.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([...spec.from, ...spec.corner, ...spec.to], 3));
      this.legs.computeLineDistances();
    }
    const m = d.manual;
    this.marker.visible = !!m && [m.x, m.y, m.heading].every(Number.isFinite);
    if (m && this.marker.visible) {
      const p = pedroToWorld(d.S, [m.x, m.y, MEASURE_SIZES.liftIn]);
      this.marker.position.set(p[0], p[1], p[2]);
      // Pedro heading counter-clockwise from +x is a turn about world +y (sceneFrame.ts)
      this.marker.rotation.set(0, m.heading, 0);
    }
    return spec;
  }

  /** New theme colors. */
  recolor(colors: MeasureColors): void {
    for (const o of [this.rod, ...this.ends]) (o.material as MeshBasicMaterial).color.set(colors.line);
    this.legMat.color.set(colors.line);
    this.marker.traverse((o: Object3D) => {
      if (o instanceof Mesh) (o.material as MeshBasicMaterial).color.set(colors.marker);
    });
  }

  /** Frees every geometry and material and leaves the scene. */
  dispose(): void {
    this.root.removeFromParent();
    disposeObject(this.root);
  }
}
