// app.*, dialog.*, fs.*, shell.*, layouts.*, recorder.* channels.
import { app, BrowserWindow, dialog, shell } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import type { AppInfo, LayoutFileInfo, RecordingInfo } from '../../shared/ipc';
import { absPath, optStr, str } from './util';

type Handler = (...args: unknown[]) => unknown;

// ---------------------------------------------------------------- app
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

// ---------------------------------------------------------------- fs
const SKIP_DIRS = new Set(['build', '.git', 'node_modules', '.gradle', '.idea', 'release', 'dist', 'dist-electron', 'out']);

function globToRegex(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'i');
}

export async function findFiles(dir: string, pattern: string, max = 2000): Promise<string[]> {
  const re = globToRegex(pattern.replace(/\\/g, '/'));
  const matchPath = pattern.includes('/');
  const out: string[] = [];
  async function walk(d: string, rel: string, depth: number) {
    if (depth > 12 || out.length >= max) return;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= max) return;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(path.join(d, e.name), r, depth + 1);
      } else if (re.test(matchPath ? r : e.name)) out.push(path.join(d, e.name));
    }
  }
  await walk(dir, '', 0);
  return out.sort();
}

// ---------------------------------------------------------------- layouts
const layoutsDir = () => path.join(app.getPath('userData'), 'layouts');
function layoutFile(name: unknown): string {
  const n = str(name, 'layout name').trim();
  if (!n || /[\\/:*?"<>|\0]/.test(n) || n === '.' || n === '..') throw new Error(`Invalid layout name: ${n}`);
  return path.join(layoutsDir(), `${n}.json`);
}

// ---------------------------------------------------------------- recorder
const recordingsDir = () => path.join(app.getPath('userData'), 'recordings');
let recording: { file: string; stream: fs.WriteStream } | null = null;

function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function stopRecording(): Promise<{ file: string; bytes: number } | null> {
  if (!recording) return null;
  const r = recording;
  recording = null;
  await new Promise<void>((res) => r.stream.end(() => res()));
  const st = await fsp.stat(r.file).catch(() => null);
  return { file: r.file, bytes: st?.size ?? 0 };
}

function parentWindow() {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
}

type Filters = { name: string; extensions: string[] }[] | undefined;
function filters(v: unknown): Filters {
  if (!Array.isArray(v)) return undefined;
  return v
    .filter((f) => f && typeof f.name === 'string' && Array.isArray(f.extensions))
    .map((f) => ({ name: f.name as string, extensions: (f.extensions as unknown[]).filter((e) => typeof e === 'string') as string[] }));
}

export const appHandlers = {
  'app.info': () => appInfo(),
  'app.getSettings': () => getSettings(),
  'app.setSettings': (patch) => setSettings(patch),
  'app.checkInternet': () => checkInternet(),

  'dialog.openFolder': async (title, defaultPath) => {
    const r = await dialog.showOpenDialog(parentWindow(), {
      title: optStr(title, 'title'),
      defaultPath: optStr(defaultPath, 'defaultPath'),
      properties: ['openDirectory', 'createDirectory'],
    });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  },
  'dialog.openFile': async (title, f) => {
    const r = await dialog.showOpenDialog(parentWindow(), { title: optStr(title, 'title'), filters: filters(f), properties: ['openFile'] });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  },
  'dialog.saveFile': async (title, defaultName, f) => {
    const r = await dialog.showSaveDialog(parentWindow(), { title: optStr(title, 'title'), defaultPath: optStr(defaultName, 'defaultName'), filters: filters(f) });
    return r.canceled || !r.filePath ? null : r.filePath;
  },

  'fs.readText': (p) => fsp.readFile(absPath(p, 'path'), 'utf8'),
  'fs.writeText': async (p, text) => {
    const file = absPath(p, 'path');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, str(text, 'text'), 'utf8');
  },
  'fs.exists': async (p) => {
    try {
      await fsp.access(absPath(p, 'path'));
      return true;
    } catch {
      return false;
    }
  },
  'fs.listDir': async (p) => {
    const entries = await fsp.readdir(absPath(p, 'path'), { withFileTypes: true });
    return entries.map((e) => ({ name: e.name, dir: e.isDirectory() })).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  },
  'fs.findFiles': (dir, pattern) => findFiles(absPath(dir, 'dir'), str(pattern, 'pattern')),
  'fs.stat': async (p) => {
    try {
      const st = await fsp.stat(absPath(p, 'path'));
      return { size: st.size, modified: st.mtimeMs, dir: st.isDirectory() };
    } catch {
      return null;
    }
  },

  'shell.openExternal': async (url) => {
    const u = str(url, 'url');
    if (!/^(https?|mailto):/i.test(u)) throw new Error(`Only http(s) and mailto links can be opened: ${u}`);
    await shell.openExternal(u);
  },
  'shell.openPath': (p) => shell.openPath(absPath(p, 'path')),
  'shell.showItemInFolder': (p) => shell.showItemInFolder(absPath(p, 'path')),

  'layouts.list': async (): Promise<LayoutFileInfo[]> => {
    const dir = layoutsDir();
    const names = await fsp.readdir(dir).catch(() => [] as string[]);
    const out: LayoutFileInfo[] = [];
    for (const n of names) {
      if (!n.endsWith('.json')) continue;
      const file = path.join(dir, n);
      const st = await fsp.stat(file).catch(() => null);
      if (st) out.push({ name: n.slice(0, -5), file, modified: st.mtimeMs });
    }
    return out.sort((a, b) => b.modified - a.modified);
  },
  'layouts.load': async (name) => {
    try {
      return JSON.parse(await fsp.readFile(layoutFile(name), 'utf8'));
    } catch {
      return null;
    }
  },
  'layouts.save': async (name, data) => {
    const file = layoutFile(name);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, JSON.stringify(data, null, 2), 'utf8');
  },
  'layouts.remove': async (name) => {
    await fsp.rm(layoutFile(name), { force: true });
  },

  'recorder.start': async (name) => {
    await stopRecording();
    const n = optStr(name, 'name')?.replace(/[\\/:*?"<>|\0]/g, '_').trim() || stamp();
    await fsp.mkdir(recordingsDir(), { recursive: true });
    const file = path.join(recordingsDir(), n.endsWith('.jsonl') ? n : `${n}.jsonl`);
    recording = { file, stream: fs.createWriteStream(file, { flags: 'a', encoding: 'utf8' }) };
    return { file };
  },
  'recorder.append': async (lines) => {
    if (!recording) throw new Error('Not recording');
    if (!Array.isArray(lines)) throw new Error('lines must be an array of strings');
    const text = lines.filter((l) => typeof l === 'string').map((l) => (l as string).replace(/[\r\n]+/g, ' ') + '\n').join('');
    if (text) recording.stream.write(text);
  },
  'recorder.stop': () => stopRecording(),
  'recorder.list': async (): Promise<RecordingInfo[]> => {
    const dir = recordingsDir();
    const names = await fsp.readdir(dir).catch(() => [] as string[]);
    const out: RecordingInfo[] = [];
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      const file = path.join(dir, n);
      const st = await fsp.stat(file).catch(() => null);
      if (st) out.push({ name: n.slice(0, -6), file, size: st.size, modified: st.mtimeMs });
    }
    return out.sort((a, b) => b.modified - a.modified);
  },
  'recorder.read': (file) => fsp.readFile(absPath(file, 'file'), 'utf8'),
} satisfies Record<string, Handler>;

export async function shutdownRecorder() {
  await stopRecording();
}
