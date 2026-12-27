// Reading the robot controller log (robotControllerLog.txt, a match log, or the simulator's log): each line's level, tag,
// and time; OpMode runs; search hits; and the severity, time-window, and run filters of the Robot log tab.
// Pure and node-importable (node --test): no React, no store, runtime imports with the .ts suffix.
//
// Line forms read (a line in none of them continues the line above it and takes its level and time):
//   logcat threadtime  "11-30 05:42:01.123  1234  1256 I Kinetic : [opmode] TeleOp: INIT"   (what RobotLog writes)
//                      an optional year ("2024-11-30 ...") and an optional uid column are accepted too
//   logcat time        "11-30 05:42:01.123 I/Kinetic( 1234): message"
//   simulator          "11-30 05:42:01.123 I/opmode: TeleOp: INIT"                            (KineticSim's log sink)
//   logcat brief       "I/Kinetic( 1234): message"                                            (no time)
import { isIdleOpMode } from '../../robot/opMode.ts';

export type Severity = 'error' | 'warn' | 'info' | 'debug';
/** The severity filter's order (and the chips' order). */
export const SEVERITIES: readonly Severity[] = ['error', 'warn', 'info', 'debug'];
/** Debug (and verbose) lines are hidden by default, as in REV's Log Viewer. */
export const DEFAULT_SEVERITIES: readonly Severity[] = ['error', 'warn', 'info'];

export interface RobotLogLine {
  /** 1-based line number in the text that was loaded. */
  no: number;
  text: string;
  /** The logcat level letter (V, D, I, W, E, F, A); '' for a line without a prefix. */
  letter: string;
  /** CSS class of the level: 'e' (error, fatal), 'w', 'd', 'v', or '' (info, or no prefix and nothing above it). */
  lvl: string;
  /** The filter group; a line without a prefix has the severity of the line above it (a stack trace stays with its error). */
  severity: Severity;
  /** The logcat tag, trimmed; null for a line without a prefix. */
  tag: string | null;
  /** The text after the tag (the whole line when it has no prefix). */
  msg: string;
  /**
   * The line's time as milliseconds on a made-up calendar (logcat stamps have no year): year 2000, plus one year each
   * time the stamps wrap from December to January. Always increasing across midnight and new year. A line without a
   * stamp has the time of the line above it; null before the first stamped line.
   */
  ms: number | null;
  /** The line has its own time stamp. */
  stamped: boolean;
}

// ------------------------------------------------------------------------------------------------ one line

// MM-dd HH:mm:ss(.SSS), optionally preceded by a 4-digit year.
const STAMP = String.raw`^(?:(\d{4})-)?(\d\d)-(\d\d)\s+(\d\d):(\d\d):(\d\d)(?:\.(\d{1,6}))?\s+`;
// threadtime: [uid] pid tid L Tag: msg  (the tag is padded with spaces before the colon)
const THREADTIME_RE = new RegExp(STAMP + String.raw`(?:[\w.]+\s+)?\d+\s+\d+\s+([VDIWEFA])\s+([^:]*?)\s*:(?:\s(.*))?$`);
// time and simulator forms: L/Tag(pid): msg  or  L/Tag: msg
const SLASH_TAG = String.raw`([VDIWEFA])\/([^:(]*?)\s*(?:\(\s*\d+\))?\s*:(?:\s?(.*))?$`;
const STAMPED_SLASH_RE = new RegExp(STAMP + SLASH_TAG);
// brief, no stamp: the tag has no spaces, so a continuation line such as "I/O error: ..." is not taken for one
const BRIEF_RE = /^([VDIWEFA])\/([^\s:(]+)\s*(?:\(\s*\d+\))?\s*:(?:\s?(.*))?$/;

export interface ParsedPrefix {
  letter: string;
  tag: string;
  msg: string;
  /** Stamp fields when the line has one. */
  stamp: { year: number | null; month: number; day: number; timeMs: number } | null;
}

/** The prefix of one log line, or null when the line has none (a continuation, or a format Kinetic does not know). */
export function parsePrefix(line: string): ParsedPrefix | null {
  const m = THREADTIME_RE.exec(line) || STAMPED_SLASH_RE.exec(line);
  if (m) {
    const frac = m[7] ? Number((m[7] + '000').slice(0, 3)) : 0;
    return {
      letter: m[8],
      tag: m[9].trim(),
      msg: m[10] ?? '',
      stamp: {
        year: m[1] ? Number(m[1]) : null,
        month: Number(m[2]),
        day: Number(m[3]),
        timeMs: ((Number(m[4]) * 60 + Number(m[5])) * 60 + Number(m[6])) * 1000 + frac,
      },
    };
  }
  const b = BRIEF_RE.exec(line);
  if (b) return { letter: b[1], tag: b[2].trim(), msg: b[3] ?? '', stamp: null };
  return null;
}

function letterClass(letter: string): string {
  return letter === 'E' || letter === 'F' || letter === 'A' ? 'e' : letter === 'W' ? 'w' : letter === 'D' ? 'd' : letter === 'V' ? 'v' : '';
}

function letterSeverity(letter: string): Severity {
  return letter === 'E' || letter === 'F' || letter === 'A' ? 'error' : letter === 'W' ? 'warn' : letter === 'D' || letter === 'V' ? 'debug' : 'info';
}

/** CSS class of one line's level ('e', 'w', 'd', 'v', or ''), from its own prefix only. */
export function lineLevel(line: string): string {
  const p = parsePrefix(line);
  return p ? letterClass(p.letter) : '';
}

// ------------------------------------------------------------------------------------------------ the whole text

const DAY_MS = 86_400_000;
const HALF_YEAR_MS = 182 * DAY_MS;
const BASE_YEAR = 2000; // a leap year, so a 02-29 stamp is a real date

function calendarMs(year: number, month: number, day: number, timeMs: number): number {
  return Date.UTC(year, month - 1, day) + timeMs;
}

/** Splits a log into lines and reads each one (see RobotLogLine). A final empty line is dropped. */
export function parseRobotLog(text: string): RobotLogLine[] {
  const raw = text.split(/\r?\n/);
  if (raw.length && raw[raw.length - 1] === '') raw.pop();
  const out: RobotLogLine[] = new Array(raw.length);
  let lastMs: number | null = null;
  let lastLetter = '';
  let yearOffset = 0;
  let prevInYear: number | null = null;
  for (let i = 0; i < raw.length; i++) {
    const text = raw[i];
    const p = parsePrefix(text);
    if (!p) {
      out[i] = {
        no: i + 1,
        text,
        letter: '',
        lvl: letterClass(lastLetter),
        severity: letterSeverity(lastLetter),
        tag: null,
        msg: text,
        ms: lastMs,
        stamped: false,
      };
      continue;
    }
    let ms: number | null = lastMs;
    if (p.stamp) {
      const s = p.stamp;
      if (s.year != null) ms = calendarMs(s.year, s.month, s.day, s.timeMs);
      else {
        const inYear = calendarMs(BASE_YEAR, s.month, s.day, s.timeMs);
        // A stamp more than half a year before the previous one: the log crossed New Year's Eve.
        if (prevInYear != null && prevInYear - inYear > HALF_YEAR_MS) yearOffset++;
        prevInYear = inYear;
        ms = calendarMs(BASE_YEAR + yearOffset, s.month, s.day, s.timeMs);
      }
    }
    lastMs = ms;
    lastLetter = p.letter;
    out[i] = {
      no: i + 1,
      text,
      letter: p.letter,
      lvl: letterClass(p.letter),
      severity: letterSeverity(p.letter),
      tag: p.tag,
      msg: p.msg,
      ms,
      stamped: p.stamp != null,
    };
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ times

function pad(n: number, w = 2): string {
  return String(n).padStart(w, '0');
}

/** "MM-DD HH:MM:SS.mmm" (the logcat form) of a line time; '' for null. */
export function formatStamp(ms: number | null, withMs = true): string {
  if (ms == null) return '';
  const d = new Date(ms);
  const base = `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  return withMs ? `${base}.${pad(d.getUTCMilliseconds(), 3)}` : base;
}

/** "HH:MM:SS" of a line time; '' for null. */
export function formatClock(ms: number | null): string {
  return ms == null ? '' : formatStamp(ms, false).slice(6);
}

export interface StampInput {
  month: number | null;
  day: number | null;
  /** Milliseconds since midnight. */
  timeMs: number;
  /** The precision typed: 60 000 for HH:MM, 1 000 for HH:MM:SS, 100, 10, or 1 for fractions. */
  spanMs: number;
}

/**
 * Reads a time typed in the time-window fields: "MM-DD HH:MM[:SS[.mmm]]" (the logcat form) or "HH:MM[:SS[.mmm]]".
 * Returns null for an empty field and 'invalid' for anything else.
 */
export function parseStampInput(s: string): StampInput | null | 'invalid' {
  const t = s.trim();
  if (!t) return null;
  const m = /^(?:(\d{1,2})-(\d{1,2})\s+)?(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(t);
  if (!m) return 'invalid';
  const month = m[1] ? Number(m[1]) : null;
  const day = m[2] ? Number(m[2]) : null;
  const h = Number(m[3]);
  const min = Number(m[4]);
  const sec = m[5] ? Number(m[5]) : 0;
  if (h > 23 || min > 59 || sec > 59) return 'invalid';
  if (month != null && (month < 1 || month > 12 || day == null || day < 1 || day > 31)) return 'invalid';
  const frac = m[6] ?? '';
  const fracMs = frac ? Number((frac + '00').slice(0, 3)) : 0;
  const spanMs = !m[5] ? 60_000 : !frac ? 1000 : 10 ** (3 - frac.length);
  return { month, day, timeMs: ((h * 60 + min) * 60 + sec) * 1000 + fracMs, spanMs };
}

function firstStamped(lines: readonly RobotLogLine[]): number | null {
  for (const l of lines) if (l.ms != null) return l.ms;
  return null;
}
function lastStamped(lines: readonly RobotLogLine[]): number | null {
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].ms != null) return lines[i].ms;
  return null;
}
function dayStart(ms: number): number {
  return ms - (((ms % DAY_MS) + DAY_MS) % DAY_MS);
}

/** A dated input on the log's calendar: the year of the log's first or last line, whichever puts it inside the log. */
function datedMs(inp: StampInput, first: number, last: number): number {
  const y0 = new Date(first).getUTCFullYear();
  const y1 = new Date(last).getUTCFullYear();
  const candidates = y0 === y1 ? [y0] : [y0, y1];
  let best = calendarMs(candidates[0], inp.month!, inp.day!, inp.timeMs);
  for (const y of candidates) {
    const v = calendarMs(y, inp.month!, inp.day!, inp.timeMs);
    if (v >= dayStart(first) && v < dayStart(last) + DAY_MS) return v;
    if (Math.abs(v - first) < Math.abs(best - first)) best = v;
  }
  return best;
}

export interface TimeWindow {
  /** Inclusive bounds in line time (RobotLogLine.ms); null = open. */
  from: number | null;
  to: number | null;
  /** Which field could not be read. */
  invalid: ('from' | 'to')[];
}

/**
 * The time window typed in the From and To fields, on the log's own calendar. A time without a date is on the day of
 * the log's first line (From) or of From (To; the next day when To is earlier, so 23:50 to 00:10 crosses midnight);
 * with no From, To is on the day of the log's last line. To includes its whole minute or second ("05:43" ends at
 * 05:43:59.999).
 */
export function resolveTimeWindow(lines: readonly RobotLogLine[], fromText: string, toText: string): TimeWindow {
  const f = parseStampInput(fromText);
  const t = parseStampInput(toText);
  const invalid: ('from' | 'to')[] = [];
  if (f === 'invalid') invalid.push('from');
  if (t === 'invalid') invalid.push('to');
  const first = firstStamped(lines);
  const last = lastStamped(lines);
  if (first == null || last == null) return { from: null, to: null, invalid };
  let from: number | null = null;
  let to: number | null = null;
  if (f && f !== 'invalid') {
    from = f.month != null ? datedMs(f, first, last) : dayStart(first) + f.timeMs;
  }
  if (t && t !== 'invalid') {
    if (t.month != null) to = datedMs(t, first, last);
    else if (from != null) {
      to = dayStart(from) + t.timeMs;
      if (to < from) to += DAY_MS;
    } else to = dayStart(last) + t.timeMs;
    to += t.spanMs - 1;
  }
  return { from, to, invalid };
}

/**
 * The line whose time is nearest a robot wall-clock time (a recording's `hello.robot.wallMs` mapping), read in the
 * laptop's time zone (logcat stamps are the robot's local time; keep both clocks right). Matches month, day, and time
 * only (stamps have no year). Null when no line has a time.
 */
export function nearestLineAt(lines: readonly RobotLogLine[], wallMs: number): { index: number; deltaMs: number } | null {
  const d = new Date(wallMs);
  const target = calendarMs(BASE_YEAR, d.getMonth() + 1, d.getDate(), ((d.getHours() * 60 + d.getMinutes()) * 60 + d.getSeconds()) * 1000 + d.getMilliseconds());
  const yearLen = 365.25 * DAY_MS;
  let best: { index: number; deltaMs: number } | null = null;
  let bestAbs = Infinity;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.stamped || l.ms == null) continue;
    const ld = new Date(l.ms);
    const inYear = calendarMs(BASE_YEAR, ld.getUTCMonth() + 1, ld.getUTCDate(), l.ms - dayStart(l.ms));
    let delta = inYear - target;
    if (delta > yearLen / 2) delta -= yearLen;
    else if (delta < -yearLen / 2) delta += yearLen;
    const abs = Math.abs(delta);
    // Strictly nearer only: the first line of a burst with the same stamp wins.
    if (abs < bestAbs) {
      bestAbs = abs;
      best = { index: i, deltaMs: delta };
    }
  }
  return best;
}

/**
 * The robot's wall clock (ms) at local time `lt` of a recording, from the newest hello with `robot.wallMs` or `clock`
 * message (the robot's clock was set) at or before `lt` (the first one when `lt` is earlier): its `wallMs` plus the time
 * since. Null when no message carries `wallMs`
 * (a recording from an older robot library): "Show in robot log" is then hidden.
 */
export function robotWallAt(entries: readonly { lt: number; m: unknown }[], lt: number): number | null {
  let first: { lt: number; wall: number } | null = null;
  let before: { lt: number; wall: number } | null = null;
  for (const e of entries) {
    const m = e.m as { t?: unknown; wallMs?: unknown; robot?: { wallMs?: unknown } } | null;
    if (!m || (m.t !== 'hello' && m.t !== 'clock')) continue;
    const wall = m.t === 'clock' ? m.wallMs : m.robot?.wallMs;
    if (typeof wall !== 'number' || !Number.isFinite(wall)) continue;
    if (!first || e.lt < first.lt) first = { lt: e.lt, wall };
    if (e.lt <= lt && (!before || e.lt >= before.lt)) before = { lt: e.lt, wall };
  }
  const pick = before ?? first;
  return pick ? pick.wall + (lt - pick.lt) : null;
}

// ------------------------------------------------------------------------------------------------ OpMode runs

export type RunState = 'INIT' | 'RUNNING' | 'STOPPED';
export type RunForm = 'kinetic' | 'sim' | 'sdk';

/** The tag Kinetic's LogSink writes RobotLog lines with (KineticHooks.TAG). */
export const KINETIC_TAG = 'Kinetic';

const STATE_RE = /^(.+): (INIT|RUNNING|STOPPED)\s*$/;
/**
 * Fallback for logs without Kinetic's lines (UNVERIFIED against a real SDK log): the SDK's OpMode manager banner,
 * "******** START - OPMODE /TeleOp/ ********" and "... STOP - OPMODE /TeleOp/ ...". START is read as INIT.
 * Used only when the log has no Kinetic or simulator run line at all.
 */
export const SDK_RUN_RE = /\b(START|STOP)\s+-\s+OPMODE\s+\/?(.+?)\/?\s*\**\s*$/;

/** The OpMode state change a line announces, if any. The name runs up to the last ": ", so names with a colon parse. */
export function runMarker(line: RobotLogLine, allowSdk = false): { name: string; state: RunState; form: RunForm } | null {
  if (line.tag === KINETIC_TAG && line.msg.startsWith('[opmode] ')) {
    const m = STATE_RE.exec(line.msg.slice(9));
    if (m) return { name: m[1].trim(), state: m[2] as RunState, form: 'kinetic' };
  } else if (line.tag === 'opmode') {
    const m = STATE_RE.exec(line.msg);
    if (m) return { name: m[1].trim(), state: m[2] as RunState, form: 'sim' };
  } else if (allowSdk) {
    const m = SDK_RUN_RE.exec(line.msg);
    if (m) return { name: m[2].trim(), state: m[1] === 'START' ? 'INIT' : 'STOPPED', form: 'sdk' };
  }
  return null;
}

export interface LogRun {
  name: string;
  /** Line indexes (into the parsed lines), inclusive. */
  start: number;
  end: number;
  /** Indexes of the state lines, null when the log does not have it (a cut log, or a run still going). */
  init: number | null;
  running: number | null;
  stopped: number | null;
  startMs: number | null;
  endMs: number | null;
  form: RunForm;
}

/**
 * The OpMode runs of a log: a run starts at INIT (or at RUNNING without an INIT) and ends at its STOPPED line, at the
 * line before the next run's start, or at the end of the log. The SDK's idle OpMode ("$Stop$Robot$") is not a run.
 */
export function splitRuns(lines: readonly RobotLogLine[]): LogRun[] {
  const markers: { i: number; name: string; state: RunState; form: RunForm }[] = [];
  const collect = (allowSdk: boolean) => {
    for (let i = 0; i < lines.length; i++) {
      const m = runMarker(lines[i], allowSdk);
      if (m) markers.push({ i, ...m });
    }
  };
  collect(false);
  if (!markers.length) collect(true);
  const runs: LogRun[] = [];
  let open: LogRun | null = null;
  const close = (end: number) => {
    if (!open) return;
    open.end = Math.max(open.start, end);
    open.endMs = lines[open.end]?.ms ?? null;
    runs.push(open);
    open = null;
  };
  const begin = (i: number, name: string, form: RunForm): LogRun => ({
    name,
    start: i,
    end: i,
    init: null,
    running: null,
    stopped: null,
    startMs: lines[i].ms,
    endMs: null,
    form,
  });
  for (const { i, name, state, form } of markers) {
    if (isIdleOpMode(name)) continue;
    const cur = open as LogRun | null;
    if (state === 'INIT') {
      close(i - 1);
      open = begin(i, name, form);
      open.init = i;
    } else if (state === 'RUNNING') {
      if (cur && cur.name === name && cur.running == null) cur.running = i;
      else {
        close(i - 1);
        open = begin(i, name, form);
        open.running = i;
      }
    } else if (cur && cur.name === name) {
      cur.stopped = i;
      close(i);
    }
  }
  close(lines.length - 1);
  return runs;
}

/** A stable key for a run, so a refresh keeps the chosen run when it is still in the log. */
export function runKey(r: LogRun): string {
  return `${r.name}@${r.startMs ?? `#${r.start}`}`;
}

/** "TeleOp · 05:42:01 · 2:03" ("not stopped" when the log has no STOPPED line for it). */
export function runLabel(r: LogRun): string {
  const parts = [r.name];
  if (r.startMs != null) parts.push(formatClock(r.startMs));
  if (r.stopped == null) parts.push('not stopped');
  else if (r.startMs != null && r.endMs != null) {
    const s = Math.max(0, Math.round((r.endMs - r.startMs) / 1000));
    parts.push(`${Math.floor(s / 60)}:${pad(s % 60)}`);
  }
  return parts.join(' · ');
}

// ------------------------------------------------------------------------------------------------ filters and search

export interface LogFilter {
  severities: ReadonlySet<Severity>;
  /** Inclusive time bounds in line time; null = open. Lines with no time yet are hidden while a bound is set. */
  from?: number | null;
  to?: number | null;
  /** Only this run's lines. */
  run?: LogRun | null;
}

/** Lines the run and time window keep, before the severity filter (the chips count these). */
export function scopeLines(lines: readonly RobotLogLine[], f: Omit<LogFilter, 'severities'>): RobotLogLine[] {
  const from = f.from ?? null;
  const to = f.to ?? null;
  const a = f.run ? f.run.start : 0;
  const b = f.run ? f.run.end + 1 : lines.length;
  const out: RobotLogLine[] = [];
  for (let i = a; i < b && i < lines.length; i++) {
    const l = lines[i];
    if (from != null || to != null) {
      if (l.ms == null) continue;
      if (from != null && l.ms < from) continue;
      if (to != null && l.ms > to) continue;
    }
    out.push(l);
  }
  return out;
}

/** Lines that pass every filter. */
export function filterLines(lines: readonly RobotLogLine[], f: LogFilter): RobotLogLine[] {
  return scopeLines(lines, f).filter((l) => f.severities.has(l.severity));
}

/** Count of lines per severity. */
export function severityCounts(lines: readonly RobotLogLine[]): Record<Severity, number> {
  const c: Record<Severity, number> = { error: 0, warn: 0, info: 0, debug: 0 };
  for (const l of lines) c[l.severity]++;
  return c;
}

/** Indexes (into `lines`) of the lines containing `query`, case-insensitively. Empty for an empty query. */
export function findHits(lines: readonly { text: string }[], query: string): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: number[] = [];
  for (let i = 0; i < lines.length; i++) if (lines[i].text.toLowerCase().includes(q)) out.push(i);
  return out;
}

/** The next (dir 1) or previous (dir -1) hit, wrapping around; -1 when there are none. From -1, next is the first. */
export function stepHit(count: number, current: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return dir > 0 ? 0 : count - 1;
  return (current + dir + count) % count;
}

/**
 * The slice of `total` lines to draw when at most `max` fit: the end of the log, or `max` lines around `focus` (a hit or
 * a jump target). Returns [start, end).
 */
export function viewWindow(total: number, focus: number | null, max: number): [number, number] {
  if (total <= max) return [0, total];
  if (focus == null || focus < 0) return [total - max, total];
  const start = Math.min(Math.max(0, focus - Math.floor(max / 2)), total - max);
  return [start, start + max];
}
