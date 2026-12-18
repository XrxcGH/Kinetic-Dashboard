// The practice match at run time (PRACTICE-MATCH-SPEC 4.7, item 7b plan S6): one sheet for the whole app, so the
// Practice Match page, the shot log's "+1" (Shooter & Vision), and a match that Follow the robot started from a
// Dashboard Match timer all write to the same match.  The pure sheet, undo, and views live in practice/match.ts.
//
//   Setup      Solo or Two robots, the event tier, `matchSetup` choices, and "Record this match"; the alliance lives in
//              the clock store (`setPracticeAlliance`), because the shot log reads it too.
//   New match  A clock `start` begins a fresh sheet, unless the current sheet was filled in before any match started (then
//              that match adopts it).  Settings carry over.
//   Recording  With "Record this match" on, a live robot, and competition mode off, the start opens a recording named
//              after the match (`practice-<stamp>`) and the end closes it.  Competition mode (R704/R904) keeps it off.
//   Source     Where the counts come from (`source`): 'manual' (the default: you score the match) or 'sim' (Sim
//              match, PRACTICE-MATCH-SPEC 4.12: the simulator's autonomous START starts the clock, its counts score the
//              match, and its pose at the end of AUTO sets LEAVE and AUTO PARK; practice/simMatch.ts and the Practice
//              page).  A start clears the sim match id, its end-of-AUTO snapshot, and its Review prefill.
//   Clock      The clock's own marks (an early or late Autonomous or TeleOp START, a STOP Kinetic sent, movement or a
//   marks      running OpMode in the transition, an OpMode still running after 0:00) are kept in `clockMarks` for the
//              event list, apart from the sheet: they are facts about the match, so Undo never takes them back.
//   Shot log   The scorer is attached at load (`attachPracticeScorer`): a shot result that feeds an achievement (Into
//              CELL feeds HIVE TIP) counts toward the tip assist, and "+1 <achievement>" adds a counter event at the
//              shot's match time.
import { create } from 'zustand';
import type { EventTier } from '@shared/season';
import { useRobot } from '../robot/store';
import { startRecording, stopRecording, useRecorder } from '../robot/recorder';
import { activeSeason, getSeasonTiming } from '../lib/season';
import { periodAt, type ClockEvent, type ClockState } from './clock';
import { attachPracticeScorer, onPracticeClockEvent, practiceClockView, usePracticeClock } from './clockStore';
import {
  applyChange,
  emptyDoc,
  sheetIsEmpty,
  undoChange,
  type ClockFacts,
  type MatchChange,
  type MatchDoc,
  type MatchMode,
  type ShotFeeds,
} from './match';
import type { EventSource } from './score';
import type { MatchSource, SimAutoSnapshot, SimPrefill } from './simMatch';

export interface PracticeMatchStore {
  doc: MatchDoc;
  /** The match the sheet belongs to (null: filled in before any match started). */
  matchId: string | null;
  mode: MatchMode;
  eventTier: EventTier;
  matchSetup: Record<string, string>;
  /** "Record this match" (on by default; it records only with a live robot and competition mode off). */
  record: boolean;
  /** The recording this store started for the running match, or null. */
  recordingName: string | null;
  /** Shots of this match whose result feeds an achievement's assist. */
  feeds: ShotFeeds;
  /** The end-of-AUTO snapshot was confirmed (its switches are frozen). */
  autoConfirmed: boolean;
  /** The review at the end was finished. */
  reviewed: boolean;
  notes: string;
  /** "Full window": only the clock and the total. */
  full: boolean;
  /**
   * Where the counts come from: 'manual' (the default) or 'sim' (Sim match).  It applies only while the robot link is
   * the simulator (practice/simMatch.ts `effectiveMatchSource`), so a real robot never runs a Sim match.
   */
  source: MatchSource;
  /** The running (or last) match is a sim match: its id (the simulator's autonomous START started it), else null. */
  simMatchId: string | null;
  /** LEAVE and AUTO PARK judged from the simulator's pose when AUTO ended (a sim match only), or null. */
  simSnapshot: SimAutoSnapshot | null;
  /** The at-rest counts the simulator's gauges filled when the sim match ended (empty before the end). */
  simPrefill: SimPrefill[];
  /** The clock's own marks of this match, in time order (the event list shows them with the changes). */
  clockMarks: ClockMarkEntry[];
}

/** One clock mark in the event list. */
export interface ClockMarkEntry {
  id: string;
  /** Match time in s (null before the start, such as an early Autonomous START). */
  matchS: number | null;
  /** The period label, or null before the start. */
  period: string | null;
  /** What happened, for example "Autonomous OpMode started 0.6 s after AUTO began". */
  what: string;
  /** "STOP sent" for Kinetic's STOPs, else "Mark". */
  change: string;
}

/** The clock mark of an event for the event list, or null (phases, cues, the start, and the end are not listed). */
export function clockMarkEntry(ev: ClockEvent, state: Pick<ClockState, 'startLt' | 'timing'>, n: number): ClockMarkEntry | null {
  if (ev.type !== 'autoOpMode' && ev.type !== 'teleopOpMode' && ev.type !== 'note') return null;
  const raw = state.startLt == null ? null : (ev.lt - state.startLt) / 1000;
  const matchS = raw == null || raw < 0 ? null : Math.min(raw, state.timing.totalS);
  const label = matchS == null ? null : (periodAt(state.timing, matchS)?.label ?? null);
  const stop = ev.type === 'note' && (ev.code === 'stopAuto' || ev.code === 'stopEnd');
  return { id: `clock-${n}`, matchS, period: label, what: ev.label, change: stop ? 'STOP sent' : 'Mark' };
}

export const usePracticeMatch = create<PracticeMatchStore>(() => ({
  doc: emptyDoc(),
  matchId: null,
  mode: 'solo',
  eventTier: 'default',
  matchSetup: {},
  record: true,
  recordingName: null,
  feeds: {},
  autoConfirmed: false,
  reviewed: false,
  notes: '',
  full: false,
  source: 'manual',
  simMatchId: null,
  simSnapshot: null,
  simPrefill: [],
  clockMarks: [],
}));

/** The clock as the scorer sees it now: status and match time (null before the start). */
export function clockFacts(): ClockFacts {
  const v = practiceClockView(getSeasonTiming());
  return { status: v.status, matchS: v.status === 'ready' ? null : v.matchS };
}

/** Applies one change to the running sheet (logged, undoable).  Returns false when it changed nothing. */
export function applyMatchChange(change: MatchChange, source: EventSource = 'you'): boolean {
  const pack = activeSeason().pack;
  if (!pack) return false;
  const s = usePracticeMatch.getState();
  const doc = applyChange(s.doc, change, { pack, matchS: clockFacts().matchS, mode: s.mode, source });
  if (doc === s.doc) return false;
  usePracticeMatch.setState({ doc });
  return true;
}

/** Undo (Ctrl+Z): takes back the last change. Returns false when there was nothing to undo. */
export function undoMatchChange(): boolean {
  const s = usePracticeMatch.getState();
  const doc = undoChange(s.doc);
  if (doc === s.doc) return false;
  usePracticeMatch.setState({ doc });
  return true;
}

/** Clears the sheet, its undo history, the snapshots, the notes, and the shot links (after the page's confirmation). */
export function clearMatchSheet(): void {
  usePracticeMatch.setState({ doc: emptyDoc(), feeds: {}, autoConfirmed: false, reviewed: false, notes: '', simSnapshot: null, simPrefill: [], clockMarks: [] });
}

export function setMatchMode(mode: MatchMode): void {
  usePracticeMatch.setState({ mode });
}

export function setEventTier(eventTier: EventTier): void {
  usePracticeMatch.setState({ eventTier });
}

export function setMatchSetupChoice(setupId: string, choiceId: string | null): void {
  const cur = { ...usePracticeMatch.getState().matchSetup };
  if (choiceId) cur[setupId] = choiceId;
  else delete cur[setupId];
  usePracticeMatch.setState({ matchSetup: cur });
}

/** Manual scoring or Sim match (the Practice page offers Sim match only while the link is the simulator). */
export function setMatchSource(source: MatchSource): void {
  usePracticeMatch.setState({ source: source === 'sim' ? 'sim' : 'manual' });
}

/** The sim match's id (set when the simulator's autonomous START starts the clock in Sim match). */
export function setSimMatchId(matchId: string | null): void {
  usePracticeMatch.setState({ simMatchId: matchId });
}

/** The sim match's end-of-AUTO snapshot (null clears it). */
export function setSimSnapshot(snapshot: SimAutoSnapshot | null): void {
  usePracticeMatch.setState({ simSnapshot: snapshot });
}

/** The sim match's Review prefill (the gauges' last values when it ended). */
export function setSimPrefill(prefill: SimPrefill[]): void {
  usePracticeMatch.setState({ simPrefill: prefill });
}

export function setRecordMatch(on: boolean): void {
  usePracticeMatch.setState({ record: !!on });
}

export function setMatchNotes(notes: string): void {
  usePracticeMatch.setState({ notes });
}

export function confirmAutoSnapshot(on: boolean): void {
  usePracticeMatch.setState({ autoConfirmed: !!on });
}

export function finishReview(on: boolean): void {
  usePracticeMatch.setState({ reviewed: !!on });
}

export function setFullWindow(on: boolean): void {
  usePracticeMatch.setState({ full: !!on });
}

/** The robot link allows recording now: a live, connected robot and competition mode off. */
export function canRecordMatch(): boolean {
  const r = useRobot.getState();
  return r.status === 'connected' && r.source === 'live' && !r.competitionLocal;
}

// ------------------------------------------------------------------------------------------------ the clock's events

let markSeq = 0;

onPracticeClockEvent((ev, state) => {
  const mark = clockMarkEntry(ev, state, ++markSeq);
  if (mark) {
    usePracticeMatch.setState((s) => ({ clockMarks: [...s.clockMarks, mark] }));
    return;
  }
  if (ev.type === 'start') {
    const s = usePracticeMatch.getState();
    // A sheet filled in before any match started belongs to this match; an older match's sheet is replaced.
    const keep = s.matchId == null && !sheetIsEmpty(s.doc.sheet);
    const sim = { simMatchId: null, simSnapshot: null, simPrefill: [], clockMarks: [] };
    usePracticeMatch.setState(
      keep ? { matchId: ev.matchId, ...sim } : { matchId: ev.matchId, doc: emptyDoc(), feeds: {}, autoConfirmed: false, reviewed: false, notes: '', ...sim },
    );
    if (usePracticeClock.getState().alliance == null) usePracticeClock.setState({ alliance: 'red' });
    if (s.record && canRecordMatch() && !useRecorder.getState().recording) {
      usePracticeMatch.setState({ recordingName: ev.matchId });
      startRecording(ev.matchId).catch(() => usePracticeMatch.setState({ recordingName: null }));
    }
  } else if (ev.type === 'end') {
    const name = usePracticeMatch.getState().recordingName;
    if (!name) return;
    usePracticeMatch.setState({ recordingName: null });
    const rec = useRecorder.getState();
    // Only the recording this match opened (the user may have stopped it and started their own).
    if (rec.recording && rec.name === name) void stopRecording().catch(() => undefined);
  }
});

// ------------------------------------------------------------------------------------------------ the shot log

/** The fields of a shot-log row the scorer reads (ShotSession's SessionShot has them). */
export interface MatchShot {
  id: string;
  result?: string;
  matchId?: string;
  matchS?: number;
  legal?: boolean | null;
}

/** A shot of the running match was logged or its result changed: keep the tip assist's launches up to date. */
export function noteMatchShot(shot: MatchShot): void {
  const s = usePracticeMatch.getState();
  if (!shot.matchId || shot.matchId !== usePracticeClock.getState().clock.matchId || shot.matchS == null) return;
  const pack = activeSeason().pack;
  const vocab = pack?.results.find((r) => r.id === shot.result);
  const feeds = { ...s.feeds };
  if (vocab?.feeds) feeds[shot.id] = { matchS: shot.matchS, achievement: vocab.feeds };
  else if (feeds[shot.id]) delete feeds[shot.id];
  else return;
  usePracticeMatch.setState({ feeds });
}

/** "+1 <achievement>" from the shot log: one counter event at the shot's match time (source: shot log). */
export function creditMatchShot(achievementId: string, shot: MatchShot): boolean {
  const atS = shot.matchS;
  const change: MatchChange = { kind: 'counter', achievement: achievementId, delta: 1 };
  if (atS != null && Number.isFinite(atS)) change.atS = atS;
  if (shot.legal !== undefined) change.legal = shot.legal;
  return applyMatchChange(change, 'shot');
}

let detachScorer: (() => void) | null = null;

/**
 * Attaches the scorer to the practice clock's shot link (idempotent).  Called when this module loads, so the shot log
 * offers "+1" for any running practice match, also when the Practice page is not on screen.
 */
export function connectMatchScorer(): void {
  if (detachScorer) return;
  detachScorer = attachPracticeScorer<MatchShot>({ onShot: noteMatchShot, addAchievement: (id, shot) => void creditMatchShot(id, shot) });
}

connectMatchScorer();
