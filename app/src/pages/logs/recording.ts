// Recording files: JSONL. Message lines are {"lt": localMs, "m": ServerMsg} (see robot/recorder.ts); mark lines are
// {"lt": localMs, "mark": {"kind", "label", "data"?}} (PRACTICE-MATCH-SPEC §4.9, the mark model in robot/events.ts);
// laptop-side lines are {"lt": localMs, "app": {"latencyMs": n}} (DIAGNOSTICS-SPEC §4.1: the laptop link round trip, read
// into `appSeries` as "Laptop link (ms)"; link lost and back, and latched faults, are `diag` marks).
// Lines of any other kind (a newer Kinetic's) are skipped without counting as unreadable, so files from older and newer
// versions load.
// WPILOG files (INTEROP-SPEC §6.6, item 10 S16) are read into the same in-memory recording by wpilogToRecording.
// Node-importable (node --test): type-only imports from @shared and the robot store, runtime imports with the .ts suffix.
import type { ServerMsg, TopicInfo, BuildInfo, TopicValue, ValuesMsg } from '@shared/protocol';
import { DIAG_TOPICS, roleMetaOf } from '../../../shared/protocol.ts';
import type { ReplayEntry } from '../../robot/store';
import { toNumber } from '../../robot/history.ts';
import { isIdleOpMode } from '../../robot/opMode.ts';
import { ROBOT_MARK_SOURCE, toMark, type MarkKind, type RecordingMark } from '../../robot/events.ts';
import { LINK_LATENCY_KEY, LINK_LATENCY_LABEL } from '../../robot/linkStats.ts';
import { isBrownoutMin } from '../../robot/hubs.ts';
import { matchWarning, newWarnings } from '../../robot/hubWarnings.ts';
import { BROWNOUT_V } from '../../robot/powerLimits.ts';
import { readKineticBuild, readWpilog, type WpilogBuild } from '../../lib/wpilog.ts';
import { wpilogToKinetic } from '../../lib/wpilogMap.ts';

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
  /** Set when the recording was imported from a WPILOG file: what the import kept and left out. */
  wpilog?: WpilogImportInfo;
}

/** What a WPILOG import kept and left out (wpilogToRecording), for the viewer's import summary. */
export interface WpilogImportInfo {
  /** The file's extra header text (the tool that wrote it, often). */
  extraHeader: string;
  /** Entry names kept (topics, and Kinetic/Marks when the file has it). */
  kept: string[];
  /** Entries left out, with the reason in plain words. */
  skipped: { name: string; reason: string }[];
  /** Records left out: unreadable ones, poses that are not [x, y, θ], and marks of a kind this version does not know. */
  skippedRecords: number;
  /** The file ends in the middle of a record (a log cut off by a power loss, for example). */
  truncated: boolean;
  /** The robot code build a Kinetic export names in its extra header (i3-prov, R35), when it names one. */
  build?: WpilogBuild;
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
  // The robot resends its log backlog on every reconnect: a robot mark seen before (same robot time and label) is
  // skipped, so it stays at the time it first came in.
  const seenMarks = new Set<string>();
  for (const { lt, m } of entries) {
    if (m.t !== 'log' || m.src !== ROBOT_MARK_SOURCE || typeof m.msg !== 'string') continue;
    if (Number.isFinite(m.ts)) {
      const key = `${m.ts} ${m.msg}`;
      if (seenMarks.has(key)) continue;
      seenMarks.add(key);
    }
    rawMarks.push({ lt, mark: { kind: 'robot', label: m.msg } });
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

// ------------------------------------------------------------------------------------------------ WPILOG import

/** true when the bytes start with the WPILOG header (the file is WPILOG whatever its name). */
export function isWpilogBytes(b: Uint8Array): boolean {
  return b.length >= 6 && b[0] === 0x57 && b[1] === 0x50 && b[2] === 0x49 && b[3] === 0x4c && b[4] === 0x4f && b[5] === 0x47;
}

/** true when the file name ends in .wpilog (any case). */
export function isWpilogName(name: string): boolean {
  return /\.wpilog$/i.test(name);
}

/**
 * A WPILOG file as an in-memory recording, the same shape parseRecording gives, so the viewer, the CSV export, and
 * Replay work on it unchanged. The file is read by lib/wpilog.ts and mapped by lib/wpilogMap.ts (Kinetic's own
 * exports come back exactly: poses in inches, marks from Kinetic/Marks; other tools' files as well as their types
 * allow). The recording is one `topics` message with every kept entry, then one `values` message per file timestamp
 * (`lt` and `ts` = the file's microseconds as milliseconds), starting at the earliest sample or mark. Throws a
 * WpilogError, with a message for people, for a file that is not WPILOG or is another version.
 */
export function wpilogToRecording(name: string, data: Uint8Array | ArrayBuffer): ParsedRecording {
  const imp = wpilogToKinetic(readWpilog(data));
  const samples: { us: number; name: string; value: TopicValue }[] = [];
  for (const t of imp.topics) for (const s of t.samples) samples.push({ us: s.us, name: t.topic.name, value: s.value });
  // Stable sort: samples at the same time keep the file's entry order.
  samples.sort((a, b) => a.us - b.us);
  let t0Us = samples.length ? samples[0].us : imp.marks.length ? imp.marks[0].us : 0;
  if (imp.marks.length && imp.marks[0].us < t0Us) t0Us = imp.marks[0].us;
  const entries: ReplayEntry[] = [];
  if (imp.topics.length) entries.push({ lt: t0Us / 1000, m: { t: 'topics', topics: imp.topics.map((t) => t.topic) } });
  let cur: ValuesMsg | null = null;
  let curUs = -1;
  for (const s of samples) {
    // A second value of one topic at the same time goes in a message of its own, so neither is lost.
    if (!cur || s.us !== curUs || Object.hasOwn(cur.v, s.name)) {
      cur = { t: 'values', ts: s.us / 1000, v: {} };
      curUs = s.us;
      entries.push({ lt: s.us / 1000, m: cur });
    }
    cur.v[s.name] = s.value;
  }
  const t0 = entries.length ? entries[0].lt : t0Us / 1000;
  const marks: RecordingMark[] = imp.marks.map(({ us, ...mark }) => ({ ...mark, lt: us / 1000, t: (us / 1000 - t0) / 1000 }));
  const durationMs = entries.length ? entries[entries.length - 1].lt - entries[0].lt : 0;
  const build = readKineticBuild(imp.extraHeader); // i3-prov (R35)
  return {
    name,
    entries,
    appSeries: [],
    marks,
    badLines: 0,
    durationMs,
    wpilog: {
      extraHeader: imp.extraHeader,
      kept: imp.kept,
      skipped: imp.skipped,
      skippedRecords: imp.skippedRecords,
      truncated: imp.truncated,
      ...(build ? { build } : {}),
    },
  };
}

// --- i3-prov (R35, QB-F16) --- the robot code build, for the WPILOG extra header and the import summary
/**
 * The build the recording's last `hello` with a commit names (the robot's `kinetic/build.json`), else the build an
 * imported Kinetic WPILOG's header names (`wpilog`, so exporting an import again keeps it), or null.
 */
export function recordingBuild(entries: readonly ReplayEntry[], wpilog?: { build?: WpilogBuild }): BuildInfo | null {
  let build: BuildInfo | null = null;
  for (const { m } of entries) if (m.t === 'hello' && m.build?.commit) build = m.build;
  return build ?? wpilog?.build ?? null;
}

/** A build in words, such as "main@0123456, with uncommitted changes". */
export function buildText(build: { commit?: string; branch?: string; dirty?: boolean }): string {
  const label = `${build.branch ? `${build.branch}@` : ''}${(build.commit ?? '').slice(0, 7)}`;
  return build.dirty ? `${label}, with uncommitted changes` : label;
}
// --- end i3-prov ---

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
  // An imported WPILOG has no hello: the build its Kinetic header names (i3-prov, R35).
  if (!build && rec.wpilog?.build) build = buildLabel(rec.wpilog.build) ?? undefined;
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
 * The diagnostics events read from a recording's robot topics (DIAGNOSTICS-SPEC §3.2, plan T7b): a new SDK hub warning
 * (`Robot/HubWarnings`, or any topic with role `hubWarnings`), a hub's minimum input falling to 9 V or lower
 * (`HW/<hub>/minInputV`, the same rule as the Hubs card's possible brownout), and a Device Tester trip (`Tester/Fault`).
 */
export const DIAG_EVENT_KINDS = ['hubWarning', 'lowInput', 'testerFault'] as const;

export type DiagEventKind = (typeof DIAG_EVENT_KINDS)[number];

/** Plain words for each diagnostics event kind (the mark kinds use MARK_KIND_LABELS). */
export const DIAG_EVENT_LABELS: Record<DiagEventKind, string> = {
  hubWarning: 'Hub warning',
  lowInput: 'Low hub input',
  testerFault: 'Device Tester fault',
};

/** The kinds of event `recordingEvents` returns: every mark kind, plus the diagnostics events read from topics. */
export type RecordingEventKind = MarkKind | DiagEventKind;

/** One event of a recording, for the Events list under the plot (a click zooms the plot to `t`). */
export interface RecordingEvent {
  /** Seconds from the start of the recording, and the local time it came from. */
  t: number;
  lt: number;
  kind: RecordingEventKind;
  /** The text to show, in sentence case. */
  label: string;
  /** A second line with what it means or what to check, when there is one. */
  detail?: string;
  /** The hub a diagnostics event is about (`lowInput`), when there is one. */
  what?: string;
  /** The mark this event comes from, when it is one. */
  mark?: RecordingMark;
}

/**
 * A topic event and a `diag` fault mark this close together (seconds) are the same fault seen twice: the app's health
 * watcher marks a fault from the same readings (`robot/diagWatch.ts`), so a recording made with it has both. The
 * mark is kept.
 */
export const DIAG_MARK_MATCH_S = 3;

const HUB_MIN_RE = /^HW\/(.+)\/minInputV$/;

function oneDecimal(v: number): string {
  return (Math.round(v * 10) / 10).toFixed(1);
}

/**
 * The diagnostics events in the recording's values messages, in time order. Each is reported once when its condition
 * starts: a hub warning when it appears (again after it cleared), a hub's minimum input when it falls to 9 V or lower
 * (again after an OpMode INIT reset the minimum above 9 V), and a Device Tester fault when its message changes to a
 * non-empty one. A reconnect (a new hello) does not report the same condition again.
 */
export function diagTopicEvents(rec: ParsedRecording): RecordingEvent[] {
  if (!rec.entries.length) return [];
  const t0 = rec.entries[0].lt;
  const warnTopics = new Set<string>([DIAG_TOPICS.hubWarnings]);
  for (const { m } of rec.entries) {
    if (m.t !== 'topics' && m.t !== 'announce') continue;
    for (const info of m.topics ?? []) if (roleMetaOf(info).role === 'hubWarnings') warnTopics.add(info.name);
  }
  const seenWarnings = new Map<string, string[]>();
  const low = new Map<string, boolean>();
  let lastFault = '';
  const out: RecordingEvent[] = [];
  for (const { lt, m } of rec.entries) {
    if (m.t !== 'values' || !m.v) continue;
    const t = (lt - t0) / 1000;
    for (const name in m.v) {
      const v = m.v[name];
      if (warnTopics.has(name)) {
        const { fresh, seen } = newWarnings(seenWarnings.get(name) ?? [], v);
        seenWarnings.set(name, seen);
        for (const w of fresh) {
          const fix = matchWarning(w);
          out.push({ t, lt, kind: 'hubWarning', label: `Hub warning: ${w}`, ...(fix ? { detail: fix } : {}) });
        }
      } else if (name === DIAG_TOPICS.testerFault) {
        const f = typeof v === 'string' ? v.trim() : '';
        // The trip message starts "Stopped: " (PowerGuard): "Device Tester stopped: lift drew 9.2 A, ..."
        if (f && f !== lastFault) out.push({ t, lt, kind: 'testerFault', label: `Device Tester stopped: ${f.replace(/^stopped:\s*/i, '')}` });
        lastFault = f;
      } else {
        const hub = HUB_MIN_RE.exec(name)?.[1];
        if (!hub) continue;
        const volts = toNumber(v);
        if (!Number.isFinite(volts)) continue;
        const isLow = isBrownoutMin(volts);
        if (isLow && !low.get(hub)) {
          out.push({
            t,
            lt,
            kind: 'lowInput',
            what: hub,
            label: `${hub} input fell to ${oneDecimal(volts)} V`,
            detail: `${BROWNOUT_V} V or lower while code runs is a brownout sign. Check the battery charge and the XT30 plugs.`,
          });
        }
        low.set(hub, isLow);
      }
    }
  }
  return out;
}

/** The `diag` fault mark kind (`robot/diagWatch.ts` faultMark `data.fault`) that a topic event duplicates, if any. */
const SAME_FAULT: Partial<Record<DiagEventKind, string>> = { lowInput: 'brownout', testerFault: 'testFault' };

function markedAlready(e: RecordingEvent, marks: readonly RecordingMark[]): boolean {
  const fault = SAME_FAULT[e.kind as DiagEventKind];
  if (!fault) return false;
  return marks.some((m) => {
    if (m.kind !== 'diag' || m.data?.event !== 'fault' || m.data?.fault !== fault) return false;
    if (Math.abs(m.t - e.t) > DIAG_MARK_MATCH_S) return false;
    return e.what == null || m.data?.what === e.what;
  });
}

/**
 * Every event of a recording in time order: every mark of every kind (`MARK_KINDS`, the robot's and the `diag` link
 * and fault marks included), plus the diagnostics events read from the robot's topics (`diagTopicEvents`), less the
 * ones a `diag` fault mark already reports. Events at the same time keep this order: marks first.
 */
export function recordingEvents(rec: ParsedRecording): RecordingEvent[] {
  const events: RecordingEvent[] = rec.marks.map((m) => ({ t: m.t, lt: m.lt, kind: m.kind, label: m.label, mark: m }));
  for (const e of diagTopicEvents(rec)) if (!markedAlready(e, rec.marks)) events.push(e);
  // Stable sort: the marks are already in time order, and so are the topic events.
  return events.sort((a, b) => a.t - b.t);
}

/** How far either side of an event the plot zooms when the event is clicked (seconds). */
export const EVENT_ZOOM_HALF_S = 5;

/**
 * The plot's x range for a click on the event at `t`: `half` seconds either side, shifted inside the recording
 * (0 to `endS` seconds, widened to take in `t`) so an event near either end still gets the full width when the
 * recording is long enough; the whole recording when it is shorter.
 */
export function eventZoomRange(t: number, endS: number, half: number = EVENT_ZOOM_HALF_S): [number, number] {
  const w = Math.max(0.001, half);
  if (!Number.isFinite(t)) return [0, Math.max(w * 2, Number.isFinite(endS) ? endS : 0)];
  const start = Math.min(0, t);
  const end = Number.isFinite(endS) ? Math.max(endS, t) : t + w;
  let lo = t - w;
  let hi = t + w;
  if (end - start <= 2 * w) return end > start ? [start, end] : [lo, hi];
  if (lo < start) {
    hi += start - lo;
    lo = start;
  }
  if (hi > end) {
    lo -= hi - end;
    hi = end;
  }
  return [lo, hi];
}
