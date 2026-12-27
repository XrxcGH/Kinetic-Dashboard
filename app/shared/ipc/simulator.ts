// The shipped simulator (simulator.*), and Run sim: the project's own sim command (simRun.*).

// ---------------------------------------------------------------------------------------------------------------
// The simulator that ships with the app (simulator.*, electron/ipc/simulator.ts): a demo robot on this laptop, for a
// team with no robot at hand.  One at a time; it stops when Kinetic quits.  No call takes an argument, so the page can
// never choose what runs.
// ---------------------------------------------------------------------------------------------------------------

export interface SimulatorStatus {
  state: 'off' | 'starting' | 'running';
  /** The port on this laptop it answers on, while it runs. */
  port: number | null;
  /** Why the last start failed or the last run ended by itself, in plain words. */
  error: { kind: 'noJava' | 'portBusy' | 'failed' | 'stopped'; text: string } | null;
}

// --- g47-play --- (Run sim on the 3D Field page; electron/ipc/simRun.ts builds it, registered in ipc/index.ts)
// The project's sim command (Settings > Project, saved on this laptop per project folder) runs in the project folder as
// an argument list: never a shell string. A Gradle wrapper named first (gradlew, ./gradlew, or gradlew.bat) runs the
// platform's wrapper with the build's JDK; on Windows a .bat or .cmd runs through cmd.exe, so its arguments must be
// plain words (SIM_CMD_ARG_RE). One run at a time; Stop and quitting Kinetic end its whole process tree. When it ends,
// the newest .wpilog that appeared in the named log folder after the start is its "Last sim run".
// api.ts adds the namespace to KineticNativeApi by declaration merging.

/** What the renderer asks to run: the project folder, the command as arguments, and the log folder inside it. */
export interface SimRunStart {
  /** Absolute project folder: the working folder of the run. */
  dir: string;
  /** The command and its arguments, as the user wrote them (parseSimCommand). */
  argv: string[];
  /** Folder of the run's .wpilog files, relative to `dir` ('' = none). */
  logDir?: string;
}

/** A .wpilog the run wrote. */
export interface SimRunLog {
  path: string;
  name: string;
  size: number;
  /** Modification time (ms). */
  modified: number;
}

export interface SimRunStatus {
  /** idle = never ran since Kinetic started; exited = the last run ended (by itself or by Stop). */
  state: 'idle' | 'running' | 'exited';
  dir: string;
  argv: string[];
  /** Wall-clock ms. */
  startedAt: number | null;
  endedAt: number | null;
  /** Exit code once ended (null while running or when it never started). */
  exitCode: number | null;
  /** The run ended because of Stop (or Kinetic quitting). */
  stopped: boolean;
  /** Why the run could not start or failed to run, in plain words. */
  error: string | null;
  /** The run's log (set when it ends and a new .wpilog is in the log folder). */
  lastLog: SimRunLog | null;
}

/** Arguments a cmd.exe run (.bat or .cmd) may take: plain words, paths, and Gradle -P/-D flags, nothing cmd.exe expands. */
export const SIM_CMD_ARG_RE = /^[A-Za-z0-9_:.\-=/@+,\\]+$/;
/** A file older than the run's start by up to this much still counts (file system clock rounding). */
export const SIM_LOG_SLACK_MS = 2000;
/** Lines of output kept for status and errors. */
export const SIM_OUTPUT_LINES = 300;

/**
 * A command line as arguments: split at spaces; "double" or 'single' quotes keep spaces in one argument (backslashes
 * stay as written, for Windows paths). An error for an empty command or an unclosed quote.
 */
export function parseSimCommand(text: string): { argv: string[] } | { error: string } {
  const argv: string[] = [];
  let cur = '';
  let inArg = false;
  let quote: '"' | "'" | null = null;
  for (const ch of text.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      inArg = true;
    } else if (/\s/.test(ch)) {
      if (inArg) argv.push(cur);
      cur = '';
      inArg = false;
    } else {
      cur += ch;
      inArg = true;
    }
  }
  if (quote) return { error: `The command has an unclosed ${quote === '"' ? 'double' : 'single'} quote.` };
  if (inArg) argv.push(cur);
  if (!argv.length || !argv[0]) return { error: 'The command is empty.' };
  if (argv.some((a) => a.includes('\0') || /[\r\n]/.test(a))) return { error: 'The command has a character that is not allowed.' };
  return { argv };
}

/** The arguments as one line for people (an argument with a space is shown in double quotes). */
export function simCommandText(argv: readonly string[]): string {
  return argv.map((a) => (a === '' || /\s/.test(a) ? `"${a}"` : a)).join(' ');
}

/** true when the first argument names the project's Gradle wrapper (gradlew, ./gradlew, .\gradlew, or gradlew.bat). */
export function isGradleWrapperArg(a: string): boolean {
  return /^(\.[\\/])?gradlew(\.bat)?$/i.test(a);
}

/** The log folder as a relative path inside the project ('' for none), or an error for one that leaves the project. */
export function checkSimLogDir(v: unknown): { dir: string } | { error: string } {
  const s = typeof v === 'string' ? v.trim().replace(/\\/g, '/').replace(/\/+$/, '') : '';
  if (!s) return { dir: '' };
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s) || s.split('/').some((p) => p === '..') || s.includes('\0')) {
    return { error: 'The log folder must be a folder inside the project folder, such as build/sim-runs.' };
  }
  return { dir: s };
}

/** The run's log: the newest .wpilog of `files` changed at or after the run started (null when none). */
export function pickSimRunLog<T extends { name: string; modified: number }>(files: readonly T[], startedAt: number): T | null {
  let best: T | null = null;
  for (const f of files) {
    if (!/\.wpilog$/i.test(f.name) || !(f.modified >= startedAt - SIM_LOG_SLACK_MS)) continue;
    if (!best || f.modified > best.modified) best = f;
  }
  return best;
}
