// dialog.*, fs.*, clipboard.*, and shell.* channels, and the file search used by source.*.
import { BrowserWindow, clipboard, dialog, nativeImage, shell } from 'electron';
import type fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FileFilter } from '../../shared/ipc';
import { pngData, writeBinaryFile } from '../lib/atomicWrite';
import { absPath, optStr, str, type Handler } from './util';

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

/** The window a dialog belongs to: the focused one, else the first. */
export function parentWindow() {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
}

function filters(v: unknown): FileFilter[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v
    .filter((f) => f && typeof f.name === 'string' && Array.isArray(f.extensions))
    .map((f) => ({ name: f.name as string, extensions: (f.extensions as unknown[]).filter((e) => typeof e === 'string') as string[] }));
}

export const fileHandlers = {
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
  'fs.writeBinary': (p, data) => writeBinaryFile(p, data),

  'clipboard.writePng': async (data) => {
    const bytes = pngData(data);
    const image = nativeImage.createFromBuffer(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    if (image.isEmpty()) throw new Error('The PNG image could not be read');
    clipboard.writeImage(image);
  },

  'shell.openExternal': async (url) => {
    const u = str(url, 'url');
    if (!/^(https?|mailto):/i.test(u)) throw new Error(`Only http(s) and mailto links can be opened: ${u}`);
    await shell.openExternal(u);
  },
  'shell.openPath': (p) => shell.openPath(absPath(p, 'path')),
  'shell.showItemInFolder': (p) => shell.showItemInFolder(absPath(p, 'path')),
} satisfies Record<string, Handler>;
