// What Kinetic does to the robot during a practice match (practice-real plan, decision 1): drivers press INIT and
// START on the Driver Station at the cues, as on the field, and Kinetic only enforces the clock.  A pure decision step,
// called about 10 times a second by practice/matchRuntime.ts, which sends the STOPs (robot/stopOpMode.ts `sendStop`, the
// connection bar's STOP path) and adds the marks (clockStore.ts `notePracticeMatch`).
//
//   STOP            An Autonomous OpMode still running when AUTO ends (as the Driver Station's 30 s timer does), and
//                   the OpMode running at 0:00.  Kinetic never sends INIT or START.  An aborted match sends nothing.
//   Hands off       In the transition, after `GRACE_S` (an OpMode stopped at the end of AUTO needs a moment to report
//                   it): an OpMode still running, and the robot moving (its main pose, against where it was once the
//                   grace was over), are each marked once.
//   After 0:00      `AFTER_END_S` after the end, an OpMode still running is marked.
//   Late wake-up    A step more than `ACT_WINDOW_S` after AUTO's end or 0:00 (a laptop that slept) sends nothing.
//   Competition     Competition mode (R704) sends nothing and reads nothing: no step acts unless the link is a live,
//                   connected robot with competition mode off (`allowed`).
//
// The START offsets (early or late Autonomous and TeleOp STARTs) are practice/clock.ts.  Pure and node-importable.
import type { SeasonTiming } from '../../shared/season.ts';

/** Seconds into the transition before its hands-off checks start. */
export const GRACE_S = 1;
/** Seconds after 0:00 before an OpMode still running is marked. */
export const AFTER_END_S = 2;
/** Movement that counts in the transition: this far (in) or this much turn (degrees). */
export const MOVE_IN = 1;
export const TURN_DEG = 5;
/** A STOP is sent only this soon after its moment (a guard that wakes up later, after a sleep, sends nothing old). */
export const ACT_WINDOW_S = 5;

/** What the guard reads from the robot now. */
export interface RobotSnap {
  /** A live, connected robot and competition mode off: Kinetic may read and send. */
  allowed: boolean;
  /** The OpMode in INIT or RUNNING (null or "$Stop$Robot$": none). */
  opMode: string | null;
  state: string | null;
  /** The SDK flavor of that OpMode (AUTONOMOUS or TELEOP), when the robot listed it. */
  flavor: string | undefined;
  /** The main pose [x in, y in, heading rad], or null. */
  pose: readonly number[] | null;
}

/** The link a guard may use: connected, live (not a replay), and competition mode off. */
export function linkAllowed(r: { status: string; source: string; competitionLocal: boolean }): boolean {
  return r.status === 'connected' && r.source === 'live' && !r.competitionLocal;
}

const idle = (name: string | null | undefined) => !name || name.startsWith('$');

/** The OpMode running now, or null. */
export function runningOpMode(s: Pick<RobotSnap, 'opMode' | 'state'>): string | null {
  return s.state === 'RUNNING' && !idle(s.opMode) ? s.opMode : null;
}

/** The Autonomous OpMode in INIT now (ticks Setup's INIT item), or null.  Nothing in competition mode. */
export function autoInitName(s: RobotSnap): string | null {
  return s.allowed && s.state === 'INIT' && !idle(s.opMode) && s.flavor === 'AUTONOMOUS' ? s.opMode : null;
}

/** The OpMode to STOP when AUTO ends: an Autonomous one still running.  Null otherwise (also in competition mode). */
export function autoEndStop(s: RobotSnap): string | null {
  const name = runningOpMode(s);
  return s.allowed && name && s.flavor === 'AUTONOMOUS' ? name : null;
}

/** The OpMode to STOP at 0:00: whichever is running.  Null otherwise (also in competition mode). */
export function endStop(s: RobotSnap): string | null {
  return s.allowed ? runningOpMode(s) : null;
}

/** How far the robot went from `a` to `b`: inches and degrees (heading wrapped), or null when either is not a pose. */
export function poseChange(a: readonly number[] | null, b: readonly number[] | null): { inches: number; degrees: number } | null {
  if (!a || !b || a.length < 3 || b.length < 3 || ![...a.slice(0, 3), ...b.slice(0, 3)].every(Number.isFinite)) return null;
  const inches = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let d = ((b[2] - a[2]) * 180) / Math.PI;
  d = ((((d + 180) % 360) + 360) % 360) - 180;
  return { inches, degrees: Math.abs(d) };
}

/** The change counts as movement (more than `MOVE_IN` or `TURN_DEG`). */
export function moved(c: { inches: number; degrees: number } | null): boolean {
  return !!c && (c.inches > MOVE_IN || c.degrees > TURN_DEG);
}

/** The guard's memory for one match. */
export interface GuardState {
  matchId: string | null;
  autoEndDone: boolean;
  transitionOpModeDone: boolean;
  moveDone: boolean;
  /** The pose once the transition's grace was over. */
  baseline: readonly number[] | null;
  endDone: boolean;
  /** Local ms of the check after 0:00 (null: none due). */
  afterEndAt: number | null;
}

export function freshGuard(matchId: string | null = null): GuardState {
  return { matchId, autoEndDone: false, transitionOpModeDone: false, moveDone: false, baseline: null, endDone: false, afterEndAt: null };
}

/** The clock as the guard reads it. */
export interface GuardClock {
  status: 'ready' | 'running' | 'ended';
  matchId: string | null;
  startLt: number | null;
  endLt: number | null;
  aborted: boolean;
  timing: Pick<SeasonTiming, 'periods' | 'totalS'>;
}

export type GuardAction =
  | { kind: 'stop'; code: 'stopAuto' | 'stopEnd'; opMode: string; label: string; data: Record<string, unknown> }
  | { kind: 'note'; code: 'transitionOpMode' | 'transitionMove' | 'afterEnd'; label: string; data: Record<string, unknown> };

/** Match time (s) at which AUTO ends: the start of the first period that is not AUTO, or null when there is none. */
export function autoEndS(timing: Pick<SeasonTiming, 'periods'>): number | null {
  const p = timing.periods.find((x) => x.kind !== 'auto');
  return p ? p.startS : null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * One look at the match at local time `lt`: the STOPs to send and the marks to add, each once per match.  The robot's
 * state is read only when the link is allowed; in competition mode nothing is read, sent, or marked.
 */
export function guardStep(g0: GuardState, clock: GuardClock, lt: number, robot: RobotSnap): { state: GuardState; actions: GuardAction[] } {
  let g = g0.matchId === clock.matchId ? g0 : freshGuard(clock.matchId);
  const actions: GuardAction[] = [];
  // An ended match whose STOP window passed while Kinetic could not read the robot (competition mode, no link): nothing
  // is left to do, so the runtime stops ticking.
  if (clock.status === 'ended' && !robot.allowed && !g.endDone && clock.endLt != null && Number.isFinite(lt) && (lt - clock.endLt) / 1000 > ACT_WINDOW_S) {
    return { state: { ...g, endDone: true, afterEndAt: null }, actions };
  }
  if (!clock.matchId || clock.startLt == null || clock.status === 'ready' || !robot.allowed || !Number.isFinite(lt)) return { state: g, actions };
  const matchS = (lt - clock.startLt) / 1000;
  const periods = clock.timing.periods;

  if (clock.status === 'running') {
    const endAuto = autoEndS(clock.timing);
    if (!g.autoEndDone && endAuto != null && matchS >= endAuto) {
      g = { ...g, autoEndDone: true };
      const name = matchS - endAuto <= ACT_WINDOW_S ? autoEndStop(robot) : null;
      if (name) actions.push({ kind: 'stop', code: 'stopAuto', opMode: name, label: `Kinetic sent STOP: ${name} was still running when AUTO ended`, data: { opMode: name, matchS: round1(matchS) } });
    }
    let index = -1;
    for (let i = 0; i < periods.length; i++) if (periods[i].startS <= matchS) index = i;
    const p = index >= 0 ? periods[index] : null;
    if (p && p.kind === 'transition' && matchS < p.endS && matchS - p.startS >= GRACE_S) {
      const running = runningOpMode(robot);
      if (!g.transitionOpModeDone && running) {
        g = { ...g, transitionOpModeDone: true };
        actions.push({ kind: 'note', code: 'transitionOpMode', label: `${running} was running during the transition (hands off)`, data: { opMode: running, matchS: round1(matchS) } });
      }
      if (!g.baseline && robot.pose) g = { ...g, baseline: [...robot.pose] };
      const change = poseChange(g.baseline, robot.pose);
      if (!g.moveDone && moved(change)) {
        g = { ...g, moveDone: true };
        const what = change!.inches > MOVE_IN ? `moved ${round1(change!.inches).toFixed(1)} in` : `turned ${Math.round(change!.degrees)}°`;
        actions.push({ kind: 'note', code: 'transitionMove', label: `The robot ${what} during the transition (hands off)`, data: { inches: round1(change!.inches), degrees: Math.round(change!.degrees), matchS: round1(matchS) } });
      }
    }
    return { state: g, actions };
  }

  // Ended.  An abort sends nothing and checks nothing.
  if (clock.aborted || clock.endLt == null) return { state: g, actions };
  if (!g.endDone) {
    const fresh = (lt - clock.endLt) / 1000 <= ACT_WINDOW_S;
    g = { ...g, endDone: true, afterEndAt: fresh ? clock.endLt + AFTER_END_S * 1000 : null };
    const name = fresh ? endStop(robot) : null;
    if (name) actions.push({ kind: 'stop', code: 'stopEnd', opMode: name, label: `Kinetic sent STOP: ${name} was running at 0:00`, data: { opMode: name } });
  }
  if (g.afterEndAt != null && lt >= g.afterEndAt) {
    g = { ...g, afterEndAt: null };
    const running = runningOpMode(robot);
    if (running) actions.push({ kind: 'note', code: 'afterEnd', label: `${running} was still running ${AFTER_END_S} s after 0:00`, data: { opMode: running } });
  }
  return { state: g, actions };
}

/** The guard still has something to do for this match (the runtime keeps ticking until then). */
export function guardBusy(g: GuardState, clock: Pick<GuardClock, 'status' | 'matchId' | 'aborted'>): boolean {
  if (clock.status === 'running') return true;
  if (clock.status !== 'ended' || clock.aborted || g.matchId !== clock.matchId) return false;
  return !g.endDone || g.afterEndAt != null;
}
