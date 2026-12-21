// Drive Tuning test plan (item 7 plan S11c; DRIVE-TUNING-SPEC §3.5, §5.5, §9 "Space"): what each test does in words,
// how the student runs it (hold-to-run for powered tests; push or turn by hand for the others), the space it needs on
// 24 in tiles, its variants (forward or left, powered or by hand), and the TestStartCmd it sends.  The robot applies its
// own per-test defaults (power cap, lane distance, time cap) when a field is absent, so only the fields the student set
// are sent.
//
// Works for any team and any drive library.  Pure module (node tests import it): `import type` only from @shared;
// runtime imports use .ts suffixes.
import type { DriveTestKind } from '@shared/protocol';
import { holonomicDrive, type DriveKind, type ProfileId } from '../../tuning/drive/targetMap.ts';
import { stepVariants, TEST_LABELS, type ValidationRun } from '../../tuning/drive/order.ts';
import { BRAKE_ROOM_HINT } from './analyze.ts';

/** One way to run a test (DECEL forward or left, SPIN_OFFSETS powered or by hand, OTOS angular or linear). */
export interface TestVariant {
  id: string;
  label: string;
  /** Fields added to the params. */
  params: Record<string, unknown>;
  /** The student moves the robot by hand: no motor power, so no hold-to-run. */
  hand?: boolean;
  /** Mecanum only (strafing). */
  holonomic?: boolean;
  /**
   * Only for these profiles; a profile with variants of its own gets those instead of the unrestricted ones (FEEDBACK
   * through the team's Road Runner drive for rr1, the Kinetic follower for every other profile).
   */
  profiles?: ProfileId[];
  /**
   * Offered only where the profile's test order lists this variant on the step (order.ts OrderStep.variants): FF_CHECK's
   * turn, for the Kinetic follower.
   */
  orderVariant?: boolean;
  /** The space this variant needs, when it differs from the test's (the turn: a circle, not a lane). */
  space?: TestSpace;
}

export interface TestSpace {
  /** Along the robot's forward direction, in inches. */
  lengthIn: number;
  /** Side to side, in inches. */
  widthIn: number;
  /** One sentence: what moves and where. */
  text: string;
}

export interface TestInfo {
  test: DriveTestKind;
  /** What the test measures (one or two sentences). */
  what: string;
  /** What the student does. */
  how: string;
  /** Runs at full power (asks once per session). */
  fullPower: boolean;
  /** Variants; the first is the default. */
  variants: TestVariant[];
  /** The lane the default distance needs; a variant may turn it (left = the width). */
  space: TestSpace;
  /** Where it fails and what to do (BRAKE: the overrun on a long coast). */
  caution?: string;
  /** The lane distance the robot uses when none is given, in inches (shown as the default in the distance field). */
  defaultDistanceIn?: number;
}

export const POWERED = 'Press Start and stand back.';
/** FF_CHECK's turn variant id (order.ts FF_TURN_VARIANT; DriveFollowTests.FfCheck params.variant "turn"). */
export const FF_TURN = 'turn';
const PUSH = 'Press Start, then push the robot straight by hand to the end tape. It stops by itself when the robot has been still for a few seconds.';
const TURN_HAND = 'Press Start, then turn the robot by hand, slowly, on the spot. It stops by itself once the robot has been still for a few seconds.';

const ONE = (lengthIn: number, widthIn: number, text: string): TestSpace => ({ lengthIn, widthIn, text });
const LEFT: TestVariant = { id: 'left', label: 'Left (strafe)', params: { direction: 'left' }, holonomic: true };
const FORWARD: TestVariant = { id: 'forward', label: 'Forward', params: { direction: 'forward' } };

/** Every Phase 1 test the Run step offers.  VALIDATE runs on the Confirm step. */
export const TEST_INFO: Partial<Record<DriveTestKind, TestInfo>> = {
  IMU: {
    test: 'IMU',
    what: 'Turns the robot slowly on the spot and checks which way the hub IMU reads the turn, to confirm the logo and USB directions.',
    how: POWERED,
    fullPower: false,
    variants: [{ id: 'default', label: 'Turn on the spot', params: {} }],
    space: ONE(36, 36, 'The robot turns on the spot; keep a clear circle around it.'),
  },
  DIRECTIONS: {
    test: 'DIRECTIONS',
    what: 'Spins each wheel briefly, one at a time and then in patterns, and checks which way each motor and encoder turns.',
    how: `${POWERED} The robot moves only a few inches. You can also put it on a block with the wheels off the floor.`,
    fullPower: false,
    variants: [
      { id: 'floor', label: 'On the floor', params: {} },
      { id: 'blocks', label: 'On a block (wheels off the floor)', params: { blocks: true } },
    ],
    space: ONE(36, 36, 'The robot creeps a few inches each way.'),
  },
  PUSH_FORWARD: {
    test: 'PUSH_FORWARD',
    what: 'Measures inches per encoder tick: you push the robot straight forward along a tape measure, and Kinetic compares the ticks with the distance.',
    how: `${PUSH} Push it about 48 in and measure the distance with a tape.`,
    fullPower: false,
    variants: [{ id: 'default', label: 'Push forward', params: {}, hand: true }],
    space: ONE(72, 24, 'You push the robot forward about two tiles.'),
  },
  PUSH_LATERAL: {
    test: 'PUSH_LATERAL',
    what: 'Measures the sideways inches per tick: you push the robot straight to its left.',
    how: `${PUSH} Push it about 48 in to the left.`,
    fullPower: false,
    variants: [{ id: 'default', label: 'Push left', params: {}, hand: true, holonomic: true }],
    space: ONE(24, 72, 'You push the robot to its left about two tiles.'),
  },
  SPIN_OFFSETS: {
    test: 'SPIN_OFFSETS',
    what: "Spins the robot half a turn on the spot and solves where the localizer's tracking point sits from the center (the pod offsets).",
    how: 'Turn it by hand, slowly, on the spot. Or pick Powered spin and stand back.',
    fullPower: false,
    variants: [
      { id: 'powered', label: 'Powered spin', params: {} },
      { id: 'hand', label: 'Turn by hand', params: { hand: true }, hand: true },
    ],
    space: ONE(36, 36, 'The robot turns half a turn on the spot.'),
  },
  OTOS: {
    test: 'OTOS',
    what: 'Calibrates the OTOS: the angular scalar from turns and the linear scalar from a push along a tape measure.',
    how: TURN_HAND,
    fullPower: false,
    variants: [
      { id: 'angular', label: 'Angular, turn by hand', params: { mode: 'angular', hand: true }, hand: true },
      { id: 'angularPowered', label: 'Angular, powered', params: { mode: 'angular', hand: false } },
      { id: 'linear', label: 'Linear, push by hand', params: { mode: 'linear' }, hand: true },
    ],
    space: ONE(36, 36, 'Turns happen on the spot; the linear push needs about four tiles of lane.'),
  },
  RAMP_FORWARD: {
    test: 'RAMP_FORWARD',
    what: 'Slowly raises the power while the robot drives forward, then fits the static power (kS) and the velocity gain (kV) to the speed it reaches.',
    how: POWERED,
    fullPower: false,
    variants: [{ id: 'default', label: 'Forward ramp', params: {} }],
    space: ONE(96, 24, 'The robot drives forward up to 72 in, getting faster.'),
    defaultDistanceIn: 72,
  },
  RAMP_LATERAL: {
    test: 'RAMP_LATERAL',
    what: 'Ramps the power while the robot strafes left, to measure how much slower it strafes than it drives forward.',
    how: POWERED,
    fullPower: false,
    variants: [{ id: 'default', label: 'Lateral ramp', params: {}, holonomic: true }],
    space: ONE(24, 96, 'The robot strafes left up to 72 in, getting faster.'),
    defaultDistanceIn: 72,
  },
  RAMP_ANGULAR: {
    test: 'RAMP_ANGULAR',
    what: 'Ramps the power while the robot turns on the spot; the turn rate against the wheel speed gives the track width.',
    how: POWERED,
    fullPower: false,
    variants: [{ id: 'default', label: 'Angular ramp', params: {} }],
    space: ONE(36, 36, 'The robot turns on the spot, a few turns, getting faster.'),
  },
  FF_CHECK: {
    test: 'FF_CHECK',
    what: 'Drives a speed profile with the feedforward found so far and fits the acceleration gain (kA) from what is left over.',
    how: POWERED,
    fullPower: false,
    // Four passes (out, back, out, back), then it stops by itself; without a count the robot loops until STOP.  The turn
    // (item 11 S44, Kinetic follower only): half a turn left, then right, twice, for angular kA and the moment of inertia.
    // Its circle fits an 18 in robot: the diagonal (25.5 in) plus 12 in.
    variants: [
      { id: 'default', label: 'Straight, out and back', params: { passes: 4 } },
      {
        id: FF_TURN,
        label: 'Turn on the spot (moment of inertia)',
        params: { variant: 'turn', passes: 4 },
        orderVariant: true,
        space: ONE(38, 38, "The robot turns half a turn each way on the spot, twice. Clear a circle of the robot's diagonal plus 12 in."),
      },
    ],
    space: ONE(84, 24, 'The robot drives forward and back along 64 in, twice.'),
    defaultDistanceIn: 64,
  },
  VMAX: {
    test: 'VMAX',
    what: 'Drives at full power forward and then left to measure the top speeds.',
    how: POWERED,
    fullPower: true,
    variants: [
      { id: 'both', label: 'Forward, then left', params: {}, holonomic: true },
      { id: 'forward', label: 'Forward only', params: { direction: 'forward' } },
    ],
    space: ONE(96, 96, 'The robot drives at full power: 48 in forward and 48 in left, then coasts.'),
    defaultDistanceIn: 48,
  },
  DECEL: {
    test: 'DECEL',
    what: 'Drives at full power, cuts the power, and measures how fast the robot coasts to a stop.',
    how: POWERED,
    fullPower: true,
    variants: [FORWARD, LEFT],
    space: ONE(96, 24, 'The robot reaches full speed, then coasts; it needs about 36 in plus the coast.'),
    defaultDistanceIn: 36,
  },
  HEADING_BRAKE: {
    test: 'HEADING_BRAKE',
    what: 'Spins the robot at several powers and brakes, to fit how far it turns while braking.',
    how: POWERED,
    fullPower: true,
    variants: [{ id: 'default', label: 'Spin and brake', params: {} }],
    space: ONE(36, 36, 'The robot spins on the spot at up to full power.'),
  },
  HEADING_ID: {
    test: 'HEADING_ID',
    what: "Turns the robot with a short burst and measures the heading response for Pedro's heading gain.",
    how: POWERED,
    fullPower: false,
    variants: [{ id: 'default', label: 'Heading response', params: {} }],
    space: ONE(36, 36, 'The robot turns briefly on the spot.'),
  },
  BRAKE: {
    test: 'BRAKE',
    what: 'Drives at several powers and brakes, to fit the braking distance against the speed.',
    how: POWERED,
    fullPower: false,
    variants: [FORWARD, LEFT],
    space: ONE(96, 24, 'The robot drives up to 36 in, brakes, and drives back between trials.'),
    caution: BRAKE_ROOM_HINT,
    defaultDistanceIn: 36,
  },
  TRANSLATIONAL_ID: {
    test: 'TRANSLATIONAL_ID',
    what: "Moves the robot with short bursts forward and left and measures the response for Pedro's translational gains.",
    how: POWERED,
    fullPower: false,
    variants: [{ id: 'default', label: 'Translational response', params: {}, holonomic: true }],
    space: ONE(72, 72, 'The robot moves up to 48 in forward and left.'),
    defaultDistanceIn: 48,
  },
  FEEDBACK: {
    test: 'FEEDBACK',
    what: 'Follows a straight path 64 in out and back with the feedback gains, over and over, and reports the tracking error of each pass.',
    how: POWERED,
    fullPower: false,
    variants: [
      { id: 'default', label: 'Out and back with the Kinetic follower', params: {} },
      // DriveFollowTests.TeamFeedback (item 10 S46): Road Runner's own drive follows lineToX(64) and back, with its six
      // gains (four for tank) applied live on PARAMS; refused while the wheel positions are still Road Runner's defaults.
      { id: 'rr1', label: 'Out and back with your Road Runner drive (gains apply live)', params: { follower: 'rr1' }, profiles: ['rr1'] },
    ],
    space: ONE(84, 24, 'The robot drives 64 in out and back.'),
    defaultDistanceIn: 64,
  },
  // Pedro Pathing 2.x (DriveLoopTests; DRIVE-TUNING-SPEC §3.5, §3.11).  Read-only kinds until H3: every value they
  // measure applies "deploy" and is shown, never written.
  PIDF_LOOP: {
    test: 'PIDF_LOOP',
    what: "Turns off every loop in your Pedro Pathing 2.x follower but one and measures it: the translational and heading loops hold the robot still while you push or twist it, and the drive loop drives 40 in out and back.",
    how: 'Press Start and walk to the robot during the countdown. When it starts holding, push it sideways (or twist it) and let go, a few times. It stops by itself after 45 seconds, or press X on the gamepad.',
    fullPower: false,
    variants: [
      { id: 'translational', label: 'Translational loop (hold and push)', params: { loop: 'translational' } },
      { id: 'heading', label: 'Heading loop (hold and twist)', params: { loop: 'heading' } },
      { id: 'drive', label: 'Drive loop (40 in out and back)', params: { loop: 'drive', passes: 4 } },
    ],
    space: ONE(64, 36, 'A hold loop keeps the robot on one spot while you push it; the drive loop drives 40 in out and back, twice.'),
  },
  PREDICTIVE_BRAKE: {
    test: 'PREDICTIVE_BRAKE',
    what: 'Drives forward and back at powers from full down to 0.2, brakes with a small reverse power each time, and fits the braking distance against the speed (kLinear and kQuadratic).',
    how: `${POWERED} The heading may drift while it brakes, as in Pedro's own test.`,
    fullPower: true,
    variants: [{ id: 'default', label: 'Twelve braking trials', params: {} }],
    space: ONE(120, 24, 'The robot drives forward and back at up to full power, up to 72 in each way, and brakes.'),
    defaultDistanceIn: 72,
  },
  CENTRIPETAL: {
    test: 'CENTRIPETAL',
    what: 'Your Pedro Pathing 2.x follower drives a 20 in curve forward and to the side and back, over and over, and Kinetic measures whether the robot runs wide or cuts inside the turn.',
    how: POWERED,
    fullPower: false,
    variants: [
      { id: 'left', label: 'Curve to the left', params: { side: 'left', passes: 6 } },
      { id: 'right', label: 'Curve to the right', params: { side: 'right', passes: 6 } },
    ],
    space: ONE(44, 44, 'The robot curves 20 in forward and 20 in to the side, and back, three times.'),
    defaultDistanceIn: 20,
  },
  ODOMETRY_CHECK: {
    test: 'ODOMETRY_CHECK',
    what: 'Drives short moves and turns, then rests, and checks the pose reads each move in the right direction and holds still at rest.',
    how: POWERED,
    fullPower: false,
    variants: [{ id: 'default', label: 'Odometry check', params: {} }],
    space: ONE(84, 84, 'The robot moves up to 60 in forward and left, and turns.'),
    defaultDistanceIn: 60,
  },
  LOCALIZATION: {
    test: 'LOCALIZATION',
    what: 'You drive the robot with gamepad 1 while the field view shows the pose. Press A each time the robot is back on a floor mark.',
    how: 'Press LB and RB together on gamepad 1 (or press Start and walk over), then drive. Press A each time the robot is back on a floor mark, and X when you are done. It stops by itself after 2 minutes.',
    fullPower: false,
    variants: [{ id: 'default', label: 'Drive with gamepad 1', params: {} }],
    space: ONE(96, 96, 'The robot drives wherever the driver takes it, at half power.'),
  },
  // Phase 3 (item 11 S43; DriveSetupTests.OctoQuadPods).  The lane distance is the measured push: the robot divides each
  // pod's ticks by it.  Shown, not written, until a robot run checks Pedro's OctoQuadConfig names (held, 11 §6).
  OCTOQUAD: {
    test: 'OCTOQUAD',
    what: "Finds each OctoQuad pod's direction and ticks per inch: you push the robot forward, then to its left, along a tape measure. Not yet hub-tested with an OctoQuad.",
    how: 'Press Start, push the robot straight forward the lane distance along a tape, and hold it still for a moment. Then, if the robot strafes and you did not pick Push forward only, push it the same distance to its left and hold it still. It stops by itself.',
    fullPower: false,
    variants: [
      { id: 'default', label: 'Push forward, then left', params: {}, hand: true, holonomic: true },
      { id: 'forward', label: 'Push forward only', params: { forwardOnly: true }, hand: true },
    ],
    space: ONE(72, 72, 'You push the robot forward the lane distance (two tiles by default) and, unless you push forward only, the same distance to its left.'),
    defaultDistanceIn: 48,
  },
};

/** The tests that run at full power (VMAX, DECEL, HEADING_BRAKE). */
export function isFullPower(test: DriveTestKind): boolean {
  return !!TEST_INFO[test]?.fullPower;
}

/** A test's variants for a profile: the profile's own ones when it has any, else the unrestricted ones. */
function profileVariants(info: TestInfo, profile: ProfileId | undefined): TestVariant[] {
  const own = profile ? info.variants.filter((v) => v.profiles?.includes(profile)) : [];
  return own.length ? own : info.variants.filter((v) => !v.profiles);
}

/** The profile's variants, without the order variants its test order does not list (FF_CHECK's turn off Kinetic). */
function offeredVariants(test: DriveTestKind, info: TestInfo, profile: ProfileId | undefined, drive: DriveKind): TestVariant[] {
  const listed = profile ? stepVariants({ profile, drive, localizer: null }, test).map((v) => v.id) : [];
  return profileVariants(info, profile).filter((v) => !v.orderVariant || listed.includes(v.id));
}

/**
 * The variants that apply to this drive (strafing ones need mecanum) and profile (a profile with variants of its own,
 * such as Road Runner 1.0's FEEDBACK through its own drive, gets only those; without a profile, the unrestricted ones;
 * an order variant such as FF_CHECK's turn only where the profile's order lists it).
 */
export function variantsFor(test: DriveTestKind, drive: DriveKind, profile?: ProfileId): TestVariant[] {
  const info = TEST_INFO[test];
  if (!info) return [];
  return offeredVariants(test, info, profile, drive).filter((v) => !v.holonomic || holonomicDrive(drive));
}

/** True for FF_CHECK's turn variant. */
export function isFfTurnVariant(test: DriveTestKind, variantId: string | undefined): boolean {
  return test === 'FF_CHECK' && variantId === FF_TURN;
}

/**
 * The card's block for FF_CHECK's turn, or null (a safety rule: a library without the turn variant ignores
 * params.variant and runs the 64 in linear check instead, so the app sends "turn" only when hello.features.driveFfTurn
 * says the library has it).  The turn also needs the linear kA, for the moment of inertia.
 */
export function ffTurnBlocked(i: { libraryHasTurn: boolean; kALinear: number | undefined }): string | null {
  if (!i.libraryHasTurn) return FF_TURN_TOO_OLD;
  if (!(typeof i.kALinear === 'number' && i.kALinear > 0)) return 'Needs kA from the straight feedforward check first.';
  return null;
}

/** Why the turn check cannot start on the robot's library, and what fixes it. */
export const FF_TURN_TOO_OLD =
  "The robot's Kinetic library is too old for the turn check. Update Kinetic in the robot code (Code & Deploy), then build and deploy.";

/**
 * The variants a test needs before its result counts (Pedro Pathing 3 on mecanum needs DECEL and BRAKE both forward
 * and left, and Pedro Pathing 2.x DECEL for its forward and lateral zero-power accelerations; every other test needs
 * any one).
 */
export function requiredVariants(test: DriveTestKind, profile: ProfileId, drive: DriveKind): string[] {
  if (profile === 'pedro3' && holonomicDrive(drive) && (test === 'DECEL' || test === 'BRAKE')) return ['forward', 'left'];
  if (profile === 'pedro2' && holonomicDrive(drive) && test === 'DECEL') return ['forward', 'left'];
  return [];
}

/** Road Runner 1.0's path gains as DriveFollowTests.TeamFeedback names them (FollowerBridge.RrGains, DRIVE §3.8). */
export const RR_FEEDBACK_GAINS: Record<DriveKind, readonly string[]> = {
  mecanum: ['axialGain', 'lateralGain', 'headingGain', 'axialVelGain', 'lateralVelGain', 'headingVelGain'],
  xdrive: ['axialGain', 'lateralGain', 'headingGain', 'axialVelGain', 'lateralVelGain', 'headingVelGain'],
  tank: ['ramseteZeta', 'ramseteBBar', 'turnGain', 'turnVelGain'],
};

/** Why TeamFeedback refuses a gain value (FollowerBridge.RrGains.problem), or null. */
export function rrGainProblem(name: string, v: number): string | null {
  if (!Number.isFinite(v)) return `${name} must be a finite number.`;
  if (name === 'ramseteZeta') return v > 0 && v < 1 ? null : 'ramseteZeta must be between 0 and 1.';
  if (name === 'ramseteBBar') return v > 0 ? null : 'ramseteBBar must be above 0.';
  return v >= 0 ? null : `${name} must be 0 or more.`;
}

/**
 * The extra FEEDBACK params for a profile whose step runs through the team's own drive (order.ts OrderStep.follower):
 * Road Runner 1.0 gets follower "rr1" and, from the gains the student typed, the ones TeamFeedback takes for this drive
 * (set at the start; a value it would refuse is left out, so the drive keeps its own).  Other profiles: {}.
 */
export function feedbackParams(profile: ProfileId, drive: DriveKind, typedGains: Record<string, number> = {}): Record<string, unknown> {
  if (profile !== 'rr1') return {};
  const gains: Record<string, number> = {};
  for (const name of RR_FEEDBACK_GAINS[drive]) {
    const v = typedGains[name];
    if (typeof v === 'number' && rrGainProblem(name, v) == null) gains[name] = v;
  }
  return Object.keys(gains).length ? { follower: 'rr1', gains } : { follower: 'rr1' };
}

/** Tiles (24 in) that cover a length, at least one. */
export function tilesFor(inches: number): number {
  return Math.max(1, Math.ceil(inches / 24));
}

/** Which way the robot travels in its space: forward (up the lane), left, both ways, or on the spot. */
export type SpaceTravel = 'forward' | 'left' | 'both';

/** The clear area a test needs (front to back by side to side, in inches) and which way the robot travels in it. */
export function spaceArea(test: DriveTestKind, variantId: string, distanceIn?: number): { lengthIn: number; widthIn: number; travel: SpaceTravel } | null {
  const info = TEST_INFO[test];
  if (!info) return null;
  const v = info.variants.find((x) => x.id === variantId);
  let { lengthIn, widthIn } = v?.space ?? info.space;
  // A variant with a space of its own (the turn's circle) ignores the lane distance.
  if (v?.space) return { lengthIn, widthIn, travel: 'both' };
  const lateral = test === 'RAMP_LATERAL' || test === 'PUSH_LATERAL';
  // A square space moves both ways (VMAX forward then left, the translational and odometry checks) or turns on the spot.
  const both = lengthIn === widthIn && v?.params.direction !== 'forward';
  // A larger lane distance grows the lane in the direction of travel.  The space is written for the default variant
  // (forward, or left for the lateral tests); a left variant turns it below, so its extra goes along the length first.
  if (distanceIn && info.defaultDistanceIn && distanceIn > info.defaultDistanceIn) {
    const extra = distanceIn - info.defaultDistanceIn;
    if (both) {
      lengthIn += extra;
      widthIn += extra;
    } else if (lateral) widthIn += extra;
    else lengthIn += extra;
  }
  const left = v?.params.direction === 'left' && test !== 'VMAX';
  if (left) [lengthIn, widthIn] = [widthIn, lengthIn];
  return { lengthIn, widthIn, travel: both ? 'both' : left || lateral ? 'left' : 'forward' };
}

/** The Space card's lines for an area: tiles and inches, what moves, and who stays out. */
export function spaceLines(lengthIn: number, widthIn: number, what: string): string[] {
  const area = `${tilesFor(lengthIn)} by ${tilesFor(widthIn)} tiles (${lengthIn} by ${widthIn} in), front to back by side to side`;
  return [`Clear ${area}.`, what, 'Keep people, bags, and cables out of that area. STOP or Esc stops the robot.'];
}

/** The Space card's words: the area in tiles and inches, and what moves. */
export function spaceText(test: DriveTestKind, variantId: string, distanceIn?: number): { title: string; lines: string[] } {
  const info = TEST_INFO[test];
  const area = spaceArea(test, variantId, distanceIn);
  if (!info || !area) return { title: 'Space', lines: [] };
  const v = info.variants.find((x) => x.id === variantId);
  const lines = spaceLines(area.lengthIn, area.widthIn, (v?.space ?? info.space).text);
  if (info.caution) lines.push(info.caution);
  return { title: `Space for ${testName(test)}`, lines };
}

function testName(test: DriveTestKind): string {
  return TEST_LABELS[test] ?? test;
}

// ------------------------------------------------------------------------------------------------ the command

/** What the student set on the test card. */
export interface TestOptions {
  variant?: string;
  /** The profile: picks its own variant when `variant` is not one of them (FEEDBACK through Road Runner's drive). */
  profile?: ProfileId;
  /** Lane distance in inches (absent: the robot's default). */
  distanceIn?: number;
  /** Power cap, 0 to 1 (absent: the robot's default). */
  powerCap?: number;
  /** Trials (DECEL, HEADING_BRAKE). */
  trials?: number;
  /** The solo time budget, seconds (soloPlan.ts: only the five budgeted tests; absent: the robot's own cap). */
  timeoutS?: number;
  /** Seconds still before a hand test ends (soloPlan.ts: hand tests; absent: the robot's 1.5 s). */
  stillS?: number;
  /** The drive (an order variant such as FF_CHECK's turn is offered per profile and drive). */
  drive?: DriveKind;
}

/** Values the spec needs from earlier results (canonical units: inches, volts). */
export interface SpecKnowns {
  'kS.V'?: number;
  'kV.Vin'?: number;
  'kA.Vin2'?: number;
  /** Angular kA at the wheel surface from an earlier turn check (V per in/s²). */
  'kAAngular.Vin2'?: number;
  headingBrakeA?: number;
  headingBrakeB?: number;
  headingKP?: number;
}

/** The params for one test: the base params (setupModel.baseParams) plus the variant and the student's settings. */
export function testParams(
  test: DriveTestKind,
  base: Record<string, unknown>,
  opts: TestOptions = {},
  knowns: SpecKnowns = {},
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const info = TEST_INFO[test];
  const offered = info ? (opts.profile ? offeredVariants(test, info, opts.profile, opts.drive ?? 'mecanum') : info.variants.filter((v) => !v.orderVariant)) : [];
  const variant = offered.find((v) => v.id === opts.variant) ?? offered[0] ?? info?.variants[0];
  const p: Record<string, unknown> = { ...base, ...(variant?.params ?? {}), ...extra };
  const limits: Record<string, number> = {};
  if (opts.powerCap != null && Number.isFinite(opts.powerCap) && opts.powerCap > 0 && opts.powerCap <= 1) limits.powerCap = opts.powerCap;
  if (opts.timeoutS != null && Number.isFinite(opts.timeoutS) && opts.timeoutS > 0 && opts.timeoutS <= 600) limits.timeoutS = opts.timeoutS;
  if (Object.keys(limits).length) p.limits = limits;
  if (opts.stillS != null && Number.isFinite(opts.stillS) && opts.stillS > 0) p.stillS = opts.stillS;
  if (opts.distanceIn != null && Number.isFinite(opts.distanceIn) && opts.distanceIn > 0) p.distanceIn = opts.distanceIn;
  if (opts.trials != null && Number.isInteger(opts.trials) && opts.trials > 0) p.trials = opts.trials;
  const fin = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
  if (test === 'FF_CHECK' && fin(knowns['kV.Vin']) && fin(knowns['kS.V'])) {
    // The turn starts from the angular kA of an earlier turn, else the linear kA (closer than 0, so the robot tracks the
    // profile and the fit is not pulled low by the lag); the linear check fits kA from 0, as RR's tuner does.
    const turnKa = fin(knowns['kAAngular.Vin2']) ? knowns['kAAngular.Vin2'] : fin(knowns['kA.Vin2']) ? knowns['kA.Vin2'] : 0;
    p.feedforward = { kV: knowns['kV.Vin'], kA: p.variant === 'turn' ? turnKa : 0, kStatic: knowns['kS.V'], units: 'volts' };
  }
  if (test === 'BRAKE') {
    if (fin(knowns.headingKP)) p.headingKP = knowns.headingKP;
    if (fin(knowns.headingBrakeA) && fin(knowns.headingBrakeB)) p.headingBrake = { a: knowns.headingBrakeA, b: knowns.headingBrakeB };
  }
  return p;
}

/** What the Run tests card starts a test with (RunStep's TestCard). */
export interface RunCardInput {
  test: DriveTestKind;
  /** The order step's follower (order.ts OrderStep.follower): the step runs through the team's own drive. */
  follower?: 'rr1';
  profile: ProfileId;
  drive: DriveKind;
  base: Record<string, unknown>;
  opts?: Omit<TestOptions, 'profile'>;
  knowns?: SpecKnowns;
  /** The gains the student typed on the card, by name (targetKey). */
  typedGains?: Record<string, number>;
  extra?: Record<string, unknown>;
}

/**
 * The params the Run tests card starts a test with: testParams with the profile (so a profile with variants of its own
 * gets them), plus feedbackParams when the step runs through the team's own drive (Road Runner 1.0's FEEDBACK goes to
 * DriveFollowTests.TeamFeedback with follower "rr1" and the typed gains it takes, never to the Kinetic follower).
 */
export function runCardParams(i: RunCardInput): Record<string, unknown> {
  const team = i.test === 'FEEDBACK' && i.follower ? feedbackParams(i.profile, i.drive, i.typedGains) : {};
  return testParams(i.test, i.base, { ...(i.opts ?? {}), profile: i.profile, drive: i.drive }, i.knowns, { ...(i.extra ?? {}), ...team });
}

/** The typed gains TeamFeedback would refuse, one sentence each (they are left out, so the drive keeps its own). */
export function rrGainProblems(drive: DriveKind, typedGains: Record<string, number>): string[] {
  const out: string[] = [];
  for (const name of RR_FEEDBACK_GAINS[drive]) {
    const v = typedGains[name];
    const problem = typeof v === 'number' ? rrGainProblem(name, v) : null;
    if (problem) out.push(problem);
  }
  return out;
}

/** True when the test moves the robot under power (hold-to-run). */
export function isPowered(test: DriveTestKind, variantId?: string): boolean {
  const info = TEST_INFO[test];
  if (!info) return true;
  const v = info.variants.find((x) => x.id === variantId) ?? info.variants[0];
  return !v?.hand;
}

/**
 * The validation paths' words and space (Confirm step; DRIVE-TUNING-SPEC §3.7).  Sizes are the robot's defaults
 * (DriveFollowTests.Validate, FollowerBridge.defaultSize): Line 48 in, Curve and Interpolation d = 48 in, Circle radius
 * 10 in, Triangle d = 24 in, RR spline to (30, 30) and (0, 60); the space adds room for the robot itself.
 */
export const VALIDATION_WORDS: Record<ValidationRun, { what: string; space: TestSpace }> = {
  Line: { what: 'Drives 48 in forward and back.', space: ONE(72, 24, 'The robot drives 48 in forward and back.') },
  Strafe: { what: 'Strafes 48 in left and back.', space: ONE(24, 72, 'The robot strafes 48 in left and back.') },
  Square: { what: 'Drives a 24 in square.', space: ONE(48, 48, 'The robot drives a 24 in square, forward then left.') },
  Turn: { what: 'Turns a quarter, a half, and a whole turn on the spot, and back each time.', space: ONE(36, 36, 'The robot turns on the spot.') },
  Curve: { what: 'Curves 48 in forward and 48 in to the left, facing along the curve, and back.', space: ONE(72, 72, 'The robot curves 48 in forward and 48 in to the left, and back.') },
  Interpolation: {
    what: 'Drives the same curve facing backward on the way out; on the way back it turns along the curve, then holds its heading.',
    space: ONE(72, 72, 'The robot curves 48 in forward and 48 in to the left, and back, turning as it goes.'),
  },
  Hold: { what: 'Holds its place while you push the robot and let go, for 10 s.', space: ONE(36, 36, 'The robot stays on one spot; you push it a few inches and let go.') },
  Circle: { what: 'Drives a circle 20 in across, facing its center.', space: ONE(48, 48, 'The robot drives a circle 20 in across, ahead of where it starts.') },
  Triangle: { what: 'Drives a triangle through three poses, up to 24 in forward and 24 in to each side, and back to the start.', space: ONE(48, 72, 'The robot drives up to 24 in forward and 24 in to each side.') },
  'RR spline': {
    what: 'Drives a spline 30 in forward and 30 in to the left, then on to 60 in to the left, ending facing backward.',
    space: ONE(48, 84, 'The robot drives up to 30 in forward and 60 in to the left.'),
  },
};
