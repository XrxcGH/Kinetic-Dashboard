// Drive Tuning analysis of OCTOQUAD: each pod's direction and ticks per inch, from a push forward and a push to the left.
// Not yet hub-tested with an OctoQuad.
import { GOBILDA_POD_TICKS_PER_IN, podPush } from '../../tuning/drive/push.ts';
import type { AnalyzeContext, TestAnalysis, TestRun } from './analysisTypes.ts';
import { analysis, finite, fmtPct, fmtValue, num, nums, refused, runFailed } from './analysisHelpers.ts';

/** One OctoQuad pod as OCTOQUAD found it. */
export interface OctoQuadPod {
  /** The pod's place in the robot's pod list (FtcDriveIO's channel order: par0, par, par1, perp). */
  pod: number;
  /** x when it followed the push forward, y the push to the left; null when it barely counted in either. */
  axis: 'x' | 'y' | null;
  /** FORWARD when it counted up moving forward (x pod) or left (y pod); null when it has no axis. */
  direction: 'FORWARD' | 'REVERSE' | null;
  ticksPerInch: number;
  /** Ticks in the other push as a fraction of its own push's ticks (a crooked push or a slipping pod); NaN when unknown. */
  crossTalk: number;
}

/** A pod moved in a push when it counted more than this (DriveProc.MOVED_TICKS). */
const POD_MOVED_TICKS = 200;
/** Cross-talk above this fraction is flagged (a push about 3° off straight). */
export const OCTOQUAD_CROSS_LIMIT = 0.05;
/** Two pods of the same type should agree within this fraction. */
const POD_AGREE = 0.05;
/** Within this fraction of a goBILDA preset, the note names the pod type. */
const PRESET_MATCH = 0.02;

/** OCTOQUAD's values are shown, not written, until a robot run checks Pedro's OctoQuadConfig names. */
export const OCTOQUAD_READ_ONLY_NOTE =
  "Shown, not written: Kinetic has not checked these settings against Pedro Pathing's OctoQuadConfig on a robot yet. Set the pod directions and the ticks per unit in your code by hand.";
export const OCTOQUAD_NOT_HUB_TESTED = 'New: this test has not been tried with a real OctoQuad yet. Check the result yourself.';
/** The OctoQuad keeps the encoder directions it was last given; the test reads the counts through them. */
export const OCTOQUAD_DIRECTION_NOTE =
  'Kinetic reads the counts with the encoder directions the OctoQuad has now (your code may set them when it starts). REVERSE means flip the direction that pod has now.';

/**
 * Each pod's axis, direction, and ticks per inch from its ticks in the push forward and the push to the left (null:
 * not pushed left), over the pushed distance, through push.ts podPush.  A pod follows the push it counted most in.
 */
export function octoQuadPods(forward: readonly number[], left: readonly number[] | null, distanceIn: number): OctoQuadPod[] {
  return forward.map((f, i) => {
    const l = left ? left[i] : NaN;
    const af = finite(f) ? Math.abs(f) : 0;
    const al = finite(l) ? Math.abs(l) : 0;
    if (Math.max(af, al) <= POD_MOVED_TICKS) return { pod: i, axis: null, direction: null, ticksPerInch: NaN, crossTalk: NaN };
    const axis = af >= al ? 'x' : 'y';
    const push = podPush(axis === 'x' ? f : l, distanceIn);
    const cross = axis === 'x' ? (left ? al / af : NaN) : af / al;
    return { pod: i, axis, direction: push.reversed ? 'REVERSE' : 'FORWARD', ticksPerInch: push.ticksPerInch, crossTalk: cross };
  });
}

/** The pod's name as Setup asks for it (parallel, then perpendicular), else its place in the list. */
function podName(i: number, count: number): string {
  if (count === 2) return i === 0 ? 'the parallel pod' : 'the perpendicular pod';
  return `pod ${i + 1}`;
}

/** "close to goBILDA's 4-bar pod (505.3)" when a value is within 2% of a preset, else ''. */
function presetWords(tpi: number): string {
  const presets: [string, number][] = [
    ['4-bar', GOBILDA_POD_TICKS_PER_IN.fourBar],
    ['swing-arm', GOBILDA_POD_TICKS_PER_IN.swingArm],
  ];
  const hit = presets.find(([, v]) => Math.abs(tpi - v) / v <= PRESET_MATCH);
  return hit ? ` That is within 2% of goBILDA's ${hit[0]} pod (${fmtValue(hit[1], 4)}).` : '';
}

/**
 * OCTOQUAD: the forward (x) pod and the strafe (y) pod, each with its direction and ticks per inch, over
 * the tape distance when one was typed, else the lane distance the robot used.  Read-only (OCTOQUAD_READ_ONLY_NOTE):
 * `canon` keeps podDirection.x and podDirection.y (1 FORWARD, −1 REVERSE), and ticksPerInch.x and ticksPerInch.y.
 */
export function analyzeOctoQuad(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const v = run.values;
  const count = num(v.podCount);
  if (count === 0) {
    return refused('OCTOQUAD', runFailed(run) ?? 'No OctoQuad pod channels were read. Name the parallel and perpendicular pod channels in Setup, then run it again.');
  }
  if (v.forwardDone !== true) {
    return refused('OCTOQUAD', runFailed(run) ?? 'The push forward did not finish. Push the robot forward, hold it still for a moment, and run it again.');
  }
  const typed = num(ctx.typedDistanceIn);
  const dist = typed > 0 ? typed : num(v.distanceIn);
  if (!(dist > 0)) return refused('OCTOQUAD', 'Enter the distance you pushed the robot, in inches.');
  const forward = nums(v.forwardPods);
  const left = v.leftDone === true ? nums(v.leftPods) : null;
  const pods = octoQuadPods(forward, left, dist);
  const x = pods.find((p) => p.axis === 'x');
  const y = pods.find((p) => p.axis === 'y');
  if (!x && !y) return refused('OCTOQUAD', "No pod counted during the pushes. Check the OctoQuad's pod channels and cables in Setup.");
  const notes: string[] = [];
  const warnings: string[] = [];
  const canon: Record<string, number> = {};
  const n = forward.length;
  for (const [p, word] of [
    [x, 'forward (x)'],
    [y, 'strafe (y)'],
  ] as const) {
    if (!p) continue;
    const moving = p.axis === 'x' ? 'forward' : 'left';
    const name = podName(p.pod, n);
    notes.push(
      `The ${word} pod is ${name}: ${p.direction} (it counted ${p.direction === 'FORWARD' ? 'up' : 'down'} moving ${moving}), ${fmtValue(p.ticksPerInch, 4)} ticks per inch.${presetWords(p.ticksPerInch)}`,
    );
    canon[`podDirection.${p.axis}`] = p.direction === 'REVERSE' ? -1 : 1;
    canon[`ticksPerInch.${p.axis}`] = p.ticksPerInch;
    if (finite(p.crossTalk) && p.crossTalk > OCTOQUAD_CROSS_LIMIT) {
      warnings.push(
        `The ${word} pod also counted ${fmtPct(p.crossTalk)} of its own push in the other push. Push straighter, along a wall or a tape, and run it again.`,
      );
    }
    // Setup names the parallel pod first and the perpendicular pod last: a pod on the other axis means swapped channels.
    if (n === 2 && ((p.axis === 'x' && p.pod !== 0) || (p.axis === 'y' && p.pod !== 1))) {
      warnings.push(`The ${word} pod is ${name}. The parallel and perpendicular channels in Setup may be swapped.`);
    }
  }
  // Without the push to the left a strafe pod cannot count, so only a run with both pushes flags a still pod.
  for (const p of left ? pods : []) {
    if (!p.axis) warnings.push(`${capitalize(podName(p.pod, n))} barely counted in either push. Check its channel number and cable.`);
  }
  const sameAxis = pods.filter((p) => p.axis === 'x').length > 1 || pods.filter((p) => p.axis === 'y').length > 1;
  if (sameAxis) warnings.push('Two pods followed the same push. Check the pod channels in Setup.');
  if (!left) {
    if (v.lateral === true) warnings.push('The push to the left did not finish, so the strafe pod has no result. Run it again and push the robot to its left too.');
    else notes.push('Only the push forward was measured, so the strafe pod has no result.');
  } else if (!y) {
    warnings.push('No pod followed the push to the left. Check the perpendicular pod channel in Setup.');
  }
  if (x && y && Math.abs(x.ticksPerInch - y.ticksPerInch) / Math.max(x.ticksPerInch, y.ticksPerInch) > POD_AGREE) {
    warnings.push(
      `The two pods read ${fmtValue(x.ticksPerInch, 4)} and ${fmtValue(y.ticksPerInch, 4)} ticks per inch. If they are the same type of pod, measure the distance and push again.`,
    );
  }
  const poseIn = num(v.forwardPoseIn);
  if (poseIn > 0) notes.push(`The OctoQuad's own localizer read ${fmtValue(poseIn, 4)} in for the push forward of ${fmtValue(dist, 4)} in.`);
  notes.push(`Over ${fmtValue(dist, 4)} in ${typed > 0 ? '(your tape distance)' : '(the lane distance)'}.`);
  notes.push(OCTOQUAD_DIRECTION_NOTE, OCTOQUAD_READ_ONLY_NOTE, OCTOQUAD_NOT_HUB_TESTED);
  return analysis('OCTOQUAD', { values: [], produces: [], notes, warnings, canon });
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}
