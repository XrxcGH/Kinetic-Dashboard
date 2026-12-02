// autos.* channels: Auto Builder files (kinetic.project.json, paths/*.kpath, autos/*.kauto) in a project folder.
// Safety: the root must be <project>/TeamCode/src/main/assets/kinetic or a folder the user chose with autos.chooseFolder;
// relative paths must pass isValidAutoPath and stay inside the root after resolving symlinks; writes are size-capped,
// must be a JSON object with version 1, and are atomic (temp file + rename); deletes go to the OS trash.
import { BrowserWindow, dialog, shell } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { AutoFileEntry, AutoRootInfo } from '../../shared/ipc';
import { AUTO_FILE_MAX_BYTES, AUTO_FILE_VERSION, AUTO_PROJECT_FILE, autoFileHash, isValidAutoPath } from '../../shared/protocol';
import { getSettings, setSettings } from './appHandlers';
import { absPath, isWin, optStr, str } from './util';

type Handler = (...args: unknown[]) => unknown;

const SETTING_KEY = 'autoBuilderFolders';
const PROJECT_SUFFIX = ['TeamCode', 'src', 'main', 'assets', 'kinetic'];

const norm = (p: string) => (isWin ? path.resolve(p).toLowerCase() : path.resolve(p));

function chosenFolders(): string[] {
  const v = getSettings()[SETTING_KEY];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** True when the root is a project's assets/kinetic folder or a folder the user chose. */
function isAllowedRoot(root: string): boolean {
  const parts = path.resolve(root).split(/[\\/]+/).filter(Boolean);
  const tail = parts.slice(-PROJECT_SUFFIX.length);
  const same = (a: string, b: string) => (isWin ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (tail.length === PROJECT_SUFFIX.length && tail.every((p, i) => same(p, PROJECT_SUFFIX[i]))) return true;
  const n = norm(root);
  return chosenFolders().some((f) => norm(f) === n);
}

function checkRoot(v: unknown): string {
  const root = absPath(v, 'root');
  if (!isAllowedRoot(root)) throw new Error(`Not an Auto Builder folder: ${root}`);
  return root;
}

/** Resolves root + relPath and makes sure it stays inside the root (also through symlinks). */
async function resolveInside(root: string, rel: unknown): Promise<string> {
  const r = str(rel, 'relPath');
  if (!isValidAutoPath(r)) throw new Error(`Invalid Auto Builder file name: ${r}`);
  const target = path.resolve(root, ...r.split('/'));
  const relCheck = path.relative(root, target);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) throw new Error(`Outside the folder: ${r}`);
  // Symlinks: the real target (or its real parent folder when it does not exist yet) must be inside the real root.
  let realRoot: string;
  try {
    realRoot = await fsp.realpath(root);
  } catch {
    return target; // the root does not exist yet: nothing can be a symlink inside it
  }
  let probe = target;
  let suffix = '';
  for (;;) {
    try {
      const real = await fsp.realpath(probe);
      const full = suffix ? path.join(real, suffix) : real;
      const rc = path.relative(realRoot, full);
      if (!rc || rc.startsWith('..') || path.isAbsolute(rc)) throw new Error(`Outside the folder: ${r}`);
      return target;
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('Outside')) throw e;
      const parent = path.dirname(probe);
      if (parent === probe) return target;
      suffix = suffix ? path.join(path.basename(probe), suffix) : path.basename(probe);
      probe = parent;
    }
  }
}

async function entryFor(root: string, rel: string): Promise<AutoFileEntry> {
  const file = path.resolve(root, ...rel.split('/'));
  const [st, buf] = await Promise.all([fsp.stat(file), fsp.readFile(file)]);
  return { path: rel, size: st.size, mtime: st.mtimeMs, hash: autoFileHash(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)) };
}

function checkContent(rel: string, text: string): void {
  if (Buffer.byteLength(text, 'utf8') > AUTO_FILE_MAX_BYTES) throw new Error(`${rel} is larger than ${AUTO_FILE_MAX_BYTES} bytes`);
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    throw new Error(`${rel} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${rel} must be a JSON object`);
  if ((v as { version?: unknown }).version !== AUTO_FILE_VERSION) throw new Error(`${rel} must have version ${AUTO_FILE_VERSION}`);
}

async function listRoot(root: string): Promise<AutoFileEntry[]> {
  const out: AutoFileEntry[] = [];
  const add = async (rel: string) => {
    if (!isValidAutoPath(rel)) return;
    try {
      const st = await fsp.stat(path.resolve(root, ...rel.split('/')));
      if (st.isFile() && st.size <= AUTO_FILE_MAX_BYTES) out.push(await entryFor(root, rel));
    } catch {
      /* missing or unreadable: skipped */
    }
  };
  await add(AUTO_PROJECT_FILE);
  for (const [dir, ext] of [
    ['paths', '.kpath'],
    ['autos', '.kauto'],
  ] as const) {
    let names: string[] = [];
    try {
      names = await fsp.readdir(path.join(root, dir));
    } catch {
      continue;
    }
    for (const n of names.sort((a, b) => a.localeCompare(b))) if (n.endsWith(ext)) await add(`${dir}/${n}`);
  }
  return out;
}

async function writeAtomic(file: string, text: string): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, text, 'utf8');
  try {
    await fsp.rename(tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true });
    throw e;
  }
}

export const autosHandlers = {
  'autos.projectRoot': async (projectDir): Promise<AutoRootInfo> => {
    const dir = absPath(projectDir, 'projectDir');
    const root = path.join(dir, ...PROJECT_SUFFIX);
    return { root, exists: fs.existsSync(root), projectDir: dir };
  },
  'autos.chooseFolder': async (defaultPath): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose a folder for Auto Builder files',
      defaultPath: optStr(defaultPath, 'defaultPath'),
      properties: ['openDirectory', 'createDirectory'],
    });
    const dir = r.canceled ? null : r.filePaths[0] ?? null;
    if (dir) {
      const list = chosenFolders().filter((f) => norm(f) !== norm(dir));
      setSettings({ [SETTING_KEY]: [dir, ...list].slice(0, 20) });
    }
    return dir;
  },
  'autos.list': async (root): Promise<AutoFileEntry[]> => listRoot(checkRoot(root)),
  'autos.read': async (root, rel): Promise<string> => {
    const r = checkRoot(root);
    const file = await resolveInside(r, rel);
    const st = await fsp.stat(file);
    if (st.size > AUTO_FILE_MAX_BYTES) throw new Error(`${String(rel)} is larger than ${AUTO_FILE_MAX_BYTES} bytes`);
    return fsp.readFile(file, 'utf8');
  },
  'autos.write': async (root, rel, text): Promise<AutoFileEntry> => {
    const r = checkRoot(root);
    const file = await resolveInside(r, rel);
    const t = str(text, 'text');
    checkContent(String(rel), t);
    await writeAtomic(file, t);
    return entryFor(r, String(rel));
  },
  'autos.remove': async (root, rel): Promise<void> => {
    const r = checkRoot(root);
    const file = await resolveInside(r, rel);
    if (!fs.existsSync(file)) return;
    await shell.trashItem(file);
  },
  'autos.rename': async (root, fromRel, toRel): Promise<AutoFileEntry> => {
    const r = checkRoot(root);
    const from = await resolveInside(r, fromRel);
    const to = await resolveInside(r, toRel);
    if (fs.existsSync(to) && norm(to) !== norm(from)) throw new Error(`${String(toRel)} already exists`);
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.rename(from, to);
    return entryFor(r, String(toRel));
  },
} satisfies Record<string, Handler>;
