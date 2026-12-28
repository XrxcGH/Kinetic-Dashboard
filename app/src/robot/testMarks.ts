// Marks for the start and the end of a test (robot/events.ts).
import type { Mark, MarkData, TimedMark } from './events.ts';

/** How a test run ended, for its end mark: refused = the robot never started it. */
export type TestOutcome = 'done' | 'stopped' | 'fault' | 'refused';

/** What the test marks read from the test session's state (robot/testSessionCore.ts `TestSessionState`). */
export interface TestRunView {
  phase: string;
  test: string | null;
  target: { kind: string; group?: string } | null;
  /** Local ms (the recorder's clock) when the test was started from the app; null when idle. */
  startedAt: number | null;
  stopReason?: string | null;
  error?: string | null;
  fault?: { message?: string } | null;
}

const TEST_ACTIVE_PHASES: ReadonlySet<string> = new Set(['starting', 'running', 'stopping']);

const TEST_EVENT_WORDS: Record<'start' | TestOutcome, string> = {
  start: 'Test start',
  done: 'Test done',
  stopped: 'Test stopped',
  fault: 'Test fault',
  refused: 'Test refused',
};

/**
 * A test id in plain words for a mark label: an id in capitals ("SETPOINT_RUN", "MAX_SPEED") reads "setpoint run" and
 * "max speed"; any other id is kept as it is.
 */
export function testWords(test: string): string {
  return /^[A-Z][A-Z0-9_]*$/.test(test) ? test.toLowerCase().replace(/_+/g, ' ').trim() : test;
}

/** The plain name of a test for its marks ("Forward push"), or undefined to use `testWords` of its id. */
export type TestNameOf = (test: string, target: { kind: string; group?: string } | null) => string | undefined;

/**
 * A `test` mark: "Test start: Lift step", "Test stopped: Lift step", with the details in `data`. A mechanism test shows
 * the mechanism's name (its group); a drive test does not (its group is the drive library's profile id). `nameOf` gives
 * the test's plain name (Drive Tuning's test names); without one the id reads in plain words (`testWords`).
 */
export function testMark(
  event: 'start' | TestOutcome,
  run: { test: string | null; target: { kind: string; group?: string } | null },
  reason?: string | null,
  nameOf?: TestNameOf,
): Mark {
  const name = run.test ? (nameOf?.(run.test, run.target) ?? testWords(run.test)) : null;
  const group = run.target?.kind === 'drive' ? null : run.target?.group;
  const what = [group, name].filter((s): s is string => !!s).join(' ');
  const data: MarkData = { event, test: run.test ?? null, kind: run.target?.kind ?? null, group: run.target?.group ?? null };
  if (reason) data.reason = reason;
  return { kind: 'test', label: what ? `${TEST_EVENT_WORDS[event]}: ${what}` : TEST_EVENT_WORDS[event], data };
}

/**
 * The test marks for one change of the test session's state: a start mark when a start command went out (at its
 * `startedAt`) and an end mark when a run that was starting, running, or stopping ended (at `now`). Pure.
 */
export function testMarksBetween(prev: TestRunView, next: TestRunView, now: number, nameOf?: TestNameOf): TimedMark[] {
  const out: TimedMark[] = [];
  const started = next.phase === 'starting' && next.startedAt != null && next.startedAt !== prev.startedAt;
  const wasActive = TEST_ACTIVE_PHASES.has(prev.phase);
  if (wasActive && (started || !TEST_ACTIVE_PHASES.has(next.phase))) {
    let outcome: TestOutcome;
    let reason: string | null | undefined;
    if (started) {
      outcome = 'stopped';
    } else if (next.phase === 'done' || next.phase === 'stopped' || next.phase === 'fault') {
      outcome = next.phase;
      reason = next.phase === 'fault' ? (next.fault?.message ?? next.stopReason) : next.phase === 'stopped' ? next.stopReason : null;
    } else {
      outcome = prev.phase === 'starting' ? 'refused' : 'stopped';
      reason = outcome === 'refused' ? next.error : next.stopReason;
    }
    const run = { test: prev.test ?? next.test, target: prev.target ?? next.target };
    out.push({ ...testMark(outcome, run, reason, nameOf), lt: started ? (next.startedAt as number) : now });
  }
  if (started) out.push({ ...testMark('start', next, null, nameOf), lt: next.startedAt as number });
  return out;
}
