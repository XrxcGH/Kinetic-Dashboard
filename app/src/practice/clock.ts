// The practice match clock (PRACTICE-MATCH-SPEC 4.6, item 7b plan S5): a pure state machine
//
//   ready -> auto -> transition -> teleop -> ended
//
// whose periods, lengths, and cues come from the season timing (`seasonTiming(pack)` in shared/season.ts; "None" gives
// AUTO 30 s and TELEOP 120 s with no transition).  Times are local milliseconds on the recorder's clock
// (`performance.now()`), so the marks the runtime store (practice/clockStore.ts) writes line up with recorded messages.
//
//   Start sources  Manual (a Start button; no robot needed, works offline and in competition mode) or Follow the robot
//                  (AUTO starts when an AUTONOMOUS OpMode enters RUNNING).  After the start the clock is the authority,
//                  like the field timer: a TELEOP OpMode started late is a mark, never a clock shift.
//   No pause       The field never pauses.  `abortClock` ends a match early (the page asks for confirmation first).
//   START marks    The first Autonomous START against the start of AUTO (an early one before a manual "Go" comes with
//                  the start), and the first TeleOp START against the start of TELEOP.  Kinetic's own marks (a STOP it
//                  sent, hands-off checks) come in through `noteClock`.  The setup and the countdown before the start
//                  are practice/matchFlow.ts.
//
// Every function returns a new state and the events that happened, in time order, each stamped with the exact local
// time it belongs to (a period boundary, not the tick that noticed it).  `clockView` turns a state into what a clock
// shows: field-style digits (2:30 -> 2:00 through AUTO, 0:08 -> 0:01 in the transition, 2:00 -> 0:00 in TELEOP), the
// phase name, and the cue text (never color alone).
//
// Pure and node-importable: the only runtime import is `phaseMark` from robot/events.ts (itself pure).
import type { PeriodKind, SeasonTiming, TimingCue, TimingPeriod } from '../../shared/season.ts';
import { phaseMark, type Mark } from '../robot/events.ts';

// ------------------------------------------------------------------------------------------------ types

/** Where the clock is: before the start, in a period of a given kind, or after the end. */
export type ClockPhase = 'ready' | PeriodKind | 'ended';

/** What started the match. */
export type ClockStartSource = 'manual' | 'robot';

export interface ClockState {
  status: 'ready' | 'running' | 'ended';
  /** The timing of this match (fixed at the start; in `ready`, the timing the clock was last reset with). */
  timing: SeasonTiming;
  matchId: string | null;
  source: ClockStartSource | null;
  /** Local ms (recorder clock) of the start of the first period. */
  startLt: number | null;
  /** Local ms of the end (the match's full length, or the abort). */
  endLt: number | null;
  aborted: boolean;
  /** Index into `timing.periods` of the period entered last; -1 before the start. */
  periodIndex: number;
  /** Ids of the cues that fired in this match. */
  firedCues: readonly string[];
  /** The AUTONOMOUS OpMode that started the match (Follow the robot), or null. */
  autoOpMode: string | null;
  /** The OpMode the robot queues after AUTO (`autoTransition`, when the robot's OpMode list carries it), or null. */
  autoTransition: string | null;
  /** The first TELEOP OpMode start in this match, or null. */
  teleopOpMode: { name: string; lt: number; delayS: number } | null;
  /** The first AUTONOMOUS OpMode start of this match (the one that started it, with Follow the robot), or null. */
  autoStart: { name: string; lt: number; delayS: number } | null;
}

/** What the start of an Autonomous OpMode is measured against: the start of AUTO, or "Go" (Follow the robot). */
export type AutoStartRef = 'auto' | 'go';

/** A mark Kinetic adds while it watches a match (practice/enforcement.ts decides them). */
export type ClockNoteCode = 'stopAuto' | 'stopEnd' | 'transitionOpMode' | 'transitionMove' | 'afterEnd';

export type ClockEvent =
  | { type: 'start'; lt: number; matchId: string; source: ClockStartSource; opMode: string | null }
  | { type: 'phase'; lt: number; phase: PeriodKind; period: TimingPeriod; index: number }
  | { type: 'cue'; lt: number; cue: TimingCue }
  | { type: 'end'; lt: number; aborted: boolean; matchS: number }
  | { type: 'teleopOpMode'; lt: number; name: string; delayS: number; label: string }
  | { type: 'autoOpMode'; lt: number; name: string; delayS: number; ref: AutoStartRef; label: string }
  | { type: 'note'; lt: number; code: ClockNoteCode; label: string; data?: Record<string, unknown> };

export interface ClockStep {
  state: ClockState;
  events: ClockEvent[];
}

export interface StartOptions {
  source: ClockStartSource;
  matchId: string;
  /** The AUTONOMOUS OpMode that started it (Follow the robot). */
  opMode?: string | null;
  /** The robot's `autoTransition` for that OpMode, when its OpMode list carries one (INTEROP-SPEC). */
  autoTransition?: string | null;
  /** A manual start ("Go"): an Autonomous OpMode that started before it (practice/matchFlow.ts), marked as early. */
  earlyAuto?: { name: string; lt: number } | null;
  /** A start by the robot after a countdown (Follow the robot): local ms of "Go", so the START is marked against it. */
  goLt?: number | null;
}

/** An OpMode that just entered RUNNING (the store detects the change; this module only decides what it means). */
export interface OpModeRunning {
  name: string;
  flavor: string | undefined;
  /** Local ms at which it entered RUNNING. */
  lt: number;
  autoTransition?: string | null;
}

/** Below this many seconds either way, a TELEOP OpMode counts as started with TELEOP. */
export const TELEOP_ON_TIME_S = 0.05;

// ------------------------------------------------------------------------------------------------ helpers

const ms = (s: number) => s * 1000;

/** "2:30" from seconds (whole seconds, never negative). */
export function formatMatchClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds + 1e-6));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A new match id: `practice-<local stamp>` (sorts by time; the same stamp names the match's recording). */
export function practiceMatchId(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `practice-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** "1.4 s" (one decimal). */
const secText = (s: number) => `${(Math.round(Math.abs(s) * 10) / 10).toFixed(1)} s`;

/** The mark label of a TeleOp OpMode start: "TeleOp OpMode started 1.4 s after TELEOP began" (or before, or with). */
export function teleopOpModeLabel(delayS: number): string {
  if (Math.abs(delayS) < TELEOP_ON_TIME_S) return 'TeleOp OpMode started with TELEOP';
  return `TeleOp OpMode started ${secText(delayS)} ${delayS > 0 ? 'after' : 'before'} TELEOP began`;
}

/**
 * The mark label of an Autonomous OpMode start: "Autonomous OpMode started 0.6 s after AUTO began" (or before, or
 * with), or against "Go" when Follow the robot started the match after a countdown.
 */
export function autoOpModeLabel(delayS: number, ref: AutoStartRef = 'auto'): string {
  const what = ref === 'go' ? 'Go' : 'AUTO';
  if (Math.abs(delayS) < TELEOP_ON_TIME_S) return `Autonomous OpMode started with ${what}`;
  return `Autonomous OpMode started ${secText(delayS)} ${delayS > 0 ? 'after' : 'before'} ${ref === 'go' ? 'Go' : 'AUTO began'}`;
}

/** The first TELEOP-kind period of a timing, or null. */
export function firstTeleop(timing: SeasonTiming): TimingPeriod | null {
  return timing.periods.find((p) => p.kind === 'teleop') ?? null;
}

// ------------------------------------------------------------------------------------------------ the machine

/** A clock waiting for its start. */
export function readyClock(timing: SeasonTiming): ClockState {
  return {
    status: 'ready',
    timing,
    matchId: null,
    source: null,
    startLt: null,
    endLt: null,
    aborted: false,
    periodIndex: -1,
    firedCues: [],
    autoOpMode: null,
    autoTransition: null,
    teleopOpMode: null,
    autoStart: null,
  };
}

/** Back to `ready` with `timing` (a running match is dropped without an event; abort it first to mark the end). */
export function resetClock(timing: SeasonTiming): ClockState {
  return readyClock(timing);
}

/**
 * Starts a match at `lt` with `timing` (the season timing now).  Only from `ready` or `ended`; a running match is left
 * as it is (no events).  The first period starts at once.
 */
export function startClock(state: ClockState, timing: SeasonTiming, lt: number, opts: StartOptions): ClockStep {
  if (state.status === 'running' || !Number.isFinite(lt) || !timing.periods.length) return { state, events: [] };
  const started: ClockState = {
    ...readyClock(timing),
    status: 'running',
    matchId: opts.matchId,
    source: opts.source,
    startLt: lt,
    autoOpMode: opts.opMode ?? null,
    autoTransition: opts.autoTransition ?? null,
  };
  const first: ClockEvent = { type: 'start', lt, matchId: opts.matchId, source: opts.source, opMode: opts.opMode ?? null };
  const step = advanceClock(started, lt);
  const events: ClockEvent[] = [first, ...step.events];
  let next = step.state;
  // The Autonomous START against the start: an early one before a manual "Go", or the robot's against "Go".
  const early = opts.source === 'manual' ? opts.earlyAuto : null;
  if (early && Number.isFinite(early.lt)) {
    const delayS = Math.round(early.lt - lt) / 1000;
    next = { ...next, autoStart: { name: early.name, lt: early.lt, delayS } };
    events.push({ type: 'autoOpMode', lt: early.lt, name: early.name, delayS, ref: 'auto', label: autoOpModeLabel(delayS, 'auto') });
  } else if (opts.source === 'robot' && opts.opMode) {
    const goLt = opts.goLt;
    const delayS = goLt != null && Number.isFinite(goLt) ? Math.round(lt - goLt) / 1000 : 0;
    next = { ...next, autoStart: { name: opts.opMode, lt, delayS } };
    if (goLt != null && Number.isFinite(goLt)) events.push({ type: 'autoOpMode', lt, name: opts.opMode, delayS, ref: 'go', label: autoOpModeLabel(delayS, 'go') });
  }
  return { state: next, events };
}

/** Event order at the same instant: a cue at the very end of its period, then the next phase, other cues, the end. */
function rank(e: ClockEvent): number {
  if (e.type === 'cue') return e.cue.remainingS === 0 ? 0 : 2;
  if (e.type === 'phase') return 1;
  return 3;
}

/**
 * Moves a running clock to `lt`: every period boundary, cue, and the end passed since the last call, in time order.
 * Calling it again with the same or an earlier time returns no events.
 */
export function advanceClock(state: ClockState, lt: number): ClockStep {
  if (state.status !== 'running' || state.startLt == null || !Number.isFinite(lt)) return { state, events: [] };
  const { timing, startLt } = state;
  const events: ClockEvent[] = [];
  let periodIndex = state.periodIndex;
  for (let i = state.periodIndex + 1; i < timing.periods.length; i++) {
    const p = timing.periods[i];
    const at = startLt + ms(p.startS);
    if (at > lt) break;
    events.push({ type: 'phase', lt: at, phase: p.kind, period: p, index: i });
    periodIndex = i;
  }
  const fired = new Set(state.firedCues);
  const firedCues = [...state.firedCues];
  for (const cue of timing.cues) {
    if (fired.has(cue.id)) continue;
    const at = startLt + ms(cue.atS);
    if (at > lt || cue.atS > timing.totalS) continue;
    events.push({ type: 'cue', lt: at, cue });
    firedCues.push(cue.id);
  }
  const endAt = startLt + ms(timing.totalS);
  let next: ClockState = { ...state, periodIndex, firedCues };
  if (endAt <= lt) {
    events.push({ type: 'end', lt: endAt, aborted: false, matchS: timing.totalS });
    next = { ...next, status: 'ended', endLt: endAt };
  }
  events.sort((a, b) => a.lt - b.lt || rank(a) - rank(b));
  return { state: next, events };
}

/** Ends a running match early at `lt` (after the page's confirmation). Events up to `lt` come first. */
export function abortClock(state: ClockState, lt: number): ClockStep {
  if (state.status !== 'running' || state.startLt == null) return { state, events: [] };
  const step = advanceClock(state, lt);
  if (step.state.status !== 'running') return step; // the match ended on its own before the abort
  const matchS = Math.max(0, (lt - state.startLt) / 1000);
  return {
    state: { ...step.state, status: 'ended', aborted: true, endLt: lt },
    events: [...step.events, { type: 'end', lt, aborted: true, matchS }],
  };
}

/**
 * An OpMode entered RUNNING.  With `follow` on and the clock ready (or showing an ended match), an AUTONOMOUS OpMode
 * starts a new match (source `robot`; after a countdown, `goLt` marks the START against "Go").  While a match runs,
 * the first AUTONOMOUS OpMode start of a manual match is noted against the start of AUTO, and the first TELEOP OpMode
 * start against the start of TELEOP (how late, or early); the clock itself never moves.
 */
export function observeOpMode(state: ClockState, timing: SeasonTiming, op: OpModeRunning, opts: { follow: boolean; matchId: string; goLt?: number | null }): ClockStep {
  if (!Number.isFinite(op.lt)) return { state, events: [] };
  if (state.status !== 'running') {
    if (!opts.follow || op.flavor !== 'AUTONOMOUS') return { state, events: [] };
    return startClock(state, timing, op.lt, { source: 'robot', matchId: opts.matchId, opMode: op.name, autoTransition: op.autoTransition ?? null, goLt: opts.goLt ?? null });
  }
  if (op.flavor === 'AUTONOMOUS' && !state.autoStart && state.startLt != null) {
    // A manual start: the first Autonomous START is marked against the start of AUTO (late, or exactly with it).
    const step = advanceClock(state, op.lt);
    if (step.state.status !== 'running') return step;
    const delayS = Math.round(op.lt - state.startLt) / 1000;
    return {
      state: { ...step.state, autoStart: { name: op.name, lt: op.lt, delayS } },
      events: [...step.events, { type: 'autoOpMode', lt: op.lt, name: op.name, delayS, ref: 'auto', label: autoOpModeLabel(delayS, 'auto') }],
    };
  }
  if (op.flavor !== 'TELEOP' || state.teleopOpMode || state.startLt == null) return { state, events: [] };
  const teleop = firstTeleop(state.timing);
  if (!teleop) return { state, events: [] };
  // Events up to the OpMode start come first, so the mark sits after the TELEOP phase it refers to.
  const step = advanceClock(state, op.lt);
  if (step.state.status !== 'running') return step;
  const delayS = Math.round((op.lt - (state.startLt + ms(teleop.startS)))) / 1000;
  const label = teleopOpModeLabel(delayS);
  return {
    state: { ...step.state, teleopOpMode: { name: op.name, lt: op.lt, delayS } },
    events: [...step.events, { type: 'teleopOpMode', lt: op.lt, name: op.name, delayS, label }],
  };
}

/**
 * A mark Kinetic adds at `lt` (a STOP it sent, movement in the transition, an OpMode running after 0:00).  A running
 * clock is moved to `lt` first, so the mark comes after the phase it belongs to; an ended match takes it as it is (a
 * check after 0:00).  Nothing before the start.
 */
export function noteClock(state: ClockState, lt: number, code: ClockNoteCode, label: string, data?: Record<string, unknown>): ClockStep {
  if (state.status === 'ready' || !state.matchId || !Number.isFinite(lt)) return { state, events: [] };
  const step = state.status === 'running' ? advanceClock(state, lt) : { state, events: [] as ClockEvent[] };
  const note: ClockEvent = data ? { type: 'note', lt, code, label, data } : { type: 'note', lt, code, label };
  return { state: step.state, events: [...step.events, note] };
}

/**
 * Moves a running (or ready) clock so that period `periodId` has `remainingS` seconds left at `lt`, without events: the
 * cues before that moment count as fired.  For the UI audit's state captures and for tests; a real match never jumps.
 * Returns the state unchanged for an unknown period.
 */
export function jumpClock(state: ClockState, timing: SeasonTiming, lt: number, periodId: string, remainingS: number, matchId: string): ClockState {
  const index = timing.periods.findIndex((p) => p.id === periodId);
  if (index < 0 || !Number.isFinite(lt)) return state;
  const p = timing.periods[index];
  const matchS = Math.min(p.endS, Math.max(p.startS, p.endS - remainingS));
  const base = state.status === 'running' ? state : { ...readyClock(timing), status: 'running' as const, matchId, source: 'manual' as const };
  return {
    ...base,
    timing,
    startLt: lt - ms(matchS),
    endLt: null,
    aborted: false,
    periodIndex: index,
    firedCues: timing.cues.filter((c) => c.atS <= matchS).map((c) => c.id),
  };
}

// ------------------------------------------------------------------------------------------------ view

export interface ClockView {
  phase: ClockPhase;
  status: ClockState['status'];
  aborted: boolean;
  /** The current period (null when ready or ended). */
  period: TimingPeriod | null;
  /** "Ready", the period label ("AUTO", "Transition", "TELEOP"), "Match ended", or "Match aborted". */
  phaseLabel: string;
  /** Seconds since the start of the first period (0 when ready; the end time once ended). */
  matchS: number;
  /** Seconds left in the current period. */
  periodLeftS: number;
  /** The field-style countdown (see the file header), in seconds. */
  displayS: number;
  /** `displayS` as "2:30". */
  clockText: string;
  /** Share of the match done, 0..1. */
  progress: number;
  /** The latest cue that fired in the current period (still shown until the period ends), or null. */
  cue: TimingCue | null;
  /** The next cue of the match, or null. */
  nextCue: TimingCue | null;
  /** An endgame-style cue has fired in the current period. */
  endgame: boolean;
  /** The transition: hands off the controllers (G403 in BIOBUZZ). */
  handsOff: boolean;
  /** One line with the phase and the cue text, such as "TELEOP · Final 20 seconds" or "Transition · Hands off". */
  statusText: string;
}

/** The field-style display: a transition counts its own seconds; any other period counts down to the end of the match without the transitions. */
function displaySeconds(timing: SeasonTiming, index: number, periodLeftS: number): number {
  const p = timing.periods[index];
  if (p.kind === 'transition') return periodLeftS;
  let rest = 0;
  for (let i = index + 1; i < timing.periods.length; i++) if (timing.periods[i].kind !== 'transition') rest += timing.periods[i].seconds;
  return periodLeftS + rest;
}

/** The field-style countdown before the start (the whole match without transitions: 2:30 for a 30 + 120 s match). */
function readyDisplay(timing: SeasonTiming): number {
  return timing.periods.filter((p) => p.kind !== 'transition').reduce((s, p) => s + p.seconds, 0);
}

/** Seconds shown as whole seconds the way a match clock does: up to the next second while time is left. */
const ceilS = (s: number) => Math.max(0, Math.ceil(s - 1e-6));

/**
 * What a clock shows at local time `lt`.  `readyTiming` is the timing to show before a start (the active season now);
 * a started match always uses its own timing.  A running state is viewed as of `lt` even when `advanceClock` has not
 * caught up yet.
 */
export function clockView(state: ClockState, readyTiming: SeasonTiming, lt: number): ClockView {
  const timing = state.status === 'ready' ? readyTiming : state.timing;
  const base = { status: state.status, aborted: state.aborted, cue: null, endgame: false, handsOff: false } as const;
  if (state.status === 'ready' || state.startLt == null) {
    const d = readyDisplay(timing);
    return { ...base, phase: 'ready', period: null, phaseLabel: 'Ready', matchS: 0, periodLeftS: timing.periods[0]?.seconds ?? 0, displayS: d, clockText: formatMatchClock(d), progress: 0, nextCue: timing.cues[0] ?? null, statusText: 'Ready' };
  }
  const endS = state.endLt != null ? (state.endLt - state.startLt) / 1000 : Infinity;
  const matchS = Math.max(0, Math.min((lt - state.startLt) / 1000, endS, timing.totalS));
  const progress = timing.totalS > 0 ? Math.min(1, matchS / timing.totalS) : 1;
  if (state.status === 'ended' || matchS >= timing.totalS) {
    const label = state.aborted ? 'Match aborted' : 'Match ended';
    return { ...base, status: 'ended', phase: 'ended', period: null, phaseLabel: label, matchS, periodLeftS: 0, displayS: 0, clockText: formatMatchClock(0), progress, nextCue: null, statusText: label };
  }
  let index = 0;
  for (let i = 0; i < timing.periods.length; i++) if (timing.periods[i].startS <= matchS) index = i;
  const period = timing.periods[index];
  const periodLeftS = Math.max(0, period.endS - matchS);
  const displayS = displaySeconds(timing, index, periodLeftS);
  const inPeriod = timing.cues.filter((c) => c.phase === period.id && c.atS <= matchS);
  const cue = inPeriod.length ? inPeriod[inPeriod.length - 1] : null;
  const endgame = inPeriod.some((c) => c.style === 'endgame');
  const handsOff = period.kind === 'transition';
  const nextCue = timing.cues.find((c) => c.atS > matchS) ?? null;
  const extra = cue ? cue.label : handsOff ? 'Hands off' : '';
  return {
    ...base,
    phase: period.kind,
    period,
    phaseLabel: period.label,
    matchS,
    periodLeftS,
    displayS,
    clockText: formatMatchClock(ceilS(displayS)),
    progress,
    cue,
    nextCue,
    endgame,
    handsOff,
    statusText: extra ? `${period.label} · ${extra}` : period.label,
  };
}

/** The match period at match time `matchS` (for the shot log's match link): its id, or null outside the match. */
export function periodAt(timing: SeasonTiming, matchS: number): TimingPeriod | null {
  if (!(matchS >= 0) || matchS > timing.totalS) return null;
  let found: TimingPeriod | null = null;
  for (const p of timing.periods) if (p.startS <= matchS) found = p;
  return found;
}

/** The note shown during the transition: hands off, plus the OpMode the robot queues when its list says so. */
export function transitionNote(state: Pick<ClockState, 'autoTransition'>): string {
  return state.autoTransition ? `Hands off: transition. The robot queues ${state.autoTransition} for TELEOP.` : 'Hands off: transition.';
}

// ------------------------------------------------------------------------------------------------ marks

/** "1:00 left" for a cue. */
export function cueLeftText(cue: TimingCue): string {
  return `${formatMatchClock(cue.remainingS)} left`;
}

/**
 * The recording mark of a clock event (PRACTICE-MATCH-SPEC 4.9): phase changes and the end as `practice` phase marks
 * (they make the replay's phase bands), the start and a TELEOP OpMode start as plain `practice` marks, and cues as
 * `cue` marks.
 */
export function clockEventMark(ev: ClockEvent, state: Pick<ClockState, 'matchId' | 'autoTransition'>): Mark {
  const matchId = state.matchId ?? undefined;
  switch (ev.type) {
    case 'start':
      return {
        kind: 'practice',
        label: ev.source === 'robot' ? `Practice match started by ${ev.opMode ?? 'the Autonomous OpMode'}` : 'Practice match started',
        data: { matchId: ev.matchId, source: ev.source, ...(ev.opMode ? { opMode: ev.opMode } : {}) },
      };
    case 'phase': {
      const data: Record<string, unknown> = { matchId, kind: ev.phase };
      if (ev.phase === 'transition') data.note = transitionNote(state);
      return phaseMark(ev.period.id, ev.period.label, data);
    }
    case 'cue':
      return { kind: 'cue', label: `${ev.cue.label} (${cueLeftText(ev.cue)})`, data: { matchId, cue: ev.cue.id, phase: ev.cue.phase, remainingS: ev.cue.remainingS } };
    case 'end':
      return phaseMark(ev.aborted ? 'aborted' : 'ended', ev.aborted ? 'Match aborted' : 'Match ended', { matchId, matchS: Math.round(ev.matchS * 10) / 10 });
    case 'teleopOpMode':
      return { kind: 'practice', label: ev.label, data: { matchId, opMode: ev.name, delayS: ev.delayS } };
    case 'autoOpMode':
      return { kind: 'practice', label: ev.label, data: { matchId, opMode: ev.name, delayS: ev.delayS, ref: ev.ref } };
    case 'note':
      return { kind: 'practice', label: ev.label, data: { matchId, note: ev.code, ...(ev.data ?? {}) } };
  }
}
