// Pure color math shared by the renderer (lib/appearance.ts, the team color), the main process (shared/titlebar.ts, the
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
