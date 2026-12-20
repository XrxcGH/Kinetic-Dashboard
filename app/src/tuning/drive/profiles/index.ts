// Drive Tuning profiles (DRIVE-TUNING-SPEC §3.1, §5.1): one target map per built profile (Phase 1, plus Pedro 2.x from
// Phase 2 and Road Runner 0.5.x from Phase 3).  nextftcMap is built (profiles/nextftc.ts) but is not in TARGET_MAPS
// until NextFTC's getter names are checked against its released sources.  The Kinetic starter template (D14) is built,
// but its map is the project's own kinetic.template.json (lib/templateProject.ts, profiles/template.ts), so it has no
// entry in TARGET_MAPS either.  Data only.
import type { ProfileId, TargetMap } from '../targetMap.ts';
import { kineticMap } from './kinetic.ts';
import { measureMap } from './measure.ts';
import { nextftcMap } from './nextftc.ts';
import { pedro2Map } from './pedro2.ts';
import { pedro3Map } from './pedro3.ts';
import { rr05Map } from './rr05.ts';
import { rr1Map } from './rr1.ts';

export interface ProfileInfo {
  id: ProfileId;
  /** As shown in the profile picker. */
  label: string;
  /** 1 = built in this version (the picker offers it); 2 or 3 = the later phase that builds it (listed by name). */
  phase: 1 | 2 | 3;
}

/** Every profile Kinetic knows, in picker order. */
export const PROFILES: readonly ProfileInfo[] = [
  { id: 'pedro3', label: 'Pedro Pathing 3 (Foresight)', phase: 1 },
  { id: 'pedro2', label: 'Pedro Pathing 2.x', phase: 1 },
  { id: 'rr1', label: 'Road Runner 1.0', phase: 1 },
  { id: 'rr05', label: 'Road Runner 0.5.x (legacy)', phase: 1 },
  { id: 'kinetic', label: 'Kinetic follower', phase: 1 },
  { id: 'template', label: 'Kinetic starter template', phase: 1 },
  { id: 'measure', label: 'Measure only', phase: 1 },
  { id: 'nextftc', label: 'NextFTC drive config', phase: 3 },
];

/** The picker entry of a profile (Measure only for an unknown id). */
export function profileInfo(id: ProfileId): ProfileInfo {
  return PROFILES.find((p) => p.id === id) ?? PROFILES.find((p) => p.id === 'measure')!;
}

/** The built-in target maps (every profile the picker offers). */
export const TARGET_MAPS: Partial<Record<ProfileId, TargetMap>> = {
  pedro3: pedro3Map,
  pedro2: pedro2Map,
  rr1: rr1Map,
  rr05: rr05Map,
  kinetic: kineticMap,
  measure: measureMap,
};

export { kineticMap, measureMap, nextftcMap, pedro2Map, pedro3Map, rr05Map, rr1Map };
export { localizerTypeTarget, templateDriveTargets, templateUsesImu, TEMPLATE_IMU_ROLE, TEMPLATE_LOCALIZER_ROLES, TEMPLATE_MOTOR_ROLES } from './template.ts';
export { pedro2TargetsForMode, pedro2ModesOf, type Pedro2Mode } from './pedro2.ts';
export { RR_WHEEL_POSITION_DEFAULTS } from './rr1.ts';
