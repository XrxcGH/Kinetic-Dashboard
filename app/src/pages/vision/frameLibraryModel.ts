// The frame library's pure parts and the sidecar playback lookups (item 7c S33, VISION-TOOLS-SPEC §4.7): no DOM, no
// IPC, so app/tests/vision/frameLibrary.test.mjs loads them in node.
//   - Sidecar playback: the frame nearest a laptop time with the sync offset (nearestFrame), the replay's start time
//     (replayStartLt, startLtOfRecordingText), the recording file of a replay or a listed recording (recordingFileFor),
//     and which recorded camera a Camera widget shows (pickSidecarCamera).  RecordingViewer.tsx and CameraWidget.tsx use
//     them.
//   - The library: entries from three sources (an app PNG of the Camera widget, a Limelight capture-snapshot through the
//     robot's Limelight proxy, and frames pulled from a recording's video sidecar), each with the telemetry at that
//     moment (snapshotTelemetry for live values, telemetryAt for a recording), kept in time order (buildFrameIndex) in
//     one in-memory store (frameLibrary), and exported as one JSON file (frameLibraryJson).  Nothing is saved between
//     sessions: the library lives until the app closes or the user clears it.
import type { VideoFrameIndexEntry } from '@shared/ipc';
import { sidecarCameraName } from '../../robot/videoSidecar';

// ------------------------------------------------------------------------------------------------ sidecar playback

/** The sync-offset slider's range either way (ms): VISION-TOOLS-SPEC §4.7. */
export const SYNC_OFFSET_LIMIT_MS = 500;
/** The slider's step (ms). */
export const SYNC_OFFSET_STEP_MS = 10;
/** A nearest frame farther than this from the time asked for gets a plain note (ms). */
export const FRAME_GAP_NOTE_MS = 1000;

/** The offset kept inside ±SYNC_OFFSET_LIMIT_MS and on the slider's steps; anything that is not a number is 0. */
export function clampOffset(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  const c = Math.max(-SYNC_OFFSET_LIMIT_MS, Math.min(SYNC_OFFSET_LIMIT_MS, ms));
  return Math.round(c / SYNC_OFFSET_STEP_MS) * SYNC_OFFSET_STEP_MS || 0;
}

/** "+120 ms", "-40 ms", or "0 ms": the offset's value as text, next to the slider. */
export function offsetText(ms: number): string {
  const c = clampOffset(ms);
  return `${c > 0 ? '+' : c < 0 ? '−' : ''}${Math.abs(c)} ms`;
}

/** The position of the frame nearest `lt` in an index in time order (-1 for an empty index); a tie takes the earlier. */
export function nearestFrameIndex(index: readonly { lt: number }[], lt: number): number {
  const n = index.length;
  if (!n || !Number.isFinite(lt)) return n ? 0 : -1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (index[mid].lt < lt) lo = mid + 1;
    else hi = mid;
  }
  // lo = the first frame at or after lt (or the last one)
  if (lo > 0 && Math.abs(index[lo - 1].lt - lt) <= Math.abs(index[lo].lt - lt)) return lo - 1;
  return lo;
}

/**
 * The frame to show for laptop time `lt` with the sync offset: the frame nearest `lt + offsetMs`.  A positive offset
 * shows a later frame (the video arrived late, behind the telemetry); a negative one an earlier frame.  null when the
 * index is empty.  `gapMs` is how far the frame is from the time asked for (positive = later).
 */
export function nearestFrame<T extends { lt: number }>(index: readonly T[], lt: number, offsetMs = 0): { entry: T; at: number; gapMs: number } | null {
  const want = lt + clampOffset(offsetMs);
  const i = nearestFrameIndex(index, want);
  if (i < 0) return null;
  return { entry: index[i], at: i, gapMs: index[i].lt - want };
}

/** A replayed line as the robot store keeps it: lt and the message. */
interface LineLike {
  lt: unknown;
  m?: unknown;
}

/** Whether a recording line is one the replay feeds: a finite lt and a message with a type (store.ts startReplay). */
function isReplayLine(e: LineLike | null | undefined): e is { lt: number; m: { t: string } } {
  if (!e || typeof e.lt !== 'number' || !Number.isFinite(e.lt)) return false;
  const m = e.m as { t?: unknown } | null | undefined;
  return !!m && typeof m === 'object' && typeof m.t === 'string';
}

/**
 * The laptop time a replay of these entries starts at: the earliest lt of the lines the replay feeds (store.ts
 * startReplay keeps the same lines and sorts them), so position 0 of the replay is this lt.  null when none.
 */
export function replayStartLt(entries: readonly LineLike[]): number | null {
  let min: number | null = null;
  for (const e of entries) if (isReplayLine(e) && (min == null || e.lt < min)) min = e.lt;
  return min;
}

/** replayStartLt of a recording's JSONL text, without keeping the lines (marks, laptop lines, and torn lines skipped). */
export function startLtOfRecordingText(text: string): number | null {
  let min: number | null = null;
  let from = 0;
  while (from < text.length) {
    let end = text.indexOf('\n', from);
    if (end < 0) end = text.length;
    const line = text.slice(from, end);
    from = end + 1;
    if (!line.includes('"m"')) continue;
    try {
      const e = JSON.parse(line) as LineLike;
      if (isReplayLine(e) && (min == null || e.lt < min)) min = e.lt;
    } catch {
      /* a torn or foreign line */
    }
  }
  return min;
}

/** A recording's name without its folder and .jsonl ("recording-2026-12-06_14-03-22"), as the replay bar names it. */
export function recordingDisplayName(name: string): string {
  const s = String(name ?? '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return s.slice(i + 1).replace(/\.(jsonl|wpilog)$/i, '');
}

/**
 * The recordings-folder file of a recording or a replay named `name` (a listed name, or a path a recording was opened
 * from): the listed recording with that display name, or null when none is listed.
 */
export function recordingFileFor(name: string, listed: readonly { name: string; file: string }[]): string | null {
  const want = recordingDisplayName(name);
  if (!want) return null;
  return listed.find((r) => recordingDisplayName(r.name) === want)?.file ?? null;
}

/**
 * Which recorded camera to play for a view that wants `wanted` (a robot camera name, or undefined for automatic): the
 * one whose file-name part matches it, else the first of `order` (the view's own camera order) that was recorded, else
 * a Limelight when `preferLimelight` (a robot port view), else the first recorded camera.  null when none was recorded.
 */
export function pickSidecarCamera(recorded: readonly string[], wanted?: string, order: readonly string[] = [], preferLimelight = false): string | null {
  if (!recorded.length) return null;
  const byKey = new Map(recorded.map((c) => [c.toLowerCase(), c]));
  const find = (name: string | undefined) => (name && name.trim() ? byKey.get(sidecarCameraName(name).toLowerCase()) : undefined);
  const w = find(wanted);
  if (w) return w;
  for (const o of order) {
    const hit = find(o);
    if (hit) return hit;
  }
  if (preferLimelight) {
    const ll = recorded.find((c) => /limelight/i.test(c));
    if (ll) return ll;
  }
  return recorded[0];
}

// ------------------------------------------------------------------------------------------------ telemetry

/** One telemetry value as the library keeps it. */
export type TelemetryValue = number | string | boolean | number[] | string[] | boolean[] | null;
/** The telemetry at the moment of a frame: topic name to value. */
export type TelemetrySnapshot = Record<string, TelemetryValue>;

/** At most this many topics go into one snapshot (the first ones by name). */
export const TELEMETRY_MAX_TOPICS = 400;
/** Arrays keep at most this many items. */
export const TELEMETRY_MAX_ARRAY = 64;
/** Text values keep at most this many characters. */
export const TELEMETRY_MAX_TEXT = 200;

function keepValue(v: unknown): TelemetryValue | undefined {
  if (v === null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.length > TELEMETRY_MAX_TEXT ? `${v.slice(0, TELEMETRY_MAX_TEXT - 1)}…` : v;
  if (Array.isArray(v)) {
    const a = v.slice(0, TELEMETRY_MAX_ARRAY);
    if (a.every((x) => typeof x === 'number')) return (a as number[]).map((x) => (Number.isFinite(x) ? x : 0));
    if (a.every((x) => typeof x === 'boolean')) return a as boolean[];
    if (a.every((x) => typeof x === 'string')) return (a as string[]).map((x) => (x.length > TELEMETRY_MAX_TEXT ? x.slice(0, TELEMETRY_MAX_TEXT) : x));
    return undefined;
  }
  return undefined;
}

/**
 * A snapshot of topic values (the robot store's values, live or replayed): numbers, booleans, text, and arrays of
 * one of those, by topic name in order, at most TELEMETRY_MAX_TOPICS of them.  Objects are left out.
 */
export function snapshotTelemetry(values: Readonly<Record<string, unknown>>): TelemetrySnapshot {
  const out: TelemetrySnapshot = {};
  let n = 0;
  for (const name of Object.keys(values).sort()) {
    const v = keepValue(values[name]);
    if (v === undefined) continue;
    out[name] = v;
    if (++n >= TELEMETRY_MAX_TOPICS) break;
  }
  return out;
}

/**
 * The telemetry of a recording at laptop time `lt`: every topic's latest value from the values messages at or before
 * `lt` (snapshotTelemetry's rules).  An empty snapshot when nothing was sent by then.
 */
export function telemetryAt(entries: readonly LineLike[], lt: number): TelemetrySnapshot {
  const latest: Record<string, unknown> = {};
  const when = new Map<string, number>();
  for (const e of entries) {
    if (!isReplayLine(e) || e.lt > lt) continue;
    const m = e.m as { t: string; v?: unknown };
    if (m.t !== 'values' || !m.v || typeof m.v !== 'object') continue;
    // entries may be out of order (a recording opened from a file): the later lt wins
    for (const [k, v] of Object.entries(m.v as Record<string, unknown>)) {
      const prev = when.get(k);
      if (prev != null && prev > e.lt) continue;
      latest[k] = v;
      when.set(k, e.lt);
    }
  }
  return snapshotTelemetry(latest);
}

/** A telemetry value as short text: numbers to at most 3 decimals, arrays to their first items. */
export function telemetryText(v: TelemetryValue): string {
  if (v === null) return '–';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v;
  const items = (v as unknown[]).slice(0, 4).map((x) => telemetryText(x as TelemetryValue));
  return `[${items.join(', ')}${v.length > 4 ? ', …' : ''}]`;
}

/**
 * The few values worth showing beside a frame: the vision values (tx, ty, ta, valid), then poses, then the rest, by
 * name, at most `max`.
 */
export function keyTelemetry(t: TelemetrySnapshot, max = 6): [string, TelemetryValue][] {
  const rank = (name: string) => {
    if (/(^|\/)(tx|ty|ta|valid|tagCount|tid)$/i.test(name)) return 0;
    if (/pose|^Field\//i.test(name)) return 1;
    if (/^HW\//.test(name)) return 3;
    return 2;
  };
  return Object.entries(t)
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .slice(0, Math.max(0, max));
}

// ------------------------------------------------------------------------------------------------ library

/** Where a library frame came from. */
export type FrameSource = 'app' | 'limelight' | 'sidecar';

/** The words for each source (shown with an icon, never by color alone). */
export const FRAME_SOURCE_LABELS: Record<FrameSource, string> = {
  app: 'Camera picture',
  limelight: 'Limelight snapshot',
  sidecar: 'Recording frame',
};

export interface FrameImage {
  bytes: Uint8Array;
  /** image/png or image/jpeg. */
  mime: string;
  width?: number;
  height?: number;
}

export interface FrameEntry {
  id: string;
  source: FrameSource;
  /** Laptop wall-clock time of the moment (epoch ms): the library's time order. */
  wallMs: number;
  /** The robot camera (or recorded camera) the frame is from. */
  camera?: string;
  /** The recording a sidecar frame came from, and its laptop time in that recording. */
  recording?: string;
  lt?: number;
  /** Seconds from the start of the recording (sidecar frames). */
  t?: number;
  /** The picture; a Limelight snapshot has none (the Limelight keeps it). */
  image?: FrameImage;
  telemetry: TelemetrySnapshot;
  /** One plain line about the entry, such as where a Limelight snapshot was saved. */
  note?: string;
}

/** The library keeps the newest this many frames. */
export const FRAME_LIBRARY_MAX = 100;

/** The entries in time order (wallMs, then id), without changing the input. */
export function buildFrameIndex(entries: readonly FrameEntry[]): FrameEntry[] {
  return [...entries].sort((a, b) => a.wallMs - b.wallMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** How many entries of each source, for the summary line. */
export function frameCounts(entries: readonly FrameEntry[]): Record<FrameSource, number> {
  const c: Record<FrameSource, number> = { app: 0, limelight: 0, sidecar: 0 };
  for (const e of entries) c[e.source]++;
  return c;
}

/** `count` frames spread evenly over an index in time order (all of them when it has no more). */
export function evenlySpaced<T>(index: readonly T[], count: number): T[] {
  const n = index.length;
  const k = Math.max(0, Math.min(n, Math.floor(count)));
  if (!k) return [];
  if (k >= n) return [...index];
  if (k === 1) return [index[Math.floor((n - 1) / 2)]];
  const out: T[] = [];
  for (let i = 0; i < k; i++) out.push(index[Math.round((i * (n - 1)) / (k - 1))]);
  return out;
}

/** The local time a "…-YYYY-MM-DD_HH-MM-SS" recording name was started at (lib/files fileStamp), or null. */
export function stampWallMs(name: string): number | null {
  const m = /(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/.exec(String(name ?? ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  const ms = d.getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The laptop wall-clock time of laptop time `lt` in a recording that started (first line) at `startLt`: from the
 * recording's name stamp, else from the robot's clock (robotWall, when the recording has it), else null.
 */
export function sidecarWallMs(name: string, startLt: number, lt: number, robotWall: number | null = null): number | null {
  const stamp = stampWallMs(name);
  if (stamp != null && Number.isFinite(startLt) && Number.isFinite(lt)) return stamp + (lt - startLt);
  return robotWall != null && Number.isFinite(robotWall) ? robotWall : null;
}

/** The in-memory library: add, remove, clear, and a listener for useSyncExternalStore. */
export interface FrameLibraryStore {
  /** The entries in time order (the same array until something changes). */
  list(): readonly FrameEntry[];
  /** Adds entries (an id is made when missing) and drops the oldest past FRAME_LIBRARY_MAX; answers how many were dropped. */
  add(entries: readonly (Omit<FrameEntry, 'id'> & { id?: string })[]): { added: FrameEntry[]; dropped: number };
  remove(id: string): void;
  clear(): void;
  /** Replaces everything (the UI audit's made-up frames). */
  replaceAll(entries: readonly FrameEntry[]): void;
  subscribe(listener: () => void): () => void;
}

export function createFrameLibrary(max = FRAME_LIBRARY_MAX): FrameLibraryStore {
  let items: readonly FrameEntry[] = [];
  let seq = 0;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  const set = (next: FrameEntry[]) => {
    items = buildFrameIndex(next);
    emit();
  };
  return {
    list: () => items,
    add(entries) {
      const added = entries.map((e) => ({ ...e, id: e.id ?? `${e.source}-${Math.round(e.wallMs)}-${++seq}` }) as FrameEntry);
      if (!added.length) return { added, dropped: 0 };
      const all = buildFrameIndex([...items, ...added]);
      const dropped = Math.max(0, all.length - max);
      set(dropped ? all.slice(dropped) : all);
      return { added, dropped };
    },
    remove(id) {
      if (items.some((e) => e.id === id)) set(items.filter((e) => e.id !== id));
    },
    clear() {
      if (items.length) set([]);
    },
    replaceAll(entries) {
      set([...entries]);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The app's one library (the Camera widget's Snapshot, the recording viewer, and the Frame library dialog add to it). */
export const frameLibrary = createFrameLibrary();

/** Bytes as base64 (btoa is in browsers and in node). */
export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

/** The export file's kind and version, so a later tool (VisionBench, recorded-frame runs) can tell it. */
export const FRAME_LIBRARY_FILE_KIND = 'kinetic-frame-library';
export const FRAME_LIBRARY_FILE_VERSION = 1;

/**
 * The library as one JSON file: each frame's source, times, camera, recording, telemetry, note, and its picture as a
 * data URL (when it has one), in time order.
 */
export function frameLibraryJson(entries: readonly FrameEntry[], exportedAt = Date.now()): string {
  const frames = buildFrameIndex(entries).map((e) => ({
    id: e.id,
    source: e.source,
    wallMs: e.wallMs,
    time: new Date(e.wallMs).toISOString(),
    ...(e.camera ? { camera: e.camera } : {}),
    ...(e.recording ? { recording: e.recording } : {}),
    ...(e.lt != null ? { lt: e.lt } : {}),
    ...(e.t != null ? { t: e.t } : {}),
    ...(e.note ? { note: e.note } : {}),
    ...(e.image
      ? {
          image: {
            mime: e.image.mime,
            ...(e.image.width ? { width: e.image.width } : {}),
            ...(e.image.height ? { height: e.image.height } : {}),
            dataUrl: `data:${e.image.mime};base64,${bytesToBase64(e.image.bytes)}`,
          },
        }
      : {}),
    telemetry: e.telemetry,
  }));
  return `${JSON.stringify({ kind: FRAME_LIBRARY_FILE_KIND, version: FRAME_LIBRARY_FILE_VERSION, exportedAt: new Date(exportedAt).toISOString(), frames }, null, 1)}\n`;
}

/** The file-name extension of a picture's type. */
export function imageExtension(mime: string): 'png' | 'jpg' {
  return /png/i.test(mime) ? 'png' : 'jpg';
}

/** VideoFrameIndexEntry is re-exported for the views that read a sidecar index. */
export type { VideoFrameIndexEntry };
