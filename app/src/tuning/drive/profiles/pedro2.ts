// Pedro Pathing 2.x target map (DRIVE-TUNING-SPEC §3.11; directions §3.3; setup §3.2; order §3.4).
// Builder chains in the team's constants: `.<member>(<value>)` in the chain of a named builder (FollowerConstants,
// MecanumConstants, PinpointConstants, ThreeWheelConstants, ...).  Kinetic finds each chain by the builder's TYPE: anchor
// "{pedro2:FollowerConstants}" is the field or local of type FollowerConstants built with new FollowerConstants() (only a
// static field has a live path), or, without one, the class that calls new FollowerConstants(), wherever the team keeps
// it (detect.ts), never by a variable name.
//
// Two sub-modes (detect.ts pedro2Mode): PIDF (2.0.x: translational, heading, and drive PIDFs) and Predictive Braking
// (2.1.x: PredictiveBrakingCoefficients in source, which takes over from the drive PIDF).  pedro2TargetsForMode filters
// the map for one of them; the two lists differ only in the drive loop and braking members.
//
// Held check H3: no Pedro 2.x member is verified against the 2.x jar yet.  Until it is:
// - every value is source only (applies "deploy", no live path): the 2.1.1 code's setXVelocity, setYVelocity, and
//   set...ZeroPowerAcceleration setters and any PIDF setter are not offered live;
// - the values PIDF_LOOP, PREDICTIVE_BRAKE, and CENTRIPETAL measure are read-only (DriveLoopTests' read-only kinds), and
//   so is every member Run C could not confirm from the 2.1.1 Quickstart and the docs: the secondary-PIDF switches,
//   MecanumConstants maxPower and the motor builders, PathConstraints, the two-wheel, three-wheel IMU, OTOS, and
//   drive-encoder localizer builders, and the Pinpoint custom resolution's unit.  Where BrakingStrength and
//   BrakingStart live is not known, so they are not listed.
// The writer returns builder calls as manual edits with the exact text (app/electron/lib/javaPatterns.ts).
// Data only (item 7 plan R5).
import type { DriveLocalizerKind } from '@shared/protocol';
import type { DriveTarget, TargetMap } from '../targetMap.ts';

/** Pedro 2.x sub-modes (DRIVE-TUNING-SPEC §3.1): PIDF (2.0.x) or Predictive Braking (2.1.x). */
export type Pedro2Mode = 'pidf' | 'predictiveBraking';

type Extra = Partial<DriveTarget>;

/** Not verified against the 2.x jar (H3): shown with file and line, never written or applied. */
const UNVERIFIED = 'Not checked against the Pedro Pathing 2.x library yet: shown read-only, so edit it in your code by hand.';
/** Measured by a test that stays read-only until the 2.x check (PIDF_LOOP, PREDICTIVE_BRAKE, CENTRIPETAL). */
const MEASURED_READ_ONLY =
  'Kinetic shows the measured value; it stays read-only until the Pedro Pathing 2.x library is checked, so copy it into your code by hand.';

/** `.<member>(<value>)` in the chain of the builder of this type. */
function bc(builder: string, member: string, units: string, extra: Extra = {}): DriveTarget {
  return {
    id: `${builder}.${member}`,
    file: `{pedro2:${builder}}`,
    classChain: [`{pedro2:${builder}}`],
    member,
    shape: 'builderCall',
    units,
    applies: 'deploy',
    configType: builder,
    result: member,
    ...extra,
  };
}

/** One argument of `new <call>(...)` inside `.<member>(...)` of the builder of this type. */
function bcArg(builder: string, member: string, call: string, arg: number, suffix: string, units: string, extra: Extra = {}): DriveTarget {
  return bc(builder, member, units, { id: `${builder}.${member}.${suffix}`, call, arg, result: `${member}.${suffix}`, ...extra });
}

/** A read-only value measured by one of DriveLoopTests' kinds. */
function measuredReadOnly(t: DriveTarget): DriveTarget {
  return { ...t, readOnly: true, note: t.note ?? MEASURED_READ_ONLY };
}

/** A member not verified in Run C. */
function unverified(t: DriveTarget): DriveTarget {
  return { ...t, readOnly: true, note: t.note ?? UNVERIFIED };
}

/** The four numbers of `new PIDFCoefficients(P, I, D, F)` in `.<member>(...)`. */
function pidf(member: string, label: string): DriveTarget[] {
  return (['P', 'I', 'D', 'F'] as const).map((g, i) =>
    measuredReadOnly(
      bcArg('FollowerConstants', member, 'PIDFCoefficients', i, g, g === 'F' ? 'power' : '', {
        label: `${label} ${g}`,
        valid: { min: 0 },
        measuredBy: ['PIDF_LOOP'],
      }),
    ),
  );
}

/** The five numbers of `new FilteredPIDFCoefficients(P, I, D, T, F)` in `.<member>(...)`. */
function filteredPidf(member: string, label: string): DriveTarget[] {
  return (['P', 'I', 'D', 'T', 'F'] as const).map((g, i) =>
    measuredReadOnly(
      bcArg('FollowerConstants', member, 'FilteredPIDFCoefficients', i, g, g === 'F' ? 'power' : '', {
        label: g === 'T' ? `${label} filter T` : `${label} ${g}`,
        valid: g === 'T' ? { min: 0, max: 1 } : { min: 0 },
        measuredBy: ['PIDF_LOOP'],
      }),
    ),
  );
}

const MOTOR_DIRECTIONS = ['FORWARD', 'REVERSE'];
const PINPOINT_DIRECTIONS = ['FORWARD', 'REVERSED'];
const ENCODER_CONSTANTS = ['FORWARD', 'REVERSE'];

/** Dead-wheel direction `.<member>(Encoder.X)` (double constants 1 and −1). */
function encoderDirection(builder: string, member: string, label: string, result: string, localizer: DriveLocalizerKind[]): DriveTarget {
  return bc(builder, member, '', {
    label,
    valueKind: 'enum',
    enumType: 'Encoder',
    enumValues: ENCODER_CONSTANTS,
    measuredBy: ['DIRECTIONS'],
    result,
    when: { localizer },
  });
}

/** Three-wheel builders (ThreeWheelConstants is in the docs; the IMU variant is not verified). */
function threeWheel(builder: string): DriveTarget[] {
  const loc: DriveLocalizerKind[] = ['deadWheels3'];
  return [
    bc(builder, 'forwardTicksToInches', 'in per tick', { label: 'Forward inches per tick', valid: { sign: 'positive' }, measuredBy: ['PUSH_FORWARD'], when: { localizer: loc } }),
    bc(builder, 'strafeTicksToInches', 'in per tick', { label: 'Strafe inches per tick', valid: { sign: 'positive' }, measuredBy: ['PUSH_LATERAL'], when: { localizer: loc } }),
    bc(builder, 'turnTicksToInches', 'in per tick', { label: 'Turn inches per tick', valid: { sign: 'positive' }, measuredBy: ['SPIN_OFFSETS'], when: { localizer: loc } }),
    bc(builder, 'leftPodY', 'in', { label: 'Left pod y', measuredBy: ['SPIN_OFFSETS'], when: { localizer: loc } }),
    bc(builder, 'rightPodY', 'in', { label: 'Right pod y', measuredBy: ['SPIN_OFFSETS'], when: { localizer: loc } }),
    bc(builder, 'strafePodX', 'in', { label: 'Strafe pod x', measuredBy: ['SPIN_OFFSETS'], when: { localizer: loc } }),
    encoderDirection(builder, 'leftEncoderDirection', 'Left pod direction', 'podDirection.left', loc),
    encoderDirection(builder, 'rightEncoderDirection', 'Right pod direction', 'podDirection.right', loc),
    encoderDirection(builder, 'strafeEncoderDirection', 'Strafe pod direction', 'podDirection.strafe', loc),
  ];
}

/** Every Pedro 2.x target, both sub-modes (filter with pedro2TargetsForMode, then targetsFor by localizer). */
export const pedro2Targets: DriveTarget[] = [
  // FollowerConstants: setup and the coast.
  bc('FollowerConstants', 'mass', 'kg', {
    label: 'Robot mass',
    valid: { sign: 'positive' },
    note: 'In kilograms (Pedro uses kilograms); 1 lb is 0.45359237 kg.',
  }),
  bc('FollowerConstants', 'forwardZeroPowerAcceleration', 'in/s²', {
    label: 'Forward zero-power acceleration',
    valid: { sign: 'negative' },
    measuredBy: ['DECEL'],
    note: 'Negative: the robot slows down while it coasts.',
  }),
  bc('FollowerConstants', 'lateralZeroPowerAcceleration', 'in/s²', {
    label: 'Lateral zero-power acceleration',
    valid: { sign: 'negative' },
    measuredBy: ['DECEL'],
    note: 'Negative: the robot slows down while it coasts.',
  }),

  // FollowerConstants: the PIDF loops (PIDF_LOOP; read-only until H3).
  ...pidf('translationalPIDFCoefficients', 'Translational'),
  ...pidf('secondaryTranslationalPIDFCoefficients', 'Secondary translational'),
  ...pidf('headingPIDFCoefficients', 'Heading'),
  ...pidf('secondaryHeadingPIDFCoefficients', 'Secondary heading'),
  ...filteredPidf('drivePIDFCoefficients', 'Drive'),
  ...filteredPidf('secondaryDrivePIDFCoefficients', 'Secondary drive'),
  ...[
    [0, 'modelCovariance', 'Drive Kalman model covariance'],
    [1, 'dataCovariance', 'Drive Kalman data covariance'],
  ].map(([arg, suffix, label]) =>
    measuredReadOnly(
      bcArg('FollowerConstants', 'driveKalmanFilterParameters', 'driveKalmanFilterParameters', arg as number, suffix as string, '', {
        label: label as string,
        valid: { sign: 'positive' },
        measuredBy: ['PIDF_LOOP'],
        note: 'The docs show .driveKalmanFilterParameters(6, 1); the argument names are not checked yet, so it is read-only.',
      }),
    ),
  ),
  // The secondary-PIDF switches (UNVERIFIED in Run C: the 2.x builders may set them themselves).
  ...[
    ['useSecondaryTranslationalPIDF', 'Use secondary translational PIDF'],
    ['useSecondaryHeadingPIDF', 'Use secondary heading PIDF'],
    ['useSecondaryDrivePIDF', 'Use secondary drive PIDF'],
  ].map(([m, label]) => unverified(bc('FollowerConstants', m, '', { label, valueKind: 'boolean', advanced: true }))),

  // FollowerConstants: centripetal scaling (CENTRIPETAL) and Predictive Braking (PREDICTIVE_BRAKE); read-only until H3.
  measuredReadOnly(
    bc('FollowerConstants', 'centripetalScaling', '', {
      label: 'Centripetal scaling',
      valid: { min: 0 },
      measuredBy: ['CENTRIPETAL'],
    }),
  ),
  ...[
    ['kP', 'Predictive braking kP', 'power per in', 'Kept from your code (start near 0.1, usually 0.05 to 0.3) and tuned on the Line validation run; read-only until the Pedro Pathing 2.x library is checked.'],
    ['kLinear', 'Predictive braking kLinear', 'in per in/s', undefined],
    ['kQuadratic', 'Predictive braking kQuadratic', 'in per (in/s)²', undefined],
  ].map(([suffix, label, units, note], i) =>
    measuredReadOnly(
      bcArg('FollowerConstants', 'predictiveBrakingCoefficients', 'PredictiveBrakingCoefficients', i, suffix as string, units as string, {
        label: label as string,
        valid: { min: 0 },
        ...(suffix === 'kP' ? {} : { measuredBy: ['PREDICTIVE_BRAKE' as const] }),
        ...(note ? { note: note as string } : {}),
      }),
    ),
  ),

  // MecanumConstants: top speeds (VMAX).  Names, directions, and maxPower are not verified (Run C).
  bc('MecanumConstants', 'xVelocity', 'in/s', { label: 'Forward top speed', valid: { sign: 'positive' }, measuredBy: ['VMAX'] }),
  bc('MecanumConstants', 'yVelocity', 'in/s', { label: 'Strafe top speed', valid: { sign: 'positive' }, measuredBy: ['VMAX'] }),
  ...[
    ['leftFrontMotorDirection', 'Front left motor direction', 'direction.fl'],
    ['rightFrontMotorDirection', 'Front right motor direction', 'direction.fr'],
    ['leftRearMotorDirection', 'Back left motor direction', 'direction.bl'],
    ['rightRearMotorDirection', 'Back right motor direction', 'direction.br'],
  ].map(([m, label, result]) =>
    unverified(
      bc('MecanumConstants', m, '', {
        label,
        valueKind: 'enum',
        enumType: 'DcMotorSimple.Direction',
        enumValues: MOTOR_DIRECTIONS,
        measuredBy: ['DIRECTIONS'],
        result,
        note: 'The builder name is read from your file; it is not checked yet, so Kinetic shows the direction to type.',
      }),
    ),
  ),
  unverified(bc('MecanumConstants', 'maxPower', 'power', { label: 'Max power', valid: { min: 0, max: 1 }, advanced: true })),

  // PathConstraints: argument meanings UNVERIFIED (Run C).
  ...['first', 'second', 'third', 'fourth'].map((n, i) =>
    unverified(bcArg('PathConstraints', 'PathConstraints', 'PathConstraints', i, `arg${i}`, '', { label: `Path constraints, ${n} argument`, shape: 'constructorArgs', advanced: true })),
  ),

  // PinpointConstants (docs).  forwardPodY is the forward pod's offset (positive = left of center), strafePodX the
  // strafe pod's (positive = forward of center): the same meanings as the spin's xPodOffset and yPodOffset results.
  bc('PinpointConstants', 'forwardPodY', 'in', {
    label: 'Forward pod y',
    measuredBy: ['SPIN_OFFSETS'],
    result: 'xPodOffset',
    note: 'Positive = the forward pod is left of center.',
    when: { localizer: ['pinpoint'] },
  }),
  bc('PinpointConstants', 'strafePodX', 'in', {
    label: 'Strafe pod x',
    measuredBy: ['SPIN_OFFSETS'],
    result: 'yPodOffset',
    note: 'Positive = the strafe pod is forward of center.',
    when: { localizer: ['pinpoint'] },
  }),
  bc('PinpointConstants', 'encoderResolution', '', {
    label: 'Pod type',
    valueKind: 'enum',
    enumType: 'GoBildaPinpointDriver.GoBildaOdometryPods',
    enumValues: ['goBILDA_4_BAR_POD', 'goBILDA_SWINGARM_POD'],
    when: { localizer: ['pinpoint'] },
    note: 'Set this or the custom resolution (custom pods), not both.',
  }),
  unverified(
    bc('PinpointConstants', 'customEncoderResolution', '', {
      label: 'Custom pod resolution',
      valid: { sign: 'positive' },
      when: { localizer: ['pinpoint'] },
      note: 'Its unit is not checked yet, so Kinetic shows it read-only; set it by hand from the pod maker.',
    }),
  ),
  ...[
    ['forwardEncoderDirection', 'Forward pod direction', 'podDirection.x'],
    ['strafeEncoderDirection', 'Strafe pod direction', 'podDirection.y'],
  ].map(([m, label, result]) =>
    bc('PinpointConstants', m, '', {
      label,
      valueKind: 'enum',
      enumType: 'GoBildaPinpointDriver.EncoderDirection',
      enumValues: PINPOINT_DIRECTIONS,
      measuredBy: ['DIRECTIONS'],
      result,
      when: { localizer: ['pinpoint'] },
    }),
  ),
  bc('PinpointConstants', 'yawScalar', '', { label: 'Yaw scalar', valid: { sign: 'positive' }, advanced: true, when: { localizer: ['pinpoint'] }, note: 'Optional; most robots leave it out.' }),

  // ThreeWheelConstants (docs) and ThreeWheelIMUConstants (not verified).
  ...threeWheel('ThreeWheelConstants'),
  ...threeWheel('ThreeWheelIMUConstants').map(unverified),

  // TwoWheelConstants (not verified: the 2.x two-wheel page was not read).
  ...[
    bc('TwoWheelConstants', 'forwardTicksToInches', 'in per tick', { label: 'Forward inches per tick', valid: { sign: 'positive' }, measuredBy: ['PUSH_FORWARD'] }),
    bc('TwoWheelConstants', 'strafeTicksToInches', 'in per tick', { label: 'Strafe inches per tick', valid: { sign: 'positive' }, measuredBy: ['PUSH_LATERAL'] }),
    bc('TwoWheelConstants', 'forwardPodY', 'in', { label: 'Forward pod y', measuredBy: ['SPIN_OFFSETS'] }),
    bc('TwoWheelConstants', 'strafePodX', 'in', { label: 'Strafe pod x', measuredBy: ['SPIN_OFFSETS'] }),
    encoderDirection('TwoWheelConstants', 'forwardEncoderDirection', 'Forward pod direction', 'podDirection.x', ['deadWheels2']),
    encoderDirection('TwoWheelConstants', 'strafeEncoderDirection', 'Strafe pod direction', 'podDirection.y', ['deadWheels2']),
  ].map((t) => unverified({ ...t, when: { localizer: ['deadWheels2'] } })),

  // OTOSConstants and DriveEncoderConstants (not verified: the 2.x pages were not read).
  ...[
    bc('OTOSConstants', 'linearScalar', '', { label: 'OTOS linear scalar', valid: { sign: 'positive' }, measuredBy: ['OTOS'], when: { localizer: ['otos'] } }),
    bc('OTOSConstants', 'angularScalar', '', { label: 'OTOS angular scalar', valid: { sign: 'positive' }, measuredBy: ['OTOS'], when: { localizer: ['otos'] } }),
    bc('DriveEncoderConstants', 'forwardTicksToInches', 'in per tick', { label: 'Forward inches per tick', valid: { sign: 'positive' }, measuredBy: ['PUSH_FORWARD'], when: { localizer: ['driveEncoders'] } }),
    bc('DriveEncoderConstants', 'strafeTicksToInches', 'in per tick', { label: 'Strafe inches per tick', valid: { sign: 'positive' }, measuredBy: ['PUSH_LATERAL'], when: { localizer: ['driveEncoders'] } }),
  ].map(unverified),
];

/** Members used in the PIDF sub-mode only (the drive loop: Predictive Braking takes over from it in 2.1.x). */
const PIDF_ONLY = /^FollowerConstants\.(drivePIDFCoefficients|secondaryDrivePIDFCoefficients|driveKalmanFilterParameters|useSecondaryDrivePIDF)\b/;
/** Members used in the Predictive Braking sub-mode only. */
const PREDICTIVE_ONLY = /^FollowerConstants\.predictiveBrakingCoefficients\b/;

/** The sub-modes a target belongs to. */
export function pedro2ModesOf(t: DriveTarget): Pedro2Mode[] {
  if (PIDF_ONLY.test(t.id)) return ['pidf'];
  if (PREDICTIVE_ONLY.test(t.id)) return ['predictiveBraking'];
  return ['pidf', 'predictiveBraking'];
}

/** The targets of one sub-mode (null: PIDF, the 2.0.x default detect.ts uses when no PredictiveBrakingCoefficients is found). */
export function pedro2TargetsForMode(targets: readonly DriveTarget[], mode: Pedro2Mode | null): DriveTarget[] {
  const m = mode ?? 'pidf';
  return targets.filter((t) => pedro2ModesOf(t).includes(m));
}

export const pedro2Map: TargetMap = { profile: 'pedro2', targets: pedro2Targets };
