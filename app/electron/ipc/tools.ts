// tools.*: find JDKs, the Android SDK / adb, git, Android Studio, VS Code, REV Hardware Client, AdvantageScope.  The
// search places for Windows, macOS, and Linux are in electron/lib/toolPaths.ts, revClient.ts, and advantageScope.ts
// (pure, unit-tested); this file supplies the real file system.
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { shell } from 'electron';
import type { CommandResult, JdkInfo, ToolsInfo } from '../../shared/ipc';
import { findAdvantageScope as findAdvantageScopeIn } from '../lib/advantageScope';
import { sortJdks } from '../lib/parse';
import { findRevHardwareClient, type RevProbeEnv } from '../lib/revClient';
import { findAdb, findAndroidSdk, findAndroidStudio, findVsCode, jdkCandidates, macJvmRoots, parseJavaHomeList } from '../lib/toolPaths';
import { getSettings } from './settings';
import { absPath, exists, gitCommand, isMac, isWin, launchDetached, listDirs, readTextSafe, resetXcodeCache, toolProbe, which } from './util';

/** JAVA_VERSION from a JDK's `release` file. */
export function readJdk(home: string, source: string): JdkInfo | null {
  const release = readTextSafe(path.join(home, 'release'));
  const javaBin = path.join(home, 'bin', isWin ? 'java.exe' : 'java');
  if (!release || !exists(javaBin)) return null;
  const m = /^JAVA_VERSION="?([^"\r\n]+)"?/m.exec(release);
  if (!m) return null;
  const version = m[1];
  const major = version.startsWith('1.') ? parseInt(version.split('.')[1], 10) : parseInt(version, 10);
  return { path: home, version, major: Number.isFinite(major) ? major : 0, source };
}

/** macOS: the JDK homes `/usr/libexec/java_home -V` lists, only when a JavaVirtualMachines folder has a bundle. */
function javaHomeList(): string[] {
  if (!isMac || !exists('/usr/libexec/java_home')) return [];
  if (!macJvmRoots(os.homedir()).some((r) => listDirs(r).length > 0)) return [];
  try {
    const r = spawnSync('/usr/libexec/java_home', ['-V'], { encoding: 'utf8', timeout: 5000 });
    return parseJavaHomeList(`${r.stdout ?? ''}\n${r.stderr ?? ''}`);
  } catch {
    return [];
  }
}

function findJdks(): JdkInfo[] {
  const javaOnPath = which('java');
  let javaDir: string | null = null;
  if (javaOnPath) {
    let real = javaOnPath;
    try {
      real = fs.realpathSync(javaOnPath);
    } catch {
      /* keep */
    }
    javaDir = path.dirname(path.dirname(real));
  }
  const cands = jdkCandidates(toolProbe(), { javaHomeList: javaHomeList(), javaOnPath: javaDir });

  const seen = new Set<string>();
  const out: JdkInfo[] = [];
  for (const [dir, source] of cands) {
    // macOS and Linux: the real folder, so a Homebrew link and its target (or a JDK linked into
    // /Library/Java/JavaVirtualMachines) count once.
    let key = path.resolve(dir);
    if (!isWin) {
      try {
        key = fs.realpathSync(key);
      } catch {
        /* keep */
      }
    }
    key = key.toLowerCase();
    if (seen.has(key)) continue;
    const j = readJdk(dir, source);
    if (j) {
      seen.add(key);
      out.push(j);
    }
  }
  return sortJdks(out);
}

/** sdk.dir from a project's local.properties (escaped like C\:\\Users\\...). */
export function sdkFromLocalProperties(projectDir: string): string | null {
  const t = readTextSafe(path.join(projectDir, 'local.properties'));
  const m = t && /^\s*sdk\.dir\s*=\s*(.+)$/m.exec(t);
  if (!m) return null;
  return m[1].trim().replace(/\\:/g, ':').replace(/\\\\/g, '\\');
}

function findSdk(): string | null {
  const projectDir = typeof getSettings().projectDir === 'string' ? (getSettings().projectDir as string) : '';
  return findAndroidSdk(toolProbe(), projectDir ? sdkFromLocalProperties(projectDir) : null);
}

/** The real file system and PATH for the REV Hardware Client finder (electron/lib/revClient.ts). */
function revProbeEnv(): RevProbeEnv {
  return {
    platform: process.platform,
    env: process.env,
    home: os.homedir(),
    exists,
    listDir: (p) => {
      try {
        return fs.readdirSync(p);
      } catch {
        return [];
      }
    },
    which,
    readText: readTextSafe,
  };
}

let cache: { at: number; info: ToolsInfo } | null = null;

export function detectTools(force = false): ToolsInfo {
  if (!force && cache && Date.now() - cache.at < 15_000) return cache.info;
  if (force) resetXcodeCache();
  const jdks = findJdks();
  const recommended = jdks.find((j) => j.major === 17) ?? jdks.find((j) => j.major === 21) ?? jdks[0] ?? null;
  const sdk = findSdk();
  const probe = toolProbe();
  const rev = findRevHardwareClient(revProbeEnv());
  const info: ToolsInfo = {
    jdks,
    recommendedJdk: recommended?.path ?? null,
    androidSdk: sdk,
    adb: findAdb(probe, sdk),
    // macOS: never Apple's /usr/bin/git stub without the Command Line Tools (see lib/toolPaths.ts findGit).
    git: gitCommand().path,
    androidStudio: findAndroidStudio(probe),
    vscode: findVsCode(probe, (p) => fs.realpathSync(p)),
    revHardwareClient: rev?.path ?? null,
    revHardwareClientGeneration: rev?.generation ?? null,
  };
  cache = { at: Date.now(), info };
  return info;
}

export async function openInAndroidStudio(dirArg: unknown): Promise<CommandResult> {
  const dir = absPath(dirArg, 'dir');
  const exe = detectTools().androidStudio;
  if (!exe) return { ok: false, code: -1, stdout: '', stderr: 'Android Studio was not found.' };
  if (isMac) return launchDetached('open', ['-a', exe, dir]);
  return launchDetached(exe, [dir], dir);
}

export async function openInVSCode(dirArg: unknown): Promise<CommandResult> {
  const dir = absPath(dirArg, 'dir');
  const exe = detectTools().vscode;
  if (!exe) return { ok: false, code: -1, stdout: '', stderr: 'VS Code was not found.' };
  if (isMac && exe.endsWith('.app')) return launchDetached('open', ['-a', exe, dir]);
  return launchDetached(exe, [dir], dir);
}

/**
 * Starts the REV Hardware Client (RHC2 preferred): .exe, .lnk, and .app through the OS; a Linux program or AppImage as
 * a detached process.  Searches again, so a client installed while Kinetic runs is found.
 */
export async function openRevHardwareClient(): Promise<CommandResult> {
  const rev = findRevHardwareClient(revProbeEnv());
  if (!rev) return { ok: false, code: -1, stdout: '', stderr: 'REV Hardware Client was not found.' };
  if (rev.launch === 'exec') return launchDetached(rev.path, []);
  const err = await shell.openPath(rev.path);
  if (err) return { ok: false, code: -1, stdout: '', stderr: err };
  return { ok: true, code: 0, stdout: `Started ${path.basename(rev.path)}`, stderr: '' };
}

/** tools.findAdvantageScope: searches again each time, so a copy installed while Kinetic runs is found. */
export async function findAdvantageScope(): Promise<string | null> {
  return findAdvantageScopeIn(revProbeEnv());
}
