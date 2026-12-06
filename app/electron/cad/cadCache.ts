// The CAD import cache (Robot 3D, item 8 S9): every imported model's raw mesh, so a second import of the same file and
// every reprocess (a new quality) skip the slow read. Node only (no electron import): the utility process
// (cadWorker.ts) writes entries, electron/ipc/cad.ts lists and clears them, and `node --test` loads it directly.
//
// Layout: <userData>/cad-cache/<key>/ with the raw mesh as fieldcad/tool/convert.mjs writes it:
//   pos.f32      every part's positions, float32, back to back
//   idx.u32      every part's triangle indices, uint32, back to back (each part's own vertex numbers)
//   meshes.json  { format, key, name, importer, source: { format, units, upAxis }, warnings,
//                  meshes: [{ i, name, color: '#rrggbb', noSimplify, posOff, posLen, idxOff, idxLen }] }
// The key is the sha256 of the file's bytes, the importer version, and the read options, so a new Kinetic with a
// changed reader never reuses an old mesh. An entry is written into a temporary folder and renamed into place, so a
// canceled job (a killed process) never leaves half an entry. The cache holds at most 2 GB (CAD_CACHE_CAP_BYTES):
// above it the entries used longest ago go first (using an entry touches meshes.json).
//
// The path rules of the cad IPC live here too (checkImportFile, checkExportFolder), so the main process and the tests
// share them without loading electron.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { colorFromHex, colorToHex, DEFAULT_COLOR, makeDoc, makePart } from '../../shared/cad/meshDoc.ts';
import type { MeshDoc, MeshFormat, MeshPart } from '../../shared/cad/meshDoc.ts';
import type { CadCacheEntry, CadCacheInfo } from '../../shared/ipc.ts';
import type { LengthUnits, UpAxis } from '../../shared/robot3d.ts';

// Messages for the import dialog (sentence case, American English; the copy lint reads these constants).
const NOT_A_FILE = 'Choose a model file to import. This path is not a file.';
const FILE_MISSING = 'This model file was not found. It may have been moved or deleted.';
const NOT_A_FOLDER = 'Choose a folder to save the model in. This path is not a folder.';
const FOLDER_MISSING = 'This folder was not found. Choose another folder to save the model in.';
const NOT_ABSOLUTE = 'This path is not a full path. Choose the file again.';
const BAD_KEY = 'This import is not in the cache. Import the file again.';

/** The cache folder's name under the app data folder. */
export const CAD_CACHE_FOLDER = 'cad-cache';
/** The most the cache holds (2 GB); above it the oldest entries go first. */
export const CAD_CACHE_CAP_BYTES = 2 * 1024 * 1024 * 1024;
/** The format of meshes.json. */
export const CAD_CACHE_FORMAT = 'kinetic.cadcache/1';
/** The cache's own layout version, part of every key with the reader's version. */
export const CAD_CACHE_VERSION = 'cache-1';

const KEY_RE = /^[0-9a-f]{64}$/;
const TMP_MARK = '.tmp-';
/** How many times an entry is put in place before the write gives up. */
const PLACE_TRIES = 5;
/** A temporary entry folder older than this is a leftover of a killed job. */
const STALE_TMP_MS = 60 * 60 * 1000;

/** <userData>/cad-cache. */
export function cadCacheDir(userData: string): string {
  return path.join(userData, CAD_CACHE_FOLDER);
}

/** True for a well-formed cache key (64 lowercase hex digits). */
export function isCacheKey(v: unknown): boolean {
  return typeof v === 'string' && KEY_RE.test(v);
}

/** The key as given, or a thrown error when it is not a cache key. */
export function cacheKeyArg(v: unknown): string {
  if (!isCacheKey(v)) throw new Error(BAD_KEY);
  return v as string;
}

/** JSON with object keys sorted at every level, so equal options always give the same text. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => stableJson(x)).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/**
 * The cache key: sha256 of the bytes, then the importer version and the read options (stable JSON). Only options that
 * change the raw mesh belong here (the format and the triangulation), never the quality, which reprocess changes.
 */
export function cadCacheKey(bytes: Uint8Array, importerVersion: string, options: Record<string, unknown> = {}): string {
  const h = createHash('sha256');
  h.update(bytes);
  h.update('\0');
  h.update(`${CAD_CACHE_VERSION}/${importerVersion}`);
  h.update('\0');
  h.update(stableJson(options));
  return h.digest('hex');
}

// ------------------------------------------------------------------------------------------------ entries

interface MeshMeta {
  i: number;
  name: string;
  color: string;
  noSimplify: boolean;
  posOff: number;
  posLen: number;
  idxOff: number;
  idxLen: number;
}

export interface CacheMeta {
  format: string;
  key: string;
  /** The imported file's name. */
  name: string;
  importer: string;
  created: number;
  source: { format: MeshFormat; units: LengthUnits | null; upAxis: UpAxis | null };
  warnings: string[];
  meshes: MeshMeta[];
}

/** The folder of one entry. */
export function entryDir(cacheDir: string, key: string): string {
  return path.join(cacheDir, cacheKeyArg(key));
}

/** True when the entry is complete (its meshes.json is there). */
export function hasCacheEntry(cacheDir: string, key: string): boolean {
  return isCacheKey(key) && fs.existsSync(path.join(cacheDir, key, 'meshes.json'));
}

/**
 * Writes a raw mesh document as an entry (replacing a missing or damaged entry with the same key; a complete one is
 * kept, since the same key holds the same mesh). Written into a temporary folder and renamed into place.
 */
export async function writeCacheEntry(cacheDir: string, key: string, doc: MeshDoc, info: { name: string; importer: string }): Promise<void> {
  const final = entryDir(cacheDir, key);
  await fsp.mkdir(cacheDir, { recursive: true });
  const tmp = `${final}${TMP_MARK}${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  await fsp.mkdir(tmp, { recursive: true });
  try {
    let posLen = 0, idxLen = 0;
    for (const p of doc.parts) {
      posLen += p.positions.length;
      idxLen += p.indices.length;
    }
    const pos = new Float32Array(posLen);
    const idx = new Uint32Array(idxLen);
    const meshes: MeshMeta[] = [];
    let po = 0, io = 0;
    doc.parts.forEach((p, i) => {
      pos.set(p.positions, po);
      idx.set(p.indices, io);
      meshes.push({ i, name: p.name, color: colorToHex(p.color), noSimplify: p.noSimplify, posOff: po, posLen: p.positions.length, idxOff: io, idxLen: p.indices.length });
      po += p.positions.length;
      io += p.indices.length;
    });
    const meta: CacheMeta = {
      format: CAD_CACHE_FORMAT,
      key,
      name: info.name,
      importer: info.importer,
      created: Date.now(),
      source: { format: doc.format, units: doc.units, upAxis: doc.upAxis },
      warnings: [...doc.warnings],
      meshes,
    };
    await fsp.writeFile(path.join(tmp, 'pos.f32'), new Uint8Array(pos.buffer, pos.byteOffset, pos.byteLength));
    await fsp.writeFile(path.join(tmp, 'idx.u32'), new Uint8Array(idx.buffer, idx.byteOffset, idx.byteLength));
    // meshes.json last: its presence marks a complete entry.
    await fsp.writeFile(path.join(tmp, 'meshes.json'), `${JSON.stringify(meta)}\n`, 'utf8');
    // The same key holds the same mesh, so a complete entry already in place (another job read the same file at the
    // same time) is kept and this copy dropped; a missing or damaged one is replaced. A few tries ride out the other
    // job's rename (Windows refuses to delete a folder that is being renamed).
    for (let attempt = 1; ; attempt++) {
      if (await entryComplete(cacheDir, key)) {
        await fsp.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
        return;
      }
      try {
        await fsp.rm(final, { recursive: true, force: true });
        await fsp.rename(tmp, final);
        return;
      } catch (e) {
        if (attempt >= PLACE_TRIES) throw e;
        await new Promise((r) => setTimeout(r, 25 * attempt));
      }
    }
  } catch (e) {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    throw e;
  }
}

/** True when the entry's meshes.json is readable and its pos.f32 and idx.u32 hold every mesh it lists. */
async function entryComplete(cacheDir: string, key: string): Promise<boolean> {
  const meta = await readCacheMeta(cacheDir, key);
  if (!meta) return false;
  let posLen = 0, idxLen = 0;
  for (const m of meta.meshes) {
    posLen = Math.max(posLen, m.posOff + m.posLen);
    idxLen = Math.max(idxLen, m.idxOff + m.idxLen);
  }
  const size = (name: string) => fsp.stat(path.join(cacheDir, key, name)).then((st) => st.size, () => -1);
  return (await size('pos.f32')) === posLen * 4 && (await size('idx.u32')) === idxLen * 4;
}

/** The entry's meshes.json, or null when the entry is missing or unreadable. */
export async function readCacheMeta(cacheDir: string, key: string): Promise<CacheMeta | null> {
  if (!isCacheKey(key)) return null;
  try {
    const meta = JSON.parse(await fsp.readFile(path.join(cacheDir, key, 'meshes.json'), 'utf8')) as CacheMeta;
    if (meta.format !== CAD_CACHE_FORMAT || meta.key !== key || !Array.isArray(meta.meshes)) return null;
    return meta;
  } catch {
    return null;
  }
}

/**
 * The entry as a mesh document, or null when it is missing or damaged (the caller reads the file again). Reading
 * touches the entry, so it counts as recently used.
 */
export async function readCacheEntry(cacheDir: string, key: string): Promise<{ doc: MeshDoc; meta: CacheMeta } | null> {
  const meta = await readCacheMeta(cacheDir, key);
  if (!meta) return null;
  const dir = path.join(cacheDir, key);
  try {
    const posBytes = await fsp.readFile(path.join(dir, 'pos.f32'));
    const idxBytes = await fsp.readFile(path.join(dir, 'idx.u32'));
    if (posBytes.byteLength % 4 || idxBytes.byteLength % 4) return null;
    // Copies into aligned buffers (a Buffer's offset into Node's pool need not be a multiple of 4).
    const pos = new Float32Array(posBytes.byteLength / 4);
    new Uint8Array(pos.buffer).set(posBytes);
    const idx = new Uint32Array(idxBytes.byteLength / 4);
    new Uint8Array(idx.buffer).set(idxBytes);
    const parts: MeshPart[] = [];
    for (const m of meta.meshes) {
      if (m.posOff + m.posLen > pos.length || m.idxOff + m.idxLen > idx.length) return null;
      parts.push(
        makePart(m.name, pos.slice(m.posOff, m.posOff + m.posLen), idx.slice(m.idxOff, m.idxOff + m.idxLen), {
          color: colorFromHex(m.color) ?? DEFAULT_COLOR,
          noSimplify: !!m.noSimplify,
        }),
      );
    }
    const doc = makeDoc(meta.source.format, parts, { units: meta.source.units, upAxis: meta.source.upAxis, warnings: meta.warnings ?? [] });
    await touchCacheEntry(cacheDir, key);
    return { doc, meta };
  } catch {
    return null;
  }
}

/** Marks an entry as just used (its meshes.json time). */
export async function touchCacheEntry(cacheDir: string, key: string, when = new Date()): Promise<void> {
  if (!isCacheKey(key)) return;
  await fsp.utimes(path.join(cacheDir, key, 'meshes.json'), when, when).catch(() => undefined);
}

// ------------------------------------------------------------------------------------------------ listing, cap, clear

async function folderBytes(dir: string): Promise<number> {
  let total = 0;
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch((): fs.Dirent[] => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await folderBytes(p);
    else total += await fsp.stat(p).then((s) => s.size).catch(() => 0);
  }
  return total;
}

/** Every complete entry, newest first, with its size, its file name, and when it was last used. */
export async function listCacheEntries(cacheDir: string): Promise<CadCacheEntry[]> {
  const out: CadCacheEntry[] = [];
  for (const e of await fsp.readdir(cacheDir, { withFileTypes: true }).catch((): fs.Dirent[] => [])) {
    if (!e.isDirectory() || !isCacheKey(e.name)) continue;
    const meta = path.join(cacheDir, e.name, 'meshes.json');
    const stat = await fsp.stat(meta).catch(() => null);
    if (!stat) continue;
    const m = await readCacheMeta(cacheDir, e.name);
    const entry: CadCacheEntry = { key: e.name, bytes: await folderBytes(path.join(cacheDir, e.name)), modified: stat.mtimeMs };
    if (m?.name) entry.name = m.name;
    out.push(entry);
  }
  return out.sort((a, b) => b.modified - a.modified);
}

/** The cache folder, its entries (newest first), their total size, and the cap. */
export async function cacheInfo(cacheDir: string, capBytes = CAD_CACHE_CAP_BYTES): Promise<CadCacheInfo> {
  const entries = await listCacheEntries(cacheDir);
  let bytes = 0;
  for (const e of entries) bytes += e.bytes;
  return { dir: cacheDir, bytes, capBytes, entries };
}

/**
 * Deletes the entries used longest ago until the cache fits the cap, never the `keep` entry (the one just written).
 * Also removes temporary folders left by killed jobs. Returns the deleted keys, oldest first.
 */
export async function enforceCacheCap(cacheDir: string, capBytes = CAD_CACHE_CAP_BYTES, keep?: string): Promise<string[]> {
  const now = Date.now();
  for (const e of await fsp.readdir(cacheDir, { withFileTypes: true }).catch((): fs.Dirent[] => [])) {
    if (!e.isDirectory() || !e.name.includes(TMP_MARK)) continue;
    const p = path.join(cacheDir, e.name);
    const stat = await fsp.stat(p).catch(() => null);
    if (stat && now - stat.mtimeMs > STALE_TMP_MS) await fsp.rm(p, { recursive: true, force: true }).catch(() => undefined);
  }
  const entries = await listCacheEntries(cacheDir);
  let total = 0;
  for (const e of entries) total += e.bytes;
  const evicted: string[] = [];
  for (const e of [...entries].reverse()) {
    if (total <= capBytes) break;
    if (e.key === keep) continue;
    await fsp.rm(path.join(cacheDir, e.key), { recursive: true, force: true });
    total -= e.bytes;
    evicted.push(e.key);
  }
  return evicted;
}

/** Deletes every entry (and any leftover temporary folder). The cache folder itself stays. */
export async function clearCache(cacheDir: string): Promise<void> {
  for (const e of await fsp.readdir(cacheDir, { withFileTypes: true }).catch((): fs.Dirent[] => [])) {
    if (!e.isDirectory() || !(isCacheKey(e.name) || e.name.includes(TMP_MARK))) continue;
    await fsp.rm(path.join(cacheDir, e.name), { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------------------------------------ path rules

function absoluteArg(v: unknown): string {
  if (typeof v !== 'string' || !v || v.includes('\0') || !path.isAbsolute(v)) throw new Error(NOT_ABSOLUTE);
  return path.normalize(v);
}

/** cad.import's path: absolute and an existing file (not a folder). Returns it normalized, or throws a sentence. */
export function checkImportFile(v: unknown): string {
  const p = absoluteArg(v);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(p);
  } catch {
    throw new Error(FILE_MISSING);
  }
  if (!stat.isFile()) throw new Error(NOT_A_FILE);
  return p;
}

/** cad.export's destDir: absolute and an existing folder (not a file). Returns it normalized, or throws a sentence. */
export function checkExportFolder(v: unknown): string {
  const p = absoluteArg(v);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(p);
  } catch {
    throw new Error(FOLDER_MISSING);
  }
  if (!stat.isDirectory()) throw new Error(NOT_A_FOLDER);
  return p;
}
