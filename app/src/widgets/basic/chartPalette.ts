// The colors a canvas chart draws with, read from the CSS tokens once for every chart on screen.
import { SERIES_COLORS } from '../../lib/theme';

/** Resolved 'var(--x)' colors, shared by every chart; emptied whenever the palette is read again. */
const varCache = new Map<string, string>();

/** Canvas cannot read CSS variables: resolve 'var(--x)' colors (cached until the next palette read). */
export function resolveVar(c: string): string {
  let hit = varCache.get(c);
  if (hit !== undefined) return hit;
  const m = /^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)$/.exec(c.trim());
  hit = m ? rootStyle().getPropertyValue(m[1]).trim() || (m[2] ?? '').trim() : c;
  varCache.set(c, hit);
  return hit;
}

/** One computed style of <html> per palette read (getComputedStyle returns a live object; reads are what cost). */
let rootStyleObj: CSSStyleDeclaration | null = null;
function rootStyle(): CSSStyleDeclaration {
  return (rootStyleObj ??= getComputedStyle(document.documentElement));
}

/** A line's own color, else the palette color of its place in the list. */
export function resolveColor(c: string | undefined, i: number): string {
  return (c && resolveVar(c)) || SERIES_COLORS[i % SERIES_COLORS.length];
}

export interface Palette {
  stamp: string;
  text: string;
  textStrong: string;
  grid: string;
  border: string;
  borderStrong: string;
  plot: string;
  card: string;
  mono: string;
  shadow: string;
  radius: number;
}

function readPalette(): Palette {
  rootStyleObj = getComputedStyle(document.documentElement);
  varCache.clear();
  const cs = rootStyleObj;
  const v = (name: string) => cs.getPropertyValue(name).trim();
  const text = v('--muted') || 'gray';
  const plot = v('--bg-2') || 'transparent';
  const card = v('--panel-2') || plot;
  const radiusText = v('--radius-sm');
  const radius = radiusText ? parseFloat(radiusText) : 8;
  const border = v('--border');
  return {
    stamp: [text, plot, card, v('--accent'), radiusText].join('|'),
    text,
    textStrong: v('--text') || text,
    grid: v('--grid-line-strong') || border || text,
    border: border || text,
    borderStrong: v('--border-strong') || text,
    plot,
    card,
    mono: v('--font-mono') || 'monospace',
    shadow: v('--overlay') || 'transparent',
    radius: Number.isFinite(radius) ? radius : 8,
  };
}

/** How long a palette read stays fresh (ms).  Team color and corner radius can change without a theme switch. */
const PALETTE_TTL = 500;
let sharedPalette: Palette | null = null;
let paletteAt = -Infinity;

/** The palette shared by every chart: read again when older than PALETTE_TTL, or right away with `force`. */
export function getPalette(now: number, force = false): Palette {
  if (force || !sharedPalette || now - paletteAt >= PALETTE_TTL) {
    sharedPalette = readPalette();
    paletteAt = now;
  }
  return sharedPalette;
}
