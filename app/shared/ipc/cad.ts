// CAD import and export jobs (cad.*).

// --- cad --- (types)

/** Simplifier presets: Low 50k, Medium 150k (default), High 400k triangles, or Original. */
export type CadQuality = 'low' | 'medium' | 'high' | 'original';
export interface CadImportOptions {
  /** The caller's id for this job: cad.cancel(jobId) and the 'cad.progress' events use it. */
  jobId: string;
  /** Default 'medium'. */
  quality?: CadQuality;
  /** A triangle budget instead of the preset's. */
  triangles?: number;
  /** The user accepted the memory warning of an earlier 'confirmMemory' result. */
  allowLowMemory?: boolean;
}
/** One part of an imported model (names from the assembly tree, colors from the faces). */
export interface CadPartSummary {
  name: string;
  /** "#RRGGBB". */
  color: string;
  triangles: number;
}
/**
 * The end of a cad.import or cad.reprocess job.  confirmMemory: the estimate (60 x the STEP size) is above 70 percent
 * of the free memory, so nothing ran; call again with allowLowMemory to go on.  Refusals (a STEP over 200 MB, an
 * unreadable file) are thrown errors with the next steps in the message.
 */
export type CadJobResult =
  | {
      status: 'ok';
      key: string;
      fromCache: boolean;
      parts: CadPartSummary[];
      triangles: number;
      originalTriangles: number;
      /** Inches: [minX, minY, minZ, maxX, maxY, maxZ]. */
      bbox: [number, number, number, number, number, number];
      /** What the reader could not use, as sentences for the person. */
      warnings: string[];
    }
  | { status: 'confirmMemory'; estimateBytes: number; freeBytes: number }
  | { status: 'canceled' };
export interface CadExportOptions {
  jobId: string;
  quality?: CadQuality;
  triangles?: number;
  /** meshopt (default): EXT_meshopt_compression + KHR_mesh_quantization; none: an uncompressed GLB (AdvantageScope). */
  compression?: 'meshopt' | 'none';
  /** The GLB file name (default robot.glb); robot3d.json is written next to it. */
  fileName?: string;
  /**
   * Parts that stay their own nodes instead of joining their color (the components' parts of the sidecar being saved;
   * an existing robot3d.json's component parts stay their own nodes too).
   */
  keepParts?: string[];
  /**
   * The align step's choices: the worker runs shared/cad/align.ts alignModel with them on the cached
   * import.  Absent: the default alignment (the file's units or a guess, its up axis, +X forward, the lowest point as
   * the floor, and the frame center at the origin).
   */
  alignment?: CadExportAlignment;
}
/** CadExportOptions.alignment: alignModel's input (shared/cad/align.ts AlignInput) without the geometry the worker reads. */
export type CadExportAlignment = Partial<Pick<import('../cad/align.ts').AlignInput, 'units' | 'upAxis'>> &
  Pick<import('../cad/align.ts').AlignInput, 'forward' | 'floorOffsetIn' | 'trackingOffset' | 'centerIn'>;
export interface CadExportResult {
  status: 'ok' | 'canceled';
  glbPath?: string;
  jsonPath?: string;
  /** The GLB size (warn above 5 MB). */
  bytes?: number;
}
export interface CadCacheEntry {
  key: string;
  /** The imported file's name. */
  name?: string;
  bytes: number;
  /** ms since the epoch. */
  modified: number;
}
export interface CadCacheInfo {
  dir: string;
  bytes: number;
  /** 2 GB: the oldest entries go first above it. */
  capBytes: number;
  entries: CadCacheEntry[];
}
/** Staged progress: Reading, Building parts, Simplifying (per try), Writing. */
export interface CadProgressEvent {
  jobId: string;
  stage: 'reading' | 'building' | 'simplifying' | 'writing' | 'done';
  elapsedMs: number;
  /** Reading: about 2.5 s per MB of STEP. */
  estimateMs?: number;
  /** Simplifying: which try. */
  attempt?: number;
}
/** cad.importOfficialField's options. */
export interface OfficialFieldImportOptions {
  /** The caller's id for this import: cad.cancel(jobId) and the 'cad.progress' events use it. */
  jobId: string;
  /** The user accepted the memory warning of an earlier 'confirmMemory' result. */
  allowLowMemory?: boolean;
}
/**
 * The end of cad.importOfficialField.  confirmMemory: as for cad.import (nothing ran; call again with allowLowMemory).
 * Refusals (not a field CAD zip or STEP file, a destination inside a project or repository) are thrown errors.
 */
export type OfficialFieldImportResult =
  | { status: 'ok'; info: OfficialFieldInfo }
  | { status: 'confirmMemory'; estimateBytes: number; freeBytes: number }
  | { status: 'canceled' };
/** A preset's official field on this computer (cad.officialFieldInfo). */
export interface OfficialFieldInfo {
  presetId: string;
  /** True when the GLB and its .json are in <userData>/field-cad. */
  cached: boolean;
  /** The GLB (meters, in the official CAD's own frame; the renderer places it with the preset's officialCad map). */
  glbPath?: string;
  /** The GLB and the .json together. */
  bytes?: number;
  /** When it was imported (ms since the epoch). */
  modified?: number;
  triangles?: number;
  /** The imported file's name (the zip or the STEP file). */
  sourceName?: string;
  /** The first 8 hex digits of the STEP file's sha256. */
  sha8?: string;
}
/** cad.importAdvantageScope's options. */
export interface AdvantageScopeImportOptions {
  /** The caller's id for this import: cad.cancel(jobId) and the 'cad.progress' events use it. */
  jobId: string;
  /** Default 'medium'; the folder's disableSimplification makes it 'original'. */
  quality?: CadQuality;
  /** The user accepted the memory warning of an earlier 'confirmMemory' result. */
  allowLowMemory?: boolean;
}
/**
 * What an AdvantageScope folder brings besides the parts, in its own robot frame (inches from the published pose on the
 * floor, +X forward, +Y left, +Z up): its cameras as camera points, and its components (each "Component <n>", turning
 * about +Z through its zeroed origin, with no robot value yet), in the folder's order.
 */
export interface AdvantageScopeSeed {
  name: string;
  pois: import('../robot3d.ts').Poi[];
  components: import('../robot3d.ts').Component[];
  /** Plain sentences about values the folder had wrong (a default was used for each). */
  warnings: string[];
}
/** The end of cad.importAdvantageScope: as cad.import, plus the seed and the quality used. */
export type AdvantageScopeImportResult =
  | (Extract<CadJobResult, { status: 'ok' }> & { quality: CadQuality; seed: AdvantageScopeSeed })
  | { status: 'confirmMemory'; estimateBytes: number; freeBytes: number }
  | { status: 'canceled' };
/** cad.exportAdvantageScope's options. */
export interface AdvantageScopeExportOptions {
  jobId: string;
  /** The folder of the saved model (robot.glb and robot3d.json; modelStore.ts saveFolderFor). */
  sourceDir: string;
  /** Replace an existing Robot_<Name> folder (the user said yes to 'confirmReplace'). */
  replace?: boolean;
}
/** The end of cad.exportAdvantageScope: the folder written and its files, or the question before a replace. */
export type AdvantageScopeExportResult =
  | { status: 'ok'; folder: string; files: string[]; bytes: number }
  | { status: 'confirmReplace'; folder: string }
  | { status: 'canceled' };
