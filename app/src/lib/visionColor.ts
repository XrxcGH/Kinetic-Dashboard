// Pure color math of the Vision page's color tuner (VISION-TOOLS-SPEC V23; item 7c plan S30): RGB to HSV on OpenCV's
// 8-bit scale (hue 0 to 180, saturation and value 0 to 255), RGB to YCrCb (OpenCV's formula), min and max bounds from
// picked pixels with a margin (red's hue wraps at 0/180, so its picks give two ranges), a mask from an image and the
// bounds (inside a region of interest), opening and closing with a 3 x 3 square, and the region-of-interest conversions
// (an OpenCV Rect: x, y, width, and height in image pixels; or a unity-center double[4]: left, top, right, and bottom
// from -1 to 1 with y up) to and from image pixels.
// No React and no DOM: node-tested by tests/vision/visionColor.test.mjs (type stripping; no imports).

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
