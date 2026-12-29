// A camera's robot pose as text, in the frame the rest of the dashboard shows (the Field card and the Odometry card), so
// one robot never has two sets of numbers on one page.  The pose as the camera sent it stays in the tooltip.
// Pure (no React, no store), so tests/limelightPose.test.mjs runs it in node: keep the runtime imports relative, with
// the .ts suffix.
import { frameHeadingToPedro, framePointToPedro, pedroHeadingToFrame, pedroPointToFrame, type FieldFrame } from '../../field/routePlan.ts';
import { deg, fixed, shownDeg, signed as signedText } from '../../lib/num.ts';

/** [x, y, heading] in inches and radians; a pose without a heading has two entries. */
export type PoseNumbers = readonly number[];

/** The frame's short name. */
export function frameLabel(frame: FieldFrame): string {
  return frame === 'ftc' ? 'FTC' : 'Pedro';
}

/** A pose in one field frame -> another.  S = field side (in). */
export function convertPose(pose: PoseNumbers, from: FieldFrame, to: FieldFrame, S: number): number[] {
  if (from === to) return [...pose];
  const [px, py] = framePointToPedro(from, S, pose[0], pose[1]);
  const xy = [...pedroPointToFrame(to, S, px, py)];
  return pose.length > 2 ? [...xy, pedroHeadingToFrame(to, frameHeadingToPedro(from, pose[2]))] : xy;
}

/** "−12.3" with a real minus sign, one decimal, never "−0.0". */
const signed = (v: number): string => signedText(v, 1, false);

/** A pose in parts joined by " · ": "x 12.3", "y −45.6 in", "90.0°", or a dash without a pose. */
export function posePartsText(pose: PoseNumbers | null): string[] {
  if (!pose) return ['—'];
  const parts = [`x ${signed(pose[0])}`, `y ${signed(pose[1])} in`];
  if (pose.length > 2) parts.push(`${signed(shownDeg(deg(pose[2])))}°`);
  return parts;
}

/** The pose as it was sent, for a tooltip: "As sent (FTC frame): x 61.7, y −12.6 in, 0.2°". */
export function rawPoseText(pose: PoseNumbers | null, frame: FieldFrame): string {
  return pose ? `As sent (${frameLabel(frame)} frame): ${posePartsText(pose).join(', ')}` : '';
}
