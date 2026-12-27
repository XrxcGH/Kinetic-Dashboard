// Hub data logs (datalog-lite, G47 "simple 3D playback", USER DECIDED 2026-12-15): the .wpilog files a team's own logger
// writes on the Control Hub (or a Driver Hub or phone), listed over a USB cable in Logs > Robot log (UsbLogs.tsx) and
// reached from the 3D Field page's "Hub logs…" chip. Kinetic's library writes no hub log; the folder is the team's, so
// the list finds every *.wpilog under /sdcard/ (DATA_LOG_FIND_CMD, at most DATA_LOG_DEPTH folders deep).
//
// Match pairing (one file per OpMode is the usual FTC layout: the AUTO file, then the TELEOP file), in each folder:
//   1. A file may name its kind in its WPILOG header (the extra header string, read on the device without pulling the
//      file: DATA_LOG_FIND_CMD prints its first DATA_LOG_HEADER_BYTES as hex): a "kind" field, read as JSON when the
//      header is JSON and as key=value pairs otherwise, of auto, teleop, pit, or tuning, any case (dataLogKind). A file
//      name never decides a kind. An AUTO file pairs with the last TELEOP file after it and before the next AUTO file
//      that starts at most KIND_PAIR_LIMIT_S after the AUTO file starts (kindStartGapMs: each start is its last write
//      minus the season's length of its phase, since the list reads headers only). Pit and tuning files never pair.
//   2. A file with no kind (no header kind, an unknown one, or a header that does not read) gets a phase from its
//      name: "auto" (Auto, Autonomous) means AUTO and "teleop" (TeleOp, Tele-Op, Tele_Op) means TELEOP, any case; a
//      name with both or neither has no phase and is never paired. Such a TELEOP file pairs with the no-kind AUTO file
//      just before it in the same folder (by modification time, no other data log between them) when the TELEOP file
//      was last written at most pairWindowMs(teleopS) after the AUTO file: the season's TELEOP length plus
//      MAX_TRANSITION_S (driver switch, init, and start) plus PAIR_SLACK_S (stop, last write, and a minute-precision
//      clock when the device's stat is missing). Each file is in at most one pair.
//   3. A pair opens as one recording (mergeMatch): AUTO, then the gap, then TELEOP on one timeline. The gap is the
//      TELEOP file's start (its last write minus its length) minus the AUTO file's last write, held to 0 to
//      MAX_TRANSITION_S. A file that carries no OpMode runs gets them from its phase (withOpModeRun; a header kind
//      first, so a pit or tuning file gets none), so the replay bar's AUTO, TELEOP, and ENDGAME bands and jumps work
//      (field/3d/phaseSource.ts source 3); a Match/Phase entry in the file still wins (source 2).
// Rows are newest first: a pair by its TELEOP file's time. A file that does not pair opens alone.
//
// Pure and node-importable (tests/logs/hubLogs.test.mjs): type-only imports from the store and recording.ts, runtime
// imports with the .ts suffix.
import type { OpModeInfo, ServerMsg, TopicInfo } from '../../../shared/protocol.ts';
import { isDeviceLogDir, isDevicePullPath, type AdbFile } from '../../../shared/ipc.ts';
import type { ReplayEntry } from '../../robot/storeTypes';
import type { ParsedRecording, RecordingMark, WpilogImportInfo } from './recording.ts';
import { WPILOG_VERSION, parseWpilogMetadata } from '../../lib/wpilog.ts';

/** The largest data log Kinetic opens: fs.readBinary's cap (electron/ipc/files.ts MAX_READ_BYTES). */
export const DATA_LOG_MAX_BYTES = 32 * 1024 * 1024;
/** How many folders below /sdcard/ the list looks for data logs. */
export const DATA_LOG_DEPTH = 5;
/** The longest AUTO-to-TELEOP gap a pair is shown with (s); a longer one is drawn this long. */
export const MAX_TRANSITION_S = 60;
/** Extra time a pair may span beyond TELEOP and the gap (s): stopping, the last write, and minute-precision clocks. */
export const PAIR_SLACK_S = 60;
/** How far after an AUTO file's start a TELEOP file named by its header kind may start and still pair (s). */
export const KIND_PAIR_LIMIT_S = 900;
/** How many bytes of each data log the list reads on the device for its header kind (rule 1 above). */
export const DATA_LOG_HEADER_BYTES = 1024;

/**
 * The device shell command that lists every data log under /sdcard/ with its time (s), size, and header: per file one
 * `stat` line ("<mtime s> <bytes> <path>", or "? ? <path>" when the device has no stat; then the folder is listed with
 * ls) and one header line ("h <first DATA_LOG_HEADER_BYTES as hex> <path>", the hex empty when od cannot read it).
 * Read-only; a constant string, nothing from the user goes in it.
 */
export const DATA_LOG_FIND_CMD =
  `find /sdcard/ -maxdepth ${DATA_LOG_DEPTH} -type f -iname '*.wpilog' 2>/dev/null | ` +
  `while IFS= read -r f; do stat -c '%Y %s %n' "$f" 2>/dev/null || echo "? ? $f"; ` +
  `echo "h $(od -A n -t x1 -v -N ${DATA_LOG_HEADER_BYTES} "$f" 2>/dev/null | tr -dc 0-9a-f) $f"; done`;

export type DataLogPhase = 'auto' | 'teleop';
/** A data log's kind from its WPILOG header (rule 1 above). */
export type DataLogKind = 'auto' | 'teleop' | 'pit' | 'tuning';
const KINDS: readonly DataLogKind[] = ['auto', 'teleop', 'pit', 'tuning'];

/** A listed data log, with its header kind when the list read one (null or missing: no kind, rule 2 above). */
export interface DataLogFile extends AdbFile {
  logKind?: DataLogKind | null;
}

/** true for a .wpilog file name or path (any case). */
export function isDataLogName(name: string): boolean {
  return /\.wpilog$/i.test(name);
}

/** The file name of a device path. */
function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** The folder of a device path, with its trailing slash. */
function folderOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/') + 1);
}

/** The name without its folder and its .wpilog ending, for the recording's name. */
export function dataLogBase(name: string): string {
  return fileName(name.replace(/\\/g, '/')).replace(/\.wpilog$/i, '');
}

/** A data log's phase from its name (rule 2 above), or null. */
export function dataLogPhase(name: string): DataLogPhase | null {
  const base = dataLogBase(name);
  const auto = /auto/i.test(base);
  const teleop = /tele[-_ ]?op/i.test(base);
  return auto === teleop ? null : auto ? 'auto' : 'teleop';
}

/** A kind value as written (any case, spaces around it ignored), or null when it is not one of the four. */
function kindOf(v: unknown): DataLogKind | null {
  if (typeof v !== 'string') return null;
  const k = v.trim().toLowerCase();
  return (KINDS as readonly string[]).includes(k) ? (k as DataLogKind) : null;
}

/**
 * The kind a WPILOG extra header names (rule 1 above): its "kind" field when the header is a JSON object, else a
 * kind=value pair (pairs split by commas, semicolons, ampersands, or white space). null when it names none of the four.
 */
export function dataLogKind(extraHeader: string): DataLogKind | null {
  const text = extraHeader.trim();
  if (!text) return null;
  const json = parseWpilogMetadata(text);
  if (json) {
    const key = Object.keys(json).find((k) => k.trim().toLowerCase() === 'kind');
    return key === undefined ? null : kindOf(json[key]);
  }
  if (/^[[{"]/.test(text)) return null; // JSON that is not an object, or cut off: no pairs to read
  const m = /(?:^|[\s,;&])kind\s*=\s*["']?([^\s,;&"']*)/i.exec(text);
  return m ? kindOf(m[1]) : null;
}

/**
 * The extra header string of a WPILOG file's first bytes, or null when they are not WPILOG version 1.0 or end before
 * the extra header does (the list reads DATA_LOG_HEADER_BYTES; a longer header names no kind).
 */
export function wpilogExtraHeader(b: Uint8Array): string | null {
  if (b.length < 12) return null;
  for (let i = 0; i < 6; i++) if (b[i] !== 'WPILOG'.charCodeAt(i)) return null;
  if ((b[6] | (b[7] << 8)) !== WPILOG_VERSION) return null;
  const len = (b[8] | (b[9] << 8) | (b[10] << 16) | (b[11] << 24)) >>> 0;
  if (12 + len > b.length) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(12, 12 + len));
  } catch {
    return null;
  }
}

/** The kind in a data log's header, given as the hex of its first bytes (DATA_LOG_FIND_CMD's "h" lines), or null. */
export function dataLogKindFromHex(hex: string): DataLogKind | null {
  if (!hex || hex.length % 2 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const b = new Uint8Array(hex.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const extra = wpilogExtraHeader(b);
  return extra == null ? null : dataLogKind(extra);
}

/**
 * The DATA_LOG_FIND_CMD output read: `files`, the data logs `stat` described (time to the second), `dirs`, the
 * folders of the ones it could not (to list with adb.listFiles), and `kinds`, the header kind of each data log whose
 * header names one (withLogKinds puts them on the files). Paths Kinetic would not pull are left out.
 */
export function parseDataLogFind(text: string): { files: AdbFile[]; dirs: string[]; kinds: Map<string, DataLogKind> } {
  const files: AdbFile[] = [];
  const dirs: string[] = [];
  const kinds = new Map<string, DataLogKind>();
  const seen = new Set<string>();
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r+$/, '');
    const h = /^h ([0-9a-f]*) (\/sdcard\/.+)$/i.exec(line);
    if (h) {
      const kind = dataLogKindFromHex(h[1]);
      const path = h[2].replace(/\/{2,}/g, '/');
      if (kind && isDataLogName(path) && isDevicePullPath(path) && !kinds.has(path)) kinds.set(path, kind);
      continue;
    }
    const m = /^(\d+|\?) (\d+|\?) (\/sdcard\/.+)$/.exec(line);
    if (!m) continue;
    // Some toybox builds print "/sdcard//FIRST/..." for a start folder given with its slash.
    const path = m[3].replace(/\/{2,}/g, '/');
    if (!isDataLogName(path) || !isDevicePullPath(path) || seen.has(path)) continue;
    seen.add(path);
    if (m[1] === '?' || m[2] === '?') {
      const dir = folderOf(path);
      if (isDeviceLogDir(dir) && !dirs.includes(dir)) dirs.push(dir);
      continue;
    }
    const size = Number(m[2]);
    const sec = Number(m[1]);
    if (!Number.isSafeInteger(size) || !Number.isSafeInteger(sec)) continue;
    files.push({ path, name: fileName(path), size, modified: sec * 1000 });
  }
  return { files, dirs, kinds };
}

/** The files with their header kinds from parseDataLogFind (null: the header named none or was not read). */
export function withLogKinds(files: readonly AdbFile[], kinds: ReadonlyMap<string, DataLogKind>): DataLogFile[] {
  return files.map((f) => ({ ...f, logKind: kinds.get(f.path) ?? null }));
}

/** How far apart (ms) the last writes of a no-kind match's AUTO and TELEOP files may be (rule 2 above). */
export function pairWindowMs(teleopS: number): number {
  const t = Number.isFinite(teleopS) && teleopS > 0 ? teleopS : 120;
  return (t + MAX_TRANSITION_S + PAIR_SLACK_S) * 1000;
}

/** One row of the data log list: a file alone, or a match's AUTO and TELEOP files. */
export type DataLogRow =
  | { kind: 'single'; file: DataLogFile; phase: DataLogPhase | null }
  | { kind: 'match'; auto: DataLogFile; teleop: DataLogFile };

/** A file's phase: its header kind's when it has one (pit and tuning: none), else its name's (rule 2 above). */
export function filePhase(f: DataLogFile): DataLogPhase | null {
  if (f.logKind) return f.logKind === 'auto' || f.logKind === 'teleop' ? f.logKind : null;
  return dataLogPhase(f.name);
}

/**
 * How long after the AUTO file starts the TELEOP file starts (ms, rule 1 above): each start is its last write minus
 * the season's length of its phase (the list reads only the headers, so a file's own length is not known).
 */
export function kindStartGapMs(auto: AdbFile, teleop: AdbFile, teleopS: number, autoS: number): number {
  const t = Number.isFinite(teleopS) && teleopS > 0 ? teleopS : 120;
  const a = Number.isFinite(autoS) && autoS > 0 ? autoS : 30;
  return teleop.modified - t * 1000 - (auto.modified - a * 1000);
}

/** The row's time: a pair's is its TELEOP file's. */
export function rowTime(r: DataLogRow): number {
  return r.kind === 'match' ? r.teleop.modified : r.file.modified;
}

/** The data logs as rows (pairs per the rules above), newest first; each path once. `autoS`: the season's AUTO length. */
export function dataLogRows(files: readonly DataLogFile[], teleopS: number, autoS = 30): DataLogRow[] {
  const byPath = new Map<string, DataLogFile>();
  for (const f of files) if (isDataLogName(f.path) && !byPath.has(f.path)) byPath.set(f.path, f);
  const folders = new Map<string, DataLogFile[]>();
  for (const f of byPath.values()) {
    const dir = folderOf(f.path);
    let list = folders.get(dir);
    if (!list) folders.set(dir, (list = []));
    list.push(f);
  }
  const window = pairWindowMs(teleopS);
  const limit = KIND_PAIR_LIMIT_S * 1000;
  const rows: DataLogRow[] = [];
  for (const list of folders.values()) {
    list.sort((a, b) => a.modified - b.modified || a.name.localeCompare(b.name));
    const paired = new Set<number>();
    const pair = (i: number, j: number) => {
      paired.add(i).add(j);
      rows.push({ kind: 'match', auto: list[i], teleop: list[j] });
    };
    // Rule 1: header kinds. Each AUTO file takes the last TELEOP file before the next AUTO file within the limit.
    for (let i = 0; i < list.length; i++) {
      if (list[i].logKind !== 'auto') continue;
      let pick = -1;
      for (let j = i + 1; j < list.length && list[j].logKind !== 'auto'; j++) {
        const t = list[j];
        if (t.logKind !== 'teleop' || t.modified <= list[i].modified) continue;
        if (kindStartGapMs(list[i], t, teleopS, autoS) <= limit) pick = j;
      }
      if (pick >= 0) pair(i, pick);
    }
    // Rule 2: no kind on either file. A TELEOP file and the AUTO file just before it, by name and time.
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1];
      const t = list[i];
      if (a.logKind || t.logKind || paired.has(i - 1) || dataLogPhase(a.name) !== 'auto' || dataLogPhase(t.name) !== 'teleop') continue;
      const dt = t.modified - a.modified;
      if (dt <= 0 || dt > window) continue;
      pair(i - 1, i);
    }
    list.forEach((f, i) => {
      if (!paired.has(i)) rows.push({ kind: 'single', file: f, phase: filePhase(f) });
    });
  }
  const nameOf = (r: DataLogRow) => (r.kind === 'match' ? r.teleop.path : r.file.path);
  return rows.sort((a, b) => rowTime(b) - rowTime(a) || nameOf(a).localeCompare(nameOf(b)));
}

/** true when the file is larger than Kinetic opens. */
export function tooLargeToOpen(f: { size: number }): boolean {
  return f.size > DATA_LOG_MAX_BYTES;
}

// ------------------------------------------------------------------------------------------------ recordings

const FLAVOR: Record<DataLogPhase, OpModeInfo['flavor']> = { auto: 'AUTONOMOUS', teleop: 'TELEOP' };

function hasOpModeRuns(entries: readonly ReplayEntry[]): boolean {
  return entries.some((e) => e.m.t === 'opmodeState');
}

function shiftEntry(e: ReplayEntry, dt: number): ReplayEntry {
  if (!dt) return e;
  // A message's own time (values, OpMode state, log lines) moves with it.
  const ts = (e.m as { ts?: unknown }).ts;
  const m = typeof ts === 'number' ? ({ ...e.m, ts: ts + dt } as ServerMsg) : e.m;
  return { lt: e.lt + dt, m };
}

function state(name: string | null, run: 'RUNNING' | 'STOPPED', lt: number): ReplayEntry {
  return { lt, m: { t: 'opmodeState', name, state: run, ts: lt } };
}

/** The entries without their `topics` messages, and those topics (first of each name wins). */
function splitTopics(entries: readonly ReplayEntry[]): { rest: ReplayEntry[]; topics: TopicInfo[] } {
  const rest: ReplayEntry[] = [];
  const topics: TopicInfo[] = [];
  for (const e of entries) {
    if (e.m.t === 'topics') topics.push(...e.m.topics);
    else rest.push(e);
  }
  return { rest, topics };
}

function unionTopics(lists: readonly TopicInfo[][]): TopicInfo[] {
  const out = new Map<string, TopicInfo>();
  for (const list of lists) for (const t of list) if (!out.has(t.name)) out.set(t.name, t);
  return [...out.values()];
}

function finish(name: string, entries: ReplayEntry[], marks: RecordingMark[], base: ParsedRecording, wpilog?: WpilogImportInfo): ParsedRecording {
  const t0 = entries.length ? entries[0].lt : 0;
  const durationMs = entries.length ? entries[entries.length - 1].lt - t0 : 0;
  const timed = marks.map((m) => ({ ...m, t: (m.lt - t0) / 1000 })).sort((a, b) => a.t - b.t);
  return { ...base, name, entries, marks: timed, durationMs, ...(wpilog ? { wpilog } : {}) };
}

/**
 * One data log with its OpMode run (named after the file, flavor from its phase) from its first to its last message,
 * so a file without OpMode runs of its own gets an AUTO or TELEOP band. Unchanged when it has runs or no phase.
 */
export function withOpModeRun(rec: ParsedRecording, phase: DataLogPhase | null): ParsedRecording {
  if (!phase || !rec.entries.length || hasOpModeRuns(rec.entries)) return rec;
  const name = dataLogBase(rec.name);
  const { rest, topics } = splitTopics(rec.entries);
  const t0 = rec.entries[0].lt;
  const end = rec.entries[rec.entries.length - 1].lt;
  const head: ReplayEntry[] = topics.length ? [{ lt: t0, m: { t: 'topics', topics } }] : [];
  head.push({ lt: t0, m: { t: 'opmodes', list: [{ name, group: '', flavor: FLAVOR[phase] }] } }, state(name, 'RUNNING', t0));
  return finish(rec.name, [...head, ...rest, state(null, 'STOPPED', end)], rec.marks, rec, rec.wpilog);
}

/** The gap (ms) drawn between a match's AUTO and TELEOP parts (rule 3 above). */
export function transitionGapMs(autoModified: number, teleopModified: number, teleopDurationMs: number): number {
  const gap = teleopModified - teleopDurationMs - autoModified;
  return Number.isFinite(gap) ? Math.min(MAX_TRANSITION_S * 1000, Math.max(0, gap)) : 0;
}

function mergeInfo(a?: WpilogImportInfo, b?: WpilogImportInfo): WpilogImportInfo | undefined {
  if (!a || !b) return a ?? b;
  const skipped = [...a.skipped];
  for (const s of b.skipped) if (!skipped.some((x) => x.name === s.name)) skipped.push(s);
  return {
    extraHeader: a.extraHeader || b.extraHeader,
    kept: [...new Set([...a.kept, ...b.kept])],
    skipped,
    skippedRecords: a.skippedRecords + b.skippedRecords,
    truncated: a.truncated || b.truncated,
  };
}

/** The name of a match recording: both files' names. */
export function matchName(autoName: string, teleopName: string): string {
  return `${dataLogBase(autoName)} + ${dataLogBase(teleopName)}`;
}

/**
 * A match's AUTO and TELEOP recordings as one: one topics message with every topic of both, then AUTO, the gap
 * (transitionGapMs from the files' times), and TELEOP moved to follow it. Each part without OpMode runs gets its run
 * (withOpModeRun), so the replay bar has both bands and its phase jumps.
 */
export function mergeMatch(
  auto: ParsedRecording,
  teleop: ParsedRecording,
  times: { autoModified: number; teleopModified: number },
): ParsedRecording {
  const a = withOpModeRun(auto, 'auto');
  const t = withOpModeRun(teleop, 'teleop');
  if (!a.entries.length) return t;
  if (!t.entries.length) return a;
  const pa = splitTopics(a.entries);
  const pt = splitTopics(t.entries);
  const aEnd = a.entries[a.entries.length - 1].lt;
  const tStart = t.entries[0].lt;
  const dt = aEnd + transitionGapMs(times.autoModified, times.teleopModified, t.durationMs) - tStart;
  const opModes = new Map<string, OpModeInfo>();
  const rest: ReplayEntry[] = [];
  // One opmodes list for both parts, so TELEOP's does not hide AUTO's flavor from the phase bands.
  for (const e of [...pa.rest, ...pt.rest.map((x) => shiftEntry(x, dt))]) {
    if (e.m.t === 'opmodes') for (const o of e.m.list) opModes.set(o.name, o);
    else rest.push(e);
  }
  const t0 = a.entries[0].lt;
  const head: ReplayEntry[] = [];
  const topics = unionTopics([pa.topics, pt.topics]);
  if (topics.length) head.push({ lt: t0, m: { t: 'topics', topics } });
  if (opModes.size) head.push({ lt: t0, m: { t: 'opmodes', list: [...opModes.values()] } });
  const marks = [...a.marks, ...t.marks.map((m) => ({ ...m, lt: m.lt + dt }))];
  const base: ParsedRecording = { ...a, appSeries: [], badLines: a.badLines + t.badLines };
  return finish(matchName(auto.name, teleop.name), [...head, ...rest], marks, base, mergeInfo(a.wpilog, t.wpilog));
}
