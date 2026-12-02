// tools.*: find JDKs, the Android SDK / adb, git, Android Studio, VS Code, REV Hardware Client.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { shell } from 'electron';
import type { CommandResult, JdkInfo, ToolsInfo } from '../../shared/ipc';
import { sortJdks } from '../lib/parse';
import { findRevHardwareClient, type RevProbeEnv } from '../lib/revClient';
import { getSettings } from './settings';
import { absPath, exists, isDir, isMac, isWin, launchDetached, listDirs, readTextSafe, which } from './util';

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

function findJdks(): JdkInfo[] {
  const cands: [string, string][] = [];
  const add = (dir: string, source: string) => cands.push([dir, source]);
  const home = os.homedir();
  if (isWin) {
    const pf = [process.env.ProgramFiles || 'C:\\Program Files', process.env['ProgramFiles(x86)']].filter(Boolean) as string[];
    for (const p of pf) {
      for (const d of listDirs(path.join(p, 'Eclipse Adoptium'))) add(d, 'Adoptium');
      for (const d of listDirs(path.join(p, 'Microsoft')).filter((d) => /jdk-/i.test(path.basename(d)))) add(d, 'Microsoft');
      for (const d of listDirs(path.join(p, 'Zulu'))) add(d, 'Zulu');
      for (const d of listDirs(path.join(p, 'Amazon Corretto'))) add(d, 'Corretto');
      for (const d of listDirs(path.join(p, 'Java'))) add(d, 'Oracle');
    }
  } else if (isMac) {
    for (const d of listDirs('/Library/Java/JavaVirtualMachines')) add(path.join(d, 'Contents', 'Home'), 'System');
  } else {
    for (const d of listDirs('/usr/lib/jvm')) add(d, 'System');
  }
  if (process.env.JAVA_HOME) add(process.env.JAVA_HOME, 'JAVA_HOME');
  const javaOnPath = which('java');
  if (javaOnPath) {
    let real = javaOnPath;
    try {
      real = fs.realpathSync(javaOnPath);
    } catch {
      /* keep */
    }
    add(path.dirname(path.dirname(real)), 'PATH');
  }
  for (const d of listDirs(path.join(home, '.gradle', 'jdks'))) {
    // toolchain folders sometimes nest the JDK one level deeper
    add(d, 'Gradle toolchain');
    for (const sub of listDirs(d)) add(sub, 'Gradle toolchain');
  }
  for (const s of androidStudioDirs()) add(isMac ? path.join(s, 'Contents', 'jbr', 'Contents', 'Home') : path.join(s, 'jbr'), 'Android Studio');

  const seen = new Set<string>();
  const out: JdkInfo[] = [];
  for (const [dir, source] of cands) {
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key)) continue;
    const j = readJdk(dir, source);
    if (j) {
      seen.add(key);
      out.push(j);
    }
  }
  return sortJdks(out);
}

function androidStudioDirs(): string[] {
  if (isWin) {
    const roots = [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Android'), path.join(process.env.LOCALAPPDATA || '', 'Programs')];
    const out: string[] = [];
    for (const r of roots) out.push(...listDirs(r).filter((d) => /^Android Studio/i.test(path.basename(d))));
    return out.sort((a, b) => path.basename(a).length - path.basename(b).length || a.localeCompare(b));
  }
  if (isMac) return ['/Applications/Android Studio.app'].filter(isDir);
  return ['/opt/android-studio', path.join(os.homedir(), 'android-studio')].filter(isDir);
}

function studioExe(): string | null {
  for (const d of androidStudioDirs()) {
    const exe = isWin ? path.join(d, 'bin', 'studio64.exe') : isMac ? d : path.join(d, 'bin', 'studio.sh');
    if (exists(exe)) return exe;
  }
  return null;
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
  const cands = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    projectDir ? sdkFromLocalProperties(projectDir) : null,
    isWin ? path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk') : null,
    isMac ? path.join(os.homedir(), 'Library', 'Android', 'sdk') : null,
    !isWin && !isMac ? path.join(os.homedir(), 'Android', 'Sdk') : null,
  ];
  for (const c of cands) if (c && isDir(c)) return c;
  return null;
}

function findVsCode(): string | null {
  if (isWin) {
    const cli = which('code');
    if (cli) {
      const exe = path.join(path.dirname(path.dirname(cli)), 'Code.exe');
      if (exists(exe)) return exe;
    }
    for (const p of [
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft VS Code', 'Code.exe'),
    ])
      if (exists(p)) return p;
    return null;
  }
  return which('code') ?? (isMac && exists('/Applications/Visual Studio Code.app') ? '/Applications/Visual Studio Code.app' : null);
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
  const jdks = findJdks();
  const recommended = jdks.find((j) => j.major === 17) ?? jdks.find((j) => j.major === 21) ?? jdks[0] ?? null;
  const sdk = findSdk();
  const adbName = isWin ? 'adb.exe' : 'adb';
  const adb = sdk && exists(path.join(sdk, 'platform-tools', adbName)) ? path.join(sdk, 'platform-tools', adbName) : which('adb');
  const rev = findRevHardwareClient(revProbeEnv());
  const info: ToolsInfo = {
    jdks,
    recommendedJdk: recommended?.path ?? null,
    androidSdk: sdk,
    adb,
    git: which('git'),
    androidStudio: studioExe(),
    vscode: findVsCode(),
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
