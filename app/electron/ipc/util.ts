// Shared helpers for the IPC handlers: argument checks, PATH lookup, running a command to completion.
import { spawn, spawnSync, type SpawnOptions } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CommandResult } from '../../shared/ipc';
import { findGit, findOnPath, GIT_MISSING, MAC_GIT_HINT, parseXcodeSelect, toolEnv, type ToolProbe } from '../lib/toolPaths';

export { LIB, PRODUCT } from '../../shared/names';

export const isWin = process.platform === 'win32';
export const isMac = process.platform === 'darwin';

/** An IPC channel handler (arguments arrive unchecked from the renderer). */
export type Handler = (...args: unknown[]) => unknown;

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

/** A file Kinetic can run: any file on Windows (PATHEXT decides), a file with an executable bit elsewhere. */
function runnable(p: string): boolean {
  try {
    if (!fs.statSync(p).isFile()) return false;
    if (!isWin) fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Every match for an executable on PATH (Windows: tries PATHEXT; macOS: Homebrew and /usr/local first when PATH lacks them). */
export function whichAll(name: string): string[] {
  return findOnPath(name, process.platform, process.env, runnable);
}

/** Finds an executable on PATH (Windows: tries PATHEXT; macOS: also Homebrew and /usr/local, see lib/toolPaths.ts). */
export function which(name: string): string | null {
  return whichAll(name)[0] ?? null;
}

/** The real file system for lib/toolPaths.ts. */
export function toolProbe(): ToolProbe {
  return { platform: process.platform, env: process.env, home: os.homedir(), exists, isDir, listDirs, whichAll };
}

/** The environment to spawn tools with (macOS: PATH gets Homebrew and /usr/local, which Dock-started apps lack). */
export function spawnEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return toolEnv(process.platform, env);
}

let xcodeCache: { at: number; dir: string | null } | null = null;
/** Forgets the cached `xcode-select -p` answer (Refresh right after installing the Command Line Tools). */
export function resetXcodeCache(): void {
  xcodeCache = null;
}
/** macOS: the active developer folder from `xcode-select -p` (null when the Command Line Tools are missing), cached 15 s. */
export function xcodeDeveloperDir(): string | null {
  if (!isMac) return null;
  if (xcodeCache && Date.now() - xcodeCache.at < 15_000) return xcodeCache.dir;
  let dir: string | null = null;
  try {
    // xcode-select itself never opens the installer; it exits 2 when no developer folder is set.
    const r = spawnSync('/usr/bin/xcode-select', ['-p'], { encoding: 'utf8', timeout: 5000 });
    dir = parseXcodeSelect(r.status, r.stdout);
  } catch {
    dir = null;
  }
  xcodeCache = { at: Date.now(), dir };
  return dir;
}

/** git as a full path, or null with the reason (macOS: never Apple's stub, which opens an installer dialog). */
export function gitCommand(): { path: string | null; hint: string } {
  const g = findGit(toolProbe(), xcodeDeveloperDir);
  return { path: g.path, hint: g.needsCommandLineTools ? MAC_GIT_HINT : GIT_MISSING };
}

/**
 * The program to spawn for `cmd`: unchanged, except bare `git` on macOS, which becomes the git findGit chose (or an
 * error with the install hint instead of Apple's installer dialog).
 */
export function resolveCommand(cmd: string): { cmd: string } | { error: string } {
  if (!isMac || cmd !== 'git') return { cmd };
  const g = gitCommand();
  return g.path ? { cmd: g.path } : { error: g.hint };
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
    const resolved = resolveCommand(cmd);
    if ('error' in resolved) {
      finish({ ok: false, code: -1, stdout: '', stderr: resolved.error });
      return;
    }
    let child;
    try {
      const so: SpawnOptions = { cwd: opts.cwd, env: spawnEnv(opts.env ?? process.env), windowsHide: true };
      child = spawn(resolved.cmd, args, so);
    } catch (e) {
      finish({ ok: false, code: -1, stdout: '', stderr: errText(e) });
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
      const child = spawn(cmd, args, { cwd, env: spawnEnv(), detached: true, stdio: 'ignore', windowsHide: false });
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

/** `dir`, or the first of dir-2, dir-3, and so on that does not exist yet. */
export function uniqueDir(dir: string): string {
  if (!exists(dir)) return dir;
  for (let i = 2; ; i++) if (!exists(`${dir}-${i}`)) return `${dir}-${i}`;
}
