// Measure-only target map (DRIVE-TUNING-SPEC §3.1 and §3.4): the fallback for Pedro 1.x, FTCLib or SolversLib drives,
// swerve, and a team's own code.  Any test runs in any order; results are shown and copied as text, and can fill the
// kinetic.project.json robot fields.  Data only.
import type { DriveTarget, TargetMap } from '../targetMap.ts';
import { odometryStdDevsTargets, robotBlockTargets } from './common.ts';

export const measureTargets: DriveTarget[] = [...robotBlockTargets, ...odometryStdDevsTargets];

export const measureMap: TargetMap = { profile: 'measure', targets: measureTargets };
