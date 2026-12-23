// Finds an installed AdvantageScope on Windows, macOS, and Linux, behind tools.findAdvantageScope (item 11 S11,
// INTEROP-SPEC §6.6 T27).  Pure: every file-system and PATH read goes through the injected probe (the same shape as the
// REV Hardware Client finder's), so `node --test` can load it with a fake file system
// (tests/interop/advantageScopeOpen.test.mjs).  No electron import.
//
// Kinetic never bundles, downloads, or starts AdvantageScope itself: "Open in AdvantageScope" hands the .wpilog file
// to the OS (shell.openPath) when this finds one, and otherwise shows the file in its folder.
//
// The install paths are UNVERIFIED, so the search is name-based on purpose: anything named like "AdvantageScope" in
// the usual install places, plus the copy the WPILib installer puts in its yearly folder (newest year first).  The
// stand-alone install wins over a WPILib copy; the found path is only used to decide whether to open or reveal.
import path from 'node:path';
import { parseDesktopEntry, type RevProbeEnv } from './revClient.ts';

/** The probe: platform, environment, home folder, and file-system reads (shared with the REV Hardware Client finder). */
export type AdvantageScopeProbe = RevProbeEnv;

/** "AdvantageScope", "advantagescope", "Advantage Scope", "advantage-scope", any case. */
const NAME = /advantage[\s_-]*scope/i;

/** True when a file or folder name looks like AdvantageScope. */
export function isAdvantageScopeName(name: string): boolean {
  return NAME.test(name);
}

/** An uninstaller, updater, or helper program, never AdvantageScope itself. */
const NOT_THE_APP = /^(uninst|update|elevate)|helper/i;

/** The WPILib year folders under `root` ("2025", "2026"), newest first. */
function wpilibYears(e: AdvantageScopeProbe, root: string): string[] {
  return e
    .listDir(root)
    .filter((n) => /^\d{4}$/.test(n))
    .sort((a, b) => Number(b) - Number(a));
}

// ---------------------------------------------------------------- Windows

/** The program .exe in an install folder: one named like AdvantageScope, else the only other program .exe. */
function exeIn(e: AdvantageScopeProbe, dir: string): string | null {
  const exes = e.listDir(dir).filter((n) => /\.exe$/i.test(n) && !NOT_THE_APP.test(n));
  return exes.find(isAdvantageScopeName) ?? (exes.length === 1 ? exes[0] : null);
}

function findWindows(e: AdvantageScopeProbe): string | null {
  const w = path.win32;
  const local = e.env.LOCALAPPDATA || w.join(e.home, 'AppData', 'Local');
  const roots = [w.join(local, 'Programs'), e.env.ProgramFiles || 'C:\\Program Files', e.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'];
  // Install folders named like AdvantageScope, one level down.
  for (const root of roots) {
    for (const folder of e.listDir(root).filter(isAdvantageScopeName)) {
      const dir = w.join(root, folder);
      const exe = exeIn(e, dir);
      if (exe) return w.join(dir, exe);
    }
  }
  // The WPILib copy: <Public>\wpilib\<year>\advantagescope\AdvantageScope (WPILib).exe.
  const wpilib = w.join(e.env.PUBLIC || 'C:\\Users\\Public', 'wpilib');
  for (const year of wpilibYears(e, wpilib)) {
    const dir = w.join(wpilib, year, 'advantagescope');
    const exe = exeIn(e, dir);
    if (exe) return w.join(dir, exe);
  }
  // Start-menu shortcuts (.lnk), in Programs and one folder down.
  const appData = e.env.APPDATA || w.join(e.home, 'AppData', 'Roaming');
  const programData = e.env.ProgramData || e.env.ALLUSERSPROFILE || 'C:\\ProgramData';
  for (const base of [appData, programData]) {
    const menu = w.join(base, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    const dirs = [menu, ...e.listDir(menu).filter((n) => !/\.(lnk|url|ini)$/i.test(n)).map((n) => w.join(menu, n))];
    for (const dir of dirs) {
      const lnk = e.listDir(dir).find((n) => /\.lnk$/i.test(n) && isAdvantageScopeName(n) && !NOT_THE_APP.test(n));
      if (lnk) return w.join(dir, lnk);
    }
  }
  return null;
}

// ---------------------------------------------------------------- macOS

function findMac(e: AdvantageScopeProbe): string | null {
  const p = path.posix;
  const appIn = (dir: string) => e.listDir(dir).find((n) => /\.app$/i.test(n) && /^advantage[\s_-]*scope/i.test(n));
  for (const dir of ['/Applications', p.join(e.home, 'Applications')]) {
    const app = appIn(dir);
    if (app) return p.join(dir, app);
  }
  const wpilib = p.join(e.home, 'wpilib');
  for (const year of wpilibYears(e, wpilib)) {
    const dir = p.join(wpilib, year, 'advantagescope');
    const app = appIn(dir);
    if (app) return p.join(dir, app);
  }
  return null;
}

// ---------------------------------------------------------------- Linux

function findLinux(e: AdvantageScopeProbe): string | null {
  const p = path.posix;
  for (const bin of ['advantagescope', 'AdvantageScope']) {
    const hit = e.which(bin);
    if (hit) return hit;
  }
  for (const dir of ['/usr/share/applications', p.join(e.home, '.local', 'share', 'applications')]) {
    for (const n of e.listDir(dir)) {
      if (!/\.desktop$/i.test(n)) continue;
      const text = e.readText(p.join(dir, n));
      if (!text) continue;
      const { name, exec } = parseDesktopEntry(text);
      if (!name || !exec || !isAdvantageScopeName(name)) continue;
      // A path must still exist (a stale entry after an uninstall is skipped); a bare name must be on PATH.
      const prog = exec.includes('/') ? (e.exists(exec) ? exec : null) : e.which(exec);
      if (prog) return prog;
    }
  }
  const appImageIn = (dir: string) => e.listDir(dir).find((n) => /\.appimage$/i.test(n) && isAdvantageScopeName(n));
  const apps = p.join(e.home, 'Applications');
  const own = appImageIn(apps);
  if (own) return p.join(apps, own);
  const wpilib = p.join(e.home, 'wpilib');
  for (const year of wpilibYears(e, wpilib)) {
    const dir = p.join(wpilib, year, 'advantagescope');
    const image = appImageIn(dir);
    if (image) return p.join(dir, image);
    const bin = e.listDir(dir).find((n) => /^advantagescope$/i.test(n));
    if (bin) return p.join(dir, bin);
  }
  return null;
}

/** The installed AdvantageScope program (absolute path), or null when none is found. */
export function findAdvantageScope(e: AdvantageScopeProbe): string | null {
  if (e.platform === 'win32') return findWindows(e);
  if (e.platform === 'darwin') return findMac(e);
  if (e.platform === 'linux') return findLinux(e);
  return null;
}
