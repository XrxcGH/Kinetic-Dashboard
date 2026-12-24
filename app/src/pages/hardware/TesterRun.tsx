// A motor card's run control: the timed run (one click, a 3 s countdown, then the chosen 1 to 10 s, so one person can
// watch the mechanism), or hold-to-run with "Require holding the button" (Run options).
import { useEffect, useRef, useState } from 'react';
import { DEVICE_TESTER_OPMODE } from '@shared/protocol';
import { robotRequestsBlocked, useRobot } from '../../robot/store';
import { OFF_NOT_RESPONDING } from '../../robot/opMode';
import { useNotResponding } from '../../robot/reach';
import { notify } from '../../components/toast';
import { opModeStopReason } from '../../components/OpModeRunner';
import { useCancelInputs, useCountdown, type CancelInput } from '../../tuning/useCountdown';
import { RunOverlay } from '../../tuning/RunOverlay';
import { isCancelledText, withEscNote } from '../../tuning/escStop';
import { REFUSE_FOCUS, REFUSE_PRACTICE, howToStop, isEscKey, startFocusOk, type RunViewState } from '../../tuning/runModel';
import { getRunSettings, useRunSession, useRunSettings } from '../../tuning/runSettings';
import { playCue } from '../../tuning/runCues';
import { Icon } from '../../components/panelKit';
import { errorText } from '../../lib/text';
import { sendSet } from './testerCommands';

/**
 * Hold-to-run: resends the power (or, in velocity mode, the velocity in ticks/s) every 200 ms while held (dead-man),
 * sends 0 on release.  While `blocked` (the guard's latched fault) the button is disabled and says why; a hold that is
 * running when the fault arrives is let go.
 */
function HoldButton({
  name,
  prop = 'power',
  value,
  valueText,
  onHeld,
  blocked,
  describedBy,
}: {
  name: string;
  prop?: 'power' | 'velocity';
  value: number;
  /** The value as the accessible name says it ("power 0.30", "840 ticks per second"). */
  valueText: string;
  onHeld(h: boolean): void;
  blocked?: boolean;
  describedBy?: string;
}) {
  const [held, setHeld] = useState(false);
  const heldRef = useRef(false);
  const timer = useRef<number | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const quiet = useNotResponding();
  // the prop of the running hold: the release stops what the press started
  const propRef = useRef(prop);
  const release = () => {
    const was = heldRef.current || timer.current != null;
    if (timer.current != null) {
      clearInterval(timer.current);
      timer.current = null;
    }
    heldRef.current = false;
    if (was) {
      const p = propRef.current;
      sendSet(name, p, 0);
      window.setTimeout(() => sendSet(name, p, 0), 120);
      setHeld(false);
      onHeld(false);
    }
  };
  const press = async () => {
    if (heldRef.current) return;
    heldRef.current = true;
    const p = prop;
    propRef.current = p;
    setHeld(true);
    onHeld(true);
    timer.current = window.setInterval(() => sendSet(name, p, valueRef.current), 200);
    try {
      const r = await useRobot.getState().request({ t: 'hwSet', name, prop: p, value: valueRef.current }, 2000);
      if (!r.ok) {
        notify(`${name}: ${r.error ?? 'refused'}`, 'err');
        release();
      }
    } catch (e) {
      notify(`${name}: ${errorText(e)}`, 'err');
      release();
    }
  };
  useEffect(() => {
    const onBlur = () => heldRef.current && release();
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      if (timer.current != null) {
        clearInterval(timer.current);
        timer.current = null;
        sendSet(name, propRef.current, 0);
      }
    };
  }, []);
  useEffect(() => {
    if ((blocked || quiet) && (heldRef.current || timer.current != null)) release();
  }, [blocked, quiet]);
  if (blocked)
    return (
      <button type="button" className="btn sp-hold" disabled aria-describedby={describedBy} title="The guard stopped the tester: press Clear in the fault message first">
        <Icon name="nogo" size={15} /> Clear the fault to run again
      </button>
    );
  return (
    <button
      type="button"
      className={`btn sp-hold ${held ? 'held' : 'primary'}`}
      disabled={quiet}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        void press();
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={() => heldRef.current && release()}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          void press();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') release();
      }}
      aria-pressed={held}
      aria-label={`Hold to run ${name} at ${valueText}`}
      title={quiet ? OFF_NOT_RESPONDING : 'Hold (mouse or Space) to run; let go to stop'}
    >
      <Icon name={held ? 'record' : 'play'} size={15} /> {held ? 'Running: let go to stop' : 'Hold to run'}
    </button>
  );
}

/** The countdown before a timed run sends anything (s). */
export const TESTER_COUNTDOWN_S = 3;
/** A timed run's length (s): 1 to 10, 3 until the card's More sets another. */
export const TESTER_RUN_S = Object.freeze({ min: 1, max: 10, initial: 3 });
/** How long an ended run view stays before it closes by itself (a fault or a refusal stays until closed). */
const TESTER_LINGER_MS = 3000;
export const TESTER_RUN_FAULT = 'The guard stopped the tester. Read the fault message, then press Clear.';
export const TESTER_RUN_OFF = 'Stopped: the Device Tester OpMode stopped.';
export const TESTER_RUN_SILENT = `${OFF_NOT_RESPONDING}, so Kinetic ended the run.`;

/** Why a stop input ended a timed run; Esc also ended the tester OpMode. */
function testerStopReason(i: CancelInput): string {
  const why = opModeStopReason(i);
  return i.via === 'key' && isEscKey(i.key) ? withEscNote(why) : why;
}

/** A stored run length as whole seconds from 1 to 10 (3 for anything that is not a number). */
export function testerRunSeconds(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : TESTER_RUN_S.initial;
  return Math.min(TESTER_RUN_S.max, Math.max(TESTER_RUN_S.min, n));
}

/** "Ran for 3 s." */
export function testerDoneText(seconds: number): string {
  return `Ran for ${seconds} s.`;
}

type TimedRun = { phase: 'counting' } | { phase: 'running'; at: number } | { phase: 'ended'; end: RunViewState; reason: string };

interface RunProps {
  name: string;
  prop?: 'power' | 'velocity';
  value: number;
  /** The value as the accessible name says it ("power 0.30", "840 ticks per second"). */
  valueText: string;
  /** The value as the run view shows it ("Power +0.30", "+840 ticks/s"). */
  keyText: string;
  /** The timed run's length (s). */
  seconds: number;
  /** The tester runs, live, outside competition mode. */
  allowed: boolean;
  onHeld(h: boolean): void;
  blocked?: boolean;
  describedBy?: string;
}

/**
 * Timed run: one click, a TESTER_COUNTDOWN_S countdown (useCountdown: nothing is sent while it counts), then the power
 * (or the velocity in ticks/s) is resent every 200 ms for `seconds`, and 0 is sent twice at the end.  Any key (Space
 * included), a click, gamepad input, blur, a hidden window, leaving the page, a connection change, the tester stopping,
 * a latched fault, and unmount stop it; Esc also reaches STOP ALL.  The robot's 1 s dead-man stays.  The first run of
 * the app session waits for Practice stop.  While `blocked` (the guard's latched fault) the button is disabled and says
 * why.
 */
function TimedRunButton({ name, prop = 'power', value, valueText, keyText, seconds, allowed, onHeld, blocked, describedBy }: RunProps) {
  const practiced = useRunSession((s) => s.practicedThisSession);
  const countdown = useCountdown();
  const [run, setRunState] = useState<TimedRun | null>(null);
  const runRef = useRef<TimedRun | null>(null);
  const quiet = useNotResponding();
  const setRun = (r: TimedRun | null) => {
    runRef.current = r;
    setRunState(r);
  };
  const resend = useRef<number | null>(null);
  const endTimer = useRef<number | null>(null);
  const token = useRef(0);
  const valueRef = useRef(value);
  valueRef.current = value;
  // the prop and the length of the run under way: its end stops what its start sent
  const propRef = useRef(prop);
  const secondsRef = useRef(seconds);
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const onHeldRef = useRef(onHeld);
  onHeldRef.current = onHeld;
  const lastKey = useRef<string | null>(null);
  const [, setFrame] = useState(0);

  const clearTimers = () => {
    if (resend.current != null) window.clearInterval(resend.current);
    if (endTimer.current != null) window.clearTimeout(endTimer.current);
    resend.current = null;
    endTimer.current = null;
  };
  /** Ends the run: the resend stops and 0 is sent twice when it was running; the run view says why. */
  const end = (state: RunViewState, reason: string) => {
    const r = runRef.current;
    if (!r || r.phase === 'ended') return;
    if (r.phase === 'running') {
      clearTimers();
      const p = propRef.current;
      sendSet(name, p, 0);
      window.setTimeout(() => sendSet(name, p, 0), 120);
      onHeldRef.current(false);
    }
    setRun({ phase: 'ended', end: state, reason });
    // a canceled or refused countdown already played its cue (useCountdown)
    if (state !== 'cancelled' && state !== 'refused') playCue(state === 'done' ? 'done' : state === 'fault' ? 'fault' : 'stopped', getRunSettings());
  };
  const begin = () => {
    if (runRef.current?.phase !== 'counting') return;
    const p = propRef.current;
    const secs = secondsRef.current;
    const mine = ++token.current;
    setRun({ phase: 'running', at: performance.now() });
    onHeldRef.current(true);
    resend.current = window.setInterval(() => sendSet(name, p, valueRef.current), 200);
    endTimer.current = window.setTimeout(() => end('done', testerDoneText(secs)), secs * 1000);
    const refused = (why: string) => {
      if (token.current === mine && runRef.current?.phase === 'running') end('fault', `${name}: ${why}`);
    };
    useRobot
      .getState()
      .request({ t: 'hwSet', name, prop: p, value: valueRef.current }, 2000)
      .then(
        (r) => !r.ok && refused(r.error ?? 'refused'),
        (e) => refused(errorText(e)),
      );
  };
  /** The start gate: asked at the click, every second, and again at 0 (focus included). */
  const gate = (): string | null => {
    const s = useRobot.getState();
    if (robotRequestsBlocked(s)) return 'Competition mode is on: the tester sends nothing to the robot.';
    if (s.status !== 'connected' || s.source !== 'live') return 'Needs a live connection to the robot.';
    if (s.notResponding) return `${OFF_NOT_RESPONDING}.`;
    const os = s.opModeState;
    if (!(os?.name === DEVICE_TESTER_OPMODE && (os.state === 'INIT' || os.state === 'RUNNING'))) return 'Start the Device Tester first.';
    if (blockedRef.current) return TESTER_RUN_FAULT;
    if (typeof document !== 'undefined' && !startFocusOk(document)) return REFUSE_FOCUS;
    return null;
  };
  const start = (startKey: string | null) => {
    if (runRef.current || blockedRef.current || !useRunSession.getState().practicedThisSession) return;
    propRef.current = prop;
    secondsRef.current = seconds;
    setRun({ phase: 'counting' });
    countdown.start({
      seconds: TESTER_COUNTDOWN_S,
      gate,
      label: name,
      instruction: 'Step back and watch the mechanism.',
      startKey,
      onFire: begin,
      onCancel: (reason) => end(isCancelledText(reason) ? 'cancelled' : 'refused', reason),
      // a stop pressed at 0, before the run's own listeners are installed, still stops it
      onInputAfterFire: (i) => end('stopped', testerStopReason(i)),
    });
  };
  const dismiss = () => {
    const r = runRef.current;
    if (r?.phase === 'running') return;
    if (r?.phase === 'counting') countdown.cancel();
    setRun(null);
    countdown.reset();
  };

  const phase = run?.phase;
  // every stop input while it runs (the countdown's own are useCountdown's)
  useCancelInputs(phase === 'running', (i) => end('stopped', testerStopReason(i)));
  // the run view's clock
  useEffect(() => {
    if (phase !== 'running') return;
    const id = window.setInterval(() => setFrame((x) => x + 1), 200);
    return () => window.clearInterval(id);
  }, [phase]);
  // a latched fault, or the tester stopping, ends a countdown or a run
  useEffect(() => {
    const why = blocked ? TESTER_RUN_FAULT : quiet ? TESTER_RUN_SILENT : !allowed ? TESTER_RUN_OFF : null;
    if (!why) return;
    if (runRef.current?.phase === 'counting') countdown.cancel(why);
    else if (runRef.current?.phase === 'running') end(blocked ? 'fault' : 'stopped', why);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocked, quiet, allowed]);
  // an ended run view closes by itself after a moment, unless it shows a fault or a refusal
  const ended = run?.phase === 'ended' ? run.end : null;
  useEffect(() => {
    if (ended !== 'done' && ended !== 'stopped' && ended !== 'cancelled') return;
    const h = window.setTimeout(dismiss, TESTER_LINGER_MS);
    return () => window.clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);
  // unmount (leaving the page): the resend stops and 0 is sent twice
  useEffect(
    () => () => {
      if (runRef.current?.phase !== 'running') return;
      clearTimers();
      const p = propRef.current;
      sendSet(name, p, 0);
      window.setTimeout(() => sendSet(name, p, 0), 120);
      onHeldRef.current(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const view: RunViewState | null = !run ? null : run.phase === 'counting' ? 'counting' : run.phase === 'running' ? 'running' : run.end;
  const overlay = run && view && (
    <RunOverlay
      mode="full"
      state={view}
      title={name}
      instruction={run.phase === 'counting' ? countdown.instruction : undefined}
      keyNumber={keyText}
      secondsLeft={countdown.secondsLeft}
      elapsedS={run.phase === 'running' ? Math.min(secondsRef.current, (performance.now() - run.at) / 1000) : undefined}
      capS={secondsRef.current}
      legend="powered"
      reason={run.phase === 'ended' ? run.reason : null}
      graph={false}
      onStop={() => (run.phase === 'counting' ? countdown.cancel() : end('stopped', opModeStopReason({ via: 'click', onStop: true })))}
      onDismiss={dismiss}
    />
  );
  if (blocked)
    return (
      <>
        <button type="button" className="btn sp-hold" disabled aria-describedby={describedBy} title="The guard stopped the tester: press Clear in the fault message first">
          <Icon name="nogo" size={15} /> Clear the fault to run again
        </button>
        {overlay}
      </>
    );
  return (
    <>
      <button
        type="button"
        className="btn sp-hold primary"
        disabled={!practiced || quiet}
        onKeyDown={(e) => (lastKey.current = e.key)}
        onClick={(e) => start(e.detail === 0 && lastKey.current === 'Enter' ? 'Enter' : null)}
        aria-label={`Run ${name} at ${valueText} for ${seconds} s`}
        title={quiet ? OFF_NOT_RESPONDING : practiced ? `Runs it for ${seconds} s after a ${TESTER_COUNTDOWN_S} s countdown. ${howToStop('any')}` : REFUSE_PRACTICE}
      >
        <Icon name="play" size={15} /> Run {seconds} s
      </button>
      {overlay}
    </>
  );
}

/** A motor card's run control: the timed run, or hold-to-run with "Require holding the button" (Run options). */
export function MotorRun(p: RunProps) {
  const requireHold = useRunSettings().requireHold;
  if (requireHold) return <HoldButton name={p.name} prop={p.prop} value={p.value} valueText={p.valueText} onHeld={p.onHeld} blocked={p.blocked} describedBy={p.describedBy} />;
  return <TimedRunButton {...p} />;
}
