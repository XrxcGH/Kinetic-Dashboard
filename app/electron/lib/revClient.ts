// Finds the REV Hardware Client (RHC2, or the legacy RHC1) on Windows, macOS, and Linux, behind tools.detect and
// tools.openRevHardwareClient.  Pure: every file-system and PATH read goes through the injected RevProbeEnv, so
// `node --test` can load it with a fake file system (tests/revClient.test.mjs).  No electron import.
//
// Kinetic never bundles or downloads the client; when none is found the app offers REV's download page instead.
//
// RHC2's install path is UNVERIFIED, so the search is name-based on purpose: anything named like
// "REV Hardware Client" in the usual install places.  Generation 2 when the name carries a version of 2 or more
// ("REV Hardware Client 2", "rev-hardware-client-2", "REV-Hardware-Client-2.0.1.AppImage"); otherwise generation 1.
// When both generations are installed, generation 2 wins.
import path from 'node:path';

export interface RevProbeEnv {
  platform: string; // process.platform
  env: Record<string, string | undefined>;
  home: string;
  exists(p: string): boolean;
  /** Entry names (files and folders) in a folder; [] when it is missing or unreadable. */
  listDir(p: string): string[];
  /** An executable on PATH, or null. */
  which(name: string): string | null;
  readText(p: string): string | null;
}

export interface RevClientFound {
  path: string;
  generation: 1 | 2;
  /** 'open': hand the file to the OS (.exe, .lnk, .app); 'exec': start it as a program (Linux binary or AppImage). */
  launch: 'open' | 'exec';
}

/** "REV Hardware Client", "rev-hardware-client", "REV_Hardware_Client", any case. */
const NAME = /rev[\s_-]*hardware[\s_-]*client/i;

/** True when a file or folder name looks like the REV Hardware Client. */
export function isRevClientName(name: string): boolean {
  return NAME.test(name);
}

/**
 * 2 when the text after "REV Hardware Client" in a name starts a version number of 2 or more ("2", "-2.0.1", " v3"),
 * else 1.  The number must follow a separator or "v", so an architecture tag such as "(x64)" or "win32" is not a version.
 */
export function revClientGeneration(name: string): 1 | 2 {
  const m = NAME.exec(name);
  if (!m) return 1;
  const rest = name.slice(m.index + m[0].length);
  const v = /(?:^|[\s_.\-(]v?)(\d+)/i.exec(rest);
  return v && parseInt(v[1], 10) >= 2 ? 2 : 1;
}

/** Generation 2 first, then the earliest candidate (the search order below). */
function pick(cands: RevClientFound[]): RevClientFound | null {
  return cands.find((c) => c.generation === 2) ?? cands[0] ?? null;
}

const maxGen = (...names: string[]): 1 | 2 => (names.some((n) => revClientGeneration(n) === 2) ? 2 : 1);

// ---------------------------------------------------------------- Windows

/** The five fixed RHC1 install paths Kinetic always checked. */
export function windowsLegacyPaths(e: RevProbeEnv): string[] {
  const w = path.win32;
  const local = e.env.LOCALAPPDATA || w.join(e.home, 'AppData', 'Local');
  const pf = e.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = e.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  return [
    w.join(local, 'Programs', 'rev-hardware-client', 'REV Hardware Client.exe'),
    w.join(local, 'Programs', 'REV Hardware Client', 'REV Hardware Client.exe'),
    w.join(pf, 'REV Robotics', 'REV Hardware Client', 'REV Hardware Client.exe'),
    w.join(pf, 'REV Hardware Client', 'REV Hardware Client.exe'),
    w.join(pf86, 'REV Robotics', 'REV Hardware Client', 'REV Hardware Client.exe'),
  ];
}

/** The program .exe inside an install folder: one named like the client, else the only other non-uninstaller .exe. */
function exeIn(e: RevProbeEnv, dir: string): string | null {
  const exes = e.listDir(dir).filter((n) => /\.exe$/i.test(n) && !/^uninst/i.test(n));
  const named = exes.find(isRevClientName);
  if (named) return named;
  return exes.length === 1 ? exes[0] : null;
}

function findWindows(e: RevProbeEnv): RevClientFound | null {
  const w = path.win32;
  const cands: RevClientFound[] = [];
  const seen = new Set<string>();
  const add = (p: string, generation: 1 | 2) => {
    const key = p.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    cands.push({ path: p, generation, launch: 'open' });
  };

  for (const p of windowsLegacyPaths(e)) if (e.exists(p)) add(p, 1);

  // Install folders named like the client, one level down (and under a "REV Robotics" vendor folder).
  const local = e.env.LOCALAPPDATA || w.join(e.home, 'AppData', 'Local');
  const roots = [w.join(local, 'Programs'), e.env.ProgramFiles || 'C:\\Program Files', e.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'];
  for (const root of roots) {
    for (const base of [root, w.join(root, 'REV Robotics')]) {
      for (const folder of e.listDir(base).filter(isRevClientName)) {
        const dir = w.join(base, folder);
        const exe = exeIn(e, dir);
        if (exe) add(w.join(dir, exe), maxGen(folder, exe));
      }
    }
  }

  // Start-menu shortcuts (.lnk), in Programs and one folder down.
  const appData = e.env.APPDATA || w.join(e.home, 'AppData', 'Roaming');
  const programData = e.env.ProgramData || e.env.ALLUSERSPROFILE || 'C:\\ProgramData';
  for (const base of [appData, programData]) {
    const menu = w.join(base, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    const dirs = [menu, ...e.listDir(menu).filter((n) => !/\.(lnk|url|ini)$/i.test(n)).map((n) => w.join(menu, n))];
    for (const dir of dirs) {
      for (const n of e.listDir(dir)) if (/\.lnk$/i.test(n) && isRevClientName(n) && !/^uninst/i.test(n)) add(w.join(dir, n), maxGen(n));
    }
  }
  return pick(cands);
}

// ---------------------------------------------------------------- macOS

function findMac(e: RevProbeEnv): RevClientFound | null {
  const p = path.posix;
  const cands: RevClientFound[] = [];
  for (const dir of ['/Applications', p.join(e.home, 'Applications')]) {
    for (const n of e.listDir(dir)) {
      if (/\.app$/i.test(n) && /^rev[\s_-]*hardware[\s_-]*client/i.test(n)) cands.push({ path: p.join(dir, n), generation: revClientGeneration(n), launch: 'open' });
    }
  }
  return pick(cands);
}

// ---------------------------------------------------------------- Linux

/** Name= and the first token of Exec= from the [Desktop Entry] group of a .desktop file. */
export function parseDesktopEntry(text: string): { name: string | null; exec: string | null } {
  let group = '';
  let name: string | null = null;
  let exec: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const g = /^\[(.+)\]$/.exec(line);
    if (g) {
      group = g[1];
      continue;
    }
    if (group !== 'Desktop Entry') continue;
    const kv = /^([A-Za-z]+)\s*=\s*(.*)$/.exec(line);
    if (!kv) continue;
    if (kv[1] === 'Name' && name === null) name = kv[2].trim();
    if (kv[1] === 'Exec' && exec === null) {
      const v = kv[2].trim();
      const q = /^"((?:[^"\\]|\\.)*)"/.exec(v);
      exec = q ? q[1].replace(/\\(.)/g, '$1') : (v.split(/\s+/)[0] ?? '');
      if (!exec) exec = null;
    }
  }
  return { name, exec };
}

function findLinux(e: RevProbeEnv): RevClientFound | null {
  const p = path.posix;
  const cands: RevClientFound[] = [];
  for (const bin of ['rev-hardware-client-2', 'rev-hardware-client', 'REV-Hardware-Client']) {
    const hit = e.which(bin);
    if (hit) cands.push({ path: hit, generation: maxGen(bin, p.basename(hit)), launch: 'exec' });
  }
  for (const dir of ['/usr/share/applications', p.join(e.home, '.local', 'share', 'applications')]) {
    for (const n of e.listDir(dir)) {
      if (!/\.desktop$/i.test(n)) continue;
      const text = e.readText(p.join(dir, n));
      if (!text) continue;
      const { name, exec } = parseDesktopEntry(text);
      if (!name || !exec || !isRevClientName(name)) continue;
      // A path must still exist (a stale entry after an uninstall is skipped); a bare name must be on PATH.
      const prog = exec.includes('/') ? (e.exists(exec) ? exec : null) : e.which(exec);
      if (!prog) continue;
      cands.push({ path: prog, generation: maxGen(name, n, p.basename(prog)), launch: 'exec' });
    }
  }
  const apps = p.join(e.home, 'Applications');
  for (const n of e.listDir(apps)) {
    if (/\.appimage$/i.test(n) && isRevClientName(n)) cands.push({ path: p.join(apps, n), generation: revClientGeneration(n), launch: 'exec' });
  }
  return pick(cands);
}

/** The installed REV Hardware Client (generation 2 preferred), or null. */
export function findRevHardwareClient(e: RevProbeEnv): RevClientFound | null {
  if (e.platform === 'win32') return findWindows(e);
  if (e.platform === 'darwin') return findMac(e);
  if (e.platform === 'linux') return findLinux(e);
  return null;
}
