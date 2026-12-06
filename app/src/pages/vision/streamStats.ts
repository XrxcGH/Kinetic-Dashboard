// The Vision page cards' pure math (VISION-TOOLS-SPEC §4.5; item 7c plan S17, correction C11): the camera list as
// /api/info sends it (name, url, the stream caps, and the live counters), the kbps total and its 2 Mbps warning, the
// per-detection rows of the Detections card, and the USB, exposure, and gain hints of the Health card.  Pure: no DOM,
// no store, and only type imports, so node tests load this file directly.
import type { CameraInfo, CameraLiveCounters, CameraStreamCaps, CoexistEntry } from '../../../shared/protocol.ts';
import { listText } from '../../lib/text.ts';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// ------------------------------------------------------------------------------------------------ cameras and kbps

/** The streams' total above which the Cameras card warns: 2 Mbps (2000 kbps; exactly 2000 does not warn). */
export const BANDWIDTH_WARN_KBPS = 2000;

/** A camera's live counters when the robot reports all three as numbers, otherwise null ("Not reported"). */
export function liveCounters(cam: Pick<CameraInfo, 'live'> | undefined): CameraLiveCounters | null {
  const l = cam?.live as Partial<CameraLiveCounters> | undefined;
  if (!l || typeof l !== 'object') return null;
  if (!finite(l.fps) || !finite(l.kbps) || !finite(l.viewers)) return null;
  return { fps: Math.max(0, l.fps), kbps: Math.max(0, l.kbps), viewers: Math.max(0, Math.round(l.viewers)) };
}

/** A camera's stream caps (only the caps that are positive numbers), or null when it reports none. */
export function streamCaps(cam: Pick<CameraInfo, 'stream'> | undefined): CameraStreamCaps | null {
  const s = cam?.stream as Record<string, unknown> | undefined;
  if (!s || typeof s !== 'object') return null;
  const out: CameraStreamCaps = {};
  if (finite(s.maxFps) && s.maxFps > 0) out.maxFps = s.maxFps;
  if (finite(s.maxWidthPx) && s.maxWidthPx > 0) out.maxWidthPx = s.maxWidthPx;
  if (finite(s.quality) && s.quality > 0) out.quality = s.quality;
  return Object.keys(out).length ? out : null;
}

/**
 * The cameras of a GET /api/info answer, keeping the caps and the live counters (entries without a string name and url
 * are skipped; caps and counters that are not numbers are dropped).  Not an array: an empty list.
 */
export function parseCameraList(raw: unknown): CameraInfo[] {
  if (!Array.isArray(raw)) return [];
  const out: CameraInfo[] = [];
  for (const c of raw) {
    if (!c || typeof c !== 'object') continue;
    const { name, url } = c as { name?: unknown; url?: unknown };
    if (typeof name !== 'string' || typeof url !== 'string') continue;
    const cam: CameraInfo = { name, url };
    const caps = streamCaps(c as CameraInfo);
    if (caps) cam.stream = caps;
    const live = liveCounters(c as CameraInfo);
    if (live) cam.live = live;
    out.push(cam);
  }
  return out;
}

/**
 * Takes the caps and the live counters of `fresh` (a newer /api/info answer) for the cameras of `list`, by name
 * (case-insensitive).  A camera that `fresh` lists gets exactly what `fresh` says (no counters there: none here, so
 * older counters never stay on screen as live); a camera that `fresh` does not list keeps what it had.
 */
export function mergeCameraCounters(list: readonly CameraInfo[], fresh: readonly CameraInfo[] | null): CameraInfo[] {
  if (!fresh?.length) return [...list];
  return list.map((c) => {
    const f = fresh.find((x) => x.name.toLowerCase() === c.name.toLowerCase());
    if (!f) return c;
    const out: CameraInfo = { ...c };
    delete out.stream;
    delete out.live;
    if (f.stream) out.stream = f.stream;
    if (f.live) out.live = f.live;
    return out;
  });
}

/** The cameras without their live counters (competition mode: the streams stop, so no counter is current). */
export function withoutCounters(list: readonly CameraInfo[]): CameraInfo[] {
  return list.map((c) => {
    if (!c.live) return c;
    const out: CameraInfo = { ...c };
    delete out.live;
    return out;
  });
}

/** The sum of the cameras' live kbps; null when no camera reports counters. */
export function totalKbps(cams: readonly Pick<CameraInfo, 'live'>[]): number | null {
  let sum = 0;
  let any = false;
  for (const c of cams) {
    const l = liveCounters(c);
    if (!l) continue;
    any = true;
    sum += l.kbps;
  }
  return any ? sum : null;
}

/** Whether the streams' total is above BANDWIDTH_WARN_KBPS (an unknown total does not warn). */
export function bandwidthWarning(total: number | null): boolean {
  return total != null && total > BANDWIDTH_WARN_KBPS;
}

/** "850 kbps" below 1000 kbps, otherwise "2.4 Mbps". */
export function kbpsText(kbps: number): string {
  if (!finite(kbps) || kbps < 0) return '–';
  if (kbps < 1000) return `${Math.round(kbps)} kbps`;
  return `${(kbps / 1000).toFixed(1)} Mbps`;
}

/** The hello.coexist ids whose camera views share a robot camera with Kinetic, and their names. */
const VIEWER_TOOLS: Readonly<Record<string, string>> = { ftcDashboard: 'FTC Dashboard', panels: 'Panels' };

/** The tools in hello.coexist that can view a robot camera too (FTC Dashboard, then Panels; each once). */
export function viewerTools(coexist: readonly Pick<CoexistEntry, 'id'>[] | undefined): string[] {
  const ids = new Set((coexist ?? []).map((c) => c?.id));
  return Object.keys(VIEWER_TOOLS)
    .filter((id) => ids.has(id))
    .map((id) => VIEWER_TOOLS[id]);
}

/**
 * The one-viewer advice for these tools (an empty string for none).  INTEROP-SPEC T19 writes the docs version of this
 * sentence; keep the two in step.
 */
export function oneViewerLine(tools: readonly string[]): string {
  if (!tools.length) return '';
  return `${listText([...tools])} ${tools.length === 1 ? 'is' : 'are'} also in this robot code. View each camera in one tool at a time: two viewers of one camera can freeze each other's picture.`;
}

// ------------------------------------------------------------------------------------------------ detections

/**
 * The det/id KineticAdapters writes for a cluster (a group of tags measured as one), not a tag: its NO_DETECTION_ID.
 * Undocumented in the library (reported); the Detections card labels it "Cluster".
 */
export const CLUSTER_DET_ID = -1;

/** The det/ leaves the Detections card reads, in column order. */
export const DET_ROW_LEAVES = ['id', 'x', 'y', 'z', 'yaw', 'pitch', 'roll', 'margin'] as const;

/** The det/ arrays' topic names for a vision name. */
export function detRowTopics(name: string): string[] {
  return DET_ROW_LEAVES.map((k) => `${name}/det/${k}`);
}

/** One detection row: position (the publisher's length unit, inches by default), angles in degrees, margin, and range. */
export interface DetectionRow {
  id: number;
  /** det/id is CLUSTER_DET_ID. */
  cluster: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  /** Decision margin (NaN when not sent). */
  margin: number;
  /** Straight-line distance from the lens: the length of (x, y, z), the same in every axis convention. */
  range: number;
}

const arrayAt = (values: Readonly<Record<string, unknown>>, topic: string): readonly unknown[] | null => {
  const v = values[topic];
  return Array.isArray(v) ? v : null;
};
const numAt = (a: readonly unknown[] | null, i: number): number => (a && finite(a[i]) ? a[i] : NaN);

/**
 * This loop's detection rows from the parallel det/ arrays: the shortest of id, x, y, and z decides how many, and an
 * entry whose id or position is not a number is skipped.  Missing angle or margin arrays read NaN.
 */
export function readDetectionRows(values: Readonly<Record<string, unknown>>, name: string): DetectionRow[] {
  const [id, x, y, z, yaw, pitch, roll, margin] = detRowTopics(name).map((t) => arrayAt(values, t));
  if (!id || !x || !y || !z) return [];
  const n = Math.min(id.length, x.length, y.length, z.length);
  const out: DetectionRow[] = [];
  for (let i = 0; i < n; i++) {
    const r = { id: numAt(id, i), x: numAt(x, i), y: numAt(y, i), z: numAt(z, i) };
    if (![r.id, r.x, r.y, r.z].every(Number.isFinite)) continue;
    out.push({
      ...r,
      cluster: r.id === CLUSTER_DET_ID,
      yaw: numAt(yaw, i),
      pitch: numAt(pitch, i),
      roll: numAt(roll, i),
      margin: numAt(margin, i),
      range: Math.hypot(r.x, r.y, r.z),
    });
  }
  return out;
}

/** The vision names that publish det/ arrays ("<name>/det/id"), sorted case-insensitively. */
export function detectionSources(topicNames: Iterable<string>): string[] {
  const seen = new Map<string, string>();
  for (const t of topicNames) {
    const m = /^(.+)\/det\/id$/.exec(t);
    if (m && !seen.has(m[1].toLowerCase())) seen.set(m[1].toLowerCase(), m[1]);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

// ------------------------------------------------------------------------------------------------ health hints

/** YUY2 (uncompressed) above this many pixels may not fit a shared USB hub's bandwidth (about 640 x 360). */
export const USB_LARGE_PX = 640 * 360;
/** MJPEG below this many pixels gains little over YUY2 (about 432 x 240). */
export const USB_SMALL_PX = 432 * 240;

export type HintId = 'yuy2Large' | 'mjpegSmall' | 'lowFps' | 'motionBlur';

export interface HealthHint {
  id: HintId;
  text: string;
}

/**
 * The USB hints for a webcam image of `w` x `h` pixels: above about 640 x 360, YUY2 may not fit a shared hub; below
 * about 432 x 240, MJPEG buys little.  Hints only (the format the camera uses is not known here); none for a size that
 * is not two positive numbers, or between the two edges.
 */
export function usbHints(w: unknown, h: unknown): HealthHint[] {
  if (!finite(w) || !finite(h) || w <= 0 || h <= 0) return [];
  const size = `${Math.round(w)} x ${Math.round(h)}`;
  const px = w * h;
  if (px > USB_LARGE_PX) {
    return [
      {
        id: 'yuy2Large',
        text: `At ${size}, a YUY2 (uncompressed) stream may need more USB bandwidth than a shared hub has. If frames drop, try MJPEG or a smaller size.`,
      },
    ];
  }
  if (px < USB_SMALL_PX) {
    return [{ id: 'mjpegSmall', text: `At ${size}, YUY2 fits the USB link easily. MJPEG adds decoding work for little gain at this size.` }];
  }
  return [];
}

/** Below this frame rate the Health card suggests checking the exposure (frames per second). */
export const LOW_FPS = 20;

/**
 * The exposure and gain hints: a low frame rate (under LOW_FPS, when known) may come from auto exposure in a dim room,
 * and the motion blur hint always applies to a moving robot.
 */
export function exposureHints(fps: unknown): HealthHint[] {
  const out: HealthHint[] = [];
  if (finite(fps) && fps > 0 && fps < LOW_FPS) {
    out.push({
      id: 'lowFps',
      text: `Under ${LOW_FPS} fps: auto exposure in a dim room can lengthen every frame. Set a short manual exposure and raise the gain.`,
    });
  }
  out.push({
    id: 'motionBlur',
    text: 'A short exposure (a few milliseconds) keeps tags sharp while the robot moves. Raise the gain to keep them bright, as long as the image stays clean.',
  });
  return out;
}
