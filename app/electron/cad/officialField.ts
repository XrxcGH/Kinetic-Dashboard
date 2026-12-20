// FIRST's official field CAD, imported on this computer only (Robot 3D, item 8 S29, ROBOT3D-SPEC §3c, plan C9). FIRST
// publishes the field CAD without a license, so Kinetic never ships, bundles, commits, or copies it: the user downloads
// it and imports it here, and the result stays in the app data folder, never in a project or a repository.
//
// The import:
//   1. The source is the zip from FIRST's download page or the STEP file inside it. A zip is read with
//      electron/lib/zip.ts and its STEP file (the largest .step or .stp entry) is written to a fresh temporary folder
//      under the system temp folder, which is removed afterward whatever happens. The zip's entry names are never used
//      as paths.
//   2. The same CAD utility process as cad.import (electron/cad/cadWorker.ts, through electron/ipc/cad.ts runJob) reads
//      the STEP into the CAD cache (<userData>/cad-cache, cadCache.ts) and then exports it as a GLB into a temporary
//      folder inside <userData>/field-cad. The worker keeps the GLB in the CAD's own frame, scaled to meters.
//   3. The GLB is moved to <userData>/field-cad/official-field-<presetId>-<sha8>.glb and a .json next to it records
//      what it is (the names match the repository's **/official-field* ignore rule). Older imports of the same preset
//      go. The renderer (src/field/3d/officialFieldMesh.ts) places the GLB with the season preset's officialCad map
//      (src/field/3d/fieldModel.ts officialCadToPedro), so the GLB itself is never edited.
// The destination is refused when it sits inside a robot project or a repository (destinationProblem).
//
// Node only (no electron import), so `node --test` runs the whole pipeline with runCadJob in the test's own process.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  CadExportResult,
  CadJobResult,
  CadProgressEvent,
  CadQuality,
  OfficialFieldImportResult,
  OfficialFieldInfo,
} from '../../shared/ipc.ts';
import { writeAtomic } from '../lib/atomicWrite.ts';
import { readZip, type ZipEntry } from '../lib/zip.ts';

// Messages for the official field dialog (sentence case, American English; the copy lint reads these constants).
const NOT_FIELD_FILE = 'Choose the field CAD zip you downloaded from FIRST, or the STEP file inside it.';
const NO_STEP_IN_ZIP = 'This zip has no STEP file. Download the STEP version of the field CAD from FIRST, then try again.';
const ZIP_UNREADABLE = 'This zip could not be read. Download the field CAD from FIRST again, then try again.';
const STEP_TOO_BIG = 'This STEP file is over 200 MB, too big to be the field CAD. Download the field CAD from FIRST again.';
const BAD_PRESET = 'Choose a season field preset first.';
const INSIDE_PROJECT =
  "Kinetic's app data folder is inside a robot project or a repository, so the official field CAD was not saved there. Kinetic keeps it out of every project and repository.";
const SAVE_FAILED = 'Kinetic could not save the official field. Try again.';

/** The folder under the app data folder. */
export const OFFICIAL_FIELD_FOLDER = 'field-cad';
/** Every file name starts with this (caught by the repository's official-field ignore rule and the prepack guard). */
export const OFFICIAL_FIELD_PREFIX = 'official-field-';
/** The .json's format. */
export const OFFICIAL_FIELD_FORMAT = 'kinetic.officialfield/1';
/** The simplifier preset for the field (150k triangles: the page and the 3D Field widgets draw it). */
export const OFFICIAL_FIELD_QUALITY: CadQuality = 'medium';
/** The largest STEP file taken out of a zip (the worker refuses bigger ones too). */
export const OFFICIAL_STEP_MAX_BYTES = 200 * 1024 * 1024;

const PRESET_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const SHA8_RE = /^[0-9a-f]{8}$/;
const TMP_PREFIX = '.tmp-';
/** A temporary export folder older than this is a leftover of a killed import. */
const STALE_TMP_MS = 60 * 60 * 1000;

/**
 * What marks a robot project or a repository: a folder holding one of these. Gradle files and the FTC project folders
 * for a robot project, .git for a repository (the Kinetic repository included, where a development copy runs).
 */
export const PROJECT_MARKERS = ['.git', 'settings.gradle', 'settings.gradle.kts', 'build.gradle', 'gradlew', 'TeamCode', 'FtcRobotController'] as const;

/** <userData>/field-cad. */
export function officialFieldDir(userData: string): string {
  return path.join(userData, OFFICIAL_FIELD_FOLDER);
}

/** The preset id as given, or a thrown sentence when it is not a preset id (lowercase letters, digits, and dashes). */
export function presetIdArg(v: unknown): string {
  if (typeof v !== 'string' || !PRESET_RE.test(v)) throw new Error(BAD_PRESET);
  return v;
}

/** The GLB and .json names of a preset's import: official-field-<presetId>-<sha8>.glb and .json. */
export function officialFieldFileNames(presetId: string, sha8: string): { glb: string; json: string } {
  presetIdArg(presetId);
  if (!SHA8_RE.test(sha8)) throw new Error(SAVE_FAILED);
  const base = `${OFFICIAL_FIELD_PREFIX}${presetId}-${sha8}`;
  return { glb: `${base}.glb`, json: `${base}.json` };
}

/** Matches a preset's files (any import): group 1 is the sha8, group 2 the extension. */
export function officialFieldFilePattern(presetId: string): RegExp {
  presetIdArg(presetId);
  return new RegExp(`^${OFFICIAL_FIELD_PREFIX}${presetId}-([0-9a-f]{8})\\.(glb|json)$`);
}

/** The first 8 hex digits of a sha256. */
export function sha8Of(hexDigest: string): string {
  return hexDigest.slice(0, 8);
}

/**
 * Why `dir` may not hold the official field, or null: it (or a folder above it) holds a PROJECT_MARKERS entry, or it
 * is inside one of `roots` (folders known to be projects or repositories).
 */
export function destinationProblem(dir: string, roots: readonly string[] = []): string | null {
  const target = path.resolve(dir);
  const same = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  for (const r of roots) {
    const root = path.resolve(r);
    const rel = path.relative(root, target);
    if (same(root, target) || (rel && !rel.startsWith('..') && !path.isAbsolute(rel))) return INSIDE_PROJECT;
  }
  let at = target;
  for (;;) {
    for (const m of PROJECT_MARKERS) {
      if (fs.existsSync(path.join(at, m))) return INSIDE_PROJECT;
    }
    const up = path.dirname(at);
    if (up === at) return null;
    at = up;
  }
}

/** Throws the sentence of destinationProblem. */
export function checkOfficialFieldDestination(dir: string, roots: readonly string[] = []): void {
  const problem = destinationProblem(dir, roots);
  if (problem) throw new Error(problem);
}

/** The zip's STEP entry (the largest .step or .stp file), or a thrown sentence. */
export function stepEntryOf(entries: readonly ZipEntry[]): ZipEntry {
  const steps = entries.filter((e) => !e.dir && /\.(step|stp)$/i.test(e.name));
  if (!steps.length) throw new Error(NO_STEP_IN_ZIP);
  const best = steps.reduce((a, b) => (b.size > a.size ? b : a));
  if (best.size > OFFICIAL_STEP_MAX_BYTES) throw new Error(STEP_TOO_BIG);
  return best;
}

/** What a source file is: a zip, a STEP file, or null (by its extension, else by its first bytes). */
export function sourceKind(filePath: string, head?: Uint8Array): 'zip' | 'step' | null {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.zip') return 'zip';
  if (ext === '.step' || ext === '.stp') return 'step';
  if (!head || head.length < 4) return null;
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return 'zip';
  if (/^\s*ISO-10303-21/.test(String.fromCharCode(...head.subarray(0, 64)))) return 'step';
  return null;
}

function readHead(file: string): Uint8Array {
  const head = new Uint8Array(64);
  const fd = fs.openSync(file, 'r');
  try {
    const n = fs.readSync(fd, head, 0, head.length, 0);
    return head.subarray(0, n);
  } finally {
    fs.closeSync(fd);
  }
}

async function sha256File(file: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk as Buffer);
  return h.digest('hex');
}

/** A STEP file ready for the worker, its sha8, and the cleanup of anything made for it. */
export interface PreparedSource {
  stepPath: string;
  /** The name the worker's cache shows for it (the STEP entry's or file's own name). */
  stepName: string;
  sha8: string;
  cleanup(): Promise<void>;
}

/**
 * The STEP file of a source: the file itself, or the zip's STEP entry written to a fresh folder under `tmpRoot`
 * (removed by cleanup). Throws a sentence for a file that is neither.
 */
export async function prepareSource(source: string, tmpRoot = os.tmpdir()): Promise<PreparedSource> {
  const kind = sourceKind(source, readHead(source));
  if (!kind) throw new Error(NOT_FIELD_FILE);
  if (kind === 'step') {
    if (fs.statSync(source).size > OFFICIAL_STEP_MAX_BYTES) throw new Error(STEP_TOO_BIG);
    return { stepPath: source, stepName: path.basename(source), sha8: sha8Of(await sha256File(source)), cleanup: async () => {} };
  }
  let entries: ZipEntry[];
  try {
    entries = readZip(await fsp.readFile(source));
  } catch {
    throw new Error(ZIP_UNREADABLE);
  }
  const entry = stepEntryOf(entries);
  let bytes: Buffer;
  try {
    bytes = entry.read();
  } catch {
    throw new Error(ZIP_UNREADABLE);
  }
  const dir = await fsp.mkdtemp(path.join(tmpRoot, 'kinetic-field-cad-'));
  const cleanup = () => fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  try {
    // A fixed name: the zip's own entry path never reaches the file system.
    const ext = /\.stp$/i.test(entry.name) ? '.stp' : '.step';
    const stepPath = path.join(dir, `field${ext}`);
    await fsp.writeFile(stepPath, bytes);
    const stepName = (entry.name.split('/').pop() ?? '').replace(/[^\w .()-]/g, '_') || `field${ext}`;
    return { stepPath, stepName, sha8: sha8Of(createHash('sha256').update(bytes).digest('hex')), cleanup };
  } catch (e) {
    await cleanup();
    throw e;
  }
}

/** The .json next to the GLB. */
export interface OfficialFieldMeta {
  format: string;
  presetId: string;
  sha8: string;
  glb: string;
  sourceName: string;
  stepName: string;
  created: number;
  triangles: number;
  quality: CadQuality;
  /** The GLB's frame: the official CAD's own (origin at the field center on the tile top, +Y up), in meters. */
  frame: 'official-cad';
  units: 'm';
  note: string;
}

/** A worker job without its jobId (electron/ipc/cad.ts adds it): an import or an export, as cadWorker.ts reads them. */
export type OfficialWorkerRequest =
  | { type: 'import'; path: string; options: Record<string, unknown>; cacheDir: string; capBytes?: number }
  | { type: 'export'; key: string; options: Record<string, unknown>; destDir: string; cacheDir: string };

export interface OfficialImportRequest {
  /** The zip or STEP file (checked by the caller: absolute and an existing file). */
  source: string;
  presetId: string;
  userData: string;
  cacheDir: string;
  capBytes?: number;
  allowLowMemory?: boolean;
  /** Runs one worker job and settles with its result ({ status: 'canceled' } when it was canceled). */
  run(request: OfficialWorkerRequest): Promise<CadJobResult | CadExportResult>;
  /** True once the caller canceled (checked between the steps). */
  isCanceled(): boolean;
  /** A stage of the import as a whole (the worker's own stages come through `run`). */
  progress?(stage: CadProgressEvent['stage']): void;
  /** Folders known to be projects or repositories (refused as destinations). */
  roots?: readonly string[];
  /** Default os.tmpdir(). */
  tmpRoot?: string;
}

const CANCELED: OfficialFieldImportResult = { status: 'canceled' };

/** Imports the official field (see the file comment). */
export async function importOfficialField(req: OfficialImportRequest): Promise<OfficialFieldImportResult> {
  const presetId = presetIdArg(req.presetId);
  const dir = officialFieldDir(req.userData);
  checkOfficialFieldDestination(dir, req.roots);
  req.progress?.('reading');
  const source = await prepareSource(req.source, req.tmpRoot);
  let exportDir: string | null = null;
  try {
    if (req.isCanceled()) return CANCELED;
    const options = { quality: OFFICIAL_FIELD_QUALITY, allowLowMemory: req.allowLowMemory === true };
    const imported = await req.run({ type: 'import', path: source.stepPath, options, cacheDir: req.cacheDir, capBytes: req.capBytes });
    if (req.isCanceled() || imported.status === 'canceled') return CANCELED;
    if (imported.status === 'confirmMemory') return imported;
    if (imported.status !== 'ok' || !('key' in imported)) throw new Error(SAVE_FAILED);

    await fsp.mkdir(dir, { recursive: true });
    await removeStaleTemps(dir);
    exportDir = path.join(dir, `${TMP_PREFIX}${process.pid}-${randomBytes(4).toString('hex')}`);
    await fsp.mkdir(exportDir);
    const names = officialFieldFileNames(presetId, source.sha8);
    // A cancel while the folder was made: no export starts.
    if (req.isCanceled()) return CANCELED;
    const exported = await req.run({
      type: 'export',
      key: imported.key,
      options: { quality: OFFICIAL_FIELD_QUALITY, compression: 'meshopt', fileName: names.glb },
      destDir: exportDir,
      cacheDir: req.cacheDir,
    });
    if (req.isCanceled() || exported.status === 'canceled') return CANCELED;
    if (exported.status !== 'ok' || !('glbPath' in exported) || !exported.glbPath) throw new Error(SAVE_FAILED);

    const glbPath = path.join(dir, names.glb);
    await fsp.rm(glbPath, { force: true });
    await fsp.rename(exported.glbPath, glbPath);
    const meta: OfficialFieldMeta = {
      format: OFFICIAL_FIELD_FORMAT,
      presetId,
      sha8: source.sha8,
      glb: names.glb,
      sourceName: path.basename(req.source),
      stepName: source.stepName,
      created: Date.now(),
      triangles: imported.triangles,
      quality: OFFICIAL_FIELD_QUALITY,
      frame: 'official-cad',
      units: 'm',
      note: 'Imported on this computer from FIRST’s field CAD, which has no license: never share, commit, or ship it.',
    };
    await writeAtomic(path.join(dir, names.json), `${JSON.stringify(meta, null, 1)}\n`);
    // Older imports of this preset (another download) go.
    const pattern = officialFieldFilePattern(presetId);
    for (const name of await fsp.readdir(dir).catch((): string[] => [])) {
      const m = pattern.exec(name);
      if (m && m[1] !== source.sha8) await fsp.rm(path.join(dir, name), { force: true }).catch(() => undefined);
    }
    req.progress?.('done');
    return { status: 'ok', info: await officialFieldInfo(req.userData, presetId) };
  } finally {
    if (exportDir) await fsp.rm(exportDir, { recursive: true, force: true }).catch(() => undefined);
    await source.cleanup();
  }
}

/** Removes temporary export folders left by an import that was killed with the app. */
async function removeStaleTemps(dir: string): Promise<void> {
  const now = Date.now();
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch((): fs.Dirent[] => [])) {
    if (!e.isDirectory() || !e.name.startsWith(TMP_PREFIX)) continue;
    const p = path.join(dir, e.name);
    const stat = await fsp.stat(p).catch(() => null);
    if (stat && now - stat.mtimeMs > STALE_TMP_MS) await fsp.rm(p, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** The .json of a preset's import, or null when it is missing or damaged. */
async function readMeta(dir: string, jsonName: string, presetId: string): Promise<OfficialFieldMeta | null> {
  try {
    const meta = JSON.parse(await fsp.readFile(path.join(dir, jsonName), 'utf8')) as OfficialFieldMeta;
    if (meta.format !== OFFICIAL_FIELD_FORMAT || meta.presetId !== presetId || !SHA8_RE.test(meta.sha8)) return null;
    if (meta.glb !== officialFieldFileNames(presetId, meta.sha8).glb) return null;
    return meta;
  } catch {
    return null;
  }
}

/** Whether a preset's official field is on this computer (the newest complete import), with its size and date. */
export async function officialFieldInfo(userData: string, presetId: string): Promise<OfficialFieldInfo> {
  const id = presetIdArg(presetId);
  const dir = officialFieldDir(userData);
  const pattern = officialFieldFilePattern(id);
  let best: OfficialFieldInfo | null = null;
  for (const name of await fsp.readdir(dir).catch((): string[] => [])) {
    const m = pattern.exec(name);
    if (!m || m[2] !== 'json') continue;
    const meta = await readMeta(dir, name, id);
    if (!meta) continue;
    const glbPath = path.join(dir, meta.glb);
    const glb = await fsp.stat(glbPath).catch(() => null);
    const json = await fsp.stat(path.join(dir, name)).catch(() => null);
    if (!glb?.isFile() || !json) continue;
    if (best && (best.modified ?? 0) >= meta.created) continue;
    best = {
      presetId: id,
      cached: true,
      glbPath,
      bytes: glb.size + json.size,
      modified: meta.created,
      triangles: meta.triangles,
      sourceName: meta.sourceName,
      sha8: meta.sha8,
    };
  }
  return best ?? { presetId: id, cached: false };
}

/** Deletes every file of a preset's official field (any import). Other presets' files stay. */
export async function clearOfficialField(userData: string, presetId: string): Promise<void> {
  const dir = officialFieldDir(userData);
  const pattern = officialFieldFilePattern(presetIdArg(presetId));
  for (const name of await fsp.readdir(dir).catch((): string[] => [])) {
    if (pattern.test(name)) await fsp.rm(path.join(dir, name), { force: true });
  }
}
