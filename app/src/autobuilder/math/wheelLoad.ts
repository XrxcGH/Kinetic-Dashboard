// Where a mecanum path asks the wheels for more than their top speed.  The planner (here and on the robot) limits the
// robot's own speed and turning, but not the direction it moves in: a diagonal at the wheels' top speed needs 1.41
// times that speed from two of them.  The robot then scales every wheel down and falls behind the plan.
import type { KProject } from '@shared/protocol';
import { DEG, shortestDeltaDeg, type Trajectory } from './trajectory.ts';

/** Shares of the top speed up to this are left alone: a measured top speed is no more exact than this. */
const LOAD_TOLERANCE = 1.02;

export interface WheelLoad {
  /** The fastest wheel's planned speed as a share of the top wheel speed (1.41 = 141%). */
  share: number;
  /** When it happens (s). */
  timeS: number;
}

/** The planned wheel speed of the fastest wheel, by KineticMecanum's equations: |forward| + |strafe| + |turn|. */
export function mecanumWheelSpeed(velIn: number, travelFromHeadingDeg: number, angVelDeg: number, turnRadiusIn: number, strafeMultiplier: number): number {
  const a = travelFromHeadingDeg * DEG;
  return Math.abs(velIn * Math.cos(a)) + Math.abs(velIn * Math.sin(a)) * strafeMultiplier + Math.abs(angVelDeg * DEG) * turnRadiusIn;
}

/** The worst moment of a mecanum path that needs more than the wheels' top speed, else null. */
export function wheelOverload(traj: Trajectory, project: KProject): WheelLoad | null {
  const r = project.robot;
  if (r.drivetrain !== 'mecanum' || !(r.maxWheelSpeedIn > 0)) return null;
  const radius = (r.trackWidthIn + r.wheelbaseIn) / 2;
  let worst: WheelLoad = { share: 0, timeS: 0 };
  for (const s of traj.states) {
    const share = mecanumWheelSpeed(s.velIn, shortestDeltaDeg(s.rotationDeg, s.headingDeg), s.angVelDeg, radius, r.strafeMultiplier ?? 1) / r.maxWheelSpeedIn;
    if (share > worst.share) worst = { share, timeS: s.timeS };
  }
  return worst.share > LOAD_TOLERANCE ? worst : null;
}

export function wheelOverloadText(load: WheelLoad): string {
  return `This path needs ${Math.round(load.share * 100)}% of the wheels' top speed, so the robot will fall behind it`;
}
