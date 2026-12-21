// The app-wide STOP rules (1.9.13 plan, lane 1 B1 and B4), loaded once by App.tsx so they work on every page, not only
// while Drive Station is open:
//
//   Auto-stop  An AUTONOMOUS OpMode still RUNNING when the season's AUTO period ends (lib/season.ts getSeasonTiming)
//              gets one STOP per run (its opModeState.ts), whether Kinetic or the real Driver Station started it.  The
//              robot clock decides; a backup timer from when Kinetic first saw the run covers a clock offset that is
//              not known yet.  Skipped for a replay, in competition mode (no connection), while a practice match runs
//              (practice/matchRuntime.ts sends those STOPs), when the app setting `autoStopAuto` is off, and while a
//              "Start in 5 s" run holds claimAutoStop() (OpModeRunner and Test Day's AutoCountdown own that run's STOP,
//              retries, and message, so a timed run never gets two STOPs or two toasts).
//   Esc        onEscStop, a capture-phase keydown listener App.tsx registers: Esc sends STOP unless the robot is known
//              to be idle.  An unknown OpMode state and the first 2 s after Kinetic sent INIT or START count as running
//              (the fail-safe).  It also works while typing in a text field, a dialog, or the Code Editor, and never
//              calls preventDefault, so the page still gets the key.  With the link lost while an OpMode may have been
//              running, Esc shows sendStop's "Not connected" notice, so a lost link is never silent.  Drive Station's
//              STOP button flashes on ESC_STOP_EVENT.
//
// The decisions are pure (autoStopDue, escStopAction) and tested in tests/autoStop.test.mjs.
import type { OpModeStateMsg } from '@shared/protocol';
import { robotNowMs, useRobot } from './store';
import { sendStop } from './stopOpMode';
import { isIdleOpMode, isIdleState } from './opMode';
import { notify } from '../components/toast';
import { getSeasonTiming, secondsWords } from '../lib/season';
import { migrateAutoStopSetting, peekAutoStopAuto } from '../lib/appSettings';
import { usePracticeClock } from '../practice/clockStore';

/** A backup to the robot clock: this long after the AUTO period should have ended (by the laptop's clock), STOP. */
export const AUTO_STOP_BACKUP_MS = 2000;
/** Esc counts the OpMode as running this long after Kinetic sent INIT or START (its state may not have arrived yet). */
export const ESC_FRESH_MS = 2000;
/** Fired on window when Esc sent STOP or showed the "Not connected" notice (Drive Station flashes its STOP button). */
export const ESC_STOP_EVENT = 'kinetic:esc-stop';

// ------------------------------------------------------------------------------------------------ pure decisions

export interface AutoStopInput {
  /** The app setting `autoStopAuto`. */
  enabled: boolean;
  /** A "Start in 5 s" run owns this run's STOP. */
  claimed: boolean;
  /** A practice match runs (its runtime sends the STOPs). */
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
  /** The last thing known before the link dropped: an OpMode may have been running (INIT, RUNNING, or unknown). */
  lostWhileActive: boolean;
}

/** What Esc does: send STOP, show the "Not connected" notice, or nothing (the robot is known to be idle). */
export function escStopAction(i: EscInput): 'stop' | 'notice' | 'none' {
  if (i.source !== 'live') return 'none';
  if (!i.connected) return i.lostWhileActive ? 'notice' : 'none';
  const fresh = i.sentAgoMs != null && i.sentAgoMs >= 0 && i.sentAgoMs < ESC_FRESH_MS;
  const idle = i.state != null && (i.state.state === 'STOPPED' || isIdleOpMode(i.state.name));
  return !idle || fresh ? 'stop' : 'none';
}

// ------------------------------------------------------------------------------------------------ claims

let claims = 0;

/** Holds off the auto-stop while a timed run owns its STOP.  Returns the release (safe to call more than once). */
export function claimAutoStop(): () => void {
  claims += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    claims -= 1;
    tickAutoStop();
  };
}

// ------------------------------------------------------------------------------------------------ run time

let doneTs: number | null = null;
let seen: { ts: number; at: number } | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let sentAt: number | null = null;
let lostWhileActive = false;

const linkLive = (r: ReturnType<typeof useRobot.getState>) => r.status === 'connected' && r.source === 'live' && !r.competitionLocal;

/** One look at the robot: sends the auto-stop when it is due, and keeps the 10 Hz check running only while needed. */
export function tickAutoStop(now: number = performance.now()): void {
  const r = useRobot.getState();
  const st = r.opModeState;
  const live = linkLive(r);
  if (live && st?.state === 'RUNNING' && seen?.ts !== st.ts) seen = { ts: st.ts, at: now };
  const flavor = st ? r.opModes.find((o) => o.name === st.name)?.flavor : undefined;
  const autoS = getSeasonTiming().autoS;
  const due = autoStopDue({
    enabled: peekAutoStopAuto(),
    claimed: claims > 0,
    practiceBusy: usePracticeClock.getState().clock.status === 'running',
    linkLive: live,
    state: st,
    flavor,
    autoS,
    robotNow: robotNowMs(),
    seenForMs: seen && st && seen.ts === st.ts ? now - seen.at : null,
    doneTs,
  });
  if (due && st) {
    doneTs = st.ts;
    notify(`Autonomous reached ${secondsWords(autoS)}: STOP sent.`, 'info');
    void sendStop();
  }
  const watch = live && st?.state === 'RUNNING' && flavor === 'AUTONOMOUS' && doneTs !== st.ts;
  if (watch && timer == null) {
    timer = setInterval(() => tickAutoStop(), 100);
    (timer as unknown as { unref?: () => void }).unref?.();
  } else if (!watch && timer != null) {
    clearInterval(timer);
    timer = null;
  }
}

/** The Esc listener (App.tsx, capture phase).  Never prevents the key: the page and the focused field still get it. */
export function onEscStop(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || e.repeat) return;
  const r = useRobot.getState();
  const action = escStopAction({
    source: r.source,
    connected: r.status === 'connected',
    state: r.opModeState,
    sentAgoMs: sentAt == null ? null : performance.now() - sentAt,
    lostWhileActive,
  });
  if (action === 'none') return;
  // sendStop sends STOP, or (not connected) shows "Not connected to the robot. Use the Driver Station to stop the robot."
  void sendStop();
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(ESC_STOP_EVENT));
  }
}

/** Notes what Esc needs while the live link is up: whether an OpMode may be running if the link drops now. */
function noteLink(): void {
  const r = useRobot.getState();
  if (r.status !== 'connected' || r.source !== 'live') return;
  const fresh = sentAt != null && performance.now() - sentAt < ESC_FRESH_MS;
  lostWhileActive = r.opModeState == null || !isIdleState(r.opModeState) || fresh;
}

// Kinetic's own INIT and START (every page sends them through the store's opMode): Esc treats the next 2 s as running.
const baseOpMode = useRobot.getState().opMode;
if (typeof baseOpMode === 'function') {
  useRobot.setState({
    opMode: (action, name) => {
      if (action !== 'stop') sentAt = performance.now();
      return baseOpMode(action, name);
    },
  });
}

useRobot.subscribe((s, p) => {
  if (s.status !== p.status || s.source !== p.source || s.opModeState !== p.opModeState) noteLink();
  if (s.status !== p.status || s.source !== p.source || s.opModeState !== p.opModeState || s.opModes !== p.opModes || s.competitionLocal !== p.competitionLocal) {
    tickAutoStop();
  }
});
usePracticeClock.subscribe((s, p) => {
  if (s.clock !== p.clock) tickAutoStop();
});
void migrateAutoStopSetting();
noteLink();
tickAutoStop();
