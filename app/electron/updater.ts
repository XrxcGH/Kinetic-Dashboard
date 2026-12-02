// Auto-update from GitHub Releases (electron-updater, NSIS installer only).
//
// Feed: the GitHub provider XrxcGH/Kinetic-Dashboard from resources/app-update.yml (written by electron-builder from
// package.json build.publish; the repository is public, so the app reads releases anonymously and never holds a
// token).  KINETIC_UPDATE_URL=http://localhost:5299/ switches to the generic provider for local tests (a folder
// with latest.yml, the installer, and its .blockmap).
//
// Schedule: a check 10 s after start and every 4 hours.  Offline, rate-limited, and "no release yet" checks are
// logged only.  The download starts by itself (setting updateAutoDownload, on by default); the update installs on
// "Restart and update" or when Kinetic quits.  Beta updates (setting updateBeta) also accept GitHub pre-releases.
// Downgrades never happen.  Everything is logged to <userData>/logs/updater.log.
//
// Code signing: builds are unsigned today, so Windows SmartScreen asks once per new installer.  electron-updater
// checks the publisher's signature only when app-update.yml has a publisherName, which electron-builder writes when
// signing is configured (win.signtoolOptions / CSC_LINK).  Leave verifyUpdateCodeSignature at its default: with
// signing configured, an update signed by someone else is refused.
import { app, BrowserWindow, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import fs from 'node:fs';
import path from 'node:path';
import type { LibraryVersions, UpdateStatus } from '../shared/ipc';
import { compareVersions, extractVersion, isVersion } from '../shared/semver';
import { getSettings, setSettings, appInfo } from './ipc/appHandlers';
import { UpdateController } from './lib/updateLogic';
import { optStr, readTextSafe } from './ipc/util';

export const RELEASES_URL = 'https://github.com/XrxcGH/Kinetic-Dashboard/releases';
const FIRST_CHECK_MS = 10_000;
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
const LOG_MAX_BYTES = 1_000_000;

// ------------------------------------------------------------------------------------------------ log file

let logPath = '';
function logFile(): string {
  if (!logPath) logPath = path.join(app.getPath('userData'), 'logs', 'updater.log');
  return logPath;
}

/** Appends one line to updater.log (rotated to updater.old.log at 1 MB).  Never throws. */
function writeLog(level: string, message: string) {
  const line = `${new Date().toISOString()} [${level}] ${message}\n`;
  try {
    const f = logFile();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    try {
      if (fs.statSync(f).size > LOG_MAX_BYTES) fs.renameSync(f, f.replace(/\.log$/, '.old.log'));
    } catch {
      /* no file yet */
    }
    fs.appendFileSync(f, line, 'utf8');
  } catch {
    /* logging is best effort */
  }
  if (!app.isPackaged) console.log(`[updater] ${level}: ${message}`);
}

const logger = {
  info: (m?: unknown) => writeLog('info', String(m)),
  warn: (m?: unknown) => writeLog('warn', String(m)),
  error: (m?: unknown) => writeLog('error', m instanceof Error ? m.stack || m.message : String(m)),
  debug: (m: string) => {
    if (process.env.KINETIC_UPDATE_DEBUG) writeLog('debug', m);
  },
};

// ------------------------------------------------------------------------------------------------ setup

let controller: UpdateController | null = null;

function broadcast(status: UpdateStatus) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('update.state', status);
  }
}

function settingBool(key: string, fallback: boolean): boolean {
  const v = getSettings()[key];
  return typeof v === 'boolean' ? v : fallback;
}

function saveSettings(patch: Record<string, unknown>) {
  try {
    setSettings(patch);
  } catch (e) {
    writeLog('warn', `Could not save update settings: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** The override feed (an http(s) URL), or null. */
function overrideUrl(): string | null {
  const u = (process.env.KINETIC_UPDATE_URL || '').trim();
  return /^https?:\/\/\S+$/i.test(u) ? (u.endsWith('/') ? u : `${u}/`) : null;
}

/** Why this copy cannot update itself, or null when it can. */
function unsupportedReason(override: string | null): string | null {
  if (!app.isPackaged) return 'Updates work in the installed app only; this is a development build.';
  if (process.platform !== 'win32') return 'Automatic updates are set up for the Windows installer only.';
  const exeDir = path.dirname(process.execPath);
  const installed = fs.existsSync(path.join(exeDir, `Uninstall ${app.getName()}.exe`)) || fs.existsSync(path.join(exeDir, 'Uninstall Kinetic.exe'));
  if (!installed) return 'This copy of Kinetic was not installed with the installer, so it cannot update itself. Install it with Kinetic-x.y.z-setup.exe.';
  if (!override && !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return 'This build has no update feed (app-update.yml is missing).';
  return null;
}

/**
 * "What's new" after the app restarted into a newer version: compares the version of the last run (app setting
 * lastRunVersion) with this one, then remembers this one.
 */
function detectWhatsNew(current: string): UpdateStatus['whatsNew'] {
  const s = getSettings();
  const last = typeof s.lastRunVersion === 'string' ? s.lastRunVersion : null;
  const saved = s.updateDownloaded as { version?: string; notes?: string } | undefined;
  const patch: Record<string, unknown> = { lastRunVersion: current };
  if (saved?.version && compareVersions(saved.version, current) <= 0) patch.updateDownloaded = undefined;
  saveSettings(patch);
  if (!last || compareVersions(current, last) <= 0) return null;
  writeLog('info', `Updated from ${last} to ${current}`);
  return {
    from: last,
    version: current,
    notes: saved?.version === current && typeof saved.notes === 'string' ? saved.notes : '',
    url: `${RELEASES_URL}/tag/v${current}`,
  };
}

/** Starts the updater: call once, after the window exists. */
export function initUpdater() {
  if (controller) return;
  const current = app.getVersion();
  const override = overrideUrl();
  const reason = unsupportedReason(override);
  autoUpdater.logger = logger;
  autoUpdater.disableWebInstaller = true; // the full NSIS installer is published, never a web installer
  if (override) autoUpdater.setFeedURL({ provider: 'generic', url: override });
  const s = getSettings();
  controller = new UpdateController(autoUpdater, {
    currentVersion: current,
    supported: reason == null,
    unsupportedReason: reason,
    feed: override ?? 'github:XrxcGH/Kinetic-Dashboard',
    logFile: logFile(),
    autoDownload: settingBool('updateAutoDownload', true),
    allowPrerelease: settingBool('updateBeta', false),
    lastChecked: typeof s.updateLastChecked === 'number' ? s.updateLastChecked : null,
    now: () => Date.now(),
    compareVersions,
    log: (level, m) => writeLog(level, m),
    onChange: broadcast,
    onChecked: (at) => saveSettings({ updateLastChecked: at }),
    onDownloaded: (d) => saveSettings({ updateDownloaded: d }),
  });
  controller.setWhatsNew(detectWhatsNew(current));
  writeLog('info', `Kinetic ${current} started; updates ${reason ? `off (${reason})` : `from ${override ?? 'GitHub Releases'}`}`);
  if (reason) return;
  const tick = () => void controller?.check(false);
  setTimeout(tick, FIRST_CHECK_MS).unref?.();
  setInterval(tick, CHECK_EVERY_MS).unref?.();
}

// ------------------------------------------------------------------------------------------------ robot library

const VERSION_RE = /public\s+static\s+final\s+String\s+VERSION\s*=\s*"([^"]+)"/;
const CORE = path.join('com', 'kinetic', 'core', 'KineticCore.java');

function readLibVersion(file: string): string | null {
  const text = readTextSafe(file);
  const m = text ? VERSION_RE.exec(text) : null;
  return m && isVersion(m[1]) ? m[1] : m ? extractVersion(m[1]) : null;
}

export function libraryVersions(projectDirArg: unknown): LibraryVersions {
  const projectDir = optStr(projectDirArg, 'projectDir');
  const bundled = readLibVersion(path.join(appInfo().robotLibDir, 'src', CORE));
  let project: string | null = null;
  if (projectDir && path.isAbsolute(projectDir)) project = readLibVersion(path.join(projectDir, 'TeamCode', 'src', 'main', 'java', CORE));
  return { bundled, project };
}

// ------------------------------------------------------------------------------------------------ IPC

function ctl(): UpdateController {
  if (!controller) throw new Error('The updater is not running yet');
  return controller;
}

export const updateHandlers = {
  'update.status': () => ctl().status(),
  'update.checkNow': () => ctl().check(true),
  'update.download': () => ctl().download(),
  'update.restartAndInstall': () => {
    if (!ctl().restartAndInstall()) throw new Error('No update has been downloaded yet');
  },
  'update.openReleasePage': async (version: unknown) => {
    const v = optStr(version, 'version');
    await shell.openExternal(v && isVersion(v) ? `${RELEASES_URL}/tag/v${v}` : RELEASES_URL);
  },
  'update.setOptions': (opts: unknown) => {
    const o = (opts && typeof opts === 'object' ? opts : {}) as { autoDownload?: unknown; allowPrerelease?: unknown };
    const autoDownload = typeof o.autoDownload === 'boolean' ? o.autoDownload : undefined;
    const allowPrerelease = typeof o.allowPrerelease === 'boolean' ? o.allowPrerelease : undefined;
    const patch: Record<string, unknown> = {};
    if (autoDownload !== undefined) patch.updateAutoDownload = autoDownload;
    if (allowPrerelease !== undefined) patch.updateBeta = allowPrerelease;
    saveSettings(patch);
    writeLog('info', `Update options: ${JSON.stringify(patch)}`);
    return ctl().setOptions(autoDownload, allowPrerelease);
  },
  'update.ackWhatsNew': () => {
    ctl().setWhatsNew(null);
  },
  'update.libraryVersions': (projectDir: unknown) => libraryVersions(projectDir),
};
