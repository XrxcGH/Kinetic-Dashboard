// The robot's solo rules, app side (SOLO-TESTING-SPEC §5 Phase C, lane solo-c3).  The robot enforces every rule itself;
// the app only says how a run was started (testStart params.run, TestRunParams) and mirrors what the robot says.
//
//   Level      what the robot's library does with params.run (soloRunLevel): 'none' (no hello.features.soloRun: the
//              app-side model only, and testStart stays byte for byte as before), 'guard' (1.9.0 to 1.9.2: the runner's
//              guard only, and VALIDATE still reads params.run as its path), 'drive' (1.9.3 or later: the drive tests'
//              rules), and 'full' (the release that carries the mechanism rules, or soloRun.version 2 or later).
//   Run        params.run = {attend, countdownS, loopS?} for every drive and mechanism test above 'none'; a VALIDATE
//              run moves its path to params.path at 'drive' and 'full', and sends no run descriptor at 'guard'.
//   Prompts    released libraries send no structured flag while they wait for A or for a review: the prompt arrives
//              only as testProgress.message text, so it is matched against the exact released strings (PROMPTS; a
//              test reads the Java sources and pins them).
//   Review     testResult values.review: 'keep', 'again', or 'discard' (absent: the result stands).
//
// Pure: no React, no store, no window at load, so node tests import it directly.  Runtime imports use .ts suffixes.
import type { HelloMsg, TestAttend, TestRunParams, TestTarget } from '@shared/protocol';
import { compareVersions, extractVersion } from '../../shared/semver.ts';
import type { StartKind } from './runModel.ts';

// ------------------------------------------------------------------------------------------------ level

export type SoloRunLevel = 'none' | 'guard' | 'drive' | 'full';

/** The first library whose drive tests apply the solo rules and whose VALIDATE reads params.path (solo-c2a). */
export const DRIVE_RULES_SERVER = '1.9.3';
/**
 * The first library release that carries the mechanism tests' solo rules (solo-c2b).  SOLO_RUN_VERSION stayed 1, so the
 * server version is the signal.  Open: the release number is set when the solo train ships.
 */
export const MECHANISM_RULES_SERVER = '1.9.7';
/** soloRun.version from which the mechanism rules are present, should a later library bump it. */
export const MECHANISM_RULES_VERSION = 2;

type HelloLike = Pick<HelloMsg, 'server'> & { features?: Partial<HelloMsg['features']> | null };

/** What the connected robot's library does with params.run (see the file comment). */
export function soloRunLevel(hello: HelloLike | null | undefined): SoloRunLevel {
  const solo = hello?.features?.soloRun;
  if (!solo || typeof solo !== 'object') return 'none';
  const version = typeof solo.version === 'number' && Number.isFinite(solo.version) ? solo.version : 1;
  if (version >= MECHANISM_RULES_VERSION) return 'full';
  const server = extractVersion(hello?.server ?? null);
  if (!server) return 'drive'; // soloRun with no version to read: the rules of soloRun.version 1
  if (compareVersions(server, MECHANISM_RULES_SERVER) >= 0) return 'full';
  if (compareVersions(server, DRIVE_RULES_SERVER) >= 0) return 'drive';
  return 'guard';
}

/** The robot reads B and BACK as stops and runs the per-test rules (gate, review): 'drive' and 'full'. */
export function robotRulesOn(level: SoloRunLevel): boolean {
  return level === 'drive' || level === 'full';
}

/** The team's code called Kinetic.tuning.requireHold(true) (hello.features.soloRun.requireHold). */
export function robotRequiresHold(hello: HelloLike | null | undefined): boolean {
  return hello?.features?.soloRun?.requireHold === true;
}

// ------------------------------------------------------------------------------------------------ the run descriptor

/** The loop tests: params.run.loopS ends them (DriveTests.Proc.LOOP_KINDS). */
export const LOOP_TESTS: ReadonlySet<string> = new Set(['FF_CHECK', 'FEEDBACK', 'PIDF_LOOP', 'CENTRIPETAL', 'LOCALIZATION']);

/** How a run was started (TestAttend): 'hold' whenever the hold-to-run control is used, else the start kind. */
export function attendFor(kind: StartKind, holdPath: boolean): TestAttend {
  return holdPath || kind === 'hold' ? 'hold' : kind;
}

const finitePos = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/**
 * The finite length of a loop test: the time budget the card sends (limits.timeoutS, the solo budget from soloPlan) for
 * a drive loop test that is not held; absent otherwise (a held run ends when the person lets go).
 */
export function loopSFor(spec: { test: string; target: Pick<TestTarget, 'kind'>; params?: unknown }, attend: TestAttend): number | undefined {
  if (attend === 'hold' || spec.target.kind !== 'drive' || !LOOP_TESTS.has(spec.test)) return undefined;
  const p = spec.params && typeof spec.params === 'object' ? (spec.params as Record<string, unknown>) : {};
  const limits = p.limits && typeof p.limits === 'object' ? (p.limits as Record<string, unknown>) : {};
  return finitePos(limits.timeoutS) ?? undefined;
}

/** The run descriptor for a start: attend, the countdown actually run (0 for none), and loopS for a loop test. */
export function runParamsFor(
  spec: { test: string; target: Pick<TestTarget, 'kind'>; params?: unknown },
  kind: StartKind,
  holdPath: boolean,
  countdownS: number,
): TestRunParams {
  const attend = attendFor(kind, holdPath);
  const cd = Number.isFinite(countdownS) && countdownS > 0 && attend !== 'hold' ? countdownS : 0;
  const loopS = loopSFor(spec, attend);
  return loopS != null ? { attend, countdownS: cd, loopS } : { attend, countdownS: cd };
}

/**
 * The testStart params for a robot at `level`: the given params object itself when nothing is added (level 'none', no
 * descriptor, or a VALIDATE at 'guard'), so older robots get byte-identical messages; otherwise a copy with params.run.
 * A VALIDATE run's path (params.run, a string, as confirmModel's validationParams builds it) moves to params.path.
 */
export function soloStartParams<P>(test: string, params: P, level: SoloRunLevel, run: TestRunParams | null | undefined): P {
  if (level === 'none' || !run || !params || typeof params !== 'object') return params;
  const p = params as unknown as Record<string, unknown>;
  if (test === 'VALIDATE') {
    if (level === 'guard') return params; // 1.9.0 to 1.9.2 read params.run as the path name
    const path = typeof p.run === 'string' ? p.run : p.path;
    const out: Record<string, unknown> = { ...p, run };
    if (path !== undefined) out.path = path;
    return out as unknown as P;
  }
  return { ...p, run } as unknown as P;
}

// ------------------------------------------------------------------------------------------------ prompts

/** What the robot is waiting for: a gate before a trial, a check-in, a review, the push mark, or the FF_CHECK resume. */
export type SoloPromptKind = 'gate' | 'checkIn' | 'review' | 'mark' | 'resume';

/**
 * The released prompt strings (DriveTests.Proc CHECK_IN_PROMPT and REVIEW_PROMPT, the "press A to start " prefix of
 * DriveTests and MechanismTests gateTrial, DriveSetupTests' push phase, and DriveFollowTests' solo reposition).  A test
 * reads the Java sources and pins every entry.
 */
export const PROMPTS = {
  gatePrefix: 'press A to start ',
  checkIn: 'press A to keep going',
  review: 'press A to keep the result, X to run again, or B to discard it',
  mark: 'pushed: press A at the mark, or hold still to finish',
  resume: 'repositioning: press A to resume',
} as const;

export interface SoloPrompt {
  kind: SoloPromptKind;
  /** The robot's sentence as it sent it. */
  text: string;
}

/** The prompt in a testProgress message, or null when the robot is not asking for anything. */
export function soloPrompt(message: string | null | undefined): SoloPrompt | null {
  const m = (message ?? '').trim();
  if (!m) return null;
  if (m === PROMPTS.review) return { kind: 'review', text: m };
  if (m === PROMPTS.checkIn) return { kind: 'checkIn', text: m };
  if (m.startsWith(PROMPTS.gatePrefix)) return { kind: 'gate', text: m };
  if (m.startsWith(PROMPTS.mark)) return { kind: 'mark', text: m };
  if (m === PROMPTS.resume) return { kind: 'resume', text: m };
  return null;
}

/** The robot holds still and its own time cap pauses: the gate before a trial, and the review. */
export function promptPauses(p: SoloPrompt | null): boolean {
  return !!p && (p.kind === 'gate' || p.kind === 'review');
}

/**
 * The run view's line for a gate, a check-in, a review, or the push mark: "On the gamepad, press A to start VMAX (power
 * up to 0.6)."  The push mark drops its "pushed: " (the state word already reads "Hold still").  Null for the
 * reposition, whose own phase line already shows.
 */
export function promptLine(p: SoloPrompt | null): string | null {
  if (!p || p.kind === 'resume') return null;
  const text = p.kind === 'mark' ? p.text.replace(/^pushed:\s*/, '') : p.text;
  return `On the gamepad, ${text}.`;
}

/** The gamepad buttons that answer a prompt (the simulator's answer buttons). */
export function promptKeys(p: SoloPrompt | null): readonly ('a' | 'x' | 'b')[] {
  if (!p) return [];
  return p.kind === 'review' ? ['a', 'x', 'b'] : ['a'];
}

// ------------------------------------------------------------------------------------------------ the paused clock

/**
 * The run view's elapsed time with the robot's waits left out: while a gate or a review shows, the time stands still,
 * and it goes on from there once the robot moves again.  Feed it each testProgress (elapsedS from the robot).
 */
export function createPauseClock() {
  let paused = 0;
  let since: number | null = null;
  return {
    /** The elapsed time to show for the robot's `elapsedS` while `pausing` is true or false. */
    update(elapsedS: number, pausing: boolean): number {
      const e = Number.isFinite(elapsedS) ? elapsedS : 0;
      if (pausing) {
        if (since == null) since = e;
        return Math.max(0, since - paused);
      }
      if (since != null) {
        paused += Math.max(0, e - since);
        since = null;
      }
      return Math.max(0, e - paused);
    },
  };
}

// ------------------------------------------------------------------------------------------------ review

export type SoloReview = 'keep' | 'again' | 'discard';

/** testResult values.review, or null when the robot sent none (the result stands). */
export function reviewOf(values: Record<string, unknown> | null | undefined): SoloReview | null {
  const r = values?.review;
  return r === 'keep' || r === 'again' || r === 'discard' ? r : null;
}

/** The toast when a result was discarded from the gamepad (it carries Undo). */
export const DISCARDED_TEXT = 'Result discarded from the gamepad.';

/** The Run options line when the team's code requires holding the button. */
export const ROBOT_REQUIRES_HOLD = 'Your robot code requires holding the button (Kinetic.tuning.requireHold).';
