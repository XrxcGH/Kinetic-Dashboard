// The controls every tuning test page shares:
// an always-visible STOP (reachable by Tab), the test's Start, Esc handled at page
// level while this is mounted, the status line (icon plus words), and the latched fault card with Clear.  A test card on
// a page whose title bar and status rail already show STOP passes hideIdleStop: its own STOP then shows only while its
// countdown or a run is going.
//
// Start kinds (runModel.ts).  With no `kind`, a caller written before click mode keeps today's
// behavior: hold-to-run callers get the hold path (today's code and label) and the others a Hand run whose run view is
// the top band (the page stays usable, as it was).  Click mode is opted into by passing a kind.
//   Click mode (default)  read and hand start at once; stand and walk count down first (nothing is sent until 0, and the
//                         start gate, focus included, is asked again at 0).  read, stand, and walk then run latched
//                         (held: true until the run ends).  The first stand or walk start of the app session asks for
//                         Practice stop; a walk start with no gamepad remote ready asks once for "The Driver Hub is in
//                         my hand".  The run view (RunOverlay) opens at the click and stays until shortly after the end.
//   Hold path             kind 'hold' (mechanism JOG), or "Require holding the button" for a powered kind: today's
//                         hold-to-run control and code exactly.  Releasing it stops the test: pointer up, Enter key up,
//                         focus loss, window blur, or the page hidden.
// Stop inputs of a click-mode run are installed by an effect keyed on the run itself and on the kind and live-edit
// flag captured at its start, never on current props or settings, and each calls testSession.stop(reason) (never
// release(), which a latched run ignores).  Powered: any non-modifier key (Space included, never preventDefault), any
// click, STOP, blur, a hidden page, leaving the page, unmount, the stale gamepad stop, and the frozen-position watchdog
// with the stalled-stream stop.  Hand runs and band-view (live edit) runs: Esc, STOP, blur, hidden, leave, and unmount.
// Every guard is enforced on the robot; this mirrors it.
// The robot's solo rules (tuning/soloRun.ts): every start sends how it was started
// (testStart params.run) to a robot whose library reads it.  While the robot waits for a gamepad answer (the A before a
// trial, a check-in, or keep, again, or discard after a result), the run view shows its prompt, and the time shown
// stands still during the A wait and the review.  In the simulator only, small A, X, and B buttons answer it.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type ReactNode } from 'react';
import type { TestTarget } from '@shared/protocol';
import { LINE_ICONS, LineIcon } from '../components/LineIcon';
import { useNav } from '../lib/nav';
import { useRobot } from '../robot/store';
import {
  faultTitle,
  isTestActive,
  testKeyAction,
  testSession,
  testStatusText,
  useTestSession,
  useTestStartBlocked,
  type TestSamples,
  type TestStartSpec,
} from '../robot/testSession';
import { STOP_REASON_BUTTON, STOP_REASON_ESC, type TestStatusIcon } from '../robot/testSessionCore';
import { createFrozenPoseWatch, type FrozenPoseOptions } from './frozenPose';
import {
  ackRefusal,
  countdownSeconds,
  FULL_POWER_LINE,
  hintFor,
  howToStop,
  holdLabel,
  HUB_CONFIRM,
  HUB_CONFIRM_BUTTON,
  HUB_IN_HAND_LINE,
  isEscKey,
  isPoweredKind,
  isRunStopKey,
  plainPhase,
  REFUSE_FOCUS,
  REFUSE_HUB,
  REFUSE_PRACTICE,
  REFUSE_SPEC_CHANGED,
  resolveKind,
  runInstruction,
  startFocusOk,
  startLabelFor,
  STOP_REASON_BLUR,
  STOP_REASON_CLICK,
  STOP_REASON_GAMEPAD_LOST,
  STOP_REASON_HIDDEN,
  STOP_REASON_KEY,
  STOP_REASON_LEFT,
  STOP_REASON_START_FAILED,
  UNGUARDED_LINE,
  usesHoldPath,
  type Ack,
  type LegendKind,
  type RunEnd,
  type RunViewState,
  type StartKind,
  type StartSource,
} from './runModel';
import { getRunSettings, holdRunBusy, hubInHandThisSession, markHubInHand, practicedThisSession, useRunSettings } from './runSettings';
import { playCue } from './runCues';
import type { StartFn } from './runSequence';
import { padReal, padStale, pressSimButton, remoteLastAt, useRemote, useRemoteStatus } from './useGamepadRemote';
import { createPauseClock, promptKeys, promptLine, promptPauses, robotRulesOn, runParamsFor, soloPrompt, soloRunLevel } from './soloRun';
import { withEscNote } from './escStop';
import { escStopsNow } from '../robot/autoStop';
import { sendStop } from '../robot/stopOpMode';
import { showStopOffline } from '../robot/stopNotice';
import { useCountdown, type CancelInput } from './useCountdown';
import { RunOverlay } from './RunOverlay';
import { RunOptions } from './RunOptions';
import { PracticeStop } from './PracticeStop';
import './testControls.css';

export type { StartFn } from './runSequence';

export interface TestControlsProps {
  /** The test the start control runs; omit it for STOP, the status line, and the fault card only. */
  spec?: TestStartSpec | null;
  /** A powered test (kept for existing callers): with no `kind`, it means today's hold path; without it, Hand. */
  holdToRun?: boolean;
  /** The page's own reason the test cannot start (battery, space card, prerequisites); null = none. */
  blockedReason?: string | null;
  /** Start control label (default "Start", or "Hold to run" on the hold path). */
  startLabel?: string;
  /** Esc stops the running test while this is mounted (default true). */
  escToStop?: boolean;
  /** The start was refused (the reason is also on the status line). */
  onStartError?(e: Error): void;
  /**
   * Show the latched fault card (default true).  When two TestControls are on screen at once (a test card and the page's
   * Safety column), pass false to all but one so the fault shows, and is announced (role=alert), only once.  Start stays
   * blocked either way, with the session's "Clear the fault first." reason.
   */
  showFault?: boolean;
  /** How the test starts; default holdToRun ? 'hold' : 'hand' (callers written before click mode). */
  kind?: StartKind;
  /** The time limit that applies, shown on the run view's progress bar. */
  budgetS?: number;
  /** The one instruction line for the run view ("Stand back"). */
  instruction?: string;
  /** The one key number for the run view ("Pushed 41.8 in of 48"), from the live samples. */
  keyNumber?: (s: TestSamples) => string | null;
  /** An acknowledgment the Start records before it starts ("Space is clear: start"). */
  ack?: Ack;
  onAck?(): void;
  /** A band-view run (live edit, Calibrate's sweep): the page stays usable; Esc, STOP, and gamepad X stop it. */
  liveEdit?: boolean;
  /** Programmatic start (the gamepad chord, a run sequence): the same path as a click; returns the refusal or null. */
  startRef?: MutableRefObject<StartFn | null>;
  /** How a run this control started ended (or its countdown, or its start request), and why when it did not finish. */
  onEnded?(end: RunEnd, reason?: string | null): void;
  /** Frozen-position watchdog options (drive cards pass them); null or omitted = no pose rules (the stalled-stream stop stays). */
  watch?: FrozenPoseOptions | null;
  /** The run view's title (default: the start label). */
  title?: string;
  /** The run has no power limit: the countdown says "Full power". */
  fullPower?: boolean;
  /** The space the test needs, shown during the countdown. */
  space?: ReactNode;
  /**
   * Hide this control's STOP while nothing counts down or runs (test cards on pages whose title bar and status rail
   * already show STOP).  It shows again for the countdown and the run; Esc, gamepad X, and the run view are unchanged.
   */
  hideIdleStop?: boolean;
}

/** The same test: equal JSON (a page memo may rebuild an equal spec with a new identity). */
export function sameSpec(a: TestStartSpec | null, b: TestStartSpec | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/**
 * Calls fn when the person has left the page.  The check waits a microtask, so a page's own leave guard (Drive Tuning
 * puts the navigation back at once and asks "Stop and leave?") decides first; it fires only if the page really changed.
 */
function onLeave(fn: () => void): () => void {
  const page = useNav.getState().page;
  let alive = true;
  const unsub = useNav.subscribe((s, prev) => {
    if (s.page === prev.page) return;
    queueMicrotask(() => {
      if (alive && useNav.getState().page !== page) fn();
    });
  });
  return () => {
    alive = false;
    unsub();
  };
}

const STATUS_ICON: Record<TestStatusIcon, string> = {
  idle: LINE_ICONS.clock,
  run: LINE_ICONS.play,
  stop: LINE_ICONS.stop,
  done: LINE_ICONS.check,
  fault: LINE_ICONS.warn,
};

/** Seconds the run view stays after the end before it closes by itself. */
export const RUN_VIEW_LINGER_MS = 3000;
/** How long Practice stop's "You are ready" stays on the card before focus moves to Start. */
export const PRACTICE_PASS_LINGER_MS = 2000;

/** Everything about a run fixed at its start (the stop listeners and the watchdog read only this). */
interface Captured {
  /** The test shown when it was requested: the one sent at 0 (a different spec by then cancels it). */
  spec: TestStartSpec | null;
  kind: StartKind;
  liveEdit: boolean;
  source: StartSource;
  title: string;
  instruction: string | undefined;
  budgetS: number | undefined;
  watch: FrozenPoseOptions | null | undefined;
  band: boolean;
  lines: string[];
  space: ReactNode;
  /** The gamepad whose stream must stay fresh (gamepad starts, and Walk-up runs whose remote was ready). */
  stalePad: 1 | 2 | null;
  /** The key that started it (a held Enter): its auto-repeat never stops the run; a new press does. */
  startKey: string | null;
  /** The page it started on (leaving it stops the run). */
  page: string;
  /** The countdown run before testStart (s; 0 for none): sent in params.run. */
  countdownS: number;
}

function legendOf(c: Captured): LegendKind {
  if (c.liveEdit) return 'band';
  return c.kind === 'hand' ? 'hand' : 'powered';
}

export function TestControls({
  spec,
  holdToRun = false,
  blockedReason,
  startLabel,
  escToStop = true,
  onStartError,
  showFault = true,
  hideIdleStop = false,
  ...solo
}: TestControlsProps) {
  const state = useTestSession((s) => s);
  const targetKind: TestTarget['kind'] = spec?.target.kind ?? state.target?.kind ?? 'drive';
  const sessionBlocked = useTestStartBlocked(targetKind);
  const active = isTestActive(state);
  const reason = blockedReason || sessionBlocked;
  const status = testStatusText(state);
  const holding = useRef(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const settings = useRunSettings();
  const kind = resolveKind(solo.kind, holdToRun);
  /** A caller written before click mode (no kind): its hold label and its page stay as they were. */
  const legacy = solo.kind === undefined;
  const holdPath = usesHoldPath(kind, settings.requireHold);
  const remote = useRemoteStatus();
  const countdown = useCountdown();

  // ---------------------------------------------------------------------------------------------- click-mode run state
  const [cap, setCap] = useState<Captured | null>(null);
  const [ended, setEnded] = useState<{ end: RunEnd; reason: string | null } | null>(null);
  const [prompt, setPrompt] = useState<'practice' | 'hub' | null>(null);
  const [unguarded, setUnguarded] = useState(false);
  /** session.startedAt of the run this control started; null when none. */
  const own = useRef<number | null>(null);
  /**
   * What was captured for that run, set in the same call that sets `own` (never through state): the robot store's update
   * from testSession.start can render before the setCap of the same request commits, and the stop inputs and the
   * watchdog must never see the previous run's capture (a gamepad start would lose its stale-gamepad stop).
   */
  const ownCap = useRef<Captured | null>(null);
  const capRef = useRef<Captured | null>(null);
  capRef.current = cap;
  const endedRef = useRef(false);
  const lastKey = useRef<string | null>(null);
  /** The run view's words for a run stopped with Esc, made at the key press (tuning/escStop.ts). */
  const escText = useRef(STOP_REASON_ESC);
  const startBtn = useRef<HTMLButtonElement>(null);
  const passTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (passTimer.current) clearTimeout(passTimer.current);
    },
    [],
  );
  const ownActive = own.current != null && ownCap.current != null && state.startedAt === own.current && active;
  /** The capture of the run this control started while it is going (a new object per run: the effects key on it). */
  const runCap = ownActive ? ownCap.current : null;

  // The latest props for callbacks that outlive a render (the gate at 0, startRef, onEnded).
  const latest = useRef({ spec, reason, blockedReason, solo, kind, legacy, holdPath, startLabel, onStartError, targetKind });
  latest.current = { spec, reason, blockedReason, solo, kind, legacy, holdPath, startLabel, onStartError, targetKind };

  // Page-level Esc: stops a running test from anywhere on the page.  Only Escape (testKeyAction maps Space to nothing).
  useEffect(() => {
    if (!escToStop) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (testKeyAction(e.key) !== 'stop') return;
      const s = testSession.getState();
      if (isTestActive(s) || s.held) testSession.stop(STOP_REASON_ESC);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [escToStop]);

  // Hold path only: window blur, a hidden page, or leaving the page releases the hold-to-run control.
  useEffect(() => {
    if (!holdPath) return;
    const release = () => {
      holding.current = false;
      testSession.release();
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') release();
    };
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', onVis);
      release();
    };
  }, [holdPath]);

  // ---------------------------------------------------------------------------------------------- click-mode stop inputs
  // Keyed on the run and on what was captured at its start, never on props or settings that can change mid-run.
  useEffect(() => {
    if (!runCap) return;
    const capKind = runCap.kind;
    const capLive = runCap.liveEdit;
    const capStartKey = runCap.startKey;
    const powered = isPoweredKind(capKind) && !capLive;
    const stop = (why: string) => {
      const s = testSession.getState();
      if (isTestActive(s) && s.phase !== 'stopping') testSession.stop(why);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.repeat && capStartKey && e.key === capStartKey) return; // the held Enter that started a Read run
      if (!isRunStopKey(e, capKind, !!capLive)) return;
      if (isEscKey(e.key)) escText.current = withEscNote(STOP_REASON_ESC);
      stop(isEscKey(e.key) ? STOP_REASON_ESC : STOP_REASON_KEY);
    };
    const onPointer = (e: Event) => {
      const t = e.target as Element | null;
      const near = (sel: string) => !!(t && typeof t.closest === 'function' && t.closest(sel));
      if (near('[data-run-stop]')) stop(STOP_REASON_BUTTON);
      else if (powered && !near('[data-run-nostop]')) stop(STOP_REASON_CLICK);
    };
    const onBlur = () => stop(STOP_REASON_BLUR);
    const onVis = () => {
      if (document.visibilityState === 'hidden') stop(STOP_REASON_HIDDEN);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
    const unNav = onLeave(() => stop(STOP_REASON_LEFT));
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVis);
      unNav();
    };
  }, [runCap]);

  // Unmount of the control that started the run stops it.
  useEffect(
    () => () => {
      const s = testSession.getState();
      if (own.current != null && s.startedAt === own.current && isTestActive(s)) testSession.stop(STOP_REASON_LEFT);
    },
    [],
  );

  // The frozen-position watchdog, the stalled-stream stop, and the stale-gamepad stop (latched powered runs).
  useEffect(() => {
    const c = runCap;
    if (!c || !isPoweredKind(c.kind)) return;
    const w = c.watch;
    // Band-view drive runs (FEEDBACK with typed gains) keep the pose rules; band-view mechanism runs pass no
    // watch, so they are exempt.  The stalled-stream stop applies to every latched powered run.
    const watch = createFrozenPoseWatch(w ? { ...w, exempt: !!w.exempt } : { exempt: true });
    const stop = (why: string) => {
      const s = testSession.getState();
      if (isTestActive(s) && s.phase !== 'stopping') testSession.stop(why);
    };
    let version = -1;
    const read = () => {
      const s = testSession.getState();
      if (s.samplesVersion === version) return;
      version = s.samplesVersion;
      const smp = testSession.getSamples();
      const why = watch.push(smp.columns, smp.rows, performance.now() / 1000);
      if (watch.guard() === 'none') setUnguarded(true);
      if (why) stop(why);
    };
    const unsub = testSession.subscribe(read);
    read();
    const timer = setInterval(() => {
      const why = watch.tick(performance.now() / 1000);
      if (why) stop(why);
      else if (c.stalePad && (padStale(remoteLastAt(c.stalePad), performance.now()) || !padReal(c.stalePad))) stop(STOP_REASON_GAMEPAD_LOST);
    }, 250);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, [runCap]);

  // The end of a run this control started: the cue, onEnded, and the run view's linger.
  useEffect(() => {
    if (own.current == null || state.startedAt !== own.current || endedRef.current) return;
    if (state.phase !== 'done' && state.phase !== 'stopped' && state.phase !== 'fault') return;
    endedRef.current = true;
    const end: RunEnd = state.phase;
    const why = end === 'done' ? null : end === 'fault' ? (state.fault?.message ?? state.stopReason) : state.stopReason;
    setEnded({ end, reason: end === 'stopped' && why === STOP_REASON_ESC ? escText.current : (why ?? null) });
    const s = getRunSettings();
    playCue(end === 'done' ? 'done' : end === 'fault' ? 'fault' : 'stopped', s);
    latest.current.solo.onEnded?.(end, why ?? null);
  }, [state.phase, state.startedAt, state.fault, state.stopReason]);

  // A countdown that was cancelled shows as ended too.
  useEffect(() => {
    if (countdown.state !== 'cancelled' || !capRef.current || endedRef.current) return;
    endedRef.current = true;
    setEnded({ end: 'cancelled', reason: countdown.reason });
    latest.current.solo.onEnded?.('cancelled', countdown.reason);
  }, [countdown.state, countdown.reason]);

  // The run view closes by itself a few seconds after the end.
  useEffect(() => {
    if (!ended) return;
    const t = setTimeout(() => dismiss(), RUN_VIEW_LINGER_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);

  /** Whether the run this control started is still going (its view then cannot be closed). */
  function ownRunActive(): boolean {
    const s = testSession.getState();
    return own.current != null && s.startedAt === own.current && isTestActive(s);
  }

  function dismiss() {
    // Never while the run this control started is going: its stop inputs and the watchdog are keyed on this view's run.
    if (ownRunActive()) return;
    setCap(null);
    setEnded(null);
    setUnguarded(false);
    countdown.reset();
  }

  // The push cue: the robot's phase leaves "waiting for a push".
  const phaseView = plainPhase(ownActive ? state.message : null);
  // The robot's prompt (its solo rules), and the time shown with its A wait and review left out.
  const robotLevel = useRobot((s) => soloRunLevel(s.hello));
  const simulator = useRobot((s) => s.hello?.robot?.sim === true);
  const robotOn = robotRulesOn(robotLevel);
  const runRules = ownActive && robotRulesOn(state.soloLevel);
  const robotPrompt = runRules ? soloPrompt(state.message) : null;
  const pauseClock = useRef<{ run: number | null; clock: ReturnType<typeof createPauseClock> }>({ run: null, clock: createPauseClock() });
  if (ownActive && pauseClock.current.run !== state.startedAt) pauseClock.current = { run: state.startedAt, clock: createPauseClock() };
  const shownElapsed = ownActive ? pauseClock.current.clock.update(state.elapsedS, promptPauses(robotPrompt)) : undefined;
  const prevPhase = useRef(phaseView.state);
  useEffect(() => {
    if (prevPhase.current === 'push' && phaseView.state !== 'push') playCue('push', getRunSettings());
    prevPhase.current = phaseView.state;
  }, [phaseView.state]);

  /** A refusal shown in the run view with the fault cue. */
  function refuse(text: string, title: string): string {
    playCue('fault', getRunSettings());
    endedRef.current = true;
    setCap(captureFor('laptop', title));
    setEnded({ end: 'refused', reason: text });
    latest.current.solo.onEnded?.('refused', text);
    return text;
  }

  function captureFor(source: StartSource, title: string, startKey: string | null = null, padSlot: 1 | 2 | null = null): Captured {
    const p = latest.current;
    const s = getRunSettings();
    const k = p.kind;
    const rs = useRemote.getState();
    const lines: string[] = [];
    if (p.solo.fullPower && isPoweredKind(k)) lines.push(FULL_POWER_LINE);
    if (k === 'walk' && !rs.ready) lines.push(HUB_IN_HAND_LINE);
    return {
      spec: p.spec ?? null,
      kind: k,
      liveEdit: !!p.solo.liveEdit,
      source,
      title,
      instruction: p.solo.instruction,
      budgetS: p.solo.budgetS,
      watch: p.solo.watch,
      // a caller written before click mode keeps its page usable (Calibrate's sweep marks, typed gains)
      band: !!p.solo.liveEdit || s.someoneAtLaptop || p.legacy,
      lines,
      space: p.solo.space,
      // a gamepad start watches the pad that sent the chord; a Walk-up run watches the pad that was ready at its start
      stalePad: source === 'gamepad' ? (padSlot ?? rs.pad) : k === 'walk' && rs.ready ? rs.pad : null,
      startKey,
      page: useNav.getState().page,
      countdownS: 0,
    };
  }

  /** The start gate, asked when a start is requested, every second, and again at 0. */
  function gate(c: Captured): string | null {
    const p = latest.current;
    const why = testSession.startBlockedReason(p.targetKind) || p.blockedReason || null;
    if (why) return why;
    // Only the test shown at the request may start: a page update that changed the spec cancels the countdown.
    if (!sameSpec(p.spec ?? null, c.spec)) return REFUSE_SPEC_CHANGED;
    if (typeof document !== 'undefined' && !startFocusOk(document)) return REFUSE_FOCUS;
    return null;
  }

  /**
   * A stop input that arrived in the moment between the countdown firing and this run's own listeners being installed
   * (the countdown's listeners were still up but had nothing left to cancel): stop the run it started, by the rules of
   * the kind captured at its start.
   */
  function lateInput(c: Captured, i: CancelInput) {
    const powered = isPoweredKind(c.kind) && !c.liveEdit;
    let why: string | null = null;
    if (i.via === 'key' && isEscKey(i.key)) escText.current = withEscNote(STOP_REASON_ESC);
    if (i.via === 'key') why = isEscKey(i.key) ? STOP_REASON_ESC : powered ? STOP_REASON_KEY : null;
    else if (i.via === 'click') why = i.onStop ? STOP_REASON_BUTTON : powered ? STOP_REASON_CLICK : null;
    else if (i.via === 'blur') why = STOP_REASON_BLUR;
    else if (i.via === 'hidden') why = STOP_REASON_HIDDEN;
    else if (i.via === 'leave') why = STOP_REASON_LEFT;
    // gamepad X and the chord already stop an active run in handlePadEvents; a dropped connection ends it
    if (!why) return;
    const reason = why;
    const stopIt = () => {
      const s = testSession.getState();
      if (ownRunActive() && s.phase !== 'stopping') testSession.stop(reason);
    };
    // leaving waits a microtask, like onLeave, so a page's own leave guard decides first
    if (i.via === 'leave') queueMicrotask(() => useNav.getState().page !== c.page && stopIt());
    else stopIt();
  }

  /** One path for a click, Enter, the gamepad chord, and a run sequence. */
  function requestStart(source: StartSource, opts: { minCountdownS?: number; startKey?: string | null; pad?: 1 | 2 } = {}): string | null {
    const p = latest.current;
    const title = p.solo.title || startLabelFor(p.kind, { base: p.startLabel });
    if (!p.spec) return 'Nothing to start.';
    if (countdown.state === 'counting' || isTestActive(testSession.getState())) return 'A test is already running.';
    // A new request replaces a view that already ended (a refusal, a cancel, or a run still lingering): otherwise a full
    // run view left from a refused gamepad start keeps covering the Practice stop or Driver Hub prompt this one shows.
    if (capRef.current && endedRef.current && !ownRunActive()) dismiss();
    if (p.holdPath) return refuse('This test runs only while you hold its button.', title);
    if (p.reason) return refuse(p.reason, title);
    if (p.solo.ack) {
      if (source === 'gamepad') return refuse(ackRefusal(p.solo.ack), title);
      p.solo.onAck?.();
    }
    const k = p.kind;
    // the first click-mode powered start (Read, Stand-back, Walk-up) of the app session asks for the drill
    if (isPoweredKind(k) && !practicedThisSession()) {
      if (source === 'gamepad') return refuse(REFUSE_PRACTICE, title);
      setPrompt('practice');
      return REFUSE_PRACTICE;
    }
    if (k === 'walk' && !useRemote.getState().ready && !hubInHandThisSession()) {
      if (source === 'gamepad') return refuse(REFUSE_HUB, title);
      setPrompt('hub');
      return REFUSE_HUB;
    }
    if (typeof document !== 'undefined' && !startFocusOk(document)) return refuse(REFUSE_FOCUS, title);
    setPrompt(null);
    const c = captureFor(source, title, opts.startKey ?? null, opts.pad ?? null);
    const seconds = Math.max(countdownSeconds(k, source, getRunSettings()), opts.minCountdownS ?? 0);
    c.countdownS = seconds;
    endedRef.current = false;
    own.current = null;
    ownCap.current = null;
    setUnguarded(false);
    setEnded(null);
    setCap(c);
    countdown.start({
      seconds,
      gate: () => gate(c),
      label: title,
      instruction: c.instruction,
      startKey: opts.startKey ?? null,
      cues: true,
      onFire: () => fire(c),
      onInputAfterFire: (i) => lateInput(c, i),
    });
    return null;
  }

  /** Shows a start that could not be made in the run view (the fault cue, onEnded 'refused'). */
  function endRefused(text: string) {
    if (endedRef.current) return;
    endedRef.current = true;
    playCue('fault', getRunSettings());
    setEnded({ end: 'refused', reason: text });
    latest.current.solo.onEnded?.('refused', text);
  }

  function fire(c: Captured) {
    // the spec captured at the request (the gate at 0 already checked that the page still shows it)
    if (!c.spec) {
      endRefused('Nothing to start.');
      return;
    }
    const before = testSession.getState().startedAt;
    const latched = isPoweredKind(c.kind);
    const run = runParamsFor(c.spec, c.kind, false, c.countdownS);
    const started = testSession.start(c.spec, latched ? { holdToRun: true, latch: true, run } : { holdToRun: false, run });
    const s = testSession.getState();
    if (s.phase === 'starting' && s.startedAt !== before) {
      own.current = s.startedAt;
      ownCap.current = c;
    }
    started.catch((e: unknown) => {
      const err = e instanceof Error ? e : new Error(String(e));
      const st = testSession.getState();
      if (ownRunActive()) {
        // The reply failed (a timeout) after the robot had already begun the run: stop it; the end shows as usual.
        if (st.phase !== 'stopping') testSession.stop(STOP_REASON_START_FAILED);
      } else {
        endRefused(err.message);
      }
      latest.current.onStartError?.(err);
    });
  }

  // startRef: the gamepad chord and run sequences start through the same path as a click.
  const startRef = solo.startRef;
  useEffect(() => {
    if (!startRef) return;
    const fn: StartFn = (source, o) => requestStart(source, o ?? {});
    startRef.current = fn;
    return () => {
      if (startRef.current === fn) startRef.current = null;
    };
  });

  // ---------------------------------------------------------------------------------------------- hold path (today's code)
  function start(hold: boolean) {
    if (!spec) return;
    testSession.start(spec, { holdToRun: hold, run: runParamsFor(spec, kind, true, 0) }).catch((e: unknown) => onStartError?.(e instanceof Error ? e : new Error(String(e))));
  }

  function press() {
    if (holding.current) return;
    holding.current = true;
    const s = testSession.getState();
    if (isTestActive(s)) testSession.setHeld(true);
    else if (!reason) start(true);
  }
  function release() {
    if (!holding.current) return;
    holding.current = false;
    testSession.release();
  }

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is gone */
    }
    e.currentTarget.focus();
    press();
  };
  const onHoldKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!e.repeat) press();
  };
  const onHoldKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter') release();
  };

  // ---------------------------------------------------------------------------------------------- view
  const held = holdPath && state.held && active;
  const counting = countdown.state === 'counting';
  const busy = counting || active || (cap != null && !ended);
  // Pages read this (useRunBusy) to disable inputs that could change the kind or the spec mid-run.
  const ownBusy = counting || (cap != null && !ended) || ownActive;
  useEffect(() => (ownBusy ? holdRunBusy() : undefined), [ownBusy]);
  // hideIdleStop: a STOP that leaves while it has focus (the run it stopped ended) hands focus to Start, not the page.
  const stopEl = useRef<HTMLButtonElement | null>(null);
  const stopHadFocus = useRef(false);
  const stopRef = useCallback((el: HTMLButtonElement | null) => {
    if (!el && stopEl.current && stopEl.current === document.activeElement) stopHadFocus.current = true;
    stopEl.current = el;
  }, []);
  useEffect(() => {
    if (busy || !stopHadFocus.current) return;
    stopHadFocus.current = false;
    startBtn.current?.focus();
  }, [busy]);
  const clickText = startLabelFor(kind, { ack: solo.ack, base: startLabel });
  // a caller written before click mode keeps its own label on the hold button, exactly as before
  const holdText = legacy && holdToRun ? (startLabel ?? 'Hold to run') : holdLabel(startLabel);

  /** Practice stop passed on the card: its "You are ready" stays a moment, then focus goes to Start. */
  const onPracticePass = () => {
    if (passTimer.current) clearTimeout(passTimer.current);
    passTimer.current = setTimeout(() => {
      passTimer.current = null;
      setPrompt(null);
      startBtn.current?.focus();
    }, PRACTICE_PASS_LINGER_MS);
  };

  /**
   * The page STOP: cancels a countdown; otherwise stops the test (never for a countdown it just canceled).  With no test
   * running it is also the ordinary STOP, for an OpMode that this page did not start.  This button is always red, so
   * without a connection, also in a replay, every press says that no STOP went out.
   */
  const onPageStop = () => {
    const testing = isTestActive(testSession.getState()) || testSession.getState().held;
    if (countdown.state === 'counting') countdown.cancel();
    else if (testing || countdown.state !== 'cancelled') testSession.stop();
    if (testing) return;
    const { source, status } = useRobot.getState();
    if (source === 'replay') showStopOffline();
    else if (escStopsNow() || status !== 'connected') void sendStop();
  };

  const onStartClick = (e: MouseEvent<HTMLButtonElement>) => {
    const startKey = e.detail === 0 && lastKey.current === 'Enter' ? 'Enter' : null;
    requestStart('laptop', { startKey });
  };

  const keyNumberFn = solo.keyNumber;
  const keyNumber = useMemo(
    () => (ownActive && keyNumberFn ? keyNumberFn(testSession.getSamples()) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ownActive, state.samplesVersion],
  );

  let view: RunViewState | null = null;
  if (cap) {
    if (counting) view = 'counting';
    // a start that was refused (by the robot after testStart, or before anything was sent) reads "Not started"; only a
    // countdown that was called off reads "Canceled"
    else if (ended) view = ended.end === 'done' ? 'done' : ended.end === 'fault' ? 'fault' : ended.end === 'stopped' ? 'stopped' : ended.end === 'refused' ? 'refused' : 'cancelled';
    else view = promptPauses(robotPrompt) ? 'waiting' : phaseView.state;
  }
  const lines = cap ? [...cap.lines, ...(unguarded ? [UNGUARDED_LINE] : [])] : [];

  return (
    <section className="tc" aria-label="Test controls">
      <div className={`tc-row${hideIdleStop ? ' tc-row-slot' : ''}`}>
        {spec &&
          (holdPath ? (
            <button
              type="button"
              className={`btn go tc-start tc-hold${held ? ' held' : ''}`}
              disabled={!!reason && !active}
              onPointerDown={onPointerDown}
              onPointerUp={release}
              onPointerCancel={release}
              onLostPointerCapture={release}
              onKeyDown={onHoldKeyDown}
              onKeyUp={onHoldKeyUp}
              onBlur={release}
              onContextMenu={(e) => e.preventDefault()}
            >
              <LineIcon className="tc-ic" d={LINE_ICONS.play} size={18} />
              {held ? 'Running: release to stop' : holdText}
            </button>
          ) : (
            <button
              ref={startBtn}
              type="button"
              className="btn go tc-start"
              disabled={!!reason || busy}
              onKeyDown={(e) => (lastKey.current = e.key)}
              onClick={onStartClick}
            >
              <LineIcon className="tc-ic" d={LINE_ICONS.play} size={18} />
              {clickText}
            </button>
          ))}
        {(!hideIdleStop || busy) && (
          <button
            ref={stopRef}
            type="button"
            className={`btn stop tc-stop${hideIdleStop ? ' fade-in' : ''}`}
            data-own-stop="test"
            aria-keyshortcuts="Escape"
            onClick={onPageStop}
          >
            <LineIcon className="tc-ic" d={LINE_ICONS.stop} size={18} solid />
            STOP
          </button>
        )}
        {/* callers written before click mode (no kind) get no Run options: none of them applies to their runs.  With
            hideIdleStop the card's STOP takes the Run options place while it shows (the two share one box), so the row
            does not reflow when a run starts or ends. */}
        {spec && !legacy && kind !== 'hold' && !(hideIdleStop && busy) && <RunOptions disabled={busy} />}
      </div>

      {spec && !holdPath && prompt === 'practice' && (
        <div className="tc-prompt" role="group" aria-label="Practice stop">
          <PracticeStop compact onPass={onPracticePass} />
        </div>
      )}
      {spec && !holdPath && prompt === 'hub' && (
        <div className="tc-prompt" role="group" aria-label="Driver Hub">
          <p className="tc-prompt-text">
            <LineIcon className="tc-ic" d={LINE_ICONS.info} size={16} />
            <span>{HUB_CONFIRM}</span>
          </p>
          <div className="tc-prompt-actions">
            <button
              type="button"
              className="btn go small"
              onClick={() => {
                markHubInHand();
                setPrompt(null);
                requestStart('laptop');
              }}
            >
              {HUB_CONFIRM_BUTTON}
            </button>
            <button type="button" className="btn small" onClick={() => setPrompt(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* The live region holds the state and its reason; the elapsed time ticks in a separate timer (not announced). */}
      <div className={`tc-status tc-st-${status.icon}`}>
        <LineIcon className="tc-ic" d={STATUS_ICON[status.icon]} size={16} />
        <p className="tc-status-text" role="status">
          <span className="tc-word">{status.word}</span>
          {status.detail && <span className="tc-detail">{status.detail}</span>}
        </p>
        {status.elapsed && (
          <span className="tc-elapsed" role="timer">
            {status.elapsed}
          </span>
        )}
      </div>

      {reason && !active && spec && (
        <p className="tc-blocked">
          <LineIcon className="tc-ic" d={LINE_ICONS.lock} size={16} />
          <span>{reason}</span>
        </p>
      )}

      {showFault && state.fault && (
        <div className="tc-fault" role="alert">
          <LineIcon className="tc-ic" d={LINE_ICONS.warn} size={20} />
          <div className="tc-fault-text">
            <p className="tc-fault-title">{faultTitle(state.fault.kind)}</p>
            <p>{state.fault.message}</p>
            <p className="tc-fault-help">New tests stay blocked until you clear it. Fix the cause first.</p>
            {clearError && <p className="tc-fault-error">Could not clear: {clearError}</p>}
          </div>
          <button
            type="button"
            className="btn small tc-clear"
            onClick={() => {
              setClearError(null);
              testSession.clearFault().catch((e: unknown) => setClearError(e instanceof Error ? e.message : String(e)));
            }}
          >
            Clear
          </button>
        </div>
      )}

      <p className="tc-hint">{!spec && !active && !settings.requireHold ? howToStop('any', remote.stops || robotOn, robotOn) : hintFor(kind, holdPath, remote.stops || robotOn, robotOn)}</p>

      {cap && view && (
        <RunOverlay
          mode={cap.band ? 'band' : 'full'}
          state={view}
          title={cap.title}
          instruction={view === 'counting' ? countdownInstruction(cap) : (promptLine(robotPrompt) ?? runInstruction(view, phaseView, cap.instruction))}
          keyNumber={keyNumber}
          secondsLeft={countdown.secondsLeft}
          elapsedS={shownElapsed}
          capS={cap.budgetS}
          legend={legendOf(cap)}
          reason={ended?.reason ?? null}
          lines={view === 'counting' || ownActive ? lines : []}
          space={cap.space}
          robotStops={runRules}
          answers={simulator && robotPrompt ? { keys: promptKeys(robotPrompt), onAnswer: pressSimButton } : null}
          onStop={() => (counting ? countdown.cancel() : testSession.stop(STOP_REASON_BUTTON))}
          onDismiss={dismiss}
        />
      )}
    </section>
  );
}

/** The countdown's instruction line: the card's own, else "Stand back" or the walk-up line. */
function countdownInstruction(c: Captured): string {
  if (c.instruction) return c.instruction;
  if (c.kind === 'walk') return 'Walk to the robot. Push it when it starts holding.';
  return 'Stand back.';
}
