// Targets shared by several profiles (DRIVE-TUNING-SPEC §3.5 LOCALIZATION, §3.12).  Data only (item 7 plan R5).
import type { DriveTarget } from '../targetMap.ts';

/** One argument of a call in team code (`<member>(...)`, call-argument writer); "{call:<member>}" is the calling class. */
export function callArg(member: string, arg: number, suffix: string, units: string, extra: Partial<DriveTarget> = {}): DriveTarget {
  return {
    id: `${member}.${suffix}`,
    file: `{call:${member}}`,
    classChain: [`{call:${member}}`],
    member,
    shape: 'callArgs',
    call: member,
    arg,
    units,
    applies: 'deploy',
    result: `${member}.${suffix}`,
    ...extra,
  };
}

/**
 * Suggested odometry standard deviations for VISION-TOOLS-SPEC's KineticPoseEstimator: advisory (shown with copy), and
 * written only through the call-argument writer when the team's code already calls odometryStdDevs with literals.
 */
export const odometryStdDevsTargets: DriveTarget[] = [
  callArg('odometryStdDevs', 0, 'xIn', 'in', { label: 'Odometry std dev x', valid: { sign: 'positive' }, measuredBy: ['LOCALIZATION'], advisory: true, suggestion: true }),
  callArg('odometryStdDevs', 1, 'yIn', 'in', { label: 'Odometry std dev y', valid: { sign: 'positive' }, measuredBy: ['LOCALIZATION'], advisory: true, suggestion: true }),
  callArg('odometryStdDevs', 2, 'headingRad', 'rad', { label: 'Odometry std dev heading', valid: { sign: 'positive' }, measuredBy: ['LOCALIZATION'], advisory: true, suggestion: true }),
];

/** A kinetic.project.json value (written by the Drive Tuning page through the Auto Builder's project API). */
export function projectValue(path: string[], member: string, units: string, applies: DriveTarget['applies'], extra: Partial<DriveTarget> = {}): DriveTarget {
  return {
    id: [...path, member].join('.'),
    file: 'kinetic.project.json',
    classChain: path,
    member,
    shape: 'projectJson',
    units,
    applies,
    result: member,
    ...extra,
  };
}

/** robot.* values Kinetic measures: written with provenance "measured" (MECHANISM-TOOLS-SPEC §3.8 vocabulary). */
export const robotBlockTargets: DriveTarget[] = [
  projectValue(['robot'], 'maxWheelSpeedIn', 'in/s', 'nextInit', {
    label: 'Max wheel speed',
    valid: { sign: 'positive' },
    measuredBy: ['VMAX'],
    suggestion: true,
    provenance: true,
  }),
  projectValue(['robot'], 'trackWidthIn', 'in', 'nextInit', {
    label: 'Track width',
    valid: { sign: 'positive' },
    measuredBy: ['RAMP_ANGULAR'],
    provenance: true,
  }),
  projectValue(['robot'], 'strafeMultiplier', '', 'nextInit', {
    label: 'Strafe multiplier',
    valid: { sign: 'positive' },
    measuredBy: ['PUSH_LATERAL', 'RAMP_LATERAL'],
    provenance: true,
    when: { drive: ['mecanum', 'xdrive'] },
    note: 'Absent in the file means 1.',
  }),
];
