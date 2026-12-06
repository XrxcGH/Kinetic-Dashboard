// Road Runner 1.0 target map (DRIVE-TUNING-SPEC §3.8; directions §3.3; setup §3.2).
// MecanumDrive and TankDrive are @Config classes with a nested non-static Params class and `public static Params PARAMS`;
// Params fields are instance fields with initializers, reached at run time as <Drive>.PARAMS.<field>.  Every localizer
// class has its own PARAMS with overlapping names, so ids carry the class ("PinpointLocalizer.parYTicks").
// Class names are the quickstart's, found in the team's own package (anchors, targetMap.ts).  Motor and encoder member
// names are the quickstart's too (leftFront, leftBack, rightBack, rightFront; par, perp; par0, par1); the Setup step
// reads the team's names from source.  Tank motor directions are a manual edit with the exact line (the tank
// quickstart sets them on motor lists).
// The path gains (six for mecanum, four for tank) are measured by FEEDBACK, a Kinetic run through the team's own drive
// (item 10 S46; DriveFollowTests.TeamFeedback writes them live on <Drive>.PARAMS, applies "immediate", §3.8).
// Data only (item 7 plan R5): no I/O, no writer calls.
import type { DriveKind, DriveTarget, TargetMap } from '../targetMap.ts';

const HUB_FACES = ['UP', 'DOWN', 'FORWARD', 'BACKWARD', 'LEFT', 'RIGHT'];
const MOTOR_DIRECTIONS = ['FORWARD', 'REVERSE'];
const PINPOINT_DIRECTIONS = ['FORWARD', 'REVERSED'];
const LOCALIZERS = ['DriveLocalizer', 'TwoDeadWheelLocalizer', 'ThreeDeadWheelLocalizer', 'PinpointLocalizer', 'OTOSLocalizer'];

type Extra = Partial<DriveTarget>;

/** A Params instance field of a drive or localizer class. */
function param(cls: string, member: string, units: string, applies: DriveTarget['applies'], extra: Extra = {}): DriveTarget {
  return {
    id: `${cls}.${member}`,
    file: `{${cls}}`,
    classChain: [`{${cls}}`, 'Params'],
    member,
    shape: 'instanceField',
    units,
    applies,
    runtime: { path: `{${cls}}.PARAMS.${member}`, kind: 'nestedField' },
    result: member,
    ...extra,
  };
}

function driveParams(cls: 'MecanumDrive' | 'TankDrive', drive: DriveKind): DriveTarget[] {
  const when = { drive: [drive] };
  return [
    param(cls, 'inPerTick', 'in per tick', 'nextInit', {
      label: 'Inches per tick',
      libraryDefault: drive === 'mecanum' ? 1 : 0,
      valid: { sign: 'positive' },
      measuredBy: ['PUSH_FORWARD', 'OTOS'],
      when,
      note: 'Live inside DriveLocalizer and the feedforward conversion, but copied by the kinematics and the dead-wheel, Pinpoint, and OTOS constructors. OTOS robots use 1.0 (the OTOS reports inches).',
    }),
    param(cls, 'trackWidthTicks', 'ticks', 'nextInit', {
      label: 'Track width',
      libraryDefault: 0,
      valid: { sign: 'positive' },
      measuredBy: ['RAMP_ANGULAR'],
      result: 'trackWidthTicks',
      when,
    }),
    param(cls, 'kS', 'V', 'immediate', {
      label: 'kS (static)',
      libraryDefault: 0,
      valid: { min: 0, max: 12 },
      measuredBy: ['RAMP_FORWARD', 'RAMP_ANGULAR', 'FF_CHECK'],
      when,
    }),
    param(cls, 'kV', 'V per tick/s', 'immediate', {
      label: 'kV (velocity)',
      libraryDefault: 0,
      valid: { sign: 'positive' },
      measuredBy: ['RAMP_FORWARD', 'RAMP_ANGULAR', 'FF_CHECK'],
      note: 'The drive divides kV by inPerTick.',
      when,
    }),
    param(cls, 'kA', 'V per tick/s²', 'immediate', {
      label: 'kA (acceleration)',
      libraryDefault: 0,
      valid: { min: 0 },
      measuredBy: ['FF_CHECK'],
      note: 'A ramp never gives kA; the feedforward check fits it, or you set it with the slider.',
      when,
    }),
    param(cls, 'maxWheelVel', 'in/s', 'nextInit', {
      label: 'Max wheel velocity',
      libraryDefault: 50,
      valid: { sign: 'positive' },
      measuredBy: ['VMAX'],
      suggestion: true,
      when,
    }),
    param(cls, 'minProfileAccel', 'in/s²', 'nextInit', {
      label: 'Min profile acceleration',
      libraryDefault: -30,
      valid: { sign: 'negative' },
      measuredBy: ['VMAX'],
      suggestion: true,
      when,
    }),
    param(cls, 'maxProfileAccel', 'in/s²', 'nextInit', {
      label: 'Max profile acceleration',
      libraryDefault: 50,
      valid: { sign: 'positive' },
      measuredBy: ['VMAX'],
      suggestion: true,
      when,
    }),
    param(cls, 'maxAngVel', 'rad/s', 'nextInit', {
      label: 'Max angular velocity',
      libraryDefault: 'Math.PI',
      replaceableDefaults: ['Math.PI'],
      valid: { sign: 'positive' },
      suggestion: true,
      when,
    }),
    param(cls, 'maxAngAccel', 'rad/s²', 'nextInit', {
      label: 'Max angular acceleration',
      libraryDefault: 'Math.PI',
      replaceableDefaults: ['Math.PI'],
      valid: { sign: 'positive' },
      suggestion: true,
      when,
    }),
    param(cls, 'logoFacingDirection', '', 'nextInit', {
      label: 'Hub logo faces',
      valueKind: 'enum',
      enumType: 'RevHubOrientationOnRobot.LogoFacingDirection',
      enumValues: HUB_FACES,
      measuredBy: ['IMU'],
      when,
    }),
    param(cls, 'usbFacingDirection', '', 'nextInit', {
      label: 'Hub USB ports face',
      valueKind: 'enum',
      enumType: 'RevHubOrientationOnRobot.UsbFacingDirection',
      enumValues: HUB_FACES,
      measuredBy: ['IMU'],
      when,
    }),
  ];
}

const MECANUM_GAINS: [string, string, string][] = [
  ['axialGain', 'per in', 'Axial gain'],
  ['lateralGain', 'per in', 'Lateral gain'],
  ['headingGain', 'per rad', 'Heading gain'],
  ['axialVelGain', 'per in/s', 'Axial velocity gain'],
  ['lateralVelGain', 'per in/s', 'Lateral velocity gain'],
  ['headingVelGain', 'per rad/s', 'Heading velocity gain'],
];

/** A direction statement `<member>.setDirection(DcMotorSimple.Direction.X);` in a constructor (insert or uncomment). */
function directionStatement(id: string, chain: string[], member: string, result: string, extra: Extra = {}): DriveTarget {
  return {
    id,
    file: chain[0],
    classChain: chain,
    member,
    shape: 'statementInsert',
    units: '',
    applies: 'deploy',
    valueKind: 'enum',
    enumType: 'DcMotorSimple.Direction',
    enumValues: MOTOR_DIRECTIONS,
    measuredBy: ['DIRECTIONS'],
    result,
    ...extra,
  };
}

const MOTORS: [string, string][] = [
  ['leftFront', 'fl'],
  ['leftBack', 'bl'],
  ['rightBack', 'br'],
  ['rightFront', 'fr'],
];

/** Every Road Runner 1.0 target (filter with targetsFor by drive and localizer). */
export const rr1Targets: DriveTarget[] = [
  ...driveParams('MecanumDrive', 'mecanum'),
  param('MecanumDrive', 'lateralInPerTick', 'in per tick', 'nextInit', {
    label: 'Lateral inches per tick',
    libraryDefault: 'inPerTick',
    replaceableDefaults: ['inPerTick'],
    valid: { sign: 'positive' },
    measuredBy: ['PUSH_LATERAL', 'RAMP_LATERAL'],
    when: { drive: ['mecanum'] },
  }),
  ...MECANUM_GAINS.map(([m, units, label]) =>
    param('MecanumDrive', m, units, 'immediate', {
      label,
      libraryDefault: 0,
      valid: { min: 0 },
      measuredBy: ['FEEDBACK'],
      note: 'Robot-frame gain; the heading gains are shared with turns. Feedback tuning drives your Road Runner drive out and back and applies it live while the robot runs.',
      when: { drive: ['mecanum'] },
    }),
  ),
  ...driveParams('TankDrive', 'tank'),
  param('TankDrive', 'ramseteZeta', '', 'immediate', {
    label: 'Ramsete zeta',
    libraryDefault: 0.7,
    valid: { min: 0, max: 1, sign: 'positive' },
    measuredBy: ['FEEDBACK'],
    note: 'Between 0 and 1, both exclusive.',
    when: { drive: ['tank'] },
  }),
  param('TankDrive', 'ramseteBBar', '', 'immediate', {
    label: 'Ramsete b-bar',
    libraryDefault: 2.0,
    valid: { sign: 'positive' },
    measuredBy: ['FEEDBACK'],
    when: { drive: ['tank'] },
  }),
  param('TankDrive', 'turnGain', 'per rad', 'immediate', {
    label: 'Turn gain',
    libraryDefault: 0,
    valid: { min: 0 },
    measuredBy: ['FEEDBACK'],
    when: { drive: ['tank'] },
  }),
  param('TankDrive', 'turnVelGain', 'per rad/s', 'immediate', {
    label: 'Turn velocity gain',
    libraryDefault: 0,
    valid: { min: 0 },
    measuredBy: ['FEEDBACK'],
    when: { drive: ['tank'] },
  }),

  // Localizer Params (wheel positions are read in update() for dead wheels; Pinpoint and OTOS copy at construction).
  param('TwoDeadWheelLocalizer', 'parYTicks', 'ticks', 'immediate', {
    label: 'Parallel wheel y',
    libraryDefault: 0,
    measuredBy: ['RAMP_ANGULAR'],
    result: 'parYTicks',
    when: { localizer: ['deadWheels2'] },
  }),
  param('TwoDeadWheelLocalizer', 'perpXTicks', 'ticks', 'immediate', {
    label: 'Perpendicular wheel x',
    libraryDefault: 0,
    measuredBy: ['RAMP_ANGULAR'],
    when: { localizer: ['deadWheels2'] },
  }),
  param('ThreeDeadWheelLocalizer', 'par0YTicks', 'ticks', 'immediate', {
    label: 'Parallel wheel 0 y',
    libraryDefault: 0,
    measuredBy: ['RAMP_ANGULAR'],
    when: { localizer: ['deadWheels3'] },
  }),
  param('ThreeDeadWheelLocalizer', 'par1YTicks', 'ticks', 'immediate', {
    label: 'Parallel wheel 1 y',
    libraryDefault: 1.0,
    measuredBy: ['RAMP_ANGULAR'],
    note: 'Road Runner ships 1.0 as a sentinel for "not tuned".',
    when: { localizer: ['deadWheels3'] },
  }),
  param('ThreeDeadWheelLocalizer', 'perpXTicks', 'ticks', 'immediate', {
    label: 'Perpendicular wheel x',
    libraryDefault: 0,
    measuredBy: ['RAMP_ANGULAR'],
    when: { localizer: ['deadWheels3'] },
  }),
  param('PinpointLocalizer', 'parYTicks', 'ticks', 'nextInit', {
    label: 'Parallel pod y',
    libraryDefault: 0,
    measuredBy: ['RAMP_ANGULAR'],
    note: 'Sent to the device in millimeters at construction.',
    when: { localizer: ['pinpoint'] },
  }),
  param('PinpointLocalizer', 'perpXTicks', 'ticks', 'nextInit', {
    label: 'Perpendicular pod x',
    libraryDefault: 0,
    measuredBy: ['RAMP_ANGULAR'],
    when: { localizer: ['pinpoint'] },
  }),
  param('OTOSLocalizer', 'angularScalar', '', 'nextInit', {
    label: 'OTOS angular scalar',
    libraryDefault: 1.0,
    valid: { sign: 'positive' },
    measuredBy: ['OTOS'],
    when: { localizer: ['otos'] },
  }),
  param('OTOSLocalizer', 'linearScalar', '', 'nextInit', {
    label: 'OTOS linear scalar',
    libraryDefault: 1.0,
    valid: { sign: 'positive' },
    measuredBy: ['OTOS'],
    when: { localizer: ['otos'] },
  }),
  ...(['x', 'y', 'h'] as const).map((c, i) =>
    param('OTOSLocalizer', 'offset', c === 'h' ? 'rad' : 'in', 'nextInit', {
      id: `OTOSLocalizer.offset.${c}`,
      label: `OTOS offset ${c === 'h' ? 'heading' : c}`,
      shape: 'constructorArgs',
      call: 'SparkFunOTOS.Pose2D',
      arg: i,
      libraryDefault: 0,
      runtime: { path: `{OTOSLocalizer}.PARAMS.offset.${c}`, kind: 'nestedField' },
      measuredBy: ['OTOS'],
      result: c === 'h' ? 'offsetHeading' : c === 'x' ? 'xOffset' : 'yOffset',
      when: { localizer: ['otos'] },
    }),
  ),

  // Directions (§3.3): source only.
  ...MOTORS.map(([m, k]) =>
    directionStatement(`MecanumDrive.${m}.direction`, ['{MecanumDrive}'], m, `direction.${k}`, {
      label: `${m} motor direction`,
      when: { drive: ['mecanum'] },
    }),
  ),
  ...MOTORS.map(([m, k]) =>
    directionStatement(`MecanumDrive.DriveLocalizer.${m}.direction`, ['{MecanumDrive}', 'DriveLocalizer'], m, `encoderDirection.${k}`, {
      label: `${m} encoder direction`,
      note: 'Separate from the motor direction: set on the encoder in the DriveLocalizer constructor.',
      when: { drive: ['mecanum'], localizer: ['driveEncoders'] },
    }),
  ),
  ...['par', 'perp'].map((m) =>
    directionStatement(`TwoDeadWheelLocalizer.${m}.direction`, ['{TwoDeadWheelLocalizer}'], m, `podDirection.${m}`, {
      label: `${m} wheel direction`,
      when: { localizer: ['deadWheels2'] },
    }),
  ),
  ...['par0', 'par1', 'perp'].map((m) =>
    directionStatement(`ThreeDeadWheelLocalizer.${m}.direction`, ['{ThreeDeadWheelLocalizer}'], m, `podDirection.${m}`, {
      label: `${m} wheel direction`,
      when: { localizer: ['deadWheels3'] },
    }),
  ),
  ...[
    ['initialParDirection', 'par', 'Parallel pod direction'],
    ['initialPerpDirection', 'perp', 'Perpendicular pod direction'],
  ].map(([m, k, label]) => ({
    id: `PinpointLocalizer.${m}`,
    file: '{PinpointLocalizer}',
    classChain: ['{PinpointLocalizer}'],
    member: m,
    shape: 'constructorAssign',
    units: '',
    applies: 'deploy' as const,
    valueKind: 'enum' as const,
    enumType: 'GoBildaPinpointDriver.EncoderDirection',
    enumValues: PINPOINT_DIRECTIONS,
    measuredBy: ['DIRECTIONS' as const],
    result: `podDirection.${k}`,
    label,
    when: { localizer: ['pinpoint' as const] },
  })),

  // Setup (§3.2): source only.
  ...(
    [
      ['MecanumDrive', 'mecanum'],
      ['TankDrive', 'tank'],
    ] as const
  ).map(([cls, drive]) => ({
    id: `${cls}.localizer`,
    file: `{${cls}}`,
    classChain: [`{${cls}}`],
    member: 'localizer',
    shape: 'lineReplace',
    units: '',
    applies: 'deploy' as const,
    valueKind: 'class' as const,
    enumValues: LOCALIZERS,
    libraryDefault: 'DriveLocalizer',
    label: 'Localizer',
    when: { drive: [drive] as DriveKind[] },
  })),
  {
    id: 'TuningOpModes.DRIVE_CLASS',
    file: '{TuningOpModes}',
    classChain: ['{TuningOpModes}'],
    member: 'DRIVE_CLASS',
    shape: 'lineReplace',
    units: '',
    applies: 'deploy',
    valueKind: 'class',
    enumValues: ['MecanumDrive', 'TankDrive'],
    libraryDefault: 'MecanumDrive',
    label: 'Drive class',
    note: 'Easy to forget for a tank drive.',
  },
];

export const rr1Map: TargetMap = { profile: 'rr1', targets: rr1Targets };

/**
 * Wheel-position targets and their Road Runner defaults per localizer: FEEDBACK is refused while every one of them is
 * still at its default (RR's own check, which skips Pinpoint; Kinetic checks Pinpoint too, DRIVE-TUNING-SPEC §3.5).
 */
export const RR_WHEEL_POSITION_DEFAULTS: Partial<Record<'deadWheels2' | 'deadWheels3' | 'pinpoint', Record<string, number>>> = {
  deadWheels2: { 'TwoDeadWheelLocalizer.parYTicks': 0, 'TwoDeadWheelLocalizer.perpXTicks': 0 },
  deadWheels3: { 'ThreeDeadWheelLocalizer.par0YTicks': 0, 'ThreeDeadWheelLocalizer.par1YTicks': 1, 'ThreeDeadWheelLocalizer.perpXTicks': 0 },
  pinpoint: { 'PinpointLocalizer.parYTicks': 0, 'PinpointLocalizer.perpXTicks': 0 },
};
