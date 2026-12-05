/**
 * Quality presets and the triangle-budget simplifier (ROBOT3D-SPEC §1, item 8 S6).
 *
 * A robot model goes into the app at one of four presets (`robot3d.ts` `QUALITY_TRIANGLES`): Low 50,000, Medium 150,000
 * (the default), High 400,000, or Original (no simplifying). For a budget, `simplifyDoc` runs the loop of
 * `fieldcad/tool/glb.mjs`: one ratio for every part, measured, and corrected by `budget / result` until the model is
 * within 8 percent of the budget, at most six tries. Two guards go beyond `glb.mjs`: a correction that would swing past
 * a ratio already known to land on the other side of the budget bisects instead, and a pass that changes nothing ends
 * the loop (an error limit stops the simplifier). The pass closest to the budget is kept. Each part is simplified on its
 * own with meshoptimizer (positions only, borders free, no error limit), so part names and colors never mix.
 *
 * - `NOSIMPLIFY` parts (AdvantageScope's convention) are never touched; their triangles count against the budget, and
 *   the other parts share what is left. When the `NOSIMPLIFY` parts alone use up the budget, nothing is simplified
 *   (squeezing the other parts into nothing would delete them) and `withinTolerance` reports the miss.
 * - Original keeps every triangle but refuses a model above 2 million triangles (`ORIGINAL_MAX_TRIANGLES`) with a
 *   sentence that points to High.
 * - A model already within its budget is returned as is.
 *
 * Run `prepareMeshDoc` (`meshDoc.ts`) first: the simplifier needs welded parts (shared vertices) to collapse edges.
 *
 * Pure and runtime-neutral: no DOM, no `fs`, no `Buffer`. meshoptimizer carries its WebAssembly inside its JavaScript,
 * so the same module runs in Node, in an Electron utility process, and in a browser Web Worker.
 */
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { QUALITY_TRIANGLES } from '../robot3d.ts';
import type { QualityPreset } from '../robot3d.ts';
import { computeBBox, computeNormals, MeshFormatError, partTriangles } from './meshDoc.ts';
import type { MeshDoc, MeshPart } from './meshDoc.ts';

// Message for the import dialog (sentence case, American English; the copy lint reads this constant).
const ORIGINAL_TOO_BIG = 'This model has more than 2 million triangles, too many to keep at full detail. Choose High.';

/** The most triangles the Original preset keeps; above it, the import asks for High. */
export const ORIGINAL_MAX_TRIANGLES = 2_000_000;
/** How close to the budget is close enough: 8 percent (`glb.mjs`). */
export const BUDGET_TOLERANCE = 0.08;
/** The most simplify passes per model (`glb.mjs`). */
export const MAX_TRIES = 6;
/** The default preset (ROBOT3D-SPEC §1). */
export const DEFAULT_PRESET: QualityPreset = 'medium';

/** The triangle budget of a preset, or null for Original. */
export function presetBudget(preset: QualityPreset): number | null {
  return QUALITY_TRIANGLES[preset];
}

/** True when Original can keep this many triangles. */
export function originalAllowed(triangles: number): boolean {
  return triangles <= ORIGINAL_MAX_TRIANGLES;
}

/** Throws a `MeshFormatError` (code `unsupported`) when the model is too big for the Original preset. */
export function checkOriginal(doc: MeshDoc): void {
  if (!originalAllowed(docTriangleCount(doc))) throw new MeshFormatError(ORIGINAL_TOO_BIG, 'unsupported');
}

/** Resolves when meshoptimizer's WebAssembly is ready (`simplifyPart` needs it; `simplifyDoc` waits for it). */
export function simplifierReady(): Promise<void> {
  return MeshoptSimplifier.ready;
}

// ------------------------------------------------------------------------------------------------ one part

/**
 * One part simplified toward `targetTriangles` (meshoptimizer, positions only). `error` is the largest allowed
 * deviation as a fraction of the part's size (default 1: no limit, `glb.mjs`). Unused vertices are dropped, and
 * normals are computed again when the part had them. Call `simplifierReady()` first.
 */
export function simplifyPart(part: MeshPart, targetTriangles: number, error = 1): MeshPart {
  const triangles = partTriangles(part);
  const target = Math.max(1, Math.floor(targetTriangles));
  if (part.noSimplify || target >= triangles || triangles === 0) return part;
  const [indices] = MeshoptSimplifier.simplify(part.indices, part.positions, 3, target * 3, error, []);
  return compactPart(part, indices);
}

/** A part with new triangle indices, keeping only the vertices they use (in first-use order). */
function compactPart(part: MeshPart, indices: Uint32Array): MeshPart {
  const src = part.positions;
  const remap = new Int32Array(Math.floor(src.length / 3)).fill(-1);
  const outIdx = new Uint32Array(indices.length);
  let count = 0;
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    if (remap[v] < 0) remap[v] = count++;
    outIdx[i] = remap[v];
  }
  const positions = new Float32Array(count * 3);
  for (let v = 0; v < remap.length; v++) {
    const r = remap[v];
    if (r < 0) continue;
    positions[r * 3] = src[v * 3];
    positions[r * 3 + 1] = src[v * 3 + 1];
    positions[r * 3 + 2] = src[v * 3 + 2];
  }
  const out: MeshPart = { ...part, positions, indices: outIdx, bbox: computeBBox(positions) };
  if (part.normals) out.normals = computeNormals(positions, outIdx);
  return out;
}

// ------------------------------------------------------------------------------------------------ the budget loop

export interface SimplifyTry {
  /** 1 for the first pass. */
  attempt: number;
  /** The share of each simplifiable part's triangles asked for. */
  ratio: number;
  /** Triangles in the whole model after this pass, `NOSIMPLIFY` parts included. */
  triangles: number;
}

export interface SimplifyOptions {
  /** Default `DEFAULT_PRESET`. Ignored when `budget` is given. */
  preset?: QualityPreset;
  /** A triangle budget instead of a preset's. */
  budget?: number;
  /** Largest deviation per part as a fraction of its size (default 1: no limit). */
  error?: number;
  /** Called after each pass (the import dialog's "Simplifying" stage). */
  onTry?: (t: SimplifyTry) => void;
}

export interface SimplifyResult {
  doc: MeshDoc;
  /** The preset used (the given one, or `DEFAULT_PRESET`; still reported when `budget` overrides it). */
  preset: QualityPreset;
  /** The triangle budget, or null for Original. */
  budget: number | null;
  trianglesIn: number;
  trianglesOut: number;
  /** The ratio of the pass that was kept (1 = nothing simplified). */
  ratio: number;
  tries: SimplifyTry[];
  /**
   * True when the model was already within its budget (or Original), or the result is within `BUDGET_TOLERANCE` of it.
   * False when the simplifier stopped short, or the `NOSIMPLIFY` parts alone use up the budget.
   */
  withinTolerance: boolean;
  /** Names of the `NOSIMPLIFY` parts, which were kept as they are. */
  kept: string[];
  /** Names of the parts that simplified away to nothing and were left out. */
  removed: string[];
}

function docTriangleCount(doc: MeshDoc): number {
  let n = 0;
  for (const p of doc.parts) n += partTriangles(p);
  return n;
}

/**
 * Simplifies a model to its preset's triangle budget (see the file comment). Original returns the model unchanged and
 * throws a `MeshFormatError` above `ORIGINAL_MAX_TRIANGLES`.
 */
export async function simplifyDoc(doc: MeshDoc, options: SimplifyOptions = {}): Promise<SimplifyResult> {
  const preset = options.preset ?? DEFAULT_PRESET;
  const budget = options.budget ?? presetBudget(preset);
  const trianglesIn = docTriangleCount(doc);
  const kept = doc.parts.filter((p) => p.noSimplify).map((p) => p.name);
  const unchanged = (): SimplifyResult => ({
    doc,
    preset,
    budget,
    trianglesIn,
    trianglesOut: trianglesIn,
    ratio: 1,
    tries: [],
    withinTolerance: true,
    kept,
    removed: [],
  });

  if (budget === null) {
    checkOriginal(doc);
    return unchanged();
  }
  if (trianglesIn <= budget) return unchanged();

  let fixed = 0;
  for (const p of doc.parts) if (p.noSimplify) fixed += partTriangles(p);
  const free = trianglesIn - fixed;
  // NOSIMPLIFY triangles come off the top; the other parts share what is left. With nothing left (or nothing to
  // simplify), the model stays as it is: a one-triangle share would simplify every other part away.
  if (free === 0 || fixed >= budget) return { ...unchanged(), withinTolerance: false };
  const freeBudget = budget - fixed;

  await simplifierReady();
  const error = options.error ?? 1;
  const tries: SimplifyTry[] = [];
  let ratio = Math.min(1, freeBudget / free);
  let best: { parts: MeshPart[]; triangles: number; ratio: number } | null = null;
  // The ratios known to land under and over the budget; a step outside them bisects instead (many small parts move in
  // steps and can make the plain `budget / result` correction swing past the budget on every try).
  let under = 0;
  let over = Infinity;
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    const parts = doc.parts.map((p) => (p.noSimplify ? p : simplifyPart(p, partTriangles(p) * ratio, error)));
    let triangles = 0;
    for (const p of parts) triangles += partTriangles(p);
    const t: SimplifyTry = { attempt, ratio, triangles };
    const previous = tries[tries.length - 1];
    tries.push(t);
    options.onTry?.(t);
    // Keep the pass closest to the budget (the last pass can overshoot the other way).
    if (!best || Math.abs(triangles - budget) < Math.abs(best.triangles - budget)) best = { parts, triangles, ratio };
    if (Math.abs(triangles - budget) / budget < BUDGET_TOLERANCE) break;
    // No change from the last pass: an error limit (or the shape) stops the simplifier; more tries will not help.
    if (previous && previous.triangles === triangles) break;
    if (triangles < budget) under = Math.max(under, ratio);
    else over = Math.min(over, ratio);
    const freeOut = triangles - fixed;
    if (freeOut <= 0) break;
    let next = Math.min(1, (ratio * freeBudget) / freeOut);
    if (!(next > under && next < over)) next = over === Infinity ? Math.min(1, ratio * 2) : (under + over) / 2;
    if (next === ratio) break;
    ratio = next;
  }
  if (!best) return unchanged();

  const parts = best.parts.filter((p) => p.indices.length >= 3);
  const removed = best.parts.filter((p) => p.indices.length < 3).map((p) => p.name);
  return {
    doc: { ...doc, parts },
    preset,
    budget,
    trianglesIn,
    trianglesOut: best.triangles,
    ratio: best.ratio,
    tries,
    withinTolerance: Math.abs(best.triangles - budget) / budget < BUDGET_TOLERANCE,
    kept,
    removed,
  };
}
