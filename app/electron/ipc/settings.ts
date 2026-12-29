// app.* channels and the settings store (<userData>/settings.json).
import { app } from 'electron';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import type { AppInfo } from '../../shared/ipc';
import { checkSettingTypes } from '../../shared/settingsTypes';
import { writeAtomic } from '../lib/atomicWrite';
import { broadcast } from './events';
import { stamp } from './storage';
import type { Handler } from './util';

export function appInfo(): AppInfo {
  return {
    version: app.getVersion(),
    platform: process.platform,
    isPackaged: app.isPackaged,
    userDataDir: app.getPath('userData'),
    // KINETIC_DOCS_DIR / KINETIC_ROBOT_LIB_DIR override the folders (development and tests).
    docsDir: process.env.KINETIC_DOCS_DIR || (app.isPackaged ? path.join(process.resourcesPath, 'docs') : path.join(__dirname, '..', '..', 'docs')),
    robotLibDir:
      process.env.KINETIC_ROBOT_LIB_DIR || (app.isPackaged ? path.join(process.resourcesPath, 'robot-lib') : path.join(__dirname, '..', '..', 'robot')),
  };
}

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
/** What settings.json holds, with every change since; null until the file could be read. */
let settingsCache: Record<string, unknown> | null = null;
/** Changes made while the file could not be read.  They go on top of what is in it once it can be. */
let waiting: Record<string, unknown> = {};
/** The name a damaged file was kept under, until the page has said so. */
let damagedCopy: string | null = null;
/** The file was damaged or missing at this start: the page may give back what it still has (restoreSettings), once. */
let damaged = false;
/** In the file while `damaged`: Kinetic may end before the page has answered, and the next start then asks it again.  True, or the copy's name. */
const ASK_PAGE = 'askPageForSettings';
/** The file on the disk has that mark. */
let marked = false;
/** What the page still had while the file could not be read, in case it turns out to be damaged. */
let pageCopy: Record<string, unknown> | null = null;
/** The settings that had a value of a wrong type. */
let wrongKeys: string[] = [];
/** A setting in words: some by their names in the app, the others from their key. */
const settingWords = (key: string) =>
  ({
    competitionMode: 'Competition mode',
    updateAutoDownload: 'Download updates automatically',
    updateBeta: 'Beta updates',
    projectDir: 'robot project folder',
    recentHosts: 'recent robot addresses',
    theme: 'Mode',
    uiScale: 'UI scale',
    cornerRadius: 'Corners',
    rememberWindow: 'Remember window position',
    fitBesideDs: 'Fit beside the Driver Station',
    showGrid: 'Show grid',
    gridSize: 'Grid size',
    fitToWindow: 'Fit to window',
    layoutLocked: 'Lock layout',
    defaultUpdatePeriodMs: 'Default card period',
    defaultGraphPeriodMs: 'Default graph period',
    'diag.autoHubSampling': 'Read hub health automatically',
    'diag.motorWarnAmps': 'Motor current warning',
    'diag.testerLimitAmps': 'Device Tester current limit',
  })[key] ??
  key.replace(/^diag\./, '').replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);
/** What main keeps for itself.  The page's copy of these is from an earlier start, so it is never put back. */
const OWN_KEYS = new Set(['lastRunVersion', 'windowBounds', 'updateDownloaded', 'updateLastChecked', ASK_PAGE]);
/** A change is not on the disk yet. */
let unsaved = false;
let saving: Promise<void> = Promise.resolve();
/** Why the last save failed, for the person; null once a save works. */
let saveProblem: string | null = null;
/** After a failed save: the first new try, and the longest wait between tries. */
const RETRY_MS = 5000;
const RETRY_MAX_MS = 60_000;
let retryMs = RETRY_MS;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
/** The longest a quit waits for the last save. */
const QUIT_SAVE_MS = 3000;

const NOT_READ = 'settings.json could not be read: another program is using it, or access is denied.';
const BLOCKED = `${NOT_READ} Kinetic tries again. Until that works, some settings may be back to their defaults, and closing Kinetic loses the settings you changed.`;
/** Called when the file gives main its settings after the start: it was damaged and the page filled it in, or it was blocked. */
let onBack: () => void = () => {};
export const onSettingsBack = (fn: () => void) => void (onBack = fn);
/** The file could not be read at least once. */
let blocked = false;

function patched(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const next = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  return next;
}

/** The settings in the file, {} when there is none, or null when it must not be written over. */
function readSettings(): Record<string, unknown> | null {
  const file = settingsFile();
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return null;
    damaged = true;
    return {};
  }
  try {
    const v = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const { [ASK_PAGE]: ask, ...values } = v;
      if (ask) damaged = marked = true;
      if (typeof ask === 'string') damagedCopy = ask;
      return withRightTypes(file, values);
    }
  } catch {
    /* damaged, below */
  }
  try {
    const kept = `settings.damaged-${stamp()}.json`;
    damaged = true;
    fs.renameSync(file, path.join(path.dirname(file), kept));
    damagedCopy = kept;
    marked = true;
    fs.writeFileSync(file, JSON.stringify({ [ASK_PAGE]: kept })); // at once: Kinetic may end before the first save
    return {};
  } catch {
    return null;
  }
}

/** Leaves out settings of a wrong type.  The file is copied first, since the next save writes over it. */
function withRightTypes(file: string, read: Record<string, unknown>): Record<string, unknown> {
  const { values, wrong } = checkSettingTypes(read);
  if (!wrong.length) return values;
  damaged = true;
  wrongKeys = wrong;
  try {
    const dir = path.dirname(file);
    const bytes = fs.readFileSync(file);
    // The same file at an earlier start has its copy already.
    let kept = fs.readdirSync(dir).find((f) => f.startsWith('settings.damaged-') && fs.readFileSync(path.join(dir, f)).equals(bytes));
    if (!kept) fs.writeFileSync(path.join(dir, (kept = `settings.damaged-${stamp()}.json`)), bytes);
    damagedCopy = kept;
  } catch {
    /* no copy, so nothing to point to: the values were of no use */
  }
  return values;
}

export function getSettings(): Record<string, unknown> {
  if (settingsCache) return settingsCache;
  const read = readSettings();
  if (!read) {
    blocked = true;
    return patched({}, waiting);
  }
  settingsCache = patched(read, waiting);
  waiting = {};
  if (blocked) {
    const copy = pageCopy;
    pageCopy = null;
    if (copy) restoreSettings(copy);
    onBack();
  }
  return settingsCache;
}

/** The file could not be read so far, or the page has not given back what it lost: what the person chose is not known. */
export function settingsBlocked(): boolean {
  getSettings();
  return !settingsCache || damaged;
}

/**
 * After a damaged or missing file: the page's own copy fills in the settings the file lost, so the page and main have the same ones
 * again.  A setting that is in the file is never changed.  Without a damaged file this only answers the settings.
 */
export function restoreSettings(copy: unknown): Record<string, unknown> {
  const now = getSettings();
  if (!copy || typeof copy !== 'object' || Array.isArray(copy)) return now;
  if (!settingsCache) pageCopy = patched({}, copy as Record<string, unknown>);
  if (!damaged || !settingsCache) return now;
  damaged = false;
  const back = Object.entries(checkSettingTypes(copy as Record<string, unknown>).values).filter(([k, v]) => v != null && !OWN_KEYS.has(k) && !(k in now));
  if (!back.length) {
    if (marked) void setSettings({}).catch(() => undefined);
    onBack();
    return now;
  }
  void setSettings(Object.fromEntries(back)).catch(() => undefined); // counts at once, and a failed save is said on its own
  onBack();
  return getSettings();
}

/**
 * The changes count at once; the promise settles when they are on the disk.  A change that is not saved is said each time,
 * since the message about an earlier one may be closed.  `quiet`: not a change of the person (the window's position).
 */
export async function setSettings(patch: unknown, quiet = false): Promise<Record<string, unknown>> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('settings patch must be an object');
  getSettings();
  if (settingsCache) settingsCache = patched(settingsCache, patch as Record<string, unknown>);
  else {
    waiting = { ...waiting, ...patch };
    for (const k of Object.keys(patch)) delete pageCopy?.[k];
  }
  unsaved = true;
  const said = saveProblem;
  try {
    await flushSettings();
  } catch (e) {
    if (!quiet && said !== null && saveProblem === said) broadcast('app.settingsSaveProblem', said);
    throw e;
  }
  return getSettings();
}

/** Writes the changes that are not on the disk yet, after any save that is running. */
export function flushSettings(): Promise<void> {
  const p = saving.then(async () => {
    if (!unsaved && !saveProblem) return; // the save before this one wrote them too
    const now = getSettings();
    if (!settingsCache) {
      setSaveProblem(BLOCKED);
      throw new Error(`${NOT_READ} Kinetic did not write over it.`);
    }
    if (!unsaved) return setSaveProblem(null); // only the reading had failed
    unsaved = false;
    marked = damaged;
    try {
      await writeAtomic(settingsFile(), JSON.stringify(damaged ? { ...now, [ASK_PAGE]: damagedCopy ?? true } : now, null, 2));
    } catch (e) {
      unsaved = true;
      setSaveProblem(`${saveErrorText(e)} Kinetic tries again. Until that works, closing Kinetic loses the settings you changed. Settings > Developer opens the folder with settings.json.`);
      throw e;
    }
    setSaveProblem(null);
  });
  saving = p.then(
    () => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      retryMs = RETRY_MS;
    },
    () => {
      if (retryTimer) return;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void flushSettings().catch(() => undefined);
      }, retryMs);
      retryTimer.unref?.();
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
    },
  );
  return p;
}

/** The last try as Kinetic quits.  It never fails, and a disk that does not answer cannot keep Kinetic from closing. */
export function flushSettingsAtQuit(): Promise<void> {
  return new Promise((resolve) => {
    const limit = setTimeout(resolve, QUIT_SAVE_MS);
    void flushSettings()
      .catch(() => undefined)
      .then(() => {
        clearTimeout(limit);
        resolve();
      });
  });
}

function setSaveProblem(problem: string | null) {
  if (problem === saveProblem) return;
  saveProblem = problem;
  broadcast('app.settingsSaveProblem', problem);
}

function saveErrorText(e: unknown): string {
  const { code, message } = e as NodeJS.ErrnoException;
  if (code === 'ENOSPC') return 'settings.json could not be saved: the disk is full.';
  if (code === 'EPERM' || code === 'EACCES' || code === 'EROFS') return 'settings.json could not be saved: access to its folder is denied.';
  if (!code && message.includes('another program has it open')) return 'settings.json could not be saved: it is read-only, or another program has it open.';
  return `settings.json could not be saved: ${message.replace(/\.$/, '')}.`;
}

/**
 * What went wrong with settings.json, for the person, or null.  A damaged file is reported once.  A blocked one is the save
 * problem (app.settingsSaveProblem), which goes away by itself once the file can be read.
 */
export function settingsProblem(): string | null {
  getSettings();
  if (!settingsCache) {
    setSaveProblem(BLOCKED);
    void flushSettings().catch(() => undefined); // tries again until it works
    return null;
  }
  if (!damagedCopy) return null;
  const kept = damagedCopy;
  damagedCopy = null;
  // The page may have given a good value back, or saved one by itself: its default when it had none either.
  const at = getSettings();
  const lost = wrongKeys.filter((k) => !(k in at) || (k === 'uiScale' && at[k] === 1) || (k === 'theme' && at[k] === 'dark'));
  const which = lost.length
    ? ` These settings had a value that Kinetic cannot use and are back to their defaults: ${lost.map(settingWords).join(', ')}. Check them in Settings.`
    : wrongKeys.length
      ? ''
      : ' Some settings may be back to their defaults. Check them in Settings, above all Competition mode, Download updates automatically, and Beta updates.';
  return `The settings file was damaged.${which} The damaged file is kept as ${kept} in the app data folder: Settings > Developer opens it.`;
}

let internetCache: { at: number; ok: boolean } | null = null;
/** HTTPS HEAD to github.com, 2.5 s timeout (cached for 10 s). */
export function checkInternet(): Promise<boolean> {
  if (internetCache && Date.now() - internetCache.at < 10_000) return Promise.resolve(internetCache.ok);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      internetCache = { at: Date.now(), ok };
      resolve(ok);
    };
    try {
      const req = https.request({ method: 'HEAD', host: 'github.com', path: '/', timeout: 2500 }, (res) => {
        res.resume();
        done(true);
      });
      req.on('timeout', () => {
        req.destroy();
        done(false);
      });
      req.on('error', () => done(false));
      req.end();
    } catch {
      done(false);
    }
  });
}

export const settingsHandlers = {
  'app.info': () => appInfo(),
  'app.getSettings': () => getSettings(),
  'app.setSettings': (patch) => setSettings(patch),
  'app.restoreSettings': (copy) => restoreSettings(copy),
  'app.settingsProblem': () => settingsProblem(),
  'app.settingsSaveProblem': () => saveProblem,
  'app.checkInternet': () => checkInternet(),
} satisfies Record<string, Handler>;
