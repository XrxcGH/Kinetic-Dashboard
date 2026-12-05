// Drive Tuning test plan (item 7 plan S11c; DRIVE-TUNING-SPEC §3.5, §5.5, §9 "Space"): what each test does in words,
// how the student runs it (hold-to-run for powered tests; push or turn by hand for the others), the space it needs on
// 24 in tiles, its variants (forward or left, powered or by hand), and the TestStartCmd it sends.  The robot applies its
// own per-test defaults (power cap, lane distance, time cap) when a field is absent, so only the fields the student set
// are sent.
//
// Works for any team and any drive library.  Pure module (node tests import it): `import type` only from @shared;
// runtime imports use .ts suffixes.
import type { DriveTestKind } from '@shared/protocol';
import type { DriveKind, ProfileId } from '../../tuning/drive/targetMap.ts';
import { TEST_LABELS, type ValidationRun } from '../../tuning/drive/order.ts';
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

const POWERED = 'Hold the run button (or Enter) while the robot moves; letting go stops it.';
const PUSH = 'Press Start, then push the robot straight by hand. It stops by itself when the robot has been still for a moment.';
const TURN_HAND = 'Press Start, then turn the robot by hand, slowly, on the spot. It stops by itself once the robot is still.';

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
    how: `${POWERED} Or turn it by hand, slowly, if you prefer.`,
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
    // Four passes (out, back, out, back), then it stops by itself; without a count the robot loops until STOP.
    variants: [{ id: 'default', label: 'Feedforward check', params: { passes: 4 } }],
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
    what: 'Follows a straight path out and back with the Kinetic follower and the gains below, and reports the tracking error of each pass.',
    how: POWERED,
    fullPower: false,
    variants: [{ id: 'default', label: 'Out and back', params: {} }],
    space: ONE(84, 24, 'The robot drives 64 in out and back.'),
    defaultDistanceIn: 64,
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
    how: 'Hold the run button while a teammate drives with gamepad 1; press STOP when you are done.',
    fullPower: false,
    variants: [{ id: 'default', label: 'Drive with gamepad 1', params: {} }],
    space: ONE(96, 96, 'The robot drives wherever the driver takes it, at half power.'),
  },
};

/** The tests that run at full power (VMAX, DECEL, HEADING_BRAKE). */
export function isFullPower(test: DriveTestKind): boolean {
  return !!TEST_INFO[test]?.fullPower;
}

/** The variants that apply to this drive (strafing ones need mecanum). */
export function variantsFor(test: DriveTestKind, drive: DriveKind): TestVariant[] {
  const info = TEST_INFO[test];
  if (!info) return [];
  return info.variants.filter((v) => !v.holonomic || drive === 'mecanum');
}

/**
 * The variants a test needs before its result counts (Pedro Pathing 3 on mecanum needs DECEL and BRAKE both forward
 * and left; every other test needs any one).
 */
export function requiredVariants(test: DriveTestKind, profile: ProfileId, drive: DriveKind): string[] {
  if (profile === 'pedro3' && drive === 'mecanum' && (test === 'DECEL' || test === 'BRAKE')) return ['forward', 'left'];
  return [];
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
  let { lengthIn, widthIn } = info.space;
  const v = info.variants.find((x) => x.id === variantId);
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
  return [`Clear ${area}.`, what, 'Keep people, bags, and cables out of that area, and keep a hand near STOP or Esc.'];
}

/** The Space card's words: the area in tiles and inches, and what moves. */
export function spaceText(test: DriveTestKind, variantId: string, distanceIn?: number): { title: string; lines: string[] } {
  const info = TEST_INFO[test];
  const area = spaceArea(test, variantId, distanceIn);
  if (!info || !area) return { title: 'Space', lines: [] };
  const lines = spaceLines(area.lengthIn, area.widthIn, info.space.text);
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
  /** Lane distance in inches (absent: the robot's default). */
  distanceIn?: number;
  /** Power cap, 0 to 1 (absent: the robot's default). */
  powerCap?: number;
  /** Trials (DECEL, HEADING_BRAKE). */
  trials?: number;
}

/** Values the spec needs from earlier results (canonical units: inches, volts). */
export interface SpecKnowns {
  'kS.V'?: number;
  'kV.Vin'?: number;
  'kA.Vin2'?: number;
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
  const variant = info?.variants.find((v) => v.id === opts.variant) ?? info?.variants[0];
  const p: Record<string, unknown> = { ...base, ...(variant?.params ?? {}), ...extra };
  const limits: Record<string, number> = {};
  if (opts.powerCap != null && Number.isFinite(opts.powerCap) && opts.powerCap > 0 && opts.powerCap <= 1) limits.powerCap = opts.powerCap;
  if (Object.keys(limits).length) p.limits = limits;
  if (opts.distanceIn != null && Number.isFinite(opts.distanceIn) && opts.distanceIn > 0) p.distanceIn = opts.distanceIn;
  if (opts.trials != null && Number.isInteger(opts.trials) && opts.trials > 0) p.trials = opts.trials;
  const fin = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
  if (test === 'FF_CHECK' && fin(knowns['kV.Vin']) && fin(knowns['kS.V'])) {
    p.feedforward = { kV: knowns['kV.Vin'], kA: 0, kStatic: knowns['kS.V'], units: 'volts' };
  }
  if (test === 'BRAKE') {
    if (fin(knowns.headingKP)) p.headingKP = knowns.headingKP;
    if (fin(knowns.headingBrakeA) && fin(knowns.headingBrakeB)) p.headingBrake = { a: knowns.headingBrakeA, b: knowns.headingBrakeB };
  }
  return p;
}

/** True when the test moves the robot under power (hold-to-run). */
export function isPowered(test: DriveTestKind, variantId?: string): boolean {
  const info = TEST_INFO[test];
  if (!info) return true;
  const v = info.variants.find((x) => x.id === variantId) ?? info.variants[0];
  return !v?.hand;
}

/** The validation runs' words (Confirm step). */
export const VALIDATION_WORDS: Record<ValidationRun, { what: string; space: TestSpace }> = {
  Line: { what: 'Drives 48 in forward and back with the Kinetic follower.', space: ONE(72, 24, 'The robot drives 48 in forward and back.') },
  Strafe: { what: 'Strafes 48 in left and back.', space: ONE(24, 72, 'The robot strafes 48 in left and back.') },
  Square: { what: 'Drives a 24 in square.', space: ONE(48, 48, 'The robot drives a 24 in square, forward then left.') },
  Turn: { what: 'Turns a quarter, a half, and a whole turn on the spot, and back each time.', space: ONE(36, 36, 'The robot turns on the spot.') },
};
