// Run in simulator (FTC-SIM-SPEC §5.1, FS6): the Code page's Simulator tab and the sim bar share this state.  One run
// at a time, in the same runner as the 3D Field's Run sim (electron/ipc/simRun.ts): check the project, build it for the
// simulator with the project's own Gradle (kineticSimPrepare, shown in the Output card like any build), start the
// simulator host, then connect to it and open the Drive Station page once it answers.  The status is read every half
// second while it runs, from anywhere in the app, so the sim bar can stop it from any page.
import { create } from 'zustand';
import type { FtcSimCheck, SimRunStatus } from '@shared/ipc';
import { FTC_SIM_TASK, unsupportedLines } from '@shared/ftcSim';
import { DEFAULT_PORT, FALLBACK_PORT } from '@shared/protocol';
import { ipcErrorText, native } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { vocab } from '../../lib/vocab';
import { useRobot } from '../../robot/store';
import { notify } from '../../components/toast';
import { saveEditorBefore } from '../editor/editorSaveGuard';
import { appendLine, isBusy, runJob } from './codeStore';
import { simExitText, simPhase, type SimPhase } from './simRunModel';

export const SIM_POLL_MS = 500;
const LOCAL_HOST = 'localhost';

interface SimRunState {
  /** The project the last check or run was for. */
  dir: string;
  check: FtcSimCheck | null;
  checking: boolean;
  /** Building for the simulator (the Gradle step), or asking the main process to start it. */
  busy: 'build' | 'start' | null;
  /** The runner's status (null until read). */
  status: SimRunStatus | null;
  /** The run (its start time) whose unsupported-code notice was dismissed. */
  dismissedReport: string;
}

export const useSimRun = create<SimRunState>(() => ({ dir: '', check: null, checking: false, busy: null, status: null, dismissedReport: '' }));

/** The phase for the page and the sim bar. */
export function useSimPhase(): SimPhase {
  return useSimRun((s) => simPhase(s.busy, s.status));
}

/** Checks the project (simulator files, kinetic.gradle, sim file, unsupported code, library version). */
export async function checkSimProject(dir: string): Promise<FtcSimCheck | null> {
  if (!dir) return null;
  useSimRun.setState({ checking: true, dir });
  try {
    const check = await native.ftcSim.check(dir);
    if (useSimRun.getState().dir === dir) useSimRun.setState({ check });
    return check;
  } catch (e) {
    notify(ipcErrorText(e), 'err', { title: 'Could not check the project for the simulator' });
    return null;
  } finally {
    useSimRun.setState({ checking: false });
  }
}

/** Reads the runner once (the page calls it when it opens, so a run started before shows). */
export async function readSimStatus(): Promise<void> {
  try {
    useSimRun.setState({ status: await native.simRun.status() });
  } catch {
    /* an older main process */
  }
}

export interface RunOptions {
  dir: string;
  jdk?: string;
  offline: boolean;
}

/** Run in simulator: check, build (Output card), start, then follow the run until it ends. */
export async function runInSimulator(o: RunOptions): Promise<void> {
  if (useSimRun.getState().busy) return;
  if (isBusy()) {
    notify('Another job is running. Wait for it, or press Cancel.', 'warn');
    return;
  }
  const current = await native.simRun.status().catch(() => null);
  if (current?.state === 'running') {
    useSimRun.setState({ status: current });
    notify('A simulator run is already going. Stop it first.', 'warn');
    return;
  }
  const check = await checkSimProject(o.dir);
  if (!check) return;
  if (check.desktopError) {
    notify(check.desktopError, 'err', { title: 'The simulator is not available' });
    return;
  }
  if (check.gradle !== 'ok') {
    notify('Update Kinetic in this project first: its kinetic.gradle has no simulator tasks yet.', 'warn', { title: 'Run in simulator' });
    return;
  }
  if (!(await saveEditorBefore('running in the simulator'))) return;

  useSimRun.setState({ busy: 'build' });
  try {
    const exit = await runJob('Build for the simulator', () =>
      native.build.start({ dir: o.dir, jdk: o.jdk || undefined, offline: o.offline, task: FTC_SIM_TASK }),
    );
    if (!exit.ok) {
      if (exit.code !== -2) notify('The build failed. The Output card shows why.', 'err', { title: 'Run in simulator' });
      return;
    }
    const report = unsupportedLines(check.unsupported);
    if (report.length) appendLine(['', ...report].join('\n'), 'info', 'warn');
    if (check.libraryMismatch) appendLine(check.libraryMismatch, 'info', 'warn');
    useSimRun.setState({ busy: 'start' });
    const status = await native.ftcSim.start({ dir: o.dir, jdk: o.jdk || undefined, mode: 'realtime' });
    appendLine('Starting the simulator…', 'info');
    useSimRun.setState({ status, dismissedReport: '' });
    follow(status.startedAt);
  } catch (e) {
    notify(ipcErrorText(e), 'err', { title: 'Could not start the simulator' });
  } finally {
    useSimRun.setState({ busy: null });
  }
}

/** Stops the run (its whole process tree) and leaves the simulator's connection. */
export async function stopSimulator(): Promise<void> {
  try {
    useSimRun.setState({ status: await native.simRun.stop() });
  } catch (e) {
    notify(ipcErrorText(e), 'err', { title: 'Could not stop the simulator' });
  }
  const r = useRobot.getState();
  if (r.source === 'live' && r.status !== 'disconnected' && isLocal(r.host)) r.disconnect();
}

function isLocal(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

// ------------------------------------------------------------------------------------------------ following a run

let followTimer: number | null = null;

/** Reads the status every SIM_POLL_MS until the run ends: connects when the simulator answers, says how it ended. */
function follow(startedAt: number | null): void {
  if (followTimer != null) window.clearInterval(followTimer);
  let connected = false;
  const tick = async () => {
    let st: SimRunStatus;
    try {
      st = await native.simRun.status();
    } catch {
      return;
    }
    useSimRun.setState({ status: st });
    if (st.startedAt !== startedAt || st.state !== 'running') {
      if (followTimer != null) window.clearInterval(followTimer);
      followTimer = null;
      if (st.startedAt === startedAt) void ended(st);
      return;
    }
    if (!connected && st.ftc?.phase === 'ready' && st.ftc.port) {
      connected = true;
      connectToSim(st.ftc.port);
    }
  };
  followTimer = window.setInterval(() => void tick(), SIM_POLL_MS);
  void tick();
}

/** Connects to the simulator and opens the Drive Station, unless a robot is running an OpMode or a recording plays. */
function connectToSim(port: number): void {
  const s = useRobot.getState();
  if (s.competitionLocal) return;
  const robotBusy = s.source === 'live' && s.status === 'connected' && !isLocal(s.host) && s.opModeState?.state === 'RUNNING';
  if (robotBusy || s.source === 'replay') {
    notify(`The simulator is ready on port ${port}. Connect to localhost when you are done (${robotBusy ? `the robot is running an ${vocab('opMode')}` : 'a recording is playing'}).`, 'info', {
      title: 'Simulator ready',
    });
    return;
  }
  // the usual ports stay automatic, so a later robot connection is not held to the simulator's port
  s.connect(LOCAL_HOST, port === DEFAULT_PORT || port === FALLBACK_PORT ? null : port);
  navigate('driver');
}

/** The run's last output lines shown when it ends on its own with an error (Java's own errors go only there). */
const END_OUTPUT_LINES = 20;

async function ended(st: SimRunStatus): Promise<void> {
  if (st.stopped) {
    appendLine('The simulator stopped.', 'info');
    return;
  }
  if (st.exitCode !== 0) {
    const tail = await native.simRun.output(END_OUTPUT_LINES).catch(() => [] as string[]);
    if (tail.length) appendLine(['', 'The simulator’s last output:', ...tail].join('\n'), 'info');
  }
  const text = simExitText(st);
  appendLine(text, 'info', st.exitCode === 0 ? undefined : 'error');
  if (st.exitCode !== 0) notify(text, 'err', { title: 'The simulator ended' });
}
