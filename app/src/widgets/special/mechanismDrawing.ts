// Mechanism view: the drawing of one mechanism as plain shapes in a pixel box, the range it is drawn over, and how a
// pointer position becomes a value while dragging.
import { clamp } from '../../lib/num.ts';
import type { ResolvedItem } from './mechanismView.ts';

/** The smallest 1-2-5 step multiple at or above x (x > 0); 0 for anything else. */
export function niceUp(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 0;
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= x - 1e-12) return m * p;
  return 10 * p;
}

/** The largest value a drawing works with: a larger one makes its math run to Infinity, which no shape can have. */
const DRAW_MAX = 1e15;
const bounded = (v: number) => clamp(v, -DRAW_MAX, DRAW_MAX);

export interface Range {
  lo: number;
  hi: number;
}

/** A range that only grows to hold the values (1.1 x the largest, rounded up to a nice number); starts at 0 to 1. */
export function growRange(prev: Range | null, values: readonly (number | null | undefined)[]): Range {
  let lo = prev?.lo ?? 0;
  let hi = prev?.hi ?? 1;
  for (const x of values) {
    if (x == null || !Number.isFinite(x)) continue;
    const v = bounded(x);
    if (v > hi) hi = niceUp(v * 1.1);
    if (v < lo) lo = -niceUp(-v * 1.1);
  }
  return prev && prev.lo === lo && prev.hi === hi ? prev : { lo, hi };
}

/** Degrees for an angle in `units` (deg, rad, rev); other units map the range lo..hi onto `span` degrees. */
export function toDegrees(v: number, units: string, range: Range, span: [number, number]): number {
  const u = units.trim().toLowerCase();
  if (u === 'deg' || u === '°' || u === 'degrees') return v;
  if (u === 'rad' || u === 'radians') return (v * 180) / Math.PI;
  if (u === 'rev' || u === 'revolutions') return v * 360;
  const f = range.hi > range.lo ? (v - range.lo) / (range.hi - range.lo) : 0;
  return span[0] + f * (span[1] - span[0]);
}

/** The inverse of toDegrees. */
export function fromDegrees(deg: number, units: string, range: Range, span: [number, number]): number {
  const u = units.trim().toLowerCase();
  if (u === 'deg' || u === '°' || u === 'degrees') return deg;
  if (u === 'rad' || u === 'radians') return (deg * Math.PI) / 180;
  if (u === 'rev' || u === 'revolutions') return deg / 360;
  const f = span[1] !== span[0] ? (deg - span[0]) / (span[1] - span[0]) : 0;
  return range.lo + f * (range.hi - range.lo);
}

/** How a shape is colored: theme parts, or a node's own "#RRGGBB". */
export type Tone = 'main' | 'ghost' | 'track' | 'hatch' | 'at' | `#${string}`;

export type Shape =
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; w: number; tone: Tone; dash?: boolean; arrow?: boolean }
  | { t: 'rect'; x: number; y: number; w: number; h: number; tone: Tone; fill?: boolean; hatch?: boolean; dash?: boolean }
  | { t: 'circle'; cx: number; cy: number; r: number; tone: Tone; w: number; fill?: boolean; dash?: boolean }
  /** a0 to a1 counterclockwise (degrees); arrow 'end' points counterclockwise at a1, 'start' clockwise at a0. */
  | { t: 'arc'; cx: number; cy: number; r: number; a0: number; a1: number; w: number; tone: Tone; dash?: boolean; arrow?: 'start' | 'end' }
  /** A ring sector from radius r0 to r, a0 to a1 counterclockwise (degrees). */
  | { t: 'wedge'; cx: number; cy: number; r0: number; r: number; a0: number; a1: number; tone: Tone };

/** How a pointer position becomes a value while dragging (simulator only). */
export type DragMap =
  | { t: 'y'; pxLo: number; pxHi: number; lo: number; hi: number; clamp: { min: number; max: number } | null }
  | { t: 'angle'; cx: number; cy: number; zero: number; units: string; range: Range; span: [number, number]; clamp: { min: number; max: number } | null };

export interface Drawing {
  shapes: Shape[];
  drag?: DragMap;
}

/** Screen point at `deg` (counterclockwise from +x, y down) and radius r around (cx, cy). */
export function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
}

/** The value at a pointer position for a drag map, inside the soft limits. */
export function dragValue(d: DragMap, x: number, y: number): number {
  let v: number;
  if (d.t === 'y') {
    const f = d.pxLo !== d.pxHi ? (y - d.pxLo) / (d.pxHi - d.pxLo) : 0;
    v = d.lo + f * (d.hi - d.lo);
  } else {
    let deg = (Math.atan2(d.cy - y, x - d.cx) * 180) / Math.PI - d.zero;
    // the nearest turn to the middle of the drawn span
    const mid = (d.span[0] + d.span[1]) / 2;
    if (Math.abs(deg - mid) > 180) deg -= 360 * Math.round((deg - mid) / 360);
    v = fromDegrees(deg, d.units, d.range, d.span);
  }
  return d.clamp ? clamp(v, d.clamp.min, d.clamp.max) : v;
}

export interface Box {
  w: number;
  h: number;
}

/**
 * The drawing of a mechanism (not a tree) in a w x h pixel box: measured solid, target dashed (ghost), soft limits as
 * hatched end stops.  `auto` is the range used when the item has no soft limits (the widget grows it per item).
 */
export function drawMechanism(r: ResolvedItem, measured: number | null, wanted: number | null, box: Box, auto: Range): Drawing {
  const value = measured == null ? null : bounded(measured);
  const target = wanted == null ? null : bounded(wanted);
  const W = Math.max(1, box.w);
  const H = Math.max(1, box.h);
  const pad = 6;
  const lim = r.limits;
  const shapes: Shape[] = [];
  const kind = r.kind === 'tree' ? 'lift' : r.kind;
  if (kind === 'lift' || kind === 'servo') {
    const span = lim ? lim.max - lim.min : auto.hi - auto.lo;
    let lo = lim ? lim.min - span * 0.1 : auto.lo;
    let hi = lim ? lim.max + span * 0.1 : auto.hi;
    for (const v of [value, target]) if (v != null) (lo = Math.min(lo, v), hi = Math.max(hi, v));
    if (!(hi > lo)) hi = lo + 1;
    if (kind === 'lift') {
      const tw = Math.min(28, Math.max(12, W * 0.22));
      const x = W / 2 - tw / 2;
      const y = (v: number) => H - pad - ((v - lo) / (hi - lo)) * (H - 2 * pad);
      shapes.push({ t: 'rect', x, y: y(hi), w: tw, h: y(lo) - y(hi), tone: 'track' });
      if (lim) {
        shapes.push({ t: 'rect', x, y: y(lim.min), w: tw, h: y(lo) - y(lim.min), tone: 'hatch', hatch: true });
        shapes.push({ t: 'rect', x, y: y(hi), w: tw, h: y(lim.max) - y(hi), tone: 'hatch', hatch: true });
      }
      if (value != null) {
        const base = lim ? Math.max(lo, Math.min(lim.min, value)) : lo;
        shapes.push({ t: 'rect', x: x + 3, y: y(Math.max(value, base)), w: tw - 6, h: Math.abs(y(base) - y(value)), tone: 'main', fill: true });
        shapes.push({ t: 'line', x1: x - 6, y1: y(value), x2: x + tw + 6, y2: y(value), w: 4, tone: 'main' });
      }
      if (target != null) {
        shapes.push({ t: 'line', x1: x - 12, y1: y(target), x2: x + tw + 12, y2: y(target), w: 2.5, tone: 'ghost', dash: true });
      }
      return { shapes, drag: { t: 'y', pxLo: y(lo), pxHi: y(hi), lo, hi, clamp: lim } };
    }
    // servo: a horizontal track, the commanded position as a marker
    const th = Math.min(24, Math.max(10, H * 0.2));
    const yc = H / 2;
    const x = (v: number) => pad + ((v - lo) / (hi - lo)) * (W - 2 * pad);
    shapes.push({ t: 'rect', x: x(lo), y: yc - th / 2, w: x(hi) - x(lo), h: th, tone: 'track' });
    if (lim) {
      shapes.push({ t: 'rect', x: x(lo), y: yc - th / 2, w: x(lim.min) - x(lo), h: th, tone: 'hatch', hatch: true });
      shapes.push({ t: 'rect', x: x(lim.max), y: yc - th / 2, w: x(hi) - x(lim.max), h: th, tone: 'hatch', hatch: true });
    }
    if (value != null) {
      shapes.push({ t: 'line', x1: x(value), y1: yc - th, x2: x(value), y2: yc + th, w: 4, tone: 'main' });
      shapes.push({ t: 'circle', cx: x(value), cy: yc, r: th * 0.35, tone: 'main', w: 2, fill: true });
    }
    if (target != null) shapes.push({ t: 'line', x1: x(target), y1: yc - th * 1.3, x2: x(target), y2: yc + th * 1.3, w: 2.5, tone: 'ghost', dash: true });
    return { shapes };
  }
  const R = Math.max(4, Math.min(W, H) / 2 - pad);
  const cx = W / 2;
  const cy = H / 2;
  if (kind === 'arm' || kind === 'turret') {
    const range = lim ? { lo: lim.min, hi: lim.max } : auto;
    // turret: top-down, 0 = forward (up); arm: side view, 0 = horizontal forward (right)
    const zero = kind === 'turret' ? 90 : 0;
    const span: [number, number] = kind === 'turret' ? [-135, 135] : [0, 90];
    const deg = (v: number) => zero + toDegrees(v, r.units, range, span);
    if (kind === 'turret') shapes.push({ t: 'circle', cx, cy, r: R, tone: 'track', w: 2 });
    if (lim) {
      const a = deg(lim.min);
      const b = deg(lim.max);
      if (Math.abs(b - a) < 360) {
        // the travel as a thin arc, everything outside it hatched
        shapes.push({ t: 'arc', cx, cy, r: R, a0: a, a1: b, w: 3, tone: 'track' });
        shapes.push({ t: 'wedge', cx, cy, r0: R * 0.78, r: R, a0: b, a1: a + 360, tone: 'hatch' });
      }
    } else if (kind === 'arm') {
      shapes.push({ t: 'circle', cx, cy, r: R, tone: 'track', w: 1.5, dash: true });
    }
    if (target != null) {
      const [x2, y2] = polar(cx, cy, R * 0.92, deg(target));
      shapes.push({ t: 'line', x1: cx, y1: cy, x2, y2, w: 3, tone: 'ghost', dash: true });
    }
    if (value != null) {
      const [x2, y2] = polar(cx, cy, R * (kind === 'turret' ? 0.85 : 0.92), deg(value));
      shapes.push({ t: 'line', x1: cx, y1: cy, x2, y2, w: kind === 'turret' ? 5 : 7, tone: 'main', arrow: kind === 'turret' });
    }
    shapes.push({ t: 'circle', cx, cy, r: Math.max(3, R * 0.08), tone: 'main', w: 2, fill: true });
    return { shapes, drag: { t: 'angle', cx, cy, zero, units: r.units, range, span, clamp: lim } };
  }
  // flywheel and roller
  const hi = Math.max(Math.abs(lim?.max ?? 0), Math.abs(lim?.min ?? 0), Math.abs(auto.hi), Math.abs(auto.lo)) || 1;
  const frac = (v: number) => clamp(Math.abs(v) / hi, 0, 1);
  if (kind === 'flywheel') {
    const START = 225;
    const SWEEP = 270;
    shapes.push({ t: 'arc', cx, cy, r: R, a0: START - SWEEP, a1: START, w: 6, tone: 'track' });
    shapes.push({ t: 'circle', cx, cy, r: R * 0.62, tone: 'track', w: 2 });
    shapes.push({ t: 'circle', cx, cy, r: Math.max(3, R * 0.1), tone: 'track', w: 2, fill: true });
    if (value != null && frac(value) > 0) shapes.push({ t: 'arc', cx, cy, r: R, a0: START - SWEEP * frac(value), a1: START, w: 6, tone: 'main' });
    if (target != null) {
      const a = START - SWEEP * frac(target);
      const [x1, y1] = polar(cx, cy, R - 9, a);
      const [x2, y2] = polar(cx, cy, R + 4, a);
      shapes.push({ t: 'line', x1, y1, x2, y2, w: 3, tone: 'ghost' });
      shapes.push({ t: 'arc', cx, cy, r: R * 0.8, a0: a, a1: START, w: 2, tone: 'ghost', dash: true });
    }
    return { shapes };
  }
  // roller: the direction as a curved arrow (positive = counterclockwise), none when stopped
  shapes.push({ t: 'circle', cx, cy, r: R * 0.55, tone: 'track', w: 3 });
  const dir = rollerDirection(value, hi);
  if (dir !== 0) {
    const a0 = 120;
    const sweep = 60 + 220 * frac(value ?? 0);
    shapes.push(dir > 0 ? { t: 'arc', cx, cy, r: R * 0.8, a0, a1: a0 + sweep, w: 5, tone: 'main', arrow: 'end' } : { t: 'arc', cx, cy, r: R * 0.8, a0: a0 - sweep, a1: a0, w: 5, tone: 'main', arrow: 'start' });
  }
  if (target != null && rollerDirection(target, hi) !== 0) {
    const s = rollerDirection(target, hi);
    shapes.push({ t: 'arc', cx, cy, r: R * 0.95, a0: s > 0 ? 300 : 240, a1: s > 0 ? 360 : 300, w: 2, tone: 'ghost', dash: true, arrow: s > 0 ? 'end' : 'start' });
  }
  return { shapes };
}

/** A roller's direction: 1 forward (counterclockwise), -1 reverse, 0 stopped (under 2% of the range, or no value). */
export function rollerDirection(v: number | null, hi: number): -1 | 0 | 1 {
  if (v == null || !(Math.abs(v) > Math.max(1e-9, Math.abs(hi) * 0.02))) return 0;
  return v > 0 ? 1 : -1;
}
