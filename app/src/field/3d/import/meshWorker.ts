// The browser's CAD import worker (Robot 3D, item 8 plan S15, C1). In a browser (the dev server, `npm run web`) the
// import runs in this module Web Worker, so a large mesh never blocks the page and Cancel terminates the worker. It
// reads STL, OBJ (with its .mtl files), glTF and GLB (with their .bin files), and 3MF through shared/cad's readers,
// then prepares, simplifies, and writes the GLB and its robot3d.json the way the desktop app's import process does
// (electron/cad/cadWorker.ts: the same readers, prepareMeshDoc, simplifyDoc, alignModel, and writeGlb). STEP and IGES
// are refused: their reader needs the desktop app's import process (C1).
//
// Protocol (one job per worker; importClient.ts starts a new worker for each job):
//   page -> worker  { type: 'import', jobId, name, bytes: ArrayBuffer, resources: { [name]: ArrayBuffer }, quality }
//   worker -> page  { type: 'progress', event: { jobId, stage, elapsedMs, attempt? } }   (Reading, Building parts,
//                                                                                    Simplifying per try, Writing)
//                   { type: 'result', summary: ImportSummary, glb: Uint8Array, sidecar: Robot3d }   (glb transferred)
//                   { type: 'error', message }   (one sentence with the next steps)
//
// The worker comes from the page's own origin ('self'), which the security policy allows; meshoptimizer's WebAssembly
// runs in the worker. Imports carry their .ts extension so the node tests can run `runMeshJob` directly.
import { parse3mf } from '../../../../shared/cad/formats/threemf.ts';
import { parseGltf } from '../../../../shared/cad/formats/gltf.ts';
import { parseObj } from '../../../../shared/cad/formats/obj.ts';
import { parseStl } from '../../../../shared/cad/formats/stl.ts';
import { alignModel, glbScaleFor, guessUnits, resolveUpAxis } from '../../../../shared/cad/align.ts';
import { writeGlb } from '../../../../shared/cad/glbWrite.ts';
import { colorToHex, docBBox, docTriangles, MeshFormatError, prepareMeshDoc } from '../../../../shared/cad/meshDoc.ts';
import type { MeshDoc, ResourceMap } from '../../../../shared/cad/meshDoc.ts';
import { simplifyDoc } from '../../../../shared/cad/simplify.ts';
import { emptyRobot3d, QUALITY_PRESETS } from '../../../../shared/robot3d.ts';
import type { PartInfo, Robot3d } from '../../../../shared/robot3d.ts';
import type { CadProgressEvent, CadQuality } from '../../../../shared/ipc';
import { browserFormatChoice, ImportFailure, modelNameOf, toImportError, type ImportFormat, type ImportSummary } from './importProgress.ts';

export interface MeshJobRequest {
  type: 'import';
  jobId: string;
  /** The model file's name (its extension picks the reader). */
  name: string;
  bytes: ArrayBuffer | Uint8Array;
  /** Side files by name (an OBJ's .mtl, a glTF's .bin). */
  resources?: Record<string, ArrayBuffer | Uint8Array>;
  quality?: CadQuality;
}

export type MeshJobReply =
  | { type: 'progress'; event: CadProgressEvent }
  | { type: 'result'; summary: ImportSummary; glb: Uint8Array; sidecar: Robot3d }
  | { type: 'error'; message: string };

export interface MeshJobResult {
  summary: ImportSummary;
  glb: Uint8Array;
  sidecar: Robot3d;
}

async function readModel(format: ImportFormat, bytes: Uint8Array, name: string, resources: ResourceMap): Promise<MeshDoc> {
  switch (format) {
    case 'stl':
      return parseStl(bytes, { name });
    case 'obj':
      return parseObj(bytes, { name, resources });
    case 'gltf':
      return parseGltf(bytes, { resources });
    case '3mf':
      return parse3mf(bytes, { name });
    default:
      throw new ImportFailure('desktopOnly');
  }
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Runs one import (see the file comment). Progress goes to `post`; the result is returned. Throws on a refusal. */
export async function runMeshJob(req: MeshJobRequest, post: (reply: MeshJobReply) => void = () => {}): Promise<MeshJobResult> {
  const started = now();
  const jobId = req.jobId;
  const progress = (stage: CadProgressEvent['stage'], extra: Partial<CadProgressEvent> = {}) =>
    post({ type: 'progress', event: { jobId, stage, elapsedMs: Math.round(now() - started), ...extra } });

  const choice = browserFormatChoice(req.name);
  if (!choice.ok) throw new ImportFailure(choice.error.kind, choice.error.message, choice.error.next);
  const quality: CadQuality = req.quality && (QUALITY_PRESETS as readonly string[]).includes(req.quality) ? req.quality : 'medium';
  const bytes = req.bytes instanceof Uint8Array ? req.bytes : new Uint8Array(req.bytes);
  const resources: ResourceMap = {};
  for (const [k, v] of Object.entries(req.resources ?? {})) resources[k] = v instanceof Uint8Array ? v : new Uint8Array(v);
  const modelName = modelNameOf(req.name);

  progress('reading');
  const raw = await readModel(choice.format, bytes, modelName, resources);
  progress('building');
  const { doc } = prepareMeshDoc(raw, { merge: false });
  const simplified = await simplifyDoc(doc, { preset: quality, onTry: (t) => progress('simplifying', { attempt: t.attempt }) });
  progress('writing');

  const bbox = docBBox(raw);
  const upAxis = resolveUpAxis(raw.upAxis);
  const units = raw.units ?? guessUnits(bbox, null, { upAxis }).units;
  const { alignment } = alignModel({ bbox, units, upAxis });
  const glb = await writeGlb(simplified.doc, { compress: true, scale: glbScaleFor(alignment) });
  const parts: PartInfo[] = glb.nodes.map((n) => ({ name: n.name, color: colorToHex(n.color), triangles: n.triangles, hidden: false, noSimplify: n.noSimplify }));
  const originalTriangles = docTriangles(raw);
  const sidecar: Robot3d = {
    ...emptyRobot3d(modelName),
    model: 'robot.glb',
    alignment,
    quality: { preset: quality, triangles: glb.triangles, originalTriangles },
    parts,
  };
  const summary: ImportSummary = {
    name: modelName,
    triangles: simplified.trianglesOut,
    originalTriangles,
    parts: simplified.doc.parts.length,
    quality,
    fromCache: false,
    warnings: [...raw.warnings],
  };
  progress('done');
  return { summary, glb: glb.bytes, sidecar };
}

/** A thrown value as the one sentence (message and next step) the page shows. */
export function meshJobErrorMessage(e: unknown): string {
  if (e instanceof MeshFormatError) return e.message;
  const err = toImportError(e);
  return `${err.message} ${err.next}`.trim();
}

// ------------------------------------------------------------------------------------------------ worker entry

interface WorkerScope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (e: MessageEvent) => void): void;
}

const scope = globalThis as unknown as Partial<WorkerScope> & { importScripts?: unknown; document?: unknown };

// Only inside a worker (a worker has importScripts and no document); importing this file elsewhere installs nothing.
if (typeof scope.importScripts === 'function' && scope.document === undefined && typeof scope.addEventListener === 'function') {
  const ws = scope as WorkerScope;
  ws.addEventListener('message', (e: MessageEvent) => {
    const req = e.data as MeshJobRequest | null;
    if (!req || req.type !== 'import') return;
    runMeshJob(req, (reply) => ws.postMessage(reply)).then(
      (r) => ws.postMessage({ type: 'result', summary: r.summary, glb: r.glb, sidecar: r.sidecar } satisfies MeshJobReply, [r.glb.buffer as ArrayBuffer]),
      (err: unknown) => ws.postMessage({ type: 'error', message: meshJobErrorMessage(err) } satisfies MeshJobReply),
    );
  });
}
