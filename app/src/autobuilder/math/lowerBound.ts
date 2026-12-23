// Lower-bound path time (R22): the fastest a path could run on this robot.  Pure and test-importable.
//
// The path keeps its shape, rotation, stops, start and end speeds, and its own acceleration limits (speeding up,
// braking, sideways, and turn acceleration, per constraint zone).  Only speed is raised: the speed and turn-speed
// limits go to what the wheels can do at robot.maxWheelSpeedIn (the full speed: batteryScale is not applied).
//
// The time comes from the planner itself (trajectory.ts generateTrajectory) with those limits.  Every speed cap is at
// least the planner's own cap at the same sample, and the profile only gets faster when a cap rises, so the bound is
// never longer than the planner's time for the same path.
import type { KConstraints, KPath, KProject } from '@shared/protocol';
import { generateTrajectory, physicalCaps } from './trajectory.ts';

const pos = (v: number) => Number.isFinite(v) && v > 0;

/** The constraints with only their speed limits raised.  An invalid speed stays, so the planner still reports it. */
function raiseSpeed(c: KConstraints, vTop: number, wTop: number): KConstraints {
  return { ...c, maxVelIn: pos(c.maxVelIn) ? vTop : c.maxVelIn, maxAngVelDeg: pos(c.maxAngVelDeg) ? wTop : c.maxAngVelDeg };
}

/**
 * The shortest time (s) the path could take: its own acceleration limits, with speed limited only by the robot.
 * Throws the planner's Error (a user-facing message) for an invalid path, robot, or constraint.
 */
export function lowerBoundTimeS(path: KPath, project: KProject): number {
  const full: KProject = { ...project, batteryScale: 1 };
  const { vPhys, wPhys } = physicalCaps(full);
  const fast: KPath = {
    ...path,
    useDefaultConstraints: false,
    globalConstraints: raiseSpeed(path.useDefaultConstraints ? project.defaultConstraints : path.globalConstraints, vPhys, wPhys),
    constraintZones: path.constraintZones.map((z) => ({ ...z, constraints: raiseSpeed(z.constraints, vPhys, wPhys) })),
  };
  return generateTrajectory(fast, full).totalTimeS;
}
