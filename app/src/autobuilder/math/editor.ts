// Editor geometry helpers for the field canvas: distances, keep-out handles, and snapping (0.5 in grid, tile seams,
// other anchors' x/y guidelines, 15° angles).  Pure and test-importable (no DOM).  All coordinates are in ONE frame
// chosen by the caller (normally the file/project frame); tolerances are in the same units (convert screen pixels to
// inches with the view scale first).
import type { AutoFrame, KKeepOutShape, KPoint } from '@shared/protocol';
import { shapePolygon } from './collision.ts';
import { fromPedro } from './frames.ts';
import { DEG, RAD2DEG, wrapDeg } from './trajectory.ts';
import { round3 } from '../model.ts';

export const SNAP_GRID_IN = 0.5;
export const SNAP_ANGLE_DEG = 15;
/** Guideline snap distance (px). */
export const GUIDE_SNAP_PX = 6;

export function distance(a: KPoint, b: KPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.sqrt(dx * dx + dy * dy);
}

export type KeepOutHandle =
  | { kind: 'vertex'; index: number; x: number; y: number }
  | { kind: 'center'; x: number; y: number }
  | { kind: 'radius'; x: number; y: number }
  | { kind: 'rotate'; x: number; y: number };

/**
 * Drag handles of a keep-out shape: rect = 4 corners (shapePolygon order) + center + rotation knob (`knobIn` beyond the
 * +w/2 edge midpoint, along the rect's x axis); circle = center + radius handle (on +x); polygon = vertices + centroid.
 */
export function keepOutHandles(shape: KKeepOutShape, knobIn = 6): KeepOutHandle[] {
  if (shape.type === 'circle') {
    return [
      { kind: 'center', x: shape.cx, y: shape.cy },
      { kind: 'radius', x: shape.cx + shape.r, y: shape.cy },
    ];
  }
  const poly = shapePolygon(shape)!;
  const out: KeepOutHandle[] = poly.map((p, index) => ({ kind: 'vertex', index, x: p.x, y: p.y }));
  if (shape.type === 'rect') {
    const r = shape.rotationDeg * DEG;
    const d = shape.w / 2 + knobIn;
    out.push({ kind: 'center', x: shape.cx, y: shape.cy });
    out.push({ kind: 'rotate', x: shape.cx + d * Math.cos(r), y: shape.cy + d * Math.sin(r) });
  } else {
    const c = polygonCentroid(poly);
    out.push({ kind: 'center', x: c.x, y: c.y });
  }
  return out;
}

/** Area centroid of a simple polygon (vertex average when the area is ~0). */
export function polygonCentroid(poly: KPoint[]): KPoint {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const c = p.x * q.y - q.x * p.y;
    a += c;
    cx += (p.x + q.x) * c;
    cy += (p.y + q.y) * c;
  }
  if (Math.abs(a) < 1e-9) {
    const n = poly.length || 1;
    return { x: poly.reduce((s, p) => s + p.x, 0) / n, y: poly.reduce((s, p) => s + p.y, 0) / n };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** Moves a whole shape by (dx, dy). */
export function translateShape(shape: KKeepOutShape, dx: number, dy: number): KKeepOutShape {
  if (shape.type === 'polygon') return { type: 'polygon', points: shape.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
  return { ...shape, cx: shape.cx + dx, cy: shape.cy + dy };
}

/**
 * Applies a handle drag to a shape (new handle position (x, y)).  Rect corners resize symmetrically about the center
 * in the rect's own axes (min 1 in); the rotation knob sets rotationDeg; circle radius min 0.5 in.
 */
export function dragShapeHandle(shape: KKeepOutShape, handle: KeepOutHandle, x: number, y: number): KKeepOutShape {
  if (handle.kind === 'center') {
    const c = shape.type === 'polygon' ? polygonCentroid(shape.points) : { x: shape.cx, y: shape.cy };
    return translateShape(shape, x - c.x, y - c.y);
  }
  if (shape.type === 'circle') {
    return handle.kind === 'radius' ? { ...shape, r: Math.max(0.5, distance({ x: shape.cx, y: shape.cy }, { x, y })) } : shape;
  }
  if (shape.type === 'polygon') {
    if (handle.kind !== 'vertex') return shape;
    const points = shape.points.slice();
    points[handle.index] = { x, y };
    return { type: 'polygon', points };
  }
  if (handle.kind === 'rotate') return { ...shape, rotationDeg: wrapDeg(Math.atan2(y - shape.cy, x - shape.cx) * RAD2DEG) };
  if (handle.kind === 'vertex') {
    const r = shape.rotationDeg * DEG;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const dx = x - shape.cx;
    const dy = y - shape.cy;
    const lx = dx * c + dy * s;
    const ly = -dx * s + dy * c;
    return { ...shape, w: Math.max(1, 2 * Math.abs(lx)), h: Math.max(1, 2 * Math.abs(ly)) };
  }
  return shape;
}

// ---- snapping

export interface SnapGuide {
  axis: 'x' | 'y';
  /** The snapped coordinate (a vertical line x = value, or a horizontal line y = value). */
  value: number;
  /** The anchor that produced it (draw the dashed guide from here to the snapped point). */
  from: KPoint;
}

export type SnapSource = 'anchor' | 'seam' | 'grid' | 'none';

export interface SnapOptions {
  frame: AutoFrame;
  fieldSizeIn: number;
  tiles: number;
  /** Grid step (0.5 in); 0 disables the grid. */
  gridIn?: number;
  /** Other anchors to align with (excluding the dragged one). */
  anchors?: KPoint[];
  /** Guideline / seam capture distance (inches; e.g. GUIDE_SNAP_PX / pxPerIn). */
  tolIn: number;
}

export interface SnapResult {
  x: number;
  y: number;
  guides: SnapGuide[];
  source: { x: SnapSource; y: SnapSource };
}

/** Tile seam coordinates per axis in `frame` (walls included). */
export function tileSeams(frame: AutoFrame, S: number, tiles: number): { xs: number[]; ys: number[] } {
  const xs: number[] = [];
  const ys: number[] = [];
  const n = Math.max(1, Math.round(tiles));
  for (let k = 0; k <= n; k++) {
    const v = (k * S) / n;
    const p = fromPedro(frame, S, v, v);
    xs.push(p.x);
    ys.push(p.y);
  }
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  return { xs, ys };
}

/**
 * Shift-snap of a dragged point: per axis, another anchor's coordinate within tolIn wins (with a guide), else a tile
 * seam within tolIn, else the grid.  Results are rounded to 3 decimals.
 */
export function snapPoint(x: number, y: number, opts: SnapOptions): SnapResult {
  const grid = opts.gridIn ?? SNAP_GRID_IN;
  const seams = tileSeams(opts.frame, opts.fieldSizeIn, opts.tiles);
  const guides: SnapGuide[] = [];
  const axis = (v: number, key: 'x' | 'y', seamList: number[]): [number, SnapSource] => {
    let bestA: KPoint | null = null;
    let bestD = Infinity;
    for (const a of opts.anchors ?? []) {
      const d = Math.abs(a[key] - v);
      if (d <= opts.tolIn && d < bestD) {
        bestD = d;
        bestA = a;
      }
    }
    if (bestA) {
      guides.push({ axis: key, value: bestA[key], from: bestA });
      return [bestA[key], 'anchor'];
    }
    let seam: number | null = null;
    bestD = Infinity;
    for (const s of seamList) {
      const d = Math.abs(s - v);
      if (d <= opts.tolIn && d < bestD) {
        bestD = d;
        seam = s;
      }
    }
    if (seam !== null) return [seam, 'seam'];
    if (grid > 0) return [Math.round(v / grid) * grid, 'grid'];
    return [v, 'none'];
  };
  const [sx, srcX] = axis(x, 'x', seams.xs);
  const [sy, srcY] = axis(y, 'y', seams.ys);
  return { x: round3(sx), y: round3(sy), guides, source: { x: srcX, y: srcY } };
}

/** Rounds an angle to the nearest multiple of step degrees, wrapped to (−180, 180]. */
export function snapAngleDeg(deg: number, step = SNAP_ANGLE_DEG): number {
  return wrapDeg(Math.round(deg / step) * step);
}

/** Angle (deg) from a to b. */
export function angleBetween(a: KPoint, b: KPoint): number {
  return Math.atan2(b.y - a.y, b.x - a.x) * RAD2DEG;
}

/** A control handle position snapped to a 15° heading around its anchor (its length kept). */
export function snapAroundAnchor(anchor: KPoint, p: KPoint, step = SNAP_ANGLE_DEG): KPoint {
  const l = distance(anchor, p);
  const a = snapAngleDeg(angleBetween(anchor, p), step) * DEG;
  return { x: round3(anchor.x + l * Math.cos(a)), y: round3(anchor.y + l * Math.sin(a)) };
}
