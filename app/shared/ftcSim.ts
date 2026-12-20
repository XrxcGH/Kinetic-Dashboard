// Run in simulator (FTC-SIM-SPEC §5.1, §5.2, FS6): the pure part of running a team's own TeamCode on this laptop.
// The project's kinetic.gradle task kineticSimPrepare compiles the normal debug build and writes the launch file
// (FTC_SIM_LAUNCH_REL); the main process (electron/ipc/simRun.ts, the same runner as the 3D Field's Run sim) then starts
// Kinetic's simulator host (robot/desktop/host) on it.  Here: the launch file and the desktop jar's description, the
// host's command line, its report lines, the port choice, the unsupported-code report, and the library version check.
//
// Pure and erasable TypeScript (node runs it by type stripping); no imports.

// ------------------------------------------------------------------------------------------------ names

/** The Gradle task the app runs before starting the simulator (robot/kinetic.gradle). */
export const FTC_SIM_TASK = ':TeamCode:kineticSimPrepare';
/** The text in TeamCode/kinetic.gradle that shows it has the simulator tasks (older copies do not). */
export const FTC_SIM_GRADLE_MARK = 'kineticSimPrepare';
/** Where kineticSimPrepare writes the launch file, relative to the project folder. */
export const FTC_SIM_LAUNCH_REL = 'TeamCode/build/kinetic-sim/launch.json';
/** The simulated robot's storage (its /sdcard), relative to the project folder. */
export const FTC_SIM_STORAGE_REL = 'TeamCode/build/kinetic-sim/sdcard';
/** The host's argument file (the class path is too long for a Windows command line). */
export const FTC_SIM_ARGS_REL = 'TeamCode/build/kinetic-sim/host.args';
/** The host's entry point (robot/desktop/host/README.md). */
export const FTC_SIM_MAIN = 'com.kinetic.desktop.host.HostMain';
/** Every report line of the host starts with this (HostMain.PREFIX). */
export const HOST_PREFIX = '@kinetic-host ';
/** The desktop jar's description file (robot/desktop/build.ps1 and build.sh write it into out/dist). */
export const DESKTOP_INFO_FILE = 'kinetic-desktop.json';
/** The Java source folders scanned for the unsupported-code report, relative to the project folder. */
export const TEAMCODE_SOURCE_RELS = ['TeamCode/src/main/java', 'TeamCode/src/main/kotlin'] as const;
/** Kinetic's ports in the order the simulator tries them (5800 to 5809, 8000 to 8002, and 8080 belong to others). */
export const SIM_KINETIC_PORTS = [5810, 5812, 5814, 5816, 5818] as const;
/** The Robot Controller web server (FTC Dashboard's page is localhost:8080/dash on a robot and in the simulator). */
export const SIM_WEB_PORT = 8080;
/** Notices and errors kept for the page. */
export const SIM_KEEP_NOTICES = 30;
export const SIM_KEEP_ERRORS = 10;

// ------------------------------------------------------------------------------------------------ launch file

/** What kineticSimPrepare wrote: the team's compiled code and resources. */
export interface FtcSimLaunch {
  /** The project folder and its TeamCode module folder. */
  project: string;
  module: string;
  /** TeamCode's class folders, the app's R.jar, and the runtime jars, in class path order. */
  classPath: string[];
  /** Android resource folders (FIRST's strings), in order. */
  values: string[];
  /** The merged assets folder, or null. */
  assets: string | null;
}

const strList = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === 'string' && x.length > 0 && !x.includes('\0')) ? (v as string[]) : null;

/** Reads the launch file; an error in plain words when it is not one. */
export function parseLaunch(text: string): FtcSimLaunch | { error: string } {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return { error: 'The simulator launch file is not valid JSON. Run in simulator again to rebuild it.' };
  }
  if (!o || typeof o !== 'object') return { error: 'The simulator launch file is empty.' };
  const r = o as Record<string, unknown>;
  if (r.version !== 1) return { error: 'The simulator launch file is from another version of kinetic.gradle. Update Kinetic in this project.' };
  const classPath = strList(r.classPath);
  const values = strList(r.values);
  if (!classPath || !classPath.length) return { error: 'The simulator launch file names no compiled code.' };
  if (!values) return { error: 'The simulator launch file has no resource list.' };
  if (typeof r.project !== 'string' || typeof r.module !== 'string') return { error: 'The simulator launch file names no project.' };
  const assets = typeof r.assets === 'string' && r.assets ? r.assets : null;
  return { project: r.project, module: r.module, classPath, values, assets };
}

/** The desktop jar's description (out/dist/kinetic-desktop.json). */
export interface DesktopInfo {
  /** The Kinetic library version the jar was built from (its Json and SimHandler copies load first). */
  kineticVersion: string;
  ftcSdk: string;
  jar: string;
  motorCatalog: string;
  /** The Android classes the desktop SDK stands in for. */
  android: string[];
}

export function parseDesktopInfo(text: string): DesktopInfo | { error: string } {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return { error: 'The simulator files in this copy of Kinetic are damaged. Reinstall Kinetic.' };
  }
  const r = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
  const android = strList(r.android);
  if (r.format !== 1 || typeof r.jar !== 'string' || typeof r.motorCatalog !== 'string' || !android) {
    return { error: 'The simulator files in this copy of Kinetic are from another version. Reinstall Kinetic.' };
  }
  return {
    kineticVersion: typeof r.kineticVersion === 'string' ? r.kineticVersion : '',
    ftcSdk: typeof r.ftcSdk === 'string' ? r.ftcSdk : '',
    jar: r.jar,
    motorCatalog: r.motorCatalog,
    android,
  };
}

/** true when TeamCode/kinetic.gradle has the simulator tasks. */
export function gradleHasSim(text: string | null): boolean {
  return !!text && text.includes(FTC_SIM_GRADLE_MARK);
}

// ------------------------------------------------------------------------------------------------ the host command

export interface HostCommand {
  /** The desktop jar (first on the class path) and the launch file. */
  jar: string;
  launch: FtcSimLaunch;
  /** Path separator of the platform (';' on Windows, ':' elsewhere). */
  sep: string;
  root: string;
  port: number;
  fallbackPort: number;
  /** 0 = no Robot Controller web server. */
  webPort: number;
  mode: 'realtime' | 'lockstep';
  /** The robot configuration XML and the sim file, when the project has them. */
  config?: string | null;
  simFile?: string | null;
  motorCatalog?: string | null;
}

/**
 * The java arguments after `java`: the class path (Kinetic's desktop jar first, so its classes stand in for the SDK
 * classes that need Android, then the team's code, R.jar, and the runtime jars), the host's main class, and its options.
 */
export function hostArgs(c: HostCommand): string[] {
  const args = ['-Djava.awt.headless=true', '-Dfile.encoding=UTF-8', '-cp', [c.jar, ...c.launch.classPath].join(c.sep), FTC_SIM_MAIN];
  args.push('--root', c.root, '--port', String(c.port), '--fallback-port', String(c.fallbackPort), '--web-port', String(c.webPort));
  args.push('--mode', c.mode);
  if (c.launch.assets) args.push('--assets', c.launch.assets);
  if (c.launch.values.length) args.push('--values', c.launch.values.join(c.sep));
  if (c.config) args.push('--config', c.config);
  if (c.simFile) {
    args.push('--sim-file', c.simFile);
    if (c.motorCatalog) args.push('--motor-catalog', c.motorCatalog);
  }
  return args;
}

/**
 * A java argument file (`java @file`): one argument per line, each in double quotes, with backslashes and quotes
 * escaped as the java launcher expects.
 */
export function argFileText(args: readonly string[]): string {
  return args.map((a) => `"${a.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join('\n') + '\n';
}

// ------------------------------------------------------------------------------------------------ ports

export interface SimPorts {
  port: number;
  fallbackPort: number;
  webPort: number;
  /** Sentences for the run's notices (a port that was taken). */
  notes: string[];
}

/** The first free Kinetic port and the next free one as its fallback, and 8080 when free (else no web server). */
export function pickPorts(isFree: (port: number) => boolean): SimPorts | { error: string } {
  const free = SIM_KINETIC_PORTS.filter((p) => isFree(p));
  if (free.length < 2) {
    return { error: `Kinetic's simulator needs two free ports from ${SIM_KINETIC_PORTS.join(', ')}, and other programs use them. Close them, then run again.` };
  }
  const notes: string[] = [];
  if (free[0] !== SIM_KINETIC_PORTS[0]) notes.push(`Port ${SIM_KINETIC_PORTS[0]} is in use on this laptop, so the simulator uses port ${free[0]}.`);
  const web = isFree(SIM_WEB_PORT);
  if (!web) notes.push(`Port ${SIM_WEB_PORT} is in use on this laptop, so FTC Dashboard's page is off in this run.`);
  return { port: free[0], fallbackPort: free[1], webPort: web ? SIM_WEB_PORT : 0, notes };
}

// ------------------------------------------------------------------------------------------------ report lines

export interface SimOpMode {
  name: string;
  group: string;
  flavor: string;
}

/** What the host reported so far (SimRunStatus.ftc). */
export interface FtcSimHostState {
  /** starting = the process runs but the robot has not booted; ready = Kinetic answers on `port`; stopped = it ended. */
  phase: 'starting' | 'ready' | 'stopped';
  mode: string | null;
  port: number | null;
  webPort: number | null;
  /** The core is the project's own copy of Kinetic. */
  teamKinetic: boolean | null;
  opModes: SimOpMode[];
  /** The OpMode and its state (INIT, RUNNING, STOPPED) from the last state report. */
  opMode: string | null;
  opState: string | null;
  notices: string[];
  errors: { opMode: string | null; message: string }[];
  /** closed, stuck, or error, when the host said why it stopped. */
  stoppedReason: string | null;
}

export function newHostState(notes: readonly string[] = []): FtcSimHostState {
  return {
    phase: 'starting', mode: null, port: null, webPort: null, teamKinetic: null, opModes: [], opMode: null, opState: null,
    notices: [...notes], errors: [], stoppedReason: null,
  };
}

export interface HostEvent {
  event: string;
  [k: string]: unknown;
}

/** One output line as a host report, or null for any other line. */
export function parseHostLine(line: string): HostEvent | null {
  if (!line.startsWith(HOST_PREFIX)) return null;
  try {
    const o = JSON.parse(line.slice(HOST_PREFIX.length)) as unknown;
    return o && typeof o === 'object' && typeof (o as HostEvent).event === 'string' ? (o as HostEvent) : null;
  } catch {
    return null;
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);
const keep = <T>(list: T[], item: T, max: number): T[] => [...list, item].slice(-max);

/** The state after one report (a new object; unknown events change nothing). */
export function applyHostEvent(s: FtcSimHostState, e: HostEvent): FtcSimHostState {
  switch (e.event) {
    case 'ready': {
      const opModes = Array.isArray(e.opModes)
        ? (e.opModes as unknown[]).flatMap((o) => {
            const r = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
            const name = str(r.name);
            return name ? [{ name, group: str(r.group) ?? '', flavor: str(r.flavor) ?? '' }] : [];
          })
        : [];
      return {
        ...s, phase: 'ready', mode: str(e.mode), port: int(e.kineticPort), webPort: int(e.webPort),
        teamKinetic: typeof e.teamKinetic === 'boolean' ? e.teamKinetic : null, opModes,
      };
    }
    case 'state':
      return { ...s, opMode: str(e.opMode), opState: str(e.state) };
    case 'notice': {
      const text = str(e.text);
      return text ? { ...s, notices: keep(s.notices, text, SIM_KEEP_NOTICES) } : s;
    }
    case 'error':
    case 'stuck': {
      const message = str(e.message) ?? 'The OpMode failed.';
      return { ...s, errors: keep(s.errors, { opMode: str(e.opMode), message }, SIM_KEEP_ERRORS) };
    }
    case 'globalError': {
      const text = str(e.text);
      return text ? { ...s, errors: keep(s.errors, { opMode: null, message: text }, SIM_KEEP_ERRORS) } : s;
    }
    case 'stopped':
      return { ...s, phase: 'stopped', stoppedReason: str(e.reason) };
    default:
      return s;
  }
}

/** A report as one line for people (the run's output), or null for reports that only update the state. */
export function hostEventText(e: HostEvent): string | null {
  switch (e.event) {
    case 'ready': {
      const n = Array.isArray(e.opModes) ? e.opModes.filter((o) => !!o && typeof o === 'object' && !!str((o as Record<string, unknown>).name)).length : 0;
      const port = int(e.kineticPort);
      return `Simulator ready${port ? ` on port ${port}` : ''}: ${n} OpMode${n === 1 ? '' : 's'}.`;
    }
    case 'state':
      return str(e.opMode) && str(e.state) ? `${e.opMode}: ${e.state}` : null;
    case 'notice':
      return str(e.text);
    case 'log':
      return str(e.message) ? `${str(e.level) ?? 'log'}: ${str(e.tag) ? `${e.tag}: ` : ''}${e.message}` : null;
    case 'error':
      return `Error${str(e.opMode) ? ` in ${e.opMode}` : ''}: ${str(e.message) ?? 'the OpMode failed'}`;
    case 'stuck':
      return `Stuck${str(e.opMode) ? `: ${e.opMode}` : ''}: ${str(e.message) ?? 'the OpMode did not stop'}`;
    case 'globalError':
      return str(e.text) ? `Robot error: ${e.text}` : null;
    case 'stopped':
      return `Simulator stopped${str(e.reason) ? ` (${e.reason})` : ''}.`;
    default:
      return null;
  }
}

// ------------------------------------------------------------------------------------------------ unsupported code

/** unsupported: the code fails where it uses it; inert: it runs and reads nothing (no camera results yet). */
export type UnsupportedKind = 'unsupported' | 'inert';

export interface UnsupportedUse {
  kind: UnsupportedKind;
  /** What it is, for people (EasyOpenCV, OpenCV, an Android class). */
  what: string;
  reason: string;
  /** The import that matched. */
  name: string;
}

export interface UnsupportedFile {
  /** Project-relative, '/'-separated. */
  path: string;
  kind: UnsupportedKind;
  uses: UnsupportedUse[];
}

interface Rule {
  prefix: string;
  kind: UnsupportedKind;
  what: string;
  reason: string;
}

/** Packages the simulator does not run yet, most specific first (FS8 brings the camera and OpenCV). */
const RULES: readonly Rule[] = [
  {
    prefix: 'org.openftc.easyopencv',
    kind: 'unsupported',
    what: 'EasyOpenCV',
    reason: 'EasyOpenCV camera pipelines are not simulated yet: the camera does not open.',
  },
  {
    prefix: 'org.opencv',
    kind: 'unsupported',
    what: 'OpenCV',
    reason: 'OpenCV image processing is not simulated yet: it needs the robot’s own OpenCV library.',
  },
  {
    prefix: 'org.firstinspires.ftc.vision',
    kind: 'inert',
    what: 'VisionPortal',
    reason: 'Camera results are not simulated yet: the camera runs and finds nothing.',
  },
  {
    prefix: 'com.qualcomm.hardware.limelightvision',
    kind: 'inert',
    what: 'Limelight',
    reason: 'Limelight results are not simulated yet: it runs and finds nothing.',
  },
];

const under = (name: string, prefix: string) => name === prefix || name.startsWith(prefix + '.');

/** The imports of a Java or Kotlin file (comments removed): the dotted name and whether it ends in `.*`. */
export function importsOf(text: string): { name: string; wildcard: boolean }[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const out: { name: string; wildcard: boolean }[] = [];
  const re = /^[ \t]*import[ \t]+(?:static[ \t]+)?([A-Za-z_][\w.]*?)(\.\*)?(?:[ \t]+as[ \t]+\w+)?[ \t]*;?[ \t]*$/gm;
  for (let m = re.exec(code); m; m = re.exec(code)) out.push({ name: m[1], wildcard: !!m[2] });
  return out;
}

/** true when the desktop SDK has an Android class for this import (the class itself, or a member or nested class of it). */
function androidKnown(name: string, wildcard: boolean, android: readonly string[]): boolean {
  if (wildcard) return android.some((c) => c.startsWith(name + '.'));
  return android.some((c) => under(name, c));
}

/** What one file uses that the simulator does not run (empty when nothing). */
export function unsupportedUses(text: string, android: readonly string[]): UnsupportedUse[] {
  const uses: UnsupportedUse[] = [];
  const seen = new Set<string>();
  for (const { name, wildcard } of importsOf(text)) {
    const rule = RULES.find((r) => under(name, r.prefix));
    let use: UnsupportedUse | null = null;
    if (rule) use = { kind: rule.kind, what: rule.what, reason: rule.reason, name };
    else if (under(name, 'android') && !androidKnown(name, wildcard, android)) {
      const what = wildcard ? `Android’s ${name} package` : `Android’s ${name.split('.').pop()}`;
      use = { kind: 'unsupported', what, reason: `${what} is not part of the simulator.`, name };
    }
    if (use && !seen.has(use.what)) {
      seen.add(use.what);
      uses.push(use);
    }
  }
  return uses;
}

/** The report: each file that uses something the simulator does not run, unsupported files first, then by path. */
export function scanUnsupported(files: readonly { path: string; text: string }[], android: readonly string[]): UnsupportedFile[] {
  const out: UnsupportedFile[] = [];
  for (const f of files) {
    const uses = unsupportedUses(f.text, android);
    if (!uses.length) continue;
    out.push({ path: f.path.replace(/\\/g, '/'), kind: uses.some((u) => u.kind === 'unsupported') ? 'unsupported' : 'inert', uses });
  }
  return out.sort((a, b) => (a.kind === b.kind ? (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) : a.kind === 'unsupported' ? -1 : 1));
}

/** The report as Output lines (empty when nothing to say). */
export function unsupportedLines(files: readonly UnsupportedFile[]): string[] {
  if (!files.length) return [];
  const lines: string[] = [];
  const bad = files.filter((f) => f.kind === 'unsupported');
  const inert = files.filter((f) => f.kind === 'inert');
  if (bad.length) {
    lines.push(`Not simulated yet (OpModes that use ${bad.length === 1 ? 'this file' : 'these files'} stop with an error where they use it; the rest run):`);
    for (const f of bad) lines.push(`  ${f.path}: ${f.uses.filter((u) => u.kind === 'unsupported').map((u) => u.reason).join(' ')}`);
  }
  if (inert.length) {
    lines.push(`Run without results (${inert.length === 1 ? 'this file runs' : 'these files run'}, and the camera finds nothing):`);
    for (const f of inert) lines.push(`  ${f.path}: ${f.uses.map((u) => u.what).join(', ')}`);
  }
  return lines;
}

// ------------------------------------------------------------------------------------------------ library version

/** The project's copy of Kinetic's core, which holds the library version. */
export const KINETIC_CORE_REL = 'TeamCode/src/main/java/com/kinetic/core/KineticCore.java';

/** The library version in KineticCore.java's text (`public static final String VERSION = "1.9.8"`), or null. */
export function libraryVersionOf(coreJava: string | null): string | null {
  const m = coreJava ? /public\s+static\s+final\s+String\s+VERSION\s*=\s*"([^"]+)"/.exec(coreJava) : null;
  return m ? m[1] : null;
}

/** The sentence when the project's Kinetic library is not the one the simulator was built with, else null. */
export function libraryMismatch(project: string | null, simulator: string | null): string | null {
  if (!project || !simulator || project === simulator) return null;
  return `This project has Kinetic ${project}; the simulator was built with Kinetic ${simulator}. If something works differently than on the robot, update Kinetic in this project.`;
}
