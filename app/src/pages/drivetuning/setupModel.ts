// Drive Tuning Setup model: the drive and localizer the tests
// drive, the hardware names they use (guessed from the robot's configuration, then checked against it), the IMU
// orientation, and the params every drive test carries.  The Setup step edits a DriveSetup; the Run step sends
// baseParams(setup) plus each test's own fields.
//
// Works for any team and any drive library: names come from the robot's configuration, the starter template's map (a
// template project), or the student, never from a team's code or a fixed list.  Pure module (node tests import it):
// `import type` only from @shared; runtime imports use .ts suffixes.
import type { DeviceInfo, DriveLocalizerKind, DriveMotorSpec, DriveTestKind, HubFacing } from '@shared/protocol';
import type { DriveKind, DriveTarget, ProfileId } from '../../tuning/drive/targetMap.ts';
import type { DetectFile } from '../../tuning/drive/detect.ts';
import type { OrderContext } from '../../tuning/drive/order.ts';
import { hardwareName, sourceFieldValue, type TemplateProject } from '../../lib/templateProject.ts';
import {
  localizerTypeTarget, pedro2TargetsForMode, TARGET_MAPS, templateDriveTargets, TEMPLATE_IMU_ROLE, TEMPLATE_LOCALIZER_ROLES, TEMPLATE_MOTOR_ROLES,
  type Pedro2Mode,
} from '../../tuning/drive/profiles/index.ts';
import { spaceArea, TEST_INFO } from './testPlan.ts';
import { parseDecimal } from '../../lib/num.ts';

// ------------------------------------------------------------------------------------------------ words

export type Corner = 'fl' | 'fr' | 'bl' | 'br';
export const CORNERS: readonly Corner[] = ['fl', 'fr', 'bl', 'br'];
export const CORNER_LABELS: Record<Corner, string> = { fl: 'Front left', fr: 'Front right', bl: 'Back left', br: 'Back right' };
/** Tank drives use the same four slots: the left side is fl and bl, the right side fr and br. */
export const TANK_LABELS: Record<Corner, string> = { fl: 'Left, front', fr: 'Right, front', bl: 'Left, back', br: 'Right, back' };

export const LOCALIZER_KINDS: readonly DriveLocalizerKind[] = ['pinpoint', 'otos', 'deadWheels3', 'deadWheels2', 'driveEncoders', 'octoquad', 'teamFactory'];

export const LOCALIZER_LABELS: Record<DriveLocalizerKind, string> = {
  driveEncoders: 'Drive motor encoders',
  deadWheels2: 'Two dead wheels (with the IMU)',
  deadWheels3: 'Three dead wheels',
  pinpoint: 'goBILDA Pinpoint',
  otos: 'SparkFun OTOS',
  octoquad: 'OctoQuad',
  teamFactory: "Your team's own localizer",
  auto: "The robot's configuration decides",
};

/** The localizer ids a starter template's Localizer.TYPE may hold: every kind a test can run, and `auto`. */
export const TEMPLATE_LOCALIZER_IDS: readonly DriveLocalizerKind[] = [...LOCALIZER_KINDS, 'auto'];

/** One device name a localizer needs: the job (the protocol key) and its words. */
export interface LocalizerJob {
  job: string;
  label: string;
  /** What kind of device the name must be ("motor port" for dead-wheel encoders). */
  device: 'motor' | 'Pinpoint' | 'OTOS' | 'OctoQuad' | 'channel';
}

/** The names each localizer kind needs (FtcDriveIO.bindLocalizer). */
export const LOCALIZER_JOBS: Record<DriveLocalizerKind, LocalizerJob[]> = {
  driveEncoders: [],
  deadWheels2: [
    { job: 'par', label: 'Parallel (forward) encoder port', device: 'motor' },
    { job: 'perp', label: 'Perpendicular (strafe) encoder port', device: 'motor' },
  ],
  deadWheels3: [
    { job: 'par0', label: 'Left parallel encoder port', device: 'motor' },
    { job: 'par1', label: 'Right parallel encoder port', device: 'motor' },
    { job: 'perp', label: 'Perpendicular encoder port', device: 'motor' },
  ],
  pinpoint: [{ job: 'device', label: 'Pinpoint device', device: 'Pinpoint' }],
  otos: [{ job: 'device', label: 'OTOS device', device: 'OTOS' }],
  octoquad: [
    { job: 'device', label: 'OctoQuad device', device: 'OctoQuad' },
    { job: 'par', label: 'Parallel pod channel (0 to 7)', device: 'channel' },
    { job: 'perp', label: 'Perpendicular pod channel (0 to 7)', device: 'channel' },
  ],
  teamFactory: [],
  auto: [],
};

export const HUB_FACINGS: readonly HubFacing[] = ['UP', 'DOWN', 'FORWARD', 'BACKWARD', 'LEFT', 'RIGHT'];
export const FACING_WORDS: Record<HubFacing, string> = { UP: 'Up', DOWN: 'Down', FORWARD: 'Forward', BACKWARD: 'Backward', LEFT: 'Left', RIGHT: 'Right' };

const AXIS: Record<HubFacing, string> = { UP: 'z', DOWN: 'z', FORWARD: 'x', BACKWARD: 'x', LEFT: 'y', RIGHT: 'y' };

/** Why a logo and USB pair is not a valid hub orientation, or null (they must point along different axes). */
export function imuOrientationProblem(logo: HubFacing, usb: HubFacing): string | null {
  return AXIS[logo] === AXIS[usb] ? 'The logo and the USB ports cannot face the same or opposite ways. Pick two different axes.' : null;
}

// ------------------------------------------------------------------------------------------------ the setup

export interface DriveSetup {
  drive: DriveKind;
  localizer: DriveLocalizerKind;
  /** The localizer uses the hub IMU for heading (adds the IMU step; the IMU is sent whenever it has a name). */
  usesImu: boolean;
  /** Mecanum: the four wheels.  Tank: fl and bl are the left side, fr and br the right. */
  motors: Record<Corner, DriveMotorSpec>;
  /** Localizer device names by job (LOCALIZER_JOBS). */
  locNames: Record<string, string>;
  /** "pkg.Class#method" for teamFactory. */
  factory: string;
  imu: { name: string; logo: HubFacing; usb: HubFacing };
  /** Pedro Pathing 2.x sub-mode (detect.ts DetectResult.pedro2Mode, or the student's pick); null: PIDF. */
  pedro2Mode: Pedro2Mode | null;
  /** Pedro Pathing 2.x robot mass in kilograms, as typed (FollowerConstants.mass); empty: not set. */
  massKg: string;
  /**
   * The team's follower factory for testRebuild ("pkg.Class#method" or "new pkg.Class"), as typed (an emptied field
   * stays empty on Setup); undefined: Kinetic's suggestion from the code (applyModel.ts followerFactory).  Optional, so
   * setups made elsewhere stay valid.
   */
  followerFactory?: string;
  /**
   * "How much clear floor ahead?" on Setup, in inches (CLEAR_FLOOR_CHOICES); undefined: not answered, so every test runs
   * its usual lane.  Optional, so older setups stay valid.
   */
  clearFloorIn?: number;
}

/** A blank setup for a drive and localizer: every name empty, every motor FORWARD, the hub flat with USB forward. */
export function blankSetup(drive: DriveKind = 'mecanum', localizer: DriveLocalizerKind = 'driveEncoders', usesImu = false): DriveSetup {
  const m = (): DriveMotorSpec => ({ name: '', direction: 'FORWARD' });
  return {
    drive,
    localizer,
    usesImu,
    motors: { fl: m(), fr: m(), bl: m(), br: m() },
    locNames: {},
    factory: '',
    imu: { name: '', logo: 'UP', usb: 'FORWARD' },
    pedro2Mode: null,
    massKg: '',
  };
}

// ------------------------------------------------------------------------------------------------ name guesses

function norm(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const CORNER_TESTS: Record<Corner, (n: string) => boolean> = {
  fl: (n) => /^(fl|lf)\d*$/.test(n) || /^(fl|lf)(motor|drive|wheel)/.test(n) || ((n.includes('front') || n.includes('fore')) && n.includes('left')),
  fr: (n) => /^(fr|rf)\d*$/.test(n) || /^(fr|rf)(motor|drive|wheel)/.test(n) || ((n.includes('front') || n.includes('fore')) && n.includes('right')),
  bl: (n) => /^(bl|lb|rl|lr)\d*$/.test(n) || /^(bl|lb)(motor|drive|wheel)/.test(n) || ((n.includes('back') || n.includes('rear')) && n.includes('left')),
  br: (n) => /^(br|rb|rr)\d*$/.test(n) || /^(br|rb)(motor|drive|wheel)/.test(n) || ((n.includes('back') || n.includes('rear')) && n.includes('right')),
};

/** Drive motor names guessed from the robot's configured motors ("frontLeft", "lf", "left_front_drive", ...). */
export function guessMotorNames(devices: readonly DeviceInfo[] | null | undefined): Partial<Record<Corner, string>> {
  const motors = (devices ?? []).filter((d) => d.type === 'DcMotor').map((d) => d.name);
  const out: Partial<Record<Corner, string>> = {};
  const used = new Set<string>();
  for (const c of CORNERS) {
    const hit = motors.find((name) => !used.has(name) && CORNER_TESTS[c](norm(name)));
    if (hit) {
      out[c] = hit;
      used.add(hit);
    }
  }
  return out;
}

function deviceOfKind(devices: readonly DeviceInfo[], want: LocalizerJob['device']): DeviceInfo | undefined {
  if (want === 'Pinpoint') return devices.find((d) => d.type === 'Pinpoint' || /pinpoint/i.test(d.className));
  if (want === 'OTOS') return devices.find((d) => /otos/i.test(d.className) || /otos/i.test(d.name));
  if (want === 'OctoQuad') return devices.find((d) => /octoquad/i.test(d.className) || /octoquad/i.test(d.name));
  return undefined;
}

/** Localizer names guessed from the configuration (the one Pinpoint, OTOS, or OctoQuad; dead-wheel ports by name). */
export function guessLocalizerNames(localizer: DriveLocalizerKind, devices: readonly DeviceInfo[] | null | undefined): Record<string, string> {
  const list = devices ?? [];
  const out: Record<string, string> = {};
  for (const j of LOCALIZER_JOBS[localizer]) {
    if (j.device === 'motor') {
      const n = (s: string) => norm(s);
      const hit = list.find(
        (d) =>
          d.type === 'DcMotor' &&
          (j.job === 'perp' ? /perp|strafe|lateral|^x?pod?x?$/.test(n(d.name)) : j.job === 'par1' ? /par1|right(enc|pod|odo)/.test(n(d.name)) : /^par(?!1)|parallel|left(enc|pod|odo)/.test(n(d.name))),
      );
      if (hit) out[j.job] = hit.name;
    } else if (j.device !== 'channel') {
      const d = deviceOfKind(list, j.device);
      if (d) out[j.job] = d.name;
    }
  }
  return out;
}

/** The IMU's configured name: an IMU device ("imu" on most Control Hubs), else empty. */
export function guessImuName(devices: readonly DeviceInfo[] | null | undefined): string {
  const imus = (devices ?? []).filter((d) => d.type === 'IMU');
  return (imus.find((d) => norm(d.name) === 'imu') ?? imus[0])?.name ?? '';
}

/** Fills every empty name of `setup` from the robot's configuration; names the student typed stay. */
export function fillNames(setup: DriveSetup, devices: readonly DeviceInfo[] | null | undefined): DriveSetup {
  if (!devices || !devices.length) return setup;
  const motors = guessMotorNames(devices);
  const loc = guessLocalizerNames(setup.localizer, devices);
  const next: DriveSetup = { ...setup, motors: { ...setup.motors }, locNames: { ...setup.locNames }, imu: { ...setup.imu } };
  for (const c of CORNERS) if (!next.motors[c].name && motors[c]) next.motors[c] = { ...next.motors[c], name: motors[c] as string };
  for (const [k, v] of Object.entries(loc)) if (!next.locNames[k]) next.locNames[k] = v;
  if (!next.imu.name) next.imu.name = guessImuName(devices);
  return next;
}

// ------------------------------------------------------------------------------------------------ starter template

/** What a template project's `auto` picks on a robot with these devices, in the template's order (HardwareSelection). */
export function autoLocalizer(devices: readonly DeviceInfo[], hardware: Readonly<Record<string, string>>): DriveLocalizerKind {
  if (guessLocalizerNames('pinpoint', devices).pinpoint) return 'pinpoint';
  if (guessLocalizerNames('otos', devices).otos) return 'otos';
  const wheel = (role: string) => devices.some((x) => x.type === 'DcMotor' && x.name === hardware[role]);
  if (wheel('parLeft') && wheel('perp')) {
    if (wheel('parRight')) return 'deadWheels3';
    if (devices.some((x) => x.type === 'IMU')) return 'deadWheels2';
  }
  return 'driveEncoders';
}


/**
 * The localizer the template's code picks: the value of the map's localizer-type entry in its source file.  `auto`
 * when the code leaves it to the robot's configuration (resolve it with resolveLocalizer before a test).
 */
export function templateLocalizerKind(template: TemplateProject, sources: readonly DetectFile[]): DriveLocalizerKind | null {
  const t = localizerTypeTarget(template.targets, TEMPLATE_LOCALIZER_IDS);
  const src = t ? sources.find((f) => f.path === t.file) : undefined;
  const v = t && src ? sourceFieldValue(src.text, t.classChain, t.member) : null;
  return v && (TEMPLATE_LOCALIZER_IDS as readonly string[]).includes(v) ? (v as DriveLocalizerKind) : null;
}

/**
 * A localizer a test can run: `code` itself unless it is `auto`; for `auto`, the robot's last published resolution
 * (when it is a kind a test can run), else `fallback` (detection or the robot's devices).
 */
export function resolveLocalizer(code: DriveLocalizerKind | null | undefined, published: string | null | undefined, fallback: DriveLocalizerKind): DriveLocalizerKind {
  if (code && code !== 'auto') return code;
  if (published && (LOCALIZER_KINDS as readonly string[]).includes(published)) return published as DriveLocalizerKind;
  return fallback === 'auto' ? 'driveEncoders' : fallback;
}

/**
 * The starter template's names over a setup: the drive motors, the localizer's devices, and the IMU from the map's
 * hardware roles, for names Setup has not filled yet.
 */
export function withTemplateNames(setup: DriveSetup, template: TemplateProject | null | undefined): DriveSetup {
  if (!template) return setup;
  const next: DriveSetup = { ...setup, motors: { ...setup.motors }, locNames: { ...setup.locNames }, imu: { ...setup.imu } };
  for (const c of CORNERS) {
    const name = hardwareName(template, TEMPLATE_MOTOR_ROLES[c]);
    if (name && !next.motors[c].name) next.motors[c] = { ...next.motors[c], name };
  }
  for (const [job, role] of Object.entries(TEMPLATE_LOCALIZER_ROLES[setup.localizer] ?? {})) {
    const name = hardwareName(template, role);
    if (name && !next.locNames[job]) next.locNames[job] = name;
  }
  const imu = hardwareName(template, TEMPLATE_IMU_ROLE);
  if (imu && !next.imu.name) next.imu.name = imu;
  return next;
}

/** A tank drive with one motor on each side: neither back motor has a name. */
export function oneMotorSides(setup: DriveSetup): boolean {
  return setup.drive === 'tank' && !setup.motors.bl.name.trim() && !setup.motors.br.name.trim();
}

/**
 * A tank drive's back motors are optional (a starter kit's robot has none): when the robot's configuration has neither
 * of the names the template gives them, both names go, so the tests drive one motor on each side.
 */
export function withoutUnusedBackMotors(setup: DriveSetup, devices: readonly DeviceInfo[] | null | undefined): DriveSetup {
  if (setup.drive !== 'tank' || !devices?.length) return setup;
  const { bl, br } = setup.motors;
  if (devices.some((d) => d.name === bl.name || d.name === br.name)) return setup;
  return { ...setup, motors: { ...setup.motors, bl: { ...bl, name: '' }, br: { ...br, name: '' } } };
}

// ------------------------------------------------------------------------------------------------ hardware check

export type NameStatus = 'ok' | 'missing' | 'wrongType' | 'empty' | 'duplicate' | 'unknown';

export interface NameCheck {
  /** "Front left motor", "Pinpoint device", "IMU". */
  label: string;
  name: string;
  status: NameStatus;
  /** One sentence in words. */
  text: string;
}

/** A localizer device kind as a noun with its article, for "is not a motor port in the configuration". */
const DEVICE_WITH_ARTICLE: Record<LocalizerJob['device'], string> = {
  motor: 'a motor port',
  Pinpoint: 'a Pinpoint',
  OTOS: 'an OTOS',
  OctoQuad: 'an OctoQuad',
  channel: 'a channel',
};

/** Each name the tests use, checked against the robot's configuration (null devices = not connected: unknown). */
export function hardwareCheck(setup: DriveSetup, devices: readonly DeviceInfo[] | null | undefined): NameCheck[] {
  const out: NameCheck[] = [];
  const known = devices && devices.length > 0;
  const byName = new Map((devices ?? []).map((d) => [d.name, d]));
  const labels = setup.drive === 'tank' ? TANK_LABELS : CORNER_LABELS;
  const seen = new Map<string, number>();
  for (const c of CORNERS) seen.set(setup.motors[c].name, (seen.get(setup.motors[c].name) ?? 0) + 1);
  const check = (label: string, name: string, want: (d: DeviceInfo) => boolean, kind: string, dup = false): NameCheck => {
    if (!name.trim()) return { label, name, status: 'empty', text: `${label}: no name yet. Type or pick the name from the robot's configuration.` };
    if (dup) return { label, name, status: 'duplicate', text: `${label}: "${name}" is used for more than one wheel.` };
    if (!known) return { label, name, status: 'unknown', text: `${label}: "${name}" (connect to check it against the robot's configuration).` };
    const d = byName.get(name);
    if (!d) return { label, name, status: 'missing', text: `${label}: the robot's configuration has no device named "${name}".` };
    if (!want(d)) return { label, name, status: 'wrongType', text: `${label}: "${name}" is not ${kind} in the configuration.` };
    return { label, name, status: 'ok', text: `${label}: "${name}" found.` };
  };
  for (const c of oneMotorSides(setup) ? (['fl', 'fr'] as const) : CORNERS) {
    const name = setup.motors[c].name;
    out.push(check(`${labels[c]} motor`, name, (d) => d.type === 'DcMotor', 'a motor', !!name && (seen.get(name) ?? 0) > 1));
  }
  for (const j of LOCALIZER_JOBS[setup.localizer]) {
    const name = setup.locNames[j.job] ?? '';
    if (j.device === 'channel') {
      const n = Number(name);
      const ok = name.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 7;
      out.push({ label: j.label, name, status: ok ? 'ok' : 'empty', text: ok ? `${j.label}: channel ${n}.` : `${j.label}: type a channel number from 0 to 7.` });
      continue;
    }
    const want = j.device === 'motor' ? (d: DeviceInfo) => d.type === 'DcMotor' : (d: DeviceInfo) => deviceOfKind([d], j.device) === d;
    out.push(check(j.label, name, want, DEVICE_WITH_ARTICLE[j.device]));
  }
  if (setup.localizer === 'teamFactory') {
    const ok = /^[\w.$]+#\w+$/.test(setup.factory.trim());
    out.push({
      label: 'Localizer factory',
      name: setup.factory,
      status: ok ? 'ok' : 'empty',
      text: ok ? `Localizer factory: ${setup.factory}.` : 'Localizer factory: type the class and static method that builds it, as package.Class#method.',
    });
  }
  // The angular ramp and the IMU test read the hub IMU on every profile.
  out.push(check('IMU', setup.imu.name, (d) => d.type === 'IMU', 'an IMU'));
  return out;
}

/** The names Setup shows on its one screen: the empty, duplicate, missing, or wrong-type ones (the rest sit under More). */
export function namesToFix(checks: readonly NameCheck[]): NameCheck[] {
  return checks.filter((c) => c.status === 'empty' || c.status === 'duplicate' || c.status === 'missing' || c.status === 'wrongType');
}

/** The first name problem that stops a test (an empty, duplicate, missing, or wrong-type name), or null. */
export function setupProblem(checks: readonly NameCheck[]): string | null {
  const bad = checks.find((c) => c.status === 'empty' || c.status === 'duplicate' || c.status === 'missing' || c.status === 'wrongType');
  return bad ? `Fix the hardware names in Setup first. ${bad.text}` : null;
}

// ------------------------------------------------------------------------------------------------ params

/** Values earlier tests measured that the robot uses to report inches (DriveTestParams.localizer extras). */
export interface LocalizerKnowns {
  inPerTick?: number;
  lateralInPerTick?: number;
  /**
   * Twice the turn radius, inches: the drive encoders' heading without the IMU is (right − left travel) / this
   * (headingLengths).
   */
  turnDiameterIn?: number;
  /** The lateral distance between the left and right parallel pods (three dead wheels), inches (headingLengths). */
  parSeparationIn?: number;
  /** Pod and encoder directions by job ("par", "perp", "x", "y"), FORWARD or REVERSE. */
  directions?: Record<string, string>;
}

const posNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * The lengths the robot turns wheel or pod travel into a heading with when the IMU cannot be read (FtcDriveIO odometry):
 *  - `turnDiameterIn`, twice the turn radius r. Each side of an in-place turn travels ω × r, so right − left travel =
 *    ω × 2r. From the measured turn radius when RAMP_ANGULAR ran (`turnRadiusIn`, any profile); else from the track
 *    width in the profile's own meaning: Road Runner (1.0 and 0.5.x) turns a mecanum or X-drive wheel at ω × trackWidth
 *    (2r = 2 × trackWidth) and a tank wheel at ω × trackWidth / 2 (2r = trackWidth); Kinetic turns mecanum at
 *    ω × (trackWidth + wheelbase) / 2 (2r = trackWidth + wheelbase), an X-drive about its half diagonal
 *    (KineticProject.effectiveRadiusIn, analyzeRamp.ts RAMP_ANGULAR: 2r = √(trackWidth² + wheelbase²)), both needing the
 *    project's wheelbase, and tank at ω × trackWidth / 2 (2r = trackWidth).
 *  - `parSeparationIn`, three dead wheels only: the parallel pods' lateral separation (`known.parSeparationIn`, from
 *    the team's pod positions or RAMP_ANGULAR).
 * A length the app does not know is left out (the robot then keeps the heading still until the IMU reads).
 */
export function headingLengths(
  profile: ProfileId | null,
  drive: DriveKind,
  localizer: DriveLocalizerKind,
  known: Readonly<Record<string, number | undefined>>,
): Pick<LocalizerKnowns, 'turnDiameterIn' | 'parSeparationIn'> {
  const out: Pick<LocalizerKnowns, 'turnDiameterIn' | 'parSeparationIn'> = {};
  const tank = drive === 'tank';
  const r = known.turnRadiusIn;
  const tw = known.trackWidthIn;
  if (posNum(r)) out.turnDiameterIn = 2 * r;
  else if (posNum(tw)) {
    const wb = known.wheelbaseIn;
    if (profile === 'rr1' || profile === 'rr05') out.turnDiameterIn = tank ? tw : 2 * tw;
    else if (tank) out.turnDiameterIn = tw;
    else if (posNum(wb)) out.turnDiameterIn = drive === 'xdrive' ? Math.hypot(tw, wb) : tw + wb;
  }
  if (localizer === 'deadWheels3' && posNum(known.parSeparationIn)) out.parSeparationIn = known.parSeparationIn;
  return out;
}

/** The localizer extras for a test from the known values (knownFromCode plus this session's canon). */
export function localizerKnowns(profile: ProfileId | null, setup: Pick<DriveSetup, 'drive' | 'localizer'>, known: Readonly<Record<string, number | undefined>>): LocalizerKnowns {
  return { inPerTick: known.inPerTick, lateralInPerTick: known.lateralInPerTick, ...headingLengths(profile, setup.drive, setup.localizer, known) };
}

/** The part of TestStartCmd.params every drive test carries: motors, localizer, and IMU (limits use the robot's defaults). */
export function baseParams(setup: DriveSetup, knowns: LocalizerKnowns = {}): Record<string, unknown> {
  const back = !oneMotorSides(setup);
  const motors =
    setup.drive === 'tank'
      ? {
          left: (back ? [setup.motors.fl, setup.motors.bl] : [setup.motors.fl]).map((m) => ({ ...m })),
          right: (back ? [setup.motors.fr, setup.motors.br] : [setup.motors.fr]).map((m) => ({ ...m })),
        }
      : { fl: { ...setup.motors.fl }, fr: { ...setup.motors.fr }, bl: { ...setup.motors.bl }, br: { ...setup.motors.br } };
  const names: Record<string, string> = {};
  for (const j of LOCALIZER_JOBS[setup.localizer]) {
    const v = (setup.locNames[j.job] ?? '').trim();
    if (v) names[j.job] = v;
  }
  const localizer: Record<string, unknown> = { kind: setup.localizer, names };
  if (setup.localizer === 'teamFactory' && setup.factory.trim()) localizer.factory = setup.factory.trim();
  const pos = (v: number | undefined) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  if (pos(knowns.inPerTick)) localizer.inPerTick = knowns.inPerTick;
  if (pos(knowns.lateralInPerTick)) localizer.lateralInPerTick = knowns.lateralInPerTick;
  if (pos(knowns.turnDiameterIn)) localizer.turnDiameterIn = knowns.turnDiameterIn;
  if (pos(knowns.parSeparationIn)) localizer.parSeparationIn = knowns.parSeparationIn;
  // Libraries before turnDiameterIn and parSeparationIn read one length, trackWidthIn, for both: send the one this
  // localizer divides by under that name too.
  const legacy = setup.localizer === 'deadWheels3' ? knowns.parSeparationIn : setup.localizer === 'driveEncoders' ? knowns.turnDiameterIn : undefined;
  if (pos(legacy)) localizer.trackWidthIn = legacy;
  if (knowns.directions && Object.keys(knowns.directions).length) localizer.directions = { ...knowns.directions };
  const out: Record<string, unknown> = { motors, localizer };
  if (setup.imu.name.trim()) out.imu = { name: setup.imu.name.trim(), logo: setup.imu.logo, usb: setup.imu.usb };
  return out;
}

// ------------------------------------------------------------------------------------------------ profile targets and order

/**
 * The chosen profile's targets before the drive and localizer filter: Pedro 2.x keeps only its sub-mode's members; the
 * starter template's come from the project's map (`template`, lib/templateProject.ts), none without one.
 */
export function profileTargets(profile: ProfileId | null, setup: Pick<DriveSetup, 'pedro2Mode'> | null, template?: { targets: readonly DriveTarget[] } | null): DriveTarget[] {
  if (profile === 'template') return template ? templateDriveTargets(template.targets) : [];
  const map = profile ? TARGET_MAPS[profile] : undefined;
  if (!map) return [];
  return profile === 'pedro2' ? pedro2TargetsForMode(map.targets, setup?.pedro2Mode ?? null) : map.targets.slice();
}

/** What order.ts gateSteps needs from the page: the profile, the drive, the localizer, the IMU use, and Pedro 2.x's sub-mode. */
export function orderContextFor(profile: ProfileId | null, setup: Pick<DriveSetup, 'drive' | 'localizer' | 'usesImu' | 'pedro2Mode'> | null): OrderContext {
  return {
    profile: profile ?? 'measure',
    drive: setup?.drive ?? 'mecanum',
    localizer: setup?.localizer ?? null,
    usesImu: setup?.usesImu,
    pedro2Mode: profile === 'pedro2' ? (setup?.pedro2Mode ?? null) : null,
  };
}

// ------------------------------------------------------------------------------------------------ Pedro 2.x setup

export const PEDRO2_MODES: readonly Pedro2Mode[] = ['pidf', 'predictiveBraking'];
export const PEDRO2_MODE_LABELS: Record<Pedro2Mode, string> = {
  pidf: 'PIDF loops (Pedro Pathing 2.0)',
  predictiveBraking: 'Predictive braking (Pedro Pathing 2.1)',
};

/** Kilograms in one pound (exact). */
export const KG_PER_LB = 0.45359237;
/** The largest robot mass the field takes, in kilograms (a typo guard, far above any FTC robot). */
export const MASS_MAX_KG = 50;

/** The robot mass in kilograms from kinetic.project.json robot.massLb, as text with two decimals, or empty. */
export function massKgFromProject(projectJson: Record<string, unknown> | null | undefined): string {
  const robot = projectJson && typeof projectJson.robot === 'object' && projectJson.robot ? (projectJson.robot as Record<string, unknown>) : null;
  const lb = robot?.massLb;
  if (typeof lb !== 'number' || !Number.isFinite(lb) || lb <= 0) return '';
  return String(Math.round(lb * KG_PER_LB * 100) / 100);
}

/** Why the typed mass is not usable, in one sentence, or null (empty is allowed: nothing is written). */
export function massProblem(text: string | null | undefined): string | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  const n = parseDecimal(t);
  if (!Number.isFinite(n) || n <= 0) return 'Type the robot mass in kilograms as a number above 0.';
  if (n > MASS_MAX_KG) return `The robot mass must be at most ${MASS_MAX_KG} kg. Check that it is in kilograms, not pounds.`;
  return null;
}

/** The typed mass in kilograms, or null when it is empty or not usable. */
export function massKgValue(text: string | null | undefined): number | null {
  const t = (text ?? '').trim();
  if (!t || massProblem(t)) return null;
  return parseDecimal(t);
}

// ------------------------------------------------------------------------------------------------ clear floor

/** "How much clear floor ahead?" on Setup: 4, 6, or 8 ft, in inches. */
export const CLEAR_FLOOR_CHOICES: readonly number[] = [48, 72, 96];
/** The shortest lane worth running, as a share of the test's usual distance (a much shorter run measures too little). */
export const MIN_LANE_SHARE = 0.5;

/** The length of floor a test travels along at its usual distance, in inches; null when it has no lane distance. */
function laneLengthIn(test: DriveTestKind, variant: string): { laneIn: number; defaultIn: number } | null {
  const defaultIn = TEST_INFO[test]?.defaultDistanceIn;
  const area = defaultIn ? spaceArea(test, variant) : null;
  if (!defaultIn || !area) return null;
  const laneIn = area.travel === 'forward' ? area.lengthIn : area.travel === 'left' ? area.widthIn : Math.max(area.lengthIn, area.widthIn);
  return { laneIn, defaultIn };
}

/**
 * The lane distance a test runs with on the clear floor the student has (Setup's answer), in inches:
 *  - undefined: the test's usual distance (the robot's default) fits, it has no lane distance, or there is no answer;
 *  - a number: the usual distance shortened by the overrun, so the whole space fits (never longer than the default);
 *  - null: even the shortest sensible lane (MIN_LANE_SHARE of the default) does not fit (laneDistanceReason says why).
 */
export function laneDistanceFor(test: DriveTestKind, variant: string, clearFloorIn: number | null | undefined): number | undefined | null {
  const lane = laneLengthIn(test, variant);
  if (!lane || typeof clearFloorIn !== 'number' || !(clearFloorIn > 0) || lane.laneIn <= clearFloorIn) return undefined;
  const shorter = Math.floor(lane.defaultIn - (lane.laneIn - clearFloorIn));
  return shorter >= Math.ceil(lane.defaultIn * MIN_LANE_SHARE) ? shorter : null;
}

/** Why a test does not fit the clear floor (laneDistanceFor is null), in one plain sentence; null when it fits. */
export function laneDistanceReason(test: DriveTestKind, variant: string, clearFloorIn: number | null | undefined): string | null {
  const lane = laneLengthIn(test, variant);
  if (!lane || laneDistanceFor(test, variant, clearFloorIn) !== null) return null;
  const needFt = Math.ceil((lane.laneIn - lane.defaultIn + Math.ceil(lane.defaultIn * MIN_LANE_SHARE)) / 12);
  return `This test needs at least ${needFt} ft of clear floor. Find more room before you run it.`;
}
