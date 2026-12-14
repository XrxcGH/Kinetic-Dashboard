// Drive Tuning for one person (SOLO-TESTING-SPEC §2.2, §2.5, §2.6, §4.1, §4.2): every table the Run tests and Confirm
// cards need to start a test from one click.  Each test has exactly one start kind (the person never picks one): Hand
// for every variant the person moves by hand, Walk-up for the tests whose hands go on a powered robot (the Pedro
// Pathing 2.x hold loops, Localization, and Confirm's Hold), and Stand-back for every other powered test.
//
// Limits (§2.5): a solo time budget (`limits.timeoutS`) goes only to FEEDBACK, PIDF_LOOP, CENTRIPETAL, FF_CHECK, and
// LOCALIZATION; every other test omits the key, so the robot's own default or its computed, run-specific cap applies
// (sending any value would replace a shorter computed cap).  The 0.5 power limit goes only to the PIDF hold loops, and
// "Run without the 0.5 limit" lifts it for one laptop start only.  Hand tests get `params.stillS` 4 s so a re-grip or a
// glance at the tape does not end the push (1.5 s, the robot's default, when someone watches the laptop).  Everything
// enters through TestOptions (testPlan.ts), never as a default inside testParams or runCardParams.
//
// Works for any team and any drive library.  Pure module (node tests import it): `import type` only from @shared and
// React-free code; runtime imports use .ts suffixes.
import type { DriveTestKind } from '@shared/protocol';
import type { StartKind } from '../../tuning/runModel.ts';
import type { FrozenPoseOptions } from '../../tuning/frozenPose.ts';
import type { ValidationRun } from '../../tuning/drive/order.ts';
import { STOP_REASON_CLICK, STOP_REASON_GAMEPAD, STOP_REASON_KEY } from '../../tuning/runModel.ts';
import { STOP_REASON_BUTTON, STOP_REASON_ESC, STOP_REASON_RELEASED } from '../../robot/testSessionCore.ts';
import { POWERED, TEST_INFO, type TestOptions } from './testPlan.ts';

/** A test name, including kinds another train adds (OCTOQUAD on item/tpl). */
type TestName = DriveTestKind | (string & {});

// ------------------------------------------------------------------------------------------------ kinds

/** Variants whose hands go on a powered robot (§2.2): the Pedro Pathing 2.x hold loops. */
const WALK_UP_VARIANTS: Readonly<Record<string, readonly string[]>> = {
  PIDF_LOOP: ['translational', 'heading'],
};
/** Tests that are Walk-up in every variant (the person drives with gamepad 1). */
const WALK_UP_TESTS: ReadonlySet<string> = new Set(['LOCALIZATION']);

/** The variant a test uses: the given one when it exists, else the first (the robot's own default order). */
function variantOf(test: TestName, variantId?: string): { id: string; hand: boolean } | null {
  const info = TEST_INFO[test as DriveTestKind];
  if (!info) return null;
  const v = info.variants.find((x) => x.id === variantId) ?? info.variants[0];
  return v ? { id: v.id, hand: !!v.hand } : null;
}

/**
 * The start kind of a Run tests card (§2.2): Hand for a variant the person moves by hand, Walk-up for the hold loops
 * and Localization, Stand-back for every other powered test.  A test this table does not know (a kind added later)
 * follows its variant: by hand gives Hand, otherwise Stand-back.
 */
export function soloKind(test: TestName, variantId?: string): StartKind {
  const v = variantOf(test, variantId);
  if (!v) return 'stand';
  if (v.hand) return 'hand';
  if (WALK_UP_TESTS.has(test)) return 'walk';
  if (WALK_UP_VARIANTS[test]?.includes(v.id)) return 'walk';
  return 'stand';
}

/** The start kind of a Confirm run (§4.2): Hold is Walk-up (the person pushes it), every route is Stand-back. */
export function confirmKind(run: ValidationRun | string): StartKind {
  return run === 'Hold' ? 'walk' : 'stand';
}

/** The variant a card opens on when the person has not picked one (§4.1.3): SPIN_OFFSETS opens on "Turn by hand". */
export function soloDefaultVariant(test: TestName): string | undefined {
  return test === 'SPIN_OFFSETS' ? 'hand' : undefined;
}

/** The variant a card opens on among the ones offered: the solo default when offered, else the first. */
export function initialVariant(test: TestName, offered: readonly { id: string }[]): string {
  const d = soloDefaultVariant(test);
  if (d && offered.some((v) => v.id === d)) return d;
  return offered[0]?.id ?? 'default';
}

// ------------------------------------------------------------------------------------------------ limits (§2.5)

/** The solo time budgets, in seconds; only these five tests get `limits.timeoutS`. */
export const SOLO_BUDGET_S: Readonly<Partial<Record<DriveTestKind, number>>> = Object.freeze({
  FEEDBACK: 45,
  PIDF_LOOP: 45,
  CENTRIPETAL: 60,
  FF_CHECK: 60,
  LOCALIZATION: 120,
});

/** The time budget the robot is sent for this test, or undefined to send none (the robot's own cap applies). */
export function soloBudgetS(test: TestName): number | undefined {
  return SOLO_BUDGET_S[test as DriveTestKind];
}

/**
 * The robot's own time cap where the app knows it (shown on the run view's progress bar only; never sent).  The ramps
 * and the routes compute theirs from the run, so the bar shows the elapsed time alone there.
 */
const ROBOT_CAP_S: Readonly<Partial<Record<string, number>>> = Object.freeze({
  PREDICTIVE_BRAKE: 90,
  VMAX: 20,
  DECEL: 30,
  BRAKE: 90,
  HEADING_BRAKE: 80,
  HEADING_ID: 6,
  TRANSLATIONAL_ID: 10,
  IMU: 8,
  DIRECTIONS: 20,
  ODOMETRY_CHECK: 20,
  PUSH_FORWARD: 60,
  PUSH_LATERAL: 60,
});

/** Confirm Hold's computed cap: holdS 10 + settle 1 + pause 0.5 + 5 (DriveFollowTests.TeamValidate). */
export const CONFIRM_HOLD_CAP_S = 16.5;

/** The cap the run view's progress bar shows: the budget when one is sent, else what the robot uses when known. */
export function displayCapS(test: TestName, variantId?: string, requireHold = false): number | undefined {
  const budget = requireHold ? undefined : soloBudgetS(test);
  if (budget != null) return budget;
  if (test === 'SPIN_OFFSETS') return variantOf(test, variantId)?.hand ? 60 : 10;
  if (test === 'OTOS') return variantOf(test, variantId)?.hand || variantId === 'linear' ? 120 : 60;
  if (test === 'LOCALIZATION') return 300;
  if (test === 'FEEDBACK' || test === 'PIDF_LOOP' || test === 'CENTRIPETAL' || test === 'FF_CHECK') return 120;
  return ROBOT_CAP_S[test];
}

/** The cap the run view shows for a Confirm run: Hold's computed 16.5 s; a route computes its own (elapsed only). */
export function confirmCapS(run: ValidationRun | string): number | undefined {
  return run === 'Hold' ? CONFIRM_HOLD_CAP_S : undefined;
}

/** The walk-up power limit (D5). */
export const WALK_UP_CAP = 0.5;

/** Whether this test runs under the walk-up power limit in click mode: the PIDF hold loops only. */
export function hasWalkUpCap(test: TestName, variantId?: string): boolean {
  const v = variantOf(test, variantId);
  return !!v && !!WALK_UP_VARIANTS[test]?.includes(v.id);
}

/** The robot's refusal when a follower cannot hold a cap below 1 (DriveLoopTests: no setMaxPower). */
export function isCapRefusal(message: string | null | undefined): boolean {
  return !!message && /power cap below 1/i.test(message);
}

/** Hand tests that end after the robot has been still (DriveSetupTests reads `stillS`). */
export const HAND_STILL_S = 4;
/** The robot's own still time (sent as nothing: the robot uses it when the key is absent). */
export const ROBOT_STILL_S = 1.5;

/** Whether the test reads `params.stillS` (pushes, the spins and OTOS by hand, and OCTOQUAD). */
export function readsStillS(test: TestName, variantId?: string): boolean {
  if (test === 'OCTOQUAD') return true;
  const v = variantOf(test, variantId);
  if (!v?.hand) return false;
  return test === 'PUSH_FORWARD' || test === 'PUSH_LATERAL' || test === 'SPIN_OFFSETS' || test === 'OTOS';
}

export interface SoloOptionsInput {
  test: TestName;
  variant?: string;
  /** "Require holding the button": today's hold path, so no solo budget and no walk-up limit. */
  requireHold: boolean;
  /** "Someone is at the laptop": hand tests keep the robot's 1.5 s. */
  someoneAtLaptop: boolean;
  /** The power cap the person typed under More, when valid (0 to 1). */
  typedCap?: number;
  /** "Run without the 0.5 limit" for this one laptop start. */
  withoutLimit?: boolean;
}

/**
 * The solo fields of a Run tests card's TestOptions (they go to testParams through runCardParams): the time budget for
 * the five budgeted tests, the walk-up power limit (or 1 for one run without it), the typed power cap otherwise, and
 * `stillS` for hand tests.  Absent fields add nothing to the command.
 */
export function soloOptions(i: SoloOptionsInput): Pick<TestOptions, 'timeoutS' | 'stillS' | 'powerCap'> {
  const out: Pick<TestOptions, 'timeoutS' | 'stillS' | 'powerCap'> = {};
  const click = !i.requireHold;
  const budget = click ? soloBudgetS(i.test) : undefined;
  if (budget != null) out.timeoutS = budget;
  const typed = typeof i.typedCap === 'number' && Number.isFinite(i.typedCap) && i.typedCap > 0 && i.typedCap <= 1 ? i.typedCap : undefined;
  if (click && hasWalkUpCap(i.test, i.variant)) out.powerCap = i.withoutLimit ? 1 : Math.min(typed ?? 1, WALK_UP_CAP);
  else if (typed != null) out.powerCap = typed;
  if (readsStillS(i.test, i.variant) && !i.someoneAtLaptop) out.stillS = HAND_STILL_S;
  return out;
}

// ------------------------------------------------------------------------------------------------ pushes (§2.6)

/** The lane a push covers (the "Push it about 48 in" of the card), in inches; null for tests that are not pushes. */
export const PUSH_LANE_IN = 48;
export function pushLaneIn(test: TestName): number | null {
  return test === 'PUSH_FORWARD' || test === 'PUSH_LATERAL' ? PUSH_LANE_IN : null;
}

/** Tests whose result card asks "Pushed to (in)" (the tape-measure distance the analysis uses). */
export function usesTape(test: TestName, variantId?: string): boolean {
  return test === 'PUSH_FORWARD' || test === 'PUSH_LATERAL' || (test === 'OTOS' && variantId === 'linear');
}

/** The tape field's first value: the push lane for the pushes; empty for OTOS linear (no lane to assume). */
export function tapePrefill(test: TestName): string {
  const lane = pushLaneIn(test);
  return lane == null ? '' : String(lane);
}

/** A push that moved less than this share of the lane is a short push. */
export const SHORT_PUSH_SHARE = 0.6;

export function isShortPush(movedIn: number | null | undefined, laneIn: number | null | undefined): boolean {
  if (movedIn == null || laneIn == null || !Number.isFinite(movedIn) || !Number.isFinite(laneIn) || laneIn <= 0) return false;
  return Math.abs(movedIn) < SHORT_PUSH_SHARE * laneIn;
}

const oneDecimal = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const wholeOrOne = (n: number) => (Number.isInteger(Math.round(n * 10) / 10) ? String(Math.round(n)) : oneDecimal(n));

/** "Pushed 41.8 in of 48" (the run view's key number). */
export function pushedText(movedIn: number, laneIn: number): string {
  return `Pushed ${oneDecimal(Math.abs(movedIn))} in of ${wholeOrOne(laneIn)}`;
}

/** "Short push: the robot moved 24 in of 48. Push again." */
export function shortPushText(movedIn: number, laneIn: number): string {
  return `Short push: the robot moved ${wholeOrOne(Math.abs(movedIn))} in of ${wholeOrOne(laneIn)}. Push again.`;
}

/** How far the robot moved in the samples, from the first pose to the last (x and y columns), or null. */
export function movedFromSamples(columns: readonly string[] | null, rows: readonly (readonly number[])[]): number | null {
  if (!columns) return null;
  const xi = columns.indexOf('x');
  const yi = columns.indexOf('y');
  if (xi < 0 || yi < 0) return null;
  let first: readonly number[] | null = null;
  let last: readonly number[] | null = null;
  for (const r of rows) {
    if (!Number.isFinite(r[xi]) || !Number.isFinite(r[yi])) continue;
    if (!first) first = r;
    last = r;
  }
  if (!first || !last) return null;
  return Math.hypot(last[xi] - first[xi], last[yi] - first[yi]);
}

/** The distance a push run moved: the robot's own distance when it sent one, else the samples' pose. */
export function pushMovedIn(values: Record<string, unknown>, columns: readonly string[] | null, rows: readonly (readonly number[])[]): number | null {
  const d = values.distanceIn;
  if (typeof d === 'number' && Number.isFinite(d)) return Math.abs(d);
  return movedFromSamples(columns, rows);
}

// ------------------------------------------------------------------------------------------------ the run view

/** The one instruction line of the run view for a Run tests card. */
export function soloInstruction(test: TestName, variantId?: string): string {
  const kind = soloKind(test, variantId);
  if (kind === 'hand') {
    if (test === 'PUSH_FORWARD') return 'Push the robot straight forward to the end tape.';
    if (test === 'PUSH_LATERAL') return 'Push the robot straight to its left to the end tape.';
    if (test === 'OTOS' && variantId === 'linear') return 'Push the robot straight along the tape.';
    return 'Turn the robot slowly by hand, on the spot.';
  }
  if (test === 'LOCALIZATION') return 'Walk to the robot. Drive it with gamepad 1 when it starts.';
  if (kind === 'walk') return 'Walk to the robot. Push it when it starts holding.';
  return 'Stand back.';
}

/** The how line for a live-edit run (a band view: other keys and clicks stay free for the gain fields). */
export const LIVE_EDIT_HOW = 'Press Start and stand back. It starts after a short countdown. Esc, STOP, or gamepad X stops it, and you can change the gains while it runs.';
/** The how line for a powered test on the hold path ("Require holding the button"). */
export const HOLD_HOW = 'Hold the run button (or Enter) while the robot moves; letting go stops it.';

/**
 * The card's "how" line for the way this run starts: the test's own line in click mode; for a live-edit run, the band
 * view's stops (Esc, STOP, gamepad X; not any key or a click); on the hold path, the hold-to-run words with no solo
 * budget or gamepad chord (neither applies there).  Hand tests read the same in both modes.
 */
export function soloHow(test: TestName, variantId: string | undefined, o: { liveEdit: boolean; holdPath: boolean }): string {
  const info = TEST_INFO[test as DriveTestKind];
  if (!info) return '';
  if (soloKind(test, variantId) === 'hand') return info.how;
  // A powered variant of a test whose line is about turning by hand (SPIN_OFFSETS, OTOS) reads as any powered test.
  const own = info.how.startsWith(POWERED) || test === 'PIDF_LOOP' || test === 'LOCALIZATION';
  if (o.holdPath) {
    if (test === 'PIDF_LOOP') return `${HOLD_HOW} For a hold loop, push the robot sideways (or twist it) and let go, a few times, then let go of the run button.`;
    if (test === 'LOCALIZATION') return 'Hold the run button while someone drives with gamepad 1. Press A each time the robot is back on a floor mark, and let go when you are done.';
    return own ? `${HOLD_HOW}${info.how.slice(POWERED.length)}` : HOLD_HOW;
  }
  if (o.liveEdit) return LIVE_EDIT_HOW;
  return own ? info.how : POWERED;
}

/** The run view's line for a Confirm run. */
export function confirmInstruction(run: ValidationRun | string): string {
  return run === 'Hold' ? 'Walk to the robot. Push it when it starts holding.' : 'Stand back.';
}

/** Tests whose robot procedure needs a pose (DriveTests.needsPose: not IMU, DIRECTIONS, or RAMP_ANGULAR). */
export function needsPose(test: TestName): boolean {
  return test !== 'IMU' && test !== 'DIRECTIONS' && test !== 'RAMP_ANGULAR';
}

/**
 * The frozen-position watchdog options for a powered drive run (§2.5): DIRECTIONS is exempt (it barely moves, or its
 * wheels are off the floor); the ramps arm the power rule only after the robot first moves; the encoder rule uses the
 * inches per tick when the pushes already measured it.  Hand tests are not powered, so they need none.
 */
export function soloWatch(test: TestName, inPerTick?: number | null, localizer?: string | null): FrozenPoseOptions {
  if (test === 'DIRECTIONS') return { exempt: true };
  const ramp = test === 'RAMP_FORWARD' || test === 'RAMP_LATERAL' || test === 'RAMP_ANGULAR';
  const w: FrozenPoseOptions = { needsPose: needsPose(test), armAfterMotion: ramp };
  // The encoder rule reads the drive-wheel columns, so it needs inches per drive-wheel tick: with any other localizer
  // the measured value is per pod tick (analyze.ts), and the rule is left out rather than trip on the wrong scale.
  const wheelTicks = localizer == null || localizer === 'driveEncoders';
  if (wheelTicks && typeof inPerTick === 'number' && Number.isFinite(inPerTick) && inPerTick > 0) w.inPerTick = inPerTick;
  return w;
}

/** Tests that leave the robot away from its start tape (the card says to put it back before the next test). */
const ENDS_AWAY: ReadonlySet<string> = new Set([
  'PUSH_FORWARD',
  'PUSH_LATERAL',
  'RAMP_FORWARD',
  'RAMP_LATERAL',
  'VMAX',
  'DECEL',
  'TRANSLATIONAL_ID',
  'OCTOQUAD',
]);

export function endsAwayFromStart(test: TestName, variantId?: string): boolean {
  return ENDS_AWAY.has(test) || (test === 'OTOS' && variantId === 'linear');
}

export const BACK_TO_TAPE = 'Put the robot back on the start tape.';

// ------------------------------------------------------------------------------------------------ runs the person ends

/** Variants whose normal end is the person's stop (they run until stopped, or until the budget). */
const PERSON_ENDS: Readonly<Record<string, readonly string[] | true>> = {
  LOCALIZATION: true,
  FEEDBACK: true,
  PIDF_LOOP: ['translational', 'heading'],
};

/** Whether this test normally ends when the person stops it (Localization, Feedback, and the Pedro hold loops). */
export function endsByPersonStop(test: TestName, variantId?: string): boolean {
  const e = PERSON_ENDS[test];
  if (e === true) return true;
  if (!e) return false;
  const v = variantOf(test, variantId);
  return !!v && e.includes(v.id);
}

/** Stops the person made on purpose: a key, a click, Esc, STOP, gamepad X, or letting go on the hold path. */
const PERSON_STOPS: ReadonlySet<string> = new Set([STOP_REASON_KEY, STOP_REASON_CLICK, STOP_REASON_GAMEPAD, STOP_REASON_ESC, STOP_REASON_BUTTON, STOP_REASON_RELEASED]);

export function isPersonStop(reason: string | null | undefined): boolean {
  return !!reason && PERSON_STOPS.has(reason);
}

/**
 * Whether a run counts as finished for the verdict and the automatic accept: the robot ended it by itself, or, for a
 * test whose normal end is a stop, the person stopped it (the watchdog, focus, and lost-gamepad stops still count as
 * stopped early).
 */
export function runFinished(test: TestName, variantId: string | undefined, runOk: boolean, stopReason: string | null | undefined): boolean {
  if (runOk && !stopReason) return true;
  return endsByPersonStop(test, variantId) && isPersonStop(stopReason);
}

// ------------------------------------------------------------------------------------------------ accepting (§2.11, D4)

export interface AutoAcceptFacts {
  kind: StartKind;
  /** The run used typed gains the person judges (FEEDBACK with gain inputs). */
  liveEdit: boolean;
  /** The analysis gives something to accept (a.ok). */
  ok: boolean;
  /** The verdict flags the result (verdict.ts). */
  flagged: boolean;
  /** The robot finished the run (run.ok, no stop reason). */
  finished: boolean;
  /** "Require holding the button" is on: the rollback mode keeps the manual Accept for every result. */
  holdMode?: boolean;
}

/**
 * Whether a result is accepted by itself, with Undo (D4): a finished, unflagged result of a powered run.  Hand results
 * are never accepted by themselves (the tape value must be confirmed at Accept, §2.6), nor are flagged ones, nor runs
 * whose typed gains the person judges, nor anything in "Require holding the button" mode (it keeps the manual Accept).
 * Nothing reaches the code until the Apply step's confirmation.
 */
export function autoAccepts(f: AutoAcceptFacts): boolean {
  if (f.kind === 'hand' || f.holdMode) return false;
  return f.ok && f.finished && !f.flagged && !f.liveEdit;
}

/** A run counts as fresh for an automatic accept only this long after it ended (an old run shown again never is). */
export const AUTO_ACCEPT_FRESH_MS = 20000;
/** The result settles this long (late sample chunks) before it is accepted by itself. */
export const AUTO_ACCEPT_SETTLE_MS = 750;
