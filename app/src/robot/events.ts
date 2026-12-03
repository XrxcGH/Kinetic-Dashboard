/**
 * Recording marks: the one mark model and the pure helpers its renderer uses (PRACTICE-MATCH-SPEC §4.9, item 7b plan
 * S7). A mark is one timed event written into a recording as its own JSONL line kind,
 *   {"lt": <local ms>, "mark": {"kind": <MarkKind>, "label": <text>, "data"?: {...}}}
 * by `addMark` in `robot/recorder.ts`, and read back by `parseRecording` in `pages/logs/recording.ts`
 * (`ParsedRecording.marks`). `MARK_KINDS` below is the one definition of the kinds; readers skip kinds they do not know.
 *
 * Writers: the practice clock (phase changes and cues, kind `practice` and `cue`), the shot log (`shot`), notes
 * (`note`), mechanism tuning (`gain`, `test`), the robot's `Kinetic.mark` log messages (`robot`, source `mark`), and the
 * link and fault watcher (`diag`).
 *
 * This file holds what the drawing code needs and what node tests can check:
 *   - `layoutMarkLabels`: the one collision-aware label layout for mark labels (no second copy anywhere).
 *   - `phaseBands`: match phase bands (AUTO, transition, TELEOP) from `practice` phase marks.
 *   - `registerMarkSource` / `createMarkSource`: live mark sources (marks made this session, drawn on live graphs before
 *     a recording is saved). The practice clock registers first; mechanism tuning adds its own later.
 *   - `setReplayMarks` / `useReplayMarks`: the marks of the recording being replayed, for the replay bar (the robot store's
 *     replay state carries no marks). The Logs page sets them right before `startReplay` and clears them when replay ends.
 * The drawing parts (the uPlot plugin, the replay-bar bands, and the TimeChart `xMarks` adapter) build on these.
 *
 * Pure and node-importable: no DOM work at import time, and the only runtime import is React's
 * `useSyncExternalStore` for the two hooks.
 */
import { useSyncExternalStore } from 'react';

// ------------------------------------------------------------------------------------------------ the mark model

/** Every mark kind, in display order. This list is the one definition (PRACTICE-MATCH-SPEC §4.9). */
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

// ------------------------------------------------------------------------------------------------ label layout

/** One label to place: centered on `x` (pixels), `width` pixels wide. */
export interface MarkLabelInput {
  x: number;
  width: number;
  /** Higher places first when labels compete for room (default 0). Ties go left to right. */
  priority?: number;
}

export interface MarkLabelOptions {
  /** Left and right edges of the drawing area in pixels; labels never cross them. */
  left: number;
  right: number;
  /** Rows of labels stacked above or below the plot (default 2). */
  rows?: number;
  /** Minimum space between two labels in the same row, in pixels (default 4). */
  gap?: number;
}

/** Where one label goes. Labels that did not fit are `shown: false` (list them elsewhere, such as a tooltip). */
export interface MarkLabelPlacement {
  shown: boolean;
  /** Left edge in pixels (meaningful only when shown). */
  left: number;
  /** Row index from 0 (meaningful only when shown). */
  row: number;
}

/**
 * The one collision-aware label layout for marks. Each label is centered on its mark, except near the edges, where it
 * is pushed inside the drawing area (an end label hugs the end, like the axis tick labels). Labels are placed in
 * priority order, then left to right, in the first row where they keep `gap` pixels from every label already there; a
 * label that fits in no row is hidden, never drawn over another. Returns one placement per input, in input order.
 */
export function layoutMarkLabels(labels: readonly MarkLabelInput[], opts: MarkLabelOptions): MarkLabelPlacement[] {
  const rows = Math.max(1, Math.floor(opts.rows ?? 2));
  const gap = Math.max(0, opts.gap ?? 4);
  const out: MarkLabelPlacement[] = labels.map(() => ({ shown: false, left: 0, row: 0 }));
  const span = opts.right - opts.left;
  const order = labels
    .map((_, i) => i)
    .filter((i) => Number.isFinite(labels[i].x) && Number.isFinite(labels[i].width) && labels[i].width >= 0)
    .sort((a, b) => (labels[b].priority ?? 0) - (labels[a].priority ?? 0) || labels[a].x - labels[b].x || a - b);
  // Placed intervals per row, kept sorted by left edge (binary search finds the neighbors).
  const placed: { l: number; r: number }[][] = Array.from({ length: rows }, () => []);
  const fits = (row: { l: number; r: number }[], l: number, r: number): number => {
    let lo = 0;
    let hi = row.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (row[mid].l < l) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && row[lo - 1].r + gap > l) return -1;
    if (lo < row.length && r + gap > row[lo].l) return -1;
    return lo;
  };
  for (const i of order) {
    const { x, width } = labels[i];
    if (!(span >= width)) continue;
    const l = Math.min(Math.max(x - width / 2, opts.left), opts.right - width);
    const r = l + width;
    for (let row = 0; row < rows; row++) {
      const at = fits(placed[row], l, r);
      if (at < 0) continue;
      placed[row].splice(at, 0, { l, r });
      out[i] = { shown: true, left: l, row };
      break;
    }
  }
  return out;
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

// ------------------------------------------------------------------------------------------------ replay marks

const EMPTY: readonly RecordingMark[] = [];
let replayMarks: readonly RecordingMark[] = EMPTY;
const replayListeners = new Set<() => void>();

function replayChanged() {
  for (const l of Array.from(replayListeners)) l();
}

/** Sets the marks of the recording about to be replayed (call right before `startReplay`). */
export function setReplayMarks(marks: readonly RecordingMark[]): void {
  replayMarks = marks.length ? marks : EMPTY;
  replayChanged();
}

/** Clears the replay marks (call when the robot source leaves replay). */
export function clearReplayMarks(): void {
  if (replayMarks === EMPTY) return;
  replayMarks = EMPTY;
  replayChanged();
}

/** The marks of the recording being replayed (empty when none). */
export function getReplayMarks(): readonly RecordingMark[] {
  return replayMarks;
}

function subscribeReplayMarks(listener: () => void): () => void {
  replayListeners.add(listener);
  return () => {
    replayListeners.delete(listener);
  };
}

/** React hook: the marks of the recording being replayed; re-renders when they change. */
export function useReplayMarks(): readonly RecordingMark[] {
  return useSyncExternalStore(subscribeReplayMarks, getReplayMarks, getReplayMarks);
}
