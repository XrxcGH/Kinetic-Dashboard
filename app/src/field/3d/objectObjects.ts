// The three.js objects of the 3D Field page's Objects list (ROBOT3D-SPEC §3b; item 8 plan S26, C14): one object per
// shown entry of `objectStore.ts`, built from the robot store's topics and values, in the scene frame of `sceneFrame.ts`
// (a pose topic in its meta.frame, else the app's Field frame; Pedro and FTC exactly like the pose layers).
//
// - Robot: a solid box the size of the robot shown (the box, or the loaded model's bounds: `robotShapeOf`) with its
//   edges and a front marker, in the object's color. Ghost: the same box, see-through. Both are built in robot inches
//   under the pose's matrix (`poseMatrix`), as `poseObjects.ts` builds its ghosts.
// - Trajectory: a ribbon on the floor (`planObjects.ts` ribbonVertices and ribbonArrowHead, a little higher than the
//   planned routes so the two never fight), from a path value or a route plan's drive steps.
// - Component set: a small box per part (`objectTypes.ts` componentPoses: robot inches and yaw), placed under its robot
//   object's matrix, else the main robot pose's.
// - The list sits outside the layer registry (amendment W18-e: `layers.ts` LAYER_IDS stay as they are): the page adds
//   `ObjectList.root` to its scene and calls `sync` when the list, the values, or the robot shape change.
// - One three.js object per shown entry; a hidden entry has none, and a deleted or hidden one is freed at once
//   (`renderer.ts` disposeObject). An object is rebuilt only when what it is built from changes (its color, the robot's
//   shape, or a trajectory's or component set's value); a robot or ghost only moves with its pose.
// - Labels are DOM chips (C14): `labels()` lists them with world anchors, each with the object's name (the panel and the
//   chip also show its icon), so no object is told apart by color alone. `layoutObjectLabels` lays them out the way
//   `labels.ts` layoutLabels does (its projection, candidates, Placer, and readableInk), with two more rings of spots
//   farther out: an object often stands where the robot and its points already have their labels.
//
// 8 S27 adds drawers for its types with `registerObjectDrawer`.
//
// Node-importable: three's DOM-free classes and pure modules only, relative runtime imports with .ts, no DOM.
import {
  Box3, BoxGeometry, BufferGeometry, DoubleSide, EdgesGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Matrix4, Mesh,
  MeshBasicMaterial, type Object3D,
} from 'three';
import type { TopicInfo } from '../../../shared/protocol.ts';
import { LABEL_GAP_PX, candidatesAround, projectInto, type LabelTools, type Mat4 as LabelMat4, type PlacedLabel, type SceneLabel, type ViewPoint } from './labels.ts';
import { ribbonArrowHead, ribbonVertices } from './planObjects.ts';
import { disposeObject } from './renderer.ts';
import { frameToWorld, poseMatrix, transformPoint, type FieldFrame, type Mat4, type ScenePose, type Vec3 } from './sceneFrame.ts';
import type { ObjectEntry } from './objectStore.ts';
import { componentPoses, frameOfTopic, objectType, poseOf, trajectoryPaths } from './objectTypes.ts';

// ---------------------------------------------------------------------------------------------------------------
// Inputs (pure)
// ---------------------------------------------------------------------------------------------------------------

/** What the objects read: the robot store's topics and values (live or replay), the field, and the main pose. */
export interface ObjectSceneInput {
  topics: Readonly<Record<string, TopicInfo>>;
  values: Readonly<Record<string, unknown>>;
  /** The field side (in). */
  S: number;
  /** The frame of a topic without meta.frame (the app's Field frame). */
  frame: FieldFrame;
  /** The main robot pose (a component set without a robot object moves with it), or null. */
  main: { pose: ScenePose; frame: FieldFrame } | null;
}

/** The robot's size: its bounds in robot inches (+X forward, +Y left, +Z up, from the tracking point). */
export interface RobotShape {
  min: Vec3;
  max: Vec3;
}

/** The default shape: an 18 in cube's footprint, 6 in tall (the box robot with no robot configuration). */
export const DEFAULT_ROBOT_SHAPE: RobotShape = { min: [-9, -9, 0], max: [9, 9, 6] };

/** A key that changes with the shape. */
export function shapeKey(s: RobotShape): string {
  return [...s.min, ...s.max].map((v) => Math.round(v * 100) / 100).join(',');
}

const _inv = new Matrix4();
const _m = new Matrix4();
const _box = new Box3();

/**
 * The bounds of a robot (the box or a model) in its own inches: every shown mesh under `root`, relative to `root`, so
 * the pose it stands at does not matter. Null when it has no mesh.
 */
export function robotShapeOf(root: Object3D | null | undefined): RobotShape | null {
  if (!root) return null;
  root.updateWorldMatrix(true, true);
  _inv.copy(root.matrixWorld).invert();
  const out = new Box3();
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || !mesh.geometry || !isShown(mesh, root)) return;
    const g = mesh.geometry as BufferGeometry;
    if (!g.boundingBox) g.computeBoundingBox();
    if (!g.boundingBox || g.boundingBox.isEmpty()) return;
    _m.multiplyMatrices(_inv, mesh.matrixWorld);
    _box.copy(g.boundingBox).applyMatrix4(_m);
    out.union(_box);
  });
  if (out.isEmpty()) return null;
  const r = (v: number) => Math.round(v * 1000) / 1000 + 0;
  return { min: [r(out.min.x), r(out.min.y), r(Math.max(0, out.min.z))], max: [r(out.max.x), r(out.max.y), r(out.max.z)] };
}

function isShown(o: Object3D, root: Object3D): boolean {
  for (let p: Object3D | null = o; p && p !== root; p = p.parent) if (!p.visible) return false;
  return true;
}

/** The object's pose matrix (robot inches to world meters) from its topic now, or null with no pose. */
export function entryPoseMatrix(entry: Pick<ObjectEntry, 'topic'>, input: ObjectSceneInput): Mat4 | null {
  const pose = poseOf(input.values[entry.topic]);
  if (!pose) return null;
  return poseMatrix(frameOfTopic(input.topics[entry.topic], input.frame), input.S, pose);
}

// ---------------------------------------------------------------------------------------------------------------
// Drawers (one per draw kind; 8 S27 registers more)
// ---------------------------------------------------------------------------------------------------------------

/** What a drawer gets: the inputs, the robot shape, and the matrices of the robot objects placed this sync. */
export interface ObjectDrawContext {
  input: ObjectSceneInput;
  shape: RobotShape;
  /** The pose matrix of a robot object (by id), or of the main robot pose (null id); null when it has none now. */
  robotMatrix(id: string | null): Mat4 | null;
}

export interface ObjectDrawer {
  /** What the object is built from: it is rebuilt when any of these change (compared one by one with ===). */
  deps(entry: ObjectEntry, ctx: ObjectDrawContext): readonly unknown[];
  /** Builds the object (in world coordinates, or with `matrixAutoUpdate` off and its matrix set by `place`). */
  build(entry: ObjectEntry, ctx: ObjectDrawContext): Object3D;
  /** Places the object now; returns its label's anchor (world meters), or null to hide it (nothing to draw now). */
  place(object: Object3D, entry: ObjectEntry, ctx: ObjectDrawContext): Vec3 | null;
}

/** How far above the top of a box an object's label sits (in). */
export const OBJECT_LABEL_LIFT_IN = 3;
/** Opacity of a robot's fill and a ghost's. */
export const ROBOT_FILL_OPACITY = 0.6;
export const GHOST_FILL_OPACITY = 0.22;
/** A trajectory's ribbon: width and height above the tiles (in); above the planned routes (0.15 in) and the trail (0.3 in). */
export const OBJECT_RIBBON = { widthIn: 2, liftIn: 0.45 } as const;
export const OBJECT_RIBBON_OPACITY = 0.85;
/** A component set's part: a cube this many inches on a side. */
export const COMPONENT_BOX_IN = 3;

function poseRoot(name: string): Group {
  const g = new Group();
  g.name = name;
  g.matrixAutoUpdate = false;
  g.visible = false;
  return g;
}

/** A box in robot inches between `min` and `max`: a fill, its edges, and (for a robot) a front marker on its top. */
function boxObject(shape: RobotShape, color: string, ghost: boolean, name: string): Group {
  const root = poseRoot(name);
  const [x0, y0, z0] = shape.min;
  const [x1, y1, z1] = shape.max;
  const l = Math.max(0.5, x1 - x0);
  const w = Math.max(0.5, y1 - y0);
  const h = Math.max(0.5, z1 - z0);
  const geo = new BoxGeometry(l, w, h);
  const fill = new Mesh(geo, new MeshBasicMaterial({ color, transparent: true, opacity: ghost ? GHOST_FILL_OPACITY : ROBOT_FILL_OPACITY, depthWrite: !ghost }));
  fill.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  fill.name = `${name}.fill`;
  const edges = new LineSegments(new EdgesGeometry(geo), new LineBasicMaterial({ color, transparent: ghost, opacity: ghost ? 0.7 : 1 }));
  edges.position.copy(fill.position);
  edges.name = `${name}.edges`;
  root.add(fill, edges);
  if (!ghost) {
    // the front marker: a flat triangle on the top, pointing forward (+X)
    const cy = (y0 + y1) / 2;
    const tri = new BufferGeometry();
    tri.setAttribute('position', new Float32BufferAttribute([x1 - 0.5, cy, z1 + 0.05, x1 - l * 0.35, cy + w * 0.25, z1 + 0.05, x1 - l * 0.35, cy - w * 0.25, z1 + 0.05], 3));
    tri.setIndex([0, 1, 2]);
    const front = new Mesh(tri, new MeshBasicMaterial({ color, side: DoubleSide }));
    front.name = `${name}.front`;
    root.add(front);
  }
  return root;
}

function boxLabelAnchor(m: Mat4, shape: RobotShape): Vec3 {
  const cx = (shape.min[0] + shape.max[0]) / 2;
  const cy = (shape.min[1] + shape.max[1]) / 2;
  return transformPoint(m, [cx, cy, shape.max[2] + OBJECT_LABEL_LIFT_IN]);
}

function poseDrawer(ghost: boolean): ObjectDrawer {
  return {
    deps: (e, ctx) => [e.color, shapeKey(ctx.shape)],
    build: (e, ctx) => boxObject(ctx.shape, e.color, ghost, `field3d.object.${e.id}`),
    place(o, e, ctx) {
      const m = entryPoseMatrix(e, ctx.input);
      if (!m) return null;
      o.matrix.fromArray(m);
      o.matrixWorldNeedsUpdate = true;
      return boxLabelAnchor(m, ctx.shape);
    },
  };
}

/** The trajectory's ribbon pieces and arrowheads (world), and the label anchor at its end; null when it has no path. */
export function trajectoryGeometry(entry: Pick<ObjectEntry, 'topic'>, input: ObjectSceneInput): { pieces: { positions: Float32Array; indices: number[] }[]; arrows: Float32Array[]; end: Vec3 } | null {
  const { paths, frame } = trajectoryPaths(input.topics[entry.topic], input.values[entry.topic], input.frame);
  const pieces: { positions: Float32Array; indices: number[] }[] = [];
  const arrows: Float32Array[] = [];
  let end: Vec3 | null = null;
  for (const p of paths) {
    const r = ribbonVertices(p, frame, input.S, OBJECT_RIBBON);
    if (!r.indices.length) continue;
    pieces.push({ positions: r.positions, indices: r.indices });
    const a = ribbonArrowHead(p, frame, input.S, OBJECT_RIBBON);
    if (a) arrows.push(a);
    end = frameToWorld(frame, input.S, [p[p.length - 2], p[p.length - 1], OBJECT_RIBBON.liftIn + OBJECT_LABEL_LIFT_IN]);
  }
  return end ? { pieces, arrows, end } : null;
}

function ribbonMesh(positions: Float32Array, indices: number[], color: string, name: string): Mesh {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeBoundingSphere();
  const m = new MeshBasicMaterial({ color, transparent: true, opacity: OBJECT_RIBBON_OPACITY, side: DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const mesh = new Mesh(g, m);
  mesh.name = name;
  return mesh;
}

/** A key that changes with what a trajectory draws (its paths and frame), so a value sent again unchanged keeps the ribbon. */
function trajectoryKey(entry: Pick<ObjectEntry, 'topic'>, input: ObjectSceneInput): string {
  const { paths, frame } = trajectoryPaths(input.topics[entry.topic], input.values[entry.topic], input.frame);
  return `${frame}|${input.S}|${paths.map((p) => p.join(',')).join(';')}`;
}

const trajectoryDrawer: ObjectDrawer = {
  deps: (e, ctx) => [e.color, trajectoryKey(e, ctx.input)],
  build(e, ctx) {
    const g = new Group();
    g.name = `field3d.object.${e.id}`;
    const geo = trajectoryGeometry(e, ctx.input);
    g.userData = { end: geo?.end ?? null };
    geo?.pieces.forEach((p, i) => g.add(ribbonMesh(p.positions, p.indices, e.color, `${g.name}.ribbon.${i}`)));
    geo?.arrows.forEach((a, i) => g.add(ribbonMesh(a, [0, 1, 2], e.color, `${g.name}.arrow.${i}`)));
    return g;
  },
  place(o) {
    const end = (o.userData as { end: Vec3 | null }).end;
    return end && o.children.length ? end : null;
  },
};

const componentsDrawer: ObjectDrawer = {
  deps: (e, ctx) => [e.color, componentPoses(ctx.input.values[e.topic]).map((p) => `${p.x},${p.y},${p.z},${p.yaw}`).join(';')],
  build(e, ctx) {
    const root = poseRoot(`field3d.object.${e.id}`);
    const parts = componentPoses(ctx.input.values[e.topic]);
    const half = COMPONENT_BOX_IN / 2;
    parts.forEach((p, i) => {
      const part = boxObject({ min: [-half, -half, -half], max: [half, half, half] }, e.color, false, `${root.name}.part.${i}`);
      part.matrixAutoUpdate = true;
      part.visible = true;
      part.position.set(p.x, p.y, p.z);
      part.rotation.set(0, 0, p.yaw);
      root.add(part);
    });
    root.userData = { top: parts.reduce((t, p) => Math.max(t, p.z + half), -Infinity) };
    return root;
  },
  place(o, e, ctx) {
    const m = ctx.robotMatrix(e.robotId);
    if (!m || !o.children.length) return null;
    o.matrix.fromArray(m);
    o.matrixWorldNeedsUpdate = true;
    const top = (o.userData as { top: number }).top;
    const first = o.children[0].position;
    return transformPoint(m, [first.x, first.y, (Number.isFinite(top) ? top : 0) + OBJECT_LABEL_LIFT_IN]);
  },
};

/** The drawers by draw kind (`objectTypes.ts` ObjectTypeDef.draw). */
export const OBJECT_DRAWERS: Record<string, ObjectDrawer> = {
  robot: poseDrawer(false),
  ghost: poseDrawer(true),
  trajectory: trajectoryDrawer,
  components: componentsDrawer,
};

/** Adds or replaces a drawer (8 S27). */
export function registerObjectDrawer(draw: string, drawer: ObjectDrawer): void {
  OBJECT_DRAWERS[draw] = drawer;
}

/** The drawer of an entry's type, or undefined (an unknown type draws nothing). */
export function drawerOf(entry: Pick<ObjectEntry, 'type'>): ObjectDrawer | undefined {
  const def = objectType(entry.type);
  return def ? OBJECT_DRAWERS[def.draw] : undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// The list (three.js; no DOM)
// ---------------------------------------------------------------------------------------------------------------

/** The label priority of an object: under the robot (100) and the ghosts (80), over the routes (50). */
export const OBJECT_LABEL_PRIO = 60;

interface Slot {
  entry: ObjectEntry;
  object: Object3D;
  deps: readonly unknown[];
  anchor: Vec3 | null;
}

const sameDeps = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** The objects of the list under one group (`root`): `sync` builds, moves, and frees them; `labels` lists their labels. */
export class ObjectList {
  readonly root = new Group();
  private readonly slots = new Map<string, Slot>();
  private order: string[] = [];
  private disposed = false;

  constructor() {
    this.root.name = 'field3d.objects';
  }

  /** The three.js object of an entry (for tests), or undefined. */
  objectOf(id: string): Object3D | undefined {
    return this.slots.get(id)?.object;
  }

  /** How many objects are built now (one per shown entry of a known type). */
  get size(): number {
    return this.slots.size;
  }

  /** Brings the objects in line with the list and places them from the inputs. */
  sync(entries: readonly ObjectEntry[], input: ObjectSceneInput, shape: RobotShape = DEFAULT_ROBOT_SHAPE): void {
    if (this.disposed) return;
    const shown = entries.filter((e) => e.visible && drawerOf(e));
    const keep = new Set(shown.map((e) => e.id));
    for (const [id, slot] of this.slots) if (!keep.has(id)) this.free(id, slot);
    // robot objects first, so a component set finds its robot's matrix in the same sync
    const robotMatrices = new Map<string, Mat4 | null>();
    const main = input.main ? poseMatrix(input.main.frame, input.S, input.main.pose) : null;
    const ctx: ObjectDrawContext = {
      input,
      shape,
      robotMatrix: (id) => (id === null ? main : robotMatrices.get(id) ?? null),
    };
    for (const e of entries) if (objectType(e.type)?.draw === 'robot') robotMatrices.set(e.id, e.visible ? entryPoseMatrix(e, input) : null);
    for (const e of shown) {
      const drawer = drawerOf(e) as ObjectDrawer;
      const deps = drawer.deps(e, ctx);
      let slot = this.slots.get(e.id);
      if (!slot || !sameDeps(slot.deps, deps)) {
        if (slot) this.free(e.id, slot);
        const object = drawer.build(e, ctx);
        this.root.add(object);
        slot = { entry: e, object, deps, anchor: null };
        this.slots.set(e.id, slot);
      }
      slot.entry = e;
      slot.anchor = drawer.place(slot.object, e, ctx);
      slot.object.visible = !!slot.anchor;
    }
    this.order = shown.map((e) => e.id);
  }

  /** The labels of the objects drawn now, in list order: the name, at the anchor, in the object's color. */
  labels(): SceneLabel[] {
    const out: SceneLabel[] = [];
    for (const id of this.order) {
      const s = this.slots.get(id);
      if (!s || !s.anchor) continue;
      out.push({ id: `obj:${id}`, kind: 'object', text: s.entry.label, at: s.anchor, color: s.entry.color, prio: OBJECT_LABEL_PRIO });
    }
    return out;
  }

  private free(id: string, slot: Slot) {
    slot.object.removeFromParent();
    disposeObject(slot.object);
    this.slots.delete(id);
  }

  /** Frees every object and takes the group out of the scene. Safe to call twice. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const [id, slot] of [...this.slots]) this.free(id, slot);
    this.root.removeFromParent();
    this.root.clear();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Label layout (pure; the page passes the Placer and readableInk, as for labels.ts)
// ---------------------------------------------------------------------------------------------------------------

/** Candidate top-left corners for an object's chip: `labels.ts` candidatesAround, then two rings farther out. */
export function objectLabelCandidates(ax: number, ay: number, w: number, h: number): [number, number][] {
  return [...candidatesAround(ax, ay, w, h), ...candidatesAround(ax, ay, w, h, LABEL_GAP_PX + h + 4), ...candidatesAround(ax, ay, w, h, LABEL_GAP_PX + 2 * (h + 4))];
}

const _vpt: ViewPoint = { x: 0, y: 0, depth: 0 };

/**
 * Lays the object labels out on a w x h view, as `labels.ts` layoutLabels does (anchors behind the camera or off the
 * view are left out; the placer keeps each chip inside the view and off the others, or drops it), with the farther
 * candidates above. Refills and returns `out`.
 */
export function layoutObjectLabels(labels: readonly SceneLabel[], vp: LabelMat4, w: number, h: number, tools: LabelTools, out: PlacedLabel[] = []): PlacedLabel[] {
  out.length = 0;
  if (!(w > 0) || !(h > 0)) return out;
  const em = tools.em ?? 11;
  for (const l of labels) {
    if (!l.text || !projectInto(vp, l.at, w, h, _vpt)) continue;
    const { w: cw, h: ch } = tools.measure(l.text);
    const ink = tools.readableInk(l.color, tools.bg, tools.ink);
    tools.placer.label({
      prio: l.prio,
      w: cw,
      h: ch,
      em,
      group: `field3d:${l.kind}`,
      cands: objectLabelCandidates(_vpt.x, _vpt.y, cw, ch),
      lineCost: 0.5,
      maxCost: 4,
      keep: !!l.keep,
      draw: (box) => {
        out.push({ id: l.id, kind: l.kind, text: l.text, x: box.x, y: box.y, w: box.w, h: box.h, ink, bg: tools.bg, border: l.color });
      },
    });
  }
  return out;
}
