// Puts the robot library's files into a project: all of them, or none.  The library's files need each other, so a
// project with some new and some old files does not compile.  Every file is checked before the first write, and when a
// write still fails, everything goes back to what it was.  Node-only (no electron import), so `node --test` can load it.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { codeFiles } from './libLeftovers.ts';

export interface FileCopy {
  /** File to write (its folder is created). */
  file: string;
  data: Uint8Array;
  /** A copy of a file that is about to be replaced: the folder that holds these copies. */
  backupIn?: string;
}

/** What a file held before (null: there was none). */
interface Undo {
  file: string;
  old: Uint8Array | null;
  backupIn?: string;
}

const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES']);
const code = (e: unknown) => (e as NodeJS.ErrnoException)?.code ?? '';

/** Antivirus, an IDE, or a sync program may hold a file for a moment: 4 tries, 100 ms apart. */
async function retrying<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (!LOCKED.has(code(e)) || attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

/** Why `file` cannot be written, in words. */
async function blockedText(file: string, e: unknown): Promise<string> {
  const name = path.basename(file);
  if (!LOCKED.has(code(e))) return `${name} could not be written (${e instanceof Error ? e.message : String(e)})`;
  const st = await fsp.stat(file).catch(() => null);
  return st && !(st.mode & 0o200) ? `${name} is read-only` : `${name} is open in another program, or Kinetic may not change it`;
}

/** The file's bytes, or null when there is none; throws when it cannot be read and written. */
async function readWritable(file: string): Promise<Uint8Array | null> {
  try {
    const h = await fsp.open(file, 'r+');
    try {
      return await h.readFile();
    } finally {
      await h.close();
    }
  } catch (e) {
    if (code(e) === 'ENOENT') return null;
    throw e;
  }
}

/**
 * Puts files back, new ones first (that frees the disk space the old ones need); returns those that did not work.  The
 * copies in the backup folder go last, and only when every old file is back: until then they may be the only ones.
 */
async function putBack(done: Undo[], newFolders: string[]): Promise<{ failed: string[]; backupIn?: string }> {
  const failed: string[] = [];
  let backupIn: string | undefined;
  const turn = (u: Undo) => (u.backupIn ? 2 : u.old ? 1 : 0);
  for (const u of [...done].sort((a, b) => turn(a) - turn(b))) {
    if (u.backupIn && backupIn) continue;
    try {
      await retrying(async () => (u.old ? fsp.writeFile(u.file, u.old) : fsp.rm(u.file, { force: true })));
    } catch {
      const now = u.old && (await fsp.readFile(u.file).catch(() => null));
      if (now && now.equals(u.old!)) continue; // it was never changed
      failed.push(path.basename(u.file));
      if (u.old) backupIn = done.find((d) => d.backupIn)?.backupIn;
    }
  }
  // Only folders made here, the inner ones first, and only when they are empty.
  for (const d of [...newFolders].reverse()) await fsp.rmdir(d).catch(() => undefined);
  return { failed, backupIn };
}

/** Creates a folder and those above it; adds each new one to `made`, the outer ones first. */
async function makeFolder(dir: string, made: string[]): Promise<void> {
  if (await fsp.stat(dir).then((s) => s.isDirectory(), () => false)) return;
  await makeFolder(path.dirname(dir), made);
  await fsp.mkdir(dir);
  made.push(dir);
}

/**
 * Writes the files in this order, then runs `finish` (one more step that must work, too).  Throws in plain words, with
 * everything as it was before, when a file cannot be written.  A file that already holds its data is left alone.
 */
export async function writeAllOrNone(files: FileCopy[], finish?: () => Promise<void>): Promise<void> {
  const todo: (FileCopy & { old: Uint8Array | null })[] = [];
  const blocked: string[] = [];
  for (const f of files) {
    const same = await fsp.readFile(f.file).then((b) => b.equals(f.data), () => false);
    if (same) continue;
    try {
      todo.push({ ...f, old: await retrying(() => readWritable(f.file)) });
    } catch (e) {
      blocked.push(await blockedText(f.file, e));
      if (blocked.length > 3) break;
    }
  }
  if (blocked.length) {
    const more = blocked.length > 3 ? ' More files cannot be changed either.' : '';
    throw new Error(`Nothing was changed: ${blocked.slice(0, 3).join('; ')}.${more} Close other programs that use the project, allow changes to its files, then try again.`);
  }
  const done: Undo[] = [];
  const newFolders: string[] = [];
  let now = '';
  try {
    for (const f of todo) {
      now = f.file;
      await makeFolder(path.dirname(f.file), newFolders);
      done.push({ file: f.file, old: f.old, backupIn: f.backupIn });
      await retrying(() => fsp.writeFile(f.file, f.data));
    }
    now = '';
    await finish?.();
  } catch (e) {
    const why = now ? `${await blockedText(now, e)}.` : e instanceof Error ? e.message : String(e);
    const { failed, backupIn } = await putBack(done, newFolders);
    if (failed.length) {
      const copies = backupIn ? ` The old files, with any change your team made, are in ${backupIn}.` : '';
      throw new Error(`${why} These files could not be put back, so the project may not build: ${failed.join(', ')}.${copies} Close other programs that use the project, then try again.`);
    }
    throw new Error(`${why} Everything was put back as it was. Try again.`);
  }
}

/** Every file below `root`, as paths with forward slashes. */
export async function allFiles(root: string, sub = ''): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fsp.readdir(path.join(root, sub), { withFileTypes: true })) {
    const rel = sub ? `${sub}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await allFiles(root, rel)));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

/** A file's text without its kind of line ends; null when it cannot be read. */
const plainText = (file: string) => fsp.readFile(file, 'latin1').then((t) => t.replace(/\r\n/g, '\n'), () => null);

/** The library's code files that the project's copy does not have or has with other text (line ends do not count). */
export async function libDifferences(libDir: string, projectLibDir: string): Promise<string[]> {
  const out: string[] = [];
  for (const f of await codeFiles(libDir)) if ((await plainText(path.join(libDir, f))) !== (await plainText(path.join(projectLibDir, f)))) out.push(f);
  return out.sort();
}

/** The project's copy of `from` (one file) is missing or has other text (line ends do not count). */
export async function fileDiffers(from: string, file: string): Promise<boolean> {
  const text = await plainText(from);
  return text !== null && text !== (await plainText(file));
}

/** True when `file` exists and `from` has other text (line ends do not count). */
export async function replacesText(from: string, file: string): Promise<boolean> {
  const old = await plainText(file);
  return old !== null && old !== (await plainText(from));
}
