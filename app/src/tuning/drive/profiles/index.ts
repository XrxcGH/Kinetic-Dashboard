// Drive Tuning profiles (DRIVE-TUNING-SPEC §3.1, §5.1): one target map per Phase 1 profile.  Pedro 2.x, Road Runner
// 0.5.x, NextFTC, and the Kinetic template come in later phases (the template's map is read from its
// kinetic.template.json by loadTemplateTargetMap).  Data only.
import type { ProfileId, TargetMap } from '../targetMap.ts';
import { kineticMap } from './kinetic.ts';
import { measureMap } from './measure.ts';
import { pedro3Map } from './pedro3.ts';
import { rr1Map } from './rr1.ts';

export interface ProfileInfo {
  id: ProfileId;
  /** As shown in the profile picker. */
  label: string;
  /** The phase that builds it (1 = this version). */
  phase: 1 | 2 | 3;
}

/** Every profile Kinetic knows, in picker order. */
export const PROFILES: readonly ProfileInfo[] = [
  { id: 'pedro3', label: 'Pedro Pathing 3 (Foresight)', phase: 1 },
  { id: 'rr1', label: 'Road Runner 1.0', phase: 1 },
  { id: 'kinetic', label: 'Kinetic follower', phase: 1 },
  { id: 'measure', label: 'Measure only', phase: 1 },
  { id: 'pedro2', label: 'Pedro Pathing 2.x', phase: 2 },
  { id: 'template', label: 'Kinetic starter template', phase: 3 },
  { id: 'rr05', label: 'Road Runner 0.5.x (legacy)', phase: 3 },
  { id: 'nextftc', label: 'NextFTC drive config', phase: 3 },
];

export function profileInfo(id: ProfileId): ProfileInfo {
  return PROFILES.find((p) => p.id === id) ?? PROFILES[3];
}

/** The built-in target maps (Phase 1). */
export const TARGET_MAPS: Partial<Record<ProfileId, TargetMap>> = {
  pedro3: pedro3Map,
  rr1: rr1Map,
  kinetic: kineticMap,
  measure: measureMap,
};

export { kineticMap, measureMap, pedro3Map, rr1Map };
export { RR_WHEEL_POSITION_DEFAULTS } from './rr1.ts';
