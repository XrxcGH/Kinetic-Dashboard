// Route plans (topic kind 'route'), the pose source (tag fix vs odometry), and the field frames (Pedro and the official
// FTC field frame), shared by the Field widget and the Autos page.
// Pure and framework-free (no React, no DOM, no runtime imports), so node --test runs it directly.
// The contract is app/shared/protocol.ts (RoutePlan, RouteStep, the pose's optional 4th element, "<route>Step" progress).
import type { RoutePlan, RouteStep, RouteStepKind, TopicInfo } from '@shared/protocol';
import { plural } from '../lib/text.ts';
import { TARGET_SEEN_NAMES } from '../robot/roles.ts';

// ---------------------------------------------------------------------------------------------------------------
// Field frames
// ---------------------------------------------------------------------------------------------------------------

/**
 * 'pedro': the drawing frame.  Origin in the corner where the red alliance wall meets the audience side, +x from the
 * red wall toward blue, +y away from the audience, 0..S inches (Pedro Pathing's frame; the BIOBUZZ preset's frame).
 * 'ftc': the official FTC field coordinate system.  Origin at the field center, +y from the red wall toward blue, +x
 * at right angles to it (right-handed, z up), so for this field +x points toward the audience.
 * Headings are radians, counter-clockwise, 0 = +x of the same frame.
 *
 * pedro = (y_ftc + S/2, S/2 - x_ftc), heading_pedro = heading_ftc - pi/2: the same as Pedro Pathing's
 * FTCCoordinates.convertToPedro (rotate by -90 degrees, then shift by half the field).
 */
export type FieldFrame = 'pedro' | 'ftc';

/** A point in `frame` -> the pedro (drawing) frame.  S = field side (in). */
export function framePointToPedro(frame: FieldFrame | undefined, S: number, x: number, y: number): XY {
  return frame === 'ftc' ? [y + S / 2, S / 2 - x] : [x, y];
}

/** A pedro (drawing) point -> `frame`. */
export function pedroPointToFrame(frame: FieldFrame | undefined, S: number, x: number, y: number): XY {
  return frame === 'ftc' ? [S / 2 - y, x - S / 2] : [x, y];
}

/** A heading (rad) in `frame` -> pedro. */
export function frameHeadingToPedro(frame: FieldFrame | undefined, h: number): number {
  return frame === 'ftc' ? h - Math.PI / 2 : h;
}

/** A pedro heading (rad) -> `frame`. */
export function pedroHeadingToFrame(frame: FieldFrame | undefined, h: number): number {
  return frame === 'ftc' ? h + Math.PI / 2 : h;
}

/** A pedro displacement (dx, dy) -> the same displacement in `frame` (a rotation; no shift). */
export function pedroVectorToFrame(frame: FieldFrame | undefined, dx: number, dy: number): XY {
  return frame === 'ftc' ? [-dy, dx] : [dx, dy];
}

/** A topic or plan frame value, or undefined when it is not one of the two frames. */
export function asFieldFrame(v: unknown): FieldFrame | undefined {
  return v === 'pedro' || v === 'ftc' ? v : undefined;
}

/**
 * A robot footprint (in) from a topic's meta: meta.robot = {w, l} (Kinetic.setRobotSize), or {w, l, front, rear, left,
 * right} (Kinetic.setRobotExtents: the distances from the pose point to each side, which win over w and l and give the
 * box an off-center `center`), or meta.robotW and meta.robotL.  undefined when absent or not positive.
 */
export function robotSizeFromMeta(meta: Record<string, unknown> | undefined | null): RobotFootprint | undefined {
  if (!meta) return undefined;
  const r = meta.robot;
  if (r && typeof r === 'object') {
    const e = readExtents(r as Record<string, unknown>);
    if (e) return footprintFromExtents(e);
  }
  return readSize(r && typeof r === 'object' ? r : { w: meta.robotW, l: meta.robotL });
}

/**
 * A robot footprint (in) from the value of Kinetic/RobotSize (role robotSize): [w, l, front, rear, left, right], sent by
 * Kinetic.setRobotSize (equal halves: a centered box) and Kinetic.setRobotExtents (an off-center `center`).  Valid
 * extents win over w and l, as in meta.robot.  undefined when absent or not positive.
 */
export function robotSizeFromValue(v: unknown): RobotFootprint | undefined {
  if (!Array.isArray(v) || v.length < 2) return undefined;
  if (v.length >= 6) {
    const e = readExtents({ front: v[2], rear: v[3], left: v[4], right: v[5] });
    if (e) return footprintFromExtents(e);
  }
  return readSize({ w: v[0], l: v[1] });
}

// ---------------------------------------------------------------------------------------------------------------
// Robot footprint around the pose point (setRobotSize: centered; setRobotExtents: any point inside the box)
// ---------------------------------------------------------------------------------------------------------------

/** Distances (in) from the point the robot turns about (its pose point) to the front, rear, left, and right sides. */
export interface RobotExtents {
  front: number;
  rear: number;
  left: number;
  right: number;
}

/**
 * A robot box: width w (side to side) and length l (front to back), in inches, and where its center is from the pose
 * point in the robot frame (`center` = [forward, left] in inches; absent = the box is centered on the pose).
 */
export interface RobotFootprint {
  w: number;
  l: number;
  center?: XY;
}

/**
 * Extents from an object's front, rear, left, and right: each finite and 0 or more, with front + rear and left + right
 * more than 0.  undefined otherwise (a meta without them, or a bad value).
 */
export function readExtents(o: Record<string, unknown> | null | undefined): RobotExtents | undefined {
  if (!o) return undefined;
  const { front, rear, left, right } = o;
  if (!fin(front) || !fin(rear) || !fin(left) || !fin(right)) return undefined;
  if (front < 0 || rear < 0 || left < 0 || right < 0 || !(front + rear > 0) || !(left + right > 0)) return undefined;
  return { front, rear, left, right };
}

/** The box of some extents: w = left + right, l = front + rear, and its center when that is not the pose point. */
export function footprintFromExtents(e: RobotExtents): RobotFootprint {
  const fp: RobotFootprint = { w: e.left + e.right, l: e.front + e.rear };
  const cx = (e.front - e.rear) / 2;
  const cy = (e.left - e.right) / 2;
  if (Math.abs(cx) > 1e-9 || Math.abs(cy) > 1e-9) fp.center = [cx, cy];
  return fp;
}

/** The extents of a box (the inverse of footprintFromExtents; equal halves without a center). */
export function extentsOfFootprint(fp: RobotFootprint): RobotExtents {
  const [cx, cy] = fp.center ?? [0, 0];
  return { front: fp.l / 2 + cx, rear: fp.l / 2 - cx, left: fp.w / 2 + cy, right: fp.w / 2 - cy };
}

/**
 * The box center for an Auto Builder tracking offset (KRobotConfig.trackingOffset: the pose point from the frame center,
 * x forward and y left), or undefined for none.
 */
export function centerFromTrackingOffset(to: { xIn: number; yIn: number } | null | undefined): XY | undefined {
  if (!to || !fin(to.xIn) || !fin(to.yIn) || (to.xIn === 0 && to.yIn === 0)) return undefined;
  return [0 - to.xIn, 0 - to.yIn];
}

/**
 * Where to draw the center of a robot box whose pose point is (x, y) with heading h (radians, 0 = +x), in the same
 * frame as x and y: the pose itself for a centered box, else the pose moved by `center` turned by the heading.
 * Frame-independent: the same robot-frame offset works in pedro and in ftc coordinates (with that frame's heading).
 */
export function boxCenterAt(x: number, y: number, h: number, center: XY | undefined): XY {
  if (!center) return [x, y];
  const c = Math.cos(h);
  const s = Math.sin(h);
  return [x + center[0] * c - center[1] * s, y + center[0] * s + center[1] * c];
}

/**
 * The four corners of a robot box at pose (x, y, h), in the same frame: front-left, front-right, rear-right, rear-left
 * (left = the robot's +y).  The order and the math of robotDraw's drawRobot, around the box center.
 */
export function footprintCornersAt(x: number, y: number, h: number, fp: RobotFootprint): XY[] {
  const [bx, by] = boxCenterAt(x, y, h, fp.center);
  const c = Math.cos(h);
  const s = Math.sin(h);
  const hl = fp.l / 2;
  const hw = fp.w / 2;
  const corner = (f: number, l: number): XY => [bx + f * c - l * s, by + f * s + l * c];
  return [corner(hl, hw), corner(hl, -hw), corner(-hl, -hw), corner(-hl, hw)];
}

/** How far the box reaches from the pose point: the distance to its farthest corner (half the diagonal when centered). */
export function footprintReach(fp: RobotFootprint): number {
  const e = extentsOfFootprint(fp);
  return Math.hypot(Math.max(e.front, e.rear), Math.max(e.left, e.right));
}

/** What robotDraw's drawRobot draws for a robot box, in the frame of its pose (see robotMarksAt). */
export interface RobotMarks {
  /** The box center. */
  box: XY;
  /** front-left, front-right, rear-right, rear-left (footprintCornersAt). */
  corners: XY[];
  /** The center dot (a target's cross): the pose point, the point the robot turns about. */
  dot: XY;
  /** The tip of the heading arrow, which starts at the dot. */
  arrowEnd: XY;
}

/**
 * The marks of a robot box at pose (x, y, h): the box around its center (shifted by `fp.center` for an off-center
 * turning point), the dot at the pose point itself, and a heading arrow from the dot to 90% of the way to the front
 * edge (never shorter than a quarter of the length, so a pose point on the front edge still shows its heading).  For a
 * centered box these are the box, dot, and arrow drawRobot always drew.
 */
export function robotMarksAt(x: number, y: number, h: number, fp: RobotFootprint): RobotMarks {
  const c = Math.cos(h);
  const s = Math.sin(h);
  // from the pose point to the front edge, along the heading
  const front = fp.l / 2 + (fp.center ? fp.center[0] : 0);
  const len = Math.max(front * 0.9, fp.l * 0.25);
  return {
    box: boxCenterAt(x, y, h, fp.center),
    corners: footprintCornersAt(x, y, h, fp),
    dot: [x, y],
    arrowEnd: [x + c * len, y + s * len],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------------------------

export type XY = [number, number];
export type XYH = [number, number, number];

/** A validated step.  Geometry is guaranteed finite; optional scalars are present only when finite. */
export interface RouteStepView extends RouteStep {
  /** Index in the ORIGINAL plan's steps array (0-based), so it matches the "<route>Step" progress topic even when an
   *  invalid step before it was dropped. */
  index: number;
  /** 1-based display number (index + 1). */
  number: number;
  /** Plain-language description: the label when present, else e.g. "Score 3 at (57.9, 54.2)". */
  text: string;
  /** Where the step's badge / hover target sits: the pose, else the drive path's halfway point, else the target. */
  anchor: XY | null;
}

export interface RoutePlanView {
  name?: string;
  id?: string;
  frame?: FieldFrame;
  alliance?: 'red' | 'blue';
  color?: string;
  robot?: { w: number; l: number };
  totalSec?: number;
  steps: RouteStepView[];
  /** The explicit 'end' step's pose, else the last non-marker pose (or drive end point with the previous heading). */
  endPose: XYH | null;
  hasExplicitEnd: boolean;
}

export type StepState = 'done' | 'current' | 'upcoming' | 'idle';
export type PoseSource = 'fix' | 'odometry' | 'unknown';

export const ROUTE_STEP_KINDS: readonly RouteStepKind[] = ['start', 'drive', 'intake', 'score', 'wait', 'park', 'end', 'marker'];

/** The display name of each step kind (the legend and the route step list). */
export const ROUTE_KIND_LABEL: Record<RouteStepKind, string> = {
  start: 'Start',
  drive: 'Drive',
  intake: 'Intake',
  score: 'Score',
  wait: 'Wait',
  park: 'Park',
  end: 'End',
  marker: 'Marker',
};

// ---------------------------------------------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------------------------------------------

/** One decimal, never "-0.0". */
export function fmt1(n: number): string {
  const r = Math.round(n * 10) / 10;
  return (r === 0 ? 0 : r).toFixed(1);
}

/** A whole number as is, else one decimal. */
export function fmtCount(n: number): string {
  return Number.isInteger(n) ? String(n) : fmt1(n);
}

function at(p: readonly number[] | null | undefined): string {
  return p ? ` at (${fmt1(p[0])}, ${fmt1(p[1])})` : '';
}

// ---------------------------------------------------------------------------------------------------------------
// Parsing (defensive, cached by value identity)
// ---------------------------------------------------------------------------------------------------------------

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const KIND_SET = new Set<string>(ROUTE_STEP_KINDS);
const BAD = Symbol('bad');

/** A footprint {w, l} when both are finite and positive, else undefined. */
function readSize(o: { w?: unknown; l?: unknown }): { w: number; l: number } | undefined {
  const { w, l } = o;
  return fin(w) && fin(l) && w > 0 && l > 0 ? { w, l } : undefined;
}

/** Pose [x, y, h?]: undefined when absent, BAD when present but malformed.  Heading defaults to 0 for [x, y]. */
function readPose(v: unknown): XYH | undefined | typeof BAD {
  if (v == null) return undefined;
  if (!Array.isArray(v) || v.length < 2) return BAD;
  const h = v.length >= 3 ? v[2] : 0;
  if (!fin(v[0]) || !fin(v[1]) || !fin(h)) return BAD;
  return [v[0], v[1], h];
}

function readXY(v: unknown): XY | undefined | typeof BAD {
  if (v == null) return undefined;
  if (!Array.isArray(v) || v.length < 2 || !fin(v[0]) || !fin(v[1])) return BAD;
  return [v[0], v[1]];
}

/** Polyline [x0, y0, x1, y1, ...]: a trailing odd number is ignored; any non-finite coordinate makes it BAD. */
function readPath(v: unknown): number[] | undefined | typeof BAD {
  if (v == null) return undefined;
  if (!Array.isArray(v)) return BAD;
  const n = v.length - (v.length % 2);
  if (n < 2) return BAD;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    if (!fin(v[i])) return BAD;
    out[i] = v[i];
  }
  return out;
}

/** The point halfway along a polyline (by length). */
function pathMidpoint(p: readonly number[]): XY {
  let total = 0;
  for (let i = 2; i < p.length; i += 2) total += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  let half = total / 2;
  for (let i = 2; i < p.length; i += 2) {
    const seg = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    if (seg >= half && seg > 0) {
      const f = half / seg;
      return [p[i - 2] + (p[i] - p[i - 2]) * f, p[i - 1] + (p[i + 1] - p[i - 1]) * f];
    }
    half -= seg;
  }
  return [p[0], p[1]];
}

function stepText(s: RouteStep): string {
  if (s.label) return s.label;
  const c = s.count != null ? ` ${fmtCount(s.count)}` : '';
  switch (s.kind) {
    case 'start':
      return `Start${at(s.pose)}`;
    case 'drive': {
      const p = s.path;
      const to: XY | undefined = p ? [p[p.length - 2], p[p.length - 1]] : s.pose ? [s.pose[0], s.pose[1]] : undefined;
      return to ? `Drive to (${fmt1(to[0])}, ${fmt1(to[1])})` : 'Drive';
    }
    case 'intake':
      return `Intake${c}${at(s.target ?? s.pose)}`;
    case 'score':
      return `Score${c}${at(s.target ?? s.pose)}`;
    case 'wait':
      return `Wait${s.seconds != null ? ` ${fmt1(s.seconds)} s` : ''}${at(s.pose)}`;
    case 'park':
      return `Park${at(s.pose)}`;
    case 'end':
      return `End${at(s.pose)}`;
    case 'marker':
      return `Marker${at(s.pose)}`;
  }
}

/** Validates one raw step; null when it must be dropped (unknown kind or malformed geometry). */
function readStep(raw: unknown, index: number): RouteStepView | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const kind = typeof r.kind === 'string' ? r.kind.trim().toLowerCase() : '';
  if (!KIND_SET.has(kind)) return null;
  const pose = readPose(r.pose);
  const path = readPath(r.path);
  const target = readXY(r.target);
  if (pose === BAD || path === BAD || target === BAD) return null;
  const s: RouteStep = { kind: kind as RouteStepKind };
  const label = str(r.label);
  if (label) s.label = label;
  if (pose) s.pose = pose;
  if (path) s.path = path;
  if (target) s.target = target;
  // Optional scalars: a non-finite value is dropped (the step stays; it is still drawable).
  if (fin(r.count) && r.count >= 0) s.count = r.count;
  if (fin(r.seconds) && r.seconds >= 0) s.seconds = r.seconds;
  if (fin(r.t0)) s.t0 = r.t0;
  if (fin(r.t1)) s.t1 = r.t1;
  if (r.nominal === true) s.nominal = true;
  if (r.error === true) s.error = true;
  const note = str(r.note);
  if (note) s.note = note;
  const anchor: XY | null = pose ? [pose[0], pose[1]] : path ? pathMidpoint(path) : target ? [target[0], target[1]] : null;
  return { ...s, index, number: index + 1, text: stepText(s), anchor };
}

/**
 * Where the route ends: the explicit 'end' step's pose; else walking back from the last step (markers skipped, since
 * their heading is a placeholder), the first step with a pose, or a drive path's last point with the heading of the
 * pose before it (0 when there is none).
 */
function inferEnd(steps: RouteStepView[]): { pose: XYH | null; explicit: boolean } {
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s.kind === 'end' && s.pose) return { pose: [s.pose[0], s.pose[1], s.pose[2]], explicit: true };
  }
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s.kind === 'marker') continue;
    if (s.pose) return { pose: [s.pose[0], s.pose[1], s.pose[2]], explicit: false };
    if (s.path) {
      let h = 0;
      for (let j = i - 1; j >= 0; j--) {
        const q = steps[j];
        if (q.kind !== 'marker' && q.pose) {
          h = q.pose[2];
          break;
        }
      }
      return { pose: [s.path[s.path.length - 2], s.path[s.path.length - 1], h], explicit: false };
    }
  }
  return { pose: null, explicit: false };
}

function buildPlan(v: unknown): RoutePlanView | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const r = v as Partial<Record<keyof RoutePlan, unknown>>;
  if (!Array.isArray(r.steps)) return null;
  const steps: RouteStepView[] = [];
  r.steps.forEach((raw, i) => {
    const s = readStep(raw, i);
    if (s) steps.push(s);
  });
  const end = inferEnd(steps);
  const plan: RoutePlanView = { steps, endPose: end.pose, hasExplicitEnd: end.explicit };
  const name = str(r.name);
  if (name) plan.name = name;
  const id = str(r.id);
  if (id) plan.id = id;
  const frame = asFieldFrame(r.frame);
  if (frame) plan.frame = frame;
  const alliance = typeof r.alliance === 'string' ? r.alliance.trim().toLowerCase() : '';
  if (alliance === 'red' || alliance === 'blue') plan.alliance = alliance;
  const color = str(r.color);
  if (color) plan.color = color;
  const robot = r.robot && typeof r.robot === 'object' ? readSize(r.robot) : undefined;
  if (robot) plan.robot = robot;
  if (fin(r.totalSec) && r.totalSec >= 0) plan.totalSec = r.totalSec;
  return plan;
}

const objCache = new WeakMap<object, RoutePlanView | null>();
const strCache = new Map<string, RoutePlanView | null>();
const STR_CACHE_MAX = 8;

/**
 * Parses a route topic value (an object or a JSON string).  Returns null for anything that is not a plan (no steps
 * array).  Steps with an unknown kind or non-finite geometry (pose, path, target) are dropped; the rest are kept.
 * Results are cached by value identity (objects) or by string, so calling this every frame is free.
 */
export function parseRoutePlan(value: unknown): RoutePlanView | null {
  if (typeof value === 'string') {
    const hit = strCache.get(value);
    if (hit !== undefined) return hit;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(value);
    } catch {
      parsed = null;
    }
    const plan = buildPlan(parsed);
    if (strCache.size >= STR_CACHE_MAX) strCache.delete(strCache.keys().next().value as string);
    strCache.set(value, plan);
    return plan;
  }
  if (!value || typeof value !== 'object') return null;
  if (objCache.has(value)) return objCache.get(value) ?? null;
  const plan = buildPlan(value);
  objCache.set(value, plan);
  return plan;
}

// ---------------------------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------------------------

/** "t 6.2–8.0 s" (en dash), "t 2.6 s" when only one end is known or both are equal, '' when unknown. */
export function stepTimeText(step: Pick<RouteStep, 't0' | 't1'>): string {
  const a = fin(step.t0) ? step.t0 : undefined;
  const b = fin(step.t1) ? step.t1 : undefined;
  if (a != null && b != null) return fmt1(a) === fmt1(b) ? `t ${fmt1(a)} s` : `t ${fmt1(a)}–${fmt1(b)} s`;
  const one = a ?? b;
  return one != null ? `t ${fmt1(one)} s` : '';
}

/** Planned duration: totalSec, else the latest step time, else undefined. */
export function planDurationSec(plan: RoutePlanView): number | undefined {
  if (plan.totalSec != null) return plan.totalSec;
  let max: number | undefined;
  for (const s of plan.steps) {
    for (const t of [s.t0, s.t1]) if (t != null && (max == null || t > max)) max = t;
  }
  return max;
}

/** One sentence for screen readers: "Route Shoot and park: 7 steps, about 8.4 s, ends at x 22.0, y 120.5."
 *  opts.end false: without where it ends (a short form where the end flag and the route card show it). */
export function planSummary(plan: RoutePlanView, opts: { end?: boolean } = {}): string {
  const title = (plan.name ?? plan.id ?? '').replace(/[.\s]+$/, '');
  const head = title ? `Route ${title}` : 'Route';
  const n = plan.steps.length;
  if (n === 0) return `${head}: no steps.`;
  const parts = [plural(n, 'step')];
  const dur = planDurationSec(plan);
  if (dur != null && dur > 0) parts.push(`about ${fmt1(dur)} s`);
  if (plan.endPose && opts.end !== false) parts.push(`ends at x ${fmt1(plan.endPose[0])}, y ${fmt1(plan.endPose[1])}`);
  return `${head}: ${parts.join(', ')}.`;
}

// ---------------------------------------------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------------------------------------------

/** The progress topic of a route topic: "Field/Auto" -> "Field/AutoStep". */
export function progressTopicName(routeTopic: string): string {
  return routeTopic + 'Step';
}

/** A step's state given the progress value (the index of the step running now; undefined or < 0 = not running). */
export function stepState(index: number, current: number | undefined | null): StepState {
  if (current == null || !Number.isFinite(current) || current < 0) return 'idle';
  const c = Math.floor(current);
  return index < c ? 'done' : index === c ? 'current' : 'upcoming';
}

// ---------------------------------------------------------------------------------------------------------------
// Pose source (tag fix vs odometry)
// ---------------------------------------------------------------------------------------------------------------

/** The pose's optional 4th element (AprilTags in view), or undefined when absent or not finite. */
export function poseTags(pose: readonly number[] | undefined | null): number | undefined {
  if (!pose || pose.length < 4) return undefined;
  const t = pose[3];
  return fin(t) ? t : undefined;
}

/**
 * The topic with this meta.role, first by group name (A-Z, case-insensitive; no group last), then shorter names, then
 * A-Z; or undefined.  An inline loop (this module has no runtime imports).
 */
const NO_GROUP = String.fromCharCode(0xffff); // sorts after every group name

function firstTopicWithRole(topics: Record<string, TopicInfo>, role: string): string | undefined {
  let best: { name: string; group: string } | undefined;
  for (const name in topics) {
    const meta = topics[name]?.meta as { role?: unknown; group?: unknown } | undefined;
    if (!meta || meta.role !== role) continue;
    const group = typeof meta.group === 'string' && meta.group.trim() ? meta.group.trim().toLowerCase() : NO_GROUP;
    if (
      !best ||
      group < best.group ||
      (group === best.group && (name.length < best.name.length || (name.length === best.name.length && name < best.name)))
    )
      best = { name, group };
  }
  return best?.name;
}

// ---------------------------------------------------------------------------------------------------------------
// Fused pose (KineticPoseEstimator publishes Field/<name> with role fusedPose and meta.frame,
// and <name>/decision with role visionDecision).  A fused pose is a pose source the Field widget draws as its own
// trace; it is never the main pose while an odometry pose exists (robot/poseRank.ts, VISION_POSE_ROLES).
// ---------------------------------------------------------------------------------------------------------------

/** The estimator output's role and its fallback name (protocol.ts ROLE_FALLBACK_NAMES.fusedPose). */
export const FUSED_POSE_ROLE = 'fusedPose';
export const FUSED_POSE_FALLBACK = 'Field/Fused';
/** The decision value of a frame the estimator used; every other non-empty value is a reason it refused the frame. */
export const FUSED_ACCEPTED = 'accepted';

function roleOf(topics: Record<string, TopicInfo>, name: string): string | undefined {
  const role = (topics[name]?.meta as { role?: unknown } | undefined)?.role;
  return typeof role === 'string' && role ? role : undefined;
}

/** True for a pose estimator's output: role fusedPose, or the name Field/Fused when it has no role of its own. */
export function isFusedPoseTopic(topics: Record<string, TopicInfo>, name: string | undefined | null): boolean {
  if (!name || !topics[name]) return false;
  const role = roleOf(topics, name);
  return role === FUSED_POSE_ROLE || (role === undefined && name === FUSED_POSE_FALLBACK);
}

/**
 * Every fused pose topic, best first: the topics with role fusedPose (by group name, no group last, then shorter
 * names, then A-Z), else Field/Fused when the robot has it with no other role; [] when there is none.
 */
export function resolveFusedPoseTopics(topics: Record<string, TopicInfo>): string[] {
  const rows: { name: string; group: string }[] = [];
  for (const name in topics) {
    if (roleOf(topics, name) !== FUSED_POSE_ROLE) continue;
    const g = (topics[name]?.meta as { group?: unknown } | undefined)?.group;
    rows.push({ name, group: typeof g === 'string' && g.trim() ? g.trim().toLowerCase() : NO_GROUP });
  }
  if (!rows.length) return isFusedPoseTopic(topics, FUSED_POSE_FALLBACK) ? [FUSED_POSE_FALLBACK] : [];
  rows.sort(
    (a, b) =>
      (a.group < b.group ? -1 : a.group > b.group ? 1 : 0) ||
      a.name.length - b.name.length ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return rows.map((r) => r.name);
}

/**
 * The decision topic of a fused pose: the topic with role visionDecision in the pose's meta.group, else
 * "<group>/decision" (with no meta.group, the leaf of "Field/<name>", the estimator's name); undefined when `pose` is
 * not a fused pose or the robot has no such topic.
 */
export function fusedDecisionTopic(topics: Record<string, TopicInfo>, pose: string | undefined | null): string | undefined {
  if (!pose || !isFusedPoseTopic(topics, pose)) return undefined;
  const g = (topics[pose]?.meta as { group?: unknown } | undefined)?.group;
  const group = typeof g === 'string' && g.trim() ? g.trim() : pose.slice(pose.lastIndexOf('/') + 1);
  if (!group) return undefined;
  const lg = group.toLowerCase();
  for (const name in topics) {
    const m = topics[name]?.meta as { role?: unknown; group?: unknown } | undefined;
    if (m?.role === 'visionDecision' && typeof m.group === 'string' && m.group.trim().toLowerCase() === lg) return name;
  }
  const byName = `${group}/decision`;
  return topics[byName] ? byName : undefined;
}

/** The latest decision of a fused pose's estimator ("accepted" or a reason), or undefined (not fused, none yet). */
export function fusedDecisionOf(
  st: { topics: Record<string, TopicInfo>; values: Record<string, unknown> },
  pose: string | undefined | null,
): string | undefined {
  const t = fusedDecisionTopic(st.topics, pose);
  const v = t ? st.values[t] : undefined;
  return typeof v === 'string' && v ? v : undefined;
}

/**
 * The topic to read tag counts from: the setting when set; else the topic with role poseSource (the odometry's tag
 * count), then role tagCount, then Limelight/tagCount, then role visionValid, then Limelight/valid or Limelight/tv; else ''.
 * When `mainPose` is a fused pose, the camera's count comes before poseSource: the estimator takes its fixes from
 * vision frames, so the tags a camera saw say what the fused pose used, not the odometry localizer's own count.
 */
export function resolveTagsTopic(topics: Record<string, TopicInfo>, setting: string, mainPose?: string | null): string {
  const s = (setting ?? '').trim();
  if (s) return s;
  const fused = isFusedPoseTopic(topics, mainPose);
  const poseSource = firstTopicWithRole(topics, 'poseSource');
  if (poseSource && !fused) return poseSource;
  const tagCount = firstTopicWithRole(topics, 'tagCount');
  if (tagCount) return tagCount;
  if (topics['Limelight/tagCount']) return 'Limelight/tagCount';
  if (poseSource) return poseSource;
  const valid = firstTopicWithRole(topics, 'visionValid');
  if (valid) return valid;
  return TARGET_SEEN_NAMES.map((n) => `Limelight/${n}`).find((n) => topics[n]) ?? '';
}

/** A tags topic's value as a count: number -> itself, boolean -> 1 / 0, array (tag ids) -> its length. */
export function tagsFromValue(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (Array.isArray(v)) return v.length;
  return undefined;
}

/**
 * >= 1 tag -> 'fix'; a finite count below 1 -> 'odometry'; undefined -> 'unknown'.
 * A fused pose also passes its estimator's latest decision (fusedDecisionOf): a refused frame (any reason) ->
 * 'odometry', since the estimator only dead-reckons until it accepts one; "accepted" -> 'fix', unless a known count
 * says no tag is in view now (the decision holds until the next frame).
 */
export function poseSourceOf(tags: number | undefined | null, decision?: string | null): PoseSource {
  const known = tags != null && Number.isFinite(tags);
  if (decision) {
    if (decision !== FUSED_ACCEPTED) return 'odometry';
    return known && (tags as number) < 1 ? 'odometry' : 'fix';
  }
  if (!known) return 'unknown';
  return (tags as number) >= 1 ? 'fix' : 'odometry';
}

/** Uncertainty ring constants: r = base + perIn * distance + perSec * seconds since the last fix, capped at max. */
export const ODO_RING = { baseIn: 1, perIn: 0.02, perSec: 0.25, maxIn: 12, teleportIn: 30 } as const;

/**
 * Tracks how far the robot drove and how long it has been since the last AprilTag fix, for the odometry
 * uncertainty ring.  Feed it every pose update; moves of teleportIn or more (pose resets, replay jumps) are ignored.
 */
export class OdoUncertainty {
  private src: PoseSource = 'unknown';
  private lastFixMs: number | null = null;
  private odoStartMs: number | null = null;
  private distIn = 0;
  private lastX: number | null = null;
  private lastY: number | null = null;

  /** The latest source passed to update(). */
  get source(): PoseSource {
    return this.src;
  }

  /** Distance driven on odometry since the last fix (in). */
  get distanceIn(): number {
    return this.distIn;
  }

  reset(): void {
    this.src = 'unknown';
    this.lastFixMs = null;
    this.odoStartMs = null;
    this.distIn = 0;
    this.lastX = null;
    this.lastY = null;
  }

  update(source: PoseSource, x: number, y: number, nowMs: number): void {
    const okXY = Number.isFinite(x) && Number.isFinite(y);
    if (source === 'unknown') {
      // No idea where the pose comes from: start over (keeps no stale growth around).
      this.reset();
      return;
    }
    if (source === 'fix') {
      this.src = 'fix';
      this.lastFixMs = nowMs;
      this.odoStartMs = null;
      this.distIn = 0;
    } else {
      if (this.src !== 'odometry') this.odoStartMs = nowMs;
      this.src = 'odometry';
      if (okXY && this.lastX != null && this.lastY != null) {
        const d = Math.hypot(x - this.lastX, y - this.lastY);
        if (d < ODO_RING.teleportIn) this.distIn += d;
      }
    }
    if (okXY) {
      this.lastX = x;
      this.lastY = y;
    }
  }

  /** Seconds since the last tag fix, or null when there has been none. */
  sinceFixSec(nowMs: number): number | null {
    return this.lastFixMs == null ? null : Math.max(0, (nowMs - this.lastFixMs) / 1000);
  }

  /** Ring radius (in): the formula while on odometry, the base while fixed, 0 when the source is unknown. */
  radiusIn(nowMs: number): number {
    if (this.src === 'unknown') return 0;
    if (this.src === 'fix') return ODO_RING.baseIn;
    const since = this.lastFixMs ?? this.odoStartMs ?? nowMs;
    const sec = Math.max(0, (nowMs - since) / 1000);
    return Math.min(ODO_RING.maxIn, ODO_RING.baseIn + ODO_RING.perIn * this.distIn + ODO_RING.perSec * sec);
  }
}
