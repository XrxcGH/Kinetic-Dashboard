// Kinetic follower target map (DRIVE-TUNING-SPEC §3.12).  Values live in kinetic.project.json and are written by the
// Drive Tuning page through the Auto Builder's project API (item 7 plan R5), never by the Java writer; the live paths
// are Kinetic number topics (KineticHolonomicController.PREFIX "Auto/Controller/", and the new
// "Auto/Controller/Feedforward/" topics, §4.3).  Pose-source offsets and scalars are calls in the team's code, written
// through the call-argument writer (non-literal arguments: manual edit).
// Data only.
import type { DriveTarget, TargetMap } from '../targetMap.ts';
import { callArg, odometryStdDevsTargets, projectValue, robotBlockTargets } from './common.ts';

const FF_NOTE = 'Power units per in/s by default; a project in volts mode uses volts (controller.feedforward.units).';

function gain(group: 'translation' | 'rotation', k: 'kP' | 'kI' | 'kD', units: string): DriveTarget {
  const Group = group === 'translation' ? 'Translation' : 'Rotation';
  return projectValue(['controller', group], k, units, 'immediate', {
    id: `controller.${group}.${k}`,
    label: `${Group} ${k}`,
    runtime: { path: `Auto/Controller/${Group}/${k}`, kind: 'topic' },
    valid: { min: 0 },
    measuredBy: ['FEEDBACK'],
    result: `${group}.${k}`,
    ...(group === 'rotation' ? { note: 'Also the heading controller that drivetrain aiming at a vision target uses.' } : {}),
  });
}

export const kineticTargets: DriveTarget[] = [
  projectValue(['controller', 'feedforward'], 'kV', 'power per in/s', 'immediate', {
    label: 'kV (velocity)',
    runtime: { path: 'Auto/Controller/Feedforward/kV', kind: 'topic' },
    valid: { sign: 'positive' },
    measuredBy: ['RAMP_FORWARD', 'FF_CHECK'],
    note: FF_NOTE,
  }),
  projectValue(['controller', 'feedforward'], 'kA', 'power per in/s²', 'immediate', {
    label: 'kA (acceleration)',
    runtime: { path: 'Auto/Controller/Feedforward/kA', kind: 'topic' },
    valid: { min: 0 },
    measuredBy: ['FF_CHECK'],
    note: FF_NOTE,
  }),
  projectValue(['controller', 'feedforward'], 'kStatic', 'power', 'immediate', {
    label: 'kStatic',
    runtime: { path: 'Auto/Controller/Feedforward/kStatic', kind: 'topic' },
    valid: { min: 0 },
    measuredBy: ['RAMP_FORWARD', 'FF_CHECK'],
    result: 'kS',
    note: FF_NOTE,
  }),
  gain('translation', 'kP', '(in/s) per in'),
  gain('translation', 'kI', '(in/s) per in·s'),
  gain('translation', 'kD', '(in/s) per in/s'),
  gain('rotation', 'kP', '(rad/s) per rad'),
  gain('rotation', 'kI', '(rad/s) per rad·s'),
  gain('rotation', 'kD', '(rad/s) per rad/s'),
  ...robotBlockTargets,
  projectValue(['robot'], 'massLb', 'lb', 'nextInit', { label: 'Mass', valid: { sign: 'positive' }, advanced: true, note: 'Typed by the student (scale weight).' }),
  projectValue(['robot'], 'moiLbIn2', 'lb·in²', 'nextInit', {
    label: 'Moment of inertia',
    valid: { sign: 'positive' },
    measuredBy: ['FF_CHECK'],
    provenance: true,
    advanced: true,
    note: "Estimated from the linear kA and the angular kA of the feedforward check's turn variant, with the mass.",
  }),

  // Pose source (team code).
  callArg('setOffsets', 0, 'x', 'in', {
    label: 'Pinpoint x offset',
    measuredBy: ['SPIN_OFFSETS'],
    result: 'xPodOffset',
    when: { localizer: ['pinpoint'] },
    note: "Units follow the call's DistanceUnit argument.",
  }),
  callArg('setOffsets', 1, 'y', 'in', {
    label: 'Pinpoint y offset',
    measuredBy: ['SPIN_OFFSETS'],
    result: 'yPodOffset',
    when: { localizer: ['pinpoint'] },
    note: "Units follow the call's DistanceUnit argument.",
  }),
  ...[0, 1].map((i) =>
    callArg('setEncoderDirections', i, i === 0 ? 'x' : 'y', '', {
      label: i === 0 ? 'Pinpoint forward pod direction' : 'Pinpoint strafe pod direction',
      valueKind: 'enum',
      enumType: 'GoBildaPinpointDriver.EncoderDirection',
      enumValues: ['FORWARD', 'REVERSED'],
      measuredBy: ['DIRECTIONS'],
      result: i === 0 ? 'podDirection.x' : 'podDirection.y',
      when: { localizer: ['pinpoint'] },
    }),
  ),
  callArg('setLinearScalar', 0, 'value', '', { label: 'OTOS linear scalar', valid: { sign: 'positive' }, measuredBy: ['OTOS'], result: 'linearScalar', when: { localizer: ['otos'] } }),
  callArg('setAngularScalar', 0, 'value', '', { label: 'OTOS angular scalar', valid: { sign: 'positive' }, measuredBy: ['OTOS'], result: 'angularScalar', when: { localizer: ['otos'] } }),
  ...odometryStdDevsTargets,
];

export const kineticMap: TargetMap = { profile: 'kinetic', targets: kineticTargets };
