// NextFTC v2 drive config target map (item 11 S42, D15b; DRIVE-TUNING-SPEC §3.1 "with pedro3", §5.6 getter then set).
// A NextFTC team drives a Pedro Pathing 3 follower through NextFTC's Pedro module, so its follower and localizer targets
// are Pedro 3's (profiles/pedro3.ts, reused as is).  The drivetrain is a NextMecanum built from a NextMecanumConfig
// instead of Pedro's MecanumConfig, so MecanumConfig's targets are left out and the config's four motor modules, ports,
// and directions are added.  Java reaches the config's values through getters, then set:
// config.getFrontLeftDirection().set(DcMotorSimple.Direction.REVERSE) (writer shape getterSet in
// electron/lib/javaPatterns.ts).  The anchor "{nextftc:NextMecanumConfig}" is the class that declares or builds the
// config (detect.ts).
//
// Not verified yet: the research record (Run D) names only getFrontLeftModule() from NextFTC's docs page, never the
// released source, and no port or direction getter.  The other getter names follow that one and the direction type is
// the SDK's DcMotorSimple.Direction; until they are checked against the released NextFTC sources the profile stays in
// a later phase (profiles/index.ts, detect.ts PHASE) and the page uses Pedro Pathing 3 or Measure only.  A call the
// writer cannot find is shown as a manual edit with the exact text to type.
// Data only (item 7 plan R5).
import type { DriveTarget, TargetMap } from '../targetMap.ts';
import { pedro3Targets } from './pedro3.ts';

/** The anchor of the class holding the team's NextMecanumConfig (detect.ts). */
export const NEXT_MECANUM_ANCHOR = '{nextftc:NextMecanumConfig}';

/** Shown with every NextMecanumConfig value until its getter is checked against the released NextFTC sources. */
export const NEXTFTC_GETTER_NOTE = 'Getter name not checked against the released NextFTC sources yet; a call Kinetic cannot find is a manual edit.';

/** Shown with the hub of each motor: Kinetic never writes it. */
export const NEXTFTC_MODULE_NOTE = 'The hub names hardware, like a motor name, so Kinetic shows it and never writes it.';

/** The four corners: config member prefix, label, and result key suffix (the same keys as Pedro 3's directions). */
export const NEXTFTC_CORNERS: readonly (readonly [string, string, string])[] = [
  ['frontLeft', 'Front left', 'fl'],
  ['frontRight', 'Front right', 'fr'],
  ['backLeft', 'Back left', 'bl'],
  ['backRight', 'Back right', 'br'],
];

/** `<config>.get<Member>().set(<value>)` on the team's NextMecanumConfig; written to the code only (build and deploy). */
function gs(member: string, label: string, result: string, extra: Partial<DriveTarget> = {}): DriveTarget {
  return {
    id: `NextMecanumConfig.${member}`,
    file: NEXT_MECANUM_ANCHOR,
    classChain: [NEXT_MECANUM_ANCHOR],
    member,
    shape: 'getterSet',
    units: '',
    applies: 'deploy',
    label,
    result,
    note: NEXTFTC_GETTER_NOTE,
    ...extra,
  };
}

/** The NextMecanumConfig values: per corner, the motor's direction (measured), port (typed), and hub (shown only). */
export const nextMecanumTargets: DriveTarget[] = NEXTFTC_CORNERS.flatMap(([c, name, key]) => [
  gs(`${c}Direction`, `${name} motor direction`, `direction.${key}`, {
    valueKind: 'enum',
    enumType: 'DcMotorSimple.Direction',
    enumValues: ['FORWARD', 'REVERSE'],
    measuredBy: ['DIRECTIONS'],
  }),
  gs(`${c}Port`, `${name} motor port`, `port.${key}`, { valid: { min: 0, max: 3 }, advanced: true }),
  gs(`${c}Module`, `${name} motor hub`, `module.${key}`, { readOnly: true, note: NEXTFTC_MODULE_NOTE }),
]);

/** Every NextFTC target: Pedro 3's follower and localizer configs (not MecanumConfig), then the NextMecanumConfig values. */
export const nextftcTargets: DriveTarget[] = [...pedro3Targets.filter((t) => t.configType !== 'MecanumConfig'), ...nextMecanumTargets];

export const nextftcMap: TargetMap = { profile: 'nextftc', targets: nextftcTargets };
