// The route and pose-source colors.
import type { ThemeName } from '../lib/theme';
import type { Palette, TokenReader } from '../lib/canvas';

export interface RouteColors {
  red: string;
  blue: string;
  intake: string;
  score: string;
  wait: string;
  error: string;
  fix: string;
  odo: string;
  /** Text and badge numbers (--text) on badge fills (--panel). */
  text: string;
  panel: string;
  /** The halo behind text and around filled shapes (--bg). */
  halo: string;
  muted: string;
}

/** brand.css "Route and pose source" values, used when a variable is missing. */
const FALLBACK: Record<'dark' | 'light', Omit<RouteColors, 'text' | 'panel' | 'halo' | 'muted'>> = {
  dark: { red: '#ff7b72', blue: '#7cb0ff', intake: '#5fd38c', score: '#ffc94a', wait: '#b0a8c0', error: '#ff9b3d', fix: '#3ddc97', odo: '#ffa24c' },
  light: { red: '#b3261e', blue: '#2a58b8', intake: '#1d6b3f', score: '#7f5700', wait: '#5c566b', error: '#a14800', fix: '#0b6e4b', odo: '#9a4a00' },
};

/** The last colors per token reader (cssVar on screen; an export's reader is new per export, so it never sticks). */
const colorCache = new WeakMap<TokenReader, { key: string; colors: RouteColors }>();

/**
 * The route and pose-source colors: the --route-* and --pose-* tokens read through `read` (cssVar on screen,
 * exportPalette(theme, accent).read in an export), the brand.css values of `theme` where one is missing, and the text,
 * badge, and halo colors from `P`.  Cached per reader, theme, and palette, so the draw loop does not read the tokens
 * every frame.
 */
export function routeColors(P: Palette, read: TokenReader, theme: ThemeName): RouteColors {
  const key = `${theme}|${P.text}|${P.panel}|${P.bg}|${P.muted}`;
  const hit = colorCache.get(read);
  if (hit && hit.key === key) return hit.colors;
  const f = FALLBACK[theme];
  const v = (name: string, fb: string) => read(name).trim() || fb;
  const colors: RouteColors = {
    red: v('--route-red', f.red),
    blue: v('--route-blue', f.blue),
    intake: v('--route-intake', f.intake),
    score: v('--route-score', f.score),
    wait: v('--route-wait', f.wait),
    error: v('--route-error', f.error),
    fix: v('--pose-fix', f.fix),
    odo: v('--pose-odo', f.odo),
    text: P.text,
    panel: P.panel,
    halo: P.bg,
    muted: P.muted,
  };
  colorCache.set(read, { key, colors });
  return colors;
}

/** Mixes two #rrggbb colors (k = 0 -> a, 1 -> b); any other color format switches at the halfway point. */
export function mixColor(a: string, b: string, k: number): string {
  if (k >= 1 || a === b) return b;
  if (k <= 0) return a;
  const pa = hex(a);
  const pb = hex(b);
  if (!pa || !pb) return k < 0.5 ? a : b;
  const c = pa.map((x, i) => Math.round(x + (pb[i] - x) * k));
  return '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('');
}

function hex(c: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((ch) => ch + ch).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
