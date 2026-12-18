// simRun.* (G47 Run sim, shared/ipc.ts "g47-play" block): runs the project's sim command for the 3D Field page.
// - The command is an argument list run in the project folder with no shell. A Gradle wrapper named first runs the
//   platform's wrapper (cmd.exe /d /c .\gradlew.bat on Windows, ./gradlew or sh gradlew elsewhere) with the build's JDK
//   as JAVA_HOME, so each -P or -D argument reaches Gradle as written. Any other .bat or .cmd on Windows also goes
//   through cmd.exe, and then every argument must be a plain word (SIM_CMD_ARG_RE), never something cmd.exe expands.
// - One run at a time. Stop, and Kinetic quitting, end the whole process tree (taskkill /T on Windows, the process
//   group elsewhere).
// - The last SIM_OUTPUT_LINES lines of output are kept for the page (status and errors).
// - When the run ends, the newest .wpilog that appeared in the log folder after the start is its "Last sim run".
// - probe() asks localhost for /api/info, so the page can light its Sim chip without a renderer request that fails
//   loudly in the console every few seconds.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { app } from 'electron';
import {
  checkSimLogDir, isGradleWrapperArg, pickSimRunLog, SIM_CMD_ARG_RE, SIM_OUTPUT_LINES, type SimRunLog, type SimRunStart, type SimRunStatus,
} from '../../shared/ipc';
import { DEFAULT_PORT, FALLBACK_PORT } from '../../shared/protocol';
import { detectTools } from './tools';
import { absPath, errText, exists, isDir, isWin, killTree, spawnEnv, type Handler } from './util';

interface Run {
  child: ChildProcess | null;
  pid?: number;
  dir: string;
  argv: string[];
  logDir: string;
  startedAt: number;
  endedAt: number | null;
  exitCode: number | null;
  stopped: boolean;
  error: string | null;
  lastLog: SimRunLog | null;
  tail: string[];
  partial: string;
}

let run: Run | null = null;
let quitHooked = false;

function status(): SimRunStatus {
  if (!run) return { state: 'idle', dir: '', argv: [], startedAt: null, endedAt: null, exitCode: null, stopped: false, error: null, lastLog: null };
  return {
    state: run.endedAt == null ? 'running' : 'exited',
    dir: run.dir,
    argv: [...run.argv],
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    exitCode: run.exitCode,
    stopped: run.stopped,
    error: run.error,
    lastLog: run.lastLog,
  };
}

function push(r: Run, chunk: string, end = false) {
  const parts = (r.partial + chunk).split(/\r\n|\n|\r/);
  r.partial = end ? '' : (parts.pop() ?? '');
  for (const p of parts) if (p || end) r.tail.push(p);
  if (r.tail.length > SIM_OUTPUT_LINES) r.tail.splice(0, r.tail.length - SIM_OUTPUT_LINES);
}

/** How to start the command: the program, its arguments, and whether it is the Gradle wrapper (for JAVA_HOME). */
export function simLaunch(dir: string, argv: readonly string[]): { cmd: string; args: string[]; gradle: boolean } {
  const [first, ...rest] = argv;
  const viaCmd = (script: string) => {
    for (const a of [script, ...rest]) {
      if (!SIM_CMD_ARG_RE.test(a)) throw new Error(`On Windows a .bat or .cmd command takes plain words only. This one cannot be passed safely: ${a}`);
    }
    return { cmd: process.env.ComSpec || 'cmd.exe', args: ['/d', '/c', script, ...rest] };
  };
  if (isGradleWrapperArg(first)) {
    if (isWin) {
      if (!exists(path.join(dir, 'gradlew.bat'))) throw new Error(`No gradlew.bat in ${dir}. Set the project folder to the one that contains gradlew.`);
      // An explicit .\ because cmd.exe may be told not to search the current folder (as build.ts does).
      return { ...viaCmd('.\\gradlew.bat'), gradle: true };
    }
    const wrapper = path.join(dir, 'gradlew');
    if (!exists(wrapper)) throw new Error(`No gradlew in ${dir}. Set the project folder to the one that contains gradlew.`);
    return isRunnable(wrapper) ? { cmd: wrapper, args: rest, gradle: true } : { cmd: '/bin/sh', args: [wrapper, ...rest], gradle: true };
  }
  const isPath = /[\\/]/.test(first) || first.startsWith('.');
  const resolved = isPath ? path.resolve(dir, first) : first;
  if (isPath && !exists(resolved)) throw new Error(`${first} was not found in ${dir}.`);
  if (isWin && /\.(bat|cmd)$/i.test(first)) {
    const rel = path.relative(dir, resolved);
    const inside = isPath && rel && !rel.startsWith('..') && !path.isAbsolute(rel);
    return { ...viaCmd(inside ? `.\\${rel}` : resolved), gradle: false };
  }
  return { cmd: resolved, args: rest, gradle: false };
}

function isRunnable(p: string): boolean {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** The run's environment: the Gradle wrapper gets the build's JDK as JAVA_HOME (as the Code page's build does). */
function runEnv(gradle: boolean): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (gradle) {
    const jdk = detectTools().recommendedJdk;
    if (jdk && isDir(jdk)) {
      env.JAVA_HOME = jdk;
      const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
      env[key] = path.join(jdk, 'bin') + path.delimiter + (env[key] ?? '');
    }
  }
  return spawnEnv(env);
}

function checkArgv(v: unknown): string[] {
  if (!Array.isArray(v) || !v.length || v.length > 64) throw new Error('The sim command is empty or too long.');
  return v.map((a) => {
    if (typeof a !== 'string' || a.length > 1024 || a.includes('\0') || /[\r\n]/.test(a)) throw new Error('The sim command has an argument that is not allowed.');
    return a;
  });
}

async function findLog(r: Run): Promise<SimRunLog | null> {
  if (!r.logDir) return null;
  const folder = path.join(r.dir, ...r.logDir.split('/'));
  try {
    const names = (await fsp.readdir(folder)).filter((n) => /\.wpilog$/i.test(n));
    const files = (
      await Promise.all(
        names.map(async (name) => {
          const p = path.join(folder, name);
          const st = await fsp.stat(p).catch(() => null);
          return st?.isFile() ? { path: p, name, size: st.size, modified: st.mtimeMs } : null;
        }),
      )
    ).filter((f): f is SimRunLog => !!f);
    return pickSimRunLog(files, r.startedAt);
  } catch {
    return null;
  }
}

function start(optsArg: unknown): SimRunStatus {
  if (run && run.endedAt == null) throw new Error('A sim run is already running. Stop it first.');
  if (!optsArg || typeof optsArg !== 'object') throw new Error('Sim run options are missing.');
  const opts = optsArg as SimRunStart;
  const dir = absPath(opts.dir, 'The project folder');
  if (!isDir(dir)) throw new Error(`The project folder was not found: ${dir}`);
  const argv = checkArgv(opts.argv);
  const log = checkSimLogDir(opts.logDir);
  if ('error' in log) throw new Error(log.error);
  const launch = simLaunch(dir, argv);
  hookQuit();

  const r: Run = {
    child: null, dir, argv, logDir: log.dir, startedAt: Date.now(), endedAt: null, exitCode: null, stopped: false, error: null,
    lastLog: null, tail: [], partial: '',
  };
  run = r;
  let finished = false;
  const finish = (code: number, error: string | null) => {
    if (finished) return;
    finished = true;
    push(r, '', true);
    r.child = null;
    r.exitCode = code;
    if (error && !r.stopped) r.error = error;
    void findLog(r).then((l) => {
      r.lastLog = l;
      r.endedAt = Date.now();
    });
  };
  try {
    const child = spawn(launch.cmd, launch.args, {
      cwd: dir,
      env: runEnv(launch.gradle),
      windowsHide: true,
      detached: !isWin, // its own process group, so Stop ends the whole tree
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    r.child = child;
    r.pid = child.pid;
    child.stdout?.on('data', (b: Buffer) => push(r, b.toString('utf8')));
    child.stderr?.on('data', (b: Buffer) => push(r, b.toString('utf8')));
    child.on('error', (e: NodeJS.ErrnoException) => finish(-1, e.code === 'ENOENT' ? `${argv[0]} was not found.` : e.message));
    child.on('close', (code: number | null) => finish(code ?? -1, null));
    // 'close' waits for the output pipes; a process the run left behind (a build daemon) can hold them open, so the
    // run still ends shortly after its own process exits.
    child.on('exit', (code: number | null) => void setTimeout(() => finish(code ?? -1, null), 3000).unref());
  } catch (e) {
    finish(-1, errText(e));
  }
  return status();
}

function stop(): SimRunStatus {
  if (run && run.endedAt == null && run.child) {
    run.stopped = true;
    killTree(run.pid);
  }
  return status();
}

/** Ends a running sim when Kinetic quits (synchronous: the app is about to end). */
function hookQuit() {
  if (quitHooked) return;
  quitHooked = true;
  app.on('will-quit', () => {
    if (!run || run.endedAt != null || !run.pid) return;
    run.stopped = true;
    if (isWin) {
      try {
        spawnSync('taskkill', ['/pid', String(run.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
      } catch {
        /* already gone */
      }
    } else killTree(run.pid);
  });
}

/** true when http://host:port/api/info answers with JSON (a Kinetic host), within a short time. */
function answers(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host, port, path: '/api/info', timeout: 700, headers: { accept: 'application/json' } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => {
        if (body.length < 65536) body += c;
      });
      res.on('end', () => {
        try {
          resolve(res.statusCode === 200 && typeof JSON.parse(body) === 'object');
        } catch {
          resolve(false);
        }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

async function probe(): Promise<number | null> {
  for (const port of [DEFAULT_PORT, FALLBACK_PORT]) {
    if ((await answers('127.0.0.1', port)) || (await answers('::1', port))) return port;
  }
  return null;
}

export const simRunHandlers = {
  'simRun.start': (opts) => start(opts),
  'simRun.stop': () => stop(),
  'simRun.status': () => status(),
  'simRun.output': (lines) => {
    const n = typeof lines === 'number' && Number.isFinite(lines) ? Math.max(1, Math.min(SIM_OUTPUT_LINES, Math.round(lines))) : 40;
    return run ? run.tail.slice(-n) : [];
  },
  'simRun.probe': () => probe(),
} satisfies Record<string, Handler>;
