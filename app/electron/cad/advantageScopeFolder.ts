// AdvantageScope robot asset folders on disk (item 8 S25): reading a Robot_<Name>/ folder into one Kinetic mesh document
// with its camera points and components, and writing the saved Kinetic model as such a folder. It runs inside the CAD
// utility process (cadWorker.ts 'ascopeImport' and 'ascopeExport' jobs): the glTF reader and writer use meshoptimizer's
// WebAssembly, which the renderer's Content-Security-Policy refuses. The config.json rules and the frame math are
// shared/cad/advantageScope.ts (pure).
//
// - Import: config.json, model.glb, and model_<n>.glb per component are read with shared/cad/formats/gltf.ts (NOSIMPLIFY
//   kept). Each model gets the robot's rotations, then its position (AdvantageScope draws a component with them when no
//   pose is given), so the parts land in AdvantageScope's robot frame in meters. Part names are made unique across the
//   files, and component n lists the parts of model_<n>.glb.
// - Export: the source is the SAVED model (robot.glb and robot3d.json in the save folder), never the cache, which may
//   have been evicted. The saved alignment is baked into the vertices (robot frame, meters), hidden parts are left out,
//   each component's parts go into model_<n>.glb (one node per component, one primitive per color), the rest into
//   model.glb, all uncompressed. The folder is written whole into a temporary folder next to it and renamed into place;
//   an existing folder of that name is replaced only when the caller says so, and never merged into.
//
// The glTF writer (shared/cad/glbWrite.ts) loads only for an export: glTF Transform's functions pull in sharp, which
// cannot load in the worker's CommonJS bundle, so an import must never evaluate it.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseGltf } from '../../shared/cad/formats/gltf.ts';
import { makeDoc, makePart, MeshFormatError } from '../../shared/cad/meshDoc.ts';
import type { MeshDoc, MeshPart } from '../../shared/cad/meshDoc.ts';
import {
  ASCOPE_CONFIG, ASCOPE_MODEL, ascopeComponentFile, ascopeConfigFor, ascopeConfigToJson, ascopeFolderName, ascopeTempName, ascopeTransform,
  cleanModelName, componentFromAscope, METERS_PER_INCH, modelNameOfFolder, parseAscopeConfig, planParts, poiFromAscopeCamera,
} from '../../shared/cad/advantageScope.ts';
import type { AscopeRobotConfig } from '../../shared/cad/advantageScope.ts';
import { parseRobot3d } from '../../shared/robot3d.ts';
import type { Component, LengthUnits, Poi, Robot3d } from '../../shared/robot3d.ts';
import { mat4Multiply, mat4Scale } from '../../shared/robot3dFrames.ts';
import type { Mat4 } from '../../shared/robot3dFrames.ts';
import type { AdvantageScopeSeed } from '../../shared/ipc.ts';

/** Messages (sentence case, American English; the copy lint reads them). Each one says what to do next. */
export const ASCOPE_TEXT = {
  notAbsolute: 'This path is not a full path. Choose the folder again.',
  folderMissing: 'This folder was not found. It may have been moved or deleted. Choose it again.',
  notAFolder: 'Choose an AdvantageScope robot folder. This path is not a folder.',
  noConfig: 'This folder has no config.json, so it is not an AdvantageScope robot folder. Choose the Robot_ folder that holds config.json and model.glb.',
  noModel: 'This folder has no model.glb. Choose the Robot_ folder that holds config.json and model.glb.',
  missingComponent: (file: string) => `This folder’s config.json lists a component whose model, ${file}, is missing. Add the file, or remove the component from config.json, and try again.`,
  badConfig: 'The config.json in this folder could not be read. Fix it, or choose another robot folder.',
  tooBig: 'This folder’s models are over 200 MB together, too big to import. Export the robot with less detail, and try again.',
  readFailed: (file: string) => `Kinetic could not read ${file}.`,
  noSaved: 'There is no saved model to export. Save the model first in Align and save, then export it.',
  sidecarUnreadable: 'The saved robot3d.json could not be read. Save the model again in Align and save, then export it.',
  notAFolderOut: 'Choose a folder to export into. This path is not a folder.',
  targetNotFolder: (name: string) => `A file named ${name} is in the way in this folder. Move it, or choose another folder.`,
  exportFailed: 'Kinetic could not write the AdvantageScope folder. Try again, or choose another folder.',
  importFailed: 'Kinetic could not import this AdvantageScope folder. Check its config.json and model files, or choose another robot folder.',
  noTriangles: 'This folder’s models have no triangles to import. Choose another robot folder.',
} as const;

/** The most model bytes (all GLB files together) an import reads: 200 MB, as for a STEP file. */
export const ASCOPE_MAX_BYTES = 200 * 1024 * 1024;
/** Peak memory of a GLB read, as a multiple of the files' size (decoded floats, the glTF document, and the parts). */
export const ASCOPE_MEMORY_FACTOR = 12;

/** The saved model's file names in the save folder (field/3d/modelStore.ts MODEL_GLB_NAME and MODEL_SIDECAR_NAME). */
export const SAVED_GLB = 'robot.glb';
export const SAVED_SIDECAR = 'robot3d.json';

function absolute(v: unknown): string {
  if (typeof v !== 'string' || !v || v.includes('\0') || !path.isAbsolute(v)) throw new Error(ASCOPE_TEXT.notAbsolute);
  return path.normalize(v);
}

/** An existing folder (absolute path), or a thrown sentence. `out` picks the export's wording. */
export function checkAscopeFolder(v: unknown, out = false): string {
  const dir = absolute(v);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(dir);
  } catch {
    throw new Error(ASCOPE_TEXT.folderMissing);
  }
  if (!stat.isDirectory()) throw new Error(out ? ASCOPE_TEXT.notAFolderOut : ASCOPE_TEXT.notAFolder);
  return dir;
}

const isFile = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

// ------------------------------------------------------------------------------------------------ import

/** A checked folder before its models are read: the config, the model files, and their size together. */
export interface AscopeFolderPlan {
  dir: string;
  configText: string;
  config: AscopeRobotConfig;
  /** Plain sentences about bad values in config.json (a default was used for each). */
  warnings: string[];
  /** model.glb, then model_<n>.glb per component. */
  files: string[];
  bytes: number;
}

/** Reads and checks config.json and that every model file is there; refuses with next steps. Reads no model yet. */
export function planAscopeFolder(folder: unknown): AscopeFolderPlan {
  const dir = checkAscopeFolder(folder);
  const configPath = path.join(dir, ASCOPE_CONFIG);
  if (!isFile(configPath)) throw new Error(ASCOPE_TEXT.noConfig);
  if (!isFile(path.join(dir, ASCOPE_MODEL))) throw new Error(ASCOPE_TEXT.noModel);
  const configText = fs.readFileSync(configPath, 'utf8');
  const parsed = parseAscopeConfig(configText);
  if (!parsed.value) throw new Error(ASCOPE_TEXT.badConfig);
  const config = parsed.value;
  if (!config.name) config.name = modelNameOfFolder(path.basename(dir));
  const files = [ASCOPE_MODEL];
  config.components.forEach((_, n) => {
    const f = ascopeComponentFile(n);
    if (!isFile(path.join(dir, f))) throw new Error(ASCOPE_TEXT.missingComponent(f));
    files.push(f);
  });
  let bytes = 0;
  for (const f of files) bytes += fs.statSync(path.join(dir, f)).size;
  if (bytes > ASCOPE_MAX_BYTES) throw new Error(ASCOPE_TEXT.tooBig);
  const warnings = parsed.problems.map((p) => (p.path ? `config.json ${p.path}: ${p.message}` : p.message));
  return { dir, configText, config, warnings, files, bytes };
}

/** The bytes of a plan's model files, in its order. */
export function readAscopeModels(plan: AscopeFolderPlan): Uint8Array[] {
  return plan.files.map((f) => new Uint8Array(fs.readFileSync(path.join(plan.dir, f))));
}

/** Positions moved by `m` (a new part; triangles flipped back when `m` mirrors). */
function movedPart(p: MeshPart, m: Mat4, name: string): MeshPart {
  const src = p.positions;
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    out[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  let indices = p.indices;
  const det = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
  if (det < 0) {
    indices = new Uint32Array(p.indices);
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const t = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = t;
    }
  }
  return makePart(name, out, indices, { color: p.color, noSimplify: p.noSimplify });
}

/** Reads one model file, naming it in the refusal. A file with no triangles (a component with nothing to show) reads as no parts. */
async function readGlb(bytes: Uint8Array, file: string): Promise<MeshDoc> {
  try {
    return await parseGltf(bytes);
  } catch (e) {
    if (e instanceof MeshFormatError && e.code === 'empty') return { format: 'gltf', units: 'm', upAxis: 'z', parts: [], warnings: [] };
    if (e instanceof MeshFormatError) throw new MeshFormatError(`${ASCOPE_TEXT.readFailed(file)} ${e.message}`, e.code, { cause: e });
    throw e;
  }
}

/**
 * The folder as one mesh document (AdvantageScope's robot frame, meters, Z up) and its seed: the cameras as camera
 * points and the components (in the folder's order) with the parts of their model files. Points and pivots are in
 * inches in the same frame.
 */
export async function ascopeDocOf(plan: AscopeFolderPlan, models: readonly Uint8Array[]): Promise<{ doc: MeshDoc; seed: AdvantageScopeSeed }> {
  const { config } = plan;
  const base = ascopeTransform(config.rotations, config.position);
  const used = new Set<string>();
  const unique = (name: string): string => {
    const stem = name.trim() || 'Part';
    let out = stem;
    for (let n = 2; used.has(out); n++) out = `${stem} ${n}`;
    used.add(out);
    return out;
  };
  const parts: MeshPart[] = [];
  const byFile: string[][] = [];
  for (let i = 0; i < models.length; i++) {
    const doc = await readGlb(models[i], plan.files[i]);
    const names: string[] = [];
    for (const p of doc.parts) {
      const moved = movedPart(p, base, unique(p.name));
      parts.push(moved);
      names.push(moved.name);
    }
    byFile.push(names);
  }
  const components: Component[] = [];
  config.components.forEach((c, n) => components.push(componentFromAscope(n, c, base, byFile[n + 1] ?? [], components)));
  const pois: Poi[] = [];
  for (const cam of config.cameras) pois.push(poiFromAscopeCamera(cam, pois));
  if (!parts.length) throw new MeshFormatError(ASCOPE_TEXT.noTriangles, 'empty');
  const doc = makeDoc('gltf', parts, { units: 'm', upAxis: 'z' });
  return { doc, seed: { name: cleanModelName(config.name), pois, components, warnings: [...plan.warnings] } };
}

// ------------------------------------------------------------------------------------------------ export

/** The saved model read from its folder: the sidecar and the GLB bytes. Refuses with next steps. */
export function readSavedModel(sourceDir: unknown): { sidecar: Robot3d; glb: Uint8Array } {
  const dir = absolute(sourceDir);
  // no save folder yet means no saved model
  if (!fs.existsSync(dir)) throw new Error(ASCOPE_TEXT.noSaved);
  checkAscopeFolder(dir, true);
  const jsonPath = path.join(dir, SAVED_SIDECAR);
  if (!isFile(jsonPath)) throw new Error(ASCOPE_TEXT.noSaved);
  const sidecar = parseRobot3d(fs.readFileSync(jsonPath, 'utf8')).value;
  if (!sidecar) throw new Error(ASCOPE_TEXT.sidecarUnreadable);
  const model = sidecar.model && /^[^\\/:*?"<>|]+\.glb$/i.test(sidecar.model) ? sidecar.model : SAVED_GLB;
  const glbPath = path.join(dir, model);
  if (!isFile(glbPath)) throw new Error(ASCOPE_TEXT.noSaved);
  return { sidecar, glb: new Uint8Array(fs.readFileSync(glbPath)) };
}

const METERS_PER: Record<LengthUnits, number> = { m: 1, mm: 0.001, in: 0.0254 };

/**
 * The saved GLB's meters to robot-frame meters: the GLB holds the model's own numbers in meters (glbWrite scale), the
 * alignment matrix takes the model's units to robot-frame inches, and inches go back to meters.
 */
export function savedToRobotMeters(alignment: Pick<Robot3d['alignment'], 'matrix' | 'units'>): Mat4 {
  const perUnit = METERS_PER[alignment.units] ?? 1;
  const matrix = Array.isArray(alignment.matrix) && alignment.matrix.length === 16 && alignment.matrix.every((v) => Number.isFinite(v)) ? alignment.matrix : null;
  // no usable matrix: the GLB's meters are taken as the robot frame already
  if (!matrix) return mat4Scale(1);
  return mat4Multiply(mat4Scale(METERS_PER_INCH), mat4Multiply(matrix, mat4Scale(1 / perUnit)));
}

/** The files of the folder for a saved model: config.json, model.glb, and model_<n>.glb per component, in order. */
export async function ascopeExportFiles(sidecar: Robot3d, glb: Uint8Array): Promise<[string, Uint8Array][]> {
  const doc = await parseGltf(glb);
  const toRobot = savedToRobotMeters(sidecar.alignment);
  const plan = planParts(sidecar, doc.parts.map((p) => p.name));
  const statics: MeshPart[] = [];
  const members: MeshPart[][] = sidecar.components.map(() => []);
  doc.parts.forEach((p, i) => {
    const where = plan[i];
    if (where.hidden) return;
    const moved = movedPart(p, toRobot, p.name);
    if (where.component >= 0) members[where.component].push(moved);
    else statics.push(moved);
  });
  const { writeGlb } = await import('../../shared/cad/glbWrite.ts');
  const docOf = (list: MeshPart[]): MeshDoc => ({ format: 'gltf', units: 'm', upAxis: 'z', parts: list, warnings: [] });
  const files: [string, Uint8Array][] = [];
  const config = ascopeConfigFor(sidecar);
  files.push([ASCOPE_CONFIG, new TextEncoder().encode(ascopeConfigToJson(config))]);
  files.push([ASCOPE_MODEL, (await writeGlb(docOf(statics), { compress: false, scale: 1, normals: true })).bytes]);
  for (let n = 0; n < sidecar.components.length; n++) {
    const list = members[n];
    const written = await writeGlb(docOf(list), {
      compress: false,
      scale: 1,
      normals: true,
      componentGroups: [{ name: sidecar.components[n].name, parts: list.map((p) => p.name) }],
      componentColors: 'perColor',
    });
    files.push([ascopeComponentFile(n), written.bytes]);
  }
  return files;
}

const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** A rename that rides out a short lock (antivirus, a sync client, an indexer) with a few tries. */
async function renameRetrying(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await fsp.rename(from, to);
      return;
    } catch (e) {
      if (attempt >= 4 || !LOCKED.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

export type AscopeWriteResult = { status: 'ok'; folder: string; files: string[]; bytes: number } | { status: 'confirmReplace'; folder: string };

/** 'confirmReplace' when the folder is already there and the caller has not said to replace it, else null. */
export function replaceCheck(destDir: string, folderName: string, replace: boolean): AscopeWriteResult | null {
  const target = path.join(destDir, folderName);
  let stat: fs.Stats | null = null;
  try {
    stat = fs.statSync(target);
  } catch {
    return null;
  }
  if (!stat.isDirectory()) throw new Error(ASCOPE_TEXT.targetNotFolder(folderName));
  return replace ? null : { status: 'confirmReplace', folder: target };
}

/**
 * Writes the folder whole: into `<folder>.<pid>.<random>.tmp` next to it, then renamed into place. An existing folder
 * (only with `replace`) is first renamed to `<folder>.<pid>.<random>.old`, removed once the new one is in place, and
 * put back if that fails. Never merges into an existing folder.
 */
export async function writeAscopeFolder(destDir: string, folderName: string, files: readonly [string, Uint8Array][], replace: boolean): Promise<AscopeWriteResult> {
  const ask = replaceCheck(destDir, folderName, replace);
  if (ask) return ask;
  const target = path.join(destDir, folderName);
  const rand = Math.random().toString(36).slice(2, 8) || 'x';
  const tmp = path.join(destDir, ascopeTempName(folderName, process.pid, rand, 'tmp'));
  const old = path.join(destDir, ascopeTempName(folderName, process.pid, rand, 'old'));
  let bytes = 0;
  try {
    await fsp.mkdir(tmp);
    for (const [name, data] of files) {
      await fsp.writeFile(path.join(tmp, name), data);
      bytes += data.byteLength;
    }
    const exists = fs.existsSync(target);
    if (exists) await renameRetrying(target, old);
    try {
      await renameRetrying(tmp, target);
    } catch (e) {
      if (exists) await renameRetrying(old, target).catch(() => undefined);
      throw e;
    }
    if (exists) await fsp.rm(old, { recursive: true, force: true }).catch(() => undefined);
  } catch (e) {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    throw e;
  }
  return { status: 'ok', folder: target, files: files.map(([name]) => name), bytes };
}

/** The folder name an export of this sidecar writes. */
export function exportFolderName(sidecar: Pick<Robot3d, 'name'>): string {
  return ascopeFolderName(sidecar.name);
}
