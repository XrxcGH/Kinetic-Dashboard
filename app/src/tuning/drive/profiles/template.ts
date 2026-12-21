// Kinetic starter template profile (DRIVE-TUNING-SPEC D14; item 9 S16).  The template drives with the Kinetic follower,
// so it runs the Kinetic profile's tests, order, and analysis (targetMap.ts kineticFollower); its targets come from the
// project's kinetic.template.json (lib/templateProject.ts), not from data here.  The template names its files and class
// chains in full, so no anchors are needed.  Data and pure helpers only.
import type { DriveLocalizerKind } from '@shared/protocol';
import type { DriveTarget } from '../targetMap.ts';
import { kineticTargets } from './kinetic.ts';

const KINETIC_BY_ID = new Map(kineticTargets.map((t) => [t.id, t]));

/**
 * The template map's Drive Tuning targets: every entry a drive test measures (its own measuredBy, or the Kinetic
 * profile entry's with the same id), every Advanced entry, and every entry that shares an id with the Kinetic profile.
 * An entry without `result` or `measuredBy` inherits them from that Kinetic entry.  The rest of the map (mechanisms,
 * vision, controls, and hardware facts) belongs to other pages.
 */
export function templateDriveTargets(targets: readonly DriveTarget[]): DriveTarget[] {
  const out: DriveTarget[] = [];
  for (const t of targets) {
    const k = KINETIC_BY_ID.get(t.id);
    const measuredBy = t.measuredBy ?? k?.measuredBy;
    if (!measuredBy?.length && !t.advanced && !k) continue;
    const r: DriveTarget = { ...t };
    const result = t.result ?? k?.result;
    if (result !== undefined) r.result = result;
    if (measuredBy) r.measuredBy = [...measuredBy];
    out.push(r);
  }
  return out;
}

/** The template's hardware roles for the four drive motors (kinetic.template.json `hardware`). */
export const TEMPLATE_MOTOR_ROLES = { fl: 'frontLeft', fr: 'frontRight', bl: 'backLeft', br: 'backRight' } as const;

/** The template's hardware roles for each localizer's devices, by Drive Tuning's job names (setupModel LOCALIZER_JOBS). */
export const TEMPLATE_LOCALIZER_ROLES: Partial<Record<DriveLocalizerKind, Record<string, string>>> = {
  pinpoint: { device: 'pinpoint' },
  otos: { device: 'otos' },
  deadWheels3: { par0: 'parLeft', par1: 'parRight', perp: 'perp' },
  deadWheels2: { par: 'parLeft', perp: 'perp' },
};

/** The template's IMU role. */
export const TEMPLATE_IMU_ROLE = 'imu';

/**
 * The entry that picks the localizer (RobotConstants.Localizer.TYPE in the template): an enum whose every choice is a
 * Drive Tuning localizer kind.  Found by its values, never by its id.
 */
export function localizerTypeTarget(targets: readonly DriveTarget[], kinds: readonly DriveLocalizerKind[]): DriveTarget | null {
  return (
    targets.find(
      (t) => t.valueKind === 'enum' && !!t.enumValues?.length && t.enumValues.every((v) => (kinds as readonly string[]).includes(v)) && t.shape !== 'projectJson',
    ) ?? null
  );
}

/**
 * The template reads the hub IMU with this localizer: an IMU test measures one of the targets that apply to it (with
 * measuredBy inherited from the Kinetic profile, as templateDriveTargets gives it).
 */
export function templateUsesImu(targets: readonly DriveTarget[], localizer: DriveLocalizerKind): boolean {
  return templateDriveTargets(targets).some((t) => t.measuredBy?.includes('IMU') && (!t.when?.localizer || t.when.localizer.includes(localizer)));
}
