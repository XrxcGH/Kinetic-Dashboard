// Camera overlays: AprilTag outlines and ids from "<name>/det/*", color-blob
// boxes from "<name>/box/*", the crosshair, and an optional region of interest (ROI), drawn over a camera picture.  The
// Camera widget (widgets/special/useCameraOverlay.ts) reads the topics and draws the shapes this file builds, both on screen
// (an SVG layer) and into its PNG snapshot (a 2D canvas), so the two always match.
//
// Scale: the robot reports detections in its camera's image pixels ("<name>/imageW" and "imageH"); the drawn picture
// can be any size and aspect, so one uniform scale (contain) plus the letterbox offsets maps them (`fitImage`).  Without
// imageW and imageH the stream's own size stands in (the stream bridge keeps the camera's aspect).
//
// Tag outlines: KineticVision publishes no tag corners (no corner leaves), so each detection's
// pose is projected with the shared camera model (field/cameraModel.ts, `projectTagCorners` with the camera at the
// origin), at the tag size of the matching field/tagLayouts.ts entry.  Without a known size, or without the three
// angles, a center mark and the id are drawn instead.
//
// Detection pose frame (the det/ arrays; read from KineticVision.java, AprilTagAdapter.java, and the sim's SimCamera):
// - position in inches.  The simulator (SimCamera) publishes the FTC SDK `ftcPose` axes: x right, y forward (out of the
//   lens), z up.  KineticAdapters.aprilTags publishes the SDK `rawPose` translation instead: x right, y down, z forward.
//   KineticVision itself only says "the camera frame you chose".  Both have x to the right; `detectionFrame` tells them
//   apart from the numbers alone: a tag inside the picture is always farther forward than it is above or below the
//   lens (|vertical| < forward * tan(vfov / 2), and any vertical FOV below 90 degrees makes that factor less than 1),
//   so the forward axis is the larger positive one of y and z.
// - yaw, pitch, and roll in degrees, in SimCamera's convention: all 0 when the tag faces the lens squarely and stands
//   upright; the tag's outward normal is (sin yaw cos pitch, -cos yaw cos pitch, sin pitch) in (right, forward, up), so
//   yaw is positive when the tag turns to face the camera's right and pitch is positive when its face tilts up; roll
//   turns the tag's right edge toward the camera's up.  The adapters pass the SDK's `ftcPose` angles, whose pitch the
//   SDK defines as positive when the face twists down: the opposite sign (not yet checked on a robot).  A
//   wrong pitch sign only changes the outline's perspective a little; the center and the id stay right.
//
// Stale data (`overlayFreshness`): the det/ and box/ arrays cannot be cleared (the library keeps their last values),
// so the tags and boxes are hidden while the camera's visionValid topic is false, and once the camera's data is
// OVERLAY_STALE_MS (1 s, like the Field widget's vision ghost) old: its captureAgeMs (0 when it has none) plus the time
// since the newest of captureAgeMs and the arrays last arrived.  Without a robot clock the age is unknown and the
// overlay shows.
//
// Pure helpers (no DOM, no store) are exported for the tests; the components at the end only draw what they are given.
// Layer rule: field < components, so the vision name resolution that needs widgets/special/visionTopics.ts stays in
// the widget.
import type { ReactNode } from 'react';
import { findTopicByRole, type TopicInfo } from '@shared/protocol';
import { intrinsicsFromFov, projectPoint, projectTagCorners, txTyToPixel, type CameraModel, type PixelPoint, type TagPose, type Vec3 } from '../field/cameraModel.ts';
import { findTag, tagLayout, TAG_LAYOUT_IDS } from '../field/tagLayouts.ts';
import { TARGET_SEEN_NAMES } from '../robot/roles.ts';
import { drawable, fixed } from '../lib/num.ts';

const DEG = Math.PI / 180;

/** Tags and boxes hide once the camera's data is this old (ms): the Field widget's vision ghost uses the same 1 s. */
export const OVERLAY_STALE_MS = 1000;

// ------------------------------------------------------------------------------------------------ scale

/** Where a camera image lands in a drawn picture: one uniform scale and the letterbox offsets (drawn pixels). */
export interface ImageFit {
  scale: number;
  ox: number;
  oy: number;
}

/**
 * The uniform (contain) fit of an `imageW` x `imageH` camera image into a `drawW` x `drawH` picture: the whole image
 * shows, centered, with bars on two sides when the aspects differ.  Null when a size is not a positive number.
 */
export function fitImage(imageW: number, imageH: number, drawW: number, drawH: number): ImageFit | null {
  if (!(imageW > 0) || !(imageH > 0) || !(drawW > 0) || !(drawH > 0)) return null;
  if (![imageW, imageH, drawW, drawH].every(Number.isFinite)) return null;
  const scale = Math.min(drawW / imageW, drawH / imageH);
  return { scale, ox: (drawW - imageW * scale) / 2, oy: (drawH - imageH * scale) / 2 };
}

/** An image pixel in drawn pixels. */
export function toDrawn(fit: ImageFit, px: number, py: number): [number, number] {
  return [drawable(fit.ox + px * fit.scale), drawable(fit.oy + py * fit.scale)];
}

// ------------------------------------------------------------------------------------------------ detections

/** One "<name>/det/*" entry: the tag id, its position (inches), and its angles (degrees; NaN when not sent). */
export interface Detection {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

/** One "<name>/box/*" entry: center, width, and height in image pixels, and the angle in degrees (OpenCV RotatedRect). */
export interface Box {
  cx: number;
  cy: number;
  w: number;
  h: number;
  angleDeg: number;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numAt = (a: readonly unknown[] | null, i: number): number => (a && finite(a[i]) ? a[i] : NaN);
const arrayOf = (values: Readonly<Record<string, unknown>>, topic: string): readonly unknown[] | null => {
  const v = values[topic];
  return Array.isArray(v) ? v : null;
};

/**
 * The det/ arrays' topic names for a camera.  The widget watches `x` (with box/ `cx`) for arrival: positions change
 * with every measurement, while an unchanged id array is not sent again.
 */
export function detTopics(name: string): string[] {
  return ['id', 'x', 'y', 'z', 'yaw', 'pitch', 'roll'].map((k) => `${name}/det/${k}`);
}

/** The box/ arrays' topic names for a camera. */
export function boxTopics(name: string): string[] {
  return ['cx', 'cy', 'w', 'h', 'angle'].map((k) => `${name}/box/${k}`);
}

/**
 * This loop's detections from the parallel det/ arrays (the shortest of id, x, y, and z decides how many); entries
 * whose id or position is not a number are skipped.  Missing angle arrays read NaN.
 */
export function readDetections(values: Readonly<Record<string, unknown>>, name: string): Detection[] {
  const [id, x, y, z, yaw, pitch, roll] = detTopics(name).map((t) => arrayOf(values, t));
  if (!id || !x || !y || !z) return [];
  const n = Math.min(id.length, x.length, y.length, z.length);
  const out: Detection[] = [];
  for (let i = 0; i < n; i++) {
    const d: Detection = { id: numAt(id, i), x: numAt(x, i), y: numAt(y, i), z: numAt(z, i), yaw: numAt(yaw, i), pitch: numAt(pitch, i), roll: numAt(roll, i) };
    if (finite(d.id) && finite(d.x) && finite(d.y) && finite(d.z)) out.push(d);
  }
  return out;
}

/** This loop's boxes from the parallel box/ arrays; entries with a value that is not a number are skipped. */
export function readBoxes(values: Readonly<Record<string, unknown>>, name: string): Box[] {
  const [cx, cy, w, h, angle] = boxTopics(name).map((t) => arrayOf(values, t));
  if (!cx || !cy || !w || !h) return [];
  const n = Math.min(cx.length, cy.length, w.length, h.length);
  const out: Box[] = [];
  for (let i = 0; i < n; i++) {
    const a = numAt(angle, i);
    const b: Box = { cx: numAt(cx, i), cy: numAt(cy, i), w: numAt(w, i), h: numAt(h, i), angleDeg: Number.isFinite(a) ? a : 0 };
    if ([b.cx, b.cy, b.w, b.h].every(Number.isFinite)) out.push(b);
  }
  return out;
}

/**
 * The axes of a detection's position: `ftcPose` (x right, y forward, z up: the simulator) or `rawPose` (x right, y
 * down, z forward: KineticAdapters.aprilTags), by the larger positive of y and z (see the file header); null when
 * neither is in front of the lens.
 */
export type DetFrame = 'ftcPose' | 'rawPose';
export function detectionFrame(d: Pick<Detection, 'y' | 'z'>): DetFrame | null {
  if (d.y > 0 && d.y >= Math.abs(d.z)) return 'ftcPose';
  if (d.z > 0 && d.z > Math.abs(d.y)) return 'rawPose';
  return null;
}

/** A detection's position as (right, forward, up), inches; null when its frame cannot be told. */
function rightForwardUp(d: Detection): Vec3 | null {
  const f = detectionFrame(d);
  if (f === 'ftcPose') return [d.x, d.y, d.z];
  if (f === 'rawPose') return [d.x, d.z, -d.y];
  return null;
}

/** (right, forward, up) to the camera model's camera frame (forward, left, up). */
const toModel = (v: readonly number[]): Vec3 => [v[1], -v[0], v[2]];

/** A detection's center in the camera model's camera frame (x forward, y left, z up; inches), or null. */
export function detectionToCamera(d: Detection): Vec3 | null {
  const v = rightForwardUp(d);
  return v ? toModel(v) : null;
}

/**
 * A detection as a camera model TagPose (camera at the origin): its center, outward normal, and width axis, in the
 * camera frame (x forward, y left, z up).  Null when its frame cannot be told or an angle is missing.  The angles use
 * SimCamera's convention (file header); the roll is solved exactly, so the pose gives back the same yaw, pitch, and
 * roll by SimCamera's formulas.
 */
export function detectionTagPose(d: Detection): TagPose | null {
  const c = rightForwardUp(d);
  if (!c || !finite(d.yaw) || !finite(d.pitch) || !finite(d.roll)) return null;
  const yaw = d.yaw * DEG, pitch = d.pitch * DEG, roll = d.roll * DEG;
  // in (right, forward, up)
  const n: Vec3 = [Math.sin(yaw) * Math.cos(pitch), -Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)];
  const r0n = Math.hypot(n[0], n[1]);
  // r0: in the face plane and level with the camera (no up part); u0 = n x r0, the face's up at roll 0
  const r0: Vec3 = r0n > 1e-9 ? [-n[1] / r0n, n[0] / r0n, 0] : [1, 0, 0];
  const u0: Vec3 = [n[1] * r0[2] - n[2] * r0[1], n[2] * r0[0] - n[0] * r0[2], n[0] * r0[1] - n[1] * r0[0]];
  let r: Vec3;
  if (Math.abs(u0[2]) > 1e-6 && Math.abs(r0[0]) > 1e-6) {
    // r = a r0 + b u0 with (r . right, r . up) along (cos roll, sin roll): SimCamera's roll = atan2(r . up, r . right)
    const b = Math.sin(roll) / u0[2];
    const a = (Math.cos(roll) - b * u0[0]) / r0[0];
    const v: Vec3 = [a * r0[0] + b * u0[0], a * r0[1] + b * u0[1], a * r0[2] + b * u0[2]];
    const len = Math.hypot(v[0], v[1], v[2]);
    r = len > 1e-9 ? [v[0] / len, v[1] / len, v[2] / len] : r0;
  } else {
    // edge-on to the camera: turn r0 about the normal by the roll
    r = [r0[0] * Math.cos(roll) + u0[0] * Math.sin(roll), r0[1] * Math.cos(roll) + u0[1] * Math.sin(roll), r0[2] * Math.cos(roll) + u0[2] * Math.sin(roll)];
  }
  return { center: toModel(c), normal: toModel(n), widthAxis: toModel(r) };
}

/** A camera at the origin (camera frame = model frame) with these intrinsics. */
function originCamera(hfovDeg: number, vfovDeg: number, imageW: number, imageH: number): CameraModel {
  return {
    pose: { x: 0, y: 0, z: 0, yawRad: 0, pitchRad: 0, rollRad: 0 },
    intrinsics: intrinsicsFromFov(hfovDeg * DEG, vfovDeg * DEG, imageW, imageH),
  };
}

/** A detection's projected tag corners in image pixels (SDK corner order), or null (no pose, or a corner behind). */
export function tagOutline(camera: CameraModel, d: Detection, tagSizeIn: number): PixelPoint[] | null {
  if (!(tagSizeIn > 0)) return null;
  const pose = detectionTagPose(d);
  return pose ? projectTagCorners(camera, pose, tagSizeIn) : null;
}

/** A detection's projected center in image pixels, or null. */
export function tagCenter(camera: CameraModel, d: Detection): PixelPoint | null {
  const c = detectionToCamera(d);
  return c ? projectPoint(camera, c) : null;
}

/** The four corners of a rotated box in image pixels (OpenCV RotatedRect.points: width along the angle, y down). */
export function boxCorners(b: Box): PixelPoint[] {
  const a = b.angleDeg * DEG;
  const wx = (Math.cos(a) * b.w) / 2, wy = (Math.sin(a) * b.w) / 2;
  const hx = (-Math.sin(a) * b.h) / 2, hy = (Math.cos(a) * b.h) / 2;
  return [
    { px: b.cx - wx - hx, py: b.cy - wy - hy },
    { px: b.cx + wx - hx, py: b.cy + wy - hy },
    { px: b.cx + wx + hx, py: b.cy + wy + hy },
    { px: b.cx - wx + hx, py: b.cy - wy + hy },
  ];
}

// ------------------------------------------------------------------------------------------------ tag sizes

/** The layout the Camera widget reads tag sizes from: '' means the layout of the season in use (lib/season.ts seasonTagLayoutId). */
export function resolveTagLayoutId(setting: string | undefined, ofSeason: string | undefined): string | undefined {
  return (setting ?? '').trim() || ofSeason;
}

/** The tag layouts Kinetic ships, for the widget settings: id and name. */
export function tagLayoutChoices(): { id: string; name: string }[] {
  return TAG_LAYOUT_IDS.map((id) => ({ id, name: tagLayout(id)?.name ?? id }));
}

/** A tag's black-square size (inches) in a layout, or undefined when the layout or the tag is unknown. */
export function tagSizeIn(layoutId: string | undefined, id: number): number | undefined {
  const layout = tagLayout(layoutId);
  const size = layout ? findTag(layout, id)?.size : undefined;
  return size != null && size > 0 ? size : undefined;
}

// ------------------------------------------------------------------------------------------------ sources and freshness

/** The vision names that publish det/ or box/ arrays (sorted, case-insensitive). */
export function overlaySources(topicNames: Iterable<string>): string[] {
  const seen = new Map<string, string>();
  for (const t of topicNames) {
    const m = /^(.+)\/(?:det\/id|box\/cx)$/.exec(t);
    if (m && !seen.has(m[1].toLowerCase())) seen.set(m[1].toLowerCase(), m[1]);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

const sameName = (a: string | undefined, b: string | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The vision name whose overlays a picture draws automatically: the one named like the shown camera; else the tx
 * marker's camera (`txGroup`); else the first that belongs to no robot camera (vision code on an unnamed webcam, such
 * as color blobs).  A known camera's detections draw only on that camera, as the tx/ty marker does: the Limelight's
 * only on the Limelight.  Without a robot camera (a robot port or a custom URL) the marker's camera, else the first.
 */
export function autoOverlaySource(sources: readonly string[], cameraName: string | undefined, robotCameras: readonly string[], txGroup?: string): string | undefined {
  if (!sources.length) return undefined;
  const named = sources.find((s) => sameName(s, cameraName));
  if (named) return named;
  const marker = sources.find((s) => sameName(s, txGroup));
  if (!cameraName) return marker ?? sources[0];
  const owned = (s: string) => /^limelight$/i.test(s.trim()) || robotCameras.some((n) => sameName(n, s));
  if (marker && !owned(marker)) return marker;
  return sources.find((s) => !owned(s));
}

/** The topics the freshness rule reads for a camera: visionValid and captureAgeMs (by role in its group, else the default leaves). */
export function freshnessTopics(topics: Readonly<Record<string, TopicInfo>>, name: string): { valid: string; captureAge: string } {
  return {
    valid: findTopicByRole(topics as Record<string, TopicInfo>, 'visionValid', name) ?? TARGET_SEEN_NAMES.map((n) => `${name}/${n}`).find((n) => topics[n]) ?? `${name}/valid`,
    captureAge: findTopicByRole(topics as Record<string, TopicInfo>, 'visionCaptureAge', name) ?? `${name}/captureAgeMs`,
  };
}

export interface Freshness {
  show: boolean;
  /** Why it is hidden: the camera sees no target, or its data is old. */
  reason?: 'noTarget' | 'old';
  /** The data's age (ms) when known. */
  ageMs?: number;
}

/**
 * The stale rule (file header): hidden while `valid` is false (or 0); otherwise hidden once captureAgeMs (0 when it
 * is not a number) plus the time since the newest arrival in `arrivals` (robot clock, ms) reaches OVERLAY_STALE_MS.
 * `now` is the robot clock (robotNowMs); 0 or no arrival means the age is unknown, and the overlay shows.
 */
export function overlayFreshness(valid: unknown, captureAgeMs: unknown, arrivals: readonly (number | undefined)[], now: number): Freshness {
  if (valid === false || valid === 0) return { show: false, reason: 'noTarget' };
  const last = arrivals.reduce<number | undefined>((m, t) => (finite(t) && (m == null || t > m) ? t : m), undefined);
  if (!(now > 0) || last == null) return { show: true };
  const ageMs = (finite(captureAgeMs) ? Math.max(0, captureAgeMs) : 0) + Math.max(0, now - last);
  return ageMs >= OVERLAY_STALE_MS ? { show: false, reason: 'old', ageMs } : { show: true, ageMs };
}

// ------------------------------------------------------------------------------------------------ shapes

export type Pt = [number, number];

/** What an overlay draws, in drawn pixels (the picture's own coordinates, origin top-left, y down). */
export type OverlayShape =
  | { kind: 'crosshair'; cx: number; cy: number; w: number; h: number }
  /** A tag: its outline (null: a center mark only) and its center.  Its id is a `label` shape. */
  | { kind: 'tag'; id: number; pts: Pt[] | null; cx: number; cy: number }
  | { kind: 'box'; pts: Pt[] }
  /** The region of interest; `label` is empty when no corner had room clear of the marker's readout. */
  | { kind: 'roi'; x: number; y: number; w: number; h: number; label: string; lx: number; ly: number }
  /** Tag ids: one tag's id, or the ids of tags too close together to label one by one ("34, 35, 36"). */
  | { kind: 'label'; text: string; lx: number; ly: number };

export interface OverlayToggles {
  crosshair: boolean;
  tags: boolean;
  boxes: boolean;
  roi: boolean;
}

/** A region of interest in percent of the camera image: left, top, width, and height (0 to 100). */
export interface RoiPct {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OverlayInput {
  /** The drawn picture's size (pixels). */
  drawW: number;
  drawH: number;
  /** The camera image size the detections are in ("<name>/imageW" and "imageH"); missing: the stream's size. */
  imageW?: number;
  imageH?: number;
  /** The stream's own picture size. */
  streamW: number;
  streamH: number;
  /** The widget's field of view (degrees), for the projection. */
  hfovDeg: number;
  vfovDeg: number;
  toggles: OverlayToggles;
  detections: readonly Detection[];
  boxes: readonly Box[];
  /** The stale rule's answer for the tags and boxes (the crosshair and the ROI always follow their toggles). */
  fresh: boolean;
  /** A tag's size in inches by id, or undefined (a center mark is drawn then). */
  tagSize: (id: number) => number | undefined;
  roi?: RoiPct;
  /** The tx/ty marker on the picture (when it is shown): the ROI label and tag ids keep clear of its ring and readout. */
  marker?: { txDeg: number; tyDeg: number } | null;
  /** One character's advance of the 12 px monospaced label face (to keep labels inside the picture). */
  charW?: number;
}

const LABEL_PAD = 4;
const LABEL_ASCENT = 11;
const LABEL_LINE = 14;
/** Space kept between a label and another label, the marker, or the picture's edge (pixels). */
const LABEL_GAP = 2;

/** A rectangle: left, top, right, bottom. */
type Rect = [number, number, number, number];
const hits = (a: Rect, b: Rect) => a[0] < b[2] + LABEL_GAP && b[0] < a[2] + LABEL_GAP && a[1] < b[3] + LABEL_GAP && b[1] < a[3] + LABEL_GAP;

/** The box a label's text covers, from its left edge and baseline (the halo stroke included). */
function labelRect(text: string, lx: number, ly: number, charW: number): Rect {
  return [lx, ly - LABEL_ASCENT - 1, lx + text.length * charW + 4, ly + (LABEL_LINE - LABEL_ASCENT)];
}

// Not lib/num clamp: when the box is too small for the label (hi < lo), this keeps it at `lo` (the top or left edge),
// where clamp would answer `hi`.
const clampNum = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/**
 * The tx/ty marker's readout, for the Camera widget's TargetMarker, the snapshot, and the tag ids (they keep clear of
 * it).  It always stays inside the picture: beside the marker (right, else left) when it fits there, otherwise above or
 * below it, on one line or, in a narrow picture, two (tx over ty).  Returns the marker position (the `linear`
 * mapping), the lines, the block's left edge, the first baseline, its width, and its height.
 */
export function markerReadout(txDeg: number, tyDeg: number, hfovDeg: number, vfovDeg: number, drawW: number, drawH: number, charW: number) {
  const p = markerPoint(txDeg, tyDeg, hfovDeg, vfovDeg, drawW, drawH);
  if (!p) return null;
  const { px: x, py: y } = p;
  const parts = [`tx ${fixed(txDeg, 1)}°`, `ty ${fixed(tyDeg, 1)}°`];
  const textW = (s: string) => charW * [...s].length + 4; // + the 3.5 px halo stroke
  const pad = 4;
  const lines = textW(parts.join(' ')) <= drawW - 2 * pad ? [parts.join(' ')] : parts;
  const w = Math.max(...lines.map(textW));
  const blockH = lines.length * LABEL_LINE;
  const left = pad, right = drawW - pad, top = pad, bottom = drawH - pad;
  let lx: number;
  let by: number;
  if (x + 15 + w <= right || x - 15 - w >= left) {
    lx = x + 15 + w <= right ? x + 15 : x - 15 - w;
    by = clampNum(y - 12, top + 11, bottom - blockH + 11);
  } else {
    lx = clampNum(x - w / 2, left, Math.max(left, right - w));
    // Above the marker's ring when there is room, else under it.
    by = y - 14 - blockH >= top ? y - 14 - blockH + 11 : y + 14 + 11;
  }
  // A target past the edge of the camera's view puts the marker outside the picture: the readout still stays in it.
  lx = clampNum(lx, left, right - w);
  by = clampNum(by, top + 11, bottom - blockH + 11);
  return { x, y, lines, lx, by, w, blockH };
}

const clampPct = (v: number) => (Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0);

interface TagItem {
  ids: number[];
  box: Rect;
}

/**
 * Places tag id labels so no two overlap and none covers the marker's readout or ring: each tag's id centered above it,
 * else below, right, or left; when any tag cannot be labeled that way, tags closer than a label's height are grouped and
 * labeled together ("34, 35, 36, 37"), and a label with no free place is left out (the screen-reader summary still
 * lists every id).
 */
function placeTagLabels(items: readonly TagItem[], reserved: readonly Rect[], drawW: number, drawH: number, charW: number): OverlayShape[] {
  const tryPlace = (list: readonly TagItem[], strict: boolean, steps: readonly number[]): { shapes: OverlayShape[]; ok: boolean } => {
    const taken: Rect[] = [...reserved];
    const shapes: OverlayShape[] = [];
    let ok = true;
    for (const it of list) {
      const text = [...it.ids].sort((a, b) => a - b).join(', ');
      const w = text.length * charW + 4;
      const [x0, y0, x1, y1] = it.box;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      // above, below, right, and left of the tag, then the same a step or two farther out (past the marker's ring)
      const candidates: [number, number][] = [];
      for (const step of steps) {
        const d = 5 + step * (LABEL_LINE + 2);
        candidates.push(
          [cx - w / 2, y0 - d],
          [cx - w / 2, y1 + d + LABEL_ASCENT],
          [x1 + d, cy + LABEL_ASCENT / 2 - 1],
          [x0 - d - w, cy + LABEL_ASCENT / 2 - 1],
        );
      }
      let placed: [number, number] | null = null;
      for (const [lx0, ly0] of candidates) {
        const lx = clampNum(lx0, LABEL_PAD, drawW - LABEL_PAD - w);
        const ly = clampNum(ly0, LABEL_PAD + LABEL_ASCENT + 1, drawH - LABEL_PAD - (LABEL_LINE - LABEL_ASCENT));
        const r = labelRect(text, lx, ly, charW);
        if (r[2] > drawW - LABEL_PAD + 0.5 || r[1] < 0) continue;
        if (taken.some((t) => hits(r, t))) continue;
        placed = [lx, ly];
        taken.push(r);
        break;
      }
      if (placed) shapes.push({ kind: 'label', text, lx: placed[0], ly: placed[1] });
      else {
        ok = false;
        if (strict) break;
      }
    }
    return { shapes, ok };
  };
  // one label per tag only right next to its tag, so each id is plainly its tag's
  const single = tryPlace(items, true, [0]);
  if (single.ok) return single.shapes;
  // group tags whose boxes (grown by a label's height) touch, single-link
  const near = (a: Rect, b: Rect) => {
    const g = LABEL_LINE + 4;
    return a[0] < b[2] + g && b[0] < a[2] + g && a[1] < b[3] + g && b[1] < a[3] + g;
  };
  const groups: TagItem[] = [];
  for (const it of items) {
    const joined = groups.filter((g) => near(g.box, it.box));
    const merged: TagItem = {
      ids: [...it.ids, ...joined.flatMap((g) => g.ids)],
      box: joined.reduce<Rect>((b, g) => [Math.min(b[0], g.box[0]), Math.min(b[1], g.box[1]), Math.max(b[2], g.box[2]), Math.max(b[3], g.box[3])], it.box),
    };
    for (const g of joined) groups.splice(groups.indexOf(g), 1);
    groups.push(merged);
  }
  return tryPlace(groups, false, [0, 1, 2]).shapes;
}

/** The tag shapes (outlines or center marks) and the boxes their id labels keep beside. */
function tagShapes(input: OverlayInput, fit: ImageFit, imgW: number, imgH: number): { shapes: OverlayShape[]; items: TagItem[] } {
  const shapes: OverlayShape[] = [];
  const items: TagItem[] = [];
  if (!input.detections.length) return { shapes, items };
  const camera = originCamera(input.hfovDeg, input.vfovDeg, imgW, imgH);
  for (const d of input.detections) {
    const c = tagCenter(camera, d);
    if (!c) continue;
    // a detection with no id (the adapters send -1 for an SDK cluster) has no one tag size: a center mark
    const size = d.id >= 0 ? input.tagSize(d.id) : undefined;
    const corners = size ? tagOutline(camera, d, size) : null;
    const [cx, cy] = toDrawn(fit, c.px, c.py);
    const pts = corners ? corners.map((p) => toDrawn(fit, p.px, p.py)) : null;
    shapes.push({ kind: 'tag', id: d.id, pts, cx, cy });
    if (d.id < 0) continue; // and no id label
    const xs = pts ? pts.map((p) => p[0]) : [cx - 6, cx + 6];
    const ys = pts ? pts.map((p) => p[1]) : [cy - 6, cy + 6];
    items.push({ ids: [Math.round(d.id)], box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
  }
  return { shapes, items };
}

/**
 * Where the ROI's label goes: inside one of the region's corners (top left first), else just outside one, the first
 * place inside the picture that is clear of the reserved boxes (the marker's readout and ring) and, when one is, of the
 * tags too.  Null: no clear place, so the region is drawn without its label (its long dashes still tell it apart).
 */
function placeRoiLabel(text: string, box: Rect, reserved: readonly Rect[], tagBoxes: readonly Rect[], drawW: number, drawH: number, charW: number): Pt | null {
  const [ax, ay, bx, by] = box;
  const w = text.length * charW + 4;
  const inTop = ay + 4 + LABEL_ASCENT, inBottom = by - 4 - (LABEL_LINE - LABEL_ASCENT);
  const outTop = ay - 4 - (LABEL_LINE - LABEL_ASCENT), outBottom = by + 4 + LABEL_ASCENT + 1;
  const left = ax + 4, right = bx - 4 - w;
  const candidates: Pt[] = [
    [left, inTop],
    [right, inTop],
    [left, inBottom],
    [right, inBottom],
    [left, outTop],
    [right, outTop],
    [left, outBottom],
    [right, outBottom],
  ];
  const fits = (avoid: readonly Rect[]): Pt | null => {
    for (const [lx0, ly0] of candidates) {
      const lx = clampNum(lx0, LABEL_PAD, drawW - LABEL_PAD - w);
      const ly = clampNum(ly0, LABEL_PAD + LABEL_ASCENT + 1, drawH - LABEL_PAD - (LABEL_LINE - LABEL_ASCENT));
      const r = labelRect(text, lx, ly, charW);
      if (!avoid.some((t) => hits(r, t))) return [lx, ly];
    }
    return null;
  };
  return fits([...reserved, ...tagBoxes]) ?? fits(reserved);
}

/**
 * Every shape a picture's overlay draws: the crosshair, the ROI, the boxes, the tags, and the tag ids, in that order
 * (later on top).  A toggle that is off draws nothing; tags and boxes also need `fresh`.
 */
export function buildOverlay(input: OverlayInput): OverlayShape[] {
  const { drawW, drawH, toggles } = input;
  if (!(drawW > 0) || !(drawH > 0)) return [];
  const out: OverlayShape[] = [];
  const charW = input.charW ?? 7.3;
  const reserved: Rect[] = [];
  if (toggles.crosshair) out.push({ kind: 'crosshair', cx: drawW / 2, cy: drawH / 2, w: drawW, h: drawH });
  const imgW = input.imageW && input.imageW > 0 ? input.imageW : input.streamW;
  const imgH = input.imageH && input.imageH > 0 ? input.imageH : input.streamH;
  const fit = fitImage(imgW, imgH, drawW, drawH);
  if (!fit) return out;
  // The tx/ty marker's readout and ring are drawn where the widget's TargetMarker puts them: every label keeps clear.
  if (input.marker) {
    const m = markerReadout(input.marker.txDeg, input.marker.tyDeg, input.hfovDeg, input.vfovDeg, drawW, drawH, charW);
    if (m) {
      reserved.push([m.lx, m.by - LABEL_ASCENT - 1, m.lx + m.w, m.by - LABEL_ASCENT - 1 + m.blockH + 2]);
      reserved.push([m.x - 12, m.y - 12, m.x + 12, m.y + 12]);
    }
  }
  const tags = toggles.tags && input.fresh ? tagShapes(input, fit, imgW, imgH) : null;
  if (toggles.roi && input.roi) {
    const r = input.roi;
    const x0 = clampPct(r.x), y0 = clampPct(r.y);
    const x1 = clampPct(r.x + r.w), y1 = clampPct(r.y + r.h);
    if (x1 > x0 && y1 > y0) {
      const [ax, ay] = toDrawn(fit, (x0 / 100) * imgW, (y0 / 100) * imgH);
      const [bx, by] = toDrawn(fit, (x1 / 100) * imgW, (y1 / 100) * imgH);
      const placed = placeRoiLabel('ROI', [ax, ay, bx, by], reserved, tags?.items.map((t) => t.box) ?? [], drawW, drawH, charW);
      out.push({ kind: 'roi', x: ax, y: ay, w: bx - ax, h: by - ay, label: placed ? 'ROI' : '', lx: placed?.[0] ?? ax, ly: placed?.[1] ?? ay });
      if (placed) reserved.push(labelRect('ROI', placed[0], placed[1], charW));
    }
  }
  if (!input.fresh) return out;
  if (toggles.boxes) {
    for (const b of input.boxes) {
      if (!(b.w > 0) || !(b.h > 0)) continue;
      out.push({ kind: 'box', pts: boxCorners(b).map((p) => toDrawn(fit, p.px, p.py)) });
    }
  }
  if (tags) {
    out.push(...tags.shapes);
    out.push(...placeTagLabels(tags.items, reserved, drawW, drawH, charW));
  }
  return out;
}

/** The overlay in words, for screen readers: "Tags 20 and 24, 1 color box, region of interest". */
export function overlaySummary(shapes: readonly OverlayShape[]): string {
  const ids = shapes.flatMap((s) => (s.kind === 'tag' && s.id >= 0 ? [String(Math.round(s.id))] : []));
  const noId = shapes.filter((s) => s.kind === 'tag' && s.id < 0).length;
  const boxes = shapes.filter((s) => s.kind === 'box').length;
  const parts: string[] = [];
  if (ids.length) parts.push(`${ids.length === 1 ? 'Tag' : 'Tags'} ${listText(ids)}`);
  if (noId) parts.push(`${noId} ${noId === 1 ? 'detection' : 'detections'} with no id`);
  if (boxes) parts.push(`${boxes} color ${boxes === 1 ? 'box' : 'boxes'}`);
  if (shapes.some((s) => s.kind === 'roi')) parts.push('region of interest');
  return parts.join(', ');
}

function listText(items: readonly string[]): string {
  if (items.length <= 2) return items.join(' and ');
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/** The tx/ty marker's position in a picture, with the `linear` mapping (TargetMarker.tsx says why). */
export function markerPoint(txDeg: number, tyDeg: number, hfovDeg: number, vfovDeg: number, drawW: number, drawH: number): PixelPoint | null {
  const p = txTyToPixel(originCamera(hfovDeg, vfovDeg, drawW, drawH), txDeg, tyDeg, 'linear');
  return p && { ...p, px: drawable(p.px), py: drawable(p.py) };
}

// ------------------------------------------------------------------------------------------------ drawing

const ptsAttr = (pts: readonly Pt[]) => pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');

/**
 * The overlay's SVG marks (inside the Camera widget's `svg.sp-cam-overlay`, whose viewBox is the drawn picture).  Each
 * mark is drawn twice, a wide halo under a thin line, so it reads on any picture; colors are theme tokens (camera.css).
 * Shapes tell the kinds apart without color: tags are solid outlines with their id, boxes are dashed, and the ROI is a
 * long-dashed rectangle labeled "ROI".
 */
export function CameraOverlayMarks({ shapes }: { shapes: readonly OverlayShape[] }) {
  const marks: ReactNode[] = [];
  shapes.forEach((s, i) => {
    if (s.kind === 'crosshair') {
      marks.push(
        <g key={i}>
          <g className="halo" strokeWidth={3}>
            <line x1={s.cx} y1={0} x2={s.cx} y2={s.h} />
            <line x1={0} y1={s.cy} x2={s.w} y2={s.cy} />
            <circle cx={s.cx} cy={s.cy} r={10} />
          </g>
          <g className="cross" strokeWidth={1.25}>
            <line x1={s.cx} y1={0} x2={s.cx} y2={s.h} strokeDasharray="5 5" />
            <line x1={0} y1={s.cy} x2={s.w} y2={s.cy} strokeDasharray="5 5" />
            <circle cx={s.cx} cy={s.cy} r={10} />
          </g>
        </g>,
      );
    } else if (s.kind === 'roi') {
      marks.push(
        <g key={i} className="sp-cam-roi">
          <rect className="halo" x={s.x} y={s.y} width={s.w} height={s.h} strokeWidth={3.5} />
          <rect className="mark" x={s.x} y={s.y} width={s.w} height={s.h} strokeWidth={1.5} strokeDasharray="10 6" />
          {s.label && (
            <text x={s.lx + 2} y={s.ly}>
              {s.label}
            </text>
          )}
        </g>,
      );
    } else if (s.kind === 'box') {
      const p = ptsAttr(s.pts);
      marks.push(
        <g key={i} className="sp-cam-box">
          <polygon className="halo" points={p} strokeWidth={4} />
          <polygon className="mark" points={p} strokeWidth={2} strokeDasharray="6 4" />
        </g>,
      );
    } else if (s.kind === 'label') {
      marks.push(
        <text key={i} className="sp-cam-tag-id" x={s.lx + 2} y={s.ly}>
          {s.text}
        </text>,
      );
    } else {
      marks.push(
        <g key={i} className="sp-cam-tag">
          {s.pts ? (
            <>
              <polygon className="halo" points={ptsAttr(s.pts)} strokeWidth={4.5} />
              <polygon className="mark" points={ptsAttr(s.pts)} strokeWidth={2} />
            </>
          ) : (
            <>
              <path className="halo" d={centerMark(s.cx, s.cy)} strokeWidth={4.5} />
              <path className="mark" d={centerMark(s.cx, s.cy)} strokeWidth={2} />
            </>
          )}
        </g>,
      );
    }
  });
  return <>{marks}</>;
}

/** A tag's center mark: a 12 px diamond with a dot-sized cross, so it is not mistaken for the crosshair's ring. */
function centerMark(x: number, y: number): string {
  return `M${x} ${y - 6}L${x + 6} ${y}L${x} ${y + 6}L${x - 6} ${y}Z M${x - 2} ${y}H${x + 2} M${x} ${y - 2}V${y + 2}`;
}

/** The theme colors a snapshot draws with (read from the widget's computed style). */
export interface OverlayPalette {
  text: string;
  halo: string;
  tag: string;
  box: string;
  roi: string;
  target: string;
  font: string;
}

/** The snapshot's palette from an element inside the widget (theme tokens, each with the CSS file's fallback). */
export function overlayPalette(el: Element): OverlayPalette {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  return {
    text: v('--text', '#f5f1fb'),
    halo: v('--bg-2', '#110c1a'),
    tag: v('--accent', '#b79ce0'),
    box: v('--warn', '#ffb81c'),
    roi: v('--text', '#f5f1fb'),
    target: v('--go', '#7cc69a'),
    font: v('--font-mono', 'monospace'),
  };
}

/** The tx/ty marker as the snapshot draws it: its readout laid out by `markerReadout` (the on-screen TargetMarker's rules). */
export type SnapshotMarker = NonNullable<ReturnType<typeof markerReadout>>;

/** Draws the overlay shapes (and the tx/ty marker, when shown) into a snapshot canvas the size of the picture. */
export function drawOverlayOnCanvas(ctx: CanvasRenderingContext2D, shapes: readonly OverlayShape[], pal: OverlayPalette, marker?: SnapshotMarker | null) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const stroke = (color: string, width: number, dash: number[], alpha = 1) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.globalAlpha = alpha;
    ctx.stroke();
    ctx.globalAlpha = 1;
  };
  const poly = (pts: readonly Pt[]) => {
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
  };
  const label = (text: string, x: number, y: number) => {
    ctx.font = `600 12px ${pal.font}`;
    ctx.lineJoin = 'round';
    ctx.setLineDash([]);
    ctx.strokeStyle = pal.halo;
    ctx.lineWidth = 3.5;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = pal.text;
    ctx.fillText(text, x, y);
  };
  ctx.save();
  for (const s of shapes) {
    if (s.kind === 'crosshair') {
      const path = () => {
        ctx.beginPath();
        ctx.moveTo(s.cx, 0);
        ctx.lineTo(s.cx, s.h);
        ctx.moveTo(0, s.cy);
        ctx.lineTo(s.w, s.cy);
        ctx.moveTo(s.cx + 10, s.cy);
        ctx.arc(s.cx, s.cy, 10, 0, Math.PI * 2);
      };
      path();
      stroke(pal.halo, 3, [], 0.7);
      path();
      stroke(pal.text, 1.25, [5, 5], 0.9);
    } else if (s.kind === 'roi') {
      ctx.beginPath();
      ctx.rect(s.x, s.y, s.w, s.h);
      stroke(pal.halo, 3.5, [], 0.7);
      stroke(pal.roi, 1.5, [10, 6]);
      if (s.label) label(s.label, s.lx + 2, s.ly);
    } else if (s.kind === 'label') {
      label(s.text, s.lx + 2, s.ly);
    } else if (s.kind === 'box') {
      poly(s.pts);
      stroke(pal.halo, 4, [], 0.7);
      stroke(pal.box, 2, [6, 4]);
    } else {
      if (s.pts) poly(s.pts);
      else {
        ctx.beginPath();
        ctx.moveTo(s.cx, s.cy - 6);
        ctx.lineTo(s.cx + 6, s.cy);
        ctx.lineTo(s.cx, s.cy + 6);
        ctx.lineTo(s.cx - 6, s.cy);
        ctx.closePath();
        ctx.moveTo(s.cx - 2, s.cy);
        ctx.lineTo(s.cx + 2, s.cy);
        ctx.moveTo(s.cx, s.cy - 2);
        ctx.lineTo(s.cx, s.cy + 2);
      }
      stroke(pal.halo, 4.5, [], 0.7);
      stroke(pal.tag, 2, []);
    }
  }
  if (marker) {
    const cx = W / 2, cy = H / 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(marker.x, marker.y);
    stroke(pal.halo, 4, [], 0.7);
    stroke(pal.target, 1.75, [4, 4]);
    ctx.beginPath();
    ctx.arc(marker.x, marker.y, 10, 0, Math.PI * 2);
    stroke(pal.halo, 5.5, [], 0.7);
    stroke(pal.target, 2.75, []);
    marker.lines.forEach((line, i) => label(line, marker.lx + 2, marker.by + i * LABEL_LINE));
  }
  ctx.restore();
}
