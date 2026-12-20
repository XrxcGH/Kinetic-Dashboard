// Pure color math of the Vision page's color tuner (VISION-TOOLS-SPEC V23; item 7c plan S30): RGB to HSV on OpenCV's
// 8-bit scale (hue 0 to 180, saturation and value 0 to 255), RGB to YCrCb (OpenCV's formula), min and max bounds from
// picked pixels with a margin (red's hue wraps at 0/180, so its picks give two ranges), a mask from an image and the
// bounds (inside a region of interest), opening and closing with a 3 x 3 square, and the region-of-interest conversions
// (an OpenCV Rect: x, y, width, and height in image pixels; or a unity-center double[4]: left, top, right, and bottom
// from -1 to 1 with y up) to and from image pixels.  The recorded-frame runs (V27; item 11 plan S31) add the blob stats
// the SDK's ColorBlobLocatorProcessor reports (outer contours, contour area, density, box-fit aspect, and circularity)
// and one run of a frame: threshold, then opening and closing, then the blobs.
// No React and no DOM: node-tested by tests/vision/visionColor.test.mjs and tests/vision/frameRuns.test.mjs (type
// stripping; no imports).

export type ColorSpace = 'HSV' | 'YCrCb';
/** Three channels: hue, saturation, and value (HSV) or Y, Cr, and Cb (YCrCb), each on OpenCV's 8-bit scale. */
export type Triple = [number, number, number];
/** One inRange band: each channel passes when lower <= value <= upper (both ends included, as OpenCV). */
export interface ColorRange {
  lower: Triple;
  upper: Triple;
}
/** A rectangle in image pixels, top-left origin (x right, y down). */
export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** Pixels in RGBA order, 4 bytes each (a canvas ImageData has this shape). */
export interface RgbaImage {
  data: ArrayLike<number>;
  width: number;
  height: number;
}
/** How a region-of-interest tunable stores its rectangle. */
export type RoiKind = 'rect' | 'unity';

/** The largest hue OpenCV's 8-bit HSV uses (hue is degrees / 2, so 0 to 179; 180 is the same as 0). */
export const HUE_MAX = 180;
export const CHANNEL_MAX = 255;
/** The channel names of each color space, in the order the robot's arrays keep them. */
export const CHANNELS: Record<ColorSpace, readonly [string, string, string]> = {
  HSV: ['Hue', 'Saturation', 'Value'],
  YCrCb: ['Y', 'Cr', 'Cb'],
};
/** The highest value of each channel. */
export function channelMax(space: ColorSpace, channel: number): number {
  return space === 'HSV' && channel === 0 ? HUE_MAX : CHANNEL_MAX;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

// ------------------------------------------------------------------------------------------------ conversions

/**
 * RGB (0 to 255) to HSV as OpenCV's COLOR_RGB2HSV does on 8-bit images: value = max, saturation = 255 * (max - min) /
 * max (0 for black), hue = degrees / 2 (0 to 179; gray has hue 0).
 */
export function rgbToHsv(r: number, g: number, b: number): Triple {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const s = max === 0 ? 0 : (255 * d) / max;
  let h = 0;
  if (d > 0) {
    if (max === r) h = (60 * (g - b)) / d;
    else if (max === g) h = 120 + (60 * (b - r)) / d;
    else h = 240 + (60 * (r - g)) / d;
    if (h < 0) h += 360;
  }
  let hh = Math.round(h / 2);
  if (hh >= HUE_MAX) hh -= HUE_MAX;
  return [hh, Math.round(s), max];
}

/** RGB (0 to 255) to YCrCb as OpenCV's COLOR_RGB2YCrCb does on 8-bit images (delta 128 for Cr and Cb). */
export function rgbToYCrCb(r: number, g: number, b: number): Triple {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cr = (r - y) * 0.713 + 128;
  const cb = (b - y) * 0.564 + 128;
  return [clamp(Math.round(y), 0, 255), clamp(Math.round(cr), 0, 255), clamp(Math.round(cb), 0, 255)];
}

/** RGB to the color space's three channels. */
export function convert(space: ColorSpace, r: number, g: number, b: number): Triple {
  return space === 'HSV' ? rgbToHsv(r, g, b) : rgbToYCrCb(r, g, b);
}

// ------------------------------------------------------------------------------------------------ bounds from picks

/** The default margin of each channel around the picked colors. */
export const DEFAULT_MARGIN: Record<ColorSpace, Triple> = { HSV: [5, 40, 40], YCrCb: [30, 12, 12] };

/**
 * The smallest arc of the hue circle (0 to 180) holding every hue: its start and end, and whether it crosses 0/180
 * (start > end then).  Found by leaving out the largest gap between neighboring hues.
 */
export function hueArc(hues: readonly number[]): { start: number; end: number; wraps: boolean } {
  const h = [...hues].map((x) => ((x % HUE_MAX) + HUE_MAX) % HUE_MAX).sort((a, b) => a - b);
  if (!h.length) return { start: 0, end: 0, wraps: false };
  // the gap from the last hue around to the first (through 180/0) leaves the plain range [first, last]
  let gap = h[0] + HUE_MAX - h[h.length - 1];
  let at = -1;
  for (let i = 0; i + 1 < h.length; i++) {
    const g = h[i + 1] - h[i];
    if (g > gap) {
      gap = g;
      at = i;
    }
  }
  if (at < 0) return { start: h[0], end: h[h.length - 1], wraps: false };
  return { start: h[at + 1], end: h[at], wraps: true };
}

/**
 * The bounds that pass every picked color, widened by `margin` on each side and kept inside each channel's scale.
 * In HSV, picks whose hues straddle 0/180 (red), or a margin that crosses it, give two ranges: the high hues up to 180
 * and the low hues from 0, with the same saturation and value.  No picks give no ranges.
 */
export function boundsFromPicks(picks: readonly Triple[], space: ColorSpace, margin: Triple = DEFAULT_MARGIN[space]): ColorRange[] {
  if (!picks.length) return [];
  const lo: Triple = [0, 0, 0];
  const hi: Triple = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const vals = picks.map((p) => p[c]);
    lo[c] = clamp(Math.min(...vals) - margin[c], 0, channelMax(space, c));
    hi[c] = clamp(Math.max(...vals) + margin[c], 0, channelMax(space, c));
  }
  if (space !== 'HSV') return [{ lower: lo, upper: hi }];
  const sv = (h0: number, h1: number): ColorRange => ({ lower: [h0, lo[1], lo[2]], upper: [h1, hi[1], hi[2]] });
  const arc = hueArc(picks.map((p) => p[0]));
  const start = arc.start - margin[0];
  const end = arc.end + margin[0];
  if (!arc.wraps) {
    if (end - start >= HUE_MAX) return [sv(0, HUE_MAX)];
    if (start >= 0 && end <= HUE_MAX) return [sv(start, end)];
    // the margin crossed 0/180: the high hues up to 180, then the low hues from 0
    if (start < 0) return [sv(start + HUE_MAX, HUE_MAX), sv(0, end)];
    return [sv(start, HUE_MAX), sv(0, end - HUE_MAX)];
  }
  // the picks straddle 0/180: `start` is the lowest of the high hues, `end` the highest of the low hues
  if (start <= end) return [sv(0, HUE_MAX)];
  return [sv(Math.min(start, HUE_MAX), HUE_MAX), sv(0, Math.max(end, 0))];
}

/** true when the color (in the range's space) passes the range: every channel inside its bounds, both ends included. */
export function inRange(v: Triple, r: ColorRange): boolean {
  return v[0] >= r.lower[0] && v[0] <= r.upper[0] && v[1] >= r.lower[1] && v[1] <= r.upper[1] && v[2] >= r.lower[2] && v[2] <= r.upper[2];
}

/** The RGB colors of the (2 * radius + 1)-square patch around (x, y), inside the image. */
export function pickPatch(img: RgbaImage, x: number, y: number, radius = 1): Triple[] {
  const out: Triple[] = [];
  const cx = Math.round(x);
  const cy = Math.round(y);
  for (let yy = cy - radius; yy <= cy + radius; yy++) {
    if (yy < 0 || yy >= img.height) continue;
    for (let xx = cx - radius; xx <= cx + radius; xx++) {
      if (xx < 0 || xx >= img.width) continue;
      const i = (yy * img.width + xx) * 4;
      out.push([img.data[i], img.data[i + 1], img.data[i + 2]]);
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ mask

/**
 * The mask of the image: 1 where the pixel passes any range (in `space`) and lies inside `roi` (the whole image when
 * absent), 0 elsewhere.  One byte per pixel, row by row.
 */
export function maskFromImage(img: RgbaImage, space: ColorSpace, ranges: readonly ColorRange[], roi?: PixelRect | null): Uint8Array {
  const { width: w, height: h, data } = img;
  const mask = new Uint8Array(w * h);
  if (!ranges.length) return mask;
  const r = roi ? clampRect(roi, w, h) : { x: 0, y: 0, width: w, height: h };
  for (let y = r.y; y < r.y + r.height; y++) {
    for (let x = r.x; x < r.x + r.width; x++) {
      const p = y * w + x;
      const i = p * 4;
      const v = convert(space, data[i], data[i + 1], data[i + 2]);
      for (const range of ranges) {
        if (inRange(v, range)) {
          mask[p] = 1;
          break;
        }
      }
    }
  }
  return mask;
}

function morph(mask: Uint8Array, w: number, h: number, erode: boolean): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // neighbors outside the image are left out (OpenCV's default border never changes the result)
      let v = erode ? 1 : 0;
      for (let dy = -1; dy <= 1 && v === (erode ? 1 : 0); dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const m = mask[yy * w + xx];
          if (erode ? !m : m) {
            v = erode ? 0 : 1;
            break;
          }
        }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/** Erosion with a 3 x 3 square: a pixel stays 1 only when it and its 8 neighbors are 1. */
export function erode3(mask: Uint8Array, w: number, h: number): Uint8Array {
  return morph(mask, w, h, true);
}
/** Dilation with a 3 x 3 square: a pixel becomes 1 when it or any of its 8 neighbors is 1. */
export function dilate3(mask: Uint8Array, w: number, h: number): Uint8Array {
  return morph(mask, w, h, false);
}
/** Opening (erode, then dilate): removes specks smaller than 3 x 3. */
export function openMask(mask: Uint8Array, w: number, h: number): Uint8Array {
  return dilate3(erode3(mask, w, h), w, h);
}
/** Closing (dilate, then erode): fills holes and gaps smaller than 3 x 3. */
export function closeMask(mask: Uint8Array, w: number, h: number): Uint8Array {
  return erode3(dilate3(mask, w, h), w, h);
}

/** How many pixels of the mask are 1. */
export function maskCount(mask: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  return n;
}

// ------------------------------------------------------------------------------------------------ region of interest

/** The rectangle kept inside a w x h image, in whole pixels (width and height at least 0). */
export function clampRect(r: PixelRect, w: number, h: number): PixelRect {
  const x0 = clamp(Math.round(r.x), 0, w);
  const y0 = clamp(Math.round(r.y), 0, h);
  const x1 = clamp(Math.round(r.x + r.width), 0, w);
  const y1 = clamp(Math.round(r.y + r.height), 0, h);
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
}

/** The rectangle between two corners (any order), kept inside the image. */
export function rectFromCorners(x0: number, y0: number, x1: number, y1: number, w: number, h: number): PixelRect {
  return clampRect({ x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) }, w, h);
}

/** An OpenCV Rect's values (x, y, width, height) as image pixels, kept inside the image. */
export function rectToPixels(v: readonly number[], w: number, h: number): PixelRect {
  return clampRect({ x: v[0] ?? 0, y: v[1] ?? 0, width: v[2] ?? w, height: v[3] ?? h }, w, h);
}
/** Image pixels as an OpenCV Rect's values: x, y, width, and height, whole numbers. */
export function pixelsToRect(r: PixelRect): [number, number, number, number] {
  return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
}

const round3 = (v: number) => Math.round(v * 1000) / 1000 || 0;

/**
 * Unity-center values (left, top, right, bottom from -1 to 1, y up, as the FTC SDK's ImageRegion.asUnityCenterCoordinates)
 * as image pixels, kept inside the image.
 */
export function unityToPixels(v: readonly number[], w: number, h: number): PixelRect {
  const [l = -1, t = 1, r = 1, b = -1] = v;
  return rectFromCorners(((l + 1) / 2) * w, ((1 - t) / 2) * h, ((r + 1) / 2) * w, ((1 - b) / 2) * h, w, h);
}
/** Image pixels as unity-center values: left, top, right, and bottom from -1 to 1 with y up (top > bottom), 3 decimals. */
export function pixelsToUnity(r: PixelRect, w: number, h: number): [number, number, number, number] {
  const sx = (x: number) => round3(clamp((2 * x) / w - 1, -1, 1));
  const sy = (y: number) => round3(clamp(1 - (2 * y) / h, -1, 1));
  return [sx(r.x), sy(r.y), sx(r.x + r.width), sy(r.y + r.height)];
}

/** A region-of-interest tunable's values as image pixels. */
export function roiToPixels(kind: RoiKind, v: readonly number[], w: number, h: number): PixelRect {
  return kind === 'rect' ? rectToPixels(v, w, h) : unityToPixels(v, w, h);
}
/** Image pixels as a region-of-interest tunable's values. */
export function roiFromPixels(kind: RoiKind, r: PixelRect, w: number, h: number): number[] {
  return kind === 'rect' ? pixelsToRect(r) : pixelsToUnity(r, w, h);
}

/** The rectangle scaled by sx across and sy down (from one image size to another), unrounded. */
export function scaleRect(r: PixelRect, sx: number, sy: number): PixelRect {
  return { x: r.x * sx, y: r.y * sy, width: r.width * sx, height: r.height * sy };
}

/** A point on the shown picture (CSS pixels from its top-left, of a shown size) as image pixels, inside the image. */
export function shownToImage(px: number, py: number, shownW: number, shownH: number, w: number, h: number): { x: number; y: number } {
  const x = shownW > 0 ? (px / shownW) * w : 0;
  const y = shownH > 0 ? (py / shownH) * h : 0;
  return { x: clamp(Math.floor(x), 0, Math.max(0, w - 1)), y: clamp(Math.floor(y), 0, Math.max(0, h - 1)) };
}

// ------------------------------------------------------------------------------------------------ tunables

/** The parts of a tunable field the tuner reads (structurally the protocol's TunableField). */
export interface TunableLike {
  id: string;
  type: string;
  value: unknown;
  fixedLength?: number;
  readOnly?: boolean;
}

const NUMERIC_1D = /^(double|float|int|long|short|byte)\[\]$/;

/** The number of values a 1-D numeric array tunable holds (its fixed length, else its current length), or -1. */
export function arrayLength(f: TunableLike): number {
  if (!NUMERIC_1D.test(f.type)) return -1;
  if (typeof f.fixedLength === 'number' && f.fixedLength > 0) return f.fixedLength;
  return Array.isArray(f.value) ? f.value.length : -1;
}

/** Tunables a bound may use: writable 1-D numeric arrays of 3 values (a double[3]) or 4 (an OpenCV Scalar). */
export function boundCandidates<T extends TunableLike>(fields: readonly T[]): T[] {
  return fields.filter((f) => !f.readOnly && (arrayLength(f) === 3 || arrayLength(f) === 4));
}

/** Tunables a region of interest may use: writable 4-value arrays (an int[] is a Rect, a double[] is unity-center). */
export function roiCandidates<T extends TunableLike>(fields: readonly T[]): T[] {
  return fields.filter((f) => !f.readOnly && arrayLength(f) === 4);
}

/** How a region-of-interest tunable stores its rectangle: whole-number arrays are a Rect, others unity-center. */
export function roiKindOf(f: Pick<TunableLike, 'type'>): RoiKind {
  return /^(int|long|short|byte)\[\]$/.test(f.type) ? 'rect' : 'unity';
}

/** A tunable's first three values as a bound (missing or non-numeric values read as 0). */
export function boundFromValue(v: unknown): Triple {
  const a = Array.isArray(v) ? v : [];
  const n = (i: number) => (typeof a[i] === 'number' && Number.isFinite(a[i]) ? (a[i] as number) : 0);
  return [n(0), n(1), n(2)];
}

/**
 * The array to write for a bound: the three channels, then the field's other values unchanged (an OpenCV Scalar's
 * fourth), as long as the field holds (its fixed length, else its current length; at least 3).
 */
export function boundToValue(bound: Triple, f: TunableLike, whole = false): number[] {
  const len = Math.max(3, arrayLength(f));
  const cur = Array.isArray(f.value) ? f.value : [];
  const out: number[] = [];
  for (let i = 0; i < len; i++) {
    const v = i < 3 ? bound[i] : typeof cur[i] === 'number' ? (cur[i] as number) : 0;
    out.push(whole ? Math.round(v) : v);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ blobs (frame runs)
// The stats follow the SDK's ColorBlobLocatorProcessor (VISION-TOOLS-SPEC §4.6 "Recorded-frame runs"), which runs
// OpenCV's findContours (outer contours only) on the mask and reads each contour:
// - the contour is the blob's outer border, traced through pixel centers (pixel (x, y) is the point (x, y)), as
//   findContours gives it (Suzuki and Abe's border following, 8-connected blobs);
// - area is the contour's polygon area (OpenCV's contourArea), not the pixel count: a filled w x h rectangle has area
//   (w - 1)(h - 1), and holes inside a blob are not taken off; `pixels` is the pixel count;
// - density = area / the area of the contour's convex hull;
// - the box fit is the smallest rotated rectangle around the contour (OpenCV's minAreaRect), and aspect = its long side
//   / its short side (1 or more);
// - circularity = 4πA / P², with P the closed contour's length (OpenCV's arcLength).
// A blob inside a hole of another blob has no outer contour of its own in that mode, so it is left out.  Where the
// SDK would divide by zero (a single pixel or a one-pixel-wide line), density and circularity are 0, and aspect is 1 for
// a single pixel and Infinity for a line.

/** A point in image pixels: a pixel's center, so pixel (x, y) is the point (x, y). */
export interface ImagePoint {
  x: number;
  y: number;
}

/** A rotated rectangle (OpenCV's minAreaRect): its center, its long and short sides, and the long side's direction. */
export interface BoxFit {
  cx: number;
  cy: number;
  long: number;
  short: number;
  /** The direction of the long side in degrees, from +x toward +y (down the image), 0 up to 180. */
  angleDeg: number;
}

/** One blob of a mask and its stats. */
export interface Blob {
  /** The outer border through pixel centers, in tracing order (as findContours gives it). */
  contour: ImagePoint[];
  /** How many mask pixels the blob holds. */
  pixels: number;
  /** The contour's polygon area (the SDK's contour area). */
  area: number;
  /** The area of the contour's convex hull. */
  hullArea: number;
  /** The closed contour's length. */
  perimeter: number;
  /** area / hull area, 0 to 1. */
  density: number;
  /** The box fit's long side / short side. */
  aspect: number;
  /** 4πA / P², 0 to about 1 (a circle). */
  circularity: number;
  box: BoxFit;
  /** The smallest upright rectangle around the blob's pixels (OpenCV's boundingRect). */
  bounds: PixelRect;
}

/** The settings of one frame run: the threshold, the region of interest, and the morphology. */
export interface FrameRunSettings {
  space: ColorSpace;
  ranges: readonly ColorRange[];
  /** Only this part of the frame is run (the whole frame when absent), as the SDK crops to its region of interest. */
  roi?: PixelRect | null;
  /** Opening (erode, then dilate) with a 3 x 3 square, before closing. */
  open?: boolean;
  /** Closing (dilate, then erode) with a 3 x 3 square, after opening. */
  close?: boolean;
}

/** What one frame run gives: the mask (the whole frame, 0 outside the region), its pixel count, and the blobs. */
export interface FrameRun {
  mask: Uint8Array;
  maskPixels: number;
  blobs: Blob[];
}

// The 8 neighbor directions, counterclockwise as seen on the image (y down): east, northeast, north, and so on.
const DIR_X = [1, 1, 0, -1, -1, -1, 0, 1];
const DIR_Y = [0, -1, -1, -1, 0, 1, 1, 1];
const dirOf = (dx: number, dy: number): number => {
  for (let d = 0; d < 8; d++) if (DIR_X[d] === dx && DIR_Y[d] === dy) return d;
  return 0;
};

/** The outer border of the blob whose first pixel (top row, then leftmost) is (x0, y0): Suzuki and Abe's step 3. */
function traceOuter(mask: Uint8Array, w: number, h: number, x0: number, y0: number): ImagePoint[] {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] !== 0;
  // the first neighbor clockwise from the west (the pixel before this one in its row, always background)
  let first = -1;
  for (let k = 0; k < 8 && first < 0; k++) {
    const d = (4 - k + 8) % 8;
    if (on(x0 + DIR_X[d], y0 + DIR_Y[d])) first = d;
  }
  if (first < 0) return [{ x: x0, y: y0 }];
  const x1 = x0 + DIR_X[first];
  const y1 = y0 + DIR_Y[first];
  const out: ImagePoint[] = [];
  let px = x1;
  let py = y1;
  let cx = x0;
  let cy = y0;
  for (;;) {
    // the next border pixel: counterclockwise around the current one, starting just after the previous one
    const back = dirOf(px - cx, py - cy);
    let nx = px;
    let ny = py;
    for (let k = 1; k <= 8; k++) {
      const d = (back + k) % 8;
      if (on(cx + DIR_X[d], cy + DIR_Y[d])) {
        nx = cx + DIR_X[d];
        ny = cy + DIR_Y[d];
        break;
      }
    }
    out.push({ x: cx, y: cy });
    if (nx === x0 && ny === y0 && cx === x1 && cy === y1) break;
    px = cx;
    py = cy;
    cx = nx;
    cy = ny;
  }
  return out;
}

/** The polygon's area (the shoelace formula; the sign dropped). */
export function polygonArea(pts: readonly ImagePoint[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** The closed polygon's length (OpenCV's arcLength with closed = true). */
export function closedLength(pts: readonly ImagePoint[]): number {
  if (pts.length < 2) return 0;
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return s;
}

/** The convex hull (Andrew's monotone chain), counterclockwise with y up; collinear points dropped. */
export function convexHull(pts: readonly ImagePoint[]): ImagePoint[] {
  const p = [...new Map(pts.map((q) => [`${q.x},${q.y}`, q])).values()].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: ImagePoint, a: ImagePoint, b: ImagePoint) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: ImagePoint[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: ImagePoint[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

const angle180 = (dx: number, dy: number) => {
  const a = (((Math.atan2(dy, dx) * 180) / Math.PI) % 180 + 180) % 180;
  return a > 180 - 1e-9 ? 0 : a;
};

/** The smallest rotated rectangle around the points (rotating calipers over the hull's edges). */
export function minAreaBox(pts: readonly ImagePoint[]): BoxFit {
  const hull = convexHull(pts);
  if (!hull.length) return { cx: 0, cy: 0, long: 0, short: 0, angleDeg: 0 };
  if (hull.length === 1) return { cx: hull[0].x, cy: hull[0].y, long: 0, short: 0, angleDeg: 0 };
  let best: BoxFit | null = null;
  let bestArea = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len === 0) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    // the normal (-uy, ux); every hull point projected on both
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const q of hull) {
      const u = q.x * ux + q.y * uy;
      const v = -q.x * uy + q.y * ux;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    const du = u1 - u0;
    const dv = v1 - v0;
    const area = du * dv;
    if (area < bestArea - 1e-9) {
      bestArea = area;
      const um = (u0 + u1) / 2;
      const vm = (v0 + v1) / 2;
      best = {
        cx: um * ux - vm * uy,
        cy: um * uy + vm * ux,
        long: Math.max(du, dv),
        short: Math.min(du, dv),
        angleDeg: du >= dv ? angle180(ux, uy) : angle180(-uy, ux),
      };
    }
  }
  return best ?? { cx: hull[0].x, cy: hull[0].y, long: 0, short: 0, angleDeg: 0 };
}

/**
 * The blobs of a w x h mask (8-connected), largest contour area first, each with the stats the SDK reports.  A blob
 * inside a hole of another blob is left out (outer contours only).
 */
export function findBlobs(mask: Uint8Array, w: number, h: number): Blob[] {
  // an empty image (a region of interest with no width or height) has no blobs
  if (!(w > 0 && h > 0)) return [];
  const n = w * h;
  // background reachable from the image's edge (4-connected, the partner of 8-connected blobs); the rest are holes
  const outside = new Uint8Array(n);
  const stack: number[] = [];
  const seedOutside = (p: number) => {
    if (!mask[p] && !outside[p]) {
      outside[p] = 1;
      stack.push(p);
    }
  };
  for (let x = 0; x < w; x++) {
    seedOutside(x);
    seedOutside((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    seedOutside(y * w);
    seedOutside(y * w + w - 1);
  }
  while (stack.length) {
    const p = stack.pop() as number;
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) seedOutside(p - 1);
    if (x + 1 < w) seedOutside(p + 1);
    if (y > 0) seedOutside(p - w);
    if (y + 1 < h) seedOutside(p + w);
  }
  const label = new Int32Array(n);
  const blobs: Blob[] = [];
  let next = 0;
  for (let p0 = 0; p0 < n; p0++) {
    if (!mask[p0] || label[p0]) continue;
    // a new blob: p0 is its first pixel in raster order; label it, count it, and find its upright bounds
    next++;
    label[p0] = next;
    stack.push(p0);
    let pixels = 0;
    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    while (stack.length) {
      const p = stack.pop() as number;
      const x = p % w;
      const y = (p - x) / w;
      pixels++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let d = 0; d < 8; d++) {
        const xx = x + DIR_X[d];
        const yy = y + DIR_Y[d];
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const q = yy * w + xx;
        if (mask[q] && !label[q]) {
          label[q] = next;
          stack.push(q);
        }
      }
    }
    const x0 = p0 % w;
    const y0 = (p0 - x0) / w;
    // the pixel before the first one in its row is background: inside a hole means the blob sits inside another one
    if (x0 > 0 && !outside[p0 - 1]) continue;
    const contour = traceOuter(mask, w, h, x0, y0);
    const area = polygonArea(contour);
    const hullArea = polygonArea(convexHull(contour));
    const perimeter = closedLength(contour);
    const box = minAreaBox(contour);
    blobs.push({
      contour,
      pixels,
      area,
      hullArea,
      perimeter,
      density: hullArea > 0 ? area / hullArea : 0,
      aspect: box.short > 0 ? box.long / box.short : box.long > 0 ? Infinity : 1,
      circularity: perimeter > 0 ? (4 * Math.PI * area) / (perimeter * perimeter) : 0,
      box,
      bounds: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
    });
  }
  // largest contour area first (the SDK's default sort), then more pixels, then top to bottom and left to right
  return blobs.sort((a, b) => b.area - a.area || b.pixels - a.pixels || a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x);
}

/**
 * One run of a frame: the threshold inside the region of interest, opening and closing when asked, and the blobs.  As
 * the SDK crops to its region before the morphology, the morphology and the blobs see only the region: the region's
 * edge is the image's edge for them, and nothing spreads past it.
 */
export function runFrame(img: RgbaImage, settings: FrameRunSettings): FrameRun {
  const { width: w, height: h } = img;
  const r = settings.roi ? clampRect(settings.roi, w, h) : { x: 0, y: 0, width: w, height: h };
  const full = maskFromImage(img, settings.space, settings.ranges, r);
  let sub = new Uint8Array(r.width * r.height);
  for (let y = 0; y < r.height; y++) sub.set(full.subarray((r.y + y) * w + r.x, (r.y + y) * w + r.x + r.width), y * r.width);
  if (settings.open) sub = openMask(sub, r.width, r.height);
  if (settings.close) sub = closeMask(sub, r.width, r.height);
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < r.height; y++) mask.set(sub.subarray(y * r.width, (y + 1) * r.width), (r.y + y) * w + r.x);
  const blobs = findBlobs(sub, r.width, r.height);
  if (r.x || r.y) {
    for (const b of blobs) {
      b.contour = b.contour.map((q) => ({ x: q.x + r.x, y: q.y + r.y }));
      b.box = { ...b.box, cx: b.box.cx + r.x, cy: b.box.cy + r.y };
      b.bounds = { ...b.bounds, x: b.bounds.x + r.x, y: b.bounds.y + r.y };
    }
  }
  return { mask, maskPixels: maskCount(mask), blobs };
}
