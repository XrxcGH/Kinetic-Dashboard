// Field geometry: the view (field inches to canvas px) and the frames. Every point is in the "pedro" frame inside: origin
// in the red alliance wall / audience corner, x toward blue, y away from the audience, 0..size inches. The 'ftc' frame is
// the official FTC field frame (center origin, rotated 90 degrees); the conversions live in routePlan.ts.
import type { BoxRect } from './placer';
import { frameHeadingToPedro, framePointToPedro, pedroHeadingToFrame, pedroPointToFrame, pedroVectorToFrame, type FieldFrame } from './routePlan';

export type Frame = FieldFrame;
export { frameHeadingToPedro, pedroHeadingToFrame, pedroVectorToFrame };
export type Rotation = 0 | 90 | 180 | 270;
export type Side = 'top' | 'right' | 'bottom' | 'left';

export interface View {
  cx: number; // screen center of the field (CSS px)
  cy: number;
  scale: number; // px per inch
  rot: Rotation; // field rotated counter-clockwise on screen
  mirror: boolean; // flip left/right after rotating
  S: number; // field size, inches
  /**
   * Bands outside the field reserved for the tile labels (letters along the field's y = 0 edge, numbers along its
   * x = 0 edge), when makeView was asked for them and the canvas has room. Absent: the labels go inside the edge.
   */
  tileBand?: { letters: Side; numbers: Side; size: number };
}

const COS: Record<Rotation, number> = { 0: 1, 90: 0, 180: -1, 270: 0 };
const SIN: Record<Rotation, number> = { 0: 0, 90: 1, 180: 0, 270: -1 };

/** The smallest field (px) that still gets outside label bands; smaller fields keep every pixel for the field. */
const MIN_BAND_FIELD = 200;

/** The tile label band (px) the Field widget and the Auto Builder canvas pass to makeView. */
export const FIELD_TILE_BAND = 20;

/**
 * The widest legend box of a route (field/routeLegend.ts drawLegend in one column) with its margins: 8 px to the canvas
 * edge and 6 px to the field.
 */
export const LEGEND_ROOM = 118;

/**
 * The view with the field moved aside for a legend: the free space left and right of the field goes to one side (away
 * from the numbers' band) until the legend has room there. The field keeps its size, and a canvas without free space
 * keeps its view.
 */
export function legendAside(v: View, w: number): View {
  const f = fieldRect(v);
  const right = v.tileBand?.numbers === 'right' || v.tileBand?.letters === 'right';
  const near = right ? w - f.x - f.w : f.x; // free on the side with the band
  const far = right ? f.x : w - f.x - f.w;
  const need = LEGEND_ROOM - far;
  // the band's own side keeps its band
  const keep = v.tileBand && (right || v.tileBand.numbers === 'left' || v.tileBand.letters === 'left') ? v.tileBand.size : 10;
  const by = Math.min(need, near - keep);
  return by > 0 ? { ...v, cx: v.cx + (right ? by : -by) } : v;
}

/**
 * The view for a w x h canvas: the field square as large as fits, `margin` px from the edges. With tileBand > 0 the
 * two sides that carry the tile letters and numbers get a band of that size instead, so the labels sit outside the
 * field (only when the field stays at least MIN_BAND_FIELD px).
 */
export function makeView(w: number, h: number, S: number, rot: Rotation, mirror: boolean, margin = 10, tileBand = 0): View {
  if (tileBand > 0) {
    const probe: View = { cx: 0, cy: 0, scale: 1, rot, mirror, S };
    const letters = sideOf(probe, S / 2, 0);
    const numbers = sideOf(probe, 0, S / 2);
    const m: Record<Side, number> = { top: margin, right: margin, bottom: margin, left: margin };
    m[letters] = Math.max(margin, tileBand);
    m[numbers] = Math.max(margin, tileBand);
    const aw = w - m.left - m.right;
    const ah = h - m.top - m.bottom;
    const side = Math.min(aw, ah);
    if (side >= MIN_BAND_FIELD) return { cx: m.left + aw / 2, cy: m.top + ah / 2, scale: side / S, rot, mirror, S, tileBand: { letters, numbers, size: tileBand } };
  }
  const side = Math.max(10, Math.min(w, h) - margin * 2);
  return { cx: w / 2, cy: h / 2, scale: side / S, rot, mirror, S };
}

/** The screen side of the field edge through a field point on that edge. */
export function sideOf(v: View, x: number, y: number): Side {
  const [sx, sy] = toScreen(v, x, y);
  const dx = sx - v.cx;
  const dy = sy - v.cy;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'bottom' : 'top';
}

/** The field square on screen (CSS px). */
export function fieldRect(v: View): BoxRect {
  const size = v.S * v.scale;
  return { x: v.cx - size / 2, y: v.cy - size / 2, w: size, h: size };
}

/**
 * The anchor point for a box in a corner of the canvas (info box, legend, tool tip): `inset` px from the canvas edge,
 * except on a side with a tile label band, where it stays inside the field so it never covers the labels. On a band at
 * the left or right the box's lines share rows with the band's labels, so it keeps `sideInset` px from the field edge
 * there (default `inset`): enough for its text to stay two em from them.
 */
export function cornerAnchor(v: View, w: number, h: number, corner: 'tl' | 'tr' | 'bl' | 'br', inset = 6, sideInset = inset): [number, number] {
  const f = fieldRect(v);
  const b = v.tileBand;
  const banded = (s: Side) => !!b && (b.letters === s || b.numbers === s);
  const left = corner === 'tl' || corner === 'bl';
  const top = corner === 'tl' || corner === 'tr';
  const x = left ? (banded('left') ? f.x + sideInset : inset) : banded('right') ? f.x + f.w - sideInset : w - inset;
  const y = top ? (banded('top') ? f.y + inset : inset) : banded('bottom') ? f.y + f.h - inset : h - inset;
  return [x, y];
}

/** `sideInset` for a legend: with its 7 px of padding, its text stays two em from the tile labels beside the field. */
export const LEGEND_SIDE_INSET = 10;

/** Field point (pedro inches) -> screen px. */
export function toScreen(v: View, x: number, y: number): [number, number] {
  const u0 = x - v.S / 2;
  const w0 = y - v.S / 2;
  let u = u0 * COS[v.rot] - w0 * SIN[v.rot];
  const w = u0 * SIN[v.rot] + w0 * COS[v.rot];
  if (v.mirror) u = -u;
  return [v.cx + u * v.scale, v.cy - w * v.scale];
}

/** Screen px -> field point (pedro inches). */
export function toField(v: View, sx: number, sy: number): [number, number] {
  let u = (sx - v.cx) / v.scale;
  const w = -(sy - v.cy) / v.scale;
  if (v.mirror) u = -u;
  const x = u * COS[v.rot] + w * SIN[v.rot];
  const y = -u * SIN[v.rot] + w * COS[v.rot];
  return [x + v.S / 2, y + v.S / 2];
}

/** Converts a point from a topic's frame into pedro (headings: frameHeadingToPedro). */
export function fromFrame(frame: Frame | undefined, S: number, x: number, y: number): [number, number] {
  return framePointToPedro(frame, S, x, y);
}
/** Converts a pedro point into the display frame (headings: pedroHeadingToFrame). */
export function toFrame(frame: Frame, S: number, x: number, y: number): [number, number] {
  return pedroPointToFrame(frame, S, x, y);
}

/** Tile name like "C1": letters along x, numbers along y (6 x 6 tiles by default). */
export function tileName(S: number, tiles: number, x: number, y: number): string {
  if (x < 0 || y < 0 || x > S || y > S) return '';
  const t = S / tiles;
  const col = Math.min(tiles - 1, Math.floor(x / t));
  const row = Math.min(tiles - 1, Math.floor(y / t));
  return String.fromCharCode(65 + col) + (row + 1);
}
