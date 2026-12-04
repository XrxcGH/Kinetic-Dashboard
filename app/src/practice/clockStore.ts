// The practice clock at run time (PRACTICE-MATCH-SPEC 4.6, item 7b plan S5): one clock for the whole app, so the
// Practice page, a Dashboard Match timer in `practice` mode, and the shot log's match link all show the same match.
//
//   Clock      practice/clock.ts (pure) driven by `performance.now()`, the recorder's clock, ticked every 100 ms while
//              a match runs.  The match keeps the season timing it started with (lib/season.ts `getSeasonTiming()`).
//   Marks      every phase change, cue, the end, and a late TELEOP OpMode go to the open recording through `addMark`
//              (robot/recorder.ts) and to the live mark source `practice-clock` (`registerMarkSource` in
//              robot/events.ts), so live graphs and replays show them.
//   Tones      practice/tones.ts, off by default; the Start click creates the AudioContext.
//   Follow     While something shows the clock (`armPracticeClock()`; the Match timer's practice mode and the Practice
//              page), an AUTONOMOUS OpMode entering RUNNING on the live robot starts a match.  Off in competition mode
//              (the app setting; R704/R904): manual Start still works there, because it needs no radio.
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
  observeOpMode,
  periodAt,
  practiceMatchId,
  readyClock,
  resetClock,
  startClock,
  type ClockEvent,
  type ClockState,
  type ClockStep,
  type ClockView,
} from './clock';
import { playEventTone, prepareTones } from './tones';

// ------------------------------------------------------------------------------------------------ store

export interface PracticeClockStore {
  clock: ClockState;
  /** Follow the robot: an AUTONOMOUS OpMode start starts a match (default on). */
  follow: boolean;
  /** The alliance of the match (the Practice page sets it); null = not chosen. */
  alliance: AllianceId | null;
  /** true while the Practice page's scorer is attached (the shot log then offers "+1 <achievement>"). */
  scorer: boolean;
}

/** The practice clock (zustand). Read `clock` for the state; use `usePracticeClockView()` to show it. */
export const usePracticeClock = create<PracticeClockStore>(() => ({
  clock: readyClock(getSeasonTiming()),
  follow: true,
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

/** Events older than this when they are dispatched (a tab that slept) still get marks but no tone. */
const TONE_FRESH_MS = 1500;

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
  const t = now();
  for (const ev of step.events) {
    const mark = clockEventMark(ev, step.state);
    markSource.add(mark, ev.lt);
    addMark(mark, ev.lt);
    if (t - ev.lt <= TONE_FRESH_MS) playEventTone(ev);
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

// ------------------------------------------------------------------------------------------------ ticker

let ticker: ReturnType<typeof setInterval> | null = null;

function syncTicker() {
  const running = usePracticeClock.getState().clock.status === 'running';
  if (running && ticker == null) {
    ticker = setInterval(tickPracticeClock, 100);
    (ticker as unknown as { unref?: () => void }).unref?.();
  } else if (!running && ticker != null) {
    clearInterval(ticker);
    ticker = null;
  }
}

/** Advances the clock to now (the ticker calls it every 100 ms while a match runs). */
export function tickPracticeClock(): void {
  dispatch(advanceClock(usePracticeClock.getState().clock, now()));
}

// ------------------------------------------------------------------------------------------------ commands

/** Starts a match now (the Start button: call it from the click, so the tones can start their audio). */
export function startPracticeMatch(): boolean {
  const { clock } = usePracticeClock.getState();
  if (clock.status === 'running') return false;
  prepareTones();
  markSource.clear();
  dispatch(startClock(clock, getSeasonTiming(), now(), { source: 'manual', matchId: practiceMatchId() }));
  return usePracticeClock.getState().clock.status === 'running';
}

/** Ends the running match now (after the page's confirmation). */
export function abortPracticeMatch(): void {
  dispatch(abortClock(usePracticeClock.getState().clock, now()));
}

/** Back to Ready with the season timing now (drops a running match without marks; abort it first to mark the end). */
export function resetPracticeClock(): void {
  usePracticeClock.setState({ clock: resetClock(getSeasonTiming()) });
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

function watchRobot() {
  robotUnsub = useRobot.subscribe((s, prev) => {
    const st = s.opModeState;
    if (!st || st.state !== 'RUNNING' || isIdleOpMode(st.name) || s.source !== 'live') return;
    const was = prev.opModeState;
    if (was && was.state === 'RUNNING' && was.name === st.name && was.ts === st.ts) return;
    // Only an OpMode that just entered RUNNING counts.  A state that began earlier (the current state the robot sends
    // on a reconnect, mid-AUTO or mid-TELEOP) neither starts a match nor gives a TELEOP mark with a wrong delay.
    const ago = stateAge(st.ts);
    if (ago > FOLLOW_MAX_AGE_MS) return;
    const info = s.opModes.find((o) => o.name === st.name);
    const { clock } = usePracticeClock.getState();
    const follow = followActive();
    if (clock.status !== 'running' && (!follow || info?.flavor !== 'AUTONOMOUS')) return;
    if (clock.status !== 'running') markSource.clear();
    dispatch(
      observeOpMode(
        clock,
        getSeasonTiming(),
        // C7: `autoTransition` arrives with INTEROP-SPEC; read it defensively until the protocol type carries it.
        { name: st.name ?? '', flavor: info?.flavor, lt: now() - ago, autoTransition: (info as { autoTransition?: string } | undefined)?.autoTransition ?? null },
        { follow, matchId: practiceMatchId() },
      ),
    );
  });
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

/** React hook: the clock view, redrawn 10 times a second while a match runs. */
export function usePracticeClockView(readyTiming: SeasonTiming): ClockView {
  const clock = usePracticeClock((s) => s.clock);
  const [, tick] = useState(0);
  const running = clock.status === 'running';
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => tick((t) => t + 1), 100);
    return () => clearInterval(id);
  }, [running]);
  return clockView(clock, readyTiming, now());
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
