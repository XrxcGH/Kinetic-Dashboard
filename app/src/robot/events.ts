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
 *     a recording is saved). The practice clock registers its own; `tuningMarkSource` (gain changes and test start and
 *     stop, from robot/testSession.ts) and `robotMarkSource` (`Kinetic.mark`, from dashboard/robotEvents.ts) are the
 *     other two, with the pure mark makers `gainMark`, `testMarksBetween`, and `addRobotLogMarks`.
 *   - `setReplayMarks` / `useReplayMarks`: the marks of the recording being replayed, for the replay bar (the robot store's
 *     replay state carries no marks). The Logs page sets them right before `startReplay` and clears them when replay ends.
 *     `setReplayPhaseMarks` / `useReplayPhaseMarks`: the phase marks the bar's bands and jumps use (G47 phase sources).
 * And the one marker renderer (item 7b plan S7b), at the end of this file:
 *   - `MARK_KIND_COLORS` / `MARK_KIND_PRIORITY`: how each kind is drawn (a color token with 3:1 on every plot surface in
 *     both themes, and which labels win when they compete for room). A mark is never shown by color alone: it has a
 *     label on the plot (when there is room) and a row with icon plus text in the Events list.
 *   - `planMarkDrawing` (pure: ticks, phase bands, and label boxes through `layoutMarkLabels`) and `marksPlugin`, the
 *     uPlot plugin that draws that plan; `RecordingPlot` (Logs) and `ResponseGraph` (tuning) use it.
 *   - `marksToXMarks`: the adapter that feeds marks to `TimeChart`'s `xMarks` (TimeChart draws them itself, with the
 *     same label layout).
 *   - The replay bar draws `phaseBands` of `useReplayMarks` with text labels.
 *
 * Pure and node-importable: no DOM work at import time (the plugin reads the document only while uPlot draws), and the
 * only runtime import is React's `useSyncExternalStore` for the hooks.
 */
import { useSyncExternalStore } from 'react';
import type uPlot from 'uplot';
import type { ChartXMark } from '../widgets/basic/TimeChart';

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

/** The band at `t` (a band includes its start; the last band also its end), or null between and outside bands. */
export function phaseAt(bands: readonly PhaseBand[], t: number): PhaseBand | null {
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    if (t >= b.start && (t < b.end || (i === bands.length - 1 && t <= b.end))) return b;
  }
  return null;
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

// ------------------------------------------------------------------------------------------------ tuning and robot marks

// MECHANISM-TOOLS-SPEC §4.6.4 (item 10 plan S30). The app marks the gain changes it sends (kind `gain`, "kP 0.010 →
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

/**
 * Significant digits a gain value shows in a mark label: at least the minimum, and up to the maximum when the value
 * needs them (0.0105 shows as 0.0105, not 0.011); more only when two values would still read the same.
 */
const GAIN_MIN_SIG = 2;
const GAIN_MAX_SIG = 4;
const GAIN_MAX_DECIMALS = 8;

function finiteNumber(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function decimalsForSig(v: number, sig: number): number {
  return Math.max(0, Math.min(GAIN_MAX_DECIMALS, sig - 1 - Math.floor(Math.log10(Math.abs(v)))));
}

/** The fewest decimals (from GAIN_MIN_SIG to GAIN_MAX_SIG significant digits) that show `v` exactly. */
function decimalsFor(v: number): number {
  if (v === 0) return 0;
  const lo = decimalsForSig(v, GAIN_MIN_SIG);
  const hi = decimalsForSig(v, GAIN_MAX_SIG);
  for (let d = lo; d < hi; d++) if (Math.abs(Number(v.toFixed(d)) - v) <= Math.abs(v) * 1e-9) return d;
  return hi;
}

/**
 * The "before → after" text of a gain change, both values with the same decimals: "0.010 → 0.020", "1.5 → 2.0",
 * "0.0012 → 0.0013", "0.0100 → 0.0105" (more decimals until the two differ). An unknown `before` gives "→ 0.020".
 */
export function gainChangeText(before: unknown, after: unknown): string {
  const b = finiteNumber(before);
  const a = finiteNumber(after);
  if (a === undefined) return before == null ? `→ ${String(after)}` : `${String(before)} → ${String(after)}`;
  let d = Math.max(decimalsFor(a), b === undefined ? 0 : decimalsFor(b));
  if (b !== undefined && b !== a) while (d < GAIN_MAX_DECIMALS && b.toFixed(d) === a.toFixed(d)) d++;
  return b === undefined ? `→ ${a.toFixed(d)}` : `${b.toFixed(d)} → ${a.toFixed(d)}`;
}

/** The short name of a value target for a mark label: the last part of its path ("Lift/kP" → "kP"). */
export function gainNameOf(target: { id: string; path?: string }): string {
  const full = target.path || target.id;
  const parts = full.split(/[/.]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : full;
}

/** False when `after` is the value `before` already was (two equal numbers, or the same value): nothing changed. */
export function isGainChange(before: unknown, after: unknown): boolean {
  const b = finiteNumber(before);
  const a = finiteNumber(after);
  if (a !== undefined && b !== undefined) return a !== b;
  return !Object.is(before, after);
}

/** A `gain` mark: "kP 0.010 → 0.020", with the name and both values in `data`. */
export function gainMark(name: string, before: unknown, after: unknown, data?: MarkData): Mark {
  const d: MarkData = { ...data, name, after };
  const b = finiteNumber(before);
  if (b !== undefined) d.before = b;
  else if (before != null) d.before = before;
  return { kind: 'gain', label: `${name} ${gainChangeText(before, after)}`, data: d };
}

/** How a test run ended, for its end mark: refused = the robot never started it. */
export type TestOutcome = 'done' | 'stopped' | 'fault' | 'refused';

/** What the test marks read from the test session's state (robot/testSessionCore.ts `TestSessionState`). */
export interface TestRunView {
  phase: string;
  test: string | null;
  target: { kind: string; group?: string } | null;
  /** Local ms (the recorder's clock) when the test was started from the app; null when idle. */
  startedAt: number | null;
  stopReason?: string | null;
  error?: string | null;
  fault?: { message?: string } | null;
}

const TEST_ACTIVE_PHASES: ReadonlySet<string> = new Set(['starting', 'running', 'stopping']);

const TEST_EVENT_WORDS: Record<'start' | TestOutcome, string> = {
  start: 'Test start',
  done: 'Test done',
  stopped: 'Test stopped',
  fault: 'Test fault',
  refused: 'Test refused',
};

/**
 * A test id in plain words for a mark label: an id in capitals ("SETPOINT_RUN", "MAX_SPEED") reads "setpoint run" and
 * "max speed"; any other id is kept as it is.
 */
export function testWords(test: string): string {
  return /^[A-Z][A-Z0-9_]*$/.test(test) ? test.toLowerCase().replace(/_+/g, ' ').trim() : test;
}

/** The plain name of a test for its marks ("Forward push"), or undefined to use `testWords` of its id. */
export type TestNameOf = (test: string, target: { kind: string; group?: string } | null) => string | undefined;

/**
 * A `test` mark: "Test start: Lift step", "Test stopped: Lift step", with the details in `data`. A mechanism test shows
 * the mechanism's name (its group); a drive test does not (its group is the drive library's profile id). `nameOf` gives
 * the test's plain name (Drive Tuning's test names); without one the id reads in plain words (`testWords`).
 */
export function testMark(
  event: 'start' | TestOutcome,
  run: { test: string | null; target: { kind: string; group?: string } | null },
  reason?: string | null,
  nameOf?: TestNameOf,
): Mark {
  const name = run.test ? (nameOf?.(run.test, run.target) ?? testWords(run.test)) : null;
  const group = run.target?.kind === 'drive' ? null : run.target?.group;
  const what = [group, name].filter((s): s is string => !!s).join(' ');
  const data: MarkData = { event, test: run.test ?? null, kind: run.target?.kind ?? null, group: run.target?.group ?? null };
  if (reason) data.reason = reason;
  return { kind: 'test', label: what ? `${TEST_EVENT_WORDS[event]}: ${what}` : TEST_EVENT_WORDS[event], data };
}

/**
 * The test marks for one change of the test session's state: a start mark when a start command went out (at its
 * `startedAt`) and an end mark when a run that was starting, running, or stopping ended (at `now`). Pure.
 */
export function testMarksBetween(prev: TestRunView, next: TestRunView, now: number, nameOf?: TestNameOf): TimedMark[] {
  const out: TimedMark[] = [];
  const started = next.phase === 'starting' && next.startedAt != null && next.startedAt !== prev.startedAt;
  const wasActive = TEST_ACTIVE_PHASES.has(prev.phase);
  if (wasActive && (started || !TEST_ACTIVE_PHASES.has(next.phase))) {
    let outcome: TestOutcome;
    let reason: string | null | undefined;
    if (started) {
      outcome = 'stopped';
    } else if (next.phase === 'done' || next.phase === 'stopped' || next.phase === 'fault') {
      outcome = next.phase;
      reason = next.phase === 'fault' ? (next.fault?.message ?? next.stopReason) : next.phase === 'stopped' ? next.stopReason : null;
    } else {
      outcome = prev.phase === 'starting' ? 'refused' : 'stopped';
      reason = outcome === 'refused' ? next.error : next.stopReason;
    }
    const run = { test: prev.test ?? next.test, target: prev.target ?? next.target };
    out.push({ ...testMark(outcome, run, reason, nameOf), lt: started ? (next.startedAt as number) : now });
  }
  if (started) out.push({ ...testMark('start', next, null, nameOf), lt: next.startedAt as number });
  return out;
}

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
  replayPhaseMarks = null; // a new replay's phases come from its own marks until setReplayPhaseMarks says otherwise
  replayChanged();
}

/** Clears the replay marks and phase marks (call when the robot source leaves replay). */
export function clearReplayMarks(): void {
  if (replayMarks === EMPTY && replayPhaseMarks === null) return;
  replayMarks = EMPTY;
  replayPhaseMarks = null;
  replayChanged();
}

// G47 phase sources (field/3d/phaseSource.ts recordingPhaseMarks): the phase marks the replay bar draws its bands and
// phase jumps from. A recording's own practice phase marks, else ones made from its Match/Phase entry, else from its
// OpMode runs and the season timing; the Logs page sets them right after setReplayMarks. Unset, the bar uses the
// replay marks themselves.
let replayPhaseMarks: readonly RecordingMark[] | null = null;

/** Sets the phase marks of the recording about to be replayed (null: use its replay marks). */
export function setReplayPhaseMarks(marks: readonly RecordingMark[] | null): void {
  replayPhaseMarks = marks;
  replayChanged();
}

/** The phase marks of the replay: the ones set by setReplayPhaseMarks, else the replay marks. */
export function getReplayPhaseMarks(): readonly RecordingMark[] {
  return replayPhaseMarks ?? replayMarks;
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

/** React hook: the phase marks of the replay (getReplayPhaseMarks); re-renders when they change. */
export function useReplayPhaseMarks(): readonly RecordingMark[] {
  return useSyncExternalStore(subscribeReplayMarks, getReplayPhaseMarks, getReplayPhaseMarks);
}

// ------------------------------------------------------------------------------------------------ the one renderer

/**
 * How each mark kind is drawn on a plot: a color token. Every one has at least 3:1 against the plot surfaces (--bg-2,
 * --panel) in both themes, so a tick is visible without its label (WCAG 1.4.11). Kinds are told apart by their label and
 * the Events list's icon plus text, never by color alone.
 */
export const MARK_KIND_COLORS: Record<MarkKind, string> = {
  practice: 'var(--accent)',
  cue: 'var(--warn)',
  shot: 'var(--go)',
  note: 'var(--text-2)',
  gain: 'var(--series-6)',
  test: 'var(--series-2)',
  robot: 'var(--series-5)',
  diag: 'var(--stop)',
};

/** Which labels are placed first when they compete for room (higher first): faults, then the match, then the rest. */
export const MARK_KIND_PRIORITY: Record<MarkKind, number> = {
  diag: 3,
  practice: 2,
  shot: 1,
  gain: 1,
  test: 1,
  robot: 1,
  cue: 0,
  note: 0,
};

/** The color phase bands are shaded with (their edges are the phase marks' ticks, in the `practice` color). */
export const PHASE_BAND_COLOR = MARK_KIND_COLORS.practice;

/** Labels on a plot are cut to this many characters (with an ellipsis); the Events list always has the whole text. */
export const MARK_LABEL_MAX = 32;

/** `text` cut to `max` characters with an ellipsis, on one line. */
export function shortLabel(text: string, max: number = MARK_LABEL_MAX): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length <= max ? one : one.slice(0, Math.max(1, max - 1)).trimEnd() + '…';
}

/** One mark to draw on a plot, on the plot's own x axis. */
export interface PlotMark {
  t: number;
  /** Text at the top of the plot (cut with `shortLabel`); none for a bare tick (a phase mark, whose band has the text). */
  label?: string;
  /** A color or 'var(--token)' (`MARK_KIND_COLORS`). */
  color: string;
  /** Higher places its label first when labels compete (default 0). */
  priority?: number;
  /** The selected mark (the Events list row the user picked): a solid, wider line and its label first. */
  active?: boolean;
}

/** One shaded span with a text label (a match phase), on the plot's own x axis. */
export interface PlotBand {
  start: number;
  end: number;
  label: string;
  color?: string;
}

/** What `marksPlugin` draws. */
export interface MarkPlotData {
  marks: readonly PlotMark[];
  bands?: readonly PlotBand[];
}

/** Sizes of the label boxes in CSS px (the plugin scales them to the canvas). Matches TimeChart's mark labels. */
export const MARK_FONT_PX = 11;
export const MARK_BOX_H = 15;
export const MARK_PAD_X = 4;

/** The geometry `planMarkDrawing` works in (any unit: the plugin passes canvas pixels). */
export interface MarkPlanArea {
  left: number;
  top: number;
  width: number;
  height: number;
  /** x position of a time on the plot. */
  xOf(t: number): number;
  /** Width of `text` in the label font. */
  measure(text: string): number;
  /** Label box height and inner padding, and the space between boxes (default MARK_BOX_H, MARK_PAD_X, and 4). */
  boxH?: number;
  padX?: number;
  gap?: number;
}

export interface PlannedTick {
  x: number;
  color: string;
  active: boolean;
}

export interface PlannedBand {
  x1: number;
  x2: number;
  color: string;
  /** Position in time order: neighboring bands are shaded a little differently. */
  index: number;
}

export interface PlannedLabel {
  text: string;
  left: number;
  top: number;
  width: number;
  height: number;
  /** The border color (the mark's or the band's). */
  color: string;
  /** A band label (bottom row) or a mark label (top rows). */
  band: boolean;
}

export interface MarkDrawPlan {
  bands: PlannedBand[];
  ticks: PlannedTick[];
  labels: PlannedLabel[];
}

/**
 * Where everything goes, without drawing: band rectangles and ticks inside the area (marks outside it are left out),
 * mark labels in up to two rows along the top, and band labels in one row along the bottom, all through
 * `layoutMarkLabels` (a label with no room is left out, never drawn over another). A mark label is centered on its tick;
 * a band label starts at the band's left edge and is shown only while it fits inside its band. Labels are left out on
 * plots too short for them.
 */
export function planMarkDrawing(data: MarkPlotData, area: MarkPlanArea): MarkDrawPlan {
  const { left, top, width: w, height: h } = area;
  const right = left + w;
  const boxH = area.boxH ?? MARK_BOX_H;
  const padX = area.padX ?? MARK_PAD_X;
  const gap = area.gap ?? 4;
  const plan: MarkDrawPlan = { bands: [], ticks: [], labels: [] };
  if (!(w > 0) || !(h > 0)) return plan;

  // bands
  const bandItems: { b: PlotBand; x1: number; x2: number }[] = [];
  (data.bands ?? []).forEach((b, index) => {
    if (!Number.isFinite(b.start) || !Number.isFinite(b.end)) return;
    const a = area.xOf(Math.min(b.start, b.end));
    const z = area.xOf(Math.max(b.start, b.end));
    const x1 = Math.max(left, a);
    const x2 = Math.min(right, z);
    if (!(x2 > x1)) return;
    const color = b.color ?? PHASE_BAND_COLOR;
    plan.bands.push({ x1, x2, color, index });
    bandItems.push({ b, x1, x2 });
  });

  // ticks
  const markItems: { m: PlotMark; x: number }[] = [];
  for (const m of data.marks) {
    if (!Number.isFinite(m.t)) continue;
    const x = area.xOf(m.t);
    if (!(x >= left - 0.5 && x <= right + 0.5)) continue;
    plan.ticks.push({ x, color: m.color, active: !!m.active });
    markItems.push({ m, x });
  }

  // label rows: as many as fit (the band row first when there are band labels), mark labels at most two
  const step = boxH + 2;
  const fit = Math.floor((h - 6) / step);
  const bandRow = bandItems.length > 0 && fit >= 2 ? 1 : 0;
  const markRows = Math.max(0, Math.min(2, fit - bandRow));

  if (markRows > 0) {
    const items = markItems
      .filter((it) => !!it.m.label)
      .map((it) => {
        const text = shortLabel(it.m.label!);
        return { it, text, width: Math.ceil(area.measure(text)) + padX * 2 };
      });
    const placed = layoutMarkLabels(
      items.map(({ it, width }) => ({ x: it.x, width, priority: (it.m.priority ?? 0) + (it.m.active ? 100 : 0) })),
      { left: left + 3, right: right - 3, rows: markRows, gap },
    );
    items.forEach(({ it, text, width }, i) => {
      const p = placed[i];
      if (!p.shown) return;
      plan.labels.push({ text, left: p.left, top: top + 3 + p.row * step, width, height: boxH, color: it.m.color, band: false });
    });
  }

  if (bandRow) {
    const items = bandItems.map(({ b, x1, x2 }) => {
      const text = shortLabel(b.label);
      const width = Math.ceil(area.measure(text)) + padX * 2;
      return { b, x1, x2, text, width };
    });
    // starts at the band's left edge (3 px in); a label wider than its band is left out
    const placed = layoutMarkLabels(
      items.map(({ x1, x2, width }) => ({ x: width + 6 <= x2 - x1 ? x1 + 3 + width / 2 : NaN, width })),
      { left: left + 3, right: right - 3, rows: 1, gap },
    );
    items.forEach(({ b, text, width }, i) => {
      const p = placed[i];
      if (!p.shown) return;
      plan.labels.push({ text, left: p.left, top: top + h - 3 - boxH, width, height: boxH, color: b.color ?? PHASE_BAND_COLOR, band: true });
    });
  }
  return plan;
}

/** Options of `marksPlugin`. */
export interface MarksPluginOptions {
  /** Reads a CSS variable ('--accent'); default: the document's computed style. */
  readVar?(name: string): string;
}

/** 'var(--x, fallback)' or a plain color, resolved with `read`. */
function resolveVarWith(read: (name: string) => string, c: string): string {
  const m = /^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)$/.exec(c.trim());
  if (!m) return c;
  return read(m[1]).trim() || (m[2] ?? '').trim() || '#888';
}

function documentVar(): (name: string) => string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return () => '';
  const cs = getComputedStyle(document.documentElement);
  return (name) => cs.getPropertyValue(name);
}

/**
 * The uPlot plugin that draws marks and phase bands (the one marker renderer for uPlot plots: `RecordingPlot` and
 * `ResponseGraph`). `get` is read on every redraw, so the owner keeps its data in a ref and calls `u.redraw(false)`
 * after changing it; nothing is rebuilt. Bands are shaded and ticks drawn under the series (after the grid), and the
 * label boxes on top of everything: the panel color behind the text, a border in the mark's color, and the text in the
 * strong ink, like TimeChart's mark labels.
 */
export function marksPlugin(get: () => MarkPlotData | null | undefined, opts: MarksPluginOptions = {}): uPlot.Plugin {
  let plan: MarkDrawPlan | null = null;
  let pr = 1;
  let read: (name: string) => string = () => '';
  const color = (c: string) => resolveVarWith(read, c);

  const makePlan = (u: uPlot) => {
    plan = null;
    const data = get();
    if (!data || (!data.marks.length && !data.bands?.length)) return;
    read = opts.readVar ?? documentVar();
    const { left, top, width, height } = u.bbox;
    const cssW = (u.over as HTMLElement | undefined)?.clientWidth ?? 0;
    pr = cssW > 0 ? width / cssW : typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
    const ctx = u.ctx;
    ctx.save();
    ctx.font = `${MARK_FONT_PX * pr}px ${read('--font-mono').trim() || 'monospace'}`;
    plan = planMarkDrawing(data, {
      left,
      top,
      width,
      height,
      xOf: (t) => u.valToPos(t, 'x', true),
      measure: (text) => ctx.measureText(text).width,
      boxH: MARK_BOX_H * pr,
      padX: MARK_PAD_X * pr,
      gap: 4 * pr,
    });
    ctx.restore();
  };

  const drawUnder = (u: uPlot) => {
    makePlan(u);
    if (!plan) return;
    const ctx = u.ctx;
    const { top, height } = u.bbox;
    ctx.save();
    for (const b of plan.bands) {
      ctx.globalAlpha = b.index % 2 ? 0.16 : 0.09;
      ctx.fillStyle = color(b.color);
      ctx.fillRect(b.x1, top, b.x2 - b.x1, height);
    }
    ctx.globalAlpha = 1;
    for (const t of plan.ticks) {
      const x = Math.round(t.x) + 0.5;
      ctx.strokeStyle = color(t.color);
      ctx.lineWidth = (t.active ? 2.5 : 1.5) * pr;
      ctx.setLineDash(t.active ? [] : [2 * pr, 3 * pr]);
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + height);
      ctx.stroke();
    }
    ctx.restore();
  };

  const drawLabels = (u: uPlot) => {
    if (!plan || !plan.labels.length) return;
    const ctx = u.ctx;
    const panel = color('var(--panel)');
    const ink = color('var(--text)');
    ctx.save();
    ctx.font = `${MARK_FONT_PX * pr}px ${read('--font-mono').trim() || 'monospace'}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const l of plan.labels) {
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(l.left + 0.5, l.top + 0.5, l.width - 1, l.height - 1, 4 * pr);
      else ctx.rect(l.left + 0.5, l.top + 0.5, l.width - 1, l.height - 1);
      ctx.fillStyle = panel;
      ctx.fill();
      ctx.strokeStyle = color(l.color);
      ctx.lineWidth = pr;
      ctx.setLineDash([]);
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.fillText(l.text, l.left + MARK_PAD_X * pr, l.top + l.height / 2 + 0.5 * pr);
    }
    ctx.restore();
  };

  return { hooks: { drawAxes: [drawUnder], draw: [drawLabels] } };
}

/**
 * true for a phase mark that starts a band (any phase but `PHASE_END_IDS`): while the bands are drawn, its tick is bare
 * because the band carries the text. An end mark ("Match ended", "Match aborted") keeps its label: no band says it.
 */
export function startsPhaseBand(m: Mark): boolean {
  const phase = markPhase(m);
  return phase != null && !PHASE_END_IDS.includes(phase);
}

/**
 * The marks as plot marks: each tick in its kind's color and priority, with its label, except marks that start a phase
 * band while the bands are drawn (`startsPhaseBand`). `toT` gives a mark's position on the plot's x axis.
 */
export function marksToPlotMarks<M extends Mark>(marks: readonly M[], toT: (m: M) => number, opts: { bands?: boolean } = {}): PlotMark[] {
  const bands = opts.bands ?? true;
  return marks.map((m) => ({
    t: toT(m),
    ...(bands && startsPhaseBand(m) ? {} : { label: m.label }),
    color: MARK_KIND_COLORS[m.kind],
    priority: MARK_KIND_PRIORITY[m.kind],
  }));
}

/** The match phase bands of `marks` as plot bands (see `phaseBands`), on the axis `toT` gives. */
export function marksToPlotBands<M extends Mark>(marks: readonly M[], toT: (m: M) => number, end?: number): PlotBand[] {
  return phaseBands(marks.map((m) => ({ ...m, t: toT(m) })), end).map((b) => ({ start: b.start, end: b.end, label: b.label, color: PHASE_BAND_COLOR }));
}

/**
 * The marks as `TimeChart` `xMarks` (the adapter for DIAG's TimeChart overlay; TimeChart draws them with the same
 * label layout). `toT` gives a mark's time in robot seconds, the chart's axis (`robotSecondsOf` for live marks). Each
 * mark is a tick in its kind's color with its label; with `bands` (default true) the match phases are shaded spans with
 * their labels, the phase in progress still open (it runs to the right edge), and the marks that start them are bare.
 */
export function marksToXMarks<M extends Mark>(marks: readonly M[], toT: (m: M) => number, opts: { bands?: boolean } = {}): ChartXMark[] {
  const bands = opts.bands ?? true;
  const out: ChartXMark[] = [];
  if (bands) {
    for (const b of phaseBands(marks.map((m) => ({ ...m, t: toT(m) })))) {
      out.push({ t: b.start, to: b.open ? null : b.end, label: shortLabel(b.label), color: PHASE_BAND_COLOR, priority: MARK_KIND_PRIORITY.practice });
    }
  }
  for (const p of marksToPlotMarks(marks, toT, { bands })) {
    if (!Number.isFinite(p.t)) continue;
    out.push({ t: p.t, ...(p.label ? { label: shortLabel(p.label) } : {}), color: p.color, priority: p.priority });
  }
  return out;
}

/**
 * Maps a live mark's local time (`lt`, `performance.now()` ms) to robot seconds, the axis of `robot/history.ts` and
 * `TimeChart`: give the robot clock now (`robotNowMs()`) and the local clock read at the same moment.
 */
export function robotSecondsOf(robotNowMs: number, localNowMs: number): (m: TimedMark) => number {
  const offset = robotNowMs - localNowMs;
  return (m) => (m.lt + offset) / 1000;
}
