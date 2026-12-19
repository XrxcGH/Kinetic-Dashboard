// The practice match before the clock starts (practice-real plan, decisions 3 and 4): a pure state machine
//
//   idle -> setup -> countdown -> (the clock starts on "Go")      Follow the robot off (the default)
//   idle -> setup -> countdown -> waiting -> (the robot's START)   Follow the robot on
//
//   Setup      Untimed, like the field's setup: a short checklist (robot placed, Auto OpMode chosen and INIT'd, drivers
//              behind the line).  The INIT item ticks by itself while the robot reports an Autonomous OpMode in INIT
//              (never in competition mode, which reads nothing).  Ready works with items unticked: the list is a
//              reminder, as on the field, where the referee, not a checklist, decides.
//   Countdown  Ready starts the 6 s countdown of FTC Live (`READY_COUNTDOWN_S`, soundCues.ts), its digits 6 down to 1
//              as on the field's display; on "Go" the match clock starts (practice/clock.ts).
//              With Follow the robot on, "Go" is the signal to press START, and the robot's Autonomous START starts
//              the clock (`waiting`).
//   Early      With Follow the robot off, an Autonomous OpMode that starts before "Go" is kept (`earlyAuto`) and
//              becomes a mark when the clock starts ("Autonomous OpMode started 0.4 s before AUTO began").
//   Abort      Works in every phase: back to idle, nothing marked (no match has started).
//
// Pure and node-importable (no runtime imports).
import { READY_COUNTDOWN_S } from './soundCues.ts';

export type FlowPhase = 'idle' | 'setup' | 'countdown' | 'waiting';
export type ChecklistId = 'placed' | 'initd' | 'drivers';

export interface ChecklistItem {
  id: ChecklistId;
  label: string;
  /** How it gets ticked, for its hint. */
  hint: string;
}

export const CHECKLIST: readonly ChecklistItem[] = [
  { id: 'placed', label: 'Robot placed', hint: 'In its starting spot, as for a match.' },
  { id: 'initd', label: 'Auto OpMode chosen and INIT pressed', hint: 'On the Driver Station. Ticks by itself when the robot reports INIT.' },
  { id: 'drivers', label: 'Drivers behind the line', hint: 'Hands off the controllers until TELEOP.' },
];

export interface FlowState {
  phase: FlowPhase;
  /** Items ticked by hand. */
  checks: Readonly<Record<ChecklistId, boolean>>;
  /** The Autonomous OpMode the robot reports in INIT now (ticks `initd`), or null. */
  robotInit: string | null;
  /** Local ms of Ready (the countdown's start), or null. */
  readyLt: number | null;
  /** Local ms of "Go" (Ready + READY_COUNTDOWN_S), or null. */
  goLt: number | null;
  /** An Autonomous OpMode that started before "Go" (Follow the robot off), or null. */
  earlyAuto: { name: string; lt: number } | null;
}

const NO_CHECKS: Readonly<Record<ChecklistId, boolean>> = Object.freeze({ placed: false, initd: false, drivers: false });

export function idleFlow(): FlowState {
  return { phase: 'idle', checks: NO_CHECKS, robotInit: null, readyLt: null, goLt: null, earlyAuto: null };
}

/** Opens Setup with an empty checklist (from idle only; a setup or countdown in progress stays as it is). */
export function beginSetup(state: FlowState): FlowState {
  if (state.phase !== 'idle') return state;
  return { ...idleFlow(), phase: 'setup', robotInit: state.robotInit };
}

/** Ticks or unticks a checklist item by hand (in Setup). */
export function setCheck(state: FlowState, id: ChecklistId, on: boolean): FlowState {
  if (state.phase !== 'setup' || state.checks[id] === !!on) return state;
  return { ...state, checks: { ...state.checks, [id]: !!on } };
}

/** The robot's Autonomous OpMode in INIT now (null: none).  Kept in every phase, so Setup opens already ticked. */
export function setRobotInit(state: FlowState, name: string | null): FlowState {
  return state.robotInit === name ? state : { ...state, robotInit: name };
}

/** Whether an item is ticked: by hand, or (INIT) by the robot. */
export function isChecked(state: FlowState, id: ChecklistId): boolean {
  return state.checks[id] || (id === 'initd' && !!state.robotInit);
}

/** Ticked items, of all. */
export function checkedCount(state: FlowState): number {
  return CHECKLIST.filter((c) => isChecked(state, c.id)).length;
}

/** Ready: the countdown starts at `lt` (from Setup only). */
export function readyFlow(state: FlowState, lt: number): FlowState {
  if (state.phase !== 'setup' || !Number.isFinite(lt)) return state;
  return { ...state, phase: 'countdown', readyLt: lt, goLt: lt + READY_COUNTDOWN_S * 1000 };
}

/**
 * Moves the countdown to `lt`.  At "Go", `go` is true: with Follow the robot off the caller starts the clock (and the
 * flow goes back to idle); with it on, the flow waits for the robot's START.
 */
export function tickFlow(state: FlowState, lt: number, follow: boolean): { state: FlowState; go: boolean } {
  if (state.phase !== 'countdown' || state.goLt == null || lt < state.goLt) return { state, go: false };
  if (follow) return { state: { ...state, phase: 'waiting' }, go: true };
  return { state: { ...idleFlow(), robotInit: state.robotInit, earlyAuto: state.earlyAuto, goLt: state.goLt }, go: true };
}

/** An Autonomous OpMode started at `lt` before "Go" with Follow the robot off: kept for the start's mark (the first only). */
export function noteEarlyAuto(state: FlowState, name: string, lt: number): FlowState {
  if (state.earlyAuto || (state.phase !== 'setup' && state.phase !== 'countdown')) return state;
  return { ...state, earlyAuto: { name, lt } };
}

/** Back to idle (Abort in Setup, the countdown, or while waiting; also after the clock started). */
export function abortFlow(state: FlowState): FlowState {
  return state.phase === 'idle' && !state.earlyAuto && state.goLt == null ? state : { ...idleFlow(), robotInit: state.robotInit };
}

/** What a clock shows before the start: the countdown's seconds left ("6" down to "1"), then "Go"; else null. */
export function countdownText(state: FlowState, lt: number): string | null {
  if (state.phase === 'waiting') return 'Go';
  if (state.phase !== 'countdown' || state.readyLt == null) return null;
  const s = (lt - state.readyLt) / 1000;
  const n = READY_COUNTDOWN_S - Math.floor(Math.max(0, s));
  return n >= 1 ? String(n) : 'Go';
}

/** The phase pill's words before the start. */
export function flowLabel(state: FlowState): string {
  switch (state.phase) {
    case 'setup':
      return 'Setup';
    case 'countdown':
      return 'Countdown';
    case 'waiting':
      return "Go: waiting for the robot's START";
    default:
      return 'Ready';
  }
}

/** What a clock face shows before the start (the flow wins over the clock), or null when the flow is idle. */
export function flowFace(state: FlowState, lt: number): { label: string; digits: string | null } | null {
  if (state.phase === 'idle') return null;
  return { label: flowLabel(state), digits: countdownText(state, lt) };
}
