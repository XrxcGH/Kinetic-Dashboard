// Pedro Pathing 3 (Foresight) target map (DRIVE-TUNING-SPEC §3.10; directions §3.3; setup §3.2).
// Static config objects built with a lambda; each field is a public final ConfigVar<T> set with c.<field>.set(value).
// Kinetic finds each config by its TYPE (anchor "{ForesightConfig}" = the static field of that type, wherever the team
// keeps it), never by a variable name.  Live apply: ConfigVar.set stores without validation and the validators run on
// every get(), so the robot validates first, sets, then calls get() in a guard and restores on an exception (§4.3).
// PinpointLocalizer and Mecanum read their config only in constructors: those values apply on a follower rebuild.
// Names that reference other constants are never written (motor names, pod names: read-only in Setup).
// Data only (item 7 plan R5).
import type { DriveTarget, TargetMap } from '../targetMap.ts';
import type { DriveLocalizerKind } from '@shared/protocol';

type Extra = Partial<DriveTarget>;

/** A ConfigVar `c.<member>.set(<value>)` of a config object of this type. */
function cv(type: string, member: string, units: string, applies: DriveTarget['applies'], extra: Extra = {}): DriveTarget {
  return {
    id: `${type}.${member}`,
    file: `{${type}}`,
    classChain: [`{${type}}`],
    member,
    shape: 'configVarSet',
    units,
    applies,
    runtime: { path: `{${type}}.${member}`, kind: 'configVar' },
    configType: type,
    result: member,
    ...extra,
  };
}

/** One argument of a value object built by a factory or a constructor inside c.<member>.set(...). */
function cvArg(type: string, member: string, call: string, arg: number, suffix: string, units: string, applies: DriveTarget['applies'], extra: Extra = {}): DriveTarget {
  return cv(type, member, units, applies, {
    id: `${type}.${member}.${suffix}`,
    call,
    arg,
    runtime: { path: `{${type}}.${member}`, kind: 'factory' },
    result: `${member}.${suffix}`,
    ...extra,
  });
}

const MOTOR_DIRECTIONS = ['FORWARD', 'REVERSE'];
const PINPOINT_DIRECTIONS = ['FORWARD', 'REVERSED'];
const ENCODER_CONSTANTS = ['FORWARD', 'REVERSE'];
const HUB_FACES = ['UP', 'DOWN', 'FORWARD', 'BACKWARD', 'LEFT', 'RIGHT'];

function direction(type: string, member: string, label: string, result: string, localizer?: DriveLocalizerKind[]): DriveTarget {
  return cv(type, member, '', 'rebuild', {
    label,
    valueKind: 'enum',
    enumType: 'DcMotorSimple.Direction',
    enumValues: MOTOR_DIRECTIONS,
    measuredBy: ['DIRECTIONS'],
    result,
    ...(localizer ? { when: { localizer } } : {}),
  });
}

/** Dead-wheel direction: Encoder.FORWARD or Encoder.REVERSE (double constants 1 and −1). */
function encoderDirection(type: string, member: string, label: string, result: string, localizer: DriveLocalizerKind[]): DriveTarget {
  return cv(type, member, '', 'rebuild', {
    label,
    shape: 'encoderConstant',
    valueKind: 'enum',
    enumType: 'Encoder',
    enumValues: ENCODER_CONSTANTS,
    measuredBy: ['DIRECTIONS'],
    result,
    when: { localizer },
  });
}

/** `new RevHubIMU(new RevHubOrientationOnRobot(<Logo>, <Usb>))` (two-wheel and three-wheel IMU configs). */
function imuOrientation(type: string, localizer: DriveLocalizerKind[]): DriveTarget[] {
  return [
    ['logo', 'LogoFacingDirection', 'Hub logo faces', 'logoFacingDirection'],
    ['usb', 'UsbFacingDirection', 'Hub USB ports face', 'usbFacingDirection'],
  ].map(([suffix, enumName, label, result], i) =>
    cvArg(type, 'imu', 'RevHubOrientationOnRobot', i, suffix, '', 'rebuild', {
      label,
      shape: 'constructorArgs',
      valueKind: 'enum',
      enumType: `RevHubOrientationOnRobot.${enumName}`,
      enumValues: HUB_FACES,
      measuredBy: ['IMU'],
      result,
      when: { localizer },
      note: 'Tuner defaults are UP and BACKWARD.',
    }),
  );
}

/**
 * Pod offsets. Pedro's TwoWheelLocalizer subtracts xPodOffset·Δθ from the forward pod, so its positive side is the right
 * (push.ts pedroPodOffsets); Pinpoint (goBILDA setOffsets) takes left of center positive.
 */
function podOffsets(type: string, localizer: DriveLocalizerKind[], extra: Extra = {}): DriveTarget[] {
  const twoWheel = type === 'TwoWheelConfig';
  return [
    cv(type, 'xPodOffset', 'in', 'rebuild', {
      label: 'Forward pod offset',
      measuredBy: ['SPIN_OFFSETS'],
      note: twoWheel
        ? "Positive = the forward pod is right of center (Pedro's two-wheel localizer subtracts it)."
        : 'Positive = the forward pod is left of center.',
      when: { localizer },
      ...extra,
    }),
    cv(type, 'yPodOffset', 'in', 'rebuild', {
      label: 'Strafe pod offset',
      measuredBy: ['SPIN_OFFSETS'],
      note: 'Positive = the strafe pod is forward of center.',
      when: { localizer },
      ...extra,
    }),
  ];
}

const FORESIGHT_ADVANCED: [string, string, Extra?][] = [
  ['headingStaticFF', 'power'],
  ['holdPointTranslationalScaling', ''],
  ['holdPointHeadingScaling', ''],
  ['maxBrakingPower', 'power'],
  ['maxAccelerationConstraint', 'in/s²'],
  ['maxVelocityConstraint', 'in/s'],
  ['maxDecelerationConstraint', 'in/s²'],
  ['maxPathSpeed', 'in/s'],
  ['maxDecelerationScale', ''],
  ['brakeAggression', ''],
  ['coastDownToVelocity', 'in/s'],
  ['headingDeviationTolerance', 'rad'],
  ['translationalDeviationTolerance', 'in'],
  ['brakeAtEnd', '', { valueKind: 'boolean' }],
  ['pathSkip', '', { readOnly: true, note: 'Value type not verified; shown read-only until the Pedro 3 jar is checked.' }],
  ['headingDriveRatio', ''],
  ['cosineScale', ''],
  ['minCorrectionDistance', 'in'],
];

/** Every Pedro 3 target (filter with targetsFor by localizer; configs the team does not have stay unresolved). */
export const pedro3Targets: DriveTarget[] = [
  // MecanumConfig
  direction('MecanumConfig', 'frontLeftDirection', 'Front left motor direction', 'direction.fl'),
  direction('MecanumConfig', 'frontRightDirection', 'Front right motor direction', 'direction.fr'),
  direction('MecanumConfig', 'backLeftDirection', 'Back left motor direction', 'direction.bl'),
  direction('MecanumConfig', 'backRightDirection', 'Back right motor direction', 'direction.br'),
  cv('MecanumConfig', 'manualBrakeMode', '', 'immediate', { label: 'Manual brake mode', valueKind: 'boolean', libraryDefault: true, advanced: true }),
  cv('MecanumConfig', 'powerThreshold', 'power', 'rebuild', { label: 'Power threshold', libraryDefault: 0.01, valid: { min: 0, max: 1 }, advanced: true }),

  // PinpointConfig
  cv('PinpointConfig', 'podType', '', 'rebuild', {
    label: 'Pod type',
    valueKind: 'enum',
    enumType: 'GoBildaPinpointDriver.GoBildaOdometryPods',
    enumValues: ['goBILDA_4_BAR_POD', 'goBILDA_SWINGARM_POD'],
    when: { localizer: ['pinpoint'] },
    note: 'Set this or ticksPerUnit (custom pods), not both.',
  }),
  cv('PinpointConfig', 'ticksPerUnit', 'ticks per in', 'rebuild', {
    label: 'Ticks per inch (custom pods)',
    call: 'OptionalDouble.of',
    arg: 0,
    runtime: { path: '{PinpointConfig}.ticksPerUnit', kind: 'factory' },
    valid: { sign: 'positive' },
    measuredBy: ['PUSH_FORWARD'],
    when: { localizer: ['pinpoint'] },
  }),
  cv('PinpointConfig', 'xPodDirection', '', 'rebuild', {
    label: 'Forward pod direction',
    valueKind: 'enum',
    enumType: 'GoBildaPinpointDriver.EncoderDirection',
    enumValues: PINPOINT_DIRECTIONS,
    measuredBy: ['DIRECTIONS'],
    result: 'podDirection.x',
    when: { localizer: ['pinpoint'] },
  }),
  cv('PinpointConfig', 'yPodDirection', '', 'rebuild', {
    label: 'Strafe pod direction',
    valueKind: 'enum',
    enumType: 'GoBildaPinpointDriver.EncoderDirection',
    enumValues: PINPOINT_DIRECTIONS,
    measuredBy: ['DIRECTIONS'],
    result: 'podDirection.y',
    when: { localizer: ['pinpoint'] },
  }),
  ...podOffsets('PinpointConfig', ['pinpoint']),

  // OTOSConfig
  cv('OTOSConfig', 'linearScalar', '', 'rebuild', { label: 'OTOS linear scalar', libraryDefault: 1.0, valid: { sign: 'positive' }, measuredBy: ['OTOS'], when: { localizer: ['otos'] } }),
  cv('OTOSConfig', 'angularScalar', '', 'rebuild', { label: 'OTOS angular scalar', libraryDefault: 1.0, valid: { sign: 'positive' }, measuredBy: ['OTOS'], when: { localizer: ['otos'] } }),
  cvArg('OTOSConfig', 'offset', 'Pose', 0, 'x', 'in', 'rebuild', { label: 'OTOS x offset', shape: 'constructorArgs', measuredBy: ['OTOS'], result: 'xOffset', when: { localizer: ['otos'] } }),
  cvArg('OTOSConfig', 'offset', 'Pose', 1, 'y', 'in', 'rebuild', { label: 'OTOS y offset', shape: 'constructorArgs', measuredBy: ['OTOS'], result: 'yOffset', when: { localizer: ['otos'] } }),

  // TwoWheelConfig
  cv('TwoWheelConfig', 'forwardTicksToInches', 'in per tick', 'rebuild', { label: 'Forward inches per tick', valid: { sign: 'positive' }, measuredBy: ['PUSH_FORWARD'], when: { localizer: ['deadWheels2'] } }),
  cv('TwoWheelConfig', 'strafeTicksToInches', 'in per tick', 'rebuild', { label: 'Strafe inches per tick', valid: { sign: 'positive' }, measuredBy: ['PUSH_LATERAL'], when: { localizer: ['deadWheels2'] } }),
  encoderDirection('TwoWheelConfig', 'xPodDirection', 'Forward pod direction', 'podDirection.x', ['deadWheels2']),
  encoderDirection('TwoWheelConfig', 'yPodDirection', 'Strafe pod direction', 'podDirection.y', ['deadWheels2']),
  ...podOffsets('TwoWheelConfig', ['deadWheels2']),
  ...imuOrientation('TwoWheelConfig', ['deadWheels2']),

  // ThreeWheelConfig and ThreeWheelIMUConfig (the team has one of them; the other stays unresolved).
  ...['ThreeWheelConfig', 'ThreeWheelIMUConfig'].flatMap((type) => [
    cv(type, 'leftPodY', 'in', 'rebuild', { label: 'Left pod y', measuredBy: ['SPIN_OFFSETS'], when: { localizer: ['deadWheels3'] } }),
    cv(type, 'rightPodY', 'in', 'rebuild', { label: 'Right pod y', measuredBy: ['SPIN_OFFSETS'], when: { localizer: ['deadWheels3'] } }),
    cv(type, 'strafePodX', 'in', 'rebuild', { label: 'Strafe pod x', measuredBy: ['SPIN_OFFSETS'], when: { localizer: ['deadWheels3'] } }),
    cv(type, 'forwardTicksToInches', 'in per tick', 'rebuild', { label: 'Forward inches per tick', valid: { sign: 'positive' }, measuredBy: ['PUSH_FORWARD'], when: { localizer: ['deadWheels3'] } }),
    cv(type, 'strafeTicksToInches', 'in per tick', 'rebuild', { label: 'Strafe inches per tick', valid: { sign: 'positive' }, measuredBy: ['PUSH_LATERAL'], when: { localizer: ['deadWheels3'] } }),
    cv(type, 'turnTicksToRadians', 'rad per tick', 'rebuild', { label: 'Radians per tick', valid: { sign: 'positive' }, measuredBy: ['SPIN_OFFSETS'], when: { localizer: ['deadWheels3'] } }),
    ...[
      ['leftPodDirection', 'Left pod direction', 'podDirection.left'],
      ['rightPodDirection', 'Right pod direction', 'podDirection.right'],
      ['strafePodDirection', 'Strafe pod direction', 'podDirection.strafe'],
    ].map(([m, label, result]) => ({
      ...encoderDirection(type, m, label, result, ['deadWheels3']),
      note: 'ConfigVar name not verified against the Pedro 3 jar; the writer shows a manual edit when the name is missing.',
    })),
  ]),
  ...imuOrientation('ThreeWheelIMUConfig', ['deadWheels3']),

  // OctoQuadConfig (Phase 3)
  ...[
    cv('OctoQuadConfig', 'ticksPerUnit', 'ticks per in', 'rebuild', { label: 'Ticks per inch', valid: { sign: 'positive' }, measuredBy: ['OCTOQUAD'] }),
    cv('OctoQuadConfig', 'xPodDirection', '', 'rebuild', { label: 'Forward pod direction', valueKind: 'enum', enumType: 'OctoQuad.EncoderDirection', enumValues: ['FORWARD', 'REVERSE'], measuredBy: ['OCTOQUAD'], result: 'podDirection.x' }),
    cv('OctoQuadConfig', 'yPodDirection', '', 'rebuild', { label: 'Strafe pod direction', valueKind: 'enum', enumType: 'OctoQuad.EncoderDirection', enumValues: ['FORWARD', 'REVERSE'], measuredBy: ['OCTOQUAD'], result: 'podDirection.y' }),
    ...podOffsets('OctoQuadConfig', ['octoquad']),
    cv('OctoQuadConfig', 'headingScalar', '', 'rebuild', { label: 'Heading scalar', valid: { sign: 'positive' }, measuredBy: ['OCTOQUAD'], note: 'Which way the ratio goes is not verified yet; check it on a device.' }),
  ].map((t) => ({ ...t, phase: 3 as const, when: { localizer: ['octoquad' as const] } })),

  // ForesightConfig: the 12 tuned fields (17 numbers).
  cv('ForesightConfig', 'maxAchievableForwardVelocity', 'in/s', 'immediate', { label: 'Max forward velocity', valid: { sign: 'positive' }, measuredBy: ['VMAX'] }),
  cv('ForesightConfig', 'maxAchievableStrafeVelocity', 'in/s', 'immediate', { label: 'Max strafe velocity', valid: { sign: 'positive' }, measuredBy: ['VMAX'] }),
  cv('ForesightConfig', 'naturalForwardDeceleration', 'in/s²', 'rebuild', {
    label: 'Forward coast deceleration',
    valid: { sign: 'positive' },
    measuredBy: ['DECEL'],
    note: 'Partly cached in the Foresight constructor: a rebuild gives the full effect.',
  }),
  cv('ForesightConfig', 'naturalStrafeDeceleration', 'in/s²', 'rebuild', {
    label: 'Strafe coast deceleration',
    valid: { sign: 'positive' },
    measuredBy: ['DECEL'],
    note: 'Partly cached in the Foresight constructor: a rebuild gives the full effect.',
  }),
  cvArg('ForesightConfig', 'headingBrakeCoefficients', 'Vector2D.cartesian', 0, 'a', 'rad per rad/s', 'immediate', { label: 'Heading brake a', valid: { min: 0 }, measuredBy: ['HEADING_BRAKE'], shape: 'configVarSet' }),
  cvArg('ForesightConfig', 'headingBrakeCoefficients', 'Vector2D.cartesian', 1, 'b', 'rad per (rad/s)²', 'immediate', { label: 'Heading brake b', valid: { min: 0 }, measuredBy: ['HEADING_BRAKE'], shape: 'configVarSet' }),
  cvArg('ForesightConfig', 'headingFeedback', 'Controller.proportional', 0, 'kP', 'power per rad', 'immediate', { label: 'Heading kP', valid: { sign: 'positive' }, measuredBy: ['HEADING_ID'], shape: 'configVarSet' }),
  cvArg('ForesightConfig', 'linearBrakeCoefficients', 'Matrix.diag', 0, 'forward', 'in per in/s', 'immediate', { label: 'Linear brake, forward', valid: { min: 0 }, measuredBy: ['BRAKE'], shape: 'configVarSet' }),
  cvArg('ForesightConfig', 'linearBrakeCoefficients', 'Matrix.diag', 1, 'strafe', 'in per in/s', 'immediate', { label: 'Linear brake, strafe', valid: { min: 0 }, measuredBy: ['BRAKE'], shape: 'configVarSet' }),
  cvArg('ForesightConfig', 'quadraticBrakeCoefficients', 'Matrix.diag', 0, 'forward', 'in per (in/s)²', 'immediate', { label: 'Quadratic brake, forward', valid: { min: 0 }, measuredBy: ['BRAKE'], shape: 'configVarSet' }),
  cvArg('ForesightConfig', 'quadraticBrakeCoefficients', 'Matrix.diag', 1, 'strafe', 'in per (in/s)²', 'immediate', { label: 'Quadratic brake, strafe', valid: { min: 0 }, measuredBy: ['BRAKE'], shape: 'configVarSet' }),
  ...['forwardTranslational', 'strafeTranslational'].flatMap((m) => {
    const axis = m === 'forwardTranslational' ? 'Forward' : 'Strafe';
    return [
      cvArg('ForesightConfig', m, 'Controller.piecewise', 0, 'secondary', 'power per in', 'immediate', {
        label: `${axis} kP below 2.5 in`,
        shape: 'piecewiseLocal',
        valid: { sign: 'positive' },
        measuredBy: ['TRANSLATIONAL_ID'],
        note: "Often through a local variable: the writer edits that variable's Controller.proportional(x).",
      }),
      cvArg('ForesightConfig', m, 'Controller.piecewise', 1, 'primary', 'power per in', 'immediate', {
        label: `${axis} kP from 2.5 in`,
        shape: 'piecewiseLocal',
        valid: { sign: 'positive' },
        measuredBy: ['TRANSLATIONAL_ID'],
      }),
    ];
  }),
  cvArg('ForesightConfig', 'coast', 'Controller.proportionalFeedforward', 0, 'kV', 'power per in/s', 'immediate', { label: 'Coast kV', valid: { sign: 'positive' }, measuredBy: ['TRANSLATIONAL_ID'], shape: 'configVarSet' }),
  cvArg('ForesightConfig', 'brake', 'Controller.proportionalFeedforward', 0, 'kV', 'power per in/s', 'immediate', { label: 'Brake kV', valid: { sign: 'positive' }, measuredBy: ['TRANSLATIONAL_ID'], shape: 'configVarSet' }),

  // ForesightConfig: hand-set fields (Advanced table: live apply and write, no test).  The parametric-t, heading,
  // translational, velocity, and timeout constraint names are added once the Pedro 3 jar is read (not verified in Run C).
  ...FORESIGHT_ADVANCED.map(([m, units, extra]) => cv('ForesightConfig', m, units, 'immediate', { label: m, advanced: true, ...(extra ?? {}) })),
];

export const pedro3Map: TargetMap = { profile: 'pedro3', targets: pedro3Targets };
