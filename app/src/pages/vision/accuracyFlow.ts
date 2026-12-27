// "Record in 5 s": the words and rules of one mark's flow (the countdown, the wait for a steady vision pose, and the
// recording), and which distances are recorded by default.  Pure.
import { DEFAULT_DISTANCES_IN, SAMPLE_PERIOD_MS, type Mark } from '../../tuning/visionAccuracy';
import type { RunViewState } from '../../tuning/runModel';

/** "Record in 5 s": the countdown after the mark's button, so the person can step out of the camera's view. */
export const RECORD_COUNTDOWN_S = 5;
/** A mark's button: "Record in 5 s", or "Record again in 5 s" once it has a result. */
export const recordLabel = (recorded: boolean) => `${recorded ? 'Record again' : 'Record'} in ${RECORD_COUNTDOWN_S} s`;
/** Why "Record in 5 s" is off while the robot is connected but no fresh vision pose arrives (shown beside it). */
export const WAITING_POSE_TEXT = 'Waiting for a vision pose';
/** "Record in 5 s" needs a fresh vision pose: the same rule the recording counts a frame by (state 'fresh'). */
export const poseReady = (state: string) => state === 'fresh';
/** The distances a person records by default, near and far: 2 distances x 2 angles = 4 marks.  "More marks" adds the rest. */
export const FEW_DISTANCES_IN: readonly number[] = DEFAULT_DISTANCES_IN.filter((_, i) => i % 2 === 0);
/** After the countdown, the vision pose must hold steady this long before recording starts. */
export const STEADY_MS = 1000;
/** Waiting for a steady pose gives up after this long (someone still in view, or the robot still rocking). */
export const STEADY_LIMIT_MS = 15000;

export const RECORD_INSTRUCTION = "Step out of the camera's view.";
export const SETTLE_INSTRUCTION = 'Waiting for the vision pose to hold still.';
export const RECORDING_INSTRUCTION = 'Recording. Keep everything still.';
export const NOT_STEADY_TEXT =
  `The vision pose did not hold still for 1 second. Check that nothing moves in front of the camera and that it sees the tag, then press Record in ${RECORD_COUNTDOWN_S} s again.`;
export const RECORD_CANCELLED = 'Nothing was recorded.';
export const RECORD_STOPPED = 'Nothing was kept for this mark.';

/** One reading of the vision pose while waiting for it to hold still (`t` in ms; `pose` null = no valid pose). */
export interface PoseObs {
  t: number;
  pose: readonly [number, number, number] | null;
}

/** How still is still: over `windowMs`, x and y within `moveIn` and the heading within `turnDeg`; `periodMs` = the tick. */
export interface SteadyRule {
  windowMs: number;
  moveIn: number;
  turnDeg: number;
  periodMs: number;
}

/**
 * The rule for a mark: vision noise grows with the distance, so a far mark gets more room.  The rule rejects motion (a
 * person walking off, the robot rocking), not the noise the test measures.
 */
export function steadyRuleFor(distanceIn: number): SteadyRule {
  return { windowMs: STEADY_MS, moveIn: Math.max(1, 0.03 * distanceIn), turnDeg: 2, periodMs: SAMPLE_PERIOD_MS };
}

/**
 * Whether the vision pose held steady for the whole window that ends at `nowMs`: the readings cover the window (the first
 * one inside it is within one tick of its start), every reading in it has a pose (a person in front of the camera hides
 * the tag), and x, y, and the heading each stayed inside the rule's band.
 */
export function steadyPose(obs: readonly PoseObs[], nowMs: number, rule: SteadyRule): boolean {
  const from = nowMs - rule.windowMs;
  const win = obs.filter((o) => o.t >= from && o.t <= nowMs);
  if (win.length < 3 || win[0].t > from + rule.periodMs) return false;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  let h0 = Infinity;
  let h1 = -Infinity;
  const first = win[0].pose;
  for (const o of win) {
    const p = o.pose;
    if (!p || !first || !p.every((v) => Number.isFinite(v))) return false;
    x0 = Math.min(x0, p[0]);
    x1 = Math.max(x1, p[0]);
    y0 = Math.min(y0, p[1]);
    y1 = Math.max(y1, p[1]);
    // the heading as a turn from the first reading, wrapped, so a pose near +-180 degrees is not a jump
    const d = Math.atan2(Math.sin(p[2] - first[2]), Math.cos(p[2] - first[2]));
    h0 = Math.min(h0, d);
    h1 = Math.max(h1, d);
  }
  return x1 - x0 <= rule.moveIn && y1 - y0 <= rule.moveIn && ((h1 - h0) * 180) / Math.PI <= rule.turnDeg;
}

/** The readings worth keeping at `nowMs` (the window and one tick before it). */
export function trimObs(obs: readonly PoseObs[], nowMs: number, rule: SteadyRule): PoseObs[] {
  const keep = nowMs - rule.windowMs - rule.periodMs;
  return obs.filter((o) => o.t >= keep);
}

/** A mark in floor words: "48 in straight out from tag 12, facing it", or "... 30° to the tag's left ..." off the line. */
export function markFloorWords(m: Pick<Mark, 'distanceIn' | 'angleDeg'>, tagId: number): string {
  const a = Math.abs(m.angleDeg);
  if (a < 0.5) return `${m.distanceIn} in straight out from tag ${tagId}, facing it`;
  // angleDeg turns counterclockwise from the way the tag faces: to the tag's left, as the tag sees it
  return `${m.distanceIn} in out from tag ${tagId}, ${a}° to the tag's ${m.angleDeg > 0 ? 'left' : 'right'}, facing it`;
}

/** Whether a list of distances is every default distance (More marks on). */
export function isAllDistances(values: readonly number[]): boolean {
  return values.length === DEFAULT_DISTANCES_IN.length && DEFAULT_DISTANCES_IN.every((d) => values.includes(d));
}

/** The distance list is the few default ones (any order). */
export function isFewDistances(values: readonly number[]): boolean {
  return values.length === FEW_DISTANCES_IN.length && FEW_DISTANCES_IN.every((d) => values.includes(d));
}

/** The one-person flow of one mark: the countdown, the wait for a steady pose, the recording, and how it ended. */
type FlowPhase = 'counting' | 'settling' | 'recording' | 'ended';
export interface Flow {
  markId: string;
  /** The mark in floor words (the run view's title). */
  title: string;
  phase: FlowPhase;
  want: number;
  settleAt?: number;
  end?: RunViewState;
  reason?: string | null;
}

/** The run view's state for a mark's flow. */
export function flowViewState(f: { phase: FlowPhase; end?: RunViewState }): RunViewState {
  if (f.phase === 'counting') return 'counting';
  if (f.phase === 'settling') return 'still';
  if (f.phase === 'recording') return 'running';
  return f.end ?? 'done';
}
