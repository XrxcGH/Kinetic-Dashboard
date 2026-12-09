// Road Runner 0.5.x (legacy quickstart) target map (DRIVE-TUNING-SPEC §3.9; item 11 S41, D15a).
// The quickstart keeps its constants in `public static` fields of three @Config classes, found in the team's own package
// (anchors, targetMap.ts): DriveConstants (wheel, feedforward, path limits, and hub orientation), SampleMecanumDrive
// (path follower PIDs, LATERAL_MULTIPLIER, and the drive power weights), and StandardTrackingWheelLocalizer (the three
// dead wheels).  Every value is a static field reached at run time as <Class>.<FIELD> (the PIDs as
// <Class>.<FIELD>.kP, Road Runner's PIDCoefficients fields).
//
// Manual edits, never written (readOnly with the reason in `note`): DriveConstants' `public static final` fields
// (TICKS_PER_REV, MAX_RPM, RUN_USING_ENCODER), and MOTOR_VELO_PID, whose F argument is an expression
// (getMotorVelocityF(...)) and whose gains Road Runner tunes with its own velocity PID tuner.
//
// Units are Road Runner 0.5.x's: feedforward in motor power (kV per in/s, kA per in/s², kStatic), lengths in inches,
// and GEAR_RATIO as wheel speed over motor speed.  The result keys ("rr05.<id>") are this profile's own, because the
// numbers differ from the Kinetic follower's and Road Runner 1.0's; rr05Values turns the canonical values a test keeps
// (analyze.ts TestAnalysis.canon: volts, inches, and 1.0-style inches per tick) into them, including the §3.9
// LATERAL_MULTIPLIER mapping (inPerTick / lateralInPerTick).
// Data and pure conversions only (item 7 plan R5): no I/O, no writer calls.
import { deadWheelTrackFactor } from '../rrFits.ts';
import type { DriveKind, DriveTarget, TargetMap } from '../targetMap.ts';
import { NOMINAL_VOLTS, rr05LateralMultiplier, voltsToPower } from '../units.ts';

const HUB_FACES = ['UP', 'DOWN', 'FORWARD', 'BACKWARD', 'LEFT', 'RIGHT'];

type Extra = Partial<DriveTarget>;

/** The result key of a Road Runner 0.5.x target ("rr05.DriveConstants.kV"). */
export function rr05ResultKey(id: string): string {
  return `rr05.${id}`;
}

/** A `public static <type> NAME = <literal>;` field of one of the quickstart classes. */
function field(cls: string, member: string, units: string, applies: DriveTarget['applies'], extra: Extra = {}): DriveTarget {
  const id = `${cls}.${member}`;
  const t: DriveTarget = {
    id,
    file: `{${cls}}`,
    classChain: [`{${cls}}`],
    member,
    shape: 'staticField',
    units,
    applies,
    result: rr05ResultKey(id),
    ...extra,
  };
  if (applies !== 'deploy' && !t.runtime) t.runtime = { path: `{${cls}}.${member}`, kind: 'staticField' };
  return t;
}

/**
 * One argument of `new PIDCoefficients(kP, kI, kD)` in a static field of SampleMecanumDrive.  The follower's PID
 * controllers keep the PIDCoefficients object itself and read kP, kI, and kD on every update, so a live change to a
 * field of it applies at once.  The output is a velocity correction (in/s or rad/s), as Kinetic's own gains are.
 */
function pid(member: string, label: string, q: 'in' | 'rad'): DriveTarget[] {
  const units = { kP: `(${q}/s) per ${q}`, kI: `(${q}/s) per ${q}·s`, kD: `(${q}/s) per ${q}/s` };
  return (['kP', 'kI', 'kD'] as const).map((k, i) =>
    field('SampleMecanumDrive', member, units[k], 'immediate', {
      id: `SampleMecanumDrive.${member}.${k}`,
      result: rr05ResultKey(`SampleMecanumDrive.${member}.${k}`),
      label: `${label} ${k}`,
      shape: 'constructorArgs',
      call: 'PIDCoefficients',
      arg: i,
      libraryDefault: 0,
      valid: { min: 0 },
      runtime: { path: `{SampleMecanumDrive}.${member}.${k}`, kind: 'nestedField' },
      advanced: true,
      when: { drive: ['mecanum'] },
      note: 'The path follower reads these gains on every update, so a change takes effect at once. Tune them by hand on a path.',
    }),
  );
}

/** Why the final fields are never written. */
export const RR05_FINAL_NOTE =
  'A final field in DriveConstants that sets up your drive motors: Kinetic shows it but never writes it. Change it by hand, then build and deploy.';
/** Why MOTOR_VELO_PID is never written. */
export const RR05_VELO_PID_NOTE =
  "MOTOR_VELO_PID is a manual edit: its F is computed in your code from MAX_RPM and TICKS_PER_REV, and Road Runner tunes the motor velocity PID with its own tuner. Kinetic shows it but never writes it, so edit it in DriveConstants by hand.";

const PATH_LIMIT_NOTE = 'SampleMecanumDrive builds its path limits from this when the class loads, so it takes effect after you build and deploy.';
const FF_NOTE = "Power units, used when RUN_USING_ENCODER is false. With RUN_USING_ENCODER true, keep the quickstart's default: the motor velocity PID holds the speed.";

/** Every Road Runner 0.5.x target (filter with targetsFor by drive and localizer). */
export const rr05Targets: DriveTarget[] = [
  // DriveConstants: the motor and encoder (final: manual edits).
  field('DriveConstants', 'TICKS_PER_REV', 'ticks per rev', 'deploy', { label: 'Ticks per revolution', valid: { sign: 'positive' }, readOnly: true, note: RR05_FINAL_NOTE }),
  field('DriveConstants', 'MAX_RPM', 'rpm', 'deploy', { label: 'Max motor rpm', valid: { sign: 'positive' }, readOnly: true, note: RR05_FINAL_NOTE }),
  field('DriveConstants', 'RUN_USING_ENCODER', '', 'deploy', { label: 'Run using encoder', valueKind: 'boolean', readOnly: true, note: RR05_FINAL_NOTE }),
  ...(['P', 'I', 'D', 'F'] as const).map((g, i) =>
    field('DriveConstants', 'MOTOR_VELO_PID', '', 'deploy', {
      id: `DriveConstants.MOTOR_VELO_PID.${g}`,
      result: rr05ResultKey(`DriveConstants.MOTOR_VELO_PID.${g}`),
      label: `Motor velocity ${g}`,
      shape: 'constructorArgs',
      call: 'PIDFCoefficients',
      arg: i,
      readOnly: true,
      note: RR05_VELO_PID_NOTE,
    }),
  ),

  // DriveConstants: the wheels and the drive.
  field('DriveConstants', 'WHEEL_RADIUS', 'in', 'immediate', {
    label: 'Wheel radius',
    libraryDefault: 2,
    valid: { sign: 'positive' },
    advanced: true,
    note: 'Read each time the drive turns encoder ticks into inches.',
  }),
  field('DriveConstants', 'GEAR_RATIO', '', 'immediate', {
    label: 'Gear ratio (wheel over motor)',
    libraryDefault: 1,
    valid: { sign: 'positive' },
    advanced: true,
    note: "Road Runner 0.5.x's gear ratio is wheel speed over motor speed (below 1 for a reduction): the inverse of the gear ratio in Kinetic's project settings.",
  }),
  field('DriveConstants', 'TRACK_WIDTH', 'in', 'nextInit', {
    label: 'Track width',
    libraryDefault: 1,
    valid: { sign: 'positive' },
    measuredBy: ['RAMP_ANGULAR'],
    note: 'The turn radius on a mecanum drive, twice it on a tank drive. The drive copies it when it is built; its path limits keep the old value until you build and deploy.',
  }),
  field('DriveConstants', 'kV', 'power per in/s', 'nextInit', {
    label: 'kV (velocity)',
    libraryDefault: '1.0 / rpmToVelocity(MAX_RPM)',
    replaceableDefaults: ['1.0 / rpmToVelocity(MAX_RPM)'],
    valid: { sign: 'positive' },
    measuredBy: ['RAMP_FORWARD', 'RAMP_ANGULAR'],
    note: FF_NOTE,
  }),
  field('DriveConstants', 'kA', 'power per in/s²', 'nextInit', {
    label: 'kA (acceleration)',
    libraryDefault: 0,
    valid: { min: 0 },
    measuredBy: ['FF_CHECK'],
    note: 'A ramp never gives kA; the feedforward check fits it.',
  }),
  field('DriveConstants', 'kStatic', 'power', 'nextInit', {
    label: 'kStatic',
    libraryDefault: 0,
    valid: { min: 0, max: 1 },
    measuredBy: ['RAMP_FORWARD', 'RAMP_ANGULAR'],
    note: FF_NOTE,
  }),

  // DriveConstants: path limits (suggestions; copied into static final constraints when the class loads).
  field('DriveConstants', 'MAX_VEL', 'in/s', 'deploy', {
    label: 'Max velocity',
    libraryDefault: 30,
    valid: { sign: 'positive' },
    measuredBy: ['VMAX'],
    suggestion: true,
    note: PATH_LIMIT_NOTE,
  }),
  field('DriveConstants', 'MAX_ACCEL', 'in/s²', 'deploy', { label: 'Max acceleration', libraryDefault: 30, valid: { sign: 'positive' }, suggestion: true, note: PATH_LIMIT_NOTE }),
  field('DriveConstants', 'MAX_ANG_VEL', 'rad/s', 'deploy', {
    label: 'Max angular velocity',
    libraryDefault: 'Math.toRadians(60)',
    replaceableDefaults: ['Math.toRadians(60)'],
    valid: { sign: 'positive' },
    suggestion: true,
    note: PATH_LIMIT_NOTE,
  }),
  field('DriveConstants', 'MAX_ANG_ACCEL', 'rad/s²', 'deploy', {
    label: 'Max angular acceleration',
    libraryDefault: 'Math.toRadians(60)',
    replaceableDefaults: ['Math.toRadians(60)'],
    valid: { sign: 'positive' },
    suggestion: true,
    note: PATH_LIMIT_NOTE,
  }),

  // DriveConstants: the hub orientation.
  field('DriveConstants', 'LOGO_FACING_DIR', '', 'nextInit', {
    label: 'Hub logo faces',
    valueKind: 'enum',
    enumType: 'RevHubOrientationOnRobot.LogoFacingDirection',
    enumValues: HUB_FACES,
    libraryDefault: 'UP',
    measuredBy: ['IMU'],
    result: 'logoFacingDirection',
  }),
  field('DriveConstants', 'USB_FACING_DIR', '', 'nextInit', {
    label: 'Hub USB ports face',
    valueKind: 'enum',
    enumType: 'RevHubOrientationOnRobot.UsbFacingDirection',
    enumValues: HUB_FACES,
    libraryDefault: 'FORWARD',
    measuredBy: ['IMU'],
    result: 'usbFacingDirection',
  }),

  // SampleMecanumDrive.
  ...pid('TRANSLATIONAL_PID', 'Translational', 'in'),
  ...pid('HEADING_PID', 'Heading', 'rad'),
  field('SampleMecanumDrive', 'LATERAL_MULTIPLIER', '', 'nextInit', {
    label: 'Lateral multiplier',
    libraryDefault: 1,
    valid: { sign: 'positive' },
    measuredBy: ['PUSH_LATERAL', 'RAMP_LATERAL'],
    when: { drive: ['mecanum'] },
    note: 'How much farther the wheels turn to strafe than to drive the same distance: inches per tick forward over inches per tick sideways.',
  }),
  ...(
    [
      ['VX_WEIGHT', 'Forward power weight'],
      ['VY_WEIGHT', 'Strafe power weight'],
      ['OMEGA_WEIGHT', 'Turn power weight'],
    ] as const
  ).map(([m, label]) =>
    field('SampleMecanumDrive', m, '', 'immediate', {
      label,
      libraryDefault: 1,
      valid: { sign: 'positive' },
      advanced: true,
      when: { drive: ['mecanum'] as DriveKind[] },
      note: 'Scales the driver power in setWeightedDrivePower.',
    }),
  ),

  // StandardTrackingWheelLocalizer (three dead wheels).
  ...(
    [
      ['TICKS_PER_REV', 'ticks per rev', 'Dead wheel ticks per revolution', 0],
      ['WHEEL_RADIUS', 'in', 'Dead wheel radius', 2],
      ['GEAR_RATIO', '', 'Dead wheel gear ratio (wheel over encoder)', 1],
    ] as const
  ).map(([m, units, label, dflt]) =>
    field('StandardTrackingWheelLocalizer', m, units, 'immediate', {
      label,
      libraryDefault: dflt,
      valid: { sign: 'positive' },
      advanced: true,
      when: { localizer: ['deadWheels3'] },
      note: 'Read each time the localizer turns encoder ticks into inches.',
    }),
  ),
  field('StandardTrackingWheelLocalizer', 'LATERAL_DISTANCE', 'in', 'nextInit', {
    label: 'Parallel wheel separation',
    libraryDefault: 10,
    valid: { sign: 'positive' },
    measuredBy: ['RAMP_ANGULAR'],
    when: { localizer: ['deadWheels3'] },
    note: 'The distance between the left and right parallel wheels.',
  }),
  field('StandardTrackingWheelLocalizer', 'FORWARD_OFFSET', 'in', 'nextInit', {
    label: 'Perpendicular wheel forward offset',
    libraryDefault: 4,
    measuredBy: ['SPIN_OFFSETS'],
    when: { localizer: ['deadWheels3'] },
    note: 'How far the perpendicular wheel sits forward of the center of rotation (negative behind it).',
  }),
];

export const rr05Map: TargetMap = { profile: 'rr05', targets: rr05Targets };

/** What rr05Values needs besides the canonical values. */
export interface Rr05ValueOptions {
  drive?: DriveKind;
  /** The battery voltage the feedforward is turned into power at (default NOMINAL_VOLTS). */
  volts?: number;
}

const pos = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** LATERAL_MULTIPLIER (§3.9): 1.0's inPerTick / lateralInPerTick, else the strafe multiplier itself; NaN without either. */
export function rr05LateralFromCanon(canon: Readonly<Record<string, number>>): number {
  if (pos(canon.inPerTick) && pos(canon.lateralInPerTick)) return rr05LateralMultiplier(canon.inPerTick, canon.lateralInPerTick);
  return pos(canon.strafeMultiplier) ? canon.strafeMultiplier : NaN;
}

/**
 * Road Runner 0.5.x values from the canonical values the tests keep (analyze.ts TestAnalysis.canon), keyed by the
 * targets' result keys.  Only values that can be worked out are returned:
 * - kV, kA, and kStatic in power units: volts / the battery voltage ("kV.Vin", "kA.Vin2", "kS.V");
 * - TRACK_WIDTH from the turn radius: × 1 on mecanum (the quickstart passes TRACK_WIDTH as the wheelbase too, so the
 *   wheels turn at ω × TRACK_WIDTH) and × 2 on tank, as Road Runner's kinematics do (rrFits deadWheelTrackFactor);
 * - LATERAL_MULTIPLIER (mecanum only) from rr05LateralFromCanon;
 * - MAX_VEL as 85% of the measured forward top speed (a suggestion, as Road Runner 1.0's maxWheelVel);
 * - LATERAL_DISTANCE from the parallel wheels' separation and FORWARD_OFFSET from the perpendicular wheel's offset.
 */
export function rr05Values(canon: Readonly<Record<string, number>>, opts: Rr05ValueOptions = {}): Record<string, number> {
  const drive = opts.drive ?? 'mecanum';
  const volts = opts.volts ?? NOMINAL_VOLTS;
  const out: Record<string, number> = {};
  const put = (id: string, v: number) => {
    if (Number.isFinite(v)) out[rr05ResultKey(id)] = v;
  };
  if (pos(canon['kV.Vin'])) put('DriveConstants.kV', voltsToPower(canon['kV.Vin'], volts));
  if (fin(canon['kS.V'])) put('DriveConstants.kStatic', voltsToPower(canon['kS.V'], volts));
  if (fin(canon['kA.Vin2'])) put('DriveConstants.kA', voltsToPower(canon['kA.Vin2'], volts));
  if (pos(canon.turnRadiusIn)) put('DriveConstants.TRACK_WIDTH', canon.turnRadiusIn * deadWheelTrackFactor(drive));
  if (drive === 'mecanum') put('SampleMecanumDrive.LATERAL_MULTIPLIER', rr05LateralFromCanon(canon));
  if (pos(canon.vmaxForward)) put('DriveConstants.MAX_VEL', Number((canon.vmaxForward * 0.85).toFixed(1)));
  if (pos(canon.parSeparationIn)) put('StandardTrackingWheelLocalizer.LATERAL_DISTANCE', canon.parSeparationIn);
  if (fin(canon.yPodOffset)) put('StandardTrackingWheelLocalizer.FORWARD_OFFSET', canon.yPodOffset);
  return out;
}
