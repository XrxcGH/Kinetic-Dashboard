// The CAD import worker (Robot 3D). It runs in an Electron utilityProcess, so a heavy STEP read never
// takes the window down and cancel means killing the process (electron/ipc/cad.ts kills it; nothing here listens for a
// cancel). occt-import-js (LGPL-2.1) stays a separate, replaceable module: external in scripts/build-main.mjs, its wasm
// unpacked from app.asar and read straight from disk here.
//
// Protocol (one job per process; electron/ipc/cad.ts forks a new worker for each job):
//   main -> worker  { type: 'selftest' }
//                   { type: 'import', jobId, path, options: CadImportOptions, cacheDir, capBytes? }
//                   { type: 'reprocess', jobId, key, options: CadImportOptions, cacheDir }
//                   { type: 'export', jobId, key, options: CadExportOptions, destDir, cacheDir }
//                   { type: 'ascopeImport', jobId, folder, options: AdvantageScopeImportOptions, cacheDir, capBytes? }
//                   { type: 'ascopeExport', jobId, options: AdvantageScopeExportOptions, destDir }
//   worker -> main  { type: 'selftest', ...SelfTestResult }
//                   { type: 'progress', event: CadProgressEvent }   (Reading, Building parts, Simplifying per try,
//                                                                    Writing, done)
//                   { type: 'result', result: CadJobResult | CadExportResult | AdvantageScope result }
//                   { type: 'error', message }                     (one sentence with the next steps)
//
// Import: the file is read here (bytes never cross IPC), keyed by sha256 (cadCache.ts), and answered from the cache when
// the same file was read before. A STEP or IGES file over 200 MB is refused with next steps; below that, when 60 times
// the file size is above 70 percent of the free memory, the job answers confirmMemory and reads nothing until the
// caller sends allowLowMemory. The raw mesh goes into the cache; the answer is the prepared and simplified model's
// summary. Reprocess simplifies a cached raw mesh again. Export simplifies it, writes the GLB (shared/cad/glbWrite.ts)
// and robot3d.json into destDir (an existing robot3d.json keeps its POIs and components), and answers the paths. Its
// alignment is alignModel's (shared/cad/align.ts) on the cached model: with the align step's choices when the options
// carry them (CadExportOptions.alignment), else the default (exportAlignInput). The
// alignment and GLB modules load only for an export: glTF Transform's functions pull in sharp (through ndarray-pixels),
// whose node build cannot load in this CommonJS bundle, so import and reprocess must never evaluate them. Export keeps
// the components' parts as their own nodes (an existing robot3d.json's components, and CadExportOptions.keepParts), so
// a moving part never joins a static color node.
//
// AdvantageScope folders (advantageScopeFolder.ts): ascopeImport reads a Robot_<Name>/ folder into the cache
// like an import (its answer adds the camera points and components); ascopeExport writes the saved model as such a
// folder (the GLB writer loads only for it, as for an export).
//
// Ways to run it:
//   - utilityProcess.fork('dist-electron/cadWorker.js') and post the messages above.
//   - As Node (ELECTRON_RUN_AS_NODE=1 Kinetic.exe resources/app.asar/dist-electron/cadWorker.js --selftest): prints the
//     self-test result as JSON and exits 0 when the wasm loaded, 1 when it did not.
//   - From node tests: runCadJob(request, { post }) runs a job in the test's own process.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parse3mf } from '../../shared/cad/formats/threemf.ts';
import { gltfExternalFiles, isGlb, parseGltf } from '../../shared/cad/formats/gltf.ts';
import { objMaterialLibraries, parseObj } from '../../shared/cad/formats/obj.ts';
import { isBinaryStl, parseStl } from '../../shared/cad/formats/stl.ts';
import { isIgesFile, isStepFile, OCCT_VERSION, parseIges, parseStep, STEP_READER_VERSION } from '../../shared/cad/formats/step.ts';
import type { OcctModule } from '../../shared/cad/formats/step.ts';
import { colorToHex, docBBox, docTriangles, MeshFormatError, prepareMeshDoc } from '../../shared/cad/meshDoc.ts';
import {
  ASCOPE_MEMORY_FACTOR, ASCOPE_TEXT, ascopeDocOf, ascopeExportFiles, exportFolderName, planAscopeFolder, readAscopeModels, readSavedModel, replaceCheck,
  writeAscopeFolder,
} from './advantageScopeFolder.ts';
import type { MeshDoc, ResourceMap } from '../../shared/cad/meshDoc.ts';
import { simplifyDoc } from '../../shared/cad/simplify.ts';
import type { SimplifyResult } from '../../shared/cad/simplify.ts';
import type { AlignInput } from '../../shared/cad/align.ts';
import type {
  AdvantageScopeExportOptions,
  AdvantageScopeExportResult,
  AdvantageScopeImportOptions,
  AdvantageScopeImportResult,
  CadExportAlignment,
  CadExportOptions,
  CadExportResult,
  CadImportOptions,
  CadJobResult,
  CadProgressEvent,
  CadQuality,
} from '../../shared/ipc.ts';
import { emptyRobot3d, LENGTH_UNITS, parseRobot3d, QUALITY_PRESETS, robot3dToJson, UP_AXES } from '../../shared/robot3d.ts';
import type { LengthUnits, PartInfo, Robot3d, UpAxis } from '../../shared/robot3d.ts';
import { INCHES_PER } from '../../shared/robot3dFrames.ts';
import { writeAtomic } from '../lib/atomicWrite.ts';
import {
  cacheKeyArg,
  cadCacheKey,
  CAD_CACHE_CAP_BYTES,
  checkExportFolder,
  checkImportFile,
  enforceCacheCap,
  hasCacheEntry,
  readCacheEntry,
  writeCacheEntry,
} from './cadCache.ts';

// Messages for the import dialog (sentence case, American English; the copy lint reads these constants).
const UNKNOWN_FORMAT = 'Kinetic imports STEP, IGES, STL, OBJ, glTF, and 3MF files. Export the model in one of these formats.';
const STEP_TOO_BIG =
  'This file is over 200 MB, too big to import. Export the robot without fasteners and small hardware, or export it as STL, and try again.';
const OUT_OF_MEMORY =
  'Kinetic ran out of memory reading this file. Close other programs, or export the robot without fasteners or as STL, and try again.';
const NOT_CACHED = 'This import is no longer in the cache. Import the file again.';
const BAD_FILE_NAME = 'The model file name must end in .glb and cannot name a folder.';
const SIDECAR_UNREADABLE = 'The robot3d.json in this folder could not be read, so it was not replaced. Move it, then try again.';
const BAD_QUALITY = 'Choose Low, Medium, High, or Original quality.';
const BAD_TRIANGLES = 'The triangle budget must be a whole number of at least 1,000.';
const IMPORT_FAILED = 'Kinetic could not import this file. Export it again from the CAD program and try again.';
const EXPORT_FAILED = 'Kinetic could not save the model. Try again.';
const BAD_ALIGNMENT = 'The model alignment has a value Kinetic cannot use. Set the alignment again, then save.';
const BAD_KEEP_PARTS = 'The parts to keep must be a list of part names. Save the model again.';

/** The occt-import-js functions this worker relies on. */
export const OCCT_FUNCTIONS = ['ReadStepFile', 'ReadIgesFile', 'ReadBrepFile'] as const;

/** The importer version in every cache key: the STEP reader, occt, and the other readers' layout. */
export const CAD_IMPORTER_VERSION = `${STEP_READER_VERSION}+occt-${OCCT_VERSION}+mesh-1`;
/** The largest STEP or IGES file Kinetic reads: 200 MB. */
export const STEP_MAX_BYTES = 200 * 1024 * 1024;
/** Peak memory of a STEP read, as a multiple of the file size (the field STEP: about 60). */
export const MEMORY_FACTOR = 60;
/** Ask first when the estimate is above this share of the free memory. */
export const MEMORY_SHARE = 0.7;
/** About 2.5 s per MB of STEP to read (the field run). */
export const READ_MS_PER_MB = 2500;
/** The smallest triangle budget a caller may ask for. */
export const MIN_TRIANGLES = 1000;
/** The GLB file name when the caller gives none; robot3d.json goes next to it. */
export const DEFAULT_GLB_NAME = 'robot.glb';
export const SIDECAR_NAME = 'robot3d.json';

export type CadFileFormat = 'step' | 'iges' | 'stl' | 'obj' | 'gltf' | '3mf';

export interface SelfTestResult {
  ok: boolean;
  /** The wasm file that was read (inside app.asar.unpacked in an installed Kinetic). */
  wasmPath: string;
  wasmBytes: number;
  /** True when the wasm came from the unpacked folder, not from inside app.asar. */
  unpacked: boolean;
  functions: string[];
  loadMs: number;
  node: string;
  error?: string;
}

type OcctFactory = (overrides: { wasmBinary?: Uint8Array; locateFile?: (p: string) => string }) => Promise<Record<string, unknown>>;

// The bundled worker is CommonJS (scripts/build-main.mjs), so `require` exists there; tests import this file as ESM.
const req: NodeRequire = typeof require === 'function' ? require : createRequire(import.meta.url);

/**
 * Maps a path inside app.asar to the same path in app.asar.unpacked (electron-builder's build.asarUnpack puts the occt
 * wasm there). Paths outside an asar come back unchanged.
 */
export function unpackedPath(p: string): string {
  return p.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
}

/** Where occt-import-js's wasm is on disk: the unpacked copy when there is one, else the resolved path. */
export function occtWasmPath(resolve: (id: string) => string = req.resolve): string {
  const resolved = resolve('occt-import-js/dist/occt-import-js.wasm');
  const unpacked = unpackedPath(resolved);
  return unpacked !== resolved && fs.existsSync(unpacked) ? unpacked : resolved;
}

async function instantiateOcct(wasmPath: string): Promise<Record<string, unknown>> {
  const wasmBinary = fs.readFileSync(wasmPath);
  const factory = req('occt-import-js') as OcctFactory;
  return factory({ wasmBinary, locateFile: (p) => (p.endsWith('.wasm') ? wasmPath : p) });
}

/** Loads occt-import-js with its wasm read straight from disk and reports what loaded. Never throws. */
export async function runSelfTest(): Promise<SelfTestResult> {
  const started = Date.now();
  let wasmPath = '';
  let wasmBytes = 0;
  try {
    wasmPath = occtWasmPath();
    wasmBytes = fs.statSync(wasmPath).size;
    const occt = await instantiateOcct(wasmPath);
    const functions = OCCT_FUNCTIONS.filter((f) => typeof occt[f] === 'function');
    const missing = OCCT_FUNCTIONS.filter((f) => !functions.includes(f));
    return {
      ok: missing.length === 0,
      wasmPath,
      wasmBytes,
      unpacked: wasmPath.includes(`app.asar.unpacked${path.sep}`),
      functions,
      loadMs: Date.now() - started,
      node: process.versions.node,
      ...(missing.length ? { error: `occt-import-js is missing ${missing.join(', ')}` } : {}),
    };
  } catch (e) {
    return {
      ok: false,
      wasmPath,
      wasmBytes,
      unpacked: wasmPath.includes(`app.asar.unpacked${path.sep}`),
      functions: [],
      loadMs: Date.now() - started,
      node: process.versions.node,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

let occtPromise: Promise<OcctModule> | null = null;

/** occt-import-js, loaded once per process. */
export function loadOcct(): Promise<OcctModule> {
  if (!occtPromise) {
    occtPromise = instantiateOcct(occtWasmPath()).then((m) => m as unknown as OcctModule);
    occtPromise.catch(() => {
      occtPromise = null;
    });
  }
  return occtPromise;
}

// ------------------------------------------------------------------------------------------------ pure rules

/** The format of a model file: by its extension, else by its first bytes; null when Kinetic cannot read it. */
export function cadFormatOf(filePath: string, head?: Uint8Array): CadFileFormat | null {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.step':
    case '.stp':
      return 'step';
    case '.iges':
    case '.igs':
      return 'iges';
    case '.stl':
      return 'stl';
    case '.obj':
      return 'obj';
    case '.gltf':
    case '.glb':
      return 'gltf';
    case '.3mf':
      return '3mf';
  }
  if (!head) return null;
  if (isStepFile(head)) return 'step';
  if (isIgesFile(head)) return 'iges';
  if (isGlb(head)) return 'gltf';
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b) return '3mf';
  if (isBinaryStl(head) || /^\s*solid\b/.test(String.fromCharCode(...head.subarray(0, 64)))) return 'stl';
  return null;
}

/** True for the formats read by occt (the slow, memory-hungry ones). */
export function isOcctFormat(format: CadFileFormat): boolean {
  return format === 'step' || format === 'iges';
}

/** The refusal for a STEP or IGES file over 200 MB, or null. */
export function sizeRefusal(format: CadFileFormat, bytes: number): string | null {
  return isOcctFormat(format) && bytes > STEP_MAX_BYTES ? STEP_TOO_BIG : null;
}

/**
 * The memory check before a STEP or IGES read: confirmMemory when 60 times the file size is above 70 percent of the
 * free memory and the caller has not accepted the warning, else null.
 */
export function memoryCheck(
  fileBytes: number,
  freeBytes: number,
  allowLowMemory = false,
): Extract<CadJobResult, { status: 'confirmMemory' }> | null {
  const estimateBytes = fileBytes * MEMORY_FACTOR;
  if (allowLowMemory || estimateBytes <= freeBytes * MEMORY_SHARE) return null;
  return { status: 'confirmMemory', estimateBytes, freeBytes };
}

/** The reading estimate shown with the Reading stage (about 2.5 s per MB of STEP). */
export function readEstimateMs(format: CadFileFormat, bytes: number): number | undefined {
  return isOcctFormat(format) ? Math.round((bytes / (1024 * 1024)) * READ_MS_PER_MB) : undefined;
}

export interface CheckedImportOptions {
  jobId: string;
  quality: CadQuality;
  triangles?: number;
  allowLowMemory: boolean;
}

/** The quality and budget options of a job, checked (a sentence is thrown for a bad value). */
export function checkJobOptions(v: unknown): CheckedImportOptions {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<CadImportOptions>;
  const jobId = typeof o.jobId === 'string' ? o.jobId : '';
  const quality = o.quality ?? 'medium';
  if (!(QUALITY_PRESETS as readonly string[]).includes(quality)) throw new Error(BAD_QUALITY);
  let triangles: number | undefined;
  if (o.triangles !== undefined && o.triangles !== null) {
    if (typeof o.triangles !== 'number' || !Number.isInteger(o.triangles) || o.triangles < MIN_TRIANGLES) throw new Error(BAD_TRIANGLES);
    triangles = o.triangles;
  }
  return { jobId, quality, triangles, allowLowMemory: o.allowLowMemory === true };
}

/** The GLB file name of an export: a bare name ending in .glb (default robot.glb). */
export function checkGlbName(v: unknown): string {
  if (v === undefined || v === null || v === '') return DEFAULT_GLB_NAME;
  if (typeof v !== 'string') throw new Error(BAD_FILE_NAME);
  const name = v.trim();
  if (!/\.glb$/i.test(name) || name.length <= 4 || /[\\/:*?"<>|\0]/.test(name) || name.startsWith('.')) throw new Error(BAD_FILE_NAME);
  return name;
}

/** The most part names CadExportOptions.keepParts may list. */
export const MAX_KEEP_PARTS = 100_000;

/** CadExportOptions.keepParts, checked (it comes from the renderer): the part names, or a sentence is thrown. */
export function checkKeepParts(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > MAX_KEEP_PARTS || !v.every((n) => typeof n === 'string' && n.length <= 1000)) throw new Error(BAD_KEEP_PARTS);
  return v as string[];
}

/** The largest floor offset or origin shift an alignment may carry (inches): far past any FTC robot. */
export const MAX_ALIGN_SHIFT_IN = 1000;

const finiteIn = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_ALIGN_SHIFT_IN;

function planOffsetArg(v: unknown): { xIn: number; yIn: number } | null | undefined {
  if (v === undefined || v === null) return v;
  const o = v as { xIn?: unknown; yIn?: unknown };
  if (typeof v !== 'object' || !finiteIn(o.xIn) || !finiteIn(o.yIn)) throw new Error(BAD_ALIGNMENT);
  return { xIn: o.xIn, yIn: o.yIn };
}

/**
 * CadExportOptions.alignment, checked (it comes from the renderer): undefined when none was given, else a copy with only
 * the known choices. A sentence is thrown for a bad value: a unit or up axis Kinetic does not know, a forward that is
 * neither an axis (+x, -x, +y, -y, +z, -z) nor three numbers that are not all 0, or a shift that is not a number or is
 * past MAX_ALIGN_SHIFT_IN.
 */
export function checkExportAlignment(v: unknown): CadExportAlignment | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) throw new Error(BAD_ALIGNMENT);
  const o = v as Record<string, unknown>;
  const out: CadExportAlignment = {};
  if (o.units !== undefined) {
    if (!(LENGTH_UNITS as readonly unknown[]).includes(o.units)) throw new Error(BAD_ALIGNMENT);
    out.units = o.units as LengthUnits;
  }
  if (o.upAxis !== undefined) {
    if (!(UP_AXES as readonly unknown[]).includes(o.upAxis)) throw new Error(BAD_ALIGNMENT);
    out.upAxis = o.upAxis as UpAxis;
  }
  if (o.forward !== undefined) {
    const f = o.forward;
    if (typeof f === 'string') {
      if (!/^[+-][xyz]$/.test(f)) throw new Error(BAD_ALIGNMENT);
      out.forward = f as Extract<AlignInput['forward'], string>;
    } else if (Array.isArray(f) && f.length === 3 && f.every((n) => typeof n === 'number' && Number.isFinite(n)) && f.some((n) => n !== 0)) {
      out.forward = [f[0], f[1], f[2]];
    } else throw new Error(BAD_ALIGNMENT);
  }
  if (o.floorOffsetIn !== undefined) {
    if (!finiteIn(o.floorOffsetIn)) throw new Error(BAD_ALIGNMENT);
    out.floorOffsetIn = o.floorOffsetIn;
  }
  const tracking = planOffsetArg(o.trackingOffset);
  if (tracking !== undefined) out.trackingOffset = tracking;
  const center = planOffsetArg(o.centerIn);
  if (center !== undefined) out.centerIn = center;
  return out;
}

/** The parts of shared/cad/align.ts an export's alignment input needs (the module loads only for an export). */
export type AlignHelpers = Pick<typeof import('../../shared/cad/align.ts'), 'guessUnits' | 'resolveUpAxis'>;

/**
 * alignModel's input for an export of `raw` (the cached model). With no choices, the default as before: the file's units
 * (or the size guess against an 18 in frame), the file's up axis (Z when it states none), +X forward, the lowest point
 * as the floor, and the frame center at the origin. With choices, each one given replaces its default; a forward that
 * is a direction (a picked face) brings the vertices too, so the box after the turn is exact.
 */
export function exportAlignInput(raw: MeshDoc, choice: CadExportAlignment | undefined, align: AlignHelpers): AlignInput {
  const bbox = docBBox(raw);
  const upAxis = choice?.upAxis ?? align.resolveUpAxis(raw.upAxis);
  const units = choice?.units ?? raw.units ?? align.guessUnits(bbox, null, { upAxis }).units;
  if (!choice) return { bbox, units, upAxis };
  const input: AlignInput = { bbox, units, upAxis };
  if (choice.forward !== undefined) input.forward = choice.forward;
  if (Array.isArray(choice.forward)) input.positions = raw.parts.map((p) => p.positions);
  if (choice.floorOffsetIn !== undefined) input.floorOffsetIn = choice.floorOffsetIn;
  if (choice.trackingOffset !== undefined) input.trackingOffset = choice.trackingOffset;
  if (choice.centerIn !== undefined) input.centerIn = choice.centerIn;
  return input;
}

/** A thrown value as one sentence for the import dialog (`kind` picks the fallback sentence). */
export function jobErrorMessage(e: unknown, kind: CadRequest['type'] = 'import'): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (e instanceof MeshFormatError) return msg;
  if (/out of memory|\bOOM\b|Cannot enlarge memory|could not allocate memory|Array buffer allocation failed/i.test(msg)) return OUT_OF_MEMORY;
  // a sentence, also one that starts with a file's name (atomicWrite.ts)
  if (msg && /^([A-Z]|\S+\.(glb|json) could not be ).*[.!?]$/.test(msg.trim())) return msg;
  if (kind === 'ascopeExport') return ASCOPE_TEXT.exportFailed;
  if (kind === 'ascopeImport') return ASCOPE_TEXT.importFailed;
  return kind === 'export' ? EXPORT_FAILED : IMPORT_FAILED;
}

// ------------------------------------------------------------------------------------------------ jobs

export interface ImportRequest {
  type: 'import';
  jobId: string;
  path: string;
  options: CadImportOptions;
  cacheDir: string;
  capBytes?: number;
}
export interface ReprocessRequest {
  type: 'reprocess';
  jobId: string;
  key: string;
  options: CadImportOptions;
  cacheDir: string;
}
export interface ExportRequest {
  type: 'export';
  jobId: string;
  key: string;
  options: CadExportOptions;
  destDir: string;
  cacheDir: string;
}
export interface AscopeImportRequest {
  type: 'ascopeImport';
  jobId: string;
  folder: string;
  options: AdvantageScopeImportOptions;
  cacheDir: string;
  capBytes?: number;
}
export interface AscopeExportRequest {
  type: 'ascopeExport';
  jobId: string;
  options: AdvantageScopeExportOptions;
  destDir: string;
}
export type CadRequest = ImportRequest | ReprocessRequest | ExportRequest | AscopeImportRequest | AscopeExportRequest;

/** What a job answers. */
export type CadResult = CadJobResult | CadExportResult | AdvantageScopeImportResult | AdvantageScopeExportResult;

export type CadReply =
  | { type: 'progress'; event: CadProgressEvent }
  | { type: 'result'; result: CadResult }
  | { type: 'error'; message: string };

export interface JobContext {
  /** Sends a reply to the main process (progress here; the caller posts the result). */
  post(reply: CadReply): void;
  /** Default `loadOcct`. */
  occt?: () => Promise<OcctModule>;
  /** Default `os.freemem`. */
  freemem?: () => number;
}

type Progress = (stage: CadProgressEvent['stage'], extra?: Partial<CadProgressEvent>) => void;

/** Runs one job and returns its result (see the file comment). Throws an error with a sentence on a refusal. */
export async function runCadJob(request: CadRequest, ctx: JobContext): Promise<CadResult> {
  const started = Date.now();
  const jobId = request.jobId;
  const progress: Progress = (stage, extra = {}) =>
    ctx.post({ type: 'progress', event: { jobId, stage, elapsedMs: Date.now() - started, ...extra } });
  let result: CadResult;
  if (request.type === 'import') result = await importJob(request, ctx, progress);
  else if (request.type === 'reprocess') result = await reprocessJob(request, progress);
  else if (request.type === 'ascopeImport') result = await ascopeImportJob(request, ctx, progress);
  else if (request.type === 'ascopeExport') result = await ascopeExportJob(request, progress);
  else result = await exportJob(request, progress);
  progress('done');
  return result;
}

/** The side files an OBJ or glTF names that sit next to it (same folder, by base name). */
function sideFiles(file: string, format: CadFileFormat, bytes: Uint8Array): ResourceMap {
  let names: string[] = [];
  try {
    if (format === 'obj') names = objMaterialLibraries(bytes);
    else if (format === 'gltf') names = gltfExternalFiles(bytes);
  } catch {
    names = [];
  }
  const out: ResourceMap = {};
  for (const name of names) {
    let decoded = name;
    try {
      decoded = decodeURIComponent(name);
    } catch {
      // keep the raw name
    }
    const p = path.join(path.dirname(file), path.basename(decoded));
    try {
      if (fs.statSync(p).isFile()) out[name] = new Uint8Array(fs.readFileSync(p));
    } catch {
      // a missing side file: the reader warns
    }
  }
  return out;
}

async function readModel(format: CadFileFormat, bytes: Uint8Array, name: string, resources: ResourceMap, ctx: JobContext): Promise<MeshDoc> {
  switch (format) {
    case 'step':
      return parseStep(await (ctx.occt ?? loadOcct)(), bytes, { name });
    case 'iges':
      return parseIges(await (ctx.occt ?? loadOcct)(), bytes, { name });
    case 'stl':
      return parseStl(bytes, { name });
    case 'obj':
      return parseObj(bytes, { name, resources });
    case 'gltf':
      return parseGltf(bytes, { resources });
    case '3mf':
      return parse3mf(bytes, { name });
  }
}

/** The cache key of a model file and its side files (an OBJ's .mtl, a glTF's .bin). */
export function modelCacheKey(format: CadFileFormat, bytes: Uint8Array, resources: ResourceMap = {}): string {
  const side: Record<string, string> = {};
  for (const [name, data] of Object.entries(resources)) {
    const b = typeof data === 'string' ? new TextEncoder().encode(data) : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
    side[name] = cadCacheKey(b, CAD_IMPORTER_VERSION);
  }
  return cadCacheKey(bytes, CAD_IMPORTER_VERSION, { format, ...(Object.keys(side).length ? { side } : {}) });
}

async function importJob(request: ImportRequest, ctx: JobContext, progress: Progress): Promise<CadJobResult> {
  const options = checkJobOptions(request.options);
  const file = checkImportFile(request.path);
  const size = fs.statSync(file).size;
  const head = new Uint8Array(512);
  const fd = fs.openSync(file, 'r');
  let headLength = 0;
  try {
    headLength = fs.readSync(fd, head, 0, head.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  const format = cadFormatOf(file, head.subarray(0, headLength));
  if (!format) throw new Error(UNKNOWN_FORMAT);
  const refusal = sizeRefusal(format, size);
  if (refusal) throw new Error(refusal);

  const bytes = new Uint8Array(fs.readFileSync(file));
  const resources = sideFiles(file, format, bytes);
  const key = modelCacheKey(format, bytes, resources);

  const cached = await readCacheEntry(request.cacheDir, key);
  let raw: MeshDoc;
  if (cached) {
    raw = cached.doc;
    progress('building');
  } else {
    if (isOcctFormat(format)) {
      const ask = memoryCheck(size, (ctx.freemem ?? os.freemem)(), options.allowLowMemory);
      if (ask) return ask;
    }
    progress('reading', { estimateMs: readEstimateMs(format, size) });
    const baseName = path.basename(file, path.extname(file)) || 'Model';
    raw = await readModel(format, bytes, baseName, resources, ctx);
    progress('building');
    await writeCacheEntry(request.cacheDir, key, raw, { name: path.basename(file), importer: CAD_IMPORTER_VERSION });
    await enforceCacheCap(request.cacheDir, request.capBytes ?? CAD_CACHE_CAP_BYTES, key).catch(() => []);
  }
  const simplified = await processDoc(raw, options, progress);
  return jobResult(key, !!cached, raw, simplified);
}

async function reprocessJob(request: ReprocessRequest, progress: Progress): Promise<CadJobResult> {
  const options = checkJobOptions(request.options);
  const key = cacheKeyArg(request.key);
  const cached = await readCacheEntry(request.cacheDir, key);
  if (!cached) throw new Error(NOT_CACHED);
  progress('building');
  const simplified = await processDoc(cached.doc, options, progress);
  return jobResult(key, true, cached.doc, simplified);
}

/** Prepares (drops tiny parts and welds, part names kept) and simplifies a raw mesh to the job's quality. */
async function processDoc(raw: MeshDoc, options: CheckedImportOptions, progress: Progress): Promise<SimplifyResult> {
  const { doc } = prepareMeshDoc(raw, { merge: false });
  return simplifyDoc(doc, {
    preset: options.quality,
    budget: options.triangles,
    onTry: (t) => progress('simplifying', { attempt: t.attempt }),
  });
}

/** The model's box in inches (in the file's own numbers when its units are not known). */
function bboxInches(doc: MeshDoc): [number, number, number, number, number, number] {
  const b = docBBox(doc);
  const s = doc.units ? INCHES_PER[doc.units] : 1;
  return [b.min[0] * s, b.min[1] * s, b.min[2] * s, b.max[0] * s, b.max[1] * s, b.max[2] * s];
}

function jobResult(key: string, fromCache: boolean, raw: MeshDoc, simplified: SimplifyResult): CadJobResult {
  return {
    status: 'ok',
    key,
    fromCache,
    parts: simplified.doc.parts.map((p) => ({ name: p.name, color: colorToHex(p.color), triangles: Math.floor(p.indices.length / 3) })),
    triangles: simplified.trianglesOut,
    originalTriangles: docTriangles(raw),
    bbox: bboxInches(raw),
    warnings: raw.warnings,
  };
}

async function exportJob(request: ExportRequest, progress: Progress): Promise<CadExportResult> {
  const exportOptions = (request.options && typeof request.options === 'object' ? request.options : {}) as CadExportOptions;
  const options = checkJobOptions(exportOptions);
  const key = cacheKeyArg(request.key);
  const destDir = checkExportFolder(request.destDir);
  const fileName = checkGlbName(exportOptions.fileName);
  const alignChoice = checkExportAlignment(exportOptions.alignment);
  const keepParts = checkKeepParts(exportOptions.keepParts);
  const glbPath = path.join(destDir, fileName);
  const jsonPath = path.join(destDir, SIDECAR_NAME);
  // An existing sidecar keeps its POIs, components, and name; a damaged one is never overwritten.
  let existing: Robot3d | null = null;
  if (fs.existsSync(jsonPath)) {
    const parsed = parseRobot3d(fs.readFileSync(jsonPath, 'utf8'));
    if (!parsed.value) throw new Error(SIDECAR_UNREADABLE);
    existing = parsed.value;
  }

  const cached = await readCacheEntry(request.cacheDir, key);
  if (!cached) throw new Error(NOT_CACHED);
  progress('building');
  const raw = cached.doc;
  const simplified = await processDoc(raw, options, progress);
  progress('writing');

  // Loaded only for an export: glTF Transform's functions (and what they pull in) stay out of import and reprocess.
  const { alignModel, glbScaleFor, guessUnits, resolveUpAxis } = await import('../../shared/cad/align.ts');
  const { writeGlb } = await import('../../shared/cad/glbWrite.ts');
  const { alignment } = alignModel(exportAlignInput(raw, alignChoice, { guessUnits, resolveUpAxis }));
  // the components' parts stay their own nodes, so the 3D view can move them (components.ts ComponentRig)
  const keep = new Set<string>([...(existing?.components ?? []).flatMap((c) => c.parts), ...keepParts]);
  const glb = await writeGlb(simplified.doc, {
    compress: exportOptions.compression !== 'none',
    scale: glbScaleFor(alignment),
    ...(keep.size ? { components: keep } : {}),
  });
  const parts: PartInfo[] = glb.nodes.map((n) => ({
    name: n.name,
    color: colorToHex(n.color),
    triangles: n.triangles,
    hidden: false,
    noSimplify: n.noSimplify,
  }));
  const modelName = path.basename(cached.meta.name, path.extname(cached.meta.name));
  const sidecar: Robot3d = {
    ...(existing ?? emptyRobot3d(modelName)),
    model: fileName,
    alignment,
    quality: { preset: options.quality, triangles: glb.triangles, originalTriangles: docTriangles(raw) },
    parts,
  };
  if (!sidecar.name) sidecar.name = modelName;
  // Both files or neither: a new model with the old points and sizes would be wrong.
  const before = fs.existsSync(glbPath) ? fs.readFileSync(glbPath) : null;
  await writeAtomic(glbPath, glb.bytes);
  try {
    await writeAtomic(jsonPath, robot3dToJson(sidecar));
  } catch (e) {
    if (before) await writeAtomic(glbPath, before);
    else fs.rmSync(glbPath, { force: true });
    throw e;
  }
  return { status: 'ok', glbPath, jsonPath, bytes: glb.size };
}

// ------------------------------------------------------------------------------------------------ AdvantageScope

async function ascopeImportJob(request: AscopeImportRequest, ctx: JobContext, progress: Progress): Promise<AdvantageScopeImportResult> {
  const checked = checkJobOptions(request.options);
  const plan = planAscopeFolder(request.folder);
  const estimateBytes = plan.bytes * ASCOPE_MEMORY_FACTOR;
  const freeBytes = (ctx.freemem ?? os.freemem)();
  if (!checked.allowLowMemory && estimateBytes > freeBytes * MEMORY_SHARE) return { status: 'confirmMemory', estimateBytes, freeBytes };
  progress('reading');
  const models = readAscopeModels(plan);
  const side: Record<string, string> = {};
  plan.files.forEach((f, i) => {
    side[f] = cadCacheKey(models[i], CAD_IMPORTER_VERSION);
  });
  const key = cadCacheKey(new TextEncoder().encode(plan.configText), CAD_IMPORTER_VERSION, { format: 'advantageScope', side });
  const fromCache = hasCacheEntry(request.cacheDir, key);
  // Read every time (GLB files read fast): the seed's part lists come from the files.
  const { doc: raw, seed } = await ascopeDocOf(plan, models);
  progress('building');
  // The model name the preview and Align and save find this entry by (modelStore.ts pickCacheKey).
  await writeCacheEntry(request.cacheDir, key, raw, { name: `${seed.name}.glb`, importer: CAD_IMPORTER_VERSION });
  await enforceCacheCap(request.cacheDir, request.capBytes ?? CAD_CACHE_CAP_BYTES, key).catch(() => []);
  // AdvantageScope's disableSimplification: the model is shown and saved as it is
  const options: CheckedImportOptions = plan.config.disableSimplification ? { ...checked, quality: 'original', triangles: undefined } : checked;
  const simplified = await processDoc(raw, options, progress);
  const result = jobResult(key, fromCache, raw, simplified);
  if (result.status !== 'ok') return result;
  return { ...result, quality: options.quality, seed };
}

async function ascopeExportJob(request: AscopeExportRequest, progress: Progress): Promise<AdvantageScopeExportResult> {
  const options = (request.options && typeof request.options === 'object' ? request.options : {}) as AdvantageScopeExportOptions;
  const destDir = checkExportFolder(request.destDir);
  const replace = options.replace === true;
  progress('reading');
  const { sidecar, glb } = readSavedModel(options.sourceDir);
  const folderName = exportFolderName(sidecar);
  // ask before any work when the folder is already there
  const ask = replaceCheck(destDir, folderName, replace);
  if (ask) return ask;
  progress('building');
  const files = await ascopeExportFiles(sidecar, glb);
  progress('writing');
  return writeAscopeFolder(destDir, folderName, files, replace);
}

// ------------------------------------------------------------------------------------------------ process entry

/** The part of Electron's utilityProcess parentPort this worker uses (no electron import: it runs as plain Node too). */
interface ParentPortLike {
  on(event: 'message', listener: (e: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

const JOB_TYPES = new Set(['import', 'reprocess', 'export', 'ascopeImport', 'ascopeExport']);

const parentPort = (process as NodeJS.Process & { parentPort?: ParentPortLike }).parentPort;

if (parentPort) {
  parentPort.on('message', (e) => {
    const msg = e.data as { type?: unknown } | null;
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'selftest') {
      void runSelfTest().then((result) => parentPort.postMessage({ type: 'selftest', ...result }));
    } else if (JOB_TYPES.has(msg.type)) {
      const post = (reply: CadReply): void => parentPort.postMessage(reply);
      runCadJob(msg as CadRequest, { post }).then(
        (result) => post({ type: 'result', result }),
        (err: unknown) => post({ type: 'error', message: jobErrorMessage(err, (msg as CadRequest).type) }),
      );
    }
  });
} else if (process.argv.includes('--selftest')) {
  void runSelfTest().then((result) => {
    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exitCode = result.ok ? 0 : 1;
  });
}
