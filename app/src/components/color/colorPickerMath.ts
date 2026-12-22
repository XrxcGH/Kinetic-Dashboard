// The color picker's math (THEME-SPEC 3.7).  Pure: no React, no DOM, no imports, so node tests load it directly.
//
// The picker works in HSV with integer steps: hue 0..359 degrees, saturation and brightness (value) 0..100 percent.
// The hex is always computed from those integers, so a commit after only arrow keys is deterministic.  A hex that comes
// from outside (the saved setting, the HEX box, the eyedropper) is kept exactly as given; its HSV is only used to place
// the handles, so the nearest integer HSV is picked (hexToHsv) and the hue and saturation are kept through gray and
// black (hue retention, THEME-SPEC 3.5).

export interface Hsv {
  /** Hue, integer degrees 0..359. */
  h: number;
  /** Saturation, integer percent 0..100. */
  s: number;
  /** Brightness (HSV value), integer percent 0..100. */
  v: number;
}

export type Rgb = [r: number, g: number, b: number];

export const HUE_MAX = 359;
export const SV_MAX = 100;

const clamp = (n: number, lo: number, hi: number) => (n < lo ? lo : n > hi ? hi : n);
const clampInt = (n: number, lo: number, hi: number) => clamp(Math.round(Number.isFinite(n) ? n : lo), lo, hi);

/** Normalizes any HSV to the picker's integer ranges (clamped, never wrapped). */
export function clampHsv(c: Hsv): Hsv {
  return { h: clampInt(c.h, 0, HUE_MAX), s: clampInt(c.s, 0, SV_MAX), v: clampInt(c.v, 0, SV_MAX) };
}

/**
 * The HEX box's parser: trims, then an optional '#', then exactly 3 or 6 hex digits (any case).  Three digits expand
 * ('abc' -> '#aabbcc').  Returns lowercase '#rrggbb', or null for anything else.
 */
export function parseHexInput(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim());
  if (!m) return null;
  let d = m[1].toLowerCase();
  if (d.length === 3) d = d[0] + d[0] + d[1] + d[1] + d[2] + d[2];
  return `#${d}`;
}

/** A strict '#rrggbb' (the stored form) to channels 0..255, or null. */
export function hexToRgb(hex: string): Rgb | null {
  const m = /^#([0-9a-f]{6})$/i.exec(typeof hex === 'string' ? hex.trim() : '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Channels (rounded and clamped to 0..255) to lowercase '#rrggbb'. */
export function rgbToHex(c: Rgb): string {
  return `#${c.map((x) => clampInt(x, 0, 255).toString(16).padStart(2, '0')).join('')}`;
}

/** HSV (the picker's integer ranges; clamped) to integer sRGB channels 0..255. */
export function hsvToRgb(c: Hsv): Rgb {
  const { h, s, v } = clampHsv(c);
  const sat = s / 100;
  const val = v / 100;
  const k = (n: number) => (n + h / 60) % 6;
  const f = (n: number) => val - val * sat * Math.max(0, Math.min(k(n), 4 - k(n), 1));
  return [Math.round(f(5) * 255), Math.round(f(3) * 255), Math.round(f(1) * 255)];
}

/** sRGB channels 0..255 to HSV rounded to the picker's integer ranges (hue 0 for grays). */
export function rgbToHsv(c: Rgb): Hsv {
  const [r, g, b] = c.map((x) => clamp(Number.isFinite(x) ? x : 0, 0, 255) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  // A hue that rounds to 360 is red again (0), not past the strip's end.
  return { h: Math.round(h) % 360, s: Math.round(s * 100), v: Math.round(max * 100) };
}

/** HSV to lowercase '#rrggbb'. */
export function hsvToHex(c: Hsv): string {
  return rgbToHex(hsvToRgb(c));
}

function rgbError(a: Rgb, b: Rgb): number {
  const d0 = Math.abs(a[0] - b[0]);
  const d1 = Math.abs(a[1] - b[1]);
  const d2 = Math.abs(a[2] - b[2]);
  // The largest channel error first, the total second (one number, so ties are resolved the same way every time).
  return Math.max(d0, d1, d2) * 1024 + d0 + d1 + d2;
}

/**
 * A hex to the integer HSV that reproduces it most closely (the rounded HSV, then the best of its 26 neighbors).
 * With `prev`, keeps the previous hue when the color has no hue (saturation or brightness 0) and the previous
 * saturation when it is black, so dragging through gray or black does not snap the hue strip to red.  Neither change
 * alters the hex: every hue of a gray, and every hue and saturation of black, give the same color.
 * Returns null for anything but a strict '#rrggbb'.
 */
export function hexToHsv(hex: string, prev?: Hsv): Hsv | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const base = rgbToHsv(rgb);
  let best = base;
  let bestErr = rgbError(hsvToRgb(base), rgb);
  if (bestErr > 0) {
    for (let dh = -1; dh <= 1; dh++) {
      for (let ds = -1; ds <= 1; ds++) {
        for (let dv = -1; dv <= 1; dv++) {
          if (!dh && !ds && !dv) continue;
          const cand: Hsv = { h: (base.h + dh + 360) % 360, s: clamp(base.s + ds, 0, SV_MAX), v: clamp(base.v + dv, 0, SV_MAX) };
          const err = rgbError(hsvToRgb(cand), rgb);
          if (err < bestErr) {
            best = cand;
            bestErr = err;
          }
        }
      }
    }
  }
  let { h, s, v } = best;
  // Re-check on the chosen color: a gray or black stays the same color whatever the hue (and, for black, saturation).
  if (v === 0 || s === 0 || (rgb[0] === rgb[1] && rgb[1] === rgb[2])) {
    if (rgb[0] === rgb[1] && rgb[1] === rgb[2]) s = 0;
    if (prev) h = clampInt(prev.h, 0, HUE_MAX);
    if (v === 0 && prev) s = clampInt(prev.s, 0, SV_MAX);
  }
  return { h, s, v };
}

/** Keys the square handles (THEME-SPEC 3.3).  Returns the new HSV (clamped, never wrapped), or null for other keys. */
export function stepSv(c: Hsv, key: string, shift = false): Hsv | null {
  const cur = clampHsv(c);
  const n = shift ? 10 : 1;
  let { s, v } = cur;
  switch (key) {
    case 'ArrowLeft':
      s -= n;
      break;
    case 'ArrowRight':
      s += n;
      break;
    case 'ArrowUp':
      v += n;
      break;
    case 'ArrowDown':
      v -= n;
      break;
    case 'PageUp':
      v += 10;
      break;
    case 'PageDown':
      v -= 10;
      break;
    case 'Home':
      s = 0;
      break;
    case 'End':
      s = SV_MAX;
      break;
    default:
      return null;
  }
  return { h: cur.h, s: clamp(s, 0, SV_MAX), v: clamp(v, 0, SV_MAX) };
}

/** Keys the hue strip handles (THEME-SPEC 3.3).  Returns the new hue 0..359 (clamped, never wrapped), or null. */
export function stepHue(h: number, key: string, shift = false): number | null {
  const cur = clampInt(h, 0, HUE_MAX);
  const n = shift ? 10 : 1;
  let next: number;
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      next = cur - n;
      break;
    case 'ArrowRight':
    case 'ArrowUp':
      next = cur + n;
      break;
    case 'PageUp':
      next = cur + 10;
      break;
    case 'PageDown':
      next = cur - 10;
      break;
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = HUE_MAX;
      break;
    default:
      return null;
  }
  return clamp(next, 0, HUE_MAX);
}

/**
 * A point in the square (CSS px from its top-left corner; w and h its size) to saturation (left to right) and
 * brightness (bottom to top), integers 0..100, clamped when the point is outside the square.
 */
export function pointToSv(x: number, y: number, w: number, h: number): { s: number; v: number } {
  const fx = w > 0 && Number.isFinite(x) ? x / w : 0;
  const fy = h > 0 && Number.isFinite(y) ? y / h : 1;
  return { s: clampInt(fx * 100, 0, SV_MAX), v: clampInt((1 - fy) * 100, 0, SV_MAX) };
}

/** A point on the hue strip (CSS px from its left edge; w its width) to an integer hue 0..359, clamped. */
export function pointToHue(x: number, w: number): number {
  const f = w > 0 && Number.isFinite(x) ? x / w : 0;
  return clampInt(f * 360, 0, HUE_MAX);
}

/** Where a handle sits, as fractions 0..1 of the square (left, top) and the strip (left). */
export function svToPoint(s: number, v: number): { x: number; y: number } {
  return { x: clamp(s, 0, SV_MAX) / 100, y: 1 - clamp(v, 0, SV_MAX) / 100 };
}
export function hueToPoint(h: number): number {
  return clamp(h, 0, 360) / 360;
}

/** A plain hue name for screen readers (THEME-SPEC 3.5 boundaries; half-open ranges). */
export function hueName(h: number): string {
  const d = ((Math.round(Number.isFinite(h) ? h : 0) % 360) + 360) % 360;
  if (d < 15) return 'red';
  if (d < 45) return 'orange';
  if (d < 70) return 'yellow';
  if (d < 165) return 'green';
  if (d < 195) return 'teal';
  if (d < 255) return 'blue';
  if (d < 290) return 'violet';
  if (d < 330) return 'purple';
  if (d < 355) return 'pink';
  return 'red';
}

/** The square's aria-valuetext: "Saturation 60 percent, brightness 40 percent". */
export function svValueText(s: number, v: number): string {
  return `Saturation ${clampInt(s, 0, SV_MAX)} percent, brightness ${clampInt(v, 0, SV_MAX)} percent`;
}

/** The strip's aria-valuetext: "Hue 280 degrees, purple" ("Hue 1 degree, red"). */
export function hueValueText(h: number): string {
  const d = clampInt(h, 0, HUE_MAX);
  return `Hue ${d} ${d === 1 ? 'degree' : 'degrees'}, ${hueName(d)}`;
}

/** The CSS color of the square's right edge: the pure hue at full saturation and brightness. */
export function hueCss(h: number): string {
  return `hsl(${clampInt(h, 0, HUE_MAX)} 100% 50%)`;
}

/**
 * A contrast ratio as the preview chips show it: two decimals, truncated (never rounded up), so a pair that fails
 * 4.5:1 can never read "4.50:1".
 */
export function ratioText(ratio: number): string {
  const r = Number.isFinite(ratio) && ratio > 0 ? Math.floor(ratio * 100 + 1e-9) / 100 : 0;
  return `${r.toFixed(2)}:1`;
}

/** One preview chip (SwatchPreview). */
export interface SwatchItem {
  mode: 'Dark' | 'Light';
  /** What the pair is, in sentence case after the mode: "title bar" -> "Dark title bar". */
  label: string;
  bg: string;
  fg: string;
  ratio: number;
  /** The ratio the pair must meet: 4.5 for text, 3 for graphics. */
  min: number;
}

/** One pair as the theme engine's previewSwatches() returns it (structural, so the picker never imports the engine). */
export interface SwatchPair {
  bg: string;
  fg: string;
  ratio: number;
}

/** Which pairs of a previewSwatches() result to show, and what to call them. */
export interface SwatchPart<K extends string = string> {
  key: K;
  label: string;
  /** Default 4.5 (every previewSwatches pair is text). */
  min?: number;
}

/**
 * previewSwatches(input) (THEME-SPEC 2.5) to SwatchPreview items: every dark chip, then every light chip, in the order
 * of `parts`.  A part missing from a mode is skipped.
 *   swatchItems(previewSwatches(t), [{ key: 'head', label: 'title bar' }, { key: 'strip', label: 'tab strip' }])
 */
export function swatchItems<K extends string>(
  swatches: Partial<Record<'dark' | 'light', Partial<Record<K, SwatchPair>>>>,
  parts: readonly SwatchPart<K>[],
): SwatchItem[] {
  const out: SwatchItem[] = [];
  for (const [mode, name] of [['dark', 'Dark'], ['light', 'Light']] as const) {
    const set = swatches[mode];
    if (!set) continue;
    for (const p of parts) {
      const pair = set[p.key];
      if (!pair) continue;
      out.push({ mode: name, label: p.label, bg: pair.bg, fg: pair.fg, ratio: pair.ratio, min: p.min ?? 4.5 });
    }
  }
  return out;
}
