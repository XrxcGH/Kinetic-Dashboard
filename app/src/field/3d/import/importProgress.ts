// The pure side of "Import CAD" (Robot 3D, item 8 plan S15, C1 and C3): which formats each runtime reads, the import
// dialog's progress reducer (stages, elapsed time, the reading estimate, cancel, and the memory question), and the
// mapping from a thrown error to a plain message with a next step. No DOM, no IPC, and only type imports, so the node
// tests load this file as it is (tests/robot3d/importClient.test.mjs) and the browser worker (meshWorker.ts) shares it.
//
// Stages (C3): Reading the file (with about 2.5 s per MB of STEP as the estimate), Building parts, Simplifying (per
// try), Writing the model, and Showing it in the view. A stage only moves forward: a later job of the same import
// (the desktop export that makes the GLB to show) repeats Building and Simplifying while the dialog stays on Writing.
// Cancel works at any stage; progress that arrives after a cancel, or from another job, changes nothing.
import type { CadProgressEvent, CadQuality } from '../../../../shared/ipc';

// ------------------------------------------------------------------------------------------------ formats

export type ImportFormat = 'step' | 'iges' | 'stl' | 'obj' | 'gltf' | '3mf';

/** The file extensions of each format (lowercase, no dot). */
export const IMPORT_EXTENSIONS: Record<ImportFormat, readonly string[]> = {
  step: ['step', 'stp'],
  iges: ['iges', 'igs'],
  stl: ['stl'],
  obj: ['obj'],
  gltf: ['glb', 'gltf'],
  '3mf': ['3mf'],
};

/** Formats read by OpenCascade in the desktop app's import process only (C1). */
export const DESKTOP_ONLY_FORMATS: readonly ImportFormat[] = ['step', 'iges'];

/** Files that can sit next to a model (an OBJ's .mtl, a glTF's .bin and textures). */
export const SIDE_EXTENSIONS: readonly string[] = ['mtl', 'bin', 'png', 'jpg', 'jpeg'];

/** The lowercase extension of a file name or path ('' when there is none). */
export function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** The file name of a path, without its folders. */
export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** The file name without its extension ('Model' when nothing is left). */
export function modelNameOf(path: string): string {
  const base = fileNameOf(path);
  const dot = base.lastIndexOf('.');
  return (dot > 0 ? base.slice(0, dot) : base).trim() || 'Model';
}

/** The format of a file by its extension, or null. */
export function formatOfName(name: string): ImportFormat | null {
  const ext = extensionOf(name);
  for (const f of Object.keys(IMPORT_EXTENSIONS) as ImportFormat[]) if (IMPORT_EXTENSIONS[f].includes(ext)) return f;
  return null;
}

/** The extensions a file picker offers: every model format, plus the side files where the runtime asks for them. */
export function pickerExtensions(desktop: boolean): string[] {
  const formats = (Object.keys(IMPORT_EXTENSIONS) as ImportFormat[]).filter((f) => desktop || !DESKTOP_ONLY_FORMATS.includes(f));
  const exts = formats.flatMap((f) => [...IMPORT_EXTENSIONS[f]]);
  // A browser cannot read the folder next to the file, so it asks for the .mtl and .bin files in the same pick.
  return desktop ? exts : [...exts, ...SIDE_EXTENSIONS];
}

export type FormatChoice =
  | { ok: true; format: ImportFormat }
  | { ok: false; format: ImportFormat | null; error: ImportError };

/** What a runtime does with a file: the desktop app reads all six formats; a browser refuses STEP and IGES. */
export function formatChoice(name: string, desktop: boolean): FormatChoice {
  const format = formatOfName(name);
  if (!format) return { ok: false, format: null, error: importError({ kind: 'unknownFormat' }) };
  if (!desktop && DESKTOP_ONLY_FORMATS.includes(format)) return { ok: false, format, error: importError({ kind: 'desktopOnly' }) };
  return { ok: true, format };
}

/** The browser path's choice (STEP and IGES refused with the reason and the formats to export instead). */
export function browserFormatChoice(name: string): FormatChoice {
  return formatChoice(name, false);
}

/**
 * The model file of a multi-file pick (a browser asks for the side files with it): the first file in a model format,
 * preferring one that is not a side file. The rest are side files. Null when no file is a model.
 */
export function pickMainFile(names: readonly string[]): { main: number; side: number[] } | null {
  const main = names.findIndex((n) => formatOfName(n) !== null);
  if (main < 0) return null;
  return { main, side: names.map((_, i) => i).filter((i) => i !== main) };
}

// ------------------------------------------------------------------------------------------------ estimates and units

/** About 2.5 s per MB of STEP or IGES to read (the field run, item 8 C3); the other formats read in seconds. */
export const READ_MS_PER_MB = 2500;

/** The reading estimate for a file, or null when the format reads too fast to need one. */
export function readEstimateMs(format: ImportFormat | null, bytes: number): number | null {
  if (!format || !DESKTOP_ONLY_FORMATS.includes(format) || !(bytes > 0)) return null;
  return Math.round((bytes / (1024 * 1024)) * READ_MS_PER_MB);
}

/** "8 s", "1 min 5 s", or "1 h 2 min" (whole seconds, rounded down). */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/** "3.2 GB" or "640 MB". */
export function formatBytes(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** "150,000". */
export function formatCount(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

// ------------------------------------------------------------------------------------------------ quality

export const QUALITY_ORDER: readonly CadQuality[] = ['low', 'medium', 'high', 'original'];

/** The quality presets as the dialog names them (ROBOT3D-SPEC §1). */
export const QUALITY_TEXT: Record<CadQuality, { label: string; hint: string }> = {
  low: { label: 'Low', hint: 'Up to 50,000 triangles. The fastest view on an older laptop.' },
  medium: { label: 'Medium', hint: 'Up to 150,000 triangles. The default, and right for most robots.' },
  high: { label: 'High', hint: 'Up to 400,000 triangles. More detail on a fast laptop.' },
  original: { label: 'Original', hint: 'Every triangle in the file, up to 2 million. Slow on most laptops.' },
};

// ------------------------------------------------------------------------------------------------ errors

export type ImportErrorKind =
  | 'desktopOnly'
  | 'unknownFormat'
  | 'tooBig'
  | 'memory'
  | 'crashed'
  | 'missingFile'
  | 'tooManyTriangles'
  | 'unreadable'
  | 'tooLargeToShow'
  | 'showFailed'
  | 'generic';

/** A failed import as the dialog shows it: what went wrong, and what to do next. */
export interface ImportError {
  kind: ImportErrorKind;
  message: string;
  next: string;
}

/** The message and next step of each kind, for an error that brings no sentence of its own. */
export const IMPORT_ERROR_TEXT: Record<ImportErrorKind, { message: string; next: string }> = {
  desktopOnly: {
    message: 'STEP and IGES files import in the Kinetic desktop app only.',
    next: 'Open this page in the desktop app, or export the model as STL, OBJ, glTF, or 3MF and import that here.',
  },
  unknownFormat: {
    message: 'Kinetic imports STEP, IGES, STL, OBJ, glTF, and 3MF files.',
    next: 'Export the model in one of these formats, then import it again.',
  },
  tooBig: {
    message: 'This file is too big to import.',
    next: 'Export the robot without fasteners and small hardware, or export it as STL, and try again.',
  },
  memory: {
    message: 'Kinetic ran out of memory reading this file.',
    next: 'Close other programs, or export the robot without fasteners or as STL, and try again.',
  },
  crashed: {
    message: 'The import stopped unexpectedly.',
    next: 'Try again with Low quality. If it stops again, export the robot without fasteners, or as STL.',
  },
  missingFile: {
    message: 'A file this model needs is missing.',
    next: 'Choose the model together with its .mtl or .bin files, or export it as one GLB file.',
  },
  tooManyTriangles: {
    message: 'This model has too many triangles to keep at full detail.',
    next: 'Choose High quality and import it again.',
  },
  unreadable: {
    message: 'Kinetic could not read this file.',
    next: 'Export the model again from the CAD program and try again.',
  },
  tooLargeToShow: {
    message: 'The simplified model is too large to show.',
    next: 'Choose a lower quality and import it again.',
  },
  showFailed: {
    message: 'The model was imported, but the 3D view could not show it.',
    next: 'Try another quality, or export the model again from the CAD program.',
  },
  generic: {
    message: 'Kinetic could not import this file.',
    next: 'Export it again from the CAD program and try again.',
  },
};

/** Electron's "Error invoking remote method 'x': Error: " prefix and a bare "Error: " come off. */
function rawText(e: unknown): string {
  const text = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '').replace(/^(Error|MeshFormatError): /, '').trim();
}

/** True for one or more plain sentences (starts with a capital, ends with a period, no stack or code). */
function isSentence(text: string): boolean {
  return /^[A-Z]/.test(text) && /[.?]$/.test(text) && !/\n|\bat \S+:\d+|[{}<>]|undefined|null is not|TypeError|RangeError/.test(text);
}

/** The first sentence and the rest ('' when there is one sentence). */
function splitFirst(text: string): [string, string] {
  const m = /^(.+?[.?])\s+(?=[A-Z])(.+)$/s.exec(text);
  return m ? [m[1], m[2].trim()] : [text, ''];
}

/** The kind of a message from the import engine or a reader (shared/cad, electron/cad/cadWorker.ts). */
export function errorKindOf(text: string): ImportErrorKind {
  if (/STEP and IGES files import in the Kinetic desktop app/i.test(text)) return 'desktopOnly';
  if (/Kinetic imports STEP, IGES/i.test(text)) return 'unknownFormat';
  if (/out of memory|Cannot enlarge memory|could not allocate memory|allocation failed|\bOOM\b/i.test(text)) return 'memory';
  if (/over 200 MB|too big to import|too large for Kinetic/i.test(text)) return 'tooBig';
  if (/larger than 32 MB/i.test(text)) return 'tooLargeToShow';
  if (/stopped unexpectedly/i.test(text)) return 'crashed';
  if (/2 million triangles/i.test(text)) return 'tooManyTriangles';
  if (/in another file|was not found|Missing:/i.test(text)) return 'missingFile';
  if (/not an? \S+ file|could not (be )?read|could not unpack|cut short|Kinetic cannot (read|unpack)|no (triangles|solid shapes)|not a number|does not exist/.test(text)) {
    return 'unreadable';
  }
  return 'generic';
}

/**
 * Any thrown value (or a kind) as a message with a next step. A plain sentence from the engine keeps its words: its
 * first sentence is the message and the rest the next step (the kind's next step when there is no rest). Anything else
 * (a stack, a code error) gets the kind's own message.
 */
export function importError(e: unknown): ImportError {
  if (e && typeof e === 'object' && 'kind' in e && typeof (e as ImportError).kind === 'string' && !(e instanceof Error)) {
    const k = (e as Partial<ImportError>).kind as ImportErrorKind;
    const base = IMPORT_ERROR_TEXT[k] ?? IMPORT_ERROR_TEXT.generic;
    return { kind: k in IMPORT_ERROR_TEXT ? k : 'generic', message: (e as Partial<ImportError>).message || base.message, next: (e as Partial<ImportError>).next ?? base.next };
  }
  const text = rawText(e);
  // a code error (a bug, not the file) gets the plain message, unless it says memory ran out
  const codeError = e instanceof TypeError || e instanceof ReferenceError || e instanceof SyntaxError;
  const kind = codeError ? 'generic' : errorKindOf(text);
  const base = IMPORT_ERROR_TEXT[kind];
  if (!text || !isSentence(text)) return { kind, ...base };
  const [message, rest] = splitFirst(text);
  return { kind, message, next: rest || base.next };
}

/** An error made from a kind, to throw (importError reads it back as is). */
export class ImportFailure extends Error {
  kind: ImportErrorKind;
  next: string;
  constructor(kind: ImportErrorKind, message = IMPORT_ERROR_TEXT[kind].message, next = IMPORT_ERROR_TEXT[kind].next) {
    super(`${message} ${next}`.trim());
    this.name = 'ImportFailure';
    this.kind = kind;
    this.next = next;
  }
}

/** importError, with an ImportFailure kept exactly as thrown. */
export function toImportError(e: unknown): ImportError {
  if (e instanceof ImportFailure) return { kind: e.kind, message: e.message.slice(0, e.message.length - e.next.length).trim(), next: e.next };
  return importError(e);
}

// ------------------------------------------------------------------------------------------------ the reducer

export type ImportStage =
  | 'idle'
  | 'confirmMemory'
  | 'reading'
  | 'building'
  | 'simplifying'
  | 'writing'
  | 'showing'
  | 'done'
  | 'canceled'
  | 'error';

/** The stages a running import goes through, in order. */
export const STEP_STAGES = ['reading', 'building', 'simplifying', 'writing', 'showing'] as const;
export type StepStage = (typeof STEP_STAGES)[number];

/** Each stage's name in the dialog. */
export const STAGE_TEXT: Record<StepStage, string> = {
  reading: 'Reading the file',
  building: 'Building parts',
  simplifying: 'Simplifying',
  writing: 'Writing the model',
  showing: 'Showing it in the view',
};

/** True while a job runs (Cancel is offered until the model is being shown). */
export function isActive(stage: ImportStage): stage is StepStage {
  return (STEP_STAGES as readonly string[]).includes(stage);
}

/** What a finished import reports (the dialog's triangles before and after). */
export interface ImportSummary {
  name: string;
  triangles: number;
  originalTriangles: number;
  parts: number;
  quality: CadQuality;
  fromCache: boolean;
  /** The desktop cache key (cad.reprocess and cad.export use it); absent in a browser. */
  key?: string;
  /** Plain sentences about what the reader skipped or assumed. */
  warnings: string[];
}

export interface ImportState {
  stage: ImportStage;
  /** The job whose progress counts ('' when none). */
  jobId: string;
  fileName: string;
  format: ImportFormat | null;
  quality: CadQuality;
  fileBytes: number;
  /** When the import started (ms, the caller's clock). */
  startedAt: number;
  elapsedMs: number;
  /** The reading estimate (ms), or null. */
  estimateMs: number | null;
  /** The simplifier's try (0 before the first). */
  attempt: number;
  /** Cancel was asked and the job has not stopped yet. */
  canceling: boolean;
  /** The memory question of a large STEP (stage confirmMemory). */
  memory: { estimateBytes: number; freeBytes: number } | null;
  summary: ImportSummary | null;
  error: ImportError | null;
}

export const IDLE_STATE: ImportState = {
  stage: 'idle',
  jobId: '',
  fileName: '',
  format: null,
  quality: 'medium',
  fileBytes: 0,
  startedAt: 0,
  elapsedMs: 0,
  estimateMs: null,
  attempt: 0,
  canceling: false,
  memory: null,
  summary: null,
  error: null,
};

export type ImportAction =
  /** A new import of a file (or a new quality for the last one). */
  | { type: 'start'; jobId: string; fileName: string; format: ImportFormat | null; quality: CadQuality; fileBytes: number; at: number; stage?: StepStage }
  /** A 'cad.progress' event (or the browser worker's). */
  | { type: 'progress'; event: Pick<CadProgressEvent, 'jobId' | 'stage' | 'elapsedMs' | 'estimateMs' | 'attempt'>; at: number }
  /** The clock moved (the dialog ticks while a job runs). */
  | { type: 'tick'; at: number }
  /** The import asks first: the read may need more memory than is free. */
  | { type: 'confirmMemory'; estimateBytes: number; freeBytes: number }
  /** A later job of the same import: the read after the memory question, or the export that makes the GLB to show. */
  | { type: 'job'; jobId: string; stage: StepStage; at: number }
  /** The model was read and simplified. */
  | { type: 'imported'; summary: ImportSummary }
  | { type: 'show' }
  | { type: 'done'; at: number }
  | { type: 'cancel' }
  | { type: 'canceled' }
  | { type: 'error'; error: unknown }
  | { type: 'quality'; quality: CadQuality }
  | { type: 'reset' };

const order = (s: ImportStage) => (STEP_STAGES as readonly string[]).indexOf(s);

/** The import dialog's state machine (see the file comment). */
export function importReducer(state: ImportState, action: ImportAction): ImportState {
  switch (action.type) {
    case 'start':
      return {
        ...IDLE_STATE,
        stage: action.stage ?? 'reading',
        jobId: action.jobId,
        fileName: action.fileName,
        format: action.format,
        quality: action.quality,
        fileBytes: action.fileBytes,
        startedAt: action.at,
        estimateMs: (action.stage ?? 'reading') === 'reading' ? readEstimateMs(action.format, action.fileBytes) : null,
        // a new quality for the last import keeps its summary until the new one arrives
        summary: state.summary,
      };
    case 'progress': {
      const e = action.event;
      if (!isActive(state.stage) || state.canceling || e.jobId !== state.jobId) return state;
      const elapsedMs = Math.max(state.elapsedMs, action.at - state.startedAt);
      if (e.stage === 'done') return { ...state, elapsedMs };
      const next = e.stage as StepStage;
      if (order(next) < order(state.stage)) return { ...state, elapsedMs };
      return {
        ...state,
        stage: next,
        elapsedMs,
        estimateMs: next === 'reading' && typeof e.estimateMs === 'number' ? e.estimateMs : state.estimateMs,
        attempt: next === 'simplifying' && typeof e.attempt === 'number' ? Math.max(e.attempt, state.stage === 'simplifying' ? state.attempt : 0) : state.attempt,
      };
    }
    case 'tick':
      if (!isActive(state.stage)) return state;
      return { ...state, elapsedMs: Math.max(state.elapsedMs, action.at - state.startedAt) };
    case 'confirmMemory':
      if (!isActive(state.stage) || state.canceling) return state;
      return { ...state, stage: 'confirmMemory', memory: { estimateBytes: action.estimateBytes, freeBytes: action.freeBytes } };
    case 'job': {
      if (state.canceling || !(isActive(state.stage) || state.stage === 'confirmMemory')) return state;
      const restart = state.stage === 'confirmMemory';
      const stage = order(action.stage) >= order(state.stage) || restart ? action.stage : state.stage;
      return {
        ...state,
        stage,
        jobId: action.jobId,
        memory: null,
        startedAt: restart ? action.at : state.startedAt,
        elapsedMs: restart ? 0 : state.elapsedMs,
      };
    }
    case 'imported':
      if (!isActive(state.stage) || state.canceling) return state;
      return { ...state, summary: action.summary };
    case 'show':
      if (!isActive(state.stage) || state.canceling) return state;
      return { ...state, stage: 'showing', jobId: '' };
    case 'done':
      if (state.stage !== 'showing' || state.canceling) return state;
      return { ...state, stage: 'done', jobId: '', elapsedMs: Math.max(state.elapsedMs, action.at - state.startedAt) };
    case 'cancel':
      if (state.stage === 'confirmMemory') return { ...state, stage: 'canceled', jobId: '', memory: null };
      // Showing takes a moment and the view already has the model, so it runs to the end.
      if (!isActive(state.stage) || state.stage === 'showing') return state;
      return { ...state, canceling: true };
    case 'canceled':
      if (!isActive(state.stage) && state.stage !== 'confirmMemory') return state;
      return { ...state, stage: 'canceled', jobId: '', canceling: false, memory: null };
    case 'error':
      // an error after a cancel is the cancel's own end
      if (state.canceling) return { ...state, stage: 'canceled', jobId: '', canceling: false };
      return { ...state, stage: 'error', jobId: '', memory: null, error: toImportError(action.error) };
    case 'quality':
      if (isActive(state.stage) || state.stage === 'confirmMemory') return state;
      return { ...state, quality: action.quality };
    case 'reset':
      return { ...IDLE_STATE, quality: state.quality };
  }
}

/** The status line under the stages: elapsed time, then what is left of the reading estimate. */
export function timeText(state: Pick<ImportState, 'stage' | 'elapsedMs' | 'estimateMs'>): { elapsed: string; estimate: string } {
  const elapsed = `Elapsed: ${formatDuration(state.elapsedMs)}`;
  if (state.estimateMs === null || !isActive(state.stage)) return { elapsed, estimate: '' };
  if (state.stage !== 'reading') return { elapsed, estimate: `Reading was estimated at about ${formatDuration(state.estimateMs)}.` };
  const left = state.estimateMs - state.elapsedMs;
  return {
    elapsed,
    estimate: left > 0 ? `About ${formatDuration(left)} left to read (estimated from the file size).` : 'Taking longer than estimated. Large files can take several minutes.',
  };
}

/** Each step's state for the stage list: done, current, or waiting. */
export function stageMarks(state: Pick<ImportState, 'stage'>): { stage: StepStage; label: string; mark: 'done' | 'current' | 'waiting' }[] {
  const at = state.stage === 'done' ? STEP_STAGES.length : order(state.stage);
  return STEP_STAGES.map((s, i) => ({ stage: s, label: STAGE_TEXT[s], mark: i < at ? 'done' : i === at ? 'current' : 'waiting' }));
}

/** A job id: the prefix, the time, and a random part. */
export function newJobId(prefix = 'import', now = Date.now(), rand = Math.random()): string {
  return `${prefix}-${now.toString(36)}-${Math.floor(rand * 36 ** 6).toString(36)}`;
}
