// The path optimizer's request and result, shared by the search (optimize.ts, in a worker) and the panel (ui/).
import type { KAuto, KPath, KPose, KProject } from '@shared/protocol';
import type { SeasonPack } from '@shared/season';

/** What a moved pose does with the robot's heading.  The aim point is in the project frame. */
export type HeadingRule = { kind: 'keep' } | { kind: 'aim'; x: number; y: number } | { kind: 'turn'; maxDeg: number };

export interface PoseAllowance {
  poseId: string;
  radiusIn: number;
  heading: HeadingRule;
}

/** Path ends (and linked middle waypoints) that must stay one place in every auto. */
export interface PoseGroup {
  /** Stable for the same files. */
  id: string;
  /** The linked name, else for example "End of A, start of B". */
  label: string;
  /** Project frame. */
  at: KPose;
  /** `end` is a waypoint index for a linked middle waypoint. */
  members: { path: string; end: 'start' | 'end' | number }[];
  /** Everything that changes when the pose moves. */
  paths: string[];
  autos: string[];
  /** Why the pose cannot move, or null. */
  fixedReason: string | null;
}

export interface OptimizeOptions {
  curves: boolean;
  waypoints: boolean;
  turnTiming: boolean;
  /** Also change stretches with a point-towards zone or a command that runs over a stretch (never a constraint zone). */
  heldStretches: boolean;
  /**
   * Room (in) to keep beside every obstacle and the wall, on top of their margins.  Where the drawn route is closer than
   * that, the new one may be as close.
   */
  extraRoomIn: number;
}

export const EXTRA_ROOM_IN = 2;
export const MAX_EXTRA_ROOM_IN = 12;

export interface OptimizeRequest {
  project: KProject;
  /** The season whose rules the Issues list checks: a start that breaks none keeps to them. */
  season?: SeasonPack | null;
  paths: Record<string, KPath>;
  autos: Record<string, KAuto>;
  target: { kind: 'path' | 'auto'; name: string };
  options: OptimizeOptions;
  poses: PoseAllowance[];
  budgetMs: number;
}

export interface OptimizeProgress {
  /** 0 to 1. */
  fraction: number;
  /** Driving time of the target (s): as drawn, and the best so far. */
  before: number;
  best: number;
}

export interface PathChange {
  name: string;
  before: number;
  after: number;
  path: KPath;
  /** What changed, in a few words each. */
  what: string[];
}

export interface OptimizeResult {
  status: 'faster' | 'none' | 'error';
  /** For the person, with 'none' and 'error'. */
  message: string;
  /** Changed paths, the target's first. */
  paths: PathChange[];
  /** Set when linkedWaypoints changed. */
  project: KProject | null;
  /** Autos whose startingPose or pathfind rotation changed. */
  autos: Record<string, KAuto>;
  /** Every affected auto (buildTimeline totalS). */
  autoTimes: { name: string; before: number; after: number }[];
  poses: { id: string; label: string; from: KPose; to: KPose }[];
  /** With 'none': a faster route was left out for the reason in `message`, so other settings may not help. */
  blocked?: true;
  /** Points that the autos no longer get, and commands that no longer run, or not as long, a sentence each.  The person has to accept them. */
  lost?: string[];
  /** What the person should check, for example a marker with less time before the end of the path. */
  notes: string[];
}

/** A running search (client.ts startOptimize). */
export interface OptimizeRun {
  done: Promise<OptimizeResult>;
  /** Ends the search and answers with the best so far. */
  finishNow(): void;
  cancel(): void;
}
