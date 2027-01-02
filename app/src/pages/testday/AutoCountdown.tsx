// Test Day's "Start in 5 s" for Autonomous OpModes: a 5 s
// countdown with ticks (useCountdown; any key, a click, gamepad input, blur, a hidden window, leaving the page, or a
// connection change cancels it, and nothing is sent before 0), then START and the run view (RunOverlay, legend
// "opmode").  While START is on its way or the OpMode runs, any key, a click, blur, a hidden window, leaving the page, or
// unmount sends OpMode STOP, and STOP is forced when the season's Autonomous period ends (useSeasonTiming().autoS, never
// a fixed number; a backup timer covers a robot clock that is not known yet).  It is offered only for an Autonomous in
// INIT, never with "Require holding the button" or in competition mode, and after the Practice stop drill once per app
// session.  TeleOp shows no "Start in 5 s", and START stays instant everywhere.
//
// One timed run at a time: TimedAutoHost (mounted once, by the side panel) owns the countdown, the run, and the view;
// each StartIn5 button asks it through the small store below.  OpModeRunner.tsx's exported helpers and words are reused.
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { OpModeInfo } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { useNotResponding } from '../../robot/reach';
import { OFF_NOT_RESPONDING } from '../../robot/opMode';
import { useCompetitionOff } from '../../robot/selectors';
import { useSeasonTiming } from '../../lib/season';
import { Icon } from '../../components/icons';
import { notify, useStopToast } from '../../components/toast';
import {
  OPMODE_CONNECTION_LOST,
  OPMODE_ENDED,
  OPMODE_NOT_STARTED,
  OPMODE_START_FAILED,
  OPMODE_STOP_BUTTON,
  OPMODE_STOP_FAILED,
  OPMODE_STOPPING,
  TIMED_BACKUP_S,
  TIMED_HOLD_OFF,
  TIMED_LINGER_MS,
  TIMED_START_S,
  TIMED_START_WAIT_MS,
  TIMED_STOP_RETRIES,
  TIMED_STOP_RETRY_MS,
  opModeStopReason,
  timedViewState,
  useOpModeActions,
  useStateElapsed,
} from '../../components/OpModeRunner';
import { useCancelInputs, useCountdown } from '../../tuning/useCountdown';
import { RunOverlay } from '../../tuning/RunOverlay';
import { CANCELLED_TEXT, COUNTDOWN_PAUSED, REFUSE_FOCUS, STOP_REASON_BLUR, STOP_REASON_HIDDEN, startFocusOk, type RunViewState } from '../../tuning/runModel';
import { getRunSettings, practicedThisSession, useRunSession, useRunSettings } from '../../tuning/runSettings';
import { playCue } from '../../tuning/runCues';
import { PracticeStop } from '../../tuning/PracticeStop';
import { autoPeriodOver, periodOverText, timedAutoState } from './timedAutoStart';
import { AUTO_STOP_RESEND_MS, claimAutoStop, oweStop } from '../../robot/autoStop';
import { sendStop as sendAppStop } from '../../robot/stopOpMode';

type Phase = 'counting' | 'starting' | 'running' | 'ended';

interface AutoRun {
  /** Which run it is: a late answer or a retry of an older run never touches this one. */
  id: number;
  name: string;
  /** Its opModeState.ts, once the robot reports it RUNNING. */
  ts?: number;
  /** The Autonomous period at the start, in seconds (the forced STOP). */
  autoS: number;
  phase: Phase;
  end?: RunViewState;
  reason?: string | null;
  /** Why the app sent STOP, when it did. */
  stopReason?: string;
  /** The last STOP was refused or timed out (any later stop input sends it again). */
  stopFailed?: boolean;
  /** STOP was sent because the period ended. */
  periodStop?: boolean;
}

const useAutoRun = create<{ run: AutoRun | null; request: ((name: string, startKey: string | null) => void) | null }>(() => ({ run: null, request: null }));

const liveRun = (t: AutoRun | null) => !!t && (t.phase === 'starting' || t.phase === 'running');

/** The "Start in 5 s" state for an OpMode, from the season, the run options, competition mode, and the drill. */
export function useTimedAutoState(flavor: string | null | undefined): ReturnType<typeof timedAutoState> {
  const autoS = useSeasonTiming().autoS;
  const competition = useCompetitionOff();
  const requireHold = useRunSettings().requireHold;
  const practiced = useRunSession((s) => s.practicedThisSession);
  return timedAutoState({ flavor, autoS, competition, requireHold, practiced });
}

/** "Start in 5 s" beside START for an Autonomous in INIT (nothing for a TeleOp, with "Require holding", or in competition). */
export function StartIn5({ op, small, off }: { op: Pick<OpModeInfo, 'name' | 'flavor'>; small?: boolean; off?: boolean }) {
  const st = useTimedAutoState(op.flavor);
  const run = useAutoRun((s) => s.run);
  const request = useAutoRun((s) => s.request);
  const quiet = useNotResponding();
  const lastKey = useRef<string | null>(null);
  if (st === 'off' || st === 'hold') return null;
  return (
    <button
      type="button"
      className={`btn go op-keep${small ? ' small' : ''}`}
      disabled={off || st !== 'ready' || quiet || !!run || !request}
      onKeyDown={(e) => (lastKey.current = e.key)}
      onClick={(e) => request?.(op.name, e.detail === 0 && lastKey.current === 'Enter' ? 'Enter' : null)}
      title={quiet ? OFF_NOT_RESPONDING : st === 'practice' ? 'Practice stopping once first, in the Live robot panel' : `Start ${op.name} after a ${TIMED_START_S} second countdown`}
      data-testday-start-in
    >
      <Icon name="play" size={small ? 12 : 14} /> Start in {TIMED_START_S} s
    </button>
  );
}

/** Under the side panel's START: why "Start in 5 s" is off, or the Practice stop drill it needs first. */
export function StartIn5Note({ flavor }: { flavor: string | null | undefined }) {
  const st = useTimedAutoState(flavor);
  if (st === 'hold') return <p className="hint" style={{ margin: 0, overflowWrap: 'anywhere' }}>{TIMED_HOLD_OFF}</p>;
  if (st === 'practice') return <PracticeStop compact />;
  return null;
}

/** The one owner of Test Day's timed Autonomous run: the countdown, START at 0, the stops, and the run view. */
export function TimedAutoHost() {
  const connected = useRobot((s) => s.status === 'connected');
  const state = useRobot((s) => s.opModeState);
  const active = state && state.name && !state.name.startsWith('$') && state.state !== 'STOPPED' ? state : null;
  const running = active?.state === 'RUNNING';
  const { act } = useOpModeActions();
  const countdown = useCountdown();
  const stopToast = useStopToast(); // the run view shows it, in place of "Stopping." and of "did not confirm STOP"
  const [timed, setTimedState] = useState<AutoRun | null>(null);
  const timedRef = useRef<AutoRun | null>(null);
  const setTimed = (t: AutoRun | null) => {
    timedRef.current = t;
    setTimedState(t);
    useAutoRun.setState({ run: t });
  };
  const patch = (p: Partial<AutoRun>) => {
    const t = timedRef.current;
    if (t) setTimed({ ...t, ...p });
  };
  const timedLive = liveRun(timed);
  useEffect(() => (timedLive ? claimAutoStop() : undefined), [timedLive]); // this run owns its STOP (robot/autoStop.ts)
  const elapsed = useStateElapsed(timedLive);
  /** The last STOP, while it waits for its answer.  `pressed`: false when nobody pressed it (it can only end this run). */
  const stopInFlight = useRef<{ pressed: boolean } | null>(null);
  const periodSent = useRef(false);
  const retries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const runIds = useRef(0);

  /**
   * Sends OpMode STOP; a refused STOP shows in the view.  Every stop input sends it at once, also while an earlier one
   * waits for its answer (the last one's answer counts).  Nobody is at the laptop, so it is sent again in a moment while
   * that same run still runs.  `auto`: nobody pressed it (that repeat too), so it ends only that run, and it waits for
   * one on its way.
   */
  const sendStop = (auto = false) => {
    if (auto && stopInFlight.current) return;
    const t = timedRef.current;
    const id = t?.id;
    const mine = (stopInFlight.current = { pressed: !auto });
    void act('stop', undefined, auto && t ? { name: t.name, ts: t.ts } : undefined).then((ok) => {
      if (timedRef.current?.id !== id || stopInFlight.current !== mine) return;
      stopInFlight.current = null;
      if (!liveRun(timedRef.current)) return;
      patch({ stopFailed: !ok });
      clearTimeout(retryTimer.current);
      if (retries.current >= TIMED_STOP_RETRIES) return;
      retries.current += 1;
      retryTimer.current = setTimeout(() => timedRef.current?.id === id && liveRun(timedRef.current) && sendStop(true), ok ? AUTO_STOP_RESEND_MS : TIMED_STOP_RETRY_MS);
    });
  };

  const endTimed = (end: RunViewState, reason: string | null) => {
    const t = timedRef.current;
    if (!t || t.phase === 'ended') return;
    setTimed({ ...t, phase: 'ended', end, reason });
    // a canceled countdown already played its cue (useCountdown)
    if (end !== 'cancelled') playCue(end === 'done' ? 'done' : end === 'fault' ? 'fault' : 'stopped', getRunSettings());
  };

  const stopTimed = (reason: string, held = false) => {
    const t = timedRef.current;
    if (!liveRun(t)) return;
    if (t?.stopReason && held) return; // the auto-repeat of a held key is not a new press
    // Minimizing sends blur, then hidden: only what a person does sends STOP again.
    if (t?.stopReason && !t.stopFailed && (reason === STOP_REASON_BLUR || reason === STOP_REASON_HIDDEN)) return;
    if (!t?.stopReason) patch({ stopReason: reason });
    sendStop();
  };

  const periodStop = () => {
    if (periodSent.current || !liveRun(timedRef.current)) return;
    periodSent.current = true;
    patch({ periodStop: true });
    sendStop(true);
  };

  // Every stop input while START is on its way or the OpMode runs.
  useCancelInputs(timedLive, (i) => stopTimed(opModeStopReason(i), i.via === 'key' && i.repeat));

  // START answered: running once the robot reports it; ended when the OpMode stops or the connection is lost.
  const phase = timed?.phase;
  useEffect(() => {
    const t = timedRef.current;
    if (!t) return;
    if (liveRun(t) && !connected) {
      oweStop(t.name, t.ts ?? null, false);
      endTimed('fault', OPMODE_CONNECTION_LOST);
    } else if (t.phase === 'starting' && running && active?.name === t.name) {
      patch({ phase: 'running', ts: active.ts });
    } else if (t.phase === 'starting' && !active) {
      endTimed(t.stopReason ? 'stopped' : 'done', t.stopReason ?? OPMODE_ENDED);
    } else if (t.phase === 'running' && !(running && active?.name === t.name)) {
      endTimed(t.stopReason ? 'stopped' : 'done', t.stopReason ?? (t.periodStop ? periodOverText(t.autoS) : OPMODE_ENDED));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, running, active?.name, connected]);

  // The forced STOP at the end of the Autonomous period (robot clock), and a backup timer for an unknown clock.
  useEffect(() => {
    const t = timedRef.current;
    if (t?.phase === 'running' && autoPeriodOver(elapsed, t.autoS)) periodStop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elapsed, phase]);
  useEffect(() => {
    const t = timedRef.current;
    if (phase !== 'running' || !t) return;
    const h = setTimeout(() => periodStop(), (t.autoS + TIMED_BACKUP_S) * 1000);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // START sent but the OpMode never reported RUNNING: send STOP.
  useEffect(() => {
    if (phase !== 'starting') return;
    const h = setTimeout(() => {
      const t = timedRef.current;
      if (t?.phase !== 'starting') return;
      void act('stop', undefined, { name: t.name });
      oweStop(t.name, null, true);
      endTimed(t.stopReason ? 'stopped' : 'fault', t.stopReason ?? OPMODE_NOT_STARTED);
    }, TIMED_START_WAIT_MS);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // A canceled countdown shows as ended; the ended view closes by itself after a moment.
  useEffect(() => {
    if (countdown.state !== 'cancelled' || timedRef.current?.phase !== 'counting') return;
    endTimed('cancelled', countdown.reason ?? CANCELLED_TEXT);
    // nobody may be looking when the computer wakes up: the message stays after the view closes
    if (countdown.reason === COUNTDOWN_PAUSED) notify(COUNTDOWN_PAUSED, 'warn');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdown.state, countdown.reason]);
  useEffect(() => {
    if (phase !== 'ended') return;
    const h = setTimeout(() => dismiss(), TIMED_LINGER_MS);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // Unmount (leaving Test Day, closing the checklist) sends STOP for a run still going.
  useEffect(
    () => () => {
      const t = timedRef.current;
      timedRef.current = null; // a late answer must not bring the run back into the store
      if (t && liveRun(t)) {
        if (!stopInFlight.current?.pressed) void sendAppStop();
        oweStop(t.name, t.ts ?? null, true);
      }
      useAutoRun.setState({ run: null, request: null });
    },
    [],
  );

  function dismiss() {
    const t = timedRef.current;
    if (liveRun(t)) return;
    if (t?.phase === 'counting') countdown.cancel();
    setTimed(null);
    countdown.reset();
  }

  /** The start gate: at the click, every second, and at 0 (focus included). */
  function gate(name: string): string | null {
    const st = useRobot.getState();
    if (st.status !== 'connected') return 'The robot is not connected.';
    if (st.notResponding) return `${OFF_NOT_RESPONDING}.`;
    if (getRunSettings().requireHold) return TIMED_HOLD_OFF;
    const os = st.opModeState;
    if (!os || os.name !== name || os.state !== 'INIT') return `${name} is no longer in INIT. Press INIT again.`;
    if (typeof document !== 'undefined' && !startFocusOk(document)) return REFUSE_FOCUS;
    return null;
  }

  // Each StartIn5 asks through the store; the newest host's start is the one used.
  const autoS = useSeasonTiming().autoS;
  const startRef = useRef<(name: string, startKey: string | null) => void>(() => undefined);
  startRef.current = (name, startKey) => {
    const r = useRobot.getState();
    const flavor = r.opModes.find((o) => o.name === name)?.flavor;
    const competition = r.competitionLocal || (r.competitionRobot != null && r.status !== 'connected');
    if (timedRef.current || timedAutoState({ flavor, autoS, competition, requireHold: getRunSettings().requireHold, practiced: practicedThisSession() }) !== 'ready') return;
    stopInFlight.current = null;
    periodSent.current = false;
    retries.current = 0;
    setTimed({ id: ++runIds.current, name, autoS, phase: 'counting' });
    countdown.start({
      seconds: TIMED_START_S,
      gate: () => gate(name),
      label: `Start ${name}`,
      instruction: 'Step back from the robot.',
      startKey,
      onFire: () => {
        if (timedRef.current?.phase !== 'counting') return;
        patch({ phase: 'starting' });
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
  };
  useEffect(() => {
    const request = (name: string, startKey: string | null) => startRef.current(name, startKey);
    useAutoRun.setState({ request });
    return () => {
      if (useAutoRun.getState().request === request) useAutoRun.setState({ request: null });
    };
  }, []);

  if (!timed) return null;
  return (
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
      capS={timed.autoS}
      legend="opmode"
      reason={timed.phase === 'ended' ? (timed.reason ?? null) : null}
      lines={timed.phase === 'ended' ? [] : [`STOP is sent when the ${timed.autoS} second period ends.`]}
      graph={false}
      onStop={() => (timed.phase === 'counting' ? countdown.cancel() : stopTimed(OPMODE_STOP_BUTTON))}
      onDismiss={dismiss}
    />
  );
}
