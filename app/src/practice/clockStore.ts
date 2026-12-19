// The practice clock at run time (PRACTICE-MATCH-SPEC 4.6, item 7b plan S5): one clock for the whole app, so the
// Practice page, a Dashboard Match timer in `practice` mode, and the shot log's match link all show the same match.
//
//   Clock      practice/clock.ts (pure) driven by `performance.now()`, the recorder's clock, ticked every 100 ms while
//              a match runs.  The match keeps the season timing it started with (lib/season.ts `getSeasonTiming()`).
//   Marks      every phase change, cue, the end, and a late TELEOP OpMode go to the open recording through `addMark`
//              (robot/recorder.ts) and to the live mark source `practice-clock` (`registerMarkSource` in
//              robot/events.ts), so live graphs and replays show them.
//   Setup      practice/matchFlow.ts before the start: Setup (the checklist; its INIT item ticks by itself while the
//              live robot reports an Autonomous OpMode in INIT), Ready, the 6 s countdown, and "Go", where the clock
//              starts.
//   Sounds     practice/soundCues.ts says what plays when; this store fires the moments of the countdown and of the
//              running match from its ticker (practice/tones.ts plays them; on by default).  A moment older than
//              1.5 s when it is reached (a tab that slept) is skipped, and FIRST's countdown reached late starts that
//              much later into its file, so its words stay on the beats.  Abort cuts every sound; a running match that
//              is aborted then plays the abort sound.
//   Follow     Off by default.  While something shows the clock (`armPracticeClock()`; the Match timer's practice mode
//              and the Practice page), an AUTONOMOUS OpMode entering RUNNING on the live robot starts a match (after a
//              countdown, marked against "Go").  Off in competition mode (the app setting; R704/R904): the manual
//              start still works there, because it needs no radio.
//   STARTs     With Follow off, an Autonomous START before "Go" (kept by the flow) or after it, and a TeleOp START
//              against TELEOP, become marks (practice/clock.ts).  Kinetic's STOPs and hands-off marks come from
//              practice/matchRuntime.ts through `notePracticeMatch`.
//   Shot log   `practiceShotMatch()` and `usePracticeShotLink()` give the shot log the running match (id, match time,
//              and period).  The Practice page's scorer attaches `onShot` and `addAchievement` with
//              `attachPracticeScorer()`; until then the shot log offers no "+1" button.
//
// Layer note (the documented exception of item 7b plan C10, in the CLEANUP-SPEC 3.3 table style): `widgets/basic/
// robot.tsx` (a widget) imports this feature module for the Match timer's practice mode.  This module stays small and
// imports nothing from widgets or pages.
import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import type { AllianceId, SeasonTiming } from '@shared/season';
import { createMarkSource, registerMarkSource } from '../robot/events';
import { addMark } from '../robot/recorder';
import { robotNowMs, useRobot } from '../robot/store';
import { isIdleOpMode } from '../robot/opMode';
import { getSeasonTiming } from '../lib/season';
import {
  abortClock,
  advanceClock,
  clockEventMark,
  clockView,
  jumpClock,
  noteClock,
  observeOpMode,
  periodAt,
  practiceMatchId,
  readyClock,
  resetClock,
  startClock,
  type ClockEvent,
  type ClockNoteCode,
  type ClockState,
  type ClockStep,
  type ClockView,
} from './clock';
import { abortFlow, beginSetup, idleFlow, noteEarlyAuto, readyFlow, setCheck, setRobotInit, tickFlow, type ChecklistId, type FlowState } from './matchFlow';
import { SOUND_FRESH_S, abortMoment, captionAt, countdownSchedule, dueMoments, lateMoment, matchSoundSchedule, type SoundMoment } from './soundCues';
import { linkAllowed } from './enforcement';
import { playMoment, stopSounds } from './tones';

// ------------------------------------------------------------------------------------------------ store

export interface PracticeClockStore {
  clock: ClockState;
  /** Before the start: Setup, the countdown, or waiting for the robot's START (practice/matchFlow.ts). */
  flow: FlowState;
  /** Follow the robot: an AUTONOMOUS OpMode start starts a match (default off: the countdown starts it). */
  follow: boolean;
  /** The alliance of the match (the Practice page sets it); null = not chosen. */
  alliance: AllianceId | null;
  /** true while the Practice page's scorer is attached (the shot log then offers "+1 <achievement>"). */
  scorer: boolean;
}

/** The practice clock (zustand). Read `clock` for the state; use `usePracticeClockView()` to show it. */
export const usePracticeClock = create<PracticeClockStore>(() => ({
  clock: readyClock(getSeasonTiming()),
  flow: idleFlow(),
  follow: false,
  alliance: null,
  scorer: false,
}));

/** The mark source id of the practice clock. */
export const PRACTICE_MARK_SOURCE = 'practice-clock';
const markSource = createMarkSource(PRACTICE_MARK_SOURCE);
let unregister: (() => void) | null = null;

let nowFn: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
/** The clock's time source (local ms). Tests and the UI audit replace it; null restores `performance.now()`. */
export function setPracticeClockNow(fn: (() => number) | null): void {
  nowFn = fn ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
}
const now = () => nowFn();

/** Sound moments older than this when they are reached (a tab that slept) are skipped. */
const SOUND_FRESH_MS = SOUND_FRESH_S * 1000;

/** The local time now on the clock's time source (for practice/matchRuntime.ts). */
export function practiceClockNow(): number {
  return now();
}

type EventListener = (ev: ClockEvent, state: ClockState) => void;
const eventListeners = new Set<EventListener>();

/** Calls `listener` for every clock event (start, phase, cue, end, TELEOP OpMode); returns the unsubscribe function. */
export function onPracticeClockEvent(listener: EventListener): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

function dispatch(step: ClockStep) {
  const prev = usePracticeClock.getState().clock;
  if (step.state !== prev) usePracticeClock.setState({ clock: step.state });
  if (!step.events.length) return;
  if (!unregister) unregister = registerMarkSource(markSource);
  for (const ev of step.events) {
    const mark = clockEventMark(ev, step.state);
    markSource.add(mark, ev.lt);
    addMark(mark, ev.lt);
    for (const l of Array.from(eventListeners)) {
      try {
        l(ev, step.state);
      } catch {
        /* one listener's error never stops the clock */
      }
    }
  }
  syncTicker();
}

// ------------------------------------------------------------------------------------------------ sounds

/** The run the sound cursor follows (a countdown or a match) and the last second it played up to. */
let soundRun: { key: string; lastS: number } | null = null;

function playDue(key: string, schedule: readonly SoundMoment[], originLt: number, t: number, uptoS: number) {
  if (soundRun?.key !== key) soundRun = { key, lastS: -Infinity };
  const due = dueMoments(schedule, soundRun.lastS, uptoS);
  soundRun.lastS = Math.max(soundRun.lastS, uptoS);
  for (const m of due) {
    const lateMs = t - (originLt + m.atS * 1000);
    if (lateMs > SOUND_FRESH_MS) continue;
    playMoment(lateMoment(m, lateMs / 1000));
  }
}

/** Plays the countdown's moments up to `t` (up to "Go" at most). */
function countdownSounds(flow: FlowState, t: number) {
  if (flow.readyLt == null || flow.goLt == null) return;
  const s = Math.min((t - flow.readyLt) / 1000, (flow.goLt - flow.readyLt) / 1000);
  playDue(`countdown:${flow.readyLt}`, countdownSchedule(), flow.readyLt, t, s);
}

/** Plays the running match's moments up to `t` (the end's buzzer included; nothing after an abort). */
function matchSounds(clock: ClockState, t: number) {
  if (clock.startLt == null || !clock.matchId || clock.aborted) return;
  const endS = clock.endLt != null ? (clock.endLt - clock.startLt) / 1000 : Infinity;
  const s = Math.min((t - clock.startLt) / 1000, endS, clock.timing.totalS);
  playDue(`match:${clock.matchId}:${clock.startLt}`, matchSoundSchedule(clock.timing), clock.startLt, t, s);
}

// ------------------------------------------------------------------------------------------------ ticker

let ticker: ReturnType<typeof setInterval> | null = null;

function syncTicker() {
  const st = usePracticeClock.getState();
  const running = st.clock.status === 'running' || st.flow.phase === 'countdown';
  if (running && ticker == null) {
    ticker = setInterval(tickPracticeClock, 100);
    (ticker as unknown as { unref?: () => void }).unref?.();
  } else if (!running && ticker != null) {
    clearInterval(ticker);
    ticker = null;
  }
}

/** Advances the countdown and the clock to now (the ticker calls it every 100 ms while either runs). */
export function tickPracticeClock(): void {
  const t = now();
  const { flow } = usePracticeClock.getState();
  if (flow.phase === 'countdown') {
    countdownSounds(flow, t);
    const step = tickFlow(flow, t, followActive());
    if (step.go) {
      if (step.state.phase === 'waiting') usePracticeClock.setState({ flow: step.state });
      else startAt(step.state.goLt ?? t, step.state.earlyAuto);
    }
  }
  const clock = usePracticeClock.getState().clock;
  if (clock.status === 'running') dispatch(advanceClock(clock, t));
  const after = usePracticeClock.getState().clock;
  if (after.status !== 'ready') matchSounds(after, t);
  syncTicker();
}

// ------------------------------------------------------------------------------------------------ commands

/** Starts a manual match at `lt` ("Go"), with an Autonomous START the flow saw before it. */
function startAt(lt: number, earlyAuto: FlowState['earlyAuto']): boolean {
  const { clock, flow } = usePracticeClock.getState();
  if (clock.status === 'running') return false;
  markSource.clear();
  usePracticeClock.setState({ flow: abortFlow({ ...flow, phase: 'idle' }) });
  dispatch(startClock(clock, getSeasonTiming(), lt, { source: 'manual', matchId: practiceMatchId(), earlyAuto }));
  if (usePracticeClock.getState().clock.status === 'running') matchSounds(usePracticeClock.getState().clock, now());
  return usePracticeClock.getState().clock.status === 'running';
}

/** Starts a match now, without Setup or the countdown (tests, and the UI audit). */
export function startPracticeMatch(): boolean {
  return startAt(now(), usePracticeClock.getState().flow.earlyAuto);
}

/** Opens Setup (the checklist) before a match.  Returns false while a match or a countdown runs. */
export function setupPracticeMatch(): boolean {
  const { clock, flow } = usePracticeClock.getState();
  if (clock.status === 'running' || flow.phase !== 'idle') return false;
  usePracticeClock.setState({ flow: beginSetup(flow) });
  return true;
}

/** Ticks or unticks a Setup checklist item. */
export function setPracticeCheck(id: ChecklistId, on: boolean): void {
  const { flow } = usePracticeClock.getState();
  usePracticeClock.setState({ flow: setCheck(flow, id, on) });
}

/** Ready: the countdown starts now (call it from the click, so the sounds can start their audio). */
export function readyPracticeMatch(): boolean {
  const { flow } = usePracticeClock.getState();
  const next = readyFlow(flow, now());
  if (next === flow) return false;
  usePracticeClock.setState({ flow: next });
  countdownSounds(next, now());
  syncTicker();
  return true;
}

/**
 * Abort, in any phase: Setup, the countdown, and waiting go back to idle; a running match ends now (after the page's
 * confirmation) and plays the abort sound.  Every sound still playing stops first.
 */
export function abortPracticeMatch(): void {
  const { flow, clock } = usePracticeClock.getState();
  stopSounds();
  if (flow.phase !== 'idle') {
    usePracticeClock.setState({ flow: abortFlow(flow) });
    syncTicker();
    return;
  }
  const t = now();
  const wasRunning = clock.status === 'running' && clock.startLt != null;
  dispatch(abortClock(clock, t));
  if (wasRunning && usePracticeClock.getState().clock.aborted) playMoment(abortMoment((t - (clock.startLt ?? t)) / 1000));
}

/** Adds one of Kinetic's own marks to the running (or just ended) match: practice/matchRuntime.ts. */
export function notePracticeMatch(code: ClockNoteCode, label: string, data?: Record<string, unknown>, lt: number = now()): void {
  dispatch(noteClock(usePracticeClock.getState().clock, lt, code, label, data));
}

/** Back to Ready with the season timing now (drops a running match without marks; abort it first to mark the end). */
export function resetPracticeClock(): void {
  usePracticeClock.setState({ clock: resetClock(getSeasonTiming()), flow: idleFlow() });
  syncTicker();
}

/**
 * Puts the clock in period `periodId` with `remainingS` seconds left, without marks or tones: for the UI audit's state
 * captures (the Practice page exposes it only under the audit).  Returns false for an unknown period.
 */
export function jumpPracticeClock(periodId: string, remainingS: number): boolean {
  const { clock } = usePracticeClock.getState();
  const timing = clock.status === 'running' ? clock.timing : getSeasonTiming();
  const next = jumpClock(clock, timing, now(), periodId, remainingS, clock.matchId ?? practiceMatchId());
  if (next === clock) return false;
  usePracticeClock.setState({ clock: next });
  syncTicker();
  return true;
}

/** Turns Follow the robot on or off. */
export function setFollowRobot(on: boolean): void {
  usePracticeClock.setState({ follow: !!on });
}

/** Sets the match's alliance (the Practice page's Red / Blue choice). */
export function setPracticeAlliance(alliance: AllianceId | null): void {
  usePracticeClock.setState({ alliance });
}

/** Follow the robot can start a match now: it is on, and competition mode is off. */
export function followActive(s: Pick<PracticeClockStore, 'follow'> = usePracticeClock.getState()): boolean {
  return s.follow && !useRobot.getState().competitionLocal;
}

/** React hook: whether Follow the robot is on and allowed (competition mode turns it off). */
export function useFollowActive(): boolean {
  const follow = usePracticeClock((s) => s.follow);
  const competition = useRobot((s) => s.competitionLocal);
  return follow && !competition;
}

// ------------------------------------------------------------------------------------------------ follow the robot

let armed = 0;
let robotUnsub: (() => void) | null = null;

/** An OpMode state that began longer ago than this (robot clock) is a snapshot, such as the state a reconnect sends. */
const FOLLOW_MAX_AGE_MS = 2000;

/** How long ago (ms) the robot's OpMode state began (its robot-clock `ts`): 0 when unknown or in the future. */
function stateAge(robotTs: number): number {
  const ago = robotNowMs() - robotTs;
  return Number.isFinite(ago) ? Math.max(0, ago) : 0;
}

/** The Autonomous OpMode the live robot reports in INIT now (Setup's INIT item), or null; nothing in competition mode. */
function robotAutoInit(s: ReturnType<typeof useRobot.getState>): string | null {
  const st = s.opModeState;
  if (!st || st.state !== 'INIT' || isIdleOpMode(st.name) || !linkAllowed(s)) return null;
  return s.opModes.find((o) => o.name === st.name)?.flavor === 'AUTONOMOUS' ? st.name : null;
}

function watchRobot() {
  robotUnsub = useRobot.subscribe((s, prev) => {
    if (s.opModeState !== prev.opModeState || s.opModes !== prev.opModes || s.status !== prev.status || s.competitionLocal !== prev.competitionLocal) {
      const { flow } = usePracticeClock.getState();
      const init = robotAutoInit(s);
      if (init !== flow.robotInit) usePracticeClock.setState({ flow: setRobotInit(flow, init) });
    }
    const st = s.opModeState;
    if (!st || st.state !== 'RUNNING' || isIdleOpMode(st.name) || s.source !== 'live' || s.competitionLocal) return;
    const was = prev.opModeState;
    if (was && was.state === 'RUNNING' && was.name === st.name && was.ts === st.ts) return;
    // Only an OpMode that just entered RUNNING counts.  A state that began earlier (the current state the robot sends
    // on a reconnect, mid-AUTO or mid-TELEOP) neither starts a match nor gives a TELEOP mark with a wrong delay.
    const ago = stateAge(st.ts);
    if (ago > FOLLOW_MAX_AGE_MS) return;
    const info = s.opModes.find((o) => o.name === st.name);
    const { clock, flow } = usePracticeClock.getState();
    const follow = followActive();
    const lt = now() - ago;
    if (clock.status !== 'running' && info?.flavor === 'AUTONOMOUS' && !follow) {
      // Follow the robot off: an Autonomous START before "Go" is kept for the start's mark.
      const next = noteEarlyAuto(flow, st.name ?? '', lt);
      if (next !== flow) usePracticeClock.setState({ flow: next });
      return;
    }
    if (clock.status !== 'running' && (!follow || info?.flavor !== 'AUTONOMOUS')) return;
    const goLt = clock.status !== 'running' && (flow.phase === 'countdown' || flow.phase === 'waiting') ? flow.goLt : null;
    if (clock.status !== 'running') {
      markSource.clear();
      usePracticeClock.setState({ flow: abortFlow(flow) });
    }
    dispatch(
      observeOpMode(
        clock,
        getSeasonTiming(),
        // C7: `autoTransition` arrives with INTEROP-SPEC; read it defensively until the protocol type carries it.
        { name: st.name ?? '', flavor: info?.flavor, lt, autoTransition: (info as { autoTransition?: string } | undefined)?.autoTransition ?? null },
        { follow, matchId: practiceMatchId(), goLt },
      ),
    );
    const started = usePracticeClock.getState().clock;
    if (started.status === 'running') matchSounds(started, now());
  });
}

/** Something shows the practice clock now (the Practice page, or a Match timer in practice mode). */
export function practiceClockArmed(): boolean {
  return armed > 0;
}

/**
 * Something shows the practice clock: Follow the robot listens to the robot while at least one caller is armed.
 * Returns the function that disarms again (call it on unmount).
 */
export function armPracticeClock(): () => void {
  armed++;
  if (armed === 1 && !robotUnsub) watchRobot();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    armed = Math.max(0, armed - 1);
    if (armed === 0 && robotUnsub) {
      robotUnsub();
      robotUnsub = null;
    }
  };
}

// ------------------------------------------------------------------------------------------------ views and links

/** The clock as shown now: `readyTiming` (normally `useSeasonTiming()`) is what a clock shows before a start. */
export function practiceClockView(readyTiming: SeasonTiming): ClockView {
  return clockView(usePracticeClock.getState().clock, readyTiming, now());
}

/** React hook: the clock view, redrawn 10 times a second while a match or the countdown runs. */
export function usePracticeClockView(readyTiming: SeasonTiming): ClockView {
  const clock = usePracticeClock((s) => s.clock);
  const counting = usePracticeClock((s) => s.flow.phase === 'countdown');
  const [, tick] = useState(0);
  const running = clock.status === 'running' || counting;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => tick((t) => t + 1), 100);
    return () => clearInterval(id);
  }, [running]);
  return clockView(clock, readyTiming, now());
}

/**
 * The words of the sound moment on screen now (every cue is also written): "3", "Go", "Drivers, pick up your
 * controllers", "Final 20 seconds", ...; null when none.  Read it in a component that redraws with the clock view.
 */
export function practiceCaption(): string | null {
  const { clock, flow } = usePracticeClock.getState();
  const t = now();
  if (flow.phase === 'countdown' && flow.readyLt != null) return captionAt(countdownSchedule(), (t - flow.readyLt) / 1000);
  if (clock.status !== 'running' || clock.startLt == null) return null;
  return captionAt(matchSoundSchedule(clock.timing), (t - clock.startLt) / 1000);
}

/** The running match at this moment, for the shot log (match id, match time in s, period id), or null. */
export function practiceShotMatch(): { matchId: string; matchS: number; period: string } | null {
  const { clock } = usePracticeClock.getState();
  if (clock.status !== 'running' || clock.startLt == null || !clock.matchId) return null;
  const matchS = (now() - clock.startLt) / 1000;
  const p = periodAt(clock.timing, matchS);
  if (!p) return null;
  return { matchId: clock.matchId, matchS, period: p.id };
}

/** The Practice page's scorer hooks for shots of the running match. */
export interface PracticeScorer<Shot = unknown> {
  onShot?(shot: Shot): void;
  addAchievement?(achievementId: string, shot: Shot): void;
}

let scorer: PracticeScorer<never> | null = null;

/** Attaches the scorer (the Practice page); returns the function that detaches it. */
export function attachPracticeScorer<Shot>(s: PracticeScorer<Shot>): () => void {
  const mine = s as PracticeScorer<never>;
  scorer = mine;
  usePracticeClock.setState({ scorer: true });
  return () => {
    if (scorer !== mine) return;
    scorer = null;
    usePracticeClock.setState({ scorer: false });
  };
}

/** The shot log's link to the practice match (the shape of ShotSession's `ShotMatchLink`). */
export interface PracticeShotLink<Shot = unknown> {
  current(): { matchId: string; matchS: number; period: string } | null;
  onShot?(shot: Shot): void;
  addAchievement?(achievementId: string, shot: Shot): void;
}

/**
 * React hook: the shot log's match link.  `addAchievement` is present only while the Practice page's scorer is
 * attached, so the shot log shows no "+1" button that would do nothing.
 */
export function usePracticeShotLink<Shot>(): PracticeShotLink<Shot> {
  const attached = usePracticeClock((s) => s.scorer);
  return useMemo<PracticeShotLink<Shot>>(() => {
    const link: PracticeShotLink<Shot> = {
      current: practiceShotMatch,
      onShot: (shot) => (scorer as PracticeScorer<Shot> | null)?.onShot?.(shot),
    };
    if (attached) link.addAchievement = (id, shot) => (scorer as PracticeScorer<Shot> | null)?.addAchievement?.(id, shot);
    return link;
  }, [attached]);
}
