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
// - ftcSim.* (FS6 Run in simulator) uses the same run slot, Stop, and output: after the Code page has run the project's
//   kineticSimPrepare task (the normal debug compile, through build.start), start() runs Kinetic's simulator host with
//   the app's desktop jar first on the class path, then the team's classes, R.jar, and runtime jars from the launch file
//   (shared/ftcSim.ts), on free ports.  The host's report lines become the status's `ftc` state and readable output.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { app } from 'electron';
import {
  checkSimLogDir, isGradleWrapperArg, pickSimRunLog, SIM_CMD_ARG_RE, SIM_OUTPUT_LINES, type FtcSimCheck, type FtcSimStart, type SimRunLog,
  type SimRunStart, type SimRunStatus,
} from '../../shared/ipc';
import {
  applyHostEvent, argFileText, DESKTOP_INFO_FILE, FTC_SIM_ARGS_REL, FTC_SIM_LAUNCH_REL, FTC_SIM_STORAGE_REL, gradleHasSim, hostArgs,
  hostEventText, KINETIC_CORE_REL, libraryMismatch, libraryVersionOf, newHostState, parseDesktopInfo, parseHostLine, parseLaunch, pickPorts, scanUnsupported, SIM_KINETIC_PORTS,
  SIM_WEB_PORT, TEAMCODE_SOURCE_RELS, unsupportedLines, type DesktopInfo, type FtcSimHostState,
} from '../../shared/ftcSim';
import { SIM_CONFIG_REL, SIM_ROBOT_XML_REL } from '../../shared/simConfig';
import { DEFAULT_PORT, FALLBACK_PORT } from '../../shared/protocol';
import { detectTools } from './tools';
import { absPath, errText, exists, isDir, isWin, killTree, readTextSafe, spawnEnv, type Handler } from './util';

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
  /** A Run in simulator run: the host's reports so far. */
  ftc: FtcSimHostState | null;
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
    ...(run.ftc ? { ftc: run.ftc } : {}),
  };
}

function push(r: Run, chunk: string, end = false) {
  const parts = (r.partial + chunk).split(/\r\n|\n|\r/);
  r.partial = end ? '' : (parts.pop() ?? '');
  for (const p of parts) {
    // the simulator host's reports update its state and show as one readable line (topic reports show nothing)
    const e = r.ftc ? parseHostLine(p) : null;
    if (r.ftc && e) {
      r.ftc = applyHostEvent(r.ftc, e);
      const text = hostEventText(e);
      if (text) r.tail.push(text);
    } else if (p || end) r.tail.push(p);
  }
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
    lastLog: null, tail: [], partial: '', ftc: null,
  };
  return launchRun(r, launch.cmd, launch.args, dir, runEnv(launch.gradle));
}

/** Starts a run's process in the run slot: output into its tail, its end into the status. */
function launchRun(r: Run, cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): SimRunStatus {
  const argv = r.argv;
  run = r;
  let finished = false;
  const finish = (code: number, error: string | null) => {
    if (finished) return;
    finished = true;
    push(r, '', true);
    r.child = null;
    r.exitCode = code;
    if (error && !r.stopped) r.error = error;
    if (r.ftc && r.ftc.phase !== 'stopped') r.ftc = { ...r.ftc, phase: 'stopped' };
    void findLog(r).then((l) => {
      r.lastLog = l;
      r.endedAt = Date.now();
    });
  };
  try {
    const child = spawn(cmd, args, {
      cwd,
      env,
      windowsHide: true,
      detached: !isWin, // its own process group, so Stop ends the whole tree
      // the simulator host reads commands on standard input and stops at its end: keep it open
      stdio: [r.ftc ? 'pipe' : 'ignore', 'pipe', 'pipe'],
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

// ------------------------------------------------------------------------------------------------ Run in simulator (FS6)

/**
 * The app's simulator files: robot/desktop/out/dist in a development build (robot/desktop/build.ps1 or build.sh writes
 * it), the installer's robot-desktop folder, or KINETIC_DESKTOP_DIR.
 */
function desktopDir(): string {
  if (process.env.KINETIC_DESKTOP_DIR) return process.env.KINETIC_DESKTOP_DIR;
  return app.isPackaged ? path.join(process.resourcesPath, 'robot-desktop') : path.join(__dirname, '..', '..', 'robot', 'desktop', 'out', 'dist');
}

function readDesktop(): { dir: string; info: DesktopInfo } | { error: string } {
  const dir = desktopDir();
  const text = readTextSafe(path.join(dir, DESKTOP_INFO_FILE));
  if (text == null) {
    return {
      error: app.isPackaged
        ? 'This copy of Kinetic has no simulator files. Reinstall Kinetic.'
        : `No simulator build in ${dir}. Run robot/desktop/build.ps1 (or build.sh) first.`,
    };
  }
  const info = parseDesktopInfo(text);
  if ('error' in info) return info;
  if (!exists(path.join(dir, info.jar))) return { error: `The simulator jar is missing from ${dir}. Reinstall Kinetic.` };
  return { dir, info };
}

/** Project-relative path ('/'-separated) to an absolute one. */
const inProject = (dir: string, rel: string) => path.join(dir, ...rel.split('/'));

/** The project's Kinetic library version (its KineticCore.VERSION), or null without the library. */
const projectLibrary = (dir: string) => libraryVersionOf(readTextSafe(inProject(dir, KINETIC_CORE_REL)));

/** TeamCode's Java and Kotlin sources (at most MAX_SCAN_FILES files of at most 1 MB each), for the report. */
const MAX_SCAN_FILES = 4000;
async function teamSources(dir: string): Promise<{ path: string; text: string }[]> {
  const out: { path: string; text: string }[] = [];
  const walk = async (abs: string, rel: string): Promise<void> => {
    if (out.length >= MAX_SCAN_FILES) return;
    const entries = await fsp.readdir(abs, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (out.length >= MAX_SCAN_FILES) return;
      const childAbs = path.join(abs, e.name);
      const childRel = `${rel}/${e.name}`;
      if (e.isDirectory()) await walk(childAbs, childRel);
      else if (e.isFile() && /\.(java|kt)$/i.test(e.name)) {
        const st = await fsp.stat(childAbs).catch(() => null);
        if (!st || st.size > 1024 * 1024) continue;
        const text = await fsp.readFile(childAbs, 'utf8').catch(() => null);
        if (text != null) out.push({ path: childRel, text });
      }
    }
  };
  for (const rel of TEAMCODE_SOURCE_RELS) await walk(inProject(dir, rel), rel);
  return out;
}

async function ftcCheck(dirArg: unknown): Promise<FtcSimCheck> {
  const dir = absPath(dirArg, 'The project folder');
  const desktop = readDesktop();
  const gradleText = readTextSafe(inProject(dir, 'TeamCode/kinetic.gradle'));
  const android = 'error' in desktop ? [] : desktop.info.android;
  const library = projectLibrary(dir);
  return {
    desktop: 'error' in desktop ? null : { jar: path.join(desktop.dir, desktop.info.jar), kineticVersion: desktop.info.kineticVersion, ftcSdk: desktop.info.ftcSdk },
    desktopError: 'error' in desktop ? desktop.error : null,
    gradle: gradleText == null ? 'missing' : gradleHasSim(gradleText) ? 'ok' : 'old',
    simFile: exists(inProject(dir, SIM_CONFIG_REL)),
    robotXml: exists(inProject(dir, SIM_ROBOT_XML_REL)),
    unsupported: 'error' in desktop ? [] : scanUnsupported(await teamSources(dir), android),
    projectLibrary: library,
    libraryMismatch: 'error' in desktop ? null : libraryMismatch(library, desktop.info.kineticVersion || null),
  };
}

/** true when nothing on this laptop listens on the port (all interfaces, as Kinetic's server binds). */
function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen({ port, exclusive: true }, () => srv.close(() => resolve(true)));
  });
}

async function ftcStart(optsArg: unknown): Promise<SimRunStatus> {
  if (run && run.endedAt == null) throw new Error('A sim run is already running. Stop it first.');
  if (!optsArg || typeof optsArg !== 'object') throw new Error('Simulator options are missing.');
  const opts = optsArg as FtcSimStart;
  const dir = absPath(opts.dir, 'The project folder');
  if (!isDir(dir)) throw new Error(`The project folder was not found: ${dir}`);
  const mode = opts.mode === 'lockstep' ? 'lockstep' : 'realtime';
  const desktop = readDesktop();
  if ('error' in desktop) throw new Error(desktop.error);
  const launchText = readTextSafe(inProject(dir, FTC_SIM_LAUNCH_REL));
  if (launchText == null) throw new Error('The project has not been built for the simulator yet. Run in simulator builds it first.');
  const launch = parseLaunch(launchText);
  if ('error' in launch) throw new Error(launch.error);
  const jdk = opts.jdk ? absPath(opts.jdk, 'The JDK folder') : detectTools().recommendedJdk;
  if (!jdk || !isDir(jdk)) throw new Error('No JDK found. Install JDK 17 (for example Eclipse Temurin 17), then press Refresh.');
  const java = path.join(jdk, 'bin', isWin ? 'java.exe' : 'java');
  if (!exists(java)) throw new Error(`${java} was not found. Choose another JDK on the Build tab.`);

  const free = new Map<number, boolean>();
  for (const p of [...SIM_KINETIC_PORTS, SIM_WEB_PORT]) free.set(p, await portFree(p));
  const ports = pickPorts((p) => free.get(p) === true);
  if ('error' in ports) throw new Error(ports.error);
  if (run && run.endedAt == null) throw new Error('A sim run is already running. Stop it first.'); // started while the ports were checked

  const simFile = inProject(dir, SIM_CONFIG_REL);
  const robotXml = inProject(dir, SIM_ROBOT_XML_REL);
  const catalog = path.join(desktop.dir, desktop.info.motorCatalog);
  const args = hostArgs({
    jar: path.join(desktop.dir, desktop.info.jar),
    launch,
    sep: path.delimiter,
    root: inProject(dir, FTC_SIM_STORAGE_REL),
    port: ports.port,
    fallbackPort: ports.fallbackPort,
    webPort: ports.webPort,
    mode,
    config: exists(robotXml) ? robotXml : null,
    simFile: exists(simFile) ? simFile : null,
    motorCatalog: exists(catalog) ? catalog : null,
  });
  const argFile = inProject(dir, FTC_SIM_ARGS_REL);
  await fsp.mkdir(path.dirname(argFile), { recursive: true });
  await fsp.writeFile(argFile, argFileText(args), 'utf8');

  const notes = [...ports.notes];
  const mismatch = libraryMismatch(projectLibrary(dir), desktop.info.kineticVersion || null);
  if (mismatch) notes.push(mismatch);
  const unsupported = unsupportedLines(scanUnsupported(await teamSources(dir), desktop.info.android));
  // checked again with no wait before the run takes the slot: another start may have begun during the waits above
  if (run && run.endedAt == null) throw new Error('A sim run is already running. Stop it first.');
  hookQuit();
  const r: Run = {
    child: null, dir, argv: [java, `@${argFile}`], logDir: '', startedAt: Date.now(), endedAt: null, exitCode: null, stopped: false,
    error: null, lastLog: null, tail: [...notes, ...unsupported], partial: '', ftc: newHostState(notes),
  };
  return launchRun(r, java, [`@${argFile}`], launch.module, spawnEnv({ ...process.env, JAVA_HOME: jdk }));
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
  'ftcSim.check': (dir) => ftcCheck(dir),
  'ftcSim.start': (opts) => ftcStart(opts),
} satisfies Record<string, Handler>;
