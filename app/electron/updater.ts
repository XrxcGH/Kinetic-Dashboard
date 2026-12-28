// Auto-update from GitHub Releases (electron-updater: the Windows NSIS installer and the Mac app).
//
// Feed: the GitHub provider XrxcGH/Kinetic-Dashboard from resources/app-update.yml (written by electron-builder from
// package.json build.publish; the repository is public, so the app reads releases anonymously and never holds a
// token).  KINETIC_UPDATE_URL=http://localhost:5299/ switches to the generic provider for local tests (a folder
// with latest.yml, the installer, and its .blockmap).
//
// Schedule: a check 10 s after start and every 4 hours.  Offline, rate-limited, and "no release yet" checks are
// logged only.  The download starts by itself (setting updateAutoDownload, on by default); the update installs only
// on "Restart and update", never when Kinetic quits (a laptop may be closed between matches).  Beta updates (setting updateBeta) also accept GitHub pre-releases.
// Downgrades never happen.  Everything is logged to <userData>/logs/updater.log.
//
// Code signing: builds are unsigned today, so Windows SmartScreen asks once per new installer.  electron-updater
// checks the publisher's signature only when app-update.yml has a publisherName, which electron-builder writes when
// signing is configured (win.signtoolOptions / CSC_LINK).  Leave verifyUpdateCodeSignature at its default: with
// signing configured, an update signed by someone else is refused.
//
// macOS: electron-updater's MacUpdater installs through Squirrel.Mac, which refuses an update unless the running app is
// signed with an Apple Developer ID.  At start the app runs `codesign -dv --verbose=2` on its own bundle (once, cached;
// any error counts as unsigned).  A Developer ID-signed app in /Applications downloads and installs like the Windows
// installer (from the zip in latest-mac.yml).  An unsigned (ad-hoc) app, or one running from the disk image, still checks
// GitHub on the same schedule but never downloads: status.manualInstall explains why, and update.download opens the new
// DMG in the browser (electron/lib/macUpdate.ts).  Until codesign answers, nothing downloads.
import { app, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { LibraryVersions, UpdateStatus } from '../shared/ipc';
import { LIB, PRODUCT, RELEASES_URL } from '../shared/names';
import { compareVersions, extractVersion, isVersion } from '../shared/semver';
import { broadcast } from './ipc/events';
import { differingFiles, replacedFiles, TEAMCODE_JAVA } from './ipc/project';
import { appInfo, getSettings, onSettingsBack, setSettings, settingsBlocked } from './ipc/settings';
import { UpdateController, type UpdateInfoLike } from './lib/updateLogic';
import { isDeveloperIdSigned, isHttpsUrl, macBundlePath, macDownloadUrl, macManualInstallNote, MAC_PENDING_NOTE, type MacUpdateInfoLike } from './lib/macUpdate';
import { errText, optStr, readTextSafe } from './ipc/util';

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

function settingBool(key: string, fallback: boolean): boolean {
  const v = getSettings()[key];
  return typeof v === 'boolean' ? v : fallback;
}

/** Whether an update downloads by itself: never while the person's choice cannot be read, since it may be off. */
const autoDownloadOn = () => !macManual && settingBool('updateAutoDownload', !settingsBlocked());

function saveSettings(patch: Record<string, unknown>) {
  setSettings(patch).catch((e) => writeLog('warn', `Could not save update settings: ${errText(e)}`));
}

/** The override feed (an http(s) URL), or null. */
function overrideUrl(): string | null {
  const u = (process.env.KINETIC_UPDATE_URL || '').trim();
  return /^https?:\/\/\S+$/i.test(u) ? (u.endsWith('/') ? u : `${u}/`) : null;
}

/** Why this copy cannot update itself, or null when it can. */
function unsupportedReason(override: string | null): string | null {
  if (!app.isPackaged) return 'Updates work in the installed app only; this is a development build.';
  if (process.platform === 'darwin') {
    if (!override && !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return 'This build has no update feed (app-update.yml is missing).';
    return null;
  }
  if (process.platform !== 'win32') return 'Updates are set up for the Windows installer and the Mac app only.';
  const exeDir = path.dirname(process.execPath);
  const installed = fs.existsSync(path.join(exeDir, `Uninstall ${PRODUCT}.exe`));
  if (!installed) return 'This copy of Kinetic was not installed with the installer, so it cannot update itself. Download the installer from All releases and run it.';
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

// ------------------------------------------------------------------------------------------------ macOS

/**
 * Why this Mac app installs updates by browser download (status.manualInstall), or null when it installs them itself.
 * Always null on Windows and Linux.  Starts as MAC_PENDING_NOTE on macOS until codesign has answered.
 */
let macManual: string | null = process.platform === 'darwin' ? MAC_PENDING_NOTE : null;
/** The last update-available info (its files list the DMG), for the browser download. */
let lastInfo: (UpdateInfoLike & MacUpdateInfoLike) | null = null;
let macSigned: Promise<boolean> | null = null;

/** Runs `codesign -dv --verbose=2` on the app bundle once (no shell) and caches whether it is Developer ID-signed. */
function macDeveloperIdSigned(bundle: string | null): Promise<boolean> {
  if (!macSigned) {
    macSigned = new Promise<boolean>((resolve) => {
      if (!bundle) return resolve(false);
      try {
        execFile('/usr/bin/codesign', ['-dv', '--verbose=2', bundle], { timeout: 15_000, windowsHide: true }, (err, stdout, stderr) => {
          // codesign prints the details to stderr; an unsigned bundle exits non-zero ("code object is not signed at all").
          if (err) writeLog('info', `codesign: ${String(stderr || err.message).trim().split(/\r?\n/)[0]}`);
          resolve(!err && isDeveloperIdSigned(`${stdout}\n${stderr}`));
        });
      } catch (e) {
        writeLog('warn', `codesign could not run: ${errText(e)}`);
        resolve(false);
      }
    });
  }
  return macSigned;
}

/** The status the renderer sees: on a Mac app that installs by download, with manualInstall and no auto download. */
function view(s: UpdateStatus): UpdateStatus {
  return macManual ? { ...s, manualInstall: macManual, autoDownload: false } : s;
}

/** Decides how this Mac app installs updates; applies the user's auto-download setting once it may install itself. */
async function resolveMacMode() {
  const bundle = macBundlePath(process.execPath);
  const signed = await macDeveloperIdSigned(bundle);
  macManual = macManualInstallNote(signed, bundle);
  writeLog('info', `Mac app ${bundle ?? process.execPath}: ${signed ? 'Developer ID-signed' : 'not Developer ID-signed'}; ${macManual ? 'updates are downloaded from GitHub in the browser' : 'updates install automatically'}`);
  if (!controller) return;
  // setOptions emits the new status (with or without manualInstall) to the renderer.
  controller.setOptions(autoDownloadOn(), undefined);
}

/** "Download" on a Mac app that cannot install updates: opens the new DMG (or its release page) in the browser. */
async function openMacDownload(): Promise<UpdateStatus> {
  const st = ctl().status();
  const version = st.state.kind === 'available' || st.state.kind === 'downloaded' ? st.state.version : (lastInfo?.version ?? null);
  const url = macDownloadUrl(lastInfo, version, RELEASES_URL, overrideUrl());
  if (!isHttpsUrl(url)) throw new Error('The download link is not an https address');
  writeLog('info', `Opening the Mac download in the browser: ${url}`);
  // Keep the notes so the next start (on the new version) can show "what's new" like an automatic update does.
  if (st.state.kind === 'available') saveSettings({ updateDownloaded: { version: st.state.version, notes: st.state.notes, date: st.state.date } });
  await shell.openExternal(url);
  return view(st);
}

/** Starts the updater: call once, before the window exists (its first update.status call needs it running). */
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
    // On macOS nothing downloads until codesign says the app can install updates itself (resolveMacMode).
    autoDownload: autoDownloadOn(),
    allowPrerelease: settingBool('updateBeta', false),
    lastChecked: typeof s.updateLastChecked === 'number' ? s.updateLastChecked : null,
    now: () => Date.now(),
    compareVersions,
    log: (level, m) => writeLog(level, m),
    onChange: (status) => broadcast('update.state', view(status)),
    onChecked: (at) => saveSettings({ updateLastChecked: at }),
    onDownloaded: (d) => saveSettings({ updateDownloaded: d }),
  });
  autoUpdater.on('update-available', (info: UpdateInfoLike & MacUpdateInfoLike) => {
    lastInfo = info;
  });
  controller.setWhatsNew(detectWhatsNew(current));
  // A damaged, missing, or blocked settings.json has the person's choices only after this start.
  onSettingsBack(() => {
    const on = autoDownloadOn();
    controller?.setOptions(on, settingBool('updateBeta', false));
    if (on) void controller?.download(); // an update found meanwhile; nothing to do without one
  });
  writeLog('info', `Kinetic ${current} started; updates ${reason ? `off (${reason})` : `from ${override ?? 'GitHub Releases'}`}`);
  if (reason) {
    macManual = null; // a development build or a copy without a feed: the unsupported reason says it all
    return;
  }
  if (process.platform === 'darwin') void resolveMacMode();
  const tick = () => void controller?.check(false);
  setTimeout(tick, FIRST_CHECK_MS).unref?.();
  setInterval(tick, CHECK_EVERY_MS).unref?.();
}

// ------------------------------------------------------------------------------------------------ robot library

const VERSION_RE = /public\s+static\s+final\s+String\s+VERSION\s*=\s*"([^"]+)"/;
const CORE = path.join('com', LIB, 'core', 'KineticCore.java');

function readLibVersion(file: string): string | null {
  const text = readTextSafe(file);
  const m = text ? VERSION_RE.exec(text) : null;
  return m ? extractVersion(m[1]) : null;
}

export async function libraryVersions(projectDirArg: unknown): Promise<LibraryVersions> {
  const projectDir = optStr(projectDirArg, 'projectDir');
  const bundled = readLibVersion(path.join(appInfo().robotLibDir, 'src', CORE));
  if (!projectDir || !path.isAbsolute(projectDir)) return { bundled, project: null };
  const project = readLibVersion(path.join(projectDir, TEAMCODE_JAVA, CORE));
  // The version is in one file only, so the same version does not yet mean the same library.
  const differs = project && project === bundled ? await differingFiles(projectDir) : [];
  return { bundled, project, differs, replaces: await replacedFiles(projectDir).catch(() => undefined) };
}

// ------------------------------------------------------------------------------------------------ IPC

function ctl(): UpdateController {
  if (!controller) throw new Error('The updater is not running yet');
  return controller;
}

export const updateHandlers = {
  'update.status': () => view(ctl().status()),
  'update.checkNow': async () => view(await ctl().check(true)),
  'update.download': async () => (macManual ? openMacDownload() : view(await ctl().download())),
  'update.restartAndInstall': () => {
    if (macManual) throw new Error('This Mac build cannot install updates itself. Download the new DMG from GitHub instead.');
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
    // A Mac app that installs by browser download keeps the setting saved but never downloads by itself.
    return view(ctl().setOptions(macManual ? false : autoDownload, allowPrerelease));
  },
  'update.ackWhatsNew': () => {
    ctl().setWhatsNew(null);
  },
  'update.libraryVersions': (projectDir: unknown) => libraryVersions(projectDir),
};
