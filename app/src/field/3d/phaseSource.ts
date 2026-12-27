// Match phases of a recording for the replay bar (G47 "simple 3D playback", USER DECIDED 2026-12-15): its phase bands
// and the Auto, TeleOp, and Endgame jumps. The sources, in order (the first one the recording has wins):
//   1. Kinetic practice phase marks (`practice` marks with data.phase, written by the practice clock).
//   2. A Match/Phase string entry: the name Match/Phase under any prefix (AScope/Match/Phase), or any entry whose
//      metadata role is "matchPhase". Values auto, transition, teleop, endgame, ended (any case); another value ends the
//      band it is in.
//   3. The OpMode runs (opmodeState, with the flavor AUTONOMOUS or TELEOP from the opmodes list) plus the season pack's
//      period lengths and its endgame cue.
// ENDGAME is the endgame cue (the pack cue with style "endgame": BioBuzz's final20, the last 20 s of TELEOP; the 1:00
// FLOWER cue is info only). Sources 1 and 3 add an endgame mark at that cue inside each TELEOP band (source 1 takes the
// practice clock's own cue mark when it has one); source 2 says endgame itself.
// The result is phase marks in the practice mark shape (kind `practice`, data.phase), so `phaseBands` in
// robot/events.ts draws them unchanged; `t` is seconds from the recording's first message, the replay position's axis.
//
// Pure and node-importable: type-only imports from the store, protocol, and season pack; runtime imports with .ts.
import type { ServerMsg, TopicInfo } from '../../../shared/protocol.ts';
import type { SeasonTiming } from '../../../shared/season.ts';
import type { ReplayEntry } from '../../robot/storeTypes';
import { markPhase, phaseMark, type PhaseBand, type RecordingMark } from '../../robot/events.ts';
import { isIdleOpMode } from '../../robot/opMode.ts';

/** The metadata role of a match phase entry (Queen Bee's Match/Phase carries it). */
export const MATCH_PHASE_ROLE = 'matchPhase';
/** The match phase entry's name, under any prefix. */
export const MATCH_PHASE_NAME = 'Match/Phase';
/** The phase id and band text of ENDGAME (not a season pack period: the last part of TELEOP). */
export const ENDGAME_PHASE = 'endgame';
export const ENDGAME_LABEL = 'ENDGAME';

export type PhaseSourceKind = 'practice' | 'matchPhase' | 'opmode';
export type JumpPhase = 'auto' | 'teleop' | 'endgame';
export const JUMP_PHASES: readonly JumpPhase[] = ['auto', 'teleop', 'endgame'];

/** The timing parts this file reads (lib/season.ts getSeasonTiming gives them). */
export type PhaseTiming = Pick<SeasonTiming, 'autoS' | 'teleopS' | 'periods' | 'cues'>;

export interface PhaseSourceResult {
  /** Which source gave the marks (null: the recording has no phases). */
  source: PhaseSourceKind | null;
  /** Phase marks in time order (kind `practice`, data.phase), ready for `phaseBands`. */
  marks: RecordingMark[];
}

/** The band text of a period kind: the season pack's label (AUTO, Transition, TELEOP), else these. */
const KIND_LABEL: Record<string, string> = { auto: 'AUTO', transition: 'Transition', teleop: 'TELEOP' };
const MATCH_PHASE_VALUES = new Set(['auto', 'transition', 'teleop', ENDGAME_PHASE, 'ended', 'aborted']);

/** The phase id and label to write for a period kind (the pack's period of that kind, when it has one). */
function periodOf(kind: string, timing: PhaseTiming | null): { id: string; label: string } {
  const p = timing?.periods.find((x) => x.kind === kind);
  return p ? { id: p.id, label: p.label } : { id: kind, label: KIND_LABEL[kind] ?? kind };
}

/** The endgame cue: s left in its TELEOP period, and that period's length (null when the pack has none). */
function endgameOf(timing: PhaseTiming | null): { id: string; remainingS: number; periodS: number } | null {
  const cue = timing?.cues.find((c) => c.style === 'endgame');
  if (!timing || !cue || cue.kind !== 'teleop') return null;
  const period = timing.periods.find((p) => p.id === cue.phase);
  return period && cue.remainingS > 0 && cue.remainingS < period.seconds ? { id: cue.id, remainingS: cue.remainingS, periodS: period.seconds } : null;
}

function mark(phase: string, label: string, lt: number, t: number, source: PhaseSourceKind): RecordingMark {
  return { ...phaseMark(phase, label, { source }), lt, t };
}

/** The period kind of a band's phase id ('auto', 'transition', 'teleop', 'endgame'), or null. */
export function phaseKind(phase: string, timing: PhaseTiming | null): JumpPhase | 'transition' | null {
  if (phase === ENDGAME_PHASE) return 'endgame';
  const kind = timing?.periods.find((p) => p.id === phase)?.kind ?? phase;
  return kind === 'auto' || kind === 'teleop' || kind === 'transition' ? kind : null;
}

/** The topic of the match phase entry: a string topic with role matchPhase, else named (…/)Match/Phase (shortest). */
export function matchPhaseTopic(topics: readonly TopicInfo[]): string | null {
  const strings = topics.filter((t) => t.type === 'string');
  const byRole = strings.find((t) => t.meta?.role === MATCH_PHASE_ROLE);
  if (byRole) return byRole.name;
  const named = strings
    .filter((t) => t.name === MATCH_PHASE_NAME || t.name.endsWith(`/${MATCH_PHASE_NAME}`))
    .sort((a, b) => a.name.length - b.name.length);
  return named[0]?.name ?? null;
}

/** Endgame marks for practice phase marks: the practice clock's endgame cue marks, else the cue time in each TELEOP band. */
function practiceEndgame(phased: readonly RecordingMark[], all: readonly RecordingMark[], timing: PhaseTiming | null, endS: number): RecordingMark[] {
  const eg = endgameOf(timing);
  if (!eg || phased.some((m) => markPhase(m) === ENDGAME_PHASE)) return [];
  const sorted = [...phased].sort((a, b) => a.t - b.t);
  const out: RecordingMark[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const m = sorted[i];
    if (phaseKind(markPhase(m) ?? '', timing) !== 'teleop') continue;
    const end = i + 1 < sorted.length ? sorted[i + 1].t : endS;
    const cue = all.find((c) => c.kind === 'cue' && c.data?.cue === eg.id && c.t > m.t && c.t < end);
    const t = cue ? cue.t : m.t + eg.periodS - eg.remainingS;
    if (t > m.t && t < end) out.push(mark(ENDGAME_PHASE, ENDGAME_LABEL, cue ? cue.lt : m.lt + (t - m.t) * 1000, t, 'practice'));
  }
  return out;
}

/** Phase marks from a Match/Phase entry: one mark where the value changes. */
function matchPhaseMarks(entries: readonly ReplayEntry[], name: string, t0: number, timing: PhaseTiming | null): RecordingMark[] {
  const out: RecordingMark[] = [];
  let last: string | null = null;
  let open = false;
  for (const e of entries) {
    if (e.m.t !== 'values' || !Object.hasOwn(e.m.v, name)) continue;
    const raw = e.m.v[name];
    if (typeof raw !== 'string') continue;
    const v = raw.trim().toLowerCase();
    if (v === last) continue;
    last = v;
    const t = (e.lt - t0) / 1000;
    if (MATCH_PHASE_VALUES.has(v) && v !== 'ended' && v !== 'aborted') {
      const p = v === ENDGAME_PHASE ? { id: ENDGAME_PHASE, label: ENDGAME_LABEL } : periodOf(v, timing);
      out.push(mark(p.id, p.label, e.lt, t, 'matchPhase'));
      open = true;
    } else if (open) {
      // ended, aborted, or a value this version does not know: the band ends here
      out.push(mark(v === 'aborted' ? 'aborted' : 'ended', 'Match ended', e.lt, t, 'matchPhase'));
      open = false;
    }
  }
  return out;
}

/** Phase marks from the OpMode runs: AUTO for an Autonomous run, TELEOP (and ENDGAME) for a TeleOp run, timed by the pack. */
function opModeMarks(entries: readonly ReplayEntry[], t0: number, endLt: number, timing: PhaseTiming | null): RecordingMark[] {
  const flavors = new Map<string, string>();
  const out: RecordingMark[] = [];
  const autoS = timing?.autoS ?? 30;
  const teleopS = timing?.teleopS ?? 120;
  const eg = endgameOf(timing);
  let cur: { name: string; kind: 'auto' | 'teleop'; lt: number } | null = null;
  const close = (stopLt: number) => {
    if (!cur) return;
    const lenS = cur.kind === 'auto' ? autoS : teleopS;
    const endLtRun = Math.min(stopLt, cur.lt + lenS * 1000);
    const p = periodOf(cur.kind, timing);
    out.push(mark(p.id, p.label, cur.lt, (cur.lt - t0) / 1000, 'opmode'));
    if (cur.kind === 'teleop' && eg) {
      const egLt = cur.lt + (teleopS - eg.remainingS) * 1000;
      if (egLt > cur.lt && egLt < endLtRun) out.push(mark(ENDGAME_PHASE, ENDGAME_LABEL, egLt, (egLt - t0) / 1000, 'opmode'));
    }
    out.push(mark('ended', 'Match ended', endLtRun, (endLtRun - t0) / 1000, 'opmode'));
    cur = null;
  };
  for (const e of entries) {
    const m: ServerMsg = e.m;
    if (m.t === 'opmodes') {
      for (const o of m.list ?? []) if (o && typeof o.name === 'string') flavors.set(o.name, o.flavor);
    } else if (m.t === 'opmodeState') {
      const running = m.state === 'RUNNING' && !isIdleOpMode(m.name);
      if (cur && (!running || m.name !== cur.name)) close(e.lt);
      if (running && !cur && m.name) {
        const flavor = flavors.get(m.name);
        const kind = flavor === 'AUTONOMOUS' ? 'auto' : flavor === 'TELEOP' ? 'teleop' : null;
        if (kind) cur = { name: m.name, kind, lt: e.lt };
      }
    }
  }
  close(endLt);
  return out;
}

/**
 * The phase marks of a recording (see the file comment for the order of the sources). `timing` is the active season's
 * (null: AUTO 30 s, TELEOP 120 s, and no ENDGAME).
 */
export function recordingPhaseMarks(rec: { entries: readonly ReplayEntry[]; marks: readonly RecordingMark[] }, timing: PhaseTiming | null): PhaseSourceResult {
  const entries = rec.entries;
  const t0 = entries.length ? entries[0].lt : 0;
  const endLt = entries.length ? entries[entries.length - 1].lt : 0;
  const endS = (endLt - t0) / 1000;
  const byTime = (a: RecordingMark, b: RecordingMark) => a.t - b.t;

  const practice = rec.marks.filter((m) => markPhase(m) != null);
  if (practice.length) return { source: 'practice', marks: [...practice, ...practiceEndgame(practice, rec.marks, timing, endS)].sort(byTime) };

  const topics: TopicInfo[] = [];
  for (const e of entries) if (e.m.t === 'topics' && Array.isArray(e.m.topics)) topics.push(...e.m.topics);
  const name = matchPhaseTopic(topics);
  if (name) {
    const marks = matchPhaseMarks(entries, name, t0, timing);
    if (marks.length) return { source: 'matchPhase', marks };
  }

  const runs = opModeMarks(entries, t0, endLt, timing);
  if (runs.length) return { source: 'opmode', marks: runs.sort(byTime) };
  return { source: null, marks: [] };
}

/** Where each jump goes: the start (s) of every band of that phase, in time order. */
export function phaseJumps(bands: readonly PhaseBand[], timing: PhaseTiming | null): Record<JumpPhase, number[]> {
  const out: Record<JumpPhase, number[]> = { auto: [], teleop: [], endgame: [] };
  for (const b of bands) {
    const k = phaseKind(b.phase, timing);
    if (k && k !== 'transition') out[k].push(b.start);
  }
  return out;
}

/**
 * The jump target from `posS`: the next start after the playhead, else the first (so pressing a jump again goes on to
 * the next match in a recording of several, then back to the first). null when there is none.
 */
export function nextJump(starts: readonly number[], posS: number): number | null {
  if (!starts.length) return null;
  return starts.find((s) => s > posS + 0.25) ?? starts[0];
}

/** The parts of a KeyboardEvent `phaseKeyOf` reads. */
export interface PhaseKeyLike {
  code?: string;
  key?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
}

const PHASE_KEYS: Readonly<Record<string, JumpPhase>> = { KeyA: 'auto', KeyT: 'teleop', KeyE: 'endgame' };

/** The jump a key press asks for: plain A, T, or E (no modifier, not a repeat), else null. */
export function phaseKeyOf(e: PhaseKeyLike): JumpPhase | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing || e.repeat) return null;
  if (e.code && PHASE_KEYS[e.code]) return PHASE_KEYS[e.code];
  if (!e.code && typeof e.key === 'string' && e.key.length === 1) return PHASE_KEYS[`Key${e.key.toUpperCase()}`] ?? null;
  return null;
}
