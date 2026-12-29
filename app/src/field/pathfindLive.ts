// Runtime pathfinding on the field views (the robot's KineticAuto.pathfindTo and the Auto Builder's Pathfind to step):
// what the robot publishes about the running leg, read into one value the 2D Field widget, the Autos page field, and
// the Auto Builder canvas draw the same way (field/pathfindDraw.ts).  The planned path itself is Field/AutoTrajectory
// (AUTO_TOPICS.trajectory), published by the follower like every other path.
// Pure (no React, no DOM, no store): test-importable.
import type { TopicInfo } from '@shared/protocol';
import { fixed } from '../lib/num.ts';
import { asFieldFrame, frameHeadingToPedro, framePointToPedro, type FieldFrame } from './routePlan.ts';

/** Topics of the running pathfind leg (robot: KineticAuto.T_PF_*).  They appear once a leg has run. */
export const PATHFIND_TOPICS = {
  /** number[] [x, y, headingRad] of the goal, flipped for the alliance, in the frame of the auto's Field topics; [] = none. */
  goal: 'Kinetic/Auto/Pathfind/Goal',
  /** 'running' | 'finished' | 'failed' | 'interrupted' | 'idle' (a new OpMode). */
  status: 'Kinetic/Auto/Pathfind/Status',
  /** Why the leg failed, else ''. */
  error: 'Kinetic/Auto/Pathfind/Error',
  /** The linked waypoint of an Auto Builder Pathfind to step, else '' (a goal in code). */
  name: 'Kinetic/Auto/Pathfind/Name',
  /** Counts legs: a new value starts a new driven trail, also for the same goal. */
  run: 'Kinetic/Auto/Pathfind/Run',
} as const;

/** The follower's planned path and the pose the runner reads (AUTO_TOPICS.trajectory and AUTO_TOPICS.pose). */
export const PATHFIND_PATH_TOPIC = 'Field/AutoTrajectory';
export const PATHFIND_POSE_TOPIC = 'Field/AutoPose';

export type PathfindStatus = 'running' | 'failed';

export interface PathfindLive {
  /** Shown only while a leg runs, and after a failure until the next leg or OpMode. */
  status: PathfindStatus;
  /** Goal in pedro inches and radians (the drawing frame), or null when the robot sent none. */
  goal: { x: number; y: number; h: number } | null;
  /** The goal as the robot sent it (its frame), for text. */
  raw: [number, number] | null;
  /** Linked waypoint name, '' for a goal in code. */
  name: string;
  error: string;
  /** Frame of the auto's Field topics (the goal's and the trail's). */
  frame: FieldFrame;
}

interface RobotView {
  values: Record<string, unknown>;
  topics: Record<string, TopicInfo | undefined>;
}

/** Frame of the auto's Field topics: the planned path's, else the runner pose's, else pedro (the app's default). */
export function pathfindFrame(st: RobotView): FieldFrame {
  return asFieldFrame(st.topics[PATHFIND_PATH_TOPIC]?.meta?.frame) ?? asFieldFrame(st.topics[PATHFIND_POSE_TOPIC]?.meta?.frame) ?? 'pedro';
}

/** The pathfind leg to draw, or null (none ran, it finished or was interrupted, or a new OpMode started). */
export function readPathfindLive(st: RobotView, S: number): PathfindLive | null {
  const status = st.values[PATHFIND_TOPICS.status];
  if (status !== 'running' && status !== 'failed') return null;
  const frame = pathfindFrame(st);
  const g = st.values[PATHFIND_TOPICS.goal];
  let goal: PathfindLive['goal'] = null;
  let raw: PathfindLive['raw'] = null;
  if (Array.isArray(g) && g.length >= 2 && g.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    const [x, y] = framePointToPedro(frame, S, g[0], g[1]);
    goal = { x, y, h: frameHeadingToPedro(frame, typeof g[2] === 'number' ? g[2] : 0) };
    raw = [g[0], g[1]];
  }
  const name = st.values[PATHFIND_TOPICS.name];
  const error = st.values[PATHFIND_TOPICS.error];
  return { status: status as PathfindStatus, goal, raw, name: typeof name === 'string' ? name : '', error: typeof error === 'string' ? error : '', frame };
}

/** What the goal is called: the waypoint name, else its coordinates as the robot sent them. */
export function pathfindGoalName(live: PathfindLive): string {
  if (live.name) return live.name;
  return live.raw ? `(${fixed(live.raw[0], 1)}, ${fixed(live.raw[1], 1)})` : 'the goal';
}

/** One sentence for the accessible name, the readout, and the info box: "Pathfinding to Launch spot". */
export function pathfindText(live: PathfindLive): string {
  if (live.status === 'failed') return live.error ? `Pathfinding failed: ${live.error}` : 'Pathfinding failed';
  return `Pathfinding to ${pathfindGoalName(live)}`;
}

/** The chip next to the goal marker. */
export function pathfindGoalLabel(live: PathfindLive): string {
  if (live.status === 'failed') return live.name ? `${live.name}: no route` : 'No route';
  return live.name || 'Goal';
}

/**
 * The driven trail of the leg: the runner pose's points since the leg started (robot ms), in pedro inches, as a flat
 * [x0, y0, x1, y1, ...].  Empty before the leg's start is known.
 */
export function trailSince(points: readonly { t: number; x: number; y: number }[], startMs: number | null, frame: FieldFrame, S: number): number[] {
  if (startMs == null) return [];
  // the history is in time order: skip to the leg's start (binary search; it runs every frame over up to 8000 points)
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t < startMs) lo = mid + 1;
    else hi = mid;
  }
  const out: number[] = [];
  for (let i = lo; i < points.length; i++) {
    const p = points[i];
    const [x, y] = framePointToPedro(frame, S, p.x, p.y);
    out.push(x, y);
  }
  return out;
}

/** The planned path (Field/AutoTrajectory) in pedro inches, flat; empty when there is none. */
export function plannedPath(st: RobotView, S: number): number[] {
  const v = st.values[PATHFIND_PATH_TOPIC];
  if (!Array.isArray(v) || v.length < 4) return [];
  const frame = asFieldFrame(st.topics[PATHFIND_PATH_TOPIC]?.meta?.frame) ?? 'pedro';
  const out: number[] = [];
  for (let i = 0; i + 1 < v.length; i += 2) {
    const x = v[i];
    const y = v[i + 1];
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return [];
    const q = framePointToPedro(frame, S, x, y);
    out.push(q[0], q[1]);
  }
  return out;
}
