// The app-wide STOP rules, loaded once by App.tsx so they work on every page, not only
// while OpMode Control is open:
//
//   Auto-stop  An AUTONOMOUS OpMode still RUNNING when the season's AUTO period ends (lib/season.ts getSeasonTiming)
//              gets one STOP per run (its opModeState.ts), whether Kinetic or the Driver Station started it.  The
//              robot clock decides; a backup timer from when Kinetic first saw the run covers a clock offset that is
//              not known yet.  A run the robot still reports RUNNING after that STOP was answered, refused, or lost with
//              the link gets it again (AUTO_STOP_RESEND_MS apart, at most AUTO_STOP_RESENDS times per connection).  The
//              robot's messages and the main process (lib/steadyInterval.ts) drive the check too, because a minimized
//              window's timers slow to one a minute.  Skipped for a replay, in competition mode (no connection), during
//              the AUTO of a practice match (practice/matchRuntime.ts sends the STOP at its end), when the app setting
//              `autoStopAuto` is off, and while a "Start in 5 s" run holds claimAutoStop() (OpModeRunner and Test Day's
//              AutoCountdown own that run's STOP, retries, and message, so a timed run never gets two STOPs or two
//              toasts).  When a claim or that AUTO ends, the auto-stop waits HANDOVER_MS, so the STOP its owner just
//              sent can take effect.
//   Owed STOP  A timed run that lost the link, or whose page went away before the run ended, hands its STOP over with
//              oweStop(), and so does a practice match after each STOP it sent and for each it could not send: it goes
//              out while that same run (its opModeState.ts) still runs, again when it did not end the run, also after a
//              reconnect and with `autoStopAuto` off.  Any other run or state drops it.  A START that
//              left just before the link went silent can reach the robot after the reconnect: when the link was lost
//              before the run was reported, a run of that name that starts soon after counts as the same one.
//   Esc        onEscStop, a capture-phase keydown listener App.tsx registers: Esc sends STOP unless the robot is known
//              to be idle.  An unknown OpMode state (also one kept from before a reconnect, and any state while the
//              robot is not responding: the Driver Station may have started one since), an INIT or START
//              the robot has not refused or reported yet, and the first 2 s after Kinetic sent one count as running (the
//              fail-safe).  So does the first second after an OpMode ended with no STOP from here: when another laptop
//              or the Driver Station initializes another OpMode, the robot reports a stop in between.  Esc also works while typing in a text field, a dialog, or the Code Editor, and never
//              calls preventDefault, so the page still gets the key.  With the link lost, or closed while an OpMode may
//              have been running, Esc shows sendStop's "Not connected" notice, so a lost link is never silent (once after
//              Disconnect).  The STOP buttons of the connection bar and the OpMode card follow the same rule.  During a
//              "Start in 5 s" run the run's own stop inputs send that STOP, and Esc sends it here only when they did not.  OpMode
//              Control's STOP button flashes on ESC_STOP_EVENT; on the other pages one notice names the OpMode that
//              Esc sent STOP to, unless the page's own text says so.
//
// The decisions are pure (autoStopDue, escStopAction) and tested in tests/autoStop.test.mjs.
import type { OpModeStateMsg } from '@shared/protocol';
import { isEscPress, type EscKey } from '@shared/escKey';
import { onRobotMessage, robotNowMs, useRobot } from './store';
import { ANSWER_MS, sendStop } from './stopOpMode';
import { otherRun } from './stopNotice';
import { isIdleOpMode, isIdleState } from './opMode';
import { activeOpModeName } from './selectors';
import { notify } from '../components/toast';
import { padLetGo } from './drivingStore';
import { useNav } from '../lib/nav';
import { steadyInterval } from '../lib/steadyInterval';
import { getSeasonTiming, secondsWords } from '../lib/season';
import { migrateAutoStopSetting, peekAutoStopAuto } from '../lib/appSettings';
import { usePracticeClock } from '../practice/clockStore';

/** A backup to the robot clock: this long after the AUTO period should have ended (by the laptop's clock), STOP. */
export const AUTO_STOP_BACKUP_MS = 2000;
/** How often a running Autonomous is checked. */
const TICK_MS = 100;
/** The auto-stop's STOP is sent again this long after the last one was answered or failed, while the run still runs. */
export const AUTO_STOP_RESEND_MS = 2000;
/** How many times it is sent again per connection. */
export const AUTO_STOP_RESENDS = 5;
/** After a timed run or a practice match's AUTO, the auto-stop waits this long (their own STOP may be on its way). */
export const HANDOVER_MS = 2000;
/** Esc counts the OpMode as running this long after Kinetic sent INIT or START (its state may not have arrived yet). */
export const ESC_FRESH_MS = 2000;
/** An OpMode that ended with no STOP from here may be replaced: the robot reports the next one this long after, at most. */
export const REPLACE_GAP_MS = 1000;
/** Fired on window when Esc sent STOP or showed the "Not connected" notice (OpMode Control flashes its STOP button). */
export const ESC_STOP_EVENT = 'kinetic:esc-stop';

// ------------------------------------------------------------------------------------------------ pure decisions

export interface AutoStopInput {
  /** The app setting `autoStopAuto`. */
  enabled: boolean;
  /** A "Start in 5 s" run owns this run's STOP. */
  claimed: boolean;
  /** A practice match is in AUTO (its runtime sends the STOP when AUTO ends). */
  practiceBusy: boolean;
  /** Connected to the live robot (not a replay; competition mode never connects). */
  linkLive: boolean;
  state: Pick<OpModeStateMsg, 'name' | 'state' | 'ts'> | null;
  /** The SDK flavor of the OpMode in `state`. */
  flavor: string | null | undefined;
  /** The AUTO period in seconds. */
  autoS: number;
  /** The robot clock now in ms, or 0 while its offset is not known. */
  robotNow: number;
  /** Laptop ms since Kinetic first saw this run RUNNING, or null. */
  seenForMs: number | null;
  /** The run (opModeState.ts) this module already stopped. */
  doneTs: number | null;
}

/** Whether to send the auto-stop now. */
export function autoStopDue(i: AutoStopInput): boolean {
  if (!i.enabled || i.claimed || i.practiceBusy || !i.linkLive) return false;
  const st = i.state;
  if (!st || st.state !== 'RUNNING' || isIdleOpMode(st.name) || i.flavor !== 'AUTONOMOUS') return false;
  if (!(i.autoS > 0) || i.doneTs === st.ts) return false;
  const autoMs = i.autoS * 1000;
  if (i.robotNow > 0 && i.robotNow - st.ts >= autoMs) return true;
  return i.seenForMs != null && i.seenForMs >= autoMs + AUTO_STOP_BACKUP_MS;
}

export interface EscInput {
  source: 'live' | 'replay';
  connected: boolean;
  state: Pick<OpModeStateMsg, 'name' | 'state'> | null;
  /** Laptop ms since Kinetic sent INIT or START, or null when it never did. */
  sentAgoMs: number | null;
  /** Kinetic sent an INIT or START that the robot has neither refused nor reported yet (a busy robot takes a while). */
  startPending: boolean;
  /** The last thing known before the link dropped: an OpMode may have been running (INIT, RUNNING, or unknown). */
  lostWhileActive: boolean;
}

/** Whether an OpMode may be running: INIT, RUNNING, an unknown state, or an INIT or START just sent (the fail-safe). */
export function mayBeActive(state: EscInput['state'], sentAgoMs: number | null, startPending: boolean): boolean {
  if (startPending || (sentAgoMs != null && sentAgoMs >= 0 && sentAgoMs < ESC_FRESH_MS)) return true;
  return state == null || (state.state !== 'STOPPED' && !isIdleOpMode(state.name));
}

/** What Esc does: send STOP, show the "Not connected" notice, or nothing (the robot is known to be idle). */
export function escStopAction(i: EscInput): 'stop' | 'notice' | 'none' {
  if (i.source !== 'live') return 'none';
  if (!i.connected) return i.lostWhileActive ? 'notice' : 'none';
  return mayBeActive(i.state, i.sentAgoMs, i.startPending) ? 'stop' : 'none';
}

// ------------------------------------------------------------------------------------------------ claims

let claims = 0;
/** The auto-stop holds off until this time (performance.now()) after a claim or a practice match's AUTO ended. */
let holdUntil = 0;

/** Holds off the auto-stop while a timed run owns its STOP.  Returns the release (safe to call more than once). */
export function claimAutoStop(): () => void {
  claims += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    claims -= 1;
    if (claims === 0) holdUntil = performance.now() + HANDOVER_MS;
    tickAutoStop();
  };
}

// ------------------------------------------------------------------------------------------------ owed STOPs

/** A run began by the time a timed run ended, give or take this (its START's ts was not seen before the link dropped). */
const OWED_START_MS = 1000;
/** A START sent into a link that died is still sent again by the laptop for about 20 s, and runs when it arrives. */
const OWED_LATE_MS = 30_000;
/**
 * `ts`: the run's opModeState.ts, or null when it never reported RUNNING.  `again`: not before then.  `lost`: sent after a
 * lost link.  `until`: a run that began later is a newer one.  `starts`: so is one Kinetic sent INIT or START for since.
 * `expires`: a STOP that has not gone out by then (Date.now(), so a sleeping laptop counts too) is dropped.
 */
let owed: { name: string; ts: number | null; until: number; starts: number; again: number; lost: boolean; expires: number | null; done?: (end: OwedEnd) => void } | null = null;

/** What became of a STOP that could not go out: sent after the reconnect, the run had ended, or it came too late. */
export type OwedEnd = 'sent' | 'ended' | 'late';

/**
 * Takes over the STOP of a timed run that ended without the robot reporting its end: `stopSent` when a STOP just went
 * out (it is sent again only if the run still runs), false when the link is lost (it is sent on the reconnect).  A START
 * that fails because the link just dropped gets here first, before its page knows: that STOP did not go out.
 * `forMs`: how long the STOP stays owed (null: no limit).  `done`: told once what became of it ('sent': after a reconnect).
 * Returns how to take it back until then.
 */
export function oweStop(name: string, ts: number | null, stopSent: boolean, opts: { forMs?: number | null; done?: (end: OwedEnd) => void } = {}): () => void {
  const now = performance.now();
  const sentNow = stopSent && linkUp(useRobot.getState());
  const expires = opts.forMs == null ? null : Date.now() + opts.forMs;
  const mine: typeof owed = { name, ts, until: now + (sentNow ? OWED_START_MS : OWED_LATE_MS), starts, again: sentNow ? now + AUTO_STOP_RESEND_MS : 0, lost: !sentNow, expires, done: opts.done };
  owed = mine;
  tickAutoStop();
  // A reconnect copies the owed STOP, so the callback tells whether it is still this one.
  return () => {
    if (owed && owed.done === mine.done && owed.ts === ts && owed.name === name) owed = null;
  };
}

/** Tells the owner once what became of its STOP; only a sent one stays owed.  First the state: the owner's answer ticks. */
function owedDone(end: OwedEnd): void {
  const done = owed?.done;
  owed = owed && end === 'sent' ? { ...owed, done: undefined, expires: null } : null;
  done?.(end);
}

/** Whether `st` is the run `o` owes a STOP. */
function owes(o: NonNullable<typeof owed>, st: OpModeStateMsg, now: number): boolean {
  if (st.state !== 'RUNNING' || st.name !== o.name) return false;
  if (o.ts != null) return st.ts === o.ts;
  if (o.starts !== starts) return false;
  const robotNow = robotNowMs();
  return !(robotNow > 0) || now - (robotNow - st.ts) <= o.until;
}

// ------------------------------------------------------------------------------------------------ run time

/** The run the auto-stop sent STOP to, whether that STOP is still unanswered, and when it may be sent again. */
let sent: { ts: number; busy: boolean; again: number; left: number } | null = null;
let seen: { ts: number; at: number } | null = null;
/** Ends the check while a run is watched. */
let timer: (() => void) | null = null;
let lastTick = 0;
/** When Kinetic last sent INIT or START, which one the robot has not reported yet (0: none), and how many STOPs went out. */
let sentAt: number | null = null;
let starts = 0;
let unreported = 0;
/** The INIT or START (its `starts`) that the robot had ANSWER_MS for: messages do not wait for it, but STOP stays on. */
let overdue = 0;
/** The opModeState.ts when that INIT or START was sent: the same state sent again (a new hello) is not its report. */
let unreportedAt: number | undefined;
let stopsSent = 0;
/** How many OpMode STOPs Kinetic has sent, from any page or key. */
export const stopCount = (): number => stopsSent;
/** Until when an OpMode that ended may be replaced (REPLACE_GAP_MS), and how many STOPs had gone out when it ran. */
let gapUntil = 0;
let gapStops = 0;
const inGap = () => gapStops === stopsSent && performance.now() < gapUntil;
let lostWhileActive = false;
/** The OpMode state kept from before this connection: it says nothing about the robot now. */
let staleState: OpModeStateMsg | null = null;

/** A practice match is in AUTO: it sends the STOP at the end.  Later, an Autonomous it did not stop gets the ordinary one. */
function matchAuto({ status, timing, periodIndex }: ReturnType<typeof usePracticeClock.getState>['clock']): boolean {
  return status === 'running' && (timing.periods[periodIndex]?.kind ?? 'auto') === 'auto';
}

type Robot = ReturnType<typeof useRobot.getState>;
const linkUp = (r: Robot) => r.status === 'connected' && r.source === 'live';
const linkLive = (r: Robot) => linkUp(r) && !r.competitionLocal;

/** false for an OpMode state kept from before the current connection (the robot has not reported its state yet). */
export function isCurrentOpModeState(st: OpModeStateMsg | null): boolean {
  return st != null && st !== staleState;
}
const currentState = (r: Robot) => (isCurrentOpModeState(r.opModeState) ? r.opModeState : null);
const sentAgo = () => (sentAt == null ? null : performance.now() - sentAt);

/** One look at the robot: sends the auto-stop when it is due, and keeps the 10 Hz check running only while needed. */
export function tickAutoStop(now: number = performance.now()): void {
  lastTick = performance.now();
  const r = useRobot.getState();
  const st = currentState(r);
  const live = linkLive(r);
  if (live && st?.state === 'RUNNING' && seen?.ts !== st.ts) seen = { ts: st.ts, at: now };
  const flavor = st ? r.opModes.find((o) => o.name === st.name)?.flavor : undefined;
  const autoS = getSeasonTiming().autoS;
  if (owed && live && st) {
    if (!owes(owed, st, now)) {
      // Another run, or it ended: nothing is owed.  Its START can still be on its way while it reports INIT.
      if (!(owed.ts == null && st.state === 'INIT' && st.name === owed.name)) owedDone('ended');
    } else if (owed.expires != null && Date.now() > owed.expires) {
      owedDone('late');
    } else if (sent?.ts !== st.ts) sent = { ts: st.ts, busy: false, again: owed.again, left: AUTO_STOP_RESENDS + (owed.lost ? 1 : 0) };
  }
  const forced = !!owed && live && st?.state === 'RUNNING';
  const mine = sent && st && sent.ts === st.ts ? sent : null;
  const again = !!mine && !mine.busy && mine.left > 0 && now >= mine.again;
  const due = forced
    ? again
    : now >= holdUntil &&
      autoStopDue({
        enabled: peekAutoStopAuto(),
        claimed: claims > 0,
        practiceBusy: matchAuto(usePracticeClock.getState().clock),
        linkLive: live,
        state: st,
        flavor,
        autoS,
        robotNow: robotNowMs(),
        seenForMs: seen && st && seen.ts === st.ts ? now - seen.at : null,
        doneTs: mine && !again ? mine.ts : null,
      });
  if (due && st) {
    const run = { ts: st.ts, busy: true, again: 0, left: mine ? mine.left - 1 : AUTO_STOP_RESENDS };
    sent = run;
    if (owed?.lost) {
      owed.lost = false;
      notify(`${st.name} was running after the reconnect: STOP sent.`, 'info');
      owedDone('sent');
    } else if (!mine) notify(`Autonomous reached ${secondsWords(autoS)}: STOP sent.`, 'info');
    // sendStop never throws, and it says so itself when STOP failed.
    void sendStop({ name: st.name!, ts: st.ts }).then(() => {
      run.busy = false;
      run.again = performance.now() + AUTO_STOP_RESEND_MS;
    });
  }
  const watch = live && st?.state === 'RUNNING' && (forced || flavor === 'AUTONOMOUS');
  if (watch && timer == null) {
    timer = steadyInterval(() => tickAutoStop(), TICK_MS);
  } else if (!watch && timer != null) {
    timer();
    timer = null;
  }
}

/** The page saw this press of Esc (until its release). */
let escSeen = false;
/** The page's own text says that this press of Esc ended the OpMode. */
let escSaid = false;

/** For a page that says itself that Esc ended the OpMode (tuning/escStop.ts): no notice for this press. */
export function sayEscStop(): void {
  escSaid = true;
}

/** An INIT or START is on its way from here, or may be from elsewhere. */
const startComing = (): boolean => unreported > 0 || inGap();

function escAction(): 'stop' | 'notice' | 'none' {
  const r = useRobot.getState();
  return escStopAction({
    source: r.source,
    connected: r.status === 'connected',
    state: r.notResponding ? null : currentState(r),
    sentAgoMs: sentAgo(),
    startPending: startComing(),
    lostWhileActive,
  });
}

/** Whether Esc sends STOP now, for text on a canvas. */
export const escStopsNow = (): boolean => escAction() === 'stop';

/** Whether Esc answers now: it sends STOP, or says that the lost link lets none out.  For a STOP that was pressed. */
export const escActsNow = (): boolean => escAction() !== 'none';

/** Whether Esc sends STOP now (hook), for the STOP buttons and the hint of a field that Esc also clears. */
export function useEscStops(): boolean {
  return useRobot(escStopsNow);
}

/** Whether an INIT or START from here is on its way: the robot has neither refused nor reported it, for ANSWER_MS at most (hook). */
export const useStartPending = (): boolean => useRobot(() => unreported > 0 && unreported !== overdue);

/** Sends the STOP of an Esc press, and names its OpMode where no STOP button flashes.  Not "stopped": it may run on. */
async function sendEscStop(): Promise<void> {
  const name = activeOpModeName(currentState(useRobot.getState()));
  if ((await sendStop()) && name && !escSaid && useNav.getState().page !== 'driver') notify(`Esc sent STOP to ${name}.`, 'info');
}

/**
 * The Esc listener (App.tsx, capture phase; TitleBar calls it for Esc pressed inside a robot web page).  Never prevents
 * the key: the page and the focused field still get it.
 */
export function onEscStop(e: EscKey): void {
  if (!isEscPress(e) || e.repeat) return;
  escSeen = true;
  escSaid = false;
  const action = escAction();
  if (action === 'none') return;
  // Nobody tries to connect again (Disconnect): say it once, so a later Esc that only closes a dialog stays quiet.
  if (action === 'notice' && useRobot.getState().status === 'disconnected') lostWhileActive = false;
  if (claims > 0 && action === 'stop') {
    // A "Start in 5 s" run answers Esc itself, after this listener: send STOP here only when it did not.
    const before = stopsSent;
    setTimeout(() => {
      if (stopsSent === before) void sendEscStop();
    }, 0);
  } else {
    // sendStop sends STOP, or (not connected) shows "Not connected to the robot. Use the Driver Station to stop the robot."
    void sendEscStop();
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(ESC_STOP_EVENT));
  }
}

/**
 * The release of Esc (App.tsx, capture phase).  An open list (a <select>) or color picker keeps the press
 * to itself and closes; the page gets only the release, on that field, and it counts as the press.
 */
export function onEscKeyUp(e: EscKey & { target: unknown }): void {
  if (!isEscPress(e)) return;
  const seen = escSeen;
  const tag = (e.target as Element | null)?.tagName;
  if (!seen && (tag === 'SELECT' || tag === 'INPUT')) onEscStop({ key: 'Escape' });
  escSeen = false;
}

/** The window got the focus: a release that went to another window is not waited for. */
export function resetEscKey(): void {
  escSeen = false;
}

// Every page sends its OpMode commands through the store's opMode: Esc treats an INIT or START as running until the robot
// refuses it or reports an OpMode, and for 2 s after it was sent.
const baseOpMode = useRobot.getState().opMode;
/** useEscStops reads this module's own notes too, and it looks only when the store changes. */
const tellHooks = () => useRobot.setState({});
if (typeof baseOpMode === 'function') {
  useRobot.setState({
    opMode: (action, name, run) => {
      const notSent = action !== 'stop' && useRobot.getState().notResponding;
      if (action !== 'stop' && !notSent) padLetGo();
      const answer = baseOpMode(action, name, run);
      if (notSent) return answer; // the store refused it: nothing is on its way
      if (action === 'stop') {
        stopsSent += 1;
        // Accepted: it ends an INIT or START sent before it, also one the robot then never reports.
        const before = starts;
        answer.then(
          (r) => {
            if (!r.ok || otherRun(r) || unreported === 0 || unreported > before) return;
            unreported = 0;
            tellHooks();
          },
          () => undefined,
        );
        return answer;
      }
      sentAt = performance.now();
      const id = ++starts;
      unreported = id;
      unreportedAt = useRobot.getState().opModeState?.ts;
      tellHooks();
      setTimeout(() => {
        if (unreported !== id) return;
        overdue = id;
        tellHooks();
      }, ANSWER_MS);
      // Refused: nothing started.  No answer in time: it may have started, so it stays unreported.
      answer.then(
        (r) => {
          if (r.ok || unreported !== id) return;
          unreported = 0;
          tellHooks();
        },
        () => undefined,
      );
      return answer;
    },
  });
}

useRobot.subscribe((s, p) => {
  if (linkUp(s) !== linkUp(p)) {
    gapUntil = 0;
    if (linkUp(s)) {
      // A state that did not arrive with this connection is the last one's: unknown until the robot reports its own.
      staleState = s.opModeState === p.opModeState ? s.opModeState : null;
      unreported = 0;
      if (sent) sent = { ...sent, busy: false, again: 0, left: AUTO_STOP_RESENDS };
      if (owed) owed = { ...owed, again: 0, lost: true };
    } else {
      // A lost robot counts whatever it last reported: it may run an OpMode that Kinetic never heard of.
      lostWhileActive = s.linkWasLost || mayBeActive(currentState(p), sentAgo(), unreported > 0);
      if (owed) owed = { ...owed, until: performance.now() + OWED_LATE_MS }; // its START may still be in the dead link
    }
  }
  if (s.opModeState !== p.opModeState && s.opModeState && !isIdleState(s.opModeState) && s.opModeState.ts !== unreportedAt) unreported = 0;
  if (linkUp(s) && s.opModeState !== p.opModeState && s.opModeState) {
    if (!isIdleState(s.opModeState)) {
      gapUntil = 0;
      gapStops = stopsSent;
    } else if (p.opModeState && isCurrentOpModeState(p.opModeState) && !isIdleState(p.opModeState) && gapStops === stopsSent) {
      gapUntil = performance.now() + REPLACE_GAP_MS;
      setTimeout(tellHooks, REPLACE_GAP_MS + 20);
      tellHooks(); // the hooks may have looked at this state before this note
    }
  }
  if (s.status !== p.status || s.source !== p.source || s.opModeState !== p.opModeState || s.opModes !== p.opModes || s.competitionLocal !== p.competitionLocal) {
    tickAutoStop();
  }
});
// A hidden window's timers slow down (to one a minute after five minutes); the robot's messages do not.
onRobotMessage(() => {
  if (timer != null && performance.now() - lastTick >= TICK_MS) tickAutoStop();
});
usePracticeClock.subscribe((s, p) => {
  if (s.clock === p.clock) return;
  if (matchAuto(p.clock) && !matchAuto(s.clock)) holdUntil = performance.now() + HANDOVER_MS;
  tickAutoStop();
});
void migrateAutoStopSetting();
tickAutoStop();
