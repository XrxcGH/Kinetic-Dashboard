// The Controllers page's project copy of the control profiles: <projectDir>/TeamCode/src/main/assets/kinetic/controls.json
// (CONTROLLERS-SPEC §3.4 and §9.5).  electron/ipc/controls.ts routes the controls.* channels here.  Node-only (no
// electron import), so `node --test` can load it (tests/controlsFile.test.mjs).
//
// Safety: projectDir must be an absolute FTC project folder (TeamCode/src/main exists); the file must stay inside the
// project after resolving symlinks; the text must be a ControlsProjectFile JSON of at most CONTROLS_FILE_MAX_BYTES;
// a write is refused (stale) when the file changed since the caller's baseHash; the old file is kept as
// controls.json.kinetic-bak; every write is atomic (temp file + rename).
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ControlsFileInfo, ControlsFileRead, ControlsWriteResult } from '../../shared/ipc';
import { CONTROLS_BACKUP_SUFFIX, CONTROLS_FILE, CONTROLS_FILE_MAX_BYTES, KINETIC_ASSETS_SEGMENTS } from '../../shared/names.ts';
import { AUTO_PROJECT_FILE, autoFileHash } from '../../shared/protocol.ts';
import { absolutePath, writeAtomic } from './atomicWrite.ts';

/** The current file is read for the before/after view up to this size, even when it is over the cap for new text. */
const BEFORE_MAX_BYTES = 16 * 1024 * 1024;

// ---------------------------------------------------------------------------------------------------------------
// Pure parts
// ---------------------------------------------------------------------------------------------------------------

/** <projectDir>/TeamCode/src/main/assets/kinetic/controls.json */
export function controlsFilePath(projectDir: string): string {
  return path.join(projectDir, ...KINETIC_ASSETS_SEGMENTS, CONTROLS_FILE);
}

/** controls.json → controls.json.kinetic-bak (same folder). */
export function backupPathFor(file: string): string {
  return file + CONTROLS_BACKUP_SUFFIX;
}

/** An absolute folder path from the renderer (string, no NUL), normalized. */
export function projectDirArg(v: unknown): string {
  return absolutePath(v, 'projectDir');
}

/**
 * Checks text for controls.json and returns it: a string of at most CONTROLS_FILE_MAX_BYTES (UTF-8) holding a JSON
 * object with kinetic "controls", version 1, and a profiles array.  Throws an Error whose message the UI can show.
 */
export function validateControlsText(text: unknown): string {
  if (typeof text !== 'string') throw new Error('The controls file text must be a string');
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > CONTROLS_FILE_MAX_BYTES) throw new Error(`${CONTROLS_FILE} is larger than ${CONTROLS_FILE_MAX_BYTES} bytes (${bytes})`);
  let v: unknown;
  try {
    v = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new Error(`${CONTROLS_FILE} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${CONTROLS_FILE} must be a JSON object`);
  const o = v as { kinetic?: unknown; version?: unknown; profiles?: unknown; removed?: unknown };
  if (o.kinetic !== 'controls') throw new Error(`${CONTROLS_FILE} must have "kinetic": "controls"`);
  if (o.version !== 1) throw new Error(`${CONTROLS_FILE} must have "version": 1`);
  if (!Array.isArray(o.profiles)) throw new Error(`${CONTROLS_FILE} must have a "profiles" list`);
  if (o.removed !== undefined && (!o.removed || typeof o.removed !== 'object' || Array.isArray(o.removed))) {
    throw new Error(`${CONTROLS_FILE} "removed" must be an object`);
  }
  return text;
}

/**
 * True when the file changed since the caller read it.  baseHash undefined = no check; null = the caller saw no file;
 * a string = the autoFileHash the caller saw.  currentHash is the file's hash now, or null when it does not exist.
 */
export function isStale(currentHash: string | null, baseHash: string | null | undefined): boolean {
  if (baseHash === undefined) return false;
  return currentHash !== baseHash;
}

/** The opts argument of controls.write: dryRun is true unless it is exactly false. */
export function writeOptions(v: unknown): { dryRun: boolean; baseHash: string | null | undefined } {
  const o = v && typeof v === 'object' ? (v as { dryRun?: unknown; baseHash?: unknown }) : {};
  const b = o.baseHash;
  if (b !== undefined && b !== null && typeof b !== 'string') throw new Error('baseHash must be a string or null');
  return { dryRun: o.dryRun !== false, baseHash: b as string | null | undefined };
}

/** True when `target` is `root` or inside it (both already resolved). */
export function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// ---------------------------------------------------------------------------------------------------------------
// File system
// ---------------------------------------------------------------------------------------------------------------

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fsp.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await fsp.stat(p)).isFile();
  } catch {
    return false;
  }
}

/**
 * The real path of `target`, resolving symlinks in the part that exists (a missing tail is appended as it is).
 */
async function realPathOf(target: string): Promise<string> {
  let probe = target;
  let suffix = '';
  for (;;) {
    try {
      const real = await fsp.realpath(probe);
      return suffix ? path.join(real, suffix) : real;
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return target;
      suffix = suffix ? path.join(path.basename(probe), suffix) : path.basename(probe);
      probe = parent;
    }
  }
}

/**
 * The root checks for every controls.* call: an absolute FTC project folder (TeamCode/src/main exists), and
 * controls.json (or the part of its path that exists) stays inside the project after resolving symlinks.
 */
export async function controlsTarget(dirArg: unknown): Promise<{ projectDir: string; file: string }> {
  const projectDir = projectDirArg(dirArg);
  if (!(await isDirectory(path.join(projectDir, 'TeamCode', 'src', 'main')))) {
    throw new Error(`This folder is not an FTC project: ${projectDir}`);
  }
  const file = controlsFilePath(projectDir);
  const realProject = await fsp.realpath(projectDir);
  if (!isInside(realProject, await realPathOf(file))) throw new Error(`${CONTROLS_FILE} is outside the project folder (a link points elsewhere)`);
  return { projectDir, file };
}

/** The file's bytes and modification time, or null when it does not exist. */
async function readCurrent(file: string, max: number): Promise<{ bytes: Uint8Array; mtime: number } | null> {
  let st;
  try {
    st = await fsp.stat(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  if (!st.isFile()) throw new Error(`${file} is not a file`);
  if (st.size > max) throw new Error(`${CONTROLS_FILE} is larger than ${max} bytes`);
  const buf = await fsp.readFile(file);
  return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), mtime: st.mtimeMs };
}

const decode = (bytes: Uint8Array) => new TextDecoder('utf-8').decode(bytes); // drops a leading BOM

/** controls.projectFile: where the file is and whether it exists; nothing is created. */
export async function controlsFileInfo(dirArg: unknown): Promise<ControlsFileInfo> {
  const { file } = await controlsTarget(dirArg);
  return { file, exists: await isFile(file) };
}

/** controls.read: the file's text, hash, and modification time, or null when it does not exist. */
export async function readControlsFile(dirArg: unknown): Promise<ControlsFileRead | null> {
  const { file } = await controlsTarget(dirArg);
  const cur = await readCurrent(file, CONTROLS_FILE_MAX_BYTES);
  return cur && { text: decode(cur.bytes), hash: autoFileHash(cur.bytes), mtime: cur.mtime };
}

/**
 * controls.write.  Validates the text, then compares the file's hash with opts.baseHash (a mismatch returns stale and
 * writes nothing).  A dry run returns the same result with written false.  Otherwise the old file is kept as
 * controls.json.kinetic-bak and the new text is written atomically (both skipped when the text is unchanged).
 */
export async function writeControlsFile(dirArg: unknown, textArg: unknown, optsArg: unknown): Promise<ControlsWriteResult> {
  const { file } = await controlsTarget(dirArg);
  const after = validateControlsText(textArg);
  const { dryRun, baseHash } = writeOptions(optsArg);
  const cur = await readCurrent(file, BEFORE_MAX_BYTES);
  const currentHash = cur ? autoFileHash(cur.bytes) : null;
  const hash = autoFileHash(after);
  // a real write must say which file it previewed: a write with no baseHash would skip the stale check
  if (!dryRun && baseHash === undefined) throw new Error('A save needs the hash from its preview (baseHash)');
  const stale = isStale(currentHash, baseHash);
  // baseHash: the raw bytes' hash, the one Apply is compared with (`before` is decoded text: no BOM, invalid bytes replaced)
  const result: ControlsWriteResult = { file, before: cur ? decode(cur.bytes) : null, after, hash, baseHash: currentHash, written: false, stale, backup: null };
  if (dryRun || stale) return result;
  let backup: string | null = null;
  if (currentHash !== hash) {
    if (cur) {
      backup = backupPathFor(file);
      await writeAtomic(backup, cur.bytes);
    }
    await writeAtomic(file, after);
  }
  return { ...result, written: true, backup };
}

/**
 * True when an Auto Builder project lives in `root` (assets/kinetic): kinetic.project.json, a paths/ folder, or an
 * autos/ folder.  The folder alone does not count, because writing controls.json creates it too (autos.projectRoot).
 */
export async function hasAutoProject(root: string): Promise<boolean> {
  return (await isFile(path.join(root, AUTO_PROJECT_FILE))) || (await isDirectory(path.join(root, 'paths'))) || (await isDirectory(path.join(root, 'autos')));
}
