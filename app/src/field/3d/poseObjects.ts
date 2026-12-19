// Pose objects in the 3D field (ROBOT3D-SPEC §3, the robot row; item 8 plan S12): the robot at the main pose, the
// vision, target, and start ghosts, and the trail.
//
// - Main pose: `robot/poseRank.ts` `mainPoseTopic` (the Field widget's rule). Vision ghost: `autoCompareTopic` (the
//   visionPose topic unless it is the main pose). Target ghost: the targetPose role, else Kinetic Auto's Field/Target.
//   Start ghost: the main pose when the last OpMode started (`robot/poseTrail.ts` `getStartPose`). Trail: the main
//   pose's history (`getTrail`), the last `seconds` of it. Any topic can be overridden.
// - Every pose is [x, y, heading] in its topic's frame (meta.frame, else the frame given, else Pedro), inches and
//   radians, placed through `sceneFrame.ts` (Pedro or FTC inches, z up, to three's world), so the 3D view honors the
//   frame exactly like the 2D field.
// - Ghosts are dashed outlines of the robot box (no fill) with a front marker, each with its own label ("Vision pose",
//   "Target pose", "Start pose") and color, so a ghost is never told apart by color alone. The vision ghost fades and
//   hides as the caller says (`ghostState`: pass the Field widget's rule from a page; `field/` never imports widgets).
// - The robot itself is a `robotMesh.ts` `RobotMesh` (model or box) owned by `PoseObjects`.
// - The 3D pose source (r3-posesrc, QB-G46 and G47): `poseRank.ts` `poseSource3d` may name another main pose and a
//   second pose (the ghost: G47's estimate when the truth is the main robot). The ghost is a dimmed copy of the robot
//   shown (the imported model, else the box), so it reads as the same robot at another pose; the legend on the page
//   says which is which. The copy shares the robot's geometry and holds its own see-through materials.
// - Actual and estimate (f-pose, field/poseStyle.ts, the same look as the 2D field): when the pose source pairs them
//   (`paired`), the main robot is the actual pose and the copy its estimate, labeled with poseStyle's words. The copy
//   is ESTIMATE_OPACITY see-through and carries a dashed outline of the robot box, like the 2D estimate.
//
// The trail source has the shape of `robot/poseTrail.ts`'s exports (`getTrail`, `getStartPose`), so a page passes that
// module; this file never imports it at run time (it listens to the robot store), which keeps it node-importable: three's
// DOM-free classes and pure modules only, relative runtime imports with .ts.
import {
  BoxGeometry, BufferGeometry, EdgesGeometry, Float32BufferAttribute, Group, InstancedMesh, Line, LineBasicMaterial, LineDashedMaterial,
  LineLoop, LineSegments, Mesh, type Color, type Material, type Object3D,
} from 'three';
import { AUTO_TOPICS, resolveRoleTopic, type TopicInfo } from '../../../shared/protocol.ts';
import type { Palette } from '../../lib/canvas.ts';
import { autoCompareTopic, poseSource3d } from '../../robot/poseRank.ts';
import type { PosePoint } from '../../robot/poseTrail.ts';
import { ESTIMATE_LINE_OPACITY, ESTIMATE_OPACITY, POSE_KIND_WORD } from '../poseStyle.ts';
import { asFieldFrame } from '../routePlan.ts';
import type { LayerImpl } from './layers.ts';
import { disposeObject } from './renderer.ts';
import { frontMarkerPoints, type RobotBoxDims, type RobotMesh } from './robotMesh.ts';
import { frameToWorld, poseMatrix, poseToWorld, type FieldFrame, type Mat4, type ScenePose, type WorldPose } from './sceneFrame.ts';

// ---------------------------------------------------------------------------------------------------------------
// Which poses (pure)
// ---------------------------------------------------------------------------------------------------------------

export type GhostKind = 'vision' | 'target' | 'start';
/** 'ghost': the second pose of the 3D pose source, drawn as a dimmed copy of the robot (r3-posesrc). */
export type PoseObjectId = 'robot' | GhostKind | 'ghost';

export const GHOST_KINDS: readonly GhostKind[] = ['vision', 'target', 'start'];

/** Labels for the pose objects (sentence case; the 3D page shows them as DOM labels). */
export const POSE_OBJECT_LABEL: Readonly<Record<PoseObjectId, string>> = {
  robot: 'Robot',
  vision: 'Vision pose',
  target: 'Target pose',
  start: 'Start pose',
  ghost: 'Ghost',
};

/** The opacity of the robot copy drawn at the ghost pose (r3-posesrc): the estimate's see-through body (poseStyle.ts). */
export const MODEL_GHOST_OPACITY = ESTIMATE_OPACITY;

type TopicMap = Record<string, TopicInfo>;

export interface PoseTopicChoice {
  main?: string;
  vision?: string;
  target?: string;
  /** The second pose drawn as a dimmed robot copy (present only when there is one). */
  ghost?: string;
  /** The main pose is the actual pose and the ghost its estimate (present only when true; f-pose). */
  paired?: boolean;
}

/**
 * The pose topics: the main pose (the 3D pose source, else poseRank's), the vision ghost's, the target ghost's, and
 * the pose source's ghost. A ghost is never the main pose, and the robot copy wins over a dashed ghost on its topic.
 */
export function poseTopicsOf(topics: TopicMap, override: PoseTopicChoice = {}): PoseTopicChoice {
  const source = poseSource3d(topics);
  const main = override.main ?? source.main;
  const ghost0 = override.ghost ?? source.ghost;
  const ghost = ghost0 && ghost0 !== main ? ghost0 : undefined;
  const vision = override.vision ?? autoCompareTopic(topics);
  const target = override.target ?? resolveRoleTopic(topics, 'targetPose') ?? (topics[AUTO_TOPICS.target] ? AUTO_TOPICS.target : undefined);
  const out: PoseTopicChoice = {
    main,
    vision: vision && vision !== main && vision !== ghost ? vision : undefined,
    target: target && target !== main && target !== ghost ? target : undefined,
  };
  if (ghost) out.ghost = ghost;
  // the pairing holds only for the pose source's own main and ghost (an override names other poses)
  if (ghost && source.paired && main === source.main && ghost === source.ghost) out.paired = true;
  return out;
}

/** A pose value [x, y, heading?] (inches, radians) as a scene pose, or null when it is not one. */
export function readPose(v: unknown): ScenePose | null {
  if (!Array.isArray(v) || v.length < 2) return null;
  const [x, y, h] = v as unknown[];
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y, heading: typeof h === 'number' && Number.isFinite(h) ? h : 0 };
}

/** The frame a topic's numbers are in: its meta.frame, else `fallback` (the app's Field frame; Pedro by default). */
export function topicFrame(topic: TopicInfo | undefined, fallback: FieldFrame = 'pedro'): FieldFrame {
  return asFieldFrame(topic?.meta?.frame) ?? fallback;
}

/** The parts of `robot/poseTrail.ts` the pose objects read (pass the module itself). */
export interface PoseTrailSource {
  getTrail(name: string): readonly PosePoint[];
  getStartPose(name: string): PosePoint | undefined;
}

export interface GhostShow {
  show: boolean;
  /** 0 to 1. */
  alpha: number;
}

export interface PoseSceneInput {
  topics: TopicMap;
  values: Record<string, unknown>;
  /** The field side (in). */
  S: number;
  /** The frame of a topic without meta.frame (default Pedro). */
  frame?: FieldFrame;
  /** Topic overrides (a pose picker); unset ones follow the rules above. */
  override?: PoseTopicChoice;
  /** Whether a ghost shows and how solid (default: shown, solid). */
  ghostState?: (kind: GhostKind, topic: string) => GhostShow;
}

/** One placed pose object. */
export interface PoseObjectSpec {
  id: PoseObjectId;
  topic: string;
  frame: FieldFrame;
  /** The pose in `frame` (inches, radians). */
  pose: ScenePose;
  /** Robot-frame inches to world meters (`sceneFrame.poseMatrix`). */
  matrix: Mat4;
  world: WorldPose;
  alpha: number;
  label: string;
}

function spec(id: PoseObjectId, topic: string, frame: FieldFrame, S: number, pose: ScenePose, alpha: number, label: string = POSE_OBJECT_LABEL[id]): PoseObjectSpec {
  return { id, topic, frame, pose, matrix: poseMatrix(frame, S, pose), world: poseToWorld(frame, S, pose), alpha, label };
}

/**
 * The pose objects to draw now, robot first: the main pose, then the vision and target ghosts, the pose source's
 * ghost (the robot copy), and the start ghost, each that has a pose.
 * The start ghost is the main pose at the last OpMode start, in the main pose's frame.
 */
export function poseObjectSpecs(input: PoseSceneInput, trails?: PoseTrailSource | null): PoseObjectSpec[] {
  const { topics, values, S } = input;
  const choice = poseTopicsOf(topics, input.override);
  const frameOf = (name: string) => topicFrame(topics[name], input.frame ?? 'pedro');
  const show = (kind: GhostKind, topic: string): GhostShow => {
    const g = input.ghostState?.(kind, topic) ?? { show: true, alpha: 1 };
    return { show: !!g.show, alpha: Number.isFinite(g.alpha) ? Math.min(1, Math.max(0, g.alpha)) : 1 };
  };
  const out: PoseObjectSpec[] = [];
  const main = choice.main;
  if (main) {
    const p = readPose(values[main]);
    if (p) out.push(spec('robot', main, frameOf(main), S, p, 1, choice.paired ? POSE_KIND_WORD.actual : undefined));
  }
  for (const kind of ['vision', 'target'] as const) {
    const topic = choice[kind];
    if (!topic) continue;
    const p = readPose(values[topic]);
    if (!p) continue;
    const g = show(kind, topic);
    if (g.show) out.push(spec(kind, topic, frameOf(topic), S, p, g.alpha));
  }
  if (choice.ghost) {
    const p = readPose(values[choice.ghost]);
    if (p) out.push(spec('ghost', choice.ghost, frameOf(choice.ghost), S, p, 1, choice.paired ? POSE_KIND_WORD.estimate : undefined));
  }
  if (main && trails) {
    const sp = trails.getStartPose(main);
    if (sp && Number.isFinite(sp.x) && Number.isFinite(sp.y)) {
      const g = show('start', main);
      if (g.show) out.push(spec('start', main, frameOf(main), S, { x: sp.x, y: sp.y, heading: Number.isFinite(sp.h) ? sp.h : 0 }, g.alpha));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Trails (pure)
// ---------------------------------------------------------------------------------------------------------------

export interface TrailOptions {
  /** Seconds of history drawn (default 10; 0 = everything kept). */
  seconds?: number;
  /** Height above the tile top (in), so the line never fights the floor (default 0.3). */
  liftIn?: number;
  /** The most points drawn; longer trails are thinned evenly (default 2000). */
  maxPoints?: number;
}

export const TRAIL_DEFAULTS: Readonly<Required<TrailOptions>> = { seconds: 10, liftIn: 0.3, maxPoints: 2000 };

/** World positions (meters; x, y, z per point) of a trail's last `seconds`, in `frame`, thinned to `maxPoints`. */
export function trailWorldPositions(points: readonly PosePoint[], frame: FieldFrame, S: number, opts: TrailOptions = {}): Float32Array {
  const seconds = opts.seconds ?? TRAIL_DEFAULTS.seconds;
  const lift = opts.liftIn ?? TRAIL_DEFAULTS.liftIn;
  const max = Math.max(2, Math.floor(opts.maxPoints ?? TRAIL_DEFAULTS.maxPoints));
  if (points.length < 2) return new Float32Array(0);
  let first = 0;
  if (seconds > 0) {
    const from = points[points.length - 1].t - seconds * 1000;
    while (first < points.length - 1 && points[first].t < from) first++;
  }
  const n = points.length - first;
  if (n < 2) return new Float32Array(0);
  const step = n > max ? (n - 1) / (max - 1) : 1;
  const count = n > max ? max : n;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const p = points[first + Math.round(i * step)];
    const w = frameToWorld(frame, S, [p.x, p.y, lift]);
    out[i * 3] = w[0];
    out[i * 3 + 1] = w[1];
    out[i * 3 + 2] = w[2];
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Colors (pure)
// ---------------------------------------------------------------------------------------------------------------

export interface PoseColors {
  /** The trail (--accent), the ghosts (vision: the second data color, target: --warn, start: --muted). */
  trail: string;
  vision: string;
  target: string;
  start: string;
}

/** The pose colors from the theme palette (`poseColorsFrom(palette())`; recolor on a theme change). */
export function poseColorsFrom(P: Pick<Palette, 'accent' | 'alt' | 'warn' | 'muted'>): PoseColors {
  return { trail: P.accent, vision: P.alt, target: P.warn, start: P.muted };
}

// ---------------------------------------------------------------------------------------------------------------
// The objects (three.js; no DOM)
// ---------------------------------------------------------------------------------------------------------------

/** Data on every ghost (`object.userData`), for labels. */
export interface GhostUserData {
  kind: GhostKind;
  label: string;
  topic: string;
}

interface Ghost {
  root: Group;
  materials: LineDashedMaterial[];
}

function buildGhost(kind: GhostKind, dims: RobotBoxDims, color: string): Ghost {
  const g = dashedBox(`robot3d.ghost.${kind}`, dims, color, 1);
  g.root.userData = { kind, label: POSE_OBJECT_LABEL[kind], topic: '' } satisfies GhostUserData;
  return g;
}

/** A dashed outline of the robot box with its front marker (hidden until placed). */
function dashedBox(name: string, dims: RobotBoxDims, color: string, opacity: number): Ghost {
  const root = new Group();
  root.name = name;
  root.matrixAutoUpdate = false;
  root.visible = false;
  const mat = () => new LineDashedMaterial({ color, dashSize: 2, gapSize: 1.25, transparent: true, opacity });
  const box = new BoxGeometry(dims.outer.l, dims.outer.w, dims.heightIn);
  const edges = new LineSegments(new EdgesGeometry(box), mat());
  box.dispose();
  edges.position.set(dims.center.x, dims.center.y, dims.heightIn / 2);
  edges.computeLineDistances();
  edges.name = `${root.name}.outline`;
  const tri = new BufferGeometry();
  tri.setAttribute('position', new Float32BufferAttribute(frontMarkerPoints(dims).flat(), 3));
  const front = new LineLoop(tri, mat());
  front.computeLineDistances();
  front.name = `${root.name}.front`;
  root.add(edges, front);
  return { root, materials: [edges.material as LineDashedMaterial, front.material as LineDashedMaterial] };
}

// ---------------------------------------------------------------------------------------------------------------
// The robot copy at the ghost pose (r3-posesrc; three.js, no DOM)
// ---------------------------------------------------------------------------------------------------------------

/** A source material and its dimmed copy (the copy follows the source's color: an alliance or theme change). */
export interface DimmedMaterial {
  from: Material;
  to: Material;
}

/** Data on the robot copy (`object.userData`), for labels and tests. */
export interface ModelGhostUserData {
  label: string;
  topic: string;
}

/**
 * A see-through copy of a robot (`RobotMesh.root`): the same tree of meshes and lines on the same geometry, each
 * material cloned with `opacity` times its own and no depth writes, so the robot behind it stays visible. The copy
 * never owns geometry or textures: free it with `freeDimmedCopy`, never `disposeObject`.
 */
export function dimmedRobotCopy(src: Object3D, opacity = MODEL_GHOST_OPACITY): { root: Group; materials: DimmedMaterial[] } {
  const materials: DimmedMaterial[] = [];
  const made = new Map<Material, Material>();
  const dim = (m: Material): Material => {
    const hit = made.get(m);
    if (hit) return hit;
    const to = m.clone();
    to.transparent = true;
    to.opacity = m.opacity * opacity;
    to.depthWrite = false;
    made.set(m, to);
    materials.push({ from: m, to });
    return to;
  };
  const copy = (o: Object3D): Object3D => {
    const drawn = o as Mesh;
    let c: Object3D;
    if ((drawn as Mesh).isMesh || (o as Line).isLine) {
      const mat = Array.isArray(drawn.material) ? drawn.material.map(dim) : dim(drawn.material);
      const geo = drawn.geometry;
      if ((o as InstancedMesh).isInstancedMesh) {
        const inst = new InstancedMesh(geo, mat, (o as InstancedMesh).count);
        inst.instanceMatrix = (o as InstancedMesh).instanceMatrix;
        c = inst;
      } else if ((drawn as Mesh).isMesh) c = new Mesh(geo, mat);
      else if ((o as LineSegments).isLineSegments) c = new LineSegments(geo, mat);
      else if ((o as LineLoop).isLineLoop) c = new LineLoop(geo, mat);
      else c = new Line(geo, mat);
    } else c = new Group();
    c.name = o.name;
    c.visible = o.visible;
    c.renderOrder = o.renderOrder;
    c.matrixAutoUpdate = o.matrixAutoUpdate;
    c.position.copy(o.position);
    c.quaternion.copy(o.quaternion);
    c.scale.copy(o.scale);
    c.matrix.copy(o.matrix);
    for (const child of o.children) c.add(copy(child));
    return c;
  };
  const root = new Group();
  root.matrixAutoUpdate = false;
  for (const child of src.children) root.add(copy(child));
  return { root, materials };
}

/** Takes a robot copy out of the scene and frees its own materials (the geometry and textures stay the robot's). */
export function freeDimmedCopy(copy: { root: Group; materials: readonly DimmedMaterial[] }): void {
  copy.root.removeFromParent();
  for (const m of copy.materials) m.to.dispose();
  copy.root.clear();
}

/** The copies take their sources' colors now (an alliance or theme change recolors the robot in place). */
function syncDimmedColors(materials: readonly DimmedMaterial[]): void {
  for (const { from, to } of materials) {
    const a = (from as Material & { color?: Color }).color;
    const b = (to as Material & { color?: Color }).color;
    if (a?.isColor && b?.isColor && !b.equals(a)) b.copy(a);
  }
}

export interface PoseObjectsOptions {
  dims: RobotBoxDims;
  colors: PoseColors;
  /** The robot (model or box); `setRobot` replaces it. */
  robot?: RobotMesh | null;
  trail?: TrailOptions;
}

/**
 * The robot, the ghosts, and the trail as three groups (`robotGroup`, `ghostGroup`, `trailGroup`, one per layer) under
 * `root`. `update` places everything from the robot store's topics and values and the trail source; it owns the robot
 * mesh and frees it on `setRobot` and `dispose`.
 */
export class PoseObjects {
  readonly root = new Group();
  readonly robotGroup = new Group();
  readonly ghostGroup = new Group();
  readonly trailGroup = new Group();
  private robotMesh: RobotMesh | null = null;
  /** The dimmed copy of `robotMesh` at the ghost pose (built when first needed). */
  private copy: { of: RobotMesh; root: Group; materials: DimmedMaterial[] } | null = null;
  /** The estimate's dashed outline at the ghost pose, beside the copy (built when first needed; f-pose). */
  private outline: Ghost | null = null;
  private dims: RobotBoxDims;
  private colors: PoseColors;
  private ghosts = new Map<GhostKind, Ghost>();
  private trailLine: Line;
  private trailKey = '';
  private trailOpts: TrailOptions;
  private disposed = false;

  constructor(opts: PoseObjectsOptions) {
    this.root.name = 'robot3d.poseObjects';
    this.robotGroup.name = 'robot3d.robot';
    this.ghostGroup.name = 'robot3d.ghosts';
    this.trailGroup.name = 'robot3d.trails';
    this.root.add(this.robotGroup, this.ghostGroup, this.trailGroup);
    this.dims = opts.dims;
    this.colors = opts.colors;
    this.trailOpts = { ...opts.trail };
    this.buildGhosts();
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(new Float32Array(0), 3));
    this.trailLine = new Line(geo, new LineBasicMaterial({ color: opts.colors.trail, transparent: true, opacity: 0.9 }));
    this.trailLine.name = 'robot3d.trail';
    this.trailLine.frustumCulled = false;
    this.trailLine.visible = false;
    this.trailGroup.add(this.trailLine);
    if (opts.robot) this.setRobot(opts.robot);
  }

  /** The robot mesh now (null before one is set). */
  get robot(): RobotMesh | null {
    return this.robotMesh;
  }

  /** Replaces the robot (model or box) and frees the old one. */
  setRobot(mesh: RobotMesh | null): void {
    if (this.robotMesh === mesh) return;
    this.freeCopy();
    this.robotMesh?.dispose();
    this.robotMesh = mesh;
    if (mesh) {
      mesh.root.visible = false; // until a pose places it
      this.robotGroup.add(mesh.root);
    }
  }

  /** New box size (a changed robot configuration): the ghosts are rebuilt; the robot mesh is the caller's to replace. */
  setDims(dims: RobotBoxDims): void {
    this.dims = dims;
    this.buildGhosts();
    this.freeOutline();
  }

  /** Recolors the ghosts and the trail in place (a theme change). */
  setColors(colors: PoseColors): void {
    this.colors = colors;
    for (const [kind, g] of this.ghosts) for (const m of g.materials) m.color.set(colors[kind]);
    for (const m of this.outline?.materials ?? []) m.color.set(colors.trail);
    (this.trailLine.material as LineBasicMaterial).color.set(colors.trail);
  }

  setTrailOptions(opts: TrailOptions): void {
    this.trailOpts = { ...opts };
    this.trailKey = '';
  }

  /** The ghost group of a kind (for tests and labels). */
  ghost(kind: GhostKind): Group | undefined {
    return this.ghosts.get(kind)?.root;
  }

  /** The trail line (for tests). */
  get trail(): Line {
    return this.trailLine;
  }

  /** The dimmed robot copy at the ghost pose, or null before one was needed (for tests and labels). */
  get modelGhost(): Group | null {
    return this.copy?.root ?? null;
  }

  /** The dashed outline drawn with the robot copy, or null before one was needed (for tests). */
  get modelGhostOutline(): Group | null {
    return this.outline?.root ?? null;
  }

  private ghostOutline(): Group {
    if (!this.outline) {
      this.outline = dashedBox('robot3d.ghost.model.outline', this.dims, this.colors.trail, ESTIMATE_LINE_OPACITY);
      this.ghostGroup.add(this.outline.root);
    }
    return this.outline.root;
  }

  private freeOutline() {
    if (!this.outline) return;
    this.outline.root.removeFromParent();
    disposeObject(this.outline.root);
    this.outline = null;
  }

  /** The robot copy for the ghost pose, built from the robot shown when first needed or after the robot changed. */
  private ghostCopy(): Group | null {
    const robot = this.robotMesh;
    if (!robot) return null;
    if (this.copy?.of !== robot) {
      this.freeCopy();
      const c = dimmedRobotCopy(robot.root);
      c.root.name = 'robot3d.ghost.model';
      c.root.visible = false;
      c.root.userData = { label: POSE_OBJECT_LABEL.ghost, topic: '' } satisfies ModelGhostUserData;
      this.copy = { of: robot, ...c };
      this.ghostGroup.add(c.root);
    }
    return this.copy.root;
  }

  private freeCopy() {
    if (!this.copy) return;
    freeDimmedCopy(this.copy);
    this.copy = null;
  }

  /** Places the robot, the ghosts, and the trail. Returns what is drawn now (for labels and readouts). */
  update(input: PoseSceneInput, trails?: PoseTrailSource | null): PoseObjectSpec[] {
    if (this.disposed) return [];
    const specs = poseObjectSpecs(input, trails);
    const robot = this.robotMesh;
    const placed = new Set<PoseObjectId>();
    for (const s of specs) {
      placed.add(s.id);
      if (s.id === 'robot') {
        if (robot) {
          robot.setPose(s.frame, input.S, s.pose);
          robot.root.visible = true;
        }
        continue;
      }
      if (s.id === 'ghost') {
        const copy = this.ghostCopy();
        if (copy && this.copy) {
          copy.matrix.fromArray(s.matrix);
          copy.matrixWorldNeedsUpdate = true;
          copy.visible = true;
          (copy.userData as ModelGhostUserData).topic = s.topic;
          syncDimmedColors(this.copy.materials);
          const line = this.ghostOutline();
          line.matrix.fromArray(s.matrix);
          line.matrixWorldNeedsUpdate = true;
          line.visible = true;
        }
        continue;
      }
      const g = this.ghosts.get(s.id);
      if (!g) continue;
      g.root.matrix.fromArray(s.matrix);
      g.root.matrixWorldNeedsUpdate = true;
      g.root.visible = true;
      (g.root.userData as GhostUserData).topic = s.topic;
      for (const m of g.materials) m.opacity = s.alpha;
    }
    if (robot && !placed.has('robot')) robot.root.visible = false;
    for (const [kind, g] of this.ghosts) if (!placed.has(kind)) g.root.visible = false;
    if (this.copy && !placed.has('ghost')) this.copy.root.visible = false;
    if (this.outline && !(placed.has('ghost') && this.copy)) this.outline.root.visible = false;
    this.updateTrail(input, trails, specs);
    return specs;
  }

  private updateTrail(input: PoseSceneInput, trails: PoseTrailSource | null | undefined, specs: PoseObjectSpec[]) {
    const main = specs.find((s) => s.id === 'robot');
    const pts = main && trails ? trails.getTrail(main.topic) : [];
    const last = pts[pts.length - 1];
    const o = this.trailOpts;
    const key = main && last ? `${main.topic}|${main.frame}|${input.S}|${pts.length}|${last.t}|${o.seconds}|${o.liftIn}|${o.maxPoints}` : '';
    if (key === this.trailKey) return;
    this.trailKey = key;
    const positions = main ? trailWorldPositions(pts, main.frame, input.S, o) : new Float32Array(0);
    const geo = this.trailLine.geometry;
    const attr = geo.getAttribute('position') as Float32BufferAttribute;
    if (attr.array.length >= positions.length && attr.array.length > 0) {
      (attr.array as Float32Array).set(positions);
      attr.needsUpdate = true;
    } else {
      // grow with headroom so a growing trail does not reallocate every frame
      const cap = new Float32Array(Math.max(positions.length, 3 * 256) * 2);
      cap.set(positions);
      geo.setAttribute('position', new Float32BufferAttribute(cap, 3));
    }
    geo.setDrawRange(0, positions.length / 3);
    this.trailLine.visible = positions.length >= 6;
  }

  private buildGhosts() {
    for (const g of this.ghosts.values()) {
      g.root.removeFromParent();
      disposeObject(g.root);
    }
    this.ghosts.clear();
    for (const kind of GHOST_KINDS) {
      const g = buildGhost(kind, this.dims, this.colors[kind]);
      this.ghosts.set(kind, g);
      this.ghostGroup.add(g.root);
    }
  }

  /** Removes the root and frees the robot, the ghosts, and the trail. Safe to call twice. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.freeCopy();
    this.freeOutline();
    this.robotMesh?.dispose();
    this.robotMesh = null;
    // the groups may sit under a layer registry's root rather than ours
    for (const g of [this.robotGroup, this.ghostGroup, this.trailGroup]) {
      g.removeFromParent();
      disposeObject(g);
      g.clear();
    }
    this.root.removeFromParent();
    this.ghosts.clear();
    this.root.clear();
  }
}

/** What the pose layers read from the registry's context. */
export interface PoseLayerContext {
  pose: PoseSceneInput;
  trails?: PoseTrailSource | null;
}

/**
 * The robot, ghosts, and trails layers over one `PoseObjects` (`registry.register(id, impl)` for each). Each layer is
 * one of its groups; the first shown one places all three once per registry update (the same `tick`). The objects are
 * freed by `PoseObjects.dispose`, not by the registry.
 */
export function poseLayerImpls<Ctx extends PoseLayerContext>(objects: PoseObjects): Record<'robot' | 'ghosts' | 'trails', LayerImpl<Ctx>> {
  let lastTick = -1;
  const place = (_o: Object3D, ctx: Ctx, tick: number) => {
    if (tick === lastTick) return false;
    lastTick = tick;
    objects.update(ctx.pose, ctx.trails);
    return true;
  };
  const keep = () => {
    /* PoseObjects owns these groups */
  };
  return {
    robot: { build: () => objects.robotGroup, update: place, dispose: keep },
    ghosts: { build: () => objects.ghostGroup, update: place, dispose: keep },
    trails: { build: () => objects.trailGroup, update: place, dispose: keep },
  };
}
