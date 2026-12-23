// source.* : write live-tuned values back into the Java source (Tunables, Drive Tuning, Mechanisms); read each field's
// Javadoc; scan for gamepad uses; create a new file without ever replacing one.  Every write follows
// MECHANISM-TOOLS-SPEC §4.2.5 rule 7: a backup copy first, a re-check that the file has not changed since the preview
// (baseHash), and an atomic write.  Both writers also write Kotlin (INTEROP-SPEC §6.8, T25; DRIVE-TUNING-SPEC §5.6):
// writeTunables looks a class with no .java file up in the .kt files of src/main/java and src/main/kotlin
// (electron/lib/kotlinSource.ts writes it), and writeTargets edits a .kt target in javaPatterns' Kotlin mode.
import { app } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  BackupInfo,
  ControlScanHit,
  CreateFileResult,
  FieldDoc,
  SourceEdit,
  SourceWriteOptions,
  TargetEdit,
  TargetEditResult,
  TunableChange,
} from '../../shared/ipc';
import { TEAMCODE_KOTLIN_PATH } from '../../shared/names';
import { autoFileHash } from '../../shared/protocol';
import { writeAtomic } from '../lib/atomicWrite';
import { scanProjectControls } from '../lib/controlScan';
import { applyTargetEdits, checkTargetEdits } from '../lib/javaPatterns';
import { applyTunablesToSource, fieldDocsInSource, splitClassName } from '../lib/javaSource';
import { applyKotlinTunables, findKotlinChain, kotlinJvmName, tokenizeKotlin } from '../lib/kotlinSource';
import { decodeSource, encodeSource } from '../lib/sourceText';
import { findFiles } from './files';
import { TEAMCODE_JAVA } from './project';
import { absPath, errText, exists, str } from './util';

/** Resolves the .java file declaring a JVM class name (top-level class = the part before '$'). */
export async function resolveClassFile(projectDir: string, className: string, cache: Map<string, string | null>): Promise<string | null> {
  const { pkg, chain } = splitClassName(className);
  const outer = chain[0];
  if (!outer) return null;
  const key = `${pkg}.${outer}`;
  if (cache.has(key)) return cache.get(key)!;
  const root = path.join(projectDir, TEAMCODE_JAVA);
  let found: string | null = null;
  const direct = path.join(root, ...pkg.split('.').filter(Boolean), `${outer}.java`);
  if (exists(direct)) found = direct;
  else {
    // Fallback: a file declaring `class Outer` (top-level classes need not match the file name if not public).
    const re = new RegExp(`\\b(class|interface|enum|record)\\s+${outer.replace(/\$/g, '\\$')}\\b`);
    for (const f of await findFiles(root, '*.java', 5000)) {
      const text = await fsp.readFile(f, 'utf8').catch(() => '');
      if (re.test(text) && (!pkg || new RegExp(`^\\s*package\\s+${pkg.replace(/\./g, '\\.')}\\s*;`, 'm').test(text))) {
        found = f;
        break;
      }
    }
  }
  cache.set(key, found);
  return found;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The path is inside the folder (after links are resolved where it exists): Kinetic never writes outside the project. */
async function insideFolder(dir: string, file: string): Promise<boolean> {
  const realDir = await fsp.realpath(dir).catch(() => path.resolve(dir));
  const real = await fsp.realpath(file).catch(() => null);
  if (!real) return false;
  const r = path.relative(realDir, real);
  return r !== '' && !r.startsWith('..') && !path.isAbsolute(r);
}

/**
 * Resolves the .kt file declaring a JVM class name: `object Outer` or `class Outer` (its companion object holds the
 * static fields), or the top of `<File>.kt` for `<File>Kt` (or a file whose @file:JvmName is the name).  Kotlin files may
 * sit in src/main/java or src/main/kotlin, and their names and folders need not match the package, so the package line
 * and the declaration are checked.  Only files inside the project folder are returned.
 */
export async function resolveKotlinClassFile(projectDir: string, className: string, cache: Map<string, string | null>): Promise<string | null> {
  const { pkg, chain } = splitClassName(className);
  const outer = chain[0];
  if (!outer) return null;
  const key = `kt:${pkg}.${outer}`;
  if (cache.has(key)) return cache.get(key)!;
  const fileKt = chain.length === 1 && /.Kt$/.test(outer) ? outer.slice(0, -2) : null;
  const pkgRe = new RegExp(`^\\s*package\\s+${escapeRe(pkg)}\\s*;?\\s*(?://.*)?$`, 'm');
  // A top-level declaration in code (the tokenizer skips comments and strings, and a nested type is not the class).
  const declares = (f: string, text: string) => {
    if (pkg ? !pkgRe.test(text) : /^\s*package\s/m.test(text)) return false;
    const base = path.basename(f, path.extname(f));
    if (!text.includes(outer) && base !== fileKt) return false;
    return findKotlinChain(tokenizeKotlin(text), [outer], base, kotlinJvmName(text)) !== null;
  };
  const roots = [path.join(projectDir, TEAMCODE_JAVA), path.join(projectDir, ...TEAMCODE_KOTLIN_PATH.split('/'))];
  let found: string | null = null;
  search: for (const root of roots) {
    for (const base of fileKt ? [fileKt, outer] : [outer]) {
      const direct = path.join(root, ...pkg.split('.').filter(Boolean), `${base}.kt`);
      if (!exists(direct)) continue;
      const text = await fsp.readFile(direct, 'utf8').catch(() => '');
      if (declares(direct, text) && (await insideFolder(projectDir, direct))) {
        found = direct;
        break search;
      }
    }
  }
  if (!found) {
    search2: for (const root of roots) {
      for (const f of await findFiles(root, '*.kt', 5000)) {
        const text = await fsp.readFile(f, 'utf8').catch(() => '');
        if (declares(f, text) && (await insideFolder(projectDir, f))) {
          found = f;
          break search2;
        }
      }
    }
  }
  cache.set(key, found);
  return found;
}

/** A failed edit for one requested change. */
function failed(file: string, c: TunableChange, error: string): SourceEdit {
  return { file, field: c.field, className: c.className, line: 0, before: '', after: '', ok: false, error };
}

function checkChanges(v: unknown): TunableChange[] {
  if (!Array.isArray(v)) throw new Error('changes must be an array');
  return v.map((c, i) => {
    if (!c || typeof c !== 'object') throw new Error(`changes[${i}] is not an object`);
    const o = c as TunableChange;
    return { className: str(o.className, `changes[${i}].className`), field: str(o.field, `changes[${i}].field`), type: String(o.type ?? ''), value: o.value };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Save infrastructure shared by every writer (backup, re-check, exclusive create)
// ---------------------------------------------------------------------------------------------------------------

/** The suffix of the copy kept beside a source file before Kinetic changes it. */
export const SOURCE_BACKUP_SUFFIX = '.kinetic-bak';
/** The largest file source.createFile writes (4 MB). */
export const CREATE_FILE_MAX_BYTES = 4 * 1024 * 1024;

/** The optional opts argument of writeTunables and writeTargets. */
export function sourceWriteOptions(v: unknown): SourceWriteOptions {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object') throw new Error('opts must be an object');
  const b = (v as SourceWriteOptions).baseHashes;
  if (b === undefined || b === null) return {};
  if (typeof b !== 'object' || Array.isArray(b) || Object.values(b).some((h) => typeof h !== 'string')) {
    throw new Error('opts.baseHashes must map file paths to hashes');
  }
  return { baseHashes: { ...b } };
}

/** The preview's hash of a file: by the absolute path, else by one of the other names the request used. */
function expectedHash(opts: SourceWriteOptions, file: string, aliases: string[] = []): string | undefined {
  const b = opts.baseHashes;
  if (!b) return undefined;
  for (const k of [file, ...aliases]) if (Object.prototype.hasOwnProperty.call(b, k)) return b[k];
  return undefined;
}

/** "<file> changed since the preview" (one message for every writer). */
export function staleMessage(file: string): string {
  return `${path.basename(file)} changed since the preview, so nothing was written to it. Preview the changes again.`;
}

/**
 * Copies a file's bytes (as read before the change) to `<file>.kinetic-bak`; when that copy cannot be written (a
 * read-only project folder, a locked or odd path), to `<appDataDir>/source-backups/` instead (dated name).  Both copies
 * are written atomically; when neither can be written the first error is thrown and the caller writes nothing.
 */
export async function backupFile(file: string, bytes: Uint8Array, appDataDir: () => string, now = Date.now()): Promise<BackupInfo> {
  const beside = file + SOURCE_BACKUP_SUFFIX;
  let first: unknown;
  try {
    await writeAtomic(beside, bytes);
    return { file, backup: beside, inAppData: false, time: now };
  } catch (e) {
    first = e;
  }
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  const backup = path.join(appDataDir(), 'source-backups', `${stamp}-${autoFileHash(file)}-${path.basename(file)}${SOURCE_BACKUP_SUFFIX}`);
  try {
    await writeAtomic(backup, bytes);
  } catch {
    throw first;
  }
  return { file, backup, inAppData: true, time: now };
}

const userDataDir = () => app.getPath('userData');

/** The file's bytes as a Uint8Array view. */
async function readBytes(file: string): Promise<Uint8Array> {
  const buf = await fsp.readFile(file);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/**
 * source.createFile: creates a new file (and its folders) only when it does not exist; an existing file is never
 * replaced (created false, with its hash).  The text goes to a temporary file first, then is linked into place, so the
 * file appears whole or not at all (a plain exclusive create where links are not supported).
 */
export async function createFile(pathArg: unknown, textArg: unknown): Promise<CreateFileResult> {
  const file = absPath(pathArg, 'path');
  const text = str(textArg, 'text');
  if (Buffer.byteLength(text, 'utf8') > CREATE_FILE_MAX_BYTES) throw new Error(`The text is larger than ${CREATE_FILE_MAX_BYTES} bytes`);
  const existing = async (): Promise<CreateFileResult> => ({ file, created: false, hash: autoFileHash(await readBytes(file)) });
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    await fsp.writeFile(tmp, text, { encoding: 'utf8', flag: 'wx' });
    try {
      await fsp.link(tmp, file);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? '';
      if (code === 'EEXIST') return await existing();
      if (!['EPERM', 'ENOTSUP', 'EXDEV', 'ENOSYS', 'EINVAL'].includes(code)) throw e;
      try {
        await fsp.writeFile(file, text, { encoding: 'utf8', flag: 'wx' });
      } catch (e2) {
        if ((e2 as NodeJS.ErrnoException).code === 'EEXIST') return await existing();
        throw e2;
      }
    }
  } finally {
    await fsp.rm(tmp, { force: true }).catch(() => undefined);
  }
  return { file, created: true, hash: autoFileHash(text) };
}

export async function writeTunables(dirArg: unknown, changesArg: unknown, dryRunArg: unknown, optsArg?: unknown): Promise<SourceEdit[]> {
  const dir = absPath(dirArg, 'projectDir');
  const changes = checkChanges(changesArg);
  const dryRun = dryRunArg !== false;
  const opts = sourceWriteOptions(optsArg);
  const cache = new Map<string, string | null>();
  const byFile = new Map<string, TunableChange[]>();
  const edits: SourceEdit[] = [];
  for (const c of changes) {
    const file = (await resolveClassFile(dir, c.className, cache)) ?? (await resolveKotlinClassFile(dir, c.className, cache));
    if (!file) {
      const kotlinRoot = path.join(dir, ...TEAMCODE_KOTLIN_PATH.split('/'));
      edits.push(failed('', c, `No .java or .kt file for ${c.className} under ${path.join(dir, TEAMCODE_JAVA)} or ${kotlinRoot}`));
      continue;
    }
    byFile.set(file, [...(byFile.get(file) ?? []), c]);
  }
  for (const [file, list] of byFile) {
    let text: string;
    let bytes: Uint8Array;
    try {
      bytes = await readBytes(file);
      text = decodeSource(bytes);
    } catch (e) {
      for (const c of list) edits.push(failed(file, c, `Cannot read ${file}: ${e}`));
      continue;
    }
    const baseHash = autoFileHash(bytes);
    const expected = expectedHash(opts, file);
    try {
      const res = /\.kt$/i.test(file) ? applyKotlinTunables(text, file, list) : applyTunablesToSource(text, file, list);
      for (const e of res.edits) e.baseHash = baseHash;
      const data = encodeSource(res.text, bytes, file); // refused in the preview too
      if (expected !== undefined && expected !== baseHash) {
        for (const e of res.edits) Object.assign(e, { ok: false, stale: true, error: staleMessage(file), after: e.before });
      } else if (!dryRun && res.text !== text) {
        const backup = await backupFile(file, bytes, userDataDir);
        await writeAtomic(file, data);
        for (const e of res.edits) e.backup = backup.backup;
      }
      edits.push(...res.edits);
    } catch (e) {
      for (const c of list) edits.push(failed(file, c, errText(e)));
    }
  }
  // Same order as the request.
  const order = new Map(changes.map((c, i) => [`${c.className}#${c.field}`, i]));
  return edits.sort((a, b) => (order.get(`${a.className}#${a.field}`) ?? 0) - (order.get(`${b.className}#${b.field}`) ?? 0));
}

/** A TargetEdit's .java or .kt file: absolute inside the project folder (symlinks resolved where the path exists). */
async function targetFile(dir: string, realDir: string, rel: string): Promise<{ file: string; problem?: { status: 'missing' | 'manual'; error: string } }> {
  const file = path.resolve(dir, rel);
  const inside = (root: string, p: string) => {
    const r = path.relative(root, p);
    return r !== '' && !r.startsWith('..') && !path.isAbsolute(r);
  };
  if (!inside(dir, file)) return { file, problem: { status: 'missing', error: `${rel} is outside the project folder` } };
  if (!/\.(java|kt)$/i.test(file)) return { file, problem: { status: 'manual', error: `Kinetic writes only .java and .kt files, so edit ${path.basename(file)} by hand` } };
  const real = await fsp.realpath(file).catch(() => null);
  if (real && !inside(realDir, real)) return { file, problem: { status: 'missing', error: `${rel} is outside the project folder (a link points elsewhere)` } };
  return { file };
}

function targetFailure(file: string, e: TargetEdit, status: TargetEditResult['status'], error: string, baseHash = ''): TargetEditResult {
  const r: TargetEditResult = { file, field: e.member, className: e.classChain.join('$'), line: 0, before: '', after: '', ok: false, error, status, baseHash };
  if (e.id !== undefined) r.id = e.id;
  return r;
}

/**
 * source.writeTargets (Drive Tuning, Mechanisms): one result per edit in request order.  Groups the edits by file,
 * applies them through javaPatterns.applyTargetEdits (a .kt file in its Kotlin mode, INTEROP-SPEC §6.8), and on a real
 * write re-checks opts.baseHashes, backs the file up, and writes it atomically.  A dry run is the preview: the same
 * results, nothing written.  Java and Kotlin files share the project-folder limits, backups, and re-checks.
 */
export async function writeTargets(dirArg: unknown, editsArg: unknown, dryRunArg: unknown, optsArg?: unknown): Promise<TargetEditResult[]> {
  const dir = absPath(dirArg, 'projectDir');
  const edits = checkTargetEdits(editsArg);
  const dryRun = dryRunArg !== false;
  const opts = sourceWriteOptions(optsArg);
  const realDir = await fsp.realpath(dir).catch(() => dir);
  const results: TargetEditResult[] = new Array(edits.length);
  const byFile = new Map<string, { idx: number[]; names: Set<string> }>();
  for (let i = 0; i < edits.length; i++) {
    const t = await targetFile(dir, realDir, edits[i].file);
    if (t.problem) {
      results[i] = targetFailure(t.file, edits[i], t.problem.status, t.problem.error);
      continue;
    }
    const g = byFile.get(t.file) ?? { idx: [], names: new Set<string>() };
    g.idx.push(i);
    g.names.add(edits[i].file);
    byFile.set(t.file, g);
  }
  for (const [file, g] of byFile) {
    const list = g.idx.map((i) => edits[i]);
    let bytes: Uint8Array;
    try {
      bytes = await readBytes(file);
    } catch (e) {
      const msg = (e as NodeJS.ErrnoException).code === 'ENOENT' ? `No file ${path.relative(dir, file)} in the project` : `Cannot read ${file}: ${errText(e)}`;
      g.idx.forEach((i) => (results[i] = targetFailure(file, edits[i], 'missing', msg)));
      continue;
    }
    const text = decodeSource(bytes);
    const baseHash = autoFileHash(bytes);
    // The language comes from the file extension; a .java file takes the default (Java) path unchanged.
    const out = /\.kt$/i.test(file) ? applyTargetEdits(text, file, list, { language: 'kotlin' }) : applyTargetEdits(text, file, list);
    for (const r of out.results) r.baseHash = baseHash;
    const expected = expectedHash(opts, file, [...g.names]);
    if (expected !== undefined && expected !== baseHash) {
      for (const r of out.results) Object.assign(r, { status: 'stale', ok: false, stale: true, error: staleMessage(file), after: r.before });
    } else if (out.text !== text) {
      try {
        const data = encodeSource(out.text, bytes, file); // refused in the preview too
        const backup = dryRun ? null : await backupFile(file, bytes, userDataDir);
        if (backup) await writeAtomic(file, data);
        for (const r of out.results) {
          if (!backup || r.status !== 'ok') continue;
          r.backup = backup.backup;
          r.backupInfo = backup;
        }
      } catch (e) {
        // Nothing was written to this file (the backup comes first and the write is atomic); the other files still are.
        const error = `${path.basename(file)} could not be saved, so nothing was written to it: ${errText(e)}`;
        for (const r of out.results) {
          if (r.status !== 'ok') continue;
          Object.assign(r, { status: 'manual', ok: false, error, manualText: r.after, after: r.before });
        }
      }
    }
    g.idx.forEach((i, k) => (results[i] = out.results[k]));
  }
  return results;
}

export async function fieldDocs(dirArg: unknown, namesArg: unknown): Promise<FieldDoc[]> {
  const dir = absPath(dirArg, 'projectDir');
  if (!Array.isArray(namesArg)) throw new Error('classNames must be an array');
  const cache = new Map<string, string | null>();
  const texts = new Map<string, string>();
  const out: FieldDoc[] = [];
  for (const n of new Set(namesArg.map((x, i) => str(x, `classNames[${i}]`)))) {
    const file = await resolveClassFile(dir, n, cache);
    if (!file) continue;
    if (!texts.has(file)) texts.set(file, await readBytes(file).then(decodeSource, () => ''));
    out.push(...fieldDocsInSource(texts.get(file)!, file, n));
  }
  return out;
}

/**
 * Best-effort scan of TeamCode/src/main/java for gamepad uses (Controllers page suggestions; electron/lib/controlScan.ts).
 * Hit files are project-relative with '/' separators.  [] when the folder has no TeamCode sources.
 */
export async function scanControls(dirArg: unknown): Promise<ControlScanHit[]> {
  const dir = absPath(dirArg, 'projectDir');
  return (await scanProjectControls(dir)).hits;
}
