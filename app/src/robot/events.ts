/**
 * Recording marks: the one mark model and the pure helpers its renderer uses.
 * A mark is one timed event written into a recording as its own JSONL line kind,
 *   {"lt": <local ms>, "mark": {"kind": <MarkKind>, "label": <text>, "data"?: {...}}}
 * by `addMark` in `robot/recorder.ts`, and read back by `parseRecording` in `pages/logs/recording.ts`
 * (`ParsedRecording.marks`). `MARK_KINDS` below is the one definition of the kinds; readers skip kinds they do not know.
 *
 * Writers: the practice clock (phase changes and cues, kind `practice` and `cue`), the shot log (`shot`), notes
 * (`note`), mechanism tuning (`gain`, `test`), the robot's `Kinetic.mark` log messages (`robot`, source `mark`), and the
 * link and fault watcher (`diag`).
 *
 * This file holds the model and the live mark sources, which node tests can check:
 *   - `phaseBands`: match phase bands (AUTO, transition, TELEOP) from `practice` phase marks.
 *   - `registerMarkSource` / `createMarkSource`: live mark sources (marks made this session, drawn on live graphs before
 *     a recording is saved). The practice clock registers its own; `tuningMarkSource` (gain changes and test start and
 *     stop, from robot/testSession.ts) and `robotMarkSource` (`Kinetic.mark`, from dashboard/robotEvents.ts) are the
 *     other two, with the pure mark makers `gainMark` (gainMarks.ts), `testMarksBetween` (testMarks.ts), and
 *     `addRobotLogMarks`.
 * replayMarks.ts holds the marks of the recording being replayed, and markPlot.ts is the one marker renderer.
 *
 * Pure and node-importable: the only runtime import is React's `useSyncExternalStore` for the hooks.
 */
import { useSyncExternalStore } from 'react';

// ------------------------------------------------------------------------------------------------ the mark model

/** Every mark kind, in display order. This list is the one definition. */
export const MARK_KINDS = ['practice', 'cue', 'shot', 'note', 'gain', 'test', 'robot', 'diag'] as const;

export type MarkKind = (typeof MARK_KINDS)[number];

/** Extra fields of a mark (any JSON object). */
export type MarkData = Record<string, unknown>;

/** One mark as a writer makes it. */
export interface Mark {
  kind: MarkKind;
  /** Short text shown next to the mark, in sentence case ("AUTO", "Cue: 0:20 left", "kP 0.010 → 0.020"). */
  label: string;
  data?: MarkData;
}

/** A mark with its local time: `lt` is `performance.now()` ms, the recorder's clock (so marks line up with messages). */
export interface TimedMark extends Mark {
  lt: number;
}

/** A mark read from a recording: `t` is seconds from the start of the recording (the plot's time axis). */
export interface RecordingMark extends TimedMark {
  t: number;
}

/** Plain words for each kind, for legends and lists. */
export const MARK_KIND_LABELS: Record<MarkKind, string> = {
  practice: 'Practice match',
  cue: 'Cue',
  shot: 'Shot',
  note: 'Note',
  gain: 'Gain change',
  test: 'Test',
  robot: 'Robot mark',
  diag: 'Link or fault',
};

const KIND_SET: ReadonlySet<string> = new Set(MARK_KINDS);

/** true when `kind` is one of `MARK_KINDS`. */
export function isMarkKind(kind: unknown): kind is MarkKind {
  return typeof kind === 'string' && KIND_SET.has(kind);
}

/** The robot log source that `Kinetic.mark(label)` uses; such log messages are read as marks of kind `robot`. */
export const ROBOT_MARK_SOURCE = 'mark';

/**
 * A mark object checked for the line format: a known kind and a string label. Returns null for an unknown kind or a
 * malformed object (readers skip those). A `data` value that is not a plain object is kept as `{ value }`.
 */
export function toMark(raw: unknown): Mark | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as { kind?: unknown; label?: unknown; data?: unknown };
  if (!isMarkKind(o.kind) || typeof o.label !== 'string') return null;
  const mark: Mark = { kind: o.kind, label: o.label };
  if (o.data !== undefined && o.data !== null) {
    mark.data = typeof o.data === 'object' && !Array.isArray(o.data) ? (o.data as MarkData) : { value: o.data };
  }
  return mark;
}

// ------------------------------------------------------------------------------------------------ phase bands

/**
 * `data.phase` values that end the current band without starting one: the match ended or was aborted. Any other
 * `data.phase` string (a season pack period id, such as `auto`, `transition`, or `teleop`) starts a band.
 */
export const PHASE_END_IDS: readonly string[] = ['ended', 'aborted'];

/**
 * The `practice` mark that the practice clock writes when its phase changes. `phase` is the season pack period id
 * (`auto`, `transition`, `teleop`) or one of `PHASE_END_IDS`; `label` is the text shown on the band ("AUTO",
 * "Transition", "TELEOP", "Match ended").
 */
export function phaseMark(phase: string, label: string, data?: MarkData): Mark {
  return { kind: 'practice', label, data: { ...data, phase } };
}

/** The phase id a mark carries (`data.phase` of a `practice` mark), or null. */
export function markPhase(m: Mark): string | null {
  if (m.kind !== 'practice') return null;
  const p = m.data?.phase;
  return typeof p === 'string' && p ? p : null;
}

/** One match phase on the time axis. Bands never overlap and are in time order. */
export interface PhaseBand {
  /** The period id (`auto`, `transition`, `teleop`, or another pack's id). */
  phase: string;
  /** The text to show on the band (the phase mark's label), so a band never relies on color alone. */
  label: string;
  /** Start and end on the marks' time axis (seconds for recording marks). */
  start: number;
  end: number;
  /** true when no later phase mark closed the band: it runs to `end` given to `phaseBands` (or ends at its start). */
  open: boolean;
}

/**
 * Match phase bands from `practice` phase marks (see `phaseMark`), in time order. A band runs from its phase mark to
 * the next phase mark; an `ended` or `aborted` mark closes it, and the same phase marked twice in a row continues the
 * band. The last band, if nothing closed it, ends at `end` (for example the recording's duration), or at its own start
 * when `end` is not given. Marks of other kinds, and `practice` marks without a phase (scoring events), are ignored.
 */
export function phaseBands(marks: readonly (Mark & { t: number })[], end?: number): PhaseBand[] {
  const phased = marks
    .map((m, i) => ({ m, i, phase: markPhase(m) }))
    .filter((x): x is { m: Mark & { t: number }; i: number; phase: string } => x.phase != null && Number.isFinite(x.m.t))
    .sort((a, b) => a.m.t - b.m.t || a.i - b.i);
  const bands: PhaseBand[] = [];
  let cur: PhaseBand | null = null;
  for (const { m, phase } of phased) {
    if (cur && cur.phase === phase) continue;
    if (cur) {
      cur.end = m.t;
      cur.open = false;
      bands.push(cur);
      cur = null;
    }
    if (!PHASE_END_IDS.includes(phase)) cur = { phase, label: m.label, start: m.t, end: m.t, open: true };
  }
  if (cur) {
    cur.end = end != null && Number.isFinite(end) && end > cur.start ? end : cur.start;
    bands.push(cur);
  }
  return bands;
}

/** The band at `t` (a band includes its start; the last band also its end), or null between and outside bands. */
export function phaseAt(bands: readonly PhaseBand[], t: number): PhaseBand | null {
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    if (t >= b.start && (t < b.end || (i === bands.length - 1 && t <= b.end))) return b;
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ live mark sources

/** A live source of marks made this session (drawn on live graphs before a recording is saved). */
export interface MarkSource {
  /** Stable id, such as `practice-clock` or `mechanism-tuning`; registering the same id again replaces the source. */
  id: string;
  /** The marks so far, oldest first. Return the same array until it changes (it is used as a snapshot). */
  getMarks(): readonly TimedMark[];
  /** Calls `listener` whenever the marks change; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

/** A ready-made `MarkSource` that keeps its own list (the newest `limit` marks). */
export interface OwnedMarkSource extends MarkSource {
  /** Adds a mark at `lt` (default: now on the recorder's clock) and returns it. */
  add(mark: Mark, lt?: number): TimedMark;
  /** Removes every mark (for example when a new match starts). */
  clear(): void;
}

const sources = new Map<string, { source: MarkSource; unsubscribe: () => void }>();
const liveListeners = new Set<() => void>();
let liveSnapshot: TimedMark[] | null = null;

function liveChanged() {
  liveSnapshot = null;
  for (const l of Array.from(liveListeners)) l();
}

/**
 * Adds a live mark source. Returns the function that removes it again (call it when the owner goes away). Registering an
 * id that is already registered replaces the older source.
 */
export function registerMarkSource(source: MarkSource): () => void {
  sources.get(source.id)?.unsubscribe();
  const entry = { source, unsubscribe: source.subscribe(liveChanged) };
  sources.set(source.id, entry);
  liveChanged();
  return () => {
    if (sources.get(source.id) !== entry) return;
    entry.unsubscribe();
    sources.delete(source.id);
    liveChanged();
  };
}

/** Every live mark from every registered source, in time order (the same array until something changes). */
export function liveMarks(): readonly TimedMark[] {
  if (!liveSnapshot) {
    const all: TimedMark[] = [];
    for (const { source } of sources.values()) for (const m of source.getMarks()) all.push(m);
    liveSnapshot = all.sort((a, b) => a.lt - b.lt);
  }
  return liveSnapshot;
}

/** Calls `listener` when any live source changes or a source is added or removed; returns the unsubscribe function. */
export function subscribeLiveMarks(listener: () => void): () => void {
  liveListeners.add(listener);
  return () => {
    liveListeners.delete(listener);
  };
}

/** React hook: every live mark, in time order; re-renders when they change. */
export function useLiveMarks(): readonly TimedMark[] {
  return useSyncExternalStore(subscribeLiveMarks, liveMarks, liveMarks);
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Makes a `MarkSource` that keeps its own marks (register it with `registerMarkSource`). */
export function createMarkSource(id: string, limit = 2000): OwnedMarkSource {
  let marks: TimedMark[] = [];
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of Array.from(listeners)) l();
  };
  return {
    id,
    getMarks: () => marks,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    add(mark, lt = nowMs()) {
      const timed: TimedMark = { ...mark, lt };
      const next = marks.concat(timed);
      marks = next.length > limit ? next.slice(next.length - limit) : next;
      emit();
      return timed;
    },
    clear() {
      if (!marks.length) return;
      marks = [];
      emit();
    },
  };
}

// ------------------------------------------------------------------------------------------------ tuning and robot marks

// The app marks the gain changes it sends (kind `gain`, "kP 0.010 →
// 0.020") and test start and stop from its own command history (kind `test`); robot/testSession.ts writes both through
// `addMark` (robot/recorder.ts) and into the live source below. The robot's `Kinetic.mark(label)` log messages (source
// `mark`, kind `robot`) are already in a recording as log lines (the reader turns them into marks), so
// dashboard/robotEvents.ts adds them to their own live source only. The renderer below draws all of them; there is no
// second one.

/** The live mark source id of tuning marks: gain changes the app sent and test start and stop. */
export const TUNING_MARK_SOURCE = 'mechanism-tuning';
/** The live mark source id of the robot's `Kinetic.mark` messages. */
export const ROBOT_LIVE_MARK_SOURCE = 'robot-marks';

/** A source made and registered on first use, so nothing is drawn or registered until the first mark. */
function lazySource(id: string): () => OwnedMarkSource {
  let source: OwnedMarkSource | null = null;
  return () => {
    if (!source) {
      source = createMarkSource(id);
      registerMarkSource(source);
    }
    return source;
  };
}

/** The live source of tuning marks (created and registered on first use). */
export const tuningMarkSource: () => OwnedMarkSource = lazySource(TUNING_MARK_SOURCE);
/** The live source of `Kinetic.mark` messages (created and registered on first use). */
export const robotMarkSource: () => OwnedMarkSource = lazySource(ROBOT_LIVE_MARK_SOURCE);

/** The `robot` mark of a robot log message from `Kinetic.mark` (source `mark`), else null. */
export function robotLogMark(log: { src?: unknown; msg?: unknown }): Mark | null {
  if (log.src !== ROBOT_MARK_SOURCE || typeof log.msg !== 'string') return null;
  return { kind: 'robot', label: log.msg };
}

/**
 * Adds the `Kinetic.mark` messages among new robot log messages to the live robot mark source; returns how many were
 * added. `robotNow` (robot ms, `robotNowMs()`) and `localNow` (`performance.now()`) are read at the same moment and place
 * each mark at its robot time on the local clock. A message seen before (the connect backlog after a reconnect) is not
 * added again.
 */
export function addRobotLogMarks(
  logs: readonly { ts: number; src: string; msg: string }[],
  robotNow: number,
  localNow: number,
  source: OwnedMarkSource = robotMarkSource(),
): number {
  let added = 0;
  for (const log of logs) {
    const mark = robotLogMark(log);
    if (!mark) continue;
    const ts = Number.isFinite(log.ts) ? log.ts : null;
    if (ts != null) {
      const known = source.getMarks().some((m) => m.data?.ts === ts && m.label === mark.label);
      if (known) continue;
      mark.data = { ts };
    }
    const lt = ts != null && robotNow > 0 ? Math.min(localNow, localNow - (robotNow - ts)) : localNow;
    source.add(mark, lt);
    added++;
  }
  return added;
}

/**
 * Maps a live mark's local time (`lt`, `performance.now()` ms) to robot seconds, the axis of `robot/history.ts` and
 * `TimeChart`: give the robot clock now (`robotNowMs()`) and the local clock read at the same moment.
 */
export function robotSecondsOf(robotNowMs: number, localNowMs: number): (m: TimedMark) => number {
  const offset = robotNowMs - localNowMs;
  return (m) => (m.lt + offset) / 1000;
}
