// Canvas drawing helpers shared by widgets and pages: element sizing, device-pixel canvases, redraws after a style
// change, theme colors and fonts, and the hatch pattern of no-go areas.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { cssVar, seriesColors, withCssVars } from './theme';
import { clamp } from './num';

/**
 * The Dashboard's Fit to window scale around `el` (the `data-fit-scale` of the scaled grid, Grid.tsx), or 1 outside a
 * scaled grid.  A transform, so ResizeObserver does not see it change: divide it out of a measured size, and read it
 * again at pointer time.
 */
export function fitScaleOf(el: Element | null | undefined): number {
  const v = Number((el?.closest('[data-fit-scale]') as HTMLElement | null | undefined)?.dataset.fitScale);
  return Number.isFinite(v) && v > 0 ? v : 1;
}

/**
 * Measures an element with ResizeObserver (screen px of the bounding box, which differ from CSS px only under the CSS
 * zoom fallback of the UI scale).  The Dashboard's Fit to window scale is divided out, so the size does not depend on
 * it (it changes without a resize) and a card lays itself out for the room it really has.
 */
export function useElementSize<T extends HTMLElement = HTMLDivElement>(): [RefObject<T>, { width: number; height: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      const k = fitScaleOf(el);
      const width = r.width / k;
      const height = r.height / k;
      setSize((s) => (Math.abs(s.width - width) < 0.5 && Math.abs(s.height - height) < 0.5 ? s : { width, height }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/**
 * React hook: the Dashboard's Fit to window scale around the element of `ref` (fitScaleOf), followed as it changes.  A
 * new scale is a transform, so no resize reports it: a canvas sized with useElementSize keys its redraw on this, so its
 * backing store (prepCanvas) follows the scale and stays sharp.  1 outside the Dashboard grid.
 */
export function useFitScale(ref: RefObject<Element>): number {
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setScale(fitScaleOf(el));
    update();
    // Grid.tsx sets data-fit-scale on the grid's wrap (and removes it at scale 1).
    const grid = el.closest('.grid-wrap');
    if (!grid || typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(update);
    mo.observe(grid, { attributes: true, attributeFilter: ['data-fit-scale'] });
    return () => mo.disconnect();
  }, [ref]);
  return scale;
}

/**
 * Backing store px per CSS px for a canvas: the device pixel ratio times the Dashboard's Fit to window scale around it
 * (fitScaleOf), so a scaled card's drawing has a pixel for every screen pixel at any scale.
 */
export function canvasPixelRatio(canvas: Element | null | undefined): number {
  return ((typeof window !== 'undefined' && window.devicePixelRatio) || 1) * fitScaleOf(canvas);
}

/**
 * Sizes a canvas of `w` x `h` CSS px for `ratio` backing store px per CSS px (by default canvasPixelRatio: the device
 * pixel ratio times the Fit to window scale) and returns a context scaled to CSS pixels.
 */
export function prepCanvas(canvas: HTMLCanvasElement, w: number, h: number, ratio = canvasPixelRatio(canvas)): CanvasRenderingContext2D | null {
  const dpr = ratio;
  const bw = Math.max(1, Math.round(w * dpr));
  const bh = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

// ------------------------------------------------------------------------------------------------ style changes

// Canvas and uPlot drawings read the theme's CSS variables (palette(), cssVar()).  They must re-read them after the
// variables actually changed on <html>: the mode (data-theme), the theme colors (data-theme-colors, which changes with
// every new theme or preview frame; lib/themeColors.ts writes its <style> first), the corner radius (inline custom
// properties), and the UI scale (zoom).  Keying on the theme store is not enough, because the app writes those
// attributes in its own effects, which React runs after the children's effects.  A MutationObserver on <html>
// fires after the change is in the DOM, so a redraw keyed on this version always sees the new values.
let styleVersion = 0;
const styleListeners = new Set<() => void>();
let styleObserver: MutationObserver | null = null;

function watchRootStyle() {
  if (styleObserver || typeof MutationObserver === 'undefined' || typeof document === 'undefined') return;
  styleObserver = new MutationObserver(() => {
    styleVersion++;
    styleListeners.forEach((l) => l());
  });
  styleObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-colors', 'style', 'class'] });
}

function subscribeRootStyle(cb: () => void): () => void {
  watchRootStyle();
  styleListeners.add(cb);
  return () => {
    styleListeners.delete(cb);
  };
}

function rootStyleVersion(): number {
  watchRootStyle();
  return styleVersion;
}

/**
 * A number that changes after the mode, theme colors, corner radius, or UI scale changed on <html>.  Use it as an
 * effect dependency (or just call it to re-render) wherever colors or radii are read from CSS variables.
 */
export function useStyleVersion(): number {
  return useSyncExternalStore(subscribeRootStyle, rootStyleVersion);
}

/**
 * Runs draw() in requestAnimationFrame whenever markDirty() was called (or every frame while `continuous`).
 * Returns markDirty.  Mode, theme color, and corner radius changes mark it dirty automatically.
 */
export function useCanvasLoop(draw: () => boolean | void, continuous = false): () => void {
  const dirty = useRef(true);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const contRef = useRef(continuous);
  contRef.current = continuous;
  useEffect(
    () =>
      subscribeRootStyle(() => {
        dirty.current = true;
      }),
    [],
  );
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (!dirty.current && !contRef.current) return;
      dirty.current = false;
      // draw() may return true to ask for another frame (animations still easing).
      if (withCssVars(drawRef.current)) dirty.current = true;
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return useCallback(() => {
    dirty.current = true;
  }, []);
}

/** Reads a CSS variable by name ('--accent'); '' when it is not set.  cssVar for the screen, exportPalette().read for exports. */
export type TokenReader = (name: string) => string;

/** A color from a topic/op ("--accent" = CSS variable, anything else = CSS color) with a fallback. */
export function resolveColor(c: unknown, fallback: string): string {
  return resolveColorWith(cssVar, c, fallback);
}

/** resolveColor() with the CSS variables read through `read` (an export palette instead of the document). */
export function resolveColorWith(read: TokenReader, c: unknown, fallback: string): string {
  if (typeof c !== 'string' || !c) return fallback;
  if (c.startsWith('--')) return read(c) || fallback;
  return c;
}

/** Same color with an alpha (#rgb, #rrggbb, rgb(), and rgba() are converted; any other CSS color goes through color-mix). */
export function withAlpha(color: string, a: number): string {
  const c = color.trim();
  const alpha = clamp(a, 0, 1);
  if (!c) return c;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (m) {
    let hex = m[1];
    if (hex.length === 3) hex = hex.split('').map((ch) => ch + ch).join('');
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  const f = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c);
  if (f) return `rgba(${f[1]},${f[2]},${f[3]},${alpha})`;
  return `color-mix(in srgb, ${c} ${Math.round(alpha * 100)}%, transparent)`;
}

const hatchCache = new Map<string, CanvasPattern | null>();

/** 45° hatch pattern in `color` (crisp at the device pixel ratio): no-go areas in the Auto Builder and the Field widget. */
export function hatch(ctx: CanvasRenderingContext2D, color: string, alpha: number): CanvasPattern | string {
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const key = `${color}|${alpha}|${dpr}`;
  let pat = hatchCache.get(key);
  if (pat === undefined) {
    const size = Math.round(9 * dpr);
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    pat = null;
    if (g) {
      g.strokeStyle = withAlpha(color, alpha);
      g.lineWidth = 1.6 * dpr;
      g.beginPath();
      // three strokes so the diagonal tiles seamlessly
      g.moveTo(-size, size * 2);
      g.lineTo(size * 2, -size);
      g.moveTo(-size, size);
      g.lineTo(size, -size);
      g.moveTo(0, size * 2);
      g.lineTo(size * 2, 0);
      g.stroke();
      pat = ctx.createPattern(c, 'repeat');
      if (pat && typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix().scale(1 / dpr, 1 / dpr));
    }
    if (hatchCache.size > 32) hatchCache.clear();
    hatchCache.set(key, pat);
  }
  return pat ?? withAlpha(color, alpha * 0.5);
}

/** Theme colors for canvas drawing: palette() for the screen, paletteFrom() for any token table (exports). */
export interface Palette {
  bg: string;
  bg2: string;
  panel: string;
  panel2: string;
  border: string;
  borderStrong: string;
  text: string;
  text2: string;
  muted: string;
  accent: string;
  accentStrong: string;
  go: string;
  stop: string;
  warn: string;
  /** A second data color that is never the same as the accent. */
  alt: string;
  /** Corner radius (px) for rounded shapes inside a widget (plot areas, info boxes): --radius-sm, 0 allowed. */
  radius: number;
  /** The field mat (--field-bg, else --bg), its tiles (--field-tile, else --panel), and tile seams (--field-line, else --border). */
  fieldBg: string;
  fieldTile: string;
  fieldLine: string;
}

/** Theme colors of the document (the screen), read once per frame (call it inside draw(), themes can change). */
export function palette(): Palette {
  const cs = getComputedStyle(document.documentElement);
  return paletteFrom((name) => cs.getPropertyValue(name).trim(), seriesColors());
}

/**
 * A Palette from any token source: `read` gives a CSS variable's value ('' when unset) and `series` the graph-line
 * colors, whose fifth color is the `alt` fallback when --info is missing or equals the accent.  palette() passes the
 * document and the live series; exports pass exportPalette(theme, accent).read and EXPORT_SERIES[theme].
 */
export function paletteFrom(read: TokenReader, series: readonly string[]): Palette {
  const v = (name: string, fallback: string) => read(name).trim() || fallback;
  const text = v('--text', '#f5f1fb');
  const accent = v('--accent', '#b79ce0');
  const info = v('--info', '');
  const accentStrong = v('--accent-strong', accent);
  const r = parseFloat(v('--radius-sm', '8'));
  const bg = v('--bg', '#15101f');
  const panel = v('--panel', '#1f1832');
  const border = v('--border', '#3b2f58');
  const n = series.length;
  return {
    bg,
    bg2: v('--bg-2', '#110c1a'),
    panel,
    panel2: v('--panel-2', '#281f40'),
    border,
    borderStrong: v('--border-strong', '#57477f'),
    text,
    text2: v('--text-2', text),
    muted: v('--muted', '#aa9fc2'),
    accent,
    accentStrong,
    go: v('--go', '#7cc69a'),
    stop: v('--stop', '#f08e77'),
    warn: v('--warn', '#ffb81c'),
    alt: info && info.toLowerCase() !== accent.toLowerCase() ? info : n ? series[4 % n] : accent,
    radius: Number.isFinite(r) ? Math.max(0, r) : 8,
    fieldBg: v('--field-bg', bg),
    fieldTile: v('--field-tile', panel),
    fieldLine: v('--field-line', border),
  };
}

export function uiFont(px: number, weight = 400): string {
  return `${weight} ${px}px ${cssVar('--font-ui') || 'system-ui, sans-serif'}`;
}
/** A chart at least this high (CSS px) names its value axis on a line over the plot; a smaller one keeps the room. */
export const AXIS_TITLE_MIN_H = 120;
/** The room over the plot for that title: its line, and a gap to half the top value of the axis. */
export const AXIS_TITLE_ROOM = 26;

export function monoFont(px: number, weight = 400): string {
  return `${weight} ${px}px ${cssVar('--font-mono') || 'monospace'}`;
}
