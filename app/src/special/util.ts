// Small helpers shared by the specialized widgets and pages (field, shooter, hardware...).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { cssVar, seriesColor } from '../lib/theme';
import { useThrottledRobot } from '../dashboard/widgetEnv';

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** A finite number or undefined (booleans and strings are not numbers here). */
export function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** Fixed-digit text for a number, '—' when missing. */
export function fx(v: number | undefined | null, digits = 1): string {
  return v == null || !Number.isFinite(v) ? '—' : v.toFixed(digits);
}

export function deg(rad: number): number {
  return (rad * 180) / Math.PI;
}
export function rad(d: number): number {
  return (d * Math.PI) / 180;
}
/** Angle wrapped to (-180, 180]. */
export function wrapDeg(d: number): number {
  let a = d % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

/** Number array value (pose [x,y,h], path, ...) or undefined. */
export function numArray(v: unknown): number[] | undefined {
  if (!Array.isArray(v)) return undefined;
  for (const x of v) if (typeof x !== 'number') return undefined;
  return v as number[];
}

// ------------------------------------------------------------------------------------------------ persistence

function readLS<T>(key: string, fallback: T): T {
  try {
    const s = localStorage.getItem(key);
    if (s == null) return fallback;
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
function writeLS(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* ignore (private mode, quota) */
  }
}

/** useState saved in localStorage. */
export function usePersistentState<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => readLS(key, initial));
  const set = useCallback(
    (v: T | ((p: T) => T)) => {
      setValue((prev) => {
        const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
        writeLS(key, next);
        return next;
      });
    },
    [key],
  );
  return [value, set];
}

/** A widget-like config object saved in localStorage, merged over defaults (used by the ready-made pages). */
export function usePersistentConfig<C extends object>(key: string, defaults: C): [C, (patch: Partial<C>) => void] {
  const [value, setValue] = useState<C>(() => ({ ...defaults, ...readLS<Partial<C>>(key, {}) }));
  const setConfig = useCallback(
    (patch: Partial<C>) => {
      setValue((prev) => {
        const next = { ...prev, ...patch };
        writeLS(key, next);
        return next;
      });
    },
    [key],
  );
  return [value, setConfig];
}

// ------------------------------------------------------------------------------------------------ sizing / drawing

/** Measures an element with ResizeObserver (content box, CSS pixels). */
export function useElementSize<T extends HTMLElement = HTMLDivElement>(): [RefObject<T>, { width: number; height: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      setSize((s) => (Math.abs(s.width - r.width) < 0.5 && Math.abs(s.height - r.height) < 0.5 ? s : { width: r.width, height: r.height }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/** Sizes a canvas for the device pixel ratio and returns a context scaled to CSS pixels. */
export function prepCanvas(canvas: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null {
  const dpr = window.devicePixelRatio || 1;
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
// variables actually changed on <html>: the theme (data-theme), the team color and the corner radius (inline custom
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
  styleObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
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
 * A number that changes after the theme, team color, corner radius, or UI scale changed on <html>.  Use it as an
 * effect dependency (or just call it to re-render) wherever colors or radii are read from CSS variables.
 */
export function useStyleVersion(): number {
  return useSyncExternalStore(subscribeRootStyle, rootStyleVersion);
}

/**
 * Runs draw() in requestAnimationFrame whenever markDirty() was called (or every frame while `continuous`).
 * Returns markDirty.  Theme, team color, and corner radius changes mark it dirty automatically.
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
      if (drawRef.current()) dirty.current = true;
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return useCallback(() => {
    dirty.current = true;
  }, []);
}

/** Calls cb about every `ms` while mounted (setInterval with the latest callback). */
export function useInterval(cb: () => void, ms: number | null) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (ms == null) return;
    const id = window.setInterval(() => ref.current(), ms);
    return () => clearInterval(id);
  }, [ms]);
}

/** A color from a topic/op ("--accent" = CSS variable, anything else = CSS color) with a fallback. */
export function resolveColor(c: unknown, fallback: string): string {
  if (typeof c !== 'string' || !c) return fallback;
  if (c.startsWith('--')) return cssVar(c) || fallback;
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

/** Theme colors for canvas drawing, read once per frame (call it inside draw(), themes can change). */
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
}

export function palette(): Palette {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const text = v('--text', '#f5f1fb');
  const accent = v('--accent', '#b79ce0');
  const info = v('--info', '');
  const accentStrong = v('--accent-strong', accent);
  const r = parseFloat(v('--radius-sm', '8'));
  return {
    bg: v('--bg', '#15101f'),
    bg2: v('--bg-2', '#110c1a'),
    panel: v('--panel', '#1f1832'),
    panel2: v('--panel-2', '#281f40'),
    border: v('--border', '#3b2f58'),
    borderStrong: v('--border-strong', '#57477f'),
    text,
    text2: v('--text-2', text),
    muted: v('--muted', '#aa9fc2'),
    accent,
    accentStrong,
    go: v('--go', '#7cc69a'),
    stop: v('--stop', '#f08e77'),
    warn: v('--warn', '#ffb81c'),
    alt: info && info.toLowerCase() !== accent.toLowerCase() ? info : seriesColor(4),
    radius: Number.isFinite(r) ? Math.max(0, r) : 8,
  };
}

// ------------------------------------------------------------------------------------------------ throttled topics

function sameItems(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

/**
 * The latest values of several topics (undefined for an empty name or a missing topic), re-rendered at most once per
 * the widget's update period with a single subscription and timer.  Outside a widget card the period is 50 ms.
 */
export function useTopicValues(names: readonly (string | undefined)[]): unknown[] {
  return useThrottledRobot((s) => names.map((n) => (n ? s.values[n] : undefined)), sameItems);
}

export function uiFont(px: number, weight = 400): string {
  return `${weight} ${px}px ${cssVar('--font-ui') || 'system-ui, sans-serif'}`;
}
export function monoFont(px: number, weight = 400): string {
  return `${weight} ${px}px ${cssVar('--font-mono') || 'monospace'}`;
}

/** A "nice" step for +/- buttons: about a tenth of the value's magnitude (40 -> 1, 0.05 -> 0.001, 0 -> 0.01). */
export function niceStep(v: number): number {
  const a = Math.abs(v);
  if (!(a > 0)) return 0.01;
  return Math.pow(10, Math.floor(Math.log10(a)) - 1);
}

/** Rounds away float noise (0.1 + 0.2 -> 0.3) for values edited with step buttons. */
export function roundSig(v: number, digits = 10): number {
  if (!Number.isFinite(v) || v === 0) return v;
  return parseFloat(v.toPrecision(digits));
}

// ------------------------------------------------------------------------------------------------ names

/** Levenshtein edit distance. */
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

/** The configured name closest to an expected one, with a human hint about the difference. */
export function closestName(expected: string, candidates: string[]): { name: string; distance: number; hint: string } | null {
  let best: { name: string; distance: number } | null = null;
  for (const c of candidates) {
    const d = editDistance(expected, c);
    if (!best || d < best.distance) best = { name: c, distance: d };
  }
  if (!best) return null;
  let hint: string;
  if (best.name.toLowerCase() === expected.toLowerCase()) hint = 'capital letters differ';
  else if (best.name.trim() === expected.trim()) hint = 'extra space';
  else if (best.distance === 1) hint = 'one letter off';
  else if (best.distance <= 3) hint = `${best.distance} letters off`;
  else hint = 'not close';
  return { ...best, hint };
}

/** Joins words with commas and an Oxford "and" ("a", "a and b", "a, b, and c"). */
export function listText(items: string[], conj = 'and'): string {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} ${conj} ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, ${conj} ${items[items.length - 1]}`;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e);
}
