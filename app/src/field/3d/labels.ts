// The 3D view's labels (the UI row "AA for all text; no clipping"). Every label
// of the 3D field is a DOM element, never text drawn in WebGL: its anchor (a world point) is projected through the
// camera to view pixels, `field/placer.ts`'s collision-aware `Placer` puts its chip at the best free spot near the
// anchor (or drops it), and `readableInk` moves the thing's color toward the theme text color until it reads at 4.5:1
// on the chip. A label whose anchor is behind the camera (or past its near and far planes) is hidden, and so is one
// whose anchor is off the view.
//
// The math is plain and exported for node tests: column-major 4 x 4 matrices (three.js's `Matrix4.elements` order),
// the perspective and look-at matrices of a three.js PerspectiveCamera, and the projection to CSS pixels (top left =
// 0, 0). The page passes the Placer and readableInk in (placer.ts reads import.meta.env, so node cannot load it),
// and `layoutLabels` refills one output array, so a steady frame allocates little here.
//
// Node-importable: no DOM, no three.js; relative runtime imports carry the .ts suffix.
import type { BoxRect, Circle, LabelSpec } from '../placer.ts';
import { samePose } from '../poseStyle.ts';
import { transformPoint, WORLD_PER_INCH, type Vec3, type WorldPose } from './sceneFrame.ts';

export type Mat4 = ArrayLike<number>;

// ---------------------------------------------------------------------------------------------------------------
// Matrices (column-major, as three.js stores them)
// ---------------------------------------------------------------------------------------------------------------

/** a * b, column-major (the result applies b first). Writes into `out` when given. */
export function mat4Mul(a: Mat4, b: Mat4, out: number[] = new Array<number>(16)): number[] {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  }
  return out;
}

/** A three.js PerspectiveCamera's projection matrix (vertical field of view in degrees, no zoom or view offset). */
export function perspectiveMatrix(fovDeg: number, aspect: number, near: number, far: number): number[] {
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
  const nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}

/** The view matrix (world to camera) of a camera at `eye` looking at `target` with `up` (three.js `lookAt`). */
export function lookAtViewMatrix(eye: readonly number[], target: readonly number[], up: readonly number[] = [0, 1, 0]): number[] {
  // camera z points from the target to the eye (the camera looks down its -z)
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let l = Math.hypot(zx, zy, zz) || 1;
  zx /= l;
  zy /= l;
  zz /= l;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz);
  if (l < 1e-9) {
    // up is parallel to the view direction: any perpendicular will do
    xx = 1;
    xy = 0;
    xz = 0;
    l = 1;
  }
  xx /= l;
  xy /= l;
  xz /= l;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  const dx = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  const dy = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  const dz = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0, dx, dy, dz, 1];
}

/** projection * view: world points to clip space. */
export function viewProjection(projection: Mat4, view: Mat4, out?: number[]): number[] {
  return mat4Mul(projection, view, out);
}

// ---------------------------------------------------------------------------------------------------------------
// Projection
// ---------------------------------------------------------------------------------------------------------------

/** A world point on the view: CSS px from the top left, and its depth (normalized device z, -1 near to 1 far). */
export interface ViewPoint {
  x: number;
  y: number;
  depth: number;
}

/** How far (CSS px) an anchor may sit outside the view before its label is hidden (its chip may still fit inside). */
export const ANCHOR_SLACK_PX = 24;

/**
 * A world point (meters) in view CSS px through `vp` (projection * view), written into `out`; false when it is behind
 * the camera, outside the near and far planes, or more than `slack` px off the view, so its label hides.
 */
export function projectInto(vp: Mat4, world: readonly number[], w: number, h: number, out: ViewPoint, slack = ANCHOR_SLACK_PX): boolean {
  const x = world[0];
  const y = world[1];
  const z = world[2];
  const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
  // behind the camera (or on its plane): never shown
  if (!(cw > 1e-6)) return false;
  const nx = (vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / cw;
  const ny = (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / cw;
  const nz = (vp[2] * x + vp[6] * y + vp[10] * z + vp[14]) / cw;
  if (!Number.isFinite(nx) || !Number.isFinite(ny) || nz < -1 || nz > 1) return false;
  const sx = (nx + 1) * 0.5 * w;
  const sy = (1 - ny) * 0.5 * h;
  if (sx < -slack || sy < -slack || sx > w + slack || sy > h + slack) return false;
  out.x = sx;
  out.y = sy;
  out.depth = nz;
  return true;
}

/** The same as `projectInto`, returning a new point or null. */
export function projectPoint(vp: Mat4, world: readonly number[], w: number, h: number, slack = ANCHOR_SLACK_PX): ViewPoint | null {
  const p: ViewPoint = { x: 0, y: 0, depth: 0 };
  return projectInto(vp, world, w, h, p, slack) ? p : null;
}

/**
 * The circle on the view around a box (corners `min` and `max`, placed in the world by `m`), or null when a corner is
 * behind the camera.
 */
export function boxCircle(vp: Mat4, m: number[], min: readonly number[], max: readonly number[], w: number, h: number): Circle | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const p = projectPoint(vp, transformPoint(m, [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]), w, h, Infinity);
    if (!p) return null;
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: Math.max(x1 - x0, y1 - y0) / 2 };
}

// ---------------------------------------------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------------------------------------------

/** One label of the 3D view: text at a world point. */
export interface SceneLabel {
  id: string;
  /** What it labels ('pose', 'route', 'step', 'keepOut', 'shot', ...): the placer group and the DOM data attribute. */
  kind: string;
  text: string;
  /** The anchor (world meters). */
  at: Vec3;
  /** The thing's color (the chip border; the text is `readableInk` of it on the chip). */
  color: string;
  /** Placement order (higher first): the robot 100, a ghost 80, the current step 95, the shot 70, a route 50, a no-go area 35. */
  prio: number;
  /** Never dropped: when no spot is free it goes to the least crowded one. */
  keep?: boolean;
}

/** A laid out label (CSS px, the view's top left = 0, 0). */
export interface PlacedLabel {
  id: string;
  kind: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Text color (AA on `bg`), chip background, and chip border. */
  ink: string;
  bg: string;
  border: string;
  /** The thin line from the chip down to its anchor: px from the chip's left edge, and its length (0: none). */
  poleX?: number;
  poleH?: number;
}

/** What `layoutLabels` needs from the page. */
export interface LabelTools {
  /** A `field/placer.ts` Placer (not deferred), reset to the view's size for this frame. */
  placer: { label(s: LabelSpec): void; soft?(x: number, y: number, r: number, wt?: number): void };
  /** The robot on the view (boxCircle): the names of routes, steps, shots, and no-go areas keep off it where they can. */
  robot?: Circle | null;
  /** `field/fieldInk.ts` readableInk. */
  readableInk(color: string, bg: string, ink: string, min?: number): string;
  /** The chip size (CSS px) of a text, padding included. */
  measure(text: string): { w: number; h: number };
  /** The chip background (--panel) and the theme text color (--text). */
  bg: string;
  ink: string;
  /** Text size (px; default 11, the field's smallest label). */
  em?: number;
}

/** Gap (CSS px) between an anchor and its chip. */
export const LABEL_GAP_PX = 6;

/** Candidate top-left corners around an anchor, best first: above, below, right, left, then the corners. */
export function candidatesAround(ax: number, ay: number, w: number, h: number, gap = LABEL_GAP_PX): [number, number][] {
  return [
    [ax - w / 2, ay - h - gap],
    [ax - w / 2, ay + gap],
    [ax + gap, ay - h / 2],
    [ax - w - gap, ay - h / 2],
    [ax + gap, ay - h - gap],
    [ax - w - gap, ay - h - gap],
    [ax + gap, ay + gap],
    [ax - w - gap, ay + gap],
  ];
}

/** How far (CSS px) a chip stands over its anchor, so it covers nothing of what it names. */
export const LABEL_POLE_PX = 12;

/**
 * Candidate top-left corners of a chip that stands on a pole over its anchor, like a flag: centered, then to the right
 * and to the left, then the same one, two, and three chips higher. Below the anchor last, for the view's top
 * edge; with `below` off only there (the robot's own name: a chip keeps its spot, so it would stay on the robot). A chip
 * never hops around its anchor: it only goes up or slides along.
 */
export function poleCandidates(ax: number, ay: number, w: number, h: number, below = true): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k < 4; k++) {
    const y = ay - LABEL_POLE_PX - h - k * (h + 4);
    out.push([ax - w / 2, y], [ax - 10, y], [ax - w + 10, y]);
  }
  if (below || out[0][1] < 1) out.push([ax - w / 2, ay + LABEL_GAP_PX]);
  return out;
}

/** The name without the note in parentheses: in the 3D view the place already says which one it is ("FLOWER (far wall)"). */
export function shortName(text: string): string {
  return text.replace(/\s*\([^()]*\)/g, '').trim() || text;
}

/**
 * Candidate top-left corners beside and below the robot, for a label whose anchor the robot stands on: level with it, then
 * in rows farther down and up its sides, and in rows under it.
 */
export function besideRobot(robot: Circle, w: number, h: number): [number, number][] {
  const below = robot.y + robot.r + LABEL_GAP_PX;
  const side = robot.y - h / 2;
  const right = robot.x + robot.r + LABEL_GAP_PX;
  const left = robot.x - robot.r - LABEL_GAP_PX - w;
  const row = h + 4;
  const out: [number, number][] = [
    [right, side],
    [left, side],
  ];
  for (const y of [below, below + row]) out.push([robot.x - w / 2, y], [robot.x - 10, y], [robot.x - w + 10, y]);
  for (const k of [1, -1, 2, -2]) out.push([right, side + k * row], [left, side + k * row]);
  return out;
}

/** A label whose anchor is this near (px) to the robot may stand beside it too. */
const NEAR_ROBOT_PX = 40;

/** What a label on the robot costs: more than every spot beside it, also for a label that keeps its spot. */
const ROBOT_COST = 8;

const scratch: ViewPoint = { x: 0, y: 0, depth: 0 };

/**
 * Lays the labels out on a w x h view: projects each anchor through `vp`, leaves out the ones behind the camera or off
 * the view, and asks the placer for each (highest priority first when the placer sorts; it keeps every chip inside the
 * view and off the others, or drops it). Each chip stands on a pole over its anchor and keeps its spot from frame to
 * frame while it is free. Refills and returns `out`.
 */
export function layoutLabels(labels: readonly SceneLabel[], vp: Mat4, w: number, h: number, tools: LabelTools, out: PlacedLabel[] = []): PlacedLabel[] {
  out.length = 0;
  if (!(w > 0) || !(h > 0)) return out;
  const em = tools.em ?? 11;
  if (tools.robot) tools.placer.soft?.(tools.robot.x, tools.robot.y, tools.robot.r, ROBOT_COST);
  for (const l of labels) {
    if (!l.text || !projectInto(vp, l.at, w, h, scratch)) continue;
    const { w: cw, h: ch } = tools.measure(l.text);
    const ink = tools.readableInk(l.color, tools.bg, tools.ink);
    const ax = scratch.x;
    const ay = scratch.y;
    const cands = poleCandidates(ax, ay, cw, ch, l.id !== 'pose:robot');
    // the names of the robot and of the points on it belong there
    const robot = l.id === 'pose:robot' || l.kind.startsWith('poi') ? null : tools.robot;
    const poles = cands.length;
    if (robot) {
      const d = Math.hypot(ax - robot.x, ay - robot.y) - robot.r;
      if (d < NEAR_ROBOT_PX) cands.push(...besideRobot(robot, cw, ch));
      // around the anchor (above and below it are among the poles), then a row lower, clear of a name that is there
      // already (a route often ends where it starts)
      if (d > 0) cands.push(...candidatesAround(ax, ay, cw, ch).slice(2), ...candidatesAround(ax, ay + ch + 10, cw, ch).slice(1));
    }
    tools.placer.label({
      prio: l.prio,
      w: cw,
      h: ch,
      em,
      group: `field3d:${l.kind}`,
      key: l.id,
      leader: [ax, ay],
      leaderCands: poles,
      cands,
      lineCost: 0.5,
      softCost: robot ? 1 : 0,
      maxCost: robot ? 4 + ROBOT_COST : 4,
      keep: !!l.keep,
      draw: (box: BoxRect) => {
        const over = ax >= box.x && ax <= box.x + box.w; // a chip beside its anchor has no pole
        out.push({ id: l.id, kind: l.kind, text: l.text, x: box.x, y: box.y, w: box.w, h: box.h, ink, bg: tools.bg, border: l.color, poleX: ax - box.x, poleH: over ? Math.max(0, ay - box.y - box.h) : 0 });
      },
    });
  }
  return out;
}

/** True when two boxes overlap (touching edges do not count). */
export function boxesOverlap(a: Pick<BoxRect, 'x' | 'y' | 'w' | 'h'>, b: Pick<BoxRect, 'x' | 'y' | 'w' | 'h'>): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** A key that changes when anything drawn changes (the DOM is written only then). */
export function placedKey(placed: readonly PlacedLabel[]): string {
  let k = '';
  for (const p of placed) k += `${p.id}|${p.text}|${Math.round(p.x)}|${Math.round(p.y)}|${p.ink}|${p.bg}|${p.border}|${Math.round(p.poleX ?? 0)}|${Math.round(p.poleH ?? 0)};`;
  return k;
}

// ---------------------------------------------------------------------------------------------------------------
// Pose labels
// ---------------------------------------------------------------------------------------------------------------

/** How far above the top of the robot box a pose label's anchor sits (in). */
export const POSE_LABEL_LIFT_IN = 3;

/** The parts of a placed pose object (`poseObjects.ts` PoseObjectSpec) a label needs. */
export interface PoseLabelSource {
  id: string;
  label: string;
  world: Pick<WorldPose, 'position' | 'yaw'>;
  alpha?: number;
}

/** Label priorities of the pose objects: the robot over the ghosts. */
export const POSE_LABEL_PRIO = { robot: 100, ghost: 80 } as const;

/**
 * The labels of the placed pose objects: each one's name above its box (`heightIn` is the box top). A ghost that has
 * faded out (alpha 0) gets no label, and neither does one lying on the robot (poseStyle's samePose: within 2 in and 3
 * degrees), so the names do not stack over it. `colorOf` gives the object's color (the robot's is the theme text color).
 */
export function poseLabels(specs: readonly PoseLabelSource[], heightIn: number, colorOf: (id: string) => string): SceneLabel[] {
  const lift = (heightIn + POSE_LABEL_LIFT_IN) * WORLD_PER_INCH;
  const out: SceneLabel[] = [];
  // on the field floor in inches; world x and z are the two floor axes
  const flat = (s: PoseLabelSource) => ({ x: s.world.position[0] / WORLD_PER_INCH, y: s.world.position[2] / WORLD_PER_INCH, h: s.world.yaw });
  const main = specs.find((s) => s.id === 'robot');
  for (const s of specs) {
    if (s.alpha !== undefined && s.alpha <= 0) continue;
    const p = s.world.position;
    const robot = s.id === 'robot';
    if (!robot && main && samePose(flat(s), flat(main))) continue;
    out.push({
      id: `pose:${s.id}`,
      kind: 'pose',
      text: s.label,
      at: [p[0], p[1] + lift, p[2]],
      color: colorOf(s.id),
      prio: robot ? POSE_LABEL_PRIO.robot : POSE_LABEL_PRIO.ghost,
      keep: robot,
    });
  }
  return out;
}
