// The fused pose trace of the Field widget (7c S23, VISION-TOOLS-SPEC §3.4): a pose estimator's output (role fusedPose,
// fallback "Field/Fused") drawn as its own labeled trace and marker beside the robots, never as the main pose while an
// odometry pose exists.  Pure (relative .ts imports only), so node --test loads it; FieldWidget.tsx draws what it returns.
import type { TopicInfo } from '@shared/protocol';
import { frameHeadingToPedro, framePointToPedro, pedroHeadingToFrame, pedroPointToFrame, resolveFusedPoseTopics, type FieldFrame } from '../../field/routePlan.ts';
import { deg, fx, numArray, wrapDeg } from '../../lib/num.ts';

/** A pose in the pedro (drawing) frame: inches, heading in radians. */
export interface FusedPose {
  x: number;
  y: number;
  h: number;
}

/**
 * One piece of the trace in the pedro frame (x0, y0 the older end), with the fade of its age (the robots' trail rule)
 * and `along`, the trail length in inches at its older end (the dots' phase, see fusedTraceSegments).
 */
export interface FusedSegment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  alpha: number;
  along: number;
}

/** A step longer than this (in) is a pose reset, not travel (robot/poseTrail.ts counts travel the same way). */
const TELEPORT_IN = 60;

/** A recorded trail point (robot/poseTrail.ts PosePoint), in the topic's own frame. */
export interface FusedTrailPoint {
  t: number;
  x: number;
  y: number;
}

/**
 * The fused topics this view draws as traces: every fused pose (resolveFusedPoseTopics) that the view does not already
 * draw as a robot (its pose list, so a robot whose only pose is the fused one keeps it as the main pose) or as the
 * compare ghost.
 */
export function fusedTraceTopics(topics: Record<string, TopicInfo>, shown: readonly string[], compare?: string | null): string[] {
  return resolveFusedPoseTopics(topics).filter((n) => !shown.includes(n) && n !== compare);
}

/** The trace's label: "Fused", plus the topic's last part when more than one fused pose is drawn ("Fused (Back)"). */
export function fusedLabel(name: string, count: number): string {
  if (count <= 1) return 'Fused';
  const leaf = name.slice(name.lastIndexOf('/') + 1) || name;
  return `Fused (${leaf})`;
}

/** A fused pose value ([x, y, heading?] in `frame`) in the pedro frame, or null when it is not a pose. */
export function fusedMarker(value: unknown, frame: FieldFrame | undefined, S: number): FusedPose | null {
  const p = numArray(value);
  if (!p || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
  const [x, y] = framePointToPedro(frame, S, p[0], p[1]);
  const h0 = p.length >= 3 && Number.isFinite(p[2]) ? p[2] : 0;
  return { x, y, h: frameHeadingToPedro(frame, h0) };
}

/**
 * The trace pieces from a recorded trail (in `frame`), newest first, in the pedro frame: the same window and fade as
 * the robots' trails (points up to `trailMs` older than `refMs`, alpha = max(0.05, 0.9 x (1 - age / trailMs))).
 * `headAlong` is the trail length at the newest point (poseTrail getTravel); each piece's `along` counts back from it
 * (pose resets left out, as getTravel does), so a dash pattern started at `along` stays put on the field while the
 * trail grows, and runs on from piece to piece instead of starting over at each short piece.
 * None when the trail setting is off (trailMs <= 0).
 */
export function fusedTraceSegments(
  trail: readonly FusedTrailPoint[],
  frame: FieldFrame | undefined,
  S: number,
  refMs: number,
  trailMs: number,
  headAlong = 0,
): FusedSegment[] {
  const out: FusedSegment[] = [];
  if (!(trailMs > 0)) return out;
  let along = headAlong;
  for (let k = trail.length - 1; k > 0; k--) {
    const p1 = trail[k];
    const age = refMs - p1.t;
    if (age > trailMs) break;
    const p0 = trail[k - 1];
    const [x0, y0] = framePointToPedro(frame, S, p0.x, p0.y);
    const [x1, y1] = framePointToPedro(frame, S, p1.x, p1.y);
    const d = Math.hypot(x1 - x0, y1 - y0);
    if (d < TELEPORT_IN) along -= d;
    out.push({ x0, y0, x1, y1, alpha: Math.max(0.05, (1 - age / trailMs) * 0.9), along });
  }
  return out;
}

/**
 * The readout row of a fused pose, in the display frame like the robot rows: "Fused: x 72.0, y 36.0, heading 90.0°",
 * plus its distance to the main robot when there is one (", 1.5 in from Robot"); null when there is no pose yet.
 */
export function fusedReadoutRow(
  label: string,
  pose: FusedPose | null,
  disp: FieldFrame,
  S: number,
  main?: { label: string; pose: FusedPose } | null,
): string | null {
  if (!pose) return null;
  const [x, y] = pedroPointToFrame(disp, S, pose.x, pose.y);
  const hd = pedroHeadingToFrame(disp, pose.h);
  let row = `${label}: x ${fx(x)}, y ${fx(y)}, heading ${fx(wrapDeg(deg(hd)))}°`;
  if (main) row += `, ${fx(Math.hypot(pose.x - main.pose.x, pose.y - main.pose.y))} in from ${main.label}`;
  return row;
}
