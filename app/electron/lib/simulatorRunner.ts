// Runs the shipped simulator as one child process that Kinetic owns.  Everything outside is injected (the process, the
// port check, the Java search), so tests drive it without Java.  electron/ipc/simulator.ts supplies the real ones.
import path from 'node:path';
import type { JdkInfo, SimulatorStatus } from '../../shared/ipc';
import { NO_JAVA_TEXT, SIM_MISSING_TEXT, SIM_STOPPED_TEXT, isPortBusyLine, isReadyLine, javaFolderText, portsBusyText, simCommand, simJavas, startFailedText } from './simulator.ts';

/** The parts of a ChildProcess the runner uses. */
export interface SimChild {
  stdout: { on(event: 'data', cb: (b: Buffer) => void): unknown } | null;
  stderr: { on(event: 'data', cb: (b: Buffer) => void): unknown } | null;
  on(event: 'error', cb: (e: Error) => void): unknown;
  on(event: 'exit', cb: (code: number | null) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
}

export interface SimulatorDeps {
  /** The Java installs found, best first. */
  javas(): JdkInfo[];
  /** resources/simulator, and whether the jar is there. */
  resources: string;
  installed(): boolean;
  /** The simulator's own folder (made when missing). */
  storage(): string;
  /** The ports to use, in order. */
  ports: readonly number[];
  portInUse(port: number): Promise<boolean>;
  /** `env` is added to the app's own environment. */
  spawn(java: string, args: string[], cwd: string, env: Record<string, string>): SimChild;
  platform: string;
  onStatus(s: SimulatorStatus): void;
  /** How long the server may take to answer (a cold Java start on a slow laptop takes several seconds). */
  readyMs?: number;
  /** How long a stop may take before the process is ended the hard way. */
  stopMs?: number;
}

const OFF: SimulatorStatus = { state: 'off', port: null, error: null };
const TAIL_LINES = 40;

export function createSimulator(deps: SimulatorDeps) {
  const readyMs = deps.readyMs ?? 30_000;
  const stopMs = deps.stopMs ?? 3_000;
  let status = OFF;
  let child: SimChild | null = null;
  /** Set by stop(): the exit that follows is not a failure. */
  let stopping = false;
  /** Resolves once the running child is gone. */
  let gone: Promise<void> = Promise.resolve();

  const set = (s: SimulatorStatus) => {
    status = s;
    deps.onStatus(s);
    return s;
  };
  const fail = (kind: NonNullable<SimulatorStatus['error']>['kind'], text: string) => set({ state: 'off', port: null, error: { kind, text } });

  /** One try with one Java: 'ready', or why it ended first. */
  function attempt(java: JdkInfo, port: number): Promise<'ready' | 'busy' | { failed: string }> {
    return new Promise((resolve) => {
      const tail: string[] = [];
      let ready = false;
      let ended = false;
      let release = () => {};
      gone = new Promise((r) => {
        release = r;
      });
      const bin = (deps.platform === 'win32' ? path.win32 : path.posix).join(java.path, 'bin', deps.platform === 'win32' ? 'java.exe' : 'java');
      const run = simCommand({ resources: deps.resources, storage: deps.storage(), port });
      const proc = deps.spawn(bin, run.args, run.cwd, run.env);
      child = proc;
      const timer = setTimeout(() => {
        tail.push(`No answer after ${Math.round(readyMs / 1000)} s.`);
        proc.kill('SIGKILL');
      }, readyMs);
      const end = () => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        if (child === proc) child = null;
        release();
        if (!ready) return resolve(tail.some(isPortBusyLine) ? 'busy' : { failed: javaFolderText(java.path, tail) ?? startFailedText(tail) });
        if (stopping) set(OFF);
        else fail('stopped', SIM_STOPPED_TEXT);
      };
      // Read for as long as it runs: a full pipe would stop the simulator.
      const reader = () => {
        let partial = '';
        return (b: Buffer) => {
          const lines = (partial + b.toString('utf8')).split(/\r?\n/);
          partial = lines.pop() ?? '';
          for (const line of lines) {
            if (line.trim()) tail.push(line);
            if (!ready && isReadyLine(line)) {
              ready = true;
              clearTimeout(timer);
              resolve('ready');
            }
          }
          if (tail.length > TAIL_LINES) tail.splice(0, tail.length - TAIL_LINES);
        };
      };
      proc.stdout?.on('data', reader());
      proc.stderr?.on('data', reader());
      proc.on('error', (e) => {
        tail.push(e.message);
        end();
      });
      // The last output can come just after the exit.
      proc.on('exit', () => setTimeout(end, 50));
    });
  }

  async function start(): Promise<SimulatorStatus> {
    if (status.state !== 'off') return status;
    stopping = false;
    set({ state: 'starting', port: null, error: null });
    try {
      if (!deps.installed()) return fail('failed', SIM_MISSING_TEXT);
      const javas = simJavas(deps.javas());
      if (!javas.length) return fail('noJava', NO_JAVA_TEXT);
      let port: number | null = null;
      for (const p of deps.ports) {
        if (!(await deps.portInUse(p))) {
          port = p;
          break;
        }
      }
      if (stopping) return set(OFF);
      if (port == null) return fail('portBusy', portsBusyText(deps.ports));
      let failed = '';
      // A Java install can be broken (its folder is there, but it does not run): the next one gets a try.
      for (const java of javas) {
        const r = await attempt(java, port);
        if (stopping) return child ? status : set(OFF);
        if (r === 'ready') return set({ state: 'running', port, error: null });
        if (r === 'busy') return fail('portBusy', portsBusyText(deps.ports));
        failed ||= r.failed;
      }
      return fail('failed', failed);
    } catch (e) {
      return fail('failed', startFailedText([e instanceof Error ? e.message : String(e)]));
    }
  }

  /** Stops it, and resolves once the process is gone. */
  async function stop(): Promise<SimulatorStatus> {
    stopping = true;
    const proc = child;
    if (proc) {
      proc.kill();
      const hard = setTimeout(() => proc.kill('SIGKILL'), stopMs);
      await gone;
      clearTimeout(hard);
    }
    return status.state === 'off' ? status : set(OFF);
  }

  /** Kinetic is quitting: ends it now, without waiting. */
  function kill() {
    stopping = true;
    child?.kill('SIGKILL');
  }

  return { start, stop, kill, status: () => status };
}
