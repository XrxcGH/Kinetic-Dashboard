// Pure color math shared by the renderer (lib/themeEngine.ts, the theme colors), the main process (shared/titlebar.ts, the
// title bar overlay colors), and node tests.  No DOM, no React, and no imports, so `node --test` can load it.
// WCAG 2 relative luminance and contrast ratio.

export type Rgb = [number, number, number];
const HEX = /^#?([0-9a-f]{6})$/i;

export const WHITE: Rgb = [255, 255, 255];
export const BLACK: Rgb = [0, 0, 0];

/** "#rrggbb" (the # is optional, surrounding spaces are ignored) to [r, g, b], or null for anything else. */
export function parseHex(hex: string | undefined | null): Rgb | null {
  const m = HEX.exec((hex ?? '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** [r, g, b] (rounded and clamped to 0..255) to lowercase "#rrggbb". */
export function toHex([r, g, b]: Rgb): string {
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Linear mix: t = 0 gives `a`, t = 1 gives `b`. */
export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** WCAG relative luminance (0 = black, 1 = white). */
export function luminance([r, g, b]: Rgb): number {
  const f = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** WCAG contrast ratio, 1..21. */
export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Moves `color` toward `toward` in small steps until it has at least `ratio` contrast against `against`. */
export function untilContrast(color: Rgb, against: Rgb, toward: Rgb, ratio = 4.5): Rgb {
  return untilAll(color, toward, (c) => contrast(c, against) >= ratio);
}

/** Moves `color` toward `toward` in small steps until `ok` holds (or `toward` is reached). */
export function untilAll(color: Rgb, toward: Rgb, ok: (c: Rgb) => boolean): Rgb {
  for (let i = 0; i <= 40; i++) {
    const c = mix(color, toward, i / 40);
    if (ok(c)) return c;
  }
  return toward;
}

/** `c` at opacity `a` composited over the opaque `bg`. */
export function over(c: Rgb, a: number, bg: Rgb): Rgb {
  return mix(bg, c, a);
}

// ------------------------------------------------------------------------------------------------ OKLab / OKLCH
// The theme engine (src/lib/themeEngine.ts) keeps each token's lightness and moves only its hue and chroma, in OKLCH
// (Björn Ottosson's OKLab, https://bottosson.github.io/posts/oklab/).  Every color token of brand.css round-trips
// (hex -> OKLCH -> rounded hex) with no channel error (tests/themeEngine.test.mjs).

/** OKLCH: L 0..1, C >= 0, H in degrees 0..360. */
export type Oklch = [L: number, C: number, H: number];

const toLinear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};
const toGamma = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** sRGB (0..255) to OKLab [L, a, b]. */
function toOklab([r, g, b]: Rgb): [number, number, number] {
  const R = toLinear(r);
  const G = toLinear(g);
  const B = toLinear(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** sRGB (0..255) to OKLCH. */
export function toOklch(c: Rgb): Oklch {
  const [L, a, b] = toOklab(c);
  let H = (Math.atan2(b, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return [L, Math.hypot(a, b), H];
}

/** OKLCH to linear sRGB (0..1, unclamped). */
function oklchToLinear([L, C, H]: Oklch): [number, number, number] {
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (c: Oklch) => oklchToLinear(c).every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/**
 * OKLCH to sRGB (floats 0..255).  L is clamped to 0..1; a color outside the sRGB gamut keeps its L and H and has its
 * chroma reduced (binary search, 16 steps), then the channels are clipped.
 */
export function fromOklch([L0, C0, H]: Oklch): Rgb {
  const L = Math.max(0, Math.min(1, L0));
  let C = Math.max(0, C0);
  if (!inGamut([L, C, H])) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut([L, mid, H])) lo = mid;
      else hi = mid;
    }
    C = lo;
  }
  const [r, g, b] = oklchToLinear([L, C, H]);
  return [toGamma(Math.max(0, Math.min(1, r))), toGamma(Math.max(0, Math.min(1, g))), toGamma(Math.max(0, Math.min(1, b)))];
}

/** Euclidean distance in OKLab (Delta E OK): about 0.02 is a just-visible step, 0.06 "looks alike". */
export function oklabDistance(a: Rgb, b: Rgb): number {
  const x = toOklab(a);
  const y = toOklab(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
