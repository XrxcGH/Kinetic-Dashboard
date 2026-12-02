// Field frames and alliance flips (AUTO-DESIGN.md 2.13).  Pure and test-importable.  Owner: math agent.
// toPedro / fromPedro / rotationToPedro / rotationFromPedro MUST stay identical to app/src/special/routePlan.ts
// framePointToPedro / pedroPointToFrame / frameHeadingToPedro / pedroHeadingToFrame (the Field widget's convention) and
// to Java com.kinetic.auto.KineticFrames.  tests/autobuilder-model.test.mjs compares them with routePlan.ts.
//   pedro: origin at the red audience corner, x right, y up, 0..S (the drawing frame).
//   ftc:   official FTC field frame, origin at the center; FTC (x, y) = (S/2 − pedroY, pedroX − S/2); heading = pedro + 90°.
import type { AllianceFlip, AutoFrame, KPath, KPoint, KPose, KProject } from '@shared/protocol';

export const FRAME_CONVENTION_VERSION = 2;

/** a − 360·ceil((a − 180) / 360): result in (−180, 180]. */
function wrap(a: number): number {
  return a - 360 * Math.ceil((a - 180) / 360);
}

/** Frame point -> pedro. */
export function toPedro(frame: AutoFrame, S: number, x: number, y: number): KPoint {
  return frame === 'ftc' ? { x: y + S / 2, y: S / 2 - x } : { x, y };
}

/** Pedro point -> frame. */
export function fromPedro(frame: AutoFrame, S: number, x: number, y: number): KPoint {
  return frame === 'ftc' ? { x: S / 2 - y, y: x - S / 2 } : { x, y };
}

/** Frame rotation (deg) -> pedro rotation (deg), wrapped to (−180, 180]. */
export function rotationToPedro(frame: AutoFrame, rotationDeg: number): number {
  return frame === 'ftc' ? wrap(rotationDeg - 90) : rotationDeg;
}

/** Pedro rotation (deg) -> frame rotation (deg), wrapped to (−180, 180]. */
export function rotationFromPedro(frame: AutoFrame, rotationDeg: number): number {
  return frame === 'ftc' ? wrap(rotationDeg + 90) : rotationDeg;
}

export function convertPoint(from: AutoFrame, to: AutoFrame, S: number, x: number, y: number): KPoint {
  if (from === to) return { x, y };
  const p = toPedro(from, S, x, y);
  return fromPedro(to, S, p.x, p.y);
}

export function convertRotation(from: AutoFrame, to: AutoFrame, rotationDeg: number): number {
  return from === to ? rotationDeg : rotationFromPedro(to, rotationToPedro(from, rotationDeg));
}

/** Flips a point given in `frame` (design 2.13: the flip is defined in pedro). */
export function flipPoint(flip: AllianceFlip, frame: AutoFrame, S: number, x: number, y: number): KPoint {
  if (flip === 'none') return { x, y };
  const p = toPedro(frame, S, x, y);
  const q = flip === 'mirrorX' ? { x: S - p.x, y: p.y } : flip === 'mirrorY' ? { x: p.x, y: S - p.y } : { x: S - p.x, y: S - p.y };
  return fromPedro(frame, S, q.x, q.y);
}

/** Flips a pedro rotation (deg). */
export function flipPedroRotation(flip: AllianceFlip, rotationDeg: number): number {
  switch (flip) {
    case 'none':
      return rotationDeg;
    case 'mirrorX':
      return wrap(180 - rotationDeg);
    case 'mirrorY':
      return wrap(-rotationDeg);
    case 'rotate180':
      return wrap(rotationDeg + 180);
  }
}

/** Flips a rotation given in `frame` (converted through pedro). */
export function flipRotation(flip: AllianceFlip, frame: AutoFrame, rotationDeg: number): number {
  if (flip === 'none') return rotationDeg;
  return rotationFromPedro(frame, flipPedroRotation(flip, rotationToPedro(frame, rotationDeg)));
}

export function flipPose(flip: AllianceFlip, frame: AutoFrame, S: number, pose: KPose): KPose {
  const p = flipPoint(flip, frame, S, pose.x, pose.y);
  return { x: p.x, y: p.y, rotationDeg: flipRotation(flip, frame, pose.rotationDeg) };
}

/** The other alliance's version of a path (design 2.13).  Same object when the flip is 'none'. */
export function flipPath(path: KPath, project: KProject): KPath {
  const flip = project.allianceFlip;
  if (flip === 'none') return path;
  const S = project.fieldSizeIn;
  const f = path.frame;
  const fp = (p: KPoint | null): KPoint | null => (p ? flipPoint(flip, f, S, p.x, p.y) : null);
  const fr = (r: number) => flipRotation(flip, f, r);
  const mirror = flip === 'mirrorX' || flip === 'mirrorY';
  return {
    ...path,
    waypoints: path.waypoints.map((w) => ({ ...w, anchor: fp(w.anchor)!, prevControl: fp(w.prevControl), nextControl: fp(w.nextControl) })),
    rotationTargets: path.rotationTargets.map((r) => ({ ...r, rotationDeg: fr(r.rotationDeg) })),
    pointTowardsZones: path.pointTowardsZones.map((z) => {
      const p = flipPoint(flip, f, S, z.x, z.y);
      return { ...z, x: p.x, y: p.y, offsetDeg: mirror ? -z.offsetDeg : z.offsetDeg };
    }),
    idealStartingState: { ...path.idealStartingState, rotationDeg: fr(path.idealStartingState.rotationDeg) },
    goalEndState: { ...path.goalEndState, rotationDeg: fr(path.goalEndState.rotationDeg) },
  };
}

/** True when `alliance` needs the flipped version of the files. */
export function flipsFor(project: KProject, alliance: 'red' | 'blue' | null | undefined): boolean {
  return !!alliance && alliance !== project.defaultAlliance && project.allianceFlip !== 'none';
}
