// State of the Code & Deploy page that must survive page changes: the console of the current job (build, install,
// clone), and the Build & Deploy step list.  Jobs keep running when the user opens another page.
import { create } from 'zustand';
import type { ProcExitEvent, ProcOutputEvent } from '@shared/ipc';
import { native } from '../../lib/ipc';
import { useRobot } from '../../robot/store';
import { classifyLine, formatElapsed, sameCommit, type LineKind } from './logic';
import { followProc } from './procBus';
import { PRODUCT } from '@shared/names';

export interface ConsoleLine {
  n: number;
  text: string;
  kind: LineKind;
}
export type JobStatus = 'idle' | 'running' | 'ok' | 'fail' | 'cancelled';
export type StepStatus = 'pending' | 'running' | 'ok' | 'fail' | 'skipped';
export interface Step {
  id: string;
  label: string;
  status: StepStatus;
  detail?: string;
  startedAt?: number;
  endedAt?: number;
}

interface CodeState {
  title: string; // "Build", "Install", "Clone"...
  lines: ConsoleLine[];
  status: JobStatus;
  startedAt: number | null;
  endedAt: number | null;
  procId: string | null;
  steps: Step[];
  pipelineRunning: boolean;
  /** bumps when a job changes files (build output, clone, checkout...) so cards reload */
  version: number;
  /** Offline build switch set by the user; null = automatic (offline when there is no internet). */
  offlineOverride: boolean | null;
}

const MAX_LINES = 6000;
let lineNo = 0;

export const useCode = create<CodeState>(() => ({
  title: '',
  lines: [],
  status: 'idle',
  startedAt: null,
  endedAt: null,
  procId: null,
  steps: [],
  pipelineRunning: false,
  version: 0,
  offlineOverride: null,
}));

// Output arrives in bursts; append at most once per animation frame.
let pending: ConsoleLine[] = [];
let flushQueued = false;
function flush() {
  flushQueued = false;
  if (!pending.length) return;
  const add = pending;
  pending = [];
  useCode.setState((s) => {
    const lines = s.lines.length + add.length > MAX_LINES ? [...s.lines, ...add].slice(-MAX_LINES) : [...s.lines, ...add];
    return { lines };
  });
}
export function appendLine(text: string, stream: ProcOutputEvent['stream'] = 'info', kind?: LineKind) {
  for (const t of text.split('\n')) pending.push({ n: ++lineNo, text: t, kind: kind ?? classifyLine(t, stream) });
  if (!flushQueued) {
    flushQueued = true;
    requestAnimationFrame(flush);
  }
}

function beginJob(title: string, keepLines = false) {
  pending = [];
  useCode.setState((s) => ({ title, lines: keepLines ? s.lines : [], status: 'running', startedAt: Date.now(), endedAt: null, procId: null }));
}
function endJob(status: JobStatus) {
  flush();
  useCode.setState((s) => ({ status, endedAt: Date.now(), procId: null, version: s.version + 1 }));
}

export function isBusy() {
  return useCode.getState().status === 'running';
}

/** Runs one streamed process as the console's job. */
export async function runJob(title: string, start: () => Promise<{ id: string }>, keepLines = false): Promise<ProcExitEvent> {
  if (isBusy()) throw new Error('Another job is running. Wait for it, or press Cancel.');
  beginJob(title, keepLines);
  try {
    const exit = await followProc(
      start,
      (e) => appendLine(e.text, e.stream),
      (id) => useCode.setState({ procId: id }),
    );
    endJob(exit.code === -2 ? 'cancelled' : exit.ok ? 'ok' : 'fail');
    return exit;
  } catch (e) {
    appendLine(e instanceof Error ? e.message : String(e), 'stderr', 'error');
    endJob('fail');
    return { id: '', code: -1, ok: false };
  }
}

export async function cancelJob() {
  const { procId } = useCode.getState();
  cancelPipeline = true;
  if (procId) await native.proc.kill(procId);
}

export function clearConsole() {
  if (!isBusy()) useCode.setState({ lines: [], status: 'idle', title: '', startedAt: null, endedAt: null });
}

// ---------------------------------------------------------------- Build & Deploy pipeline

export interface DeployOptions {
  dir: string;
  jdk?: string;
  offline: boolean;
  /** 'wifi' (adb connect wifiAddress first) or a USB serial */
  target: { kind: 'wifi'; address: string } | { kind: 'usb'; serial: string };
  restart: boolean;
  /** true = build first; false = install the existing APK */
  build: boolean;
  apk?: string;
  /** robot library installed: wait for the robot connection and compare commits */
  hasLib: boolean;
  /**
   * kinetic.gradle applied in TeamCode/build.gradle: the APK carries build.json, so the verify step can tell which
   * code the robot runs.  Without it the robot connects but reports no build, and verify is skipped (not failed).
   */
  hasKineticGradle?: boolean;
  /** the project is a git repository (commit comparison); without git, verify compares the build time instead */
  hasGit?: boolean;
}

/** Seconds of slack when comparing the robot's build time (whole seconds, laptop clock) with this deploy's start. */
const BUILD_TIME_SLACK_MS = 5_000;

let cancelPipeline = false;

function setStep(id: string, patch: Partial<Step>) {
  useCode.setState((s) => ({
    steps: s.steps.map((st) =>
      st.id === id
        ? {
            ...st,
            ...patch,
            startedAt: patch.status === 'running' ? Date.now() : st.startedAt,
            endedAt: patch.status && patch.status !== 'running' ? Date.now() : st.endedAt,
          }
        : st,
    ),
  }));
}

function waitForRobot(sinceMs: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const check = () => {
      const s = useRobot.getState();
      return s.status === 'connected' && (s.connectedSince ?? 0) > sinceMs && !!s.hello;
    };
    if (check()) return resolve(true);
    const unsub = useRobot.subscribe(() => {
      if (check()) {
        clearTimeout(timer);
        unsub();
        resolve(true);
      }
    });
    const timer = window.setTimeout(() => {
      unsub();
      resolve(false);
    }, timeoutMs);
  });
}

/** "at 3:41:07 PM" today, otherwise "Nov 30, 3:41 PM". */
function formatWhen(ms: number): string {
  const d = new Date(ms);
  const today = new Date().toDateString() === d.toDateString();
  return today ? `at ${d.toLocaleTimeString()}` : `on ${d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
}

/** Build -> connect -> install -> restart -> wait for the robot -> check the commit.  Returns true when all passed. */
export async function buildAndDeploy(o: DeployOptions): Promise<boolean> {
  if (isBusy() || useCode.getState().pipelineRunning) throw new Error('A job is already running.');
  cancelPipeline = false;
  const wifi = o.target.kind === 'wifi';
  const steps: Step[] = [
    ...(o.build ? [{ id: 'build', label: 'Build the APK', status: 'pending' as StepStatus }] : []),
    ...(wifi ? [{ id: 'connect', label: `Connect to ${o.target.kind === 'wifi' ? o.target.address : ''} over Wi-Fi`, status: 'pending' as StepStatus }] : []),
    { id: 'install', label: 'Install on the robot', status: 'pending' },
    ...(o.restart
      ? [
          { id: 'restart', label: 'Restart the robot app', status: 'pending' as StepStatus },
          { id: 'wait', label: `Wait for the ${PRODUCT} connection`, status: 'pending' as StepStatus },
          { id: 'verify', label: 'Check the robot runs this code', status: 'pending' as StepStatus },
        ]
      : []),
  ];
  useCode.setState({ steps, pipelineRunning: true });
  const fail = (id: string, detail: string) => {
    setStep(id, { status: 'fail', detail });
    useCode.setState((s) => ({ pipelineRunning: false, steps: s.steps.map((st) => (st.status === 'pending' ? { ...st, status: 'skipped' } : st)) }));
    return false;
  };
  const cancelled = (id: string) => fail(id, 'Canceled.');
  let buildStartedAt: number | null = null;
  try {
    // 1. build
    if (o.build) {
      buildStartedAt = Date.now();
      setStep('build', { status: 'running' });
      const exit = await runJob('Build', () => native.build.start({ dir: o.dir, jdk: o.jdk, offline: o.offline }));
      if (exit.code === -2 || cancelPipeline) return cancelled('build');
      if (!exit.ok) return fail('build', 'Gradle failed: read the red lines in the console.');
      const { startedAt, endedAt } = useCode.getState();
      setStep('build', { status: 'ok', detail: startedAt && endedAt ? `Done in ${formatElapsed(endedAt - startedAt)}.` : undefined });
    }
    const apk = o.apk ?? (await native.build.apkPath(o.dir));
    if (!apk) return fail(o.build ? 'build' : 'install', 'No APK found. Build first.');

    // 2. connect (Wi-Fi)
    let serial = o.target.kind === 'usb' ? o.target.serial : o.target.address.includes(':') ? o.target.address : `${o.target.address}:5555`;
    if (o.target.kind === 'wifi') {
      setStep('connect', { status: 'running' });
      const r = await native.adb.connect(o.target.address);
      if (cancelPipeline) return cancelled('connect');
      if (!r.ok) return fail('connect', `${(r.stdout + r.stderr).trim() || 'adb connect failed'}. Is the laptop on the robot Wi-Fi?`);
      appendLine((r.stdout || '').trim(), 'info');
      setStep('connect', { status: 'ok', detail: (r.stdout || '').trim() });
    }

    // 3. install
    setStep('install', { status: 'running' });
    const inst = await runJob('Install', () => native.adb.install(apk, serial), o.build);
    if (inst.code === -2 || cancelPipeline) return cancelled('install');
    if (!inst.ok) return fail('install', 'adb install failed: read the console. Try another USB cable, or reconnect Wi-Fi.');
    setStep('install', { status: 'ok' });

    if (!o.restart) {
      useCode.setState({ pipelineRunning: false });
      return true;
    }
    // 4. restart
    setStep('restart', { status: 'running' });
    const restartAt = Date.now();
    const rr = await native.adb.restartRobotApp(serial);
    if (cancelPipeline) return cancelled('restart');
    if (!rr.ok) return fail('restart', (rr.stderr || rr.stdout).trim() || 'adb could not restart the app.');
    setStep('restart', { status: 'ok' });

    // 5. wait for the robot connection
    if (!o.hasLib) {
      setStep('wait', { status: 'skipped', detail: `The ${PRODUCT} robot library is not in this project, so there is no connection to wait for.` });
      setStep('verify', { status: 'skipped' });
      useCode.setState({ pipelineRunning: false });
      return true;
    }
    setStep('wait', { status: 'running', detail: 'The robot app takes about 10 to 20 s to start.' });
    const robot = useRobot.getState();
    if (!robot.autoReconnect || robot.status === 'disconnected') robot.connect();
    const back = await waitForRobot(restartAt, 90_000);
    if (cancelPipeline) return cancelled('wait');
    if (!back) return fail('wait', `No ${PRODUCT} connection after 90 s. Check the robot address in the top bar and that the robot app started.`);
    setStep('wait', { status: 'ok', detail: `Connected to ${useRobot.getState().host}.` });

    // 6. verify which code the robot runs.  The install already worked, so a missing way to check (no kinetic.gradle,
    // no git) is "skipped" or a build-time check, never a failure.
    setStep('verify', { status: 'running' });
    const done = (status: StepStatus, detail: string) => {
      setStep('verify', { status, detail });
      useCode.setState({ pipelineRunning: false });
      return true;
    };
    const build = useRobot.getState().hello?.build ?? null;
    if (!build) {
      return done(
        'skipped',
        o.hasKineticGradle === false
          ? 'Apply kinetic.gradle in TeamCode/build.gradle to check which code the robot runs.'
          : 'The robot did not report its build, so there is nothing to compare. Applying kinetic.gradle in TeamCode/build.gradle adds it.',
      );
    }
    const builtAt = build.time ? Date.parse(build.time) : NaN;
    const builtText = Number.isFinite(builtAt) ? formatWhen(builtAt) : null;
    const head = o.hasGit === false ? null : ((await native.git.log(o.dir, 1).catch(() => []))[0]?.hash ?? null);
    if (build.commit && head) {
      if (!sameCommit(build.commit, head)) {
        return fail('verify', `The robot runs ${build.commit.slice(0, 7)}, but your folder is at ${head.slice(0, 7)}. The install may not have taken effect.`);
      }
      return done('ok', `The robot runs ${build.commit.slice(0, 7)}${build.dirty ? ' with uncommitted changes' : ''}${builtText ? `, built ${builtText}` : ''}.`);
    }
    // No commit to compare (no git on this laptop or in this folder): compare the build time instead.
    if (!builtText) return done('skipped', 'The robot did not report a commit or a build time, so there is nothing to compare.');
    let since: number | null = buildStartedAt != null ? buildStartedAt - BUILD_TIME_SLACK_MS : null;
    if (since == null) {
      // Installed an existing APK: its build info is written when that build started, a few minutes before the APK.
      const st = await native.fs.stat(apk).catch(() => null);
      if (st) since = st.modified - 15 * 60_000;
    }
    if (since != null && builtAt < since) {
      return fail('verify', `The robot runs code built ${builtText}, which is older than this deploy. The install may not have taken effect.`);
    }
    return done('ok', `No git commit to compare, so the build time was checked: the robot runs code built ${builtText}.`);
  } catch (e) {
    const running = useCode.getState().steps.find((s) => s.status === 'running');
    return fail(running?.id ?? 'install', e instanceof Error ? e.message : String(e));
  }
}
