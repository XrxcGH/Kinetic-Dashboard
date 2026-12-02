// Screen-space hit-testing for the Auto Builder field canvas.  The drawing code registers every interactive shape in a
// HitScene (CSS pixels) while it draws; pointer events pick from the scene of the last frame.  Pure and
// test-importable (tests/autobuilder-canvas.test.mjs).  Owner: canvas agent.
//
// Priority (design 6.6, lower wins): control handles 0 > anchors and the start pose 1 > rotation knobs 2 > markers,
// zone handles, rotation-target positions, and aim points 3 > keep-out handles 4 > keep-out bodies 5 > path curves 6 >
// keep-out outlines 7 (outline-only hits when keep-outs are not being edited, so large areas never swallow clicks meant
// for the empty field) > nothing.  Equal priority: the nearest wins, then the one registered LAST (drawn on top).
import type { KeepOutHandle } from '../math/editor';

export type HitItem =
  | { kind: 'control'; index: number; which: 'prev' | 'next' }
  | { kind: 'anchor'; index: number }
  | { kind: 'rotKnob'; index: number }
  | { kind: 'rotTarget'; index: number }
  | { kind: 'stateKnob'; which: 'start' | 'end' }
  | { kind: 'marker'; index: number; end: boolean }
  | { kind: 'zoneEnd'; zone: 'constraint' | 'pointTowards'; index: number; end: 'min' | 'max' }
  | { kind: 'aim'; index: number }
  | { kind: 'startPose' }
  | { kind: 'startPoseKnob' }
  | { kind: 'keepOutHandle'; id: string; handle: KeepOutHandle }
  | { kind: 'keepOut'; id: string }
  | { kind: 'curve'; t: number }
  | { kind: 'autoPath'; path: string; node: number[]; t: number };

export const PRIORITY = {
  control: 0,
  anchor: 1,
  startPose: 1,
  rotKnob: 2,
  stateKnob: 2,
  startPoseKnob: 2,
  marker: 3,
  zoneEnd: 3,
  rotTarget: 3,
  aim: 3,
  keepOutHandle: 4,
  keepOutBody: 5,
  curve: 6,
  keepOutOutline: 7,
} as const;

/** Base hit radii (CSS px) for a mouse; touch and pen get larger ones (hitRadius). */
export const HIT_PX = { control: 9, anchor: 11, knob: 10, marker: 10, zoneEnd: 9, vertex: 9, curve: 6, outline: 5 } as const;

/** Touch-friendly radius: at least 18 px (about a 9 mm target) and 1.6x the mouse radius. */
export function hitRadius(basePx: number, touch: boolean): number {
  return touch ? Math.max(18, basePx * 1.6) : basePx;
}

export interface PointTarget {
  item: HitItem;
  x: number;
  y: number;
  /** Mouse radius (px); scaled for touch at pick time. */
  r: number;
  priority: number;
}

export interface BodyTarget {
  item: HitItem;
  priority: number;
  /** Closed screen polygon [x0, y0, ...] or a circle; `outline` = only the outline band (r px) is hittable. */
  poly?: number[];
  circle?: { x: number; y: number; r: number };
  outline?: number;
  /** Optional extra box (a label) that also hits. */
  box?: { x: number; y: number; w: number; h: number };
}

export interface CurveTarget {
  /** Screen polyline with waypoint t per point. */
  pts: { x: number; y: number; t: number }[];
  r: number;
  priority: number;
  make(t: number): HitItem;
}

export interface HitScene {
  points: PointTarget[];
  bodies: BodyTarget[];
  curves: CurveTarget[];
}

export function emptyScene(): HitScene {
  return { points: [], bodies: [], curves: [] };
}

export interface Hit {
  item: HitItem;
  /** Distance from the pointer to the target (px; 0 inside a body). */
  dist: number;
  priority: number;
}

function insidePoly(p: number[], x: number, y: number): boolean {
  let inside = false;
  const n = p.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = p[2 * i];
    const yi = p[2 * i + 1];
    const xj = p[2 * j];
    const yj = p[2 * j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segDistPx(x: number, y: number, ax: number, ay: number, bx: number, by: number): { d: number; f: number } {
  const abx = bx - ax;
  const aby = by - ay;
  const l2 = abx * abx + aby * aby;
  let f = l2 < 1e-12 ? 0 : ((x - ax) * abx + (y - ay) * aby) / l2;
  f = f < 0 ? 0 : f > 1 ? 1 : f;
  const dx = ax + f * abx - x;
  const dy = ay + f * aby - y;
  return { d: Math.sqrt(dx * dx + dy * dy), f };
}

/** Distance (px) from (x, y) to a closed polygon's outline. */
export function polyOutlineDist(p: number[], x: number, y: number): number {
  const n = p.length / 2;
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    best = Math.min(best, segDistPx(x, y, p[2 * i], p[2 * i + 1], p[2 * j], p[2 * j + 1]).d);
  }
  return best;
}

/** Nearest point of a screen polyline: distance and the interpolated t. */
export function nearestOnScreenCurve(pts: { x: number; y: number; t: number }[], x: number, y: number): { dist: number; t: number } | null {
  if (!pts.length) return null;
  if (pts.length === 1) return { dist: Math.sqrt((pts[0].x - x) ** 2 + (pts[0].y - y) ** 2), t: pts[0].t };
  let best = { dist: Infinity, t: pts[0].t };
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    const { d, f } = segDistPx(x, y, a.x, a.y, b.x, b.y);
    if (d < best.dist) best = { dist: d, t: a.t + f * (b.t - a.t) };
  }
  return best;
}

/** The target under (x, y), or null (see the priority rules at the top). */
export function pickAt(scene: HitScene, x: number, y: number, touch = false): Hit | null {
  let best: Hit | null = null;
  const consider = (item: HitItem, dist: number, priority: number) => {
    if (!best || priority < best.priority || (priority === best.priority && dist <= best.dist)) best = { item, dist, priority };
  };
  for (const c of scene.points) {
    const d = Math.sqrt((c.x - x) * (c.x - x) + (c.y - y) * (c.y - y));
    if (d <= hitRadius(c.r, touch)) consider(c.item, d, c.priority);
  }
  for (const b of scene.bodies) {
    if (b.box && x >= b.box.x && x <= b.box.x + b.box.w && y >= b.box.y && y <= b.box.y + b.box.h) {
      consider(b.item, 0, Math.min(b.priority, PRIORITY.keepOutBody));
      continue;
    }
    if (b.poly && b.poly.length >= 6) {
      if (b.outline !== undefined) {
        const d = polyOutlineDist(b.poly, x, y);
        if (d <= hitRadius(b.outline, touch)) consider(b.item, d, b.priority);
      } else if (insidePoly(b.poly, x, y)) consider(b.item, 0, b.priority);
    } else if (b.circle) {
      const d = Math.sqrt((b.circle.x - x) ** 2 + (b.circle.y - y) ** 2);
      if (b.outline !== undefined) {
        const e = Math.abs(d - b.circle.r);
        if (e <= hitRadius(b.outline, touch)) consider(b.item, e, b.priority);
      } else if (d <= b.circle.r) consider(b.item, 0, b.priority);
    }
  }
  for (const c of scene.curves) {
    const n = nearestOnScreenCurve(c.pts, x, y);
    if (n && n.dist <= hitRadius(c.r, touch)) consider(c.make(n.t), n.dist, c.priority);
  }
  return best;
}

/** Cursor for a hovered item ('default' when nothing is under the pointer). */
export function cursorFor(item: HitItem | null, opts: { locked?: boolean; readOnly?: boolean } = {}): string {
  if (!item) return 'default';
  if (opts.locked) return 'not-allowed';
  switch (item.kind) {
    case 'curve':
      return opts.readOnly ? 'default' : 'copy';
    case 'autoPath':
      return 'pointer';
    case 'keepOut':
      return 'move';
    case 'rotKnob':
    case 'stateKnob':
    case 'startPoseKnob':
      return 'grab';
    case 'keepOutHandle':
      return item.handle.kind === 'rotate' ? 'grab' : item.handle.kind === 'center' ? 'move' : 'crosshair';
    default:
      return opts.readOnly ? 'default' : 'grab';
  }
}

/** Same item (by identity of what it points at, ignoring the curve t). */
export function sameItem(a: HitItem | null, b: HitItem | null): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'curve' || a.kind === 'autoPath') return a.kind === 'curve' || (b as { path: string }).path === a.path;
  if (a.kind === 'keepOutHandle') {
    const h = (b as typeof a).handle;
    return (b as typeof a).id === a.id && h.kind === a.handle.kind && (h.kind !== 'vertex' || a.handle.kind !== 'vertex' || h.index === a.handle.index);
  }
  return JSON.stringify(a) === JSON.stringify(b);
}
