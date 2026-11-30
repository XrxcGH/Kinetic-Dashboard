// Shared helpers for the IPC handlers: argument checks, PATH lookup, running a command to completion.
import { spawn, type SpawnOptions } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { CommandResult } from '../../shared/ipc';

export const isWin = process.platform === 'win32';
export const isMac = process.platform === 'darwin';

/** Library id used in robot-library paths (com/<LIB>/..., <LIB>.gradle). */
export const LIB = 'kinetic';
/** User-visible product name. */
export const PRODUCT = 'Kinetic';

// ---------------------------------------------------------------- argument validation
export function str(v: unknown, what: string): string {
  if (typeof v !== 'string') throw new Error(`${what} must be a string`);
  return v;
}
export function optStr(v: unknown, what: string): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  return str(v, what);
}
/** An absolute path (string, no NUL). */
export function absPath(v: unknown, what: string): string {
  const p = str(v, what);
  if (!p || p.includes('\0')) throw new Error(`${what} is empty or invalid`);
  if (!path.isAbsolute(p)) throw new Error(`${what} must be an absolute path: ${p}`);
  return path.normalize(p);
}
/** A command-line argument that must not be read as an option by git/adb (no leading '-'). */
export function notOption(v: unknown, what: string): string {
  const s = str(v, what).trim();
  if (!s || s.startsWith('-') || s.includes('\0') || /[\r\n]/.test(s)) throw new Error(`${what} is invalid: ${s}`);
  return s;
}

// ---------------------------------------------------------------- files
export function exists(p: string): boolean {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}
export function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
export function listDirs(p: string): string[] {
  try {
    return fs
      .readdirSync(p, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(p, d.name));
  } catch {
    return [];
  }
}
export function readTextSafe(p: string): string | null {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

/** Finds an executable on PATH (Windows: tries PATHEXT). */
export function which(name: string): string | null {
  const dirs = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  const exts = isWin ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').map((e) => e.toLowerCase()) : [''];
  for (const d of dirs) {
    for (const e of exts) {
      const p = path.join(d.replace(/^"|"$/g, ''), name + e);
      try {
        if (fs.statSync(p).isFile()) return p;
      } catch {
        /* next */
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------- commands
export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  input?: string;
}

/** Runs a command (no shell) to completion and collects its output. Never rejects. */
export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<CommandResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let done = false;
    const finish = (r: CommandResult) => {
      if (done) return;
      done = true;
      resolve(r);
    };
    let child;
    try {
      const so: SpawnOptions = { cwd: opts.cwd, env: opts.env ?? process.env, windowsHide: true };
      child = spawn(cmd, args, so);
    } catch (e) {
      finish({ ok: false, code: -1, stdout: '', stderr: String(e instanceof Error ? e.message : e) });
      return;
    }
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          killTree(child.pid);
          finish({ ok: false, code: -1, stdout, stderr: stderr + `\n${path.basename(cmd)} timed out after ${Math.round(opts.timeoutMs! / 1000)} s` });
        }, opts.timeoutMs)
      : null;
    child.stdout?.on('data', (b: Buffer) => {
      if (stdout.length < 4_000_000) stdout += b.toString('utf8');
    });
    child.stderr?.on('data', (b: Buffer) => {
      if (stderr.length < 4_000_000) stderr += b.toString('utf8');
    });
    if (opts.input != null) child.stdin?.end(opts.input);
    child.on('error', (e: NodeJS.ErrnoException) => {
      if (timer) clearTimeout(timer);
      finish({ ok: false, code: -1, stdout, stderr: e.code === 'ENOENT' ? `${cmd} was not found` : e.message });
    });
    const onEnd = (code: number | null) => {
      if (timer) clearTimeout(timer);
      finish({ ok: code === 0, code: code ?? -1, stdout, stderr });
    };
    child.on('close', onEnd);
    // A daemon started by the command (adb server, Gradle daemon) can inherit stdout and keep the pipe open,
    // so 'close' would never come: finish shortly after the process itself exits.
    child.on('exit', (code: number | null) => setTimeout(() => onEnd(code), 300));
  });
}

/** Kills a process and all its children. */
export function killTree(pid: number | undefined) {
  if (!pid) return;
  if (isWin) {
    try {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } catch {
      /* ignore */
    }
  } else {
    try {
      process.kill(-pid, 'SIGTERM'); // the process group (spawned detached)
    } catch {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        /* ignore */
      }
    }
  }
}

/** Starts a GUI program detached from Kinetic (it keeps running when Kinetic quits). */
export function launchDetached(cmd: string, args: string[], cwd?: string): Promise<CommandResult> {
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, args, { cwd, detached: true, stdio: 'ignore', windowsHide: false });
      child.once('error', (e) => resolve({ ok: false, code: -1, stdout: '', stderr: e.message }));
      child.once('spawn', () => {
        child.unref();
        resolve({ ok: true, code: 0, stdout: `Started ${path.basename(cmd)}`, stderr: '' });
      });
    } catch (e) {
      resolve({ ok: false, code: -1, stdout: '', stderr: String(e) });
    }
  });
}

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
