// The shared start and stop model for tests and tunes run by one person ("attended start").
// Every test has exactly one start kind; the user never picks one:
//   read   nothing moves (the robot may still call it powered): one click, no countdown, a latched run
//   hand   the robot is unpowered and the person moves it: one click, no countdown, not latched
//   stand  powered, the robot moves itself: one click, a countdown (3 s or more), then a latched run
//   walk   powered with the person's hands on the robot: one click and a longer countdown (or the gamepad chord and 3 s)
//   hold   positioning control (mechanism JOG): press and hold, today's hold-to-run code path
// Pure: no React, no store, no window at load, so node tests load it directly.  The run settings type is a type import.
import type { RunSettings } from './runSettings';

export type StartKind = 'read' | 'hand' | 'stand' | 'walk' | 'hold';
export type StartSource = 'laptop' | 'gamepad';
/** The acknowledgment a test card still needs before its Start runs (the Start button records it). */
export type Ack = 'space' | 'free' | 'full' | null;
/** How a run, a countdown, or a start request ended (TestControls onEnded). */
export type RunEnd = 'done' | 'stopped' | 'fault' | 'cancelled' | 'refused';

// ------------------------------------------------------------------------------------------------ stop reasons

export const STOP_REASON_KEY = 'Stopped with a key.';
export const STOP_REASON_CLICK = 'Stopped with a click.';
export const STOP_REASON_GAMEPAD = 'Stopped from the gamepad.';
export const STOP_REASON_GAMEPAD_LOST = 'Stopped: the gamepad stopped reporting.';
export const STOP_REASON_BLUR = 'Stopped: Kinetic lost focus.';
export const STOP_REASON_HIDDEN = 'Stopped: the Kinetic window was hidden.';
export const STOP_REASON_LEFT = 'Stopped: you left the page.';
export const STOP_REASON_FROZEN_POSE =
  "Stopped: the wheels turned but the robot's position did not change. Check the localizer and that the wheels touch the floor.";
export const STOP_REASON_NO_POSE = 'Stopped: the localizer gave no position.';
export const STOP_REASON_STREAM = 'Stopped: the robot stopped sending test data.';
/** The start request failed after the robot had already begun the run (a late reply or a timeout): the app stops it. */
export const STOP_REASON_START_FAILED = 'Stopped: the robot did not confirm the start.';

// ------------------------------------------------------------------------------------------------ words

export const CANCELLED_TEXT = 'Canceled. Nothing was sent to the robot.';
/** The countdown woke too late (tuning/countdown.ts): nothing is sent, the person starts again. */
export const COUNTDOWN_PAUSED = 'The countdown was stopped because the computer paused. Start it again.';
export const REFUSE_FOCUS = 'Click the Kinetic window first.';
export const REFUSE_NO_TARGET = 'Pick the next test on the laptop first.';
export const REFUSE_PRACTICE = 'Practice stopping once on the laptop first.';
export const REFUSE_HUB = 'Confirm on the laptop that the Driver Hub is in your hand first.';
export const FULL_POWER_LINE = 'Full power';
export const HUB_IN_HAND_LINE = 'Keep the Driver Hub in your hand';
export const HUB_CONFIRM = 'The Driver Hub is in my hand';
export const HUB_CONFIRM_BUTTON = 'Yes, start';
export const UNGUARDED_LINE = 'No frozen-position check on this run.';
/** The test the card would start changed during the countdown (a new spec): nothing is sent, the person starts again. */
export const REFUSE_SPEC_CHANGED = 'The test changed during the countdown. Start it again.';
export const WAKE_FALLBACK = 'Keep the laptop awake while you test.';

/** What to do when a stop does not work: the end of the stop sentence. */
export const HUB_STOP = 'If it does not stop, press STOP on the Driver Station. If that fails, turn off the robot\'s main power switch if you can reach it safely.';
/** Follows HUB_STOP where people read before they start; the run view stays short. */
export const POWER_OFF = 'Keep clear of a raised lift or arm: it can drop when the power goes off.';

/**
 * The one sentence that says how to stop, for every page.  `any`: any key or click stops it too (a latched run or a
 * countdown); `hand`: other keys and clicks stay free (a test done by hand, a run whose values you edit).  It names
 * gamepad X only when X really stops the run (`pad`), and "X or B" when the robot reads B as a stop too (`b`: the
 * robot's solo rules).
 */
export function howToStop(ways: 'any' | 'hand', pad = false, b = false): string {
  const x = b ? 'gamepad X or B' : 'gamepad X';
  if (ways === 'hand') return pad ? `To stop: Esc, STOP, or ${x}.` : 'To stop: Esc or STOP.';
  return pad ? `To stop: any key, a click, STOP, or ${x}.` : 'To stop: any key, a click, or STOP.';
}

/** The end of the practice drill's stop sentence: nothing moves there, and a few tests keep other keys and clicks free. */
const DRILL_TESTS = 'Most tests stop the same way, and each test shows how.';

/** The run view's stop legend for each kind of run, when gamepad X stops it (a page holds the gamepad remote). */
export const LEGENDS = {
  powered: `${howToStop('any', true)} ${HUB_STOP}`,
  hand: howToStop('hand', true),
  band: `${howToStop('hand', true)} ${HUB_STOP}`,
  opmode: `${howToStop('any')} ${HUB_STOP}`,
  drill: `${howToStop('any', true).replace('To stop:', 'To stop the countdown:')} ${DRILL_TESTS}`,
} as const;
export type LegendKind = keyof typeof LEGENDS;

/** The same legends when gamepad X does nothing (no page holds the remote, it is off in Run options, or an older library). */
export const LEGENDS_NO_PAD: Record<LegendKind, string> = {
  powered: LEGENDS.opmode,
  hand: howToStop('hand'),
  band: `${howToStop('hand')} ${HUB_STOP}`,
  opmode: LEGENDS.opmode,
  drill: `${howToStop('any').replace('To stop:', 'To stop the countdown:')} ${DRILL_TESTS}`,
};

/**
 * The legend to show: it names gamepad X only when X really stops the run (`pad`), and "X or B" when the robot reads B
 * as a stop too (`b`: the robot's solo rules).
 */
export function legendText(kind: LegendKind, pad: boolean, b = false): string {
  if (!pad) return LEGENDS_NO_PAD[kind];
  return b ? LEGENDS[kind].replace('gamepad X.', 'gamepad X or B.') : LEGENDS[kind];
}

/** The hint under a test card's Start; it names gamepad X only when X really stops the run (`pad`), and B with `b`. */
export function hintFor(kind: StartKind, holdPath: boolean, pad = false, b = false): string {
  if (holdPath) return `Hold the button (or Enter) to run; letting go stops the test. ${howToStop('hand')}`;
  if (kind === 'hand') return howToStop('hand', pad, b);
  const stops = howToStop('any', pad, b);
  if (kind === 'read') return stops;
  return `Starts after a short countdown. ${stops}`;
}

// ------------------------------------------------------------------------------------------------ kinds

/** The kinds the robot runs powered: their runs are latched, and any key or click stops them. */
export function isPoweredKind(kind: StartKind): boolean {
  return kind === 'read' || kind === 'stand' || kind === 'walk';
}

/**
 * The kind a TestControls uses: the given one; with no `kind`, a caller written before click mode keeps today's
 * behavior: hold-to-run callers get Hold (today's hold path, byte for byte) and the others Hand.  Click mode is opted
 * into only by passing a kind, so a page that has not adopted the solo API never gets a latched run without the guards
 * click mode needs (the 0.5 limit, the budget, the watchdog options, the Driver Hub check).
 */
export function resolveKind(kind: StartKind | undefined, holdToRun: boolean | undefined): StartKind {
  return kind ?? (holdToRun ? 'hold' : 'hand');
}

/** Whether this control takes today's hold-to-run path: the Hold kind, or "Require holding the button" on a powered kind. */
export function usesHoldPath(kind: StartKind, requireHold: boolean): boolean {
  return kind === 'hold' || (requireHold && isPoweredKind(kind));
}

/** Countdown before the robot gets testStart: read, hand, and hold 0; stand 3, 5, or 10; walk 5 to 15 (3 from the gamepad). */
export function countdownSeconds(kind: StartKind, source: StartSource, s: Pick<RunSettings, 'standBackS' | 'walkUpS'>): number {
  if (kind === 'stand') return Math.max(3, finiteOr(s.standBackS, 3));
  if (kind === 'walk') return source === 'gamepad' ? 3 : Math.min(15, Math.max(5, finiteOr(s.walkUpS, 10)));
  return 0;
}

function finiteOr(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

// ------------------------------------------------------------------------------------------------ keys

/** Keys that never stop a run or cancel a countdown on their own (Insert is a screen reader modifier). */
export const MODIFIER_KEYS: ReadonlySet<string> = new Set([
  'Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'CapsLock', 'Insert', 'Fn', 'FnLock', 'Hyper', 'Super', 'Symbol',
  'SymbolLock', 'NumLock', 'ScrollLock', 'Unidentified', 'Dead', 'Process',
]);

export function isModifierKey(key: string): boolean {
  return MODIFIER_KEYS.has(key);
}

export function isEscKey(key: string): boolean {
  return key === 'Escape' || key === 'Esc';
}

/**
 * Whether a key stops the run that shows: during a powered run any non-modifier key, Space included; during a hand
 * run or a band-view (live edit) run only Esc.  The run view never calls preventDefault on Space.
 */
export function isRunStopKey(
  e: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean },
  kind: StartKind,
  liveEdit: boolean,
): boolean {
  if (isModifierKey(e.key)) return false;
  if (isEscKey(e.key)) return true;
  if (kind === 'hand' || kind === 'hold' || liveEdit) return false;
  return true;
}

// ------------------------------------------------------------------------------------------------ start labels

const ACK_LABELS: Record<Exclude<Ack, null>, string> = {
  space: 'Space is clear: start',
  free: 'Free to move: start',
  full: 'Allow full power: start',
};

/**
 * The Start button's label: the pending acknowledgment's words, else the card's own label, else Start (Hold to run on
 * the hold path).  The card's label is shown as given (the page owns its words), except that a label written for
 * the hold path never says "Hold" on a one-click button: the generic "Hold to run" reads "Start", and "Hold to ramp"
 * reads "Ramp".
 */
export function startLabelFor(kind: StartKind, opts: { ack?: Ack; base?: string }): string {
  if (opts.ack) return ACK_LABELS[opts.ack];
  if (kind === 'hold') return opts.base || 'Hold to run';
  const base = opts.base?.trim();
  if (!base || /^hold to run$/i.test(base)) return 'Start';
  const m = /^hold to (.+)$/i.exec(base);
  if (m) return m[1].charAt(0).toUpperCase() + m[1].slice(1);
  return opts.base!;
}

/** The hold path's label (Require holding the button): the card's label when it already says Hold, else "Hold: <label>". */
export function holdLabel(base: string | undefined): string {
  if (!base || /^start$/i.test(base.trim())) return 'Hold to run';
  return /^hold\b/i.test(base.trim()) ? base : `Hold: ${base}`;
}

/** The refusal a gamepad start gets while the card still waits for an acknowledgment at the laptop. */
export function ackRefusal(ack: Exclude<Ack, null>): string {
  return `Press "${ACK_LABELS[ack]}" on the laptop first.`;
}

// ------------------------------------------------------------------------------------------------ read kind

/** CHECKS entries that only read the robot (MechanismTests runMode and countedVsFed): a spec of only these is Read. */
export const READ_KIND_CHECKS: ReadonlySet<string> = new Set(['runMode', 'countedVsFed']);

/** A CHECKS spec whose every check only reads; any other CHECKS list, or any other test, is not Read. */
export function isReadKindSpec(spec: { test: string; params?: unknown }): boolean {
  if (spec.test !== 'CHECKS') return false;
  const p = spec.params;
  const checks = p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>).checks : undefined;
  return Array.isArray(checks) && checks.length > 0 && checks.every((c) => typeof c === 'string' && READ_KIND_CHECKS.has(c));
}

// ------------------------------------------------------------------------------------------------ focus

/** A start needs the Kinetic window focused and visible (a gamepad chord can arrive while another app has focus). */
export function startFocusOk(doc: { hasFocus(): boolean; visibilityState: string }): boolean {
  try {
    return doc.visibilityState === 'visible' && doc.hasFocus();
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------------------------------------ the run view's state

/**
 * 'cancelled' is a countdown the person (or a page change) called off; 'refused' is a start the robot or the app refused
 * (after testStart, or before anything was sent), which reads "Not started" with the reason.  'waiting' is the robot
 * holding still for a gamepad answer (the A before a trial, or keep, again, or discard after a result; tuning/soloRun.ts).
 */
export type RunViewState = 'counting' | 'running' | 'push' | 'still' | 'waiting' | 'done' | 'stopped' | 'fault' | 'cancelled' | 'refused';

/** The big state word of the run view. */
export function runStateWord(state: RunViewState, secondsLeft?: number): string {
  switch (state) {
    case 'counting':
      return `Starting in ${Math.max(0, Math.ceil(secondsLeft ?? 0))}`;
    case 'running':
      return 'Running';
    case 'push':
      return 'Push now';
    case 'still':
      return 'Hold still';
    case 'waiting':
      return 'Waiting';
    case 'done':
      return 'Done';
    case 'stopped':
      return 'Stopped';
    case 'fault':
      return 'Fault';
    case 'cancelled':
      return 'Canceled';
    case 'refused':
      return 'Not started';
  }
}

/** The state words announced by the live region (never the seconds). */
export function runStateAnnounce(state: RunViewState): string {
  return state === 'counting' ? 'Starting' : runStateWord(state);
}

/**
 * The robot's phase text in plain words for the run view: "waiting for a push" gives "Push the robot now" and the
 * push view; "hold still" gives "Hold still".  Anything else keeps the robot's own sentence, starting with a capital
 * ("ramping forward" reads "Ramping forward").
 */
export function plainPhase(message: string | null | undefined): { state: 'running' | 'push' | 'still'; text: string | null } {
  const m = (message ?? '').trim();
  if (!m) return { state: 'running', text: null };
  if (/waiting for a push|push (it|the robot) now/i.test(m)) return { state: 'push', text: 'Push the robot now' };
  if (/hold (it )?still/i.test(m)) return { state: 'still', text: 'Hold still' };
  return { state: 'running', text: m.charAt(0).toUpperCase() + m.slice(1) };
}

/**
 * The run view's instruction line once the countdown is over: the robot's phase in plain words while it runs (never the
 * state word a second time, so "Hold still" shows once), else the card's own line; none once the run ended, since the
 * countdown's "Stand back" no longer applies (the end's reason shows instead).
 */
export function runInstruction(
  view: RunViewState,
  phase: { state: RunViewState; text: string | null },
  cardInstruction?: string,
): string | undefined {
  if (view === 'done' || view === 'stopped' || view === 'fault' || view === 'cancelled' || view === 'refused') return undefined;
  if (phase.text) return phase.text === runStateWord(phase.state) ? undefined : phase.text;
  return cardInstruction;
}

/** "0:07" for seconds. */
export function clockText(s: number): string {
  const t = Math.max(0, Math.floor(Number.isFinite(s) ? s : 0));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/** "0:07 of 0:45", or "0:07" when the cap is unknown. */
export function progressText(elapsedS: number, capS?: number | null): string {
  return capS != null && Number.isFinite(capS) && capS > 0 ? `${clockText(elapsedS)} of ${clockText(capS)}` : clockText(elapsedS);
}
