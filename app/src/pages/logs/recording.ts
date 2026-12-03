// Recording files: JSONL. Message lines are {"lt": localMs, "m": ServerMsg} (see robot/recorder.ts); mark lines are
// {"lt": localMs, "mark": {"kind", "label", "data"?}} (PRACTICE-MATCH-SPEC §4.9, the mark model in robot/events.ts);
// laptop-side lines are {"lt": localMs, "app": {"latencyMs": n}} (DIAGNOSTICS-SPEC §4.1: the laptop link round trip, read
// into `appSeries` as "Laptop link (ms)"; link lost and back, and latched faults, are `diag` marks).
// Lines of any other kind (a newer Kinetic's) are skipped without counting as unreadable, so files from older and newer
// versions load.
// Node-importable (node --test): type-only imports from @shared and the robot store, runtime imports with the .ts suffix.
import type { ServerMsg, TopicInfo, BuildInfo } from '@shared/protocol';
import { roleMetaOf } from '../../../shared/protocol.ts';
import type { ReplayEntry } from '../../robot/store';
import { toNumber } from '../../robot/history.ts';
import { isIdleOpMode } from '../../robot/opMode.ts';
import { ROBOT_MARK_SOURCE, toMark, type MarkKind, type RecordingMark } from '../../robot/events.ts';
import { LINK_LATENCY_KEY, LINK_LATENCY_LABEL } from '../../robot/linkStats.ts';

export type { RecordingMark } from '../../robot/events.ts';

/**
 * One laptop-side series of a recording (an `app` line field).  `name` is its reserved key (never a robot topic: it
 * starts with `$`), which extractSeries accepts like a topic name.
 */
export interface AppSeries {
  name: string;
  /** What the viewer calls it, such as "Laptop link (ms)". */
  label: string;
  units: string;
  /** Local times (ms, the message lines' clock) and values, in time order. */
  lt: number[];
  v: number[];
}

/** The `app` line fields this version reads, and the series each becomes.  Other fields are skipped. */
const APP_FIELDS: Record<string, { name: string; label: string; units: string }> = {
  latencyMs: { name: LINK_LATENCY_KEY, label: LINK_LATENCY_LABEL, units: 'ms' },
};

export interface ParsedRecording {
  name: string;
  entries: ReplayEntry[];
  /** Laptop-side series (today only the laptop link round trip), in APP_FIELDS order; empty for older recordings. */
  appSeries: AppSeries[];
  /**
   * Recording marks in time order: the file's mark lines (known kinds only) and the robot's `Kinetic.mark` log messages
   * (log source `mark`, read as kind `robot`). `t` is seconds from the first message, the plot's time axis (`extractSeries`).
   */
  marks: RecordingMark[];
  /** Lines that could not be read (not JSON, no time, or a broken message). Mark lines and unknown line kinds are not counted. */
  badLines: number;
  durationMs: number;
}

export function parseRecording(name: string, text: string): ParsedRecording {
  const entries: ReplayEntry[] = [];
  const rawMarks: { lt: number; mark: NonNullable<ReturnType<typeof toMark>> }[] = [];
  const app = new Map<string, { lt: number; v: number }[]>();
  let bad = 0;
  let start = 0;
  const n = text.length;
  while (start < n) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = n;
    const raw = text.slice(start, end).trim();
    start = end + 1;
    if (!raw) continue;
    try {
      const o = JSON.parse(raw) as { lt?: unknown; m?: unknown; mark?: unknown } | null;
      if (!o || typeof o !== 'object' || Array.isArray(o) || typeof o.lt !== 'number' || !Number.isFinite(o.lt)) {
        bad++;
      } else if ('m' in o) {
        if (o.m && typeof o.m === 'object' && typeof (o.m as { t?: unknown }).t === 'string') {
          entries.push({ lt: o.lt, m: o.m as ServerMsg });
        } else bad++;
      } else if ('mark' in o) {
        // A mark of a kind this version does not know is skipped; a malformed mark is skipped too (never a bad line).
        const mark = toMark(o.mark);
        if (mark) rawMarks.push({ lt: o.lt, mark });
      } else if ('app' in o) {
        // A laptop-side line: known fields become series; unknown fields and malformed values are skipped (never bad).
        const body = (o as { app?: unknown }).app;
        if (body && typeof body === 'object' && !Array.isArray(body)) {
          for (const [k, raw] of Object.entries(body as Record<string, unknown>)) {
            if (!(k in APP_FIELDS) || typeof raw !== 'number' || !Number.isFinite(raw)) continue;
            let list = app.get(k);
            if (!list) app.set(k, (list = []));
            list.push({ lt: o.lt, v: raw });
          }
        }
      } else if (Object.keys(o).length < 2) {
        bad++;
      }
      // else: a line kind this version does not know (a newer Kinetic's): skipped.
    } catch {
      bad++;
    }
  }
  entries.sort((a, b) => a.lt - b.lt);
  for (const { lt, m } of entries) {
    if (m.t === 'log' && m.src === ROBOT_MARK_SOURCE && typeof m.msg === 'string') rawMarks.push({ lt, mark: { kind: 'robot', label: m.msg } });
  }
  rawMarks.sort((a, b) => a.lt - b.lt);
  const t0 = entries.length ? entries[0].lt : rawMarks.length ? rawMarks[0].lt : 0;
  const marks: RecordingMark[] = rawMarks.map(({ lt, mark }) => ({ ...mark, lt, t: (lt - t0) / 1000 }));
  const durationMs = entries.length ? entries[entries.length - 1].lt - entries[0].lt : 0;
  const appSeries: AppSeries[] = [];
  for (const [k, info] of Object.entries(APP_FIELDS)) {
    const list = app.get(k);
    if (!list?.length) continue;
    list.sort((a, b) => a.lt - b.lt);
    appSeries.push({ ...info, lt: list.map((x) => x.lt), v: list.map((x) => x.v) });
  }
  return { name, entries, appSeries, marks, badLines: bad, durationMs };
}

// robot/selectors.ts buildLabel, repeated here because selectors.ts imports the robot store (not node-importable).
// Keep the two identical.
function buildLabel(build: BuildInfo | null | undefined): string | null {
  return build?.commit ? `${build.branch ?? '?'}@${build.commit.slice(0, 7)}${build.dirty ? '*' : ''}` : null;
}

export interface TopicStat {
  name: string;
  type: string;
  units?: string;
  samples: number;
  /** Samples that convert to a number (plottable). */
  numeric: number;
  /** The recorded topic's meta.role (what the value means), when the robot code set one. */
  role?: string;
  /** The recorded topic's meta.group (which mechanism, camera, or drive it belongs to), when set. */
  group?: string;
  /** A laptop-side series (AppSeries): its plain name, such as "Laptop link (ms)"; `name` is then its reserved key. */
  label?: string;
}

export interface RecordingSummary {
  messages: number;
  durationMs: number;
  byType: Record<string, number>;
  topics: TopicStat[];
  opModes: string[];
  logs: number;
  robotName?: string;
  sim?: boolean;
  build?: string;
}

function scalarType(v: unknown): string {
  if (typeof v === 'number') return 'double';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'string') return 'string';
  if (Array.isArray(v)) return typeof v[0] === 'string' ? 'string[]' : typeof v[0] === 'boolean' ? 'boolean[]' : 'double[]';
  return 'json';
}

export function summarize(rec: ParsedRecording): RecordingSummary {
  const byType: Record<string, number> = {};
  const infos = new Map<string, TopicInfo>();
  const stats = new Map<string, TopicStat>();
  const opModes = new Set<string>();
  let logs = 0;
  let robotName: string | undefined;
  let sim: boolean | undefined;
  let build: string | undefined;
  const stat = (name: string, v: unknown) => {
    let s = stats.get(name);
    if (!s) {
      s = { name, type: scalarType(v), samples: 0, numeric: 0 };
      stats.set(name, s);
    }
    s.samples++;
    if (!Array.isArray(v) && Number.isFinite(toNumber(v))) s.numeric++;
  };
  for (const { m } of rec.entries) {
    byType[m.t] = (byType[m.t] ?? 0) + 1;
    switch (m.t) {
      case 'hello':
        robotName = m.robot?.name;
        sim = m.robot?.sim;
        build = buildLabel(m.build) ?? build;
        break;
      case 'topics':
      case 'announce':
        for (const t of m.topics ?? []) infos.set(t.name, t);
        break;
      case 'values':
        for (const name in m.v) stat(name, m.v[name]);
        if (m.h) {
          for (const name in m.h) {
            const extra = (m.h[name]?.length ?? 1) - 1;
            const s = stats.get(name);
            if (s && extra > 0) {
              s.samples += extra;
              s.numeric += extra;
            }
          }
        }
        break;
      case 'opmodeState': {
        if (m.name && !isIdleOpMode(m.name)) opModes.add(m.name);
        break;
      }
      case 'log':
        logs++;
        break;
    }
  }
  for (const [name, info] of infos) {
    let s = stats.get(name);
    if (s) {
      s.type = info.type;
      s.units = info.meta?.units;
    } else {
      s = { name, type: info.type, units: info.meta?.units, samples: 0, numeric: 0 };
      stats.set(name, s);
    }
    const meta = roleMetaOf(info);
    if (typeof meta.role === 'string' && meta.role) s.role = meta.role;
    if (typeof meta.group === 'string' && meta.group.trim()) s.group = meta.group.trim();
  }
  const topics = Array.from(stats.values()).sort((a, b) => a.name.localeCompare(b.name));
  // Laptop-side series go after the robot's topics (a viewer that picks the first topic still picks a robot one).
  for (const a of rec.appSeries ?? []) {
    topics.push({ name: a.name, type: 'double', units: a.units, samples: a.v.length, numeric: a.v.length, label: a.label });
  }
  return { messages: rec.entries.length, durationMs: rec.durationMs, byType, topics, opModes: Array.from(opModes), logs, robotName, sim, build };
}

export interface ExtractedSeries {
  /** Seconds from the start of the recording. */
  times: number[];
  /** One column per requested topic, aligned with times (null = no sample at that time). */
  columns: (number | null)[][];
}

/**
 * Numeric samples of the given topics, aligned on a shared time axis (ms resolution).  Times come from the local
 * arrival time of each values batch plus the robot-time offset of each loop-rate sample inside it, so a robot
 * restart during the recording does not break the time axis.
 */
export function extractSeries(rec: ParsedRecording, names: string[]): ExtractedSeries {
  if (!rec.entries.length || !names.length) return { times: [], columns: names.map(() => []) };
  // Laptop-side series (AppSeries) are asked for by their reserved key, like a topic.
  const appByName = new Map((rec.appSeries ?? []).map((a) => [a.name, a]));
  const t0 = rec.entries[0].lt;
  const col = new Map<string, number>();
  names.forEach((n, i) => col.set(n, i));
  const rows = new Map<number, (number | null)[]>();
  const put = (tMs: number, c: number, v: number) => {
    const key = Math.round(tMs);
    let row = rows.get(key);
    if (!row) {
      row = new Array(names.length).fill(null);
      rows.set(key, row);
    }
    row[c] = v;
  };
  for (const name of names) {
    const a = appByName.get(name);
    if (!a) continue;
    const c = col.get(name)!;
    for (let i = 0; i < a.lt.length; i++) put(a.lt[i] - t0, c, a.v[i]);
  }
  for (const { lt, m } of rec.entries) {
    if (m.t !== 'values') continue;
    const rel = lt - t0;
    for (const name of names) {
      if (appByName.has(name)) continue;
      const c = col.get(name)!;
      const hist = m.h?.[name];
      if (hist && hist.length) {
        for (const [ts, val] of hist) {
          if (Number.isFinite(val)) put(rel + (ts - m.ts), c, val);
        }
      } else if (name in m.v) {
        const v = m.v[name];
        if (Array.isArray(v)) continue;
        const n = toNumber(v);
        if (Number.isFinite(n)) put(rel, c, n);
      }
    }
  }
  const keys = Array.from(rows.keys()).sort((a, b) => a - b);
  const times = keys.map((k) => k / 1000);
  const columns = names.map((_, c) => keys.map((k) => rows.get(k)![c]));
  return { times, columns };
}

function csvCell(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV with a time column and one column per topic; empty cells are filled with the last known value. */
export function seriesToCsv(names: string[], data: ExtractedSeries): string {
  const out: string[] = [['time_s', ...names].map(csvCell).join(',')];
  const last: (number | null)[] = names.map(() => null);
  for (let i = 0; i < data.times.length; i++) {
    const cells: string[] = [data.times[i].toFixed(3)];
    for (let c = 0; c < names.length; c++) {
      const v = data.columns[c][i];
      if (v != null) last[c] = v;
      cells.push(last[c] == null ? '' : String(last[c]));
    }
    out.push(cells.join(','));
  }
  return out.join('\n') + '\n';
}

// ------------------------------------------------------------------------------------------------ marks

/** CSV of recording marks (the `marks.csv` export): time in seconds from the start, kind, label, and data as JSON. */
export function marksToCsv(marks: readonly RecordingMark[]): string {
  const out: string[] = ['time_s,kind,label,data'];
  for (const m of marks) {
    out.push([m.t.toFixed(3), m.kind, csvCell(m.label), m.data === undefined ? '' : csvCell(JSON.stringify(m.data))].join(','));
  }
  return out.join('\n') + '\n';
}

/**
 * The kinds of event `recordingEvents` returns. Today every event is a mark, so these are the mark kinds; the
 * diagnostics events (hub warnings, low hub input voltage, and tester faults) add their own kinds here.
 */
export type RecordingEventKind = MarkKind;

/** One event of a recording, for an Events list under the plot (a click jumps to `t`). */
export interface RecordingEvent {
  /** Seconds from the start of the recording, and the local time it came from. */
  t: number;
  lt: number;
  kind: RecordingEventKind;
  /** The text to show, in sentence case. */
  label: string;
  /** The mark this event comes from, when it is one. */
  mark?: RecordingMark;
}

/** Every event of a recording in time order: every mark of every kind (`MARK_KINDS`), the robot's included. */
export function recordingEvents(rec: ParsedRecording): RecordingEvent[] {
  const events: RecordingEvent[] = rec.marks.map((m) => ({ t: m.t, lt: m.lt, kind: m.kind, label: m.label, mark: m }));
  // Stable sort: events added here later (diagnostics) interleave with the marks, which are already in time order.
  return events.sort((a, b) => a.t - b.t);
}
