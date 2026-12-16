// Articulated components of the robot model (ROBOT3D-SPEC §3 "Articulated components"; item 8 plan S24, amendment R01
// with K12-03 and K12-04): parts of the model that turn about a pivot and axis, or slide along an axis, by a robot value
// (`Component` in shared/robot3d.ts), live or replayed.
//
// - Value: model value = topic value x scale + offset, in the component's units, then held inside `min` and `max` when
//   the file gives them (`componentModelValue`). "Reverse direction" is a negative scale (`componentReversed`,
//   `withReversed`). With no value yet (no topic, or no sample), a component stands at its zero, as the file drew it.
// - Pose: `componentMatrix` turns a model value into a robot-frame matrix (inches, +X forward, +Y left, +Z up): a turn
//   about the axis through the pivot (right-hand: a positive angle turns counter-clockwise seen from the axis tip), or a
//   slide along the axis. `poseComponents` chains them: a component that rides on a parent moves with it (parent first,
//   then its own motion), so an arm on a turret turns with the turret. A parent that is missing or makes a loop is left
//   out (shared/robot3d.ts `componentParentLoop`), and the component rides on the robot.
// - Smooth live motion (K12-04): an off-by-default setting that eases each component toward its newest live value
//   (`ComponentSmoother`, an exponential approach with a `SMOOTH_TIME_MS` time constant). It never runs in a replay,
//   which shows each recorded value as it is (sample and hold, as AdvantageScope does). It smooths components only, not
//   the robot pose (decided, S5).
// - Apply: `ComponentRig` moves the model's nodes in the 3D view. A component moves the nodes named by its parts (a GLB
//   node per part, or the one node shared/cad/glbWrite.ts writes per component, found by its `kineticComponent` extra).
//   The nodes live in the GLB's own space (meters, under the model frame's alignment matrix), so the robot-frame motion
//   is carried into that space for each node. It reads and writes only `matrix.elements`, names, and `userData`, so it
//   works on three.js objects and on plain test objects alike.
// - The Parts list (`partRows`, PartsPanel.tsx): the parts that never move are grouped by color when the list renders,
//   so one switch shows or hides a whole color whatever the file holds; a NOSIMPLIFY part (kept as its own node by
//   shared/cad/glbWrite.ts, like a camera) and each moving part stay one row each.
//
// Pure and node-importable: no DOM, no three.js import (relative runtime imports carry .ts).
import { ANGLE_UNITS, componentParentLoop } from '../../../shared/robot3d.ts';
import type { AngleUnits, Component, ComponentUnits, LengthUnits, PartInfo } from '../../../shared/robot3d.ts';
import { INCHES_PER, mat4Identity, mat4Invert, mat4Multiply, mat4RotationAxis, mat4Translation, normalize, vecLength } from '../../../shared/robot3dFrames.ts';
import type { Mat4 } from '../../../shared/robot3dFrames.ts';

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

/** What `ComponentRig` needs of a scene node (three.js `Object3D` fits). */
export interface RigNode {
  name: string;
  userData: Record<string, unknown>;
  children: RigNode[];
  matrix: { elements: number[] | Float32Array };
  matrixAutoUpdate: boolean;
  matrixWorldNeedsUpdate: boolean;
  /** Composes `matrix` from position, rotation, and scale (three.js); absent = `matrix` is already current. */
  updateMatrix?(): void;
}

interface RigTarget {
  node: RigNode;
  /** The node's matrix as loaded. */
  base: Mat4;
  /** Robot frame from the node's parent space (model frame x the ancestors), and its inverse. */
  toRobot: Mat4;
  fromRobot: Mat4;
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

/**
 * Moves the model's nodes for each component (see the file comment). `modelFrame` is the node whose matrix takes the
 * GLB's coordinates to robot-frame inches (robotMesh.ts `robot3d.modelFrame`). A node belongs to the first component
 * that names it; a node under a node that moves already moves with it.
 */
export class ComponentRig {
  private readonly targets = new Map<string, RigTarget[]>();
  readonly modelFrame: RigNode;

  constructor(modelFrame: RigNode, components: readonly Pick<Component, 'name' | 'parts'>[]) {
    this.modelFrame = modelFrame;
    const owner = new Map<string, string>();
    for (const c of components) {
      for (const p of c.parts) if (!owner.has(`p:${p}`)) owner.set(`p:${p}`, c.name);
      if (!owner.has(`c:${c.name}`)) owner.set(`c:${c.name}`, c.name);
    }
    const model = localOf(modelFrame);
    const walk = (n: RigNode, above: Mat4) => {
      for (const child of n.children) {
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

  /** Places every found node for these poses; a component with no pose goes back to its zero. */
  apply(poses: ReadonlyMap<string, Pick<ComponentPose, 'matrix'>>): void {
    for (const [name, list] of this.targets) {
      const m = poses.get(name)?.matrix;
      for (const t of list) this.write(t, m ? mat4Multiply(t.fromRobot, mat4Multiply(m, mat4Multiply(t.toRobot, t.base))) : t.base);
    }
  }

  /** Puts every node back where it was loaded. */
  reset(): void {
    for (const list of this.targets.values()) for (const t of list) this.write(t, t.base);
  }

  private write(t: RigTarget, m: Mat4) {
    const el = t.node.matrix.elements;
    for (let i = 0; i < 16; i++) el[i] = m[i];
    t.node.matrixAutoUpdate = false;
    t.node.matrixWorldNeedsUpdate = true;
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
 * The rows of the Parts list (PartsPanel.tsx; K12-04: the static merge happens here, at render time, so hiding one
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
