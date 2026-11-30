// Small helpers shared by the specialized widgets and pages (field, shooter, hardware...).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { cssVar, useTheme } from '../lib/theme';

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

/**
 * Runs draw() in requestAnimationFrame whenever markDirty() was called (or every frame while `continuous`).
 * Returns markDirty.  Theme switches mark it dirty automatically.
 */
export function useCanvasLoop(draw: () => boolean | void, continuous = false): () => void {
  const dirty = useRef(true);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const contRef = useRef(continuous);
  contRef.current = continuous;
  const theme = useTheme((s) => s.theme);
  useEffect(() => {
    dirty.current = true;
  }, [theme]);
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

/** Same color with an alpha (works for #rgb / #rrggbb; other formats returned unchanged with globalAlpha advice). */
export function withAlpha(color: string, a: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  let hex = m[1];
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${clamp(a, 0, 1)})`;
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
