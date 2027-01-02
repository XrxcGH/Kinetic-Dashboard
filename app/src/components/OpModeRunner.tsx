// OpMode controls used by the ready-made pages: a list of OpModes (filtered by flavor) with INIT -> START -> STOP,
// the run state, and a countdown for autonomous (`countdownSec`, the season's AUTO period from the caller).  The STOP at
// the end of that period is the app-wide auto-stop (robot/autoStop.ts); "Send STOP when the time reaches 0" is a second
// view of its one setting (autoStopAuto), and the runner sends its own period STOP only for a "Start in 5 s" run.  Also a
// one-line quick runner for a named OpMode.  Under an Autonomous with an `autoTransition` (the TeleOp the robot
// queues when it ends), the runner says "Then TeleOp: <name>".
//
// One person: where the runner has an automatic STOP (`countdownSec`, the Autonomous page),
// "Start in 5 s" under More sends START after a countdown (useCountdown: ticks, and any key, a click, blur, a hidden
// window, or leaving the page cancels it; nothing is sent before 0).  For that run the STOP at 0 is forced on (the runner
// sends it, with its retries and message, and holds claimAutoStop() so the app-wide auto-stop stays out of it), and the
// run view (RunOverlay, legend "opmode") stays open: any key, a click, blur, a hidden window, leaving the page, or
// unmount sends OpMode STOP (again on every later input while STOP is not confirmed).  Like a test card's first start, it
// asks for the Practice stop drill once per app session, and it is off while "Require holding the button" is on.  A lost
// connection says plainly that STOP may not have reached the robot, and STOP is sent again if it reconnects while that
// OpMode runs.  A TeleOp runner (no `countdownSec`) never offers it, and START stays instant everywhere.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { OpModeFlavor, OpModeInfo, OpModeRun } from '@shared/protocol';
import { robotNowMs, useRobot } from '../robot/store';
import { notify, useStopToast } from './toast';
import { useInterval } from '../lib/hooks';
import { usePersistentState } from '../lib/storage';
import { useAutoStopAuto } from '../lib/appSettings';
import { AUTO_STOP_RESEND_MS, claimAutoStop, oweStop, useEscStops } from '../robot/autoStop';
import { opModeGroups } from '../lib/opModeOrder';
import { notifyOpModeFailed, pressOpMode, sendStop } from '../robot/stopOpMode';
import { OFF_NOT_RESPONDING, opModeButtonTitles } from '../robot/opMode';
import { initSwapText, pickOpMode, useConfirmInit, useInitSwap } from '../robot/initGuard';
import { UseInit } from './UseInit';
import { useNotResponding } from '../robot/reach';
import { useUnknownOpMode } from '../robot/lastOpMode';
import { useCompetitionOffKind } from './notConnected';
import { Icon, InlineState } from './panelKit';
import { AutoNoticeCallout } from './AutoNoticeCallout';
import { useAutoNotice } from '../robot/autoNotice';
import { Callout } from './pageKit';
import { LINE_ICONS, LineIcon } from './LineIcon';
import { useCancelInputs, useCountdown, type CancelInput } from '../tuning/useCountdown';
import { RunOverlay } from '../tuning/RunOverlay';
import {
  COUNTDOWN_PAUSED,
  LEGENDS,
  POWER_OFF,
  CANCELLED_TEXT,
  REFUSE_FOCUS,
  STOP_REASON_BLUR,
  STOP_REASON_CLICK,
  STOP_REASON_GAMEPAD,
  STOP_REASON_HIDDEN,
  STOP_REASON_KEY,
  STOP_REASON_LEFT,
  isEscKey,
  startFocusOk,
  type RunViewState,
} from '../tuning/runModel';
import { getRunSettings, practicedThisSession, useRunSession, useRunSettings } from '../tuning/runSettings';
import { playCue } from '../tuning/runCues';
import { PracticeStop } from '../tuning/PracticeStop';
import './panelKit.css';

type Busy = '' | 'init' | 'start' | 'stop';

/** The TeleOp an Autonomous queues when it ends (its `autoTransition`, trimmed), or null (not an Autonomous, or none). */
export function autoTransitionOf(info: Pick<OpModeInfo, 'flavor' | 'autoTransition'> | null | undefined): string | null {
  if (!info || info.flavor !== 'AUTONOMOUS') return null;
  const t = typeof info.autoTransition === 'string' ? info.autoTransition.trim() : '';
  return t || null;
}

/** "Then TeleOp: <name>" under an Autonomous that queues a TeleOp, in words with an arrow icon; nothing otherwise. */
export function AutoTransitionLine({ info, id }: { info: Pick<OpModeInfo, 'flavor' | 'autoTransition'> | null | undefined; id?: string }) {
  const next = autoTransitionOf(info);
  if (!next) return null;
  return (
    <span
      id={id}
      className="hint sp-auto-transition"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, overflowWrap: 'anywhere' }}
      title={`When this Autonomous ends, the robot queues ${next} as the next TeleOp.`}
    >
      <span style={{ display: 'inline-flex', flex: 'none' }}>
        <LineIcon d={LINE_ICONS.chevron} size={12} className="sp-auto-transition-ic" />
      </span>
      <span>Then TeleOp: {next}</span>
    </span>
  );
}

export function useOpModeActions() {
  const [busy, setBusy] = useState<Busy>('');
  /** `run`: only for a STOP that nobody pressed.  It never makes the STOP button busy, so a person can press it meanwhile. */
  async function act(action: 'init' | 'start' | 'stop', name?: string, run?: OpModeRun) {
    if (!run) setBusy(action);
    try {
      const r = await pressOpMode(action, name, run);
      if (!r.ok) notifyOpModeFailed(action, r.error ?? '');
      return r.ok;
    } catch (e) {
      notifyOpModeFailed(action, e);
      return false;
    } finally {
      if (!run) setBusy('');
    }
  }
  return { busy, act };
}

/** Seconds since the current OpMode state began (robot clock), updated ~10x per second while active. */
export function useStateElapsed(active: boolean): number {
  const st = useRobot((s) => s.opModeState);
  const [, force] = useState(0);
  useInterval(() => force((n) => n + 1), active ? 100 : null);
  if (!st) return 0;
  const now = robotNowMs();
  return now > 0 ? Math.max(0, (now - st.ts) / 1000) : 0;
}

// ------------------------------------------------------------------------------------------------ timed start (one person)

/** "Start in 5 s": the countdown before START. */
export const TIMED_START_S = 5;
/** The run view stays this long after the OpMode ended, then closes by itself (any key or click closes it sooner). */
export const TIMED_LINGER_MS = 3000;
/** START was sent but the OpMode never reported RUNNING within this long: the app sends STOP and says so. */
export const TIMED_START_WAIT_MS = 5000;
/** A backup to the robot clock: this long after the period should have ended, STOP is sent if the OpMode still runs. */
export const TIMED_BACKUP_S = 2;
/** A timed run's STOP that failed is sent again after this long (one that was answered but did not end the run: after
 *  AUTO_STOP_RESEND_MS), at most TIMED_STOP_RETRIES times per run. */
export const TIMED_STOP_RETRY_MS = 1000;
export const TIMED_STOP_RETRIES = 5;
export const OPMODE_STOP_BUTTON = 'Stopped with STOP.';
export const OPMODE_STOP_ESC = 'Stopped with Esc.';
export const OPMODE_STOP_CONNECTION = 'Stopped: the connection to the robot changed.';
export const OPMODE_NOT_STARTED = 'The robot did not report that the OpMode started, so STOP was sent.';
export const OPMODE_ENDED = 'The OpMode ended.';
export const OPMODE_STOPPING = 'Stopping.';
export const OPMODE_STOP_FAILED = 'The robot did not confirm STOP. Press STOP on the Driver Station.';
export const OPMODE_START_FAILED = 'The robot did not confirm START. Check the robot, then try again.';
export const OPMODE_CONNECTION_LOST =
  'The connection to the robot was lost, so STOP may not have reached it. Press STOP on the Driver Station. Kinetic sends STOP again if it reconnects while the OpMode runs.';
export const TIMED_HOLD_OFF = 'Start in 5 s is off while "Require holding the button" is on.';

/** "Start in 5 s" is offered only where the runner has an automatic STOP (`countdownSec`, the Autonomous page). */
export function timedStartOffered(countdownSec: number | null | undefined): boolean {
  return typeof countdownSec === 'number' && Number.isFinite(countdownSec) && countdownSec > 0;
}

/**
 * The runner sends its own STOP at 0 only for a run started with "Start in 5 s".  Every other Autonomous is stopped by
 * the app-wide auto-stop (robot/autoStop.ts), on every page, so there is one STOP per run.
 */
export function effectiveStopAtZero(timedRun: boolean): boolean {
  return timedRun;
}

/** Why a stop input ends a timed OpMode run: every input stops it (any key, a click, blur, hidden, leave, the pad). */
export function opModeStopReason(i: CancelInput): string {
  switch (i.via) {
    case 'key':
      return isEscKey(i.key) ? OPMODE_STOP_ESC : STOP_REASON_KEY;
    case 'click':
      return i.onStop ? OPMODE_STOP_BUTTON : STOP_REASON_CLICK;
    case 'gamepad':
      return STOP_REASON_GAMEPAD;
    case 'blur':
      return STOP_REASON_BLUR;
    case 'hidden':
      return STOP_REASON_HIDDEN;
    case 'leave':
      return STOP_REASON_LEFT;
    case 'connection':
      return OPMODE_STOP_CONNECTION;
  }
}

/** Stop reasons the person did not press: the note stays under the runner after the run view closes. */
const UNPRESSED_STOPS: readonly string[] = [STOP_REASON_BLUR, STOP_REASON_HIDDEN, STOP_REASON_LEFT, OPMODE_STOP_CONNECTION, COUNTDOWN_PAUSED];

type TimedPhase = 'counting' | 'starting' | 'running' | 'ended';

interface TimedRun {
  /** Which run it is: a late answer or a retry of an older run never touches this one. */
  id: number;
  name: string;
  phase: TimedPhase;
  /** Its opModeState.ts, once the robot reports it RUNNING. */
  ts?: number;
  /** How it ended (phase ended). */
  end?: RunViewState;
  reason?: string | null;
  /** Why the app stopped it (sent STOP), when it did. */
  stopReason?: string;
  /** The last STOP the app sent was refused or timed out (any later stop input sends it again). */
  stopFailed?: boolean;
  /** The app sent STOP because the period ended (kept on the run, since `stopSent` resets when the OpMode stops). */
  periodStop?: boolean;
}

/** The run view's state for a timed run. */
export function timedViewState(t: Pick<TimedRun, 'phase' | 'end'>): RunViewState {
  if (t.phase === 'counting') return 'counting';
  if (t.phase === 'ended') return t.end ?? 'done';
  return 'running';
}

export function OpModeRunner({
  flavor,
  countdownSec,
  storageKey,
  title,
}: {
  flavor?: OpModeFlavor;
  countdownSec?: number;
  storageKey: string;
  title?: string;
}) {
  const opModes = useRobot((s) => s.opModes);
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const quiet = useNotResponding();
  const controlOn = useRobot((s) => s.hello?.features.opmodeControl);
  const competition = !!useCompetitionOffKind();
  const unknownOp = useUnknownOpMode();
  const [selected, setSelected] = usePersistentState<string>(storageKey, '');
  // The app-wide auto-stop's one setting (the checkbox below is a second view of it).
  const [autoStopOn, setAutoStopOn] = useAutoStopAuto();
  const { busy, act } = useOpModeActions();
  const notice = useAutoNotice();
  const list = useMemo(() => opModes.filter((o) => !flavor || o.flavor === flavor), [opModes, flavor]);
  const groups = useMemo(() => opModeGroups(list), [list]);
  const active = state && state.name && state.name !== '$Stop$Robot$' && state.state !== 'STOPPED' ? state : null;
  const running = active?.state === 'RUNNING';
  // An OpMode initialized elsewhere (the Dashboard, the Driver Station) is the one to START here, too.  It never changes
  // `selected`, the person's own choice.
  const inInit = active?.state === 'INIT' && list.some((o) => o.name === active.name) ? active.name ?? '' : '';
  const swap = useInitSwap();
  const { focusRef, confirm } = useConfirmInit<HTMLDivElement>();
  const canStop = useEscStops();
  const stopToast = useStopToast(); // the run view shows it, in place of "Stopping." and of "did not confirm STOP"
  const startReady = !!inInit && !swap;
  const elapsed = useStateElapsed(!!active);
  // The countdown (and the automatic STOP at 0) only applies to an OpMode of this runner's flavor:
  // a TeleOp that is already running must never be stopped by the Autonomous page.
  const activeFlavor = active ? opModes.find((o) => o.name === active.name)?.flavor : undefined;
  const flavorMatches = !flavor || activeFlavor === flavor;
  const remaining = countdownSec != null && running && flavorMatches ? Math.max(0, countdownSec - elapsed) : null;
  const stopSent = useRef(false);

  // "Start in 5 s" (one person): the countdown, then a run view whose stop inputs send OpMode STOP.
  const offered = timedStartOffered(countdownSec);
  const countdown = useCountdown();
  const [timed, setTimedState] = useState<TimedRun | null>(null);
  const timedRef = useRef<TimedRun | null>(null);
  /** Never assigned while rendering: a render can still hold the state from before an update, such as a live run after
   *  it ended with the link. */
  const setTimed = (t: TimedRun | null) => {
    timedRef.current = t;
    setTimedState(t);
  };
  const timedLive = !!timed && (timed.phase === 'starting' || timed.phase === 'running');
  const stopNow = effectiveStopAtZero(timedLive);
  // While a timed run is live, it owns its STOP: the app-wide auto-stop holds off.
  useEffect(() => (timedLive ? claimAutoStop() : undefined), [timedLive]);
  const lastKey = useRef<string | null>(null);
  const runSettings = useRunSettings();
  const practiced = useRunSession((s) => s.practicedThisSession);
  const [moreOpen, setMoreOpen] = usePersistentState<boolean>(storageKey + '.more', false);
  /** Why the last timed run did not end normally (kept under the runner after its view closes; cleared by the next one). */
  const [lastEnd, setLastEnd] = useState<{ end: RunViewState; text: string } | null>(null);
  /** The timed run's last STOP, while it waits for its answer.  `pressed`: false when nobody pressed it (it can only end that run). */
  const stopInFlight = useRef<{ pressed: boolean } | null>(null);
  const stopRetries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const runIds = useRef(0);

  /** Marks the timed run's STOP as confirmed or not (shown in the run view). */
  const setStopFailed = (failed: boolean) => {
    const t = timedRef.current;
    if (!t || (t.phase !== 'starting' && t.phase !== 'running') || !!t.stopFailed === failed) return;
    const next: TimedRun = { ...t, stopFailed: failed };
    setTimed(next);
  };

  /** Notes on the live timed run that the period's STOP was sent (the end reason reads it after the OpMode stops). */
  const markPeriodStop = () => {
    const t = timedRef.current;
    if (!t || (t.phase !== 'starting' && t.phase !== 'running') || t.periodStop) return;
    const next: TimedRun = { ...t, periodStop: true };
    setTimed(next);
  };

  /** The timed run `id`, while START is on its way or it runs. */
  const liveTimed = (id?: number) => {
    const t = timedRef.current;
    return t && (t.phase === 'starting' || t.phase === 'running') && (id == null || t.id === id) ? t : null;
  };

  /**
   * Sends OpMode STOP for the timed run.  Every stop input sends it at once, also while an earlier one waits for its
   * answer (the last one's answer counts).  Nobody is at the laptop, so it is sent again in a moment while that same run
   * still runs.  `auto`: nobody pressed it (that repeat too), so it ends only that run, and it waits for one on its way.
   */
  const sendTimedStop = (auto = false) => {
    const t = timedRef.current;
    const id = t?.id;
    if (auto && stopInFlight.current) return;
    const mine = (stopInFlight.current = { pressed: !auto });
    void act('stop', undefined, auto && t ? { name: t.name, ts: t.ts } : undefined).then((ok) => {
      if (timedRef.current?.id !== id || stopInFlight.current !== mine) return;
      stopInFlight.current = null;
      setStopFailed(!ok);
      clearTimeout(retryTimer.current);
      if (!liveTimed(id) || stopRetries.current >= TIMED_STOP_RETRIES) return;
      stopRetries.current += 1;
      retryTimer.current = setTimeout(() => liveTimed(id) && sendTimedStop(true), ok ? AUTO_STOP_RESEND_MS : TIMED_STOP_RETRY_MS);
    });
  };

  useEffect(() => {
    stopSent.current = false;
  }, [active?.ts]);
  useEffect(() => {
    if (remaining === 0 && stopNow && !stopSent.current) {
      stopSent.current = true;
      markPeriodStop();
      sendTimedStop(true);
      // a timed run's view says it itself
      if (!liveTimed()) notify(`Autonomous period over (${countdownSec} s): STOP sent.`, 'info');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, stopNow, countdownSec]);

  /** Ends the timed run view with a state and a reason (it lingers, then closes). */
  const endTimed = (end: RunViewState, reason: string | null) => {
    const t = timedRef.current;
    if (!t || t.phase === 'ended') return;
    const next: TimedRun = { ...t, phase: 'ended', end, reason };
    setTimed(next);
    // only a fault, or a stop nobody pressed (focus, hidden, left, connection), stays under the runner
    setLastEnd(reason && (end === 'fault' || UNPRESSED_STOPS.includes(reason)) ? { end, text: reason } : null);
    // a canceled countdown already played its cue (useCountdown)
    if (end !== 'cancelled') playCue(end === 'done' ? 'done' : end === 'fault' ? 'fault' : 'stopped', getRunSettings());
  };

  /** A stop input during a timed run: remember the first reason, and send OpMode STOP (again while it is unconfirmed). */
  const stopTimed = (reason: string, held = false) => {
    const t = timedRef.current;
    if (!t || (t.phase !== 'starting' && t.phase !== 'running')) return;
    if (t.stopReason && held) return; // the auto-repeat of a held key is not a new press
    // Minimizing sends blur, then hidden: only what a person does sends STOP again.
    if (t.stopReason && !t.stopFailed && UNPRESSED_STOPS.includes(reason)) return;
    if (!t.stopReason) {
      const next: TimedRun = { ...t, stopReason: reason };
      setTimed(next);
    }
    sendTimedStop();
  };

  // Every stop input while START is on its way or the OpMode runs (any key, a click, blur, hidden, leave, the pad).
  useCancelInputs(timedLive, (i) => stopTimed(opModeStopReason(i), i.via === 'key' && i.repeat));

  // START was answered: the run counts as running once the robot reports it; it ends when the OpMode stops.
  const timedPhase = timed?.phase;
  const timedName = timed?.name;
  useEffect(() => {
    const t = timedRef.current;
    if (!t) return;
    const live = t.phase === 'starting' || t.phase === 'running';
    if (live && !connected) {
      // the store clears the OpMode state on a disconnect: the OpMode may still run, and the STOP may not have arrived
      oweStop(t.name, t.ts ?? null, false);
      endTimed('fault', OPMODE_CONNECTION_LOST);
    } else if (t.phase === 'starting' && running && active?.name === t.name) {
      const next: TimedRun = { ...t, phase: 'running', ts: active.ts };
      setTimed(next);
    } else if (t.phase === 'starting' && !active) {
      // it ended before RUNNING was seen: a STOP during the start, or a very short OpMode
      if (t.stopReason) endTimed('stopped', t.stopReason);
      else endTimed('done', OPMODE_ENDED);
    } else if (t.phase === 'running' && !(running && active?.name === t.name)) {
      if (t.stopReason) endTimed('stopped', t.stopReason);
      else endTimed('done', t.periodStop ? `Autonomous period over (${countdownSec} s): STOP sent.` : OPMODE_ENDED);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timedPhase, timedName, running, active?.name, connected]);

  // A backup to the robot clock (it reads 0 until the clock offset is known): shortly after the period should have
  // ended, STOP is sent if the OpMode still runs.
  useEffect(() => {
    if (timedPhase !== 'running' || countdownSec == null) return;
    const h = setTimeout(
      () => {
        const t = timedRef.current;
        const os = useRobot.getState().opModeState;
        if (stopSent.current || t?.phase !== 'running' || os?.name !== t.name || os.state !== 'RUNNING') return;
        stopSent.current = true;
        markPeriodStop();
        sendTimedStop(true);
      },
      (countdownSec + TIMED_BACKUP_S) * 1000,
    );
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timedPhase, countdownSec]);

  // START sent but the OpMode never reported RUNNING: send STOP (a late start never runs without the view).
  useEffect(() => {
    if (timedPhase !== 'starting') return;
    const h = setTimeout(() => {
      const t = timedRef.current;
      if (t?.phase !== 'starting') return;
      void act('stop', undefined, { name: t.name });
      oweStop(t.name, null, true);
      endTimed(t.stopReason ? 'stopped' : 'fault', t.stopReason ?? OPMODE_NOT_STARTED);
    }, TIMED_START_WAIT_MS);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timedPhase]);

  // A countdown that was canceled (an input, the gate, or a refusal at the click) shows as ended.
  useEffect(() => {
    const t = timedRef.current;
    if (countdown.state === 'cancelled' && t?.phase === 'counting') endTimed('cancelled', countdown.reason ?? CANCELLED_TEXT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdown.state, countdown.reason]);

  // The ended view closes by itself after a moment.
  useEffect(() => {
    if (timedPhase !== 'ended') return;
    const h = setTimeout(() => dismissTimed(), TIMED_LINGER_MS);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timedPhase]);

  // Unmount (leaving the page, closing the panel) sends STOP for a timed run that is still going.
  useEffect(
    () => () => {
      const t = timedRef.current;
      timedRef.current = null;
      if (!t || (t.phase !== 'starting' && t.phase !== 'running')) return;
      if (!stopInFlight.current?.pressed) void sendStop();
      oweStop(t.name, t.ts ?? null, true);
    },
    [],
  );

  function dismissTimed() {
    const t = timedRef.current;
    if (t && (t.phase === 'starting' || t.phase === 'running')) return;
    if (t?.phase === 'counting') countdown.cancel();
    setTimed(null);
    countdown.reset();
  }

  /** The start gate: asked at the click, every second, and again at 0 (focus included). */
  function timedGate(name: string): string | null {
    const st = useRobot.getState();
    if (st.status !== 'connected') return 'The robot is not connected.';
    if (st.notResponding) return `${OFF_NOT_RESPONDING}.`;
    const os = st.opModeState;
    if (!os || os.name !== name || os.state !== 'INIT') return `${name} is no longer in INIT. Press INIT again.`;
    if (typeof document !== 'undefined' && !startFocusOk(document)) return REFUSE_FOCUS;
    return null;
  }

  function startTimed(name: string, startKey: string | null) {
    if (!name || timedRef.current || getRunSettings().requireHold || !practicedThisSession()) return;
    setLastEnd(null);
    stopInFlight.current = null;
    stopRetries.current = 0;
    const first: TimedRun = { id: ++runIds.current, name, phase: 'counting' };
    setTimed(first);
    countdown.start({
      seconds: TIMED_START_S,
      gate: () => timedGate(name),
      label: `Start ${name}`,
      instruction: 'Step back from the robot.',
      startKey,
      onFire: () => {
        const t = timedRef.current;
        if (!t || t.phase !== 'counting') return;
        const next: TimedRun = { ...t, phase: 'starting' };
        setTimed(next);
        void act('start', name).then((ok) => {
          // a START that timed out may still have reached the robot: STOP, unless the run already counts as running
          if (ok || timedRef.current?.phase !== 'starting') return;
          void act('stop', undefined, { name });
          oweStop(name, null, true);
          endTimed('fault', OPMODE_START_FAILED);
        });
      },
      // A stop pressed at 0, before the run's own listeners are installed, still stops the OpMode.
      onInputAfterFire: (i) => stopTimed(opModeStopReason(i), i.via === 'key' && i.repeat),
    });
  }

  const sel = selected && list.some((o) => o.name === selected) ? selected : '';
  const selInfo = sel ? list.find((o) => o.name === sel) : undefined;
  const activeInfo = active ? opModes.find((o) => o.name === active.name) : undefined;
  const transitionId = useId();
  const selTransition = autoTransitionOf(selInfo);
  // Kept and shown while the robot does not have it, for example after a restart with other code.
  const missing = !!selected && !sel;
  const titles = opModeButtonTitles({
    connected,
    notResponding: quiet,
    competition,
    controlOn,
    state: active?.state ?? 'STOPPED',
    selected: sel || null,
    inInit: inInit || null,
    missing: missing && opModes.length ? selected : null,
    unconfirmed: swap && inInit,
  });

  const timeTone = remaining == null ? 'muted' : remaining <= 5 ? 'text-stop' : remaining <= 10 ? 'text-warn' : 'text-go';

  return (
    <div className="sp-runner">
      {title && <h3 className="sp-section-title">{title}</h3>}
      <div className="sp-runner-now" style={{ flexWrap: 'wrap' }}>
        {/* Every line here is one line in every state: the buttons under it never move. */}
        <div className="col" style={{ gap: 4, minWidth: 0, flex: '1 1 96px' }}>
          <span className="label">Now</span>
          <span className="sp-runner-name sp-ellipsis" title={active?.name ?? unknownOp ?? ''}>
            {active ? active.name : (unknownOp ?? 'No OpMode')}
          </span>
          <span aria-live="polite">
            {active ? (
              <span className={`badge ${running ? 'ok' : 'info'}`}>{running ? '▶ Running' : '◐ INIT'}</span>
            ) : (
              <span className="badge off">{unknownOp ? (connected ? '? No report yet' : '? Not connected') : '■ Stopped'}</span>
            )}
          </span>
        </div>
        {countdownSec != null && (
          <div className="col" style={{ alignItems: 'flex-end', gap: 2, flex: 'none' }} role="timer" aria-label="Autonomous time left">
            <span className="label">Auto time left</span>
            <span className={`sp-countdown ${timeTone}`}>{(remaining ?? countdownSec).toFixed(1)}</span>
          </div>
        )}
      </div>
      <label className="sp-runner-step">
        <span className="sp-step-num">Step 1 · Choose</span>
        <select
          className="select"
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value);
            pickOpMode(e.target.value);
          }}
          aria-label="OpMode to run"
          aria-describedby={selTransition ? transitionId : undefined}
          disabled={!list.length}
          title={selected || (connected ? 'Choose an OpMode' : 'Connect to the robot to choose an OpMode')}
          style={{ width: '100%', minWidth: 0, textOverflow: 'ellipsis' }}
        >
          <option value="">{list.length || !connected ? 'Choose an OpMode…' : 'No OpModes of this kind'}</option>
          {missing && <option value={selected}>{opModes.length ? `${selected} (not on the robot)` : selected}</option>}
          {groups.map((g) => (
            <optgroup key={g.group || '_'} label={g.label}>
              {g.items.map((o) => (
                <option key={o.name} value={o.name}>
                  {o.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <AutoTransitionLine info={selInfo} id={transitionId} />
      </label>
      <div className="sp-runner-step">
        {/* The warning's own line is under the buttons, where it moves none of them; this one is always in view with them. */}
        {swap && inInit ? (
          <span className="sp-step-num sp-runner-notice sp-runner-swap">
            <span className="sp-ellipsis">▲ Changed elsewhere</span>
            <UseInit key={inInit} name={inInit} title={initSwapText(swap)} onUse={() => confirm(inInit)} />
          </span>
        ) : notice ? <span className="sp-step-num sp-runner-notice">▲ {notice.short}</span> : <span className="sp-step-num">Step 2 · INIT, then START</span>}
        <div ref={focusRef} tabIndex={-1} className="sp-steps" role="group" aria-label="OpMode controls">
          <button className={`btn primary sp-big-btn op-keep ${busy === 'init' ? 'busy' : ''}`} disabled={!sel || !connected || quiet || !!busy || running} onClick={() => (pickOpMode(sel), act('init', sel))} title={titles.init}>
            <Icon name="power" size={18} /> INIT
          </button>
          <button className={`btn go sp-big-btn op-keep ${busy === 'start' ? 'busy' : ''}`} disabled={!startReady || quiet || !!busy} onClick={() => act('start', inInit)} title={titles.start}>
            <Icon name="play" size={18} />
            <span className="sp-start-label">
              START{' '}
              {inInit && <small className="sp-ellipsis">{inInit}</small>}
            </span>
          </button>
          <button className={`btn stop op-stop sp-big-btn op-keep ${busy === 'stop' ? 'busy' : ''}`} disabled={!active && !busy && !canStop} onClick={() => act('stop')} title="Stop the OpMode now">
            <Icon name="stop" size={18} /> STOP
          </button>
        </div>
      </div>
      {swap && inInit && (
        <Callout kind="warn" role="status">
          <p style={{ margin: 0, overflowWrap: 'anywhere' }}>{initSwapText(swap)}</p>
        </Callout>
      )}
      {/* Under the buttons, so it moves none of them. */}
      {active && active.name !== selected && !(swap && inInit) && (
        <span className="hint" style={{ overflowWrap: 'anywhere' }}>
          {active.name} was not picked here.{startReady && ' START runs it.'}
        </span>
      )}
      {active && active.name !== sel && <AutoTransitionLine info={activeInfo} />}
      <AutoNoticeCallout />
      {/* Its own row of the runner (14 px under the buttons, like every other row), at the left edge, hint in words. */}
      {!connected && <InlineState kind="offline" what="its OpModes" title="Waiting for the robot" hint="Connect to the robot to run OpModes. The Driver Station app stays the emergency stop." />}
      {countdownSec != null && (
        <label className="checkbox hint" title={timedLive ? 'Always on for a run started with Start in 5 s' : `Send STOP to an Autonomous OpMode when the ${countdownSec} s period ends, on every page`}>
          <input type="checkbox" checked={timedLive || autoStopOn} disabled={timedLive} onChange={(e) => setAutoStopOn(e.target.checked)} /> Send STOP when the time reaches 0
        </label>
      )}
      {lastEnd && !timed && (
        <Callout kind={lastEnd.end === 'fault' ? 'warn' : 'info'} icon={lastEnd.end === 'fault' ? 'alert' : 'info'} role="status">
          {lastEnd.text}
        </Callout>
      )}
      {offered && (
        <details className="sp-details" open={moreOpen} onToggle={(e) => setMoreOpen((e.target as HTMLDetailsElement).open)}>
          <summary>More</summary>
          <div className="sp-details-body col" style={{ gap: 8, alignItems: 'flex-start', minWidth: 0 }}>
            {runSettings.requireHold ? (
              <span className="hint" style={{ overflowWrap: 'anywhere' }}>
                {TIMED_HOLD_OFF} Use INIT and START above.
              </span>
            ) : (
              <>
                {/* the first timed start of the app session asks for the drill, as a test card's first start does */}
                {!practiced && <PracticeStop compact />}
                <button
                  type="button"
                  className="btn go op-keep"
                  disabled={!startReady || !connected || quiet || !!busy || !!timed || !practiced}
                  onKeyDown={(e) => (lastKey.current = e.key)}
                  onClick={(e) => startTimed(inInit, e.detail === 0 && lastKey.current === 'Enter' ? 'Enter' : null)}
                  title={!practiced ? 'Practice stopping once first' : startReady && connected && !quiet ? `Start ${inInit} after a ${TIMED_START_S} second countdown` : titles.start}
                >
                  <Icon name="play" size={16} /> Start in {TIMED_START_S} s
                </button>
                <span className="hint" style={{ overflowWrap: 'anywhere' }}>
                  For testing alone. START is sent after {TIMED_START_S} seconds, and STOP when the period ends. {LEGENDS.opmode} {POWER_OFF}
                </span>
              </>
            )}
          </div>
        </details>
      )}
      {timed && (
        <RunOverlay
          mode="full"
          state={timedViewState(timed)}
          title={timed.name}
          instruction={
            timed.phase === 'counting'
              ? 'Step back from the robot.'
              : timed.phase === 'ended'
                ? undefined
                : stopToast
                  ? undefined
                  : timed.stopFailed
                    ? OPMODE_STOP_FAILED
                    : timed.stopReason
                      ? OPMODE_STOPPING
                      : timed.phase === 'starting'
                        ? 'Sending START.'
                        : undefined
          }
          secondsLeft={countdown.secondsLeft}
          elapsedS={timed.phase === 'running' ? elapsed : timed.phase === 'starting' ? 0 : undefined}
          capS={countdownSec ?? null}
          legend="opmode"
          reason={timed.phase === 'ended' ? (timed.reason ?? null) : null}
          lines={timed.phase === 'ended' || countdownSec == null ? [] : [`STOP is sent when the ${countdownSec} second period ends.`]}
          graph={false}
          onStop={() => (timed.phase === 'counting' ? countdown.cancel() : stopTimed(OPMODE_STOP_BUTTON))}
          onDismiss={dismissTimed}
        />
      )}
    </div>
  );
}

/** The state of one OpMode in a row with its INIT, START, and STOP: always there and one width, so it moves none of them. */
export function OpModeBadge({ on, running }: { on: boolean; running: boolean }) {
  return (
    <span className={`badge ${!on ? 'off' : running ? 'ok' : 'info'}`} style={{ width: 92, justifyContent: 'center', flex: 'none' }}>
      {!on ? '■ Stopped' : running ? '▶ Running' : '◐ INIT'}
    </span>
  );
}

/** Compact INIT / START / STOP for one named OpMode (e.g. "Flywheel Tuner"), shown only if the robot has it. */
export function OpModeQuick({ name, label }: { name: string; label?: string }) {
  const exists = useRobot((s) => s.opModes.some((o) => o.name === name));
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const quiet = useNotResponding();
  const controlOn = useRobot((s) => s.hello?.features.opmodeControl);
  const competition = !!useCompetitionOffKind();
  const { busy, act } = useOpModeActions();
  // STOP is for whatever runs, also an INIT that the robot has not reported yet.
  const canStop = useEscStops();
  if (!exists) return null;
  const mine = state?.name === name && state.state !== 'STOPPED';
  const running = mine && state?.state === 'RUNNING';
  const titles = opModeButtonTitles({
    connected,
    notResponding: quiet,
    competition,
    controlOn,
    state: mine && state ? state.state : 'STOPPED',
    selected: name,
    inInit: mine ? name : null,
  });
  return (
    <div className="sp-strip" style={{ gap: 8 }} role="group" aria-label={`Run ${name}`}>
      <span className="sp-ellipsis" style={{ fontWeight: 600, maxWidth: 200 }} title={name}>
        {label ?? name}
      </span>
      <OpModeBadge on={mine} running={running} />
      <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <button className={`btn small primary op-keep ${busy === 'init' ? 'busy' : ''}`} disabled={quiet || !!busy || running} onClick={() => act('init', name)} title={titles.init}>
          INIT
        </button>
        <button className={`btn small go op-keep ${busy === 'start' ? 'busy' : ''}`} disabled={quiet || !!busy || !mine || running} onClick={() => act('start', name)} title={titles.start}>
          <Icon name="play" size={13} /> START
        </button>
        <button className={`btn small stop op-stop op-keep ${busy === 'stop' ? 'busy' : ''}`} disabled={!mine && !busy && !canStop} onClick={() => act('stop')} title="Stop the OpMode now">
          <Icon name="stop" size={13} /> STOP
        </button>
      </span>
    </div>
  );
}
