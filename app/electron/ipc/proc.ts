// Long-running processes (Gradle builds, adb install, git clone).  Each gets an id; its output is streamed to every
// window as 'proc.output' events (complete lines, several per event), then one 'proc.exit'.
import { spawn } from 'node:child_process';
import type { ProcExitEvent, ProcHandle, ProcOutputEvent } from '../../shared/ipc';
import { broadcast } from './events';
import { errText, isWin, killTree, resolveCommand, spawnEnv } from './util';

interface Running {
  pid?: number;
  label: string;
  killed: boolean;
}
const procs = new Map<string, Running>();
let counter = 0;

export function emitOutput(id: string, stream: ProcOutputEvent['stream'], text: string) {
  broadcast('proc.output', { id, stream, text } satisfies ProcOutputEvent);
}
function emitExit(id: string, code: number) {
  broadcast('proc.exit', { id, code, ok: code === 0 } satisfies ProcExitEvent);
}

/** Splits a byte stream into lines ('\n', '\r\n', or a bare '\r' as used by progress meters) and batches them. */
function lineStream(id: string, stream: 'stdout' | 'stderr') {
  let buf = '';
  let queued: string[] = [];
  let timer: NodeJS.Timeout | null = null;
  const flush = () => {
    timer = null;
    if (queued.length) emitOutput(id, stream, queued.join('\n'));
    queued = [];
  };
  return {
    push(chunk: Buffer) {
      buf += chunk.toString('utf8');
      const parts = buf.split(/\r\n|\n|\r/);
      buf = parts.pop() ?? '';
      if (parts.length) {
        queued.push(...parts);
        if (!timer) timer = setTimeout(flush, 40);
      }
    },
    end() {
      if (buf) queued.push(buf);
      buf = '';
      if (timer) clearTimeout(timer);
      flush();
    },
  };
}

export interface StartOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Shown as the first 'info' line. */
  banner?: string;
  label?: string;
  /** Called with the exit code before 'proc.exit' is sent (e.g. to add a summary line). */
  onExit?(code: number, id: string): void;
}

/** Spawns a process (no shell) and streams it.  Returns immediately with the handle.  macOS: see util.resolveCommand and spawnEnv. */
export function startProc(cmd: string, args: string[], opts: StartOptions = {}): ProcHandle {
  const id = `p${++counter}-${Date.now().toString(36)}`;
  const entry: Running = { label: opts.label ?? cmd, killed: false };
  procs.set(id, entry);
  // Defer so the renderer receives the handle before the first output line.
  setImmediate(() => {
    if (opts.banner) emitOutput(id, 'info', opts.banner);
    const resolved = resolveCommand(cmd);
    if ('error' in resolved) {
      emitOutput(id, 'stderr', resolved.error);
      procs.delete(id);
      opts.onExit?.(-1, id);
      emitExit(id, -1);
      return;
    }
    let child;
    try {
      child = spawn(resolved.cmd, args, {
        cwd: opts.cwd,
        env: spawnEnv(opts.env ?? process.env),
        windowsHide: true,
        detached: !isWin, // own process group so the whole tree can be killed
      });
    } catch (e) {
      emitOutput(id, 'stderr', errText(e));
      procs.delete(id);
      opts.onExit?.(-1, id);
      emitExit(id, -1);
      return;
    }
    entry.pid = child.pid;
    const out = lineStream(id, 'stdout');
    const err = lineStream(id, 'stderr');
    child.stdout?.on('data', (b: Buffer) => out.push(b));
    child.stderr?.on('data', (b: Buffer) => err.push(b));
    let exited = false;
    const exit = (code: number) => {
      if (exited) return;
      exited = true;
      out.end();
      err.end();
      procs.delete(id);
      if (entry.killed) emitOutput(id, 'info', 'Canceled.');
      opts.onExit?.(code, id);
      emitExit(id, code);
    };
    child.on('error', (e: NodeJS.ErrnoException) => {
      emitOutput(id, 'stderr', e.code === 'ENOENT' ? `${cmd} was not found` : e.message);
      exit(-1);
    });
    child.on('close', (code: number | null) => exit(entry.killed ? -2 : (code ?? -1)));
    // A daemon started by the process (adb server) may keep the pipes open: finish shortly after exit.
    child.on('exit', (code: number | null) => setTimeout(() => exit(entry.killed ? -2 : (code ?? -1)), 500));
  });
  return { id };
}

export function killProc(id: string) {
  const p = procs.get(id);
  if (!p) return;
  p.killed = true;
  killTree(p.pid);
}

export function killAll() {
  for (const id of [...procs.keys()]) killProc(id);
}

/** Plain words for the process labels the IPC handlers use (build.ts, adb.ts, git.ts); any other label is shown as is. */
const JOB_WORDS: Record<string, string> = {
  gradle: 'Gradle build',
  'adb install': 'Installing to the robot',
  'git clone': 'Cloning a repository',
};

/** The running builds, installs, and clones, as plain labels (window.busy).  Read-only: nothing is stopped. */
export function runningJobs(): string[] {
  return [...procs.values()].filter((p) => !p.killed).map((p) => JOB_WORDS[p.label] ?? p.label);
}
