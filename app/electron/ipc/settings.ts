// app.* channels and the settings store (<userData>/settings.json).
import { app } from 'electron';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import type { AppInfo } from '../../shared/ipc';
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
let settingsCache: Record<string, unknown> | null = null;

export function getSettings(): Record<string, unknown> {
  if (settingsCache) return settingsCache;
  try {
    const v = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    settingsCache = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    settingsCache = {};
  }
  return settingsCache!;
}

export function setSettings(patch: unknown): Record<string, unknown> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('settings patch must be an object');
  const next = { ...getSettings() };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  settingsCache = next;
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  const tmp = settingsFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, settingsFile());
  return next;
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
  'app.checkInternet': () => checkInternet(),
} satisfies Record<string, Handler>;
