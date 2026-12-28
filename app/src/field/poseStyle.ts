// One look for the robot's poses on every field card: the 2D Field widget, the
// Autos page field, the Auto Builder live view, the 3D Field page, and the 3D Field card.
//
// - Actual: the true pose (a topic named Field/Truth under any log folder, or the app-side role truthPose; see
//   robot/poseRank.ts truthPoseTopic) is the solid robot.
// - Estimate: the robot's own pose (the ranked main pose, for example Field/Robot) is drawn see-through, with its body at
//   ESTIMATE_OPACITY and a dashed outline. With no actual pose the estimate is the solid robot, as before.
// - Measured: the vision pose stays the fading dashed ghost (widgets/special/fieldConfig.ts ghostState).
//
// The legend (field/poseLegend.tsx) says which is which in words, with swatches that repeat the look, only while both
// the actual pose and the estimate are drawn; the error readout (estimate vs. actual: distance and heading) goes with it.
// Pure and node-importable: relative runtime imports with .ts, no DOM.
import type { TopicInfo } from '../../shared/protocol.ts';
import { asFieldFrame, frameHeadingToPedro, framePointToPedro, type FieldFrame } from './routePlan.ts';
import { fixed, shownDeg } from '../lib/num.ts';

/** The three kinds of robot pose a field card can draw. */
export type PoseKind = 'actual' | 'estimate' | 'measured';

/** The words for each kind (sentence case; the legend and the 3D labels use them; the copy lint reads them). */
export const POSE_KIND_WORD: Readonly<Record<PoseKind, string>> = {
  actual: 'Actual',
  estimate: 'Estimate',
  measured: 'Measured',
};

/** A pose's label: its kind, then where it comes from ("Estimate · Field/Robot"); the actual pose needs no source. */
export function poseKindLabel(kind: PoseKind, source?: string): string {
  return kind === 'actual' || !source ? POSE_KIND_WORD[kind] : `${POSE_KIND_WORD[kind]} · ${source}`;
}

/** The estimate's body (fill, and the whole 3D robot copy) is this see-through (1 = solid). */
export const ESTIMATE_OPACITY = 0.35;
/** The estimate's dashed outline, front edge, and heading arrow: lighter than solid, still easy to follow. */
export const ESTIMATE_LINE_OPACITY = 0.75;
/** The estimate's outline dash (CSS px on the 2D field). */
export const ESTIMATE_DASH: readonly number[] = [6, 4];

/** The legend's and the readout's words (sentence case; the copy lint reads them). */
export const POSE_LEGEND_TEXT = {
  name: 'Robot poses',
  main: 'Main',
  ghost: 'Ghost',
  error: 'Error',
} as const;

/** How far the estimate is from the actual pose: inches, and degrees in (-180, 180] (estimate minus actual). */
export interface PoseError {
  d: number;
  dh: number;
}

/** A pose in the Pedro (drawing) frame: inches and radians. */
export interface PedroPose {
  x: number;
  y: number;
  h: number;
}

const wrapDeg = (d: number) => {
  let a = d % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
};

/** The estimate's error against the actual pose (both in the same frame). */
export function poseErrorOf(estimate: PedroPose, actual: PedroPose): PoseError {
  return { d: Math.hypot(estimate.x - actual.x, estimate.y - actual.y), dh: wrapDeg(((estimate.h - actual.h) * 180) / Math.PI) };
}

/** Two poses this close (inches, and degrees of heading) are drawn one over the other, so one label names both. */
export const SAME_POSE_IN = 2;
export const SAME_POSE_DEG = 3;

/** True when two poses in the same frame are within SAME_POSE_IN and SAME_POSE_DEG of each other. */
export function samePose(a: PedroPose, b: PedroPose): boolean {
  const e = poseErrorOf(a, b);
  return e.d <= SAME_POSE_IN && Math.abs(e.dh) <= SAME_POSE_DEG;
}

/** "2.3 in, 1.5°" (a no-break space between each number and its unit). */
export function estimateErrorShort(e: PoseError): string {
  return `${fixed(e.d, 1)} in, ${fixed(shownDeg(e.dh), 1)}°`;
}

/** "Estimate vs. actual: 2.3 in, 1.5°", for the info box and the accessible name. */
export function estimateErrorText(e: PoseError): string {
  return `${POSE_KIND_WORD.estimate} vs. ${POSE_KIND_WORD.actual.toLowerCase()}: ${estimateErrorShort(e)}`;
}

function readPedro(t: TopicInfo | undefined, v: unknown, S: number, fallback: FieldFrame): PedroPose | null {
  if (!Array.isArray(v) || v.length < 2) return null;
  const [x, y, h] = v as unknown[];
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const frame = asFieldFrame(t?.meta?.frame) ?? fallback;
  const [px, py] = framePointToPedro(frame, S, x, y);
  return { x: px, y: py, h: frameHeadingToPedro(frame, typeof h === 'number' && Number.isFinite(h) ? h : 0) };
}

/**
 * The error of `estimate` against `actual` from the robot store's topics and values (each topic in its meta.frame,
 * else `fallback`), or null while either has no pose. `S` is the field side in inches.
 */
export function posePairError(
  topics: Readonly<Record<string, TopicInfo>>,
  values: Readonly<Record<string, unknown>>,
  actual: string,
  estimate: string,
  S: number,
  fallback: FieldFrame = 'pedro',
): PoseError | null {
  const a = readPedro(topics[actual], values[actual], S, fallback);
  const e = readPedro(topics[estimate], values[estimate], S, fallback);
  return a && e ? poseErrorOf(e, a) : null;
}

/** One legend entry: the look (a swatch) and its words. */
export interface PoseLegendItem {
  kind: PoseKind;
  /** The bold word ("Actual", or a topic's name). */
  word: string;
  /** A muted word before it ("Main" or "Ghost" for a pose the user picked on the 3D page). */
  key?: string;
  /** The topic it draws (the item's tooltip). */
  topic?: string;
}

/** The legend of an actual pose and its estimate (and the measured vision pose while it shows). */
export function actualEstimateLegend(actual: string, estimate: string, measured?: string): PoseLegendItem[] {
  const out: PoseLegendItem[] = [
    { kind: 'actual', word: POSE_KIND_WORD.actual, topic: actual },
    { kind: 'estimate', word: POSE_KIND_WORD.estimate, topic: estimate },
  ];
  if (measured) out.push({ kind: 'measured', word: POSE_KIND_WORD.measured, topic: measured });
  return out;
}
