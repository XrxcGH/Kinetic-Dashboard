// Field geometry + canvas drawing for the Field widget.  Internally every point is in the "pedro" frame: origin in the
// red alliance wall / audience corner, x toward blue, y away from the audience, 0..size inches.  The 'ftc' frame is
// the official FTC field frame (center origin, rotated 90 degrees); the conversions live in routePlan.ts.
//
// Labels go through one collision-aware layout per frame (Placer, below): every layer registers what it draws (lines,
// dots, footprints, opaque boxes) and asks for its labels with a priority; the placer puts each label at the best free
// spot near its anchor (or drops it), so tile letters, field text, robot labels, and route badges never collide.
//
// Colors are inputs (CONTROLLERS-SPEC 8.3): every helper takes a Palette (and drawOp a token reader for topic colors),
// so the same code draws the screen (paletteFrom(cssVar, ...)) and an export (exportPalette(theme, accent)).  Nothing
// here reads the document's styles; only speedColor (live trails and the Auto Builder) looks at the theme.
import type { DashCanvasOp, FieldOp } from '@shared/protocol';
import { auditDot, auditFrame, auditPath, auditText, canvasAuditOn } from '../lib/canvasAudit';
import { blendOver, parseCanvasColor, resolveCanvasOps, type CanvasPrim } from './canvasOps';
import { monoFont, resolveColorWith, uiFont, withAlpha, type Palette, type TokenReader } from '../lib/canvas';
import { frameHeadingToPedro, framePointToPedro, pedroHeadingToFrame, pedroPointToFrame, pedroVectorToFrame, robotMarksAt, type FieldFrame, type XY } from './routePlan';
import { ESTIMATE_DASH, ESTIMATE_LINE_OPACITY, ESTIMATE_OPACITY } from './poseStyle';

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
   * x = 0 edge), when makeView was asked for them and the canvas has room.  Absent: the labels go inside the edge.
   */
  tileBand?: { letters: Side; numbers: Side; size: number };
}

const COS: Record<Rotation, number> = { 0: 1, 90: 0, 180: -1, 270: 0 };
const SIN: Record<Rotation, number> = { 0: 0, 90: 1, 180: 0, 270: -1 };

/** The smallest field (px) that still gets outside label bands; smaller fields keep every pixel for the field. */
const MIN_BAND_FIELD = 200;

/** The tile label band (px) the Field widget and the Auto Builder canvas pass to makeView. */
export const FIELD_TILE_BAND = 20;

/** Smallest text drawn on a field canvas (px): a label that would need less is left out, never shrunk. */
export const LABEL_MIN_PX = 11;

/**
 * The view for a w x h canvas: the field square as large as fits, `margin` px from the edges.  With tileBand > 0 the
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
function sideOf(v: View, x: number, y: number): Side {
  const [sx, sy] = toScreen(v, x, y);
  const dx = sx - v.cx;
  const dy = sy - v.cy;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'bottom' : 'top';
}

const OUT: Record<Side, [number, number]> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };

/** The field square on screen (CSS px). */
export function fieldRect(v: View): BoxRect {
  const size = v.S * v.scale;
  return { x: v.cx - size / 2, y: v.cy - size / 2, w: size, h: size };
}

/**
 * The anchor point for a box in a corner of the canvas (info box, legend, tool tip): `inset` px from the canvas edge,
 * except on a side with a tile label band, where it stays inside the field so it never covers the labels.  On a band at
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

// ------------------------------------------------------------------------------------------------ label layout

export interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A circle (center and radius, CSS px). */
export interface Circle {
  x: number;
  y: number;
  r: number;
}

/** A label for the placer: a w x h box tried at each candidate corner, best first. */
export interface LabelSpec {
  /** Placement order: higher first (robot label 100, current route step 95, badges 60, field text 30, tiles 10). */
  prio: number;
  w: number;
  h: number;
  /** Candidate top-left corners, best first. */
  cands: readonly (readonly [number, number])[];
  /** A round badge of diameter w: collides as a circle. */
  round?: boolean;
  /** Font size (px) of the text: two labels on one line keep one em apart (same group) or two em (other groups). */
  em?: number;
  group?: string;
  /** The text inside the box (offsets from the box), for that spacing rule; default the whole box. */
  text?: BoxRect;
  /** Cost of each line under the text (a weight-1 structure line).  Default 0.5. */
  lineCost?: number;
  /** Multiplier for soft areas (robot footprints) under the box.  Default 1; 0 = they do not matter. */
  softCost?: number;
  /** The label is dropped when its best spot costs more than this.  Default 4. */
  maxCost?: number;
  /** Never dropped: when no candidate is free it goes to the least crowded one. */
  keep?: boolean;
  /** A leader line from this point to the box center: it must not cross a label placed before. */
  leader?: readonly [number, number];
  /** Draws the label in its box; `crossed`: a line runs under the text, so it needs its chip. */
  draw(box: BoxRect, crossed: boolean): void;
  /** Where the label went (null: dropped). */
  placed?(box: BoxRect | null): void;
}

const OB_BOX = 0; // placed label or opaque box (hard)
const OB_CIRCLE = 1; // dot, badge, shape (hard)
const OB_SEG = 2; // drawn line (cost)
const OB_SOFT = 3; // footprint (cost)

interface Ob {
  k: number;
  // bounds (all kinds)
  x: number;
  y: number;
  w: number;
  h: number;
  /** circle/soft radius; box: padding labels keep from it */
  r: number;
  /** seg/soft weight */
  wt: number;
  // seg end points
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  // label text (box only; em 0 = no spacing rule)
  em: number;
  group: string;
  tx: number;
  ty: number;
  tw: number;
  th: number;
  /** a placed label (box or round badge): leader lines must not cross it */
  lab: boolean;
  stamp: number;
}

function ob(k: number, x: number, y: number, w: number, h: number): Ob {
  return { k, x, y, w, h, r: 0, wt: 1, x0: 0, y0: 0, x1: 0, y1: 0, em: 0, group: '', tx: 0, ty: 0, tw: 0, th: 0, lab: false, stamp: 0 };
}

/** Distance from (px, py) to the segment (x0, y0)-(x1, y1). */
function distToSeg(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / l2)) : 0;
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

const CELL = 48;
/** How far around a candidate the placer looks (covers the two-em spacing rule of 11 px text). */
const REACH = 26;
/** Preference cost per candidate rank (a later candidate wins only when it is clearly better). */
const RANK = 0.12;

/** Liang-Barsky: does the segment touch the rectangle?  (No arrays: it runs for every line near every candidate.) */
function segHitsRect(x0: number, y0: number, x1: number, y1: number, l: number, t: number, r: number, b: number): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let u0 = 0;
  let u1 = 1;
  // the four clip edges in the order left, right, top, bottom: p = -dx, dx, -dy, dy and q = x0 - l, r - x0, y0 - t, b - y0
  for (let i = 0; i < 4; i++) {
    const p = i === 0 ? -dx : i === 1 ? dx : i === 2 ? -dy : dy;
    const q = i === 0 ? x0 - l : i === 1 ? r - x0 : i === 2 ? y0 - t : b - y0;
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const u = q / p;
      if (p < 0) {
        if (u > u1) return false;
        if (u > u0) u0 = u;
      } else {
        if (u < u0) return false;
        if (u < u1) u1 = u;
      }
    }
  }
  return true;
}

function distToRect(px: number, py: number, x: number, y: number, w: number, h: number): number {
  const nx = Math.max(x, Math.min(px, x + w));
  const ny = Math.max(y, Math.min(py, y + h));
  return Math.hypot(nx - px, ny - py);
}

/** A candidate list: top-left corners, best first. */
export type Cands = [number, number][];

/**
 * Writes candidate i of a list, reusing the [x, y] pair already there (lists from Placer.list() keep their pairs
 * from one frame to the next, so a steady frame allocates none); returns i + 1.
 */
export function putCand(out: Cands, i: number, x: number, y: number): number {
  const c = out[i];
  if (c) {
    c[0] = x;
    c[1] = y;
  } else out[i] = [x, y];
  return i + 1;
}

/** ringCands written into `out` from index n (returns the new count; the caller sets out.length). */
export function ringInto(out: Cands, n: number, x: number, y: number, r: number, rings = 4): number {
  for (let ring = 0; ring <= rings; ring++) {
    const dist = ring * (r * 2 + 2);
    const k1 = ring === 0 ? 1 : 8 + ring * 4;
    for (let k = 0; k < k1; k++) {
      const a = -Math.PI / 4 + (k * 2 * Math.PI) / k1;
      n = putCand(out, n, x + Math.cos(a) * dist - r, y + Math.sin(a) * dist - r);
    }
  }
  return n;
}

/** Top-left corners for a 2r badge at rings of free spots around (x, y), nearest first.  With `pl`: a pooled list. */
export function ringCands(x: number, y: number, r: number, rings = 4, pl?: Placer): Cands {
  const out = pl ? pl.list() : [];
  out.length = ringInto(out, 0, x, y, r, rings);
  return out;
}

/** aroundCands written into `out` from index n, leaving out its first `skip` spots (returns the new count). */
export function aroundInto(out: Cands, n: number, cx: number, cy: number, rad: number, w: number, h: number, gap = 3, skip = 0): number {
  for (let e = 0; e < 3; e++) {
    const extra = e * (h + gap);
    const d = rad + gap + extra;
    const dd = (rad + gap) * 0.72 + extra;
    for (let j = 0; j < 8; j++) {
      if (e * 8 + j < skip) continue;
      // above, below, right, left, then the corners: top right, top left, bottom right, bottom left
      const x = j < 2 ? cx - w / 2 : j === 2 ? cx + d : j === 3 ? cx - d - w : j === 4 || j === 6 ? cx + dd : cx - dd - w;
      const y = j === 0 ? cy - d - h : j === 1 ? cy + d : j < 4 ? cy - h / 2 : j < 6 ? cy - dd - h : cy + dd;
      n = putCand(out, n, x, y);
    }
  }
  return n;
}

/**
 * Top-left corners for a w x h label around a circle (cx, cy, rad): above, below, right, left, the four corners,
 * then the same one and two steps further out.  With `pl`: a pooled list (valid for this frame).
 */
export function aroundCands(cx: number, cy: number, rad: number, w: number, h: number, gap = 3, pl?: Placer): Cands {
  const out = pl ? pl.list() : [];
  out.length = aroundInto(out, 0, cx, cy, rad, w, h, gap);
  return out;
}

/**
 * Top-left corners for a w x h label that belongs ON its anchor (field text like "HIVE"): centered first, then nudged
 * a little, then moved off by a line or its width, so it stays next to what it names.  With `pl`: a pooled list.
 */
export function anchorCands(ax: number, ay: number, w: number, h: number, pl?: Placer): Cands {
  const out = pl ? pl.list() : [];
  const x = ax - w / 2;
  const y = ay - h / 2;
  const dy = h + 2;
  const nx = Math.min(w / 3, 12);
  let n = 0;
  n = putCand(out, n, x, y);
  n = putCand(out, n, x - nx, y);
  n = putCand(out, n, x + nx, y);
  n = putCand(out, n, x, y + dy);
  n = putCand(out, n, x, y - dy);
  n = putCand(out, n, x - nx, y + dy);
  n = putCand(out, n, x + nx, y + dy);
  n = putCand(out, n, x - nx, y - dy);
  n = putCand(out, n, x + nx, y - dy);
  n = putCand(out, n, ax + 6, y);
  n = putCand(out, n, ax - w - 6, y);
  n = putCand(out, n, x, y + 2 * dy);
  n = putCand(out, n, x, y - 2 * dy);
  out.length = n;
  return out;
}

interface TextSize {
  /** the width the text takes: its advance or its ink, whichever is wider (an italic or a wide glyph can overhang) */
  w: number;
  /** ink left of the drawing point (draw at x + left so the ink starts at x) */
  left: number;
  /** font ascent and descent (the same for every text in one font, so labels share a baseline) */
  asc: number;
  desc: number;
}

const sizeCache = new Map<string, TextSize>();
// Widths measured before a web font finished loading belong to the fallback font: forget them once fonts load.
if (typeof document !== 'undefined' && document.fonts?.addEventListener) document.fonts.addEventListener('loadingdone', () => sizeCache.clear());

/** Width and font height of a text in the context's current font (cached: the draw loop runs every frame). */
export function textSize(ctx: CanvasRenderingContext2D, text: string): TextSize {
  const key = ctx.font + '\u0000' + text;
  let s = sizeCache.get(key);
  if (!s) {
    // measured left-aligned (the ink offsets depend on the alignment), whatever the caller had set
    const align = ctx.textAlign;
    ctx.textAlign = 'left';
    const m = ctx.measureText(text);
    ctx.textAlign = align;
    const px = parseFloat(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1] ?? '12') || 12;
    const left = Math.max(0, m.actualBoundingBoxLeft || 0);
    const ink = left + (m.actualBoundingBoxRight || 0);
    s = { w: Math.ceil(Math.max(m.width, ink)), left, asc: m.fontBoundingBoxAscent || px * 0.92, desc: m.fontBoundingBoxDescent || px * 0.25 };
    // only cache once the fonts are in (a width of the fallback font would stick)
    if (typeof document !== 'undefined' && document.fonts && document.fonts.status !== 'loaded') return s;
    if (sizeCache.size > 800) sizeCache.clear();
    sizeCache.set(key, s);
  }
  return s;
}

/** One-line chip label: the box size for a text in `font`, with padding. */
export function chipBox(ctx: CanvasRenderingContext2D, font: string, text: string, padX = 4, padY = 2): { w: number; h: number; text: BoxRect; size: TextSize } {
  ctx.font = font;
  const s = textSize(ctx, text);
  const th = s.asc + s.desc;
  return { w: s.w + padX * 2, h: th + padY * 2, text: { x: padX, y: padY, w: s.w, h: th }, size: s };
}

export interface ChipStyle {
  font: string;
  color: string;
  /** Chip fill (drawn at 0.92 opacity) or null for no chip. */
  bg: string | null;
  /** Chip border (1 px), optional. */
  border?: string;
  /** Halo stroke behind the text when there is no chip. */
  halo?: string;
  padX?: number;
  padY?: number;
  radius?: number;
  /** Who drew it, for the UI audit registry ('field:op', 'route:label', ...). */
  src: string;
  /** Opacity of the chip border (a done route step is faded; its text comes in a muted color, so it stays AA). */
  alpha?: number;
}

/** Draws a one-line label in its box: on a rounded chip (lines under it stay under it), or plain with a halo. */
export function drawChipText(ctx: CanvasRenderingContext2D, text: string, box: BoxRect, st: ChipStyle) {
  const padX = st.padX ?? 4;
  const padY = st.padY ?? 2;
  ctx.save();
  // labels are drawn at the placer's flush, after every layer: set every state they use
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.font = st.font;
  const s = textSize(ctx, text);
  if (st.bg) {
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, box.w, box.h, Math.min(st.radius ?? 5, box.h / 2));
    // the chip stays opaque (a line under it must not show through the text); a faded label fades its border only
    ctx.fillStyle = withAlpha(st.bg, 0.92);
    ctx.fill();
    ctx.globalAlpha = st.alpha ?? 1;
    if (st.border) {
      ctx.strokeStyle = st.border;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const x = box.x + padX + s.left;
  const y = box.y + padY + s.asc;
  if (!st.bg && st.halo) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = st.halo;
    ctx.strokeText(text, x, y);
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = st.color;
  ctx.fillText(text, x, y);
  auditText(ctx, text, x, y, st.src);
  if (drawingRecord && !drawingRecord.text) {
    drawingRecord.text = text;
    drawingRecord.src = st.src;
  }
  ctx.restore();
}

/** A label the placer placed, for the parity check (CONTROLLERS-SPEC 8.3): its box and, when drawn as a chip, its text. */
export interface PlacedBox {
  /** The audit name of the chip (drawChipText's src), else the label's group. */
  src: string;
  /** The chip's text ('' for a label drawn without drawChipText, such as a route badge). */
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Dev builds keep the placed labels (Placer.placedBoxes); production keeps nothing. */
const RECORD_PLACED = import.meta.env.DEV;
/** The record of the label being drawn right now: drawChipText fills in its text and src. */
let drawingRecord: PlacedBox | null = null;

/**
 * The label layout of one frame.  Layers register what they draw (line, path, block, box, soft) and ask for labels
 * (label); a placer made with { deferred: true } places and draws the labels at flush(), highest priority first, after
 * every layer has registered its shapes; otherwise each label is placed and drawn at once (in call order).  A uniform
 * grid keeps the lookups cheap: this runs every animation frame.
 *
 * A widget that draws every frame keeps one placer and calls reset(w, h) at the start of each frame: the grid, the
 * obstacle records, the label queue, and the candidate lists from list() are reused, so a steady frame allocates almost
 * nothing here.  A placer made for one frame (the Auto Builder) works as before.
 */
export class Placer {
  readonly deferred: boolean;
  private cols = 1;
  private rowsN = 1;
  /** Grid cells: the obstacles in cell i are grid[i][0 .. cnt[i] - 1] (entries past the count are stale). */
  private readonly grid: Ob[][] = [];
  private cnt = new Int32Array(0);
  /** Obstacle records, reused frame to frame: obs[0 .. obN - 1] are in use. */
  private readonly obs: Ob[] = [];
  private obN = 0;
  /** Candidate lists handed out by list() this frame. */
  private readonly lists: Cands[] = [];
  private listN = 0;
  /** Scratch: the obstacles near the box asked last (gather). */
  private readonly hits: Ob[] = [];
  private stamp = 1;
  /** Queued labels, highest priority first (in call order within a priority): queue[0 .. qN - 1]. */
  private readonly queue: (LabelSpec | undefined)[] = [];
  private qN = 0;
  private readonly post: ((() => void) | undefined)[] = [];
  private postN = 0;
  private flushing = false;
  /** Dev builds: every label placed since the last reset (placedBoxes). */
  private readonly placed: PlacedBox[] = [];
  // evaluate()'s result (fields, not an object per candidate)
  private evHard = 0;
  /** Of evHard: the spot covers a label placed before, a badge, or an opaque box (not just near one, or on a mark). */
  private evCover = 0;
  private evCost = 0;
  private evCrossed = false;
  /** Canvas size in CSS px (set by the constructor and reset). */
  w: number;
  h: number;

  constructor(w: number, h: number, opts: { deferred?: boolean } = {}) {
    this.deferred = !!opts.deferred;
    this.w = w;
    this.h = h;
    this.reset(w, h);
  }

  /** Starts a new frame of w x h CSS px: forgets every obstacle, label, and candidate list of the last one. */
  reset(w: number, h: number): this {
    this.w = w;
    this.h = h;
    this.cols = Math.max(1, Math.ceil(w / CELL));
    this.rowsN = Math.max(1, Math.ceil(h / CELL));
    const n = this.cols * this.rowsN;
    while (this.grid.length < n) this.grid.push([]);
    if (this.cnt.length < n) this.cnt = new Int32Array(Math.max(n, this.cnt.length * 2));
    else this.cnt.fill(0, 0, n);
    this.obN = 0;
    this.listN = 0;
    // let go of the last frame's draw callbacks (they hold its canvas state); the slots stay
    for (let i = 0; i < this.qN; i++) this.queue[i] = undefined;
    for (let i = 0; i < this.postN; i++) this.post[i] = undefined;
    this.qN = 0;
    this.postN = 0;
    this.flushing = false;
    this.placed.length = 0;
    return this;
  }

  /**
   * The labels placed since the last reset, in placing order, with the text and audit name of each chip (dev builds
   * only; [] in production).  The parity check (field/fieldParity.dev.ts) compares the widget path and the export path
   * with it.
   */
  placedBoxes(): PlacedBox[] {
    return RECORD_PLACED ? this.placed.map((b) => ({ ...b })) : [];
  }

  /**
   * A candidate list for one label of this frame: fill it with putCand, ringInto, or aroundInto and set its length.
   * The next frame reuses it after reset(), so it belongs to the one label it was made for.
   */
  list(): Cands {
    let l = this.lists[this.listN];
    if (!l) this.lists.push((l = []));
    this.listN++;
    return l;
  }

  private ob(k: number, x: number, y: number, w: number, h: number): Ob {
    let o = this.obs[this.obN];
    if (!o) this.obs.push((o = ob(k, x, y, w, h)));
    else {
      o.k = k;
      o.x = x;
      o.y = y;
      o.w = w;
      o.h = h;
      o.r = 0;
      o.wt = 1;
      o.x0 = o.y0 = o.x1 = o.y1 = 0;
      o.em = 0;
      o.group = '';
      o.tx = o.ty = o.tw = o.th = 0;
      o.lab = false;
      o.stamp = 0;
    }
    this.obN++;
    return o;
  }

  private add(o: Ob) {
    const pad = o.k === OB_BOX ? o.r : 0;
    const c0 = Math.max(0, Math.floor((o.x - pad) / CELL));
    const c1 = Math.min(this.cols - 1, Math.floor((o.x + o.w + pad) / CELL));
    const r0 = Math.max(0, Math.floor((o.y - pad) / CELL));
    const r1 = Math.min(this.rowsN - 1, Math.floor((o.y + o.h + pad) / CELL));
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const i = r * this.cols + c;
        this.grid[i][this.cnt[i]++] = o;
      }
  }

  /** The obstacles near the rectangle, each once, into this.hits[0 .. n - 1]; returns n. */
  private gather(x: number, y: number, w: number, h: number): number {
    const st = ++this.stamp;
    const out = this.hits;
    let n = 0;
    const c0 = Math.max(0, Math.floor(x / CELL));
    const c1 = Math.min(this.cols - 1, Math.floor((x + w) / CELL));
    const r0 = Math.max(0, Math.floor(y / CELL));
    const r1 = Math.min(this.rowsN - 1, Math.floor((y + h) / CELL));
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const i = r * this.cols + c;
        const cell = this.grid[i];
        for (let j = 0, m = this.cnt[i]; j < m; j++) {
          const o = cell[j];
          if (o.stamp === st) continue;
          o.stamp = st;
          out[n++] = o;
        }
      }
    return n;
  }

  // ---- obstacles

  /** Reserves a circle (a shape, dot, badge, arrowhead): labels and badges stay off it. */
  block(x: number, y: number, r: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const o = this.ob(OB_CIRCLE, x - r, y - r, 2 * r, 2 * r);
    o.r = r;
    this.add(o);
  }

  /** A drawn line labels should rather not sit on; wt: how much it matters (1 = a structure line, less = a faint seam). */
  line(x0: number, y0: number, x1: number, y1: number, wt = 1) {
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;
    const o = this.ob(OB_SEG, Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    o.x0 = x0;
    o.y0 = y0;
    o.x1 = x1;
    o.y1 = y1;
    o.wt = wt;
    this.add(o);
  }

  /** The sides of a polyline [x0, y0, x1, y1, ...] in screen px. */
  path(pts: readonly number[], close: boolean, wt = 1) {
    const n = pts.length >> 1;
    for (let i = 0; i + 1 < n; i++) this.line(pts[2 * i], pts[2 * i + 1], pts[2 * i + 2], pts[2 * i + 3], wt);
    if (close && n > 2) this.line(pts[2 * n - 2], pts[2 * n - 1], pts[0], pts[1], wt);
  }

  /** An opaque box (info box, legend, a tag): labels keep `pad` px away. */
  box(r: BoxRect | null, pad = 2) {
    if (!r) return;
    const o = this.ob(OB_BOX, r.x, r.y, r.w, r.h);
    o.r = pad;
    this.add(o);
  }

  /** An area labels should rather not cover (a robot footprint): each label on it costs wt (times its softCost). */
  soft(x: number, y: number, r: number, wt = 5) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !(r > 0)) return;
    const o = this.ob(OB_SOFT, x - r, y - r, 2 * r, 2 * r);
    o.r = r;
    o.wt = wt;
    this.add(o);
  }

  /**
   * Whether a line registered so far runs through the box, or a soft area (a robot footprint) reaches into it.  For a
   * label placed early that paints at flush (a tile label in its band): by then every layer has registered its shapes.
   */
  runsUnder(r: BoxRect): boolean {
    const n = this.gather(r.x, r.y, r.w, r.h);
    for (let i = 0; i < n; i++) {
      const o = this.hits[i];
      if (o.k === OB_SEG && segHitsRect(o.x0, o.y0, o.x1, o.y1, r.x + 0.5, r.y + 0.5, r.x + r.w - 0.5, r.y + r.h - 0.5)) return true;
      if (o.k === OB_SOFT && distToRect(o.x + o.r, o.y + o.r, r.x, r.y, r.w, r.h) < o.r) return true;
    }
    return false;
  }

  /** How crowded a box is (for choosing a corner): dots, shapes, labels, and boxes under it, plus soft areas. */
  areaCost(r: BoxRect): number {
    let cost = 0;
    const n = this.gather(r.x, r.y, r.w, r.h);
    for (let i = 0; i < n; i++) {
      const o = this.hits[i];
      if (o.k === OB_SEG) continue;
      if (o.k === OB_BOX) {
        if (r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y) cost += o.lab ? 6 : 2; // a hidden name is worse than a few covered dots
      } else if (distToRect(o.x + o.w / 2, o.y + o.h / 2, r.x, r.y, r.w, r.h) < o.r) cost += o.k === OB_SOFT ? o.wt : 1;
    }
    return cost;
  }

  // ---- labels

  /** Asks for a label: placed now, or at flush() for a deferred placer. */
  label(s: LabelSpec) {
    if (!this.deferred || this.flushing) {
      this.run(s);
      return;
    }
    // kept sorted as it fills: highest priority first, in call order within a priority
    const q = this.queue;
    let i = this.qN++;
    while (i > 0 && q[i - 1]!.prio < s.prio) {
      q[i] = q[i - 1];
      i--;
    }
    q[i] = s;
  }

  /** Places and draws a label right away, also in a deferred placer (tile labels in their own band). */
  now(s: LabelSpec) {
    this.run(s);
  }

  /** Places and draws the queued labels, highest priority first. */
  flush() {
    const n = this.qN;
    const pn = this.postN;
    this.qN = 0;
    this.postN = 0;
    this.flushing = true;
    try {
      for (let i = 0; i < pn; i++) {
        const fn = this.post[i]!;
        this.post[i] = undefined;
        fn();
      }
      for (let i = 0; i < n; i++) {
        const s = this.queue[i]!;
        this.queue[i] = undefined;
        this.run(s);
      }
    } finally {
      this.flushing = false;
    }
  }

  /**
   * Draws fn at flush, before the queued labels (so on top of every layer drawn after the call); at once in an
   * immediate placer.  For labels whose spot is reserved early (tile labels in their band) but that later layers (a
   * robot's odometry ring, a footprint) must not paint over.
   */
  drawLater(fn: () => void) {
    // dev builds: the label that asked for it keeps its record while it paints (placedBoxes gets the chip's text)
    const rec = drawingRecord;
    const paint = rec
      ? () => {
          const prev = drawingRecord;
          drawingRecord = rec;
          try {
            fn();
          } finally {
            drawingRecord = prev;
          }
        }
      : fn;
    if (this.deferred && !this.flushing) this.post[this.postN++] = paint;
    else paint();
  }

  private run(s: LabelSpec) {
    const box = this.place(s);
    if (box) {
      if (RECORD_PLACED) {
        const rec: PlacedBox = { src: s.group ?? '', text: '', x: box.x, y: box.y, w: box.w, h: box.h };
        this.placed.push(rec);
        const prev = drawingRecord;
        drawingRecord = rec;
        try {
          s.draw(box, this.evCrossed);
        } finally {
          drawingRecord = prev;
        }
      } else s.draw(box, this.evCrossed);
    }
    s.placed?.(box);
  }

  /** Scores a candidate spot into evHard (hard collisions), evCost, and evCrossed (a line runs under the text). */
  private evaluate(s: LabelSpec, x: number, y: number) {
    const w = s.w;
    const h = s.h;
    const round = !!s.round;
    const rr = w / 2;
    const cx = x + rr;
    const cy = y + h / 2;
    const t = s.text;
    const tx = t ? x + t.x : x;
    const ty = t ? y + t.y : y;
    const tw = t ? t.w : w;
    const th = t ? t.h : h;
    const em = s.em ?? 0;
    const group = s.group ?? '';
    const lineCost = s.lineCost ?? 0.5;
    const softCost = s.softCost ?? 1;
    let hard = 0;
    let cover = 0;
    let cost = 0;
    let crossed = false;
    const hits = this.hits;
    const n = this.gather(x - REACH, y - REACH, w + 2 * REACH, h + 2 * REACH);
    for (let i = 0; i < n; i++) {
      const o = hits[i];
      switch (o.k) {
        case OB_BOX: {
          const g = Math.max(2, o.r);
          const hit = round ? distToRect(cx, cy, o.x, o.y, o.w, o.h) < rr + g : x < o.x + o.w + g && x + w + g > o.x && y < o.y + o.h + g && y + h + g > o.y;
          if (hit) {
            hard++;
            if (round ? distToRect(cx, cy, o.x, o.y, o.w, o.h) < rr : x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y) cover++;
            break;
          }
          if (em > 0 && o.em > 0) {
            const dx = Math.max(o.tx - (tx + tw), tx - (o.tx + o.tw), 0);
            const dy = Math.max(o.ty - (ty + th), ty - (o.ty + o.th), 0);
            const shared = dy === 0 && Math.min(ty + th, o.ty + o.th) - Math.max(ty, o.ty) >= 0.5 * Math.min(th, o.th);
            const need = shared ? (o.group && o.group === group ? 1 : 2) * Math.max(em, o.em) : 4;
            if (Math.hypot(dx, dy) < need) hard++;
          }
          break;
        }
        case OB_CIRCLE: {
          const ocx = o.x + o.r;
          const ocy = o.y + o.r;
          const d = round ? Math.hypot(cx - ocx, cy - ocy) - rr : distToRect(ocx, ocy, x, y, w, h);
          if (d < o.r + 1.5) hard++;
          if (o.lab && d < o.r) cover++;
          break;
        }
        case OB_SEG:
          if (segHitsRect(o.x0, o.y0, o.x1, o.y1, tx + 0.5, ty + 0.5, tx + tw - 0.5, ty + th - 0.5)) {
            crossed = true;
            cost += lineCost * o.wt;
          }
          break;
        case OB_SOFT:
          if (softCost > 0 && distToRect(o.x + o.r, o.y + o.r, x, y, w, h) < o.r) cost += o.wt * softCost;
          break;
      }
    }
    if (s.leader) {
      const lx = s.leader[0];
      const ly = s.leader[1];
      const ex = round ? cx : x + w / 2;
      const ey = cy;
      const m = this.gather(Math.min(lx, ex), Math.min(ly, ey), Math.abs(ex - lx), Math.abs(ey - ly));
      for (let i = 0; i < m; i++) {
        const o = hits[i];
        // a leader crosses no label, badge, or box (info box, legend); shapes and lines it may
        if (o.k === OB_BOX ? false : !o.lab) continue;
        if (o.k === OB_BOX ? segHitsRect(lx, ly, ex, ey, o.x - 1, o.y - 1, o.x + o.w + 1, o.y + o.h + 1) : distToSeg(o.x + o.r, o.y + o.r, lx, ly, ex, ey) < o.r + 1) hard++;
      }
    }
    this.evHard = hard;
    this.evCover = cover;
    this.evCost = cost;
    this.evCrossed = crossed;
  }

  /** The label's box (null: dropped); evCrossed then says whether a line runs under its text. */
  private place(s: LabelSpec): BoxRect | null {
    // the best free spot, and (for a label that is never dropped) the least bad taken one
    let has = false;
    let bx = 0;
    let by = 0;
    let bCost = 0;
    let bCrossed = false;
    let hasFb = false;
    let fx = 0;
    let fy = 0;
    let fCost = 0;
    let fCrossed = false;
    const cands = s.cands;
    for (let i = 0; i < cands.length; i++) {
      if (has && bCost <= i * RANK) break; // nothing later can beat it
      const x = cands[i][0];
      const y = cands[i][1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < 1 || y < 1 || x + s.w > this.w - 1 || y + s.h > this.h - 1) continue;
      this.evaluate(s, x, y);
      const cost = this.evCost + i * RANK;
      if (this.evHard === 0) {
        if (!has || cost < bCost) {
          has = true;
          bx = x;
          by = y;
          bCost = cost;
          bCrossed = this.evCrossed;
        }
      } else if (s.keep) {
        // a label that must be shown sits on a dot or a line before it covers a label placed before it (a higher
        // priority one: the robot's own label under a vision pose's) or an opaque box, which would hide that text
        const fc = cost + this.evHard * 10 + this.evCover * 1000;
        if (!hasFb || fc < fCost) {
          hasFb = true;
          fx = x;
          fy = y;
          fCost = fc;
          fCrossed = this.evCrossed;
        }
      }
    }
    let ax: number;
    let ay: number;
    let crossed: boolean;
    if (has && (bCost <= (s.maxCost ?? 4) || s.keep)) {
      ax = bx;
      ay = by;
      crossed = bCrossed;
    } else if (s.keep && hasFb) {
      ax = fx;
      ay = fy;
      crossed = fCrossed;
    } else if (s.keep && cands.length) {
      ax = Math.min(Math.max(cands[0][0], 1), Math.max(1, this.w - s.w - 1));
      ay = Math.min(Math.max(cands[0][1], 1), Math.max(1, this.h - s.h - 1));
      crossed = true;
    } else {
      this.evCrossed = false;
      return null;
    }
    // a new box for every label: callers may keep it (the route hover targets)
    const box = { x: ax, y: ay, w: s.w, h: s.h };
    if (s.round) {
      const o = this.ob(OB_CIRCLE, ax, ay, s.w, s.w);
      o.r = s.w / 2;
      o.lab = true;
      this.add(o);
    } else {
      const o = this.ob(OB_BOX, ax, ay, s.w, s.h);
      o.r = 2;
      o.lab = true;
      o.em = s.em ?? 0;
      o.group = s.group ?? '';
      const t = s.text;
      o.tx = t ? ax + t.x : ax;
      o.ty = t ? ay + t.y : ay;
      o.tw = t ? t.w : s.w;
      o.th = t ? t.h : s.h;
      this.add(o);
    }
    if (s.leader) this.line(s.leader[0], s.leader[1], ax + s.w / 2, ay + s.h / 2, 1);
    this.evCrossed = crossed;
    return box;
  }
}

// ------------------------------------------------------------------------------------------------ colors

/**
 * [r, g, b] (0 to 255) of a CSS color written as #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), or rgba(); null for anything
 * else (named colors, hsl(), color-mix()).  The alpha of #rgba and #rrggbbaa is dropped: readableInk returns an opaque
 * color, so only the color itself counts (FieldDraw and FTC Dashboard drawings send #rrggbbaa).  Self-contained (no
 * module names inside), so tests/rgbOf.test.mjs can load it from this file's text.
 */
export function rgbOf(c: string): [number, number, number] | null {
  const s = c.trim();
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = h.split('').map((ch) => ch + ch).join('');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const f = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  return f ? [+f[1], +f[2], +f[3]] : null;
}

function luminance([r, g, b]: [number, number, number]): number {
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

const readableCache = new Map<string, string>();

/**
 * The color moved toward `ink` (the theme text color) just enough for `min`:1 contrast on `bg`, so a field drawing's
 * own label colors stay readable (WCAG AA) on the label chips in both themes.  Unparseable colors become `ink`.
 */
export function readableInk(color: string, bg: string, ink: string, min = 4.5): string {
  const key = `${color}|${bg}|${ink}|${min}`;
  const hit = readableCache.get(key);
  if (hit) return hit;
  const c = rgbOf(color);
  const b = rgbOf(bg);
  const k = rgbOf(ink);
  let out = ink;
  if (c && b && k) {
    const lb = luminance(b);
    const ratio = (x: [number, number, number]) => {
      const l = luminance(x);
      return (Math.max(l, lb) + 0.05) / (Math.min(l, lb) + 0.05);
    };
    for (let i = 0; i <= 10; i++) {
      const f = i / 10;
      const m: [number, number, number] = [0, 1, 2].map((j) => Math.round(c[j] + (k[j] - c[j]) * f)) as [number, number, number];
      if (ratio(m) >= min || i === 10) {
        out = `rgb(${m[0]},${m[1]},${m[2]})`;
        break;
      }
    }
  }
  if (readableCache.size > 200) readableCache.clear();
  readableCache.set(key, out);
  return out;
}

// ------------------------------------------------------------------------------------------------ drawing

/** The canvas size in CSS px from its backing store and transform (no layout read inside the draw loop). */
function canvasCss(ctx: CanvasRenderingContext2D): [number, number] {
  const tf = ctx.getTransform();
  return [ctx.canvas.width / (Math.abs(tf.a) || 1), ctx.canvas.height / (Math.abs(tf.d) || 1)];
}

/**
 * The tile field on the purple surfaces of the theme: rounded corners, two tile tones, hairline tile seams, the
 * origin and axes of the readout frame, and the tile letters and numbers (outside the field when the view has label
 * bands).  With a placer, the structure is registered and the labels are asked for there (drawn at its flush when it
 * is deferred); without one they are laid out among themselves and drawn at once.
 */
export function drawField(ctx: CanvasRenderingContext2D, v: View, tiles: number, P: Palette, frame: Frame = 'pedro', placer?: Placer) {
  const S = v.S;
  const f = fieldRect(v);
  const { x: left, y: top, w: size } = f;
  // Gently rounded like the cards; square when the corner radius setting is 0.
  const radius = P.radius <= 0 ? 0 : Math.max(3, Math.min(10, size * 0.025, P.radius + 2));
  auditFrame(ctx); // dev-only label registry for npm run audit:ui (no-op unless the audit runs)
  const [cw, ch] = canvasCss(ctx);
  const pl = placer ?? new Placer(cw, ch);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, size, size, radius);
  ctx.clip();
  ctx.fillStyle = P.fieldBg;
  ctx.fillRect(left, top, size, size);
  const t = S / tiles;
  ctx.fillStyle = P.fieldTile;
  for (let i = 0; i < tiles; i++)
    for (let j = 0; j < tiles; j++) {
      if ((i + j) % 2) continue;
      poly(ctx, v, [i * t, j * t, (i + 1) * t, j * t, (i + 1) * t, (j + 1) * t, i * t, (j + 1) * t]);
      ctx.fill();
    }
  ctx.strokeStyle = P.fieldLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < tiles; i++) {
    line(ctx, v, i * t, 0, i * t, S);
    line(ctx, v, 0, i * t, S, i * t);
    pl.line(...toScreen(v, i * t, 0), ...toScreen(v, i * t, S), 0.4);
    pl.line(...toScreen(v, 0, i * t), ...toScreen(v, S, i * t), 0.4);
  }
  ctx.stroke();
  ctx.restore();
  ctx.lineWidth = 2;
  ctx.strokeStyle = P.borderStrong;
  ctx.beginPath();
  ctx.roundRect(left, top, size, size, radius);
  ctx.stroke();
  pl.path([left, top, left + size, top, left + size, top + size, left, top + size], true, 1);

  // Tile letters and numbers first: in their bands they are placed right away (nothing else may go there), inside the
  // field they are the lowest priority label and go last.
  drawTileLabels(ctx, v, tiles, P, pl);

  // origin + axes of the readout frame, so the orientation is always clear (Pedro: in the corner; FTC: at the center)
  const band = v.tileBand;
  const len = Math.min(18, S / 6);
  const at = (fx: number, fy: number) => toScreen(v, ...fromFrame(frame, S, fx, fy));
  const [ox, oy] = at(0, 0);
  const [ax, ay] = at(len, 0);
  const [bx, by] = at(0, len);
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  arrow(ctx, ox, oy, ax, ay, P.stop);
  arrow(ctx, ox, oy, bx, by, P.go);
  ctx.lineCap = 'butt';
  pl.line(ox, oy, ax, ay, 1);
  pl.line(ox, oy, bx, by, 1);
  pl.block(ax, ay, 4);
  pl.block(bx, by, 4);
  const axisFont = uiFont(LABEL_MIN_PX, 700);
  const axisLabel = (text: string, tx: number, ty: number, color: string) => {
    const b = chipBox(ctx, axisFont, text, 3, 1);
    // beside the arrow tip, on the field side first (Pedro: the arrows run along the field border)
    const ux = tx - ox;
    const uy = ty - oy;
    const ul = Math.hypot(ux, uy) || 1;
    const dx = ux / ul;
    const dy = uy / ul;
    let nx = -dy;
    let ny = dx;
    if (nx * (v.cx - tx) + ny * (v.cy - ty) < 0) {
      nx = -nx;
      ny = -ny;
    }
    const off = Math.max(b.w, b.h) / 2 + 4;
    const mid = len * 0.45 * v.scale;
    const cands = pl.list();
    let n = 0;
    // each spot is the box centered on a point; with label bands the glyphs stay on the field (the bands are for the
    // tile letters and numbers)
    const c = (px: number, py: number) => {
      const x0 = px - b.w / 2;
      const y0 = py - b.h / 2;
      if (!band || (x0 >= f.x + 1 && y0 >= f.y + 1 && x0 + b.w <= f.x + f.w - 1 && y0 + b.h <= f.y + f.h - 1)) n = putCand(cands, n, x0, y0);
    };
    c(tx - dx * 3 + nx * off, ty - dy * 3 + ny * off);
    c(tx + dx * (off + 2), ty + dy * (off + 2));
    c(tx + dx * off + nx * off, ty + dy * off + ny * off);
    c(tx - dx * mid + nx * off, ty - dy * mid + ny * off);
    c(tx - dx * 3 - nx * off, ty - dy * 3 - ny * off);
    c(tx + dx * (off + 2) + nx * off * 2, ty + dy * (off + 2) + ny * off * 2);
    cands.length = n;
    pl.label({
      prio: 15,
      w: b.w,
      h: b.h,
      text: b.text,
      em: LABEL_MIN_PX,
      group: 'axis',
      cands,
      lineCost: 1,
      // dropped only when every spot is taken (a tiny field): the arrows' directions and the hover readout remain
      maxCost: 8,
      draw: (box, crossed) =>
        drawChipText(ctx, text, box, { font: axisFont, color, bg: crossed ? P.panel : null, halo: P.fieldBg, padX: 3, padY: 1, src: 'field:axis' }),
    });
  };
  axisLabel('x', ax, ay, P.stop);
  axisLabel('y', bx, by, P.go);
}

/** The tile letters and numbers (see drawField). */
function drawTileLabels(ctx: CanvasRenderingContext2D, v: View, tiles: number, P: Palette, pl: Placer) {
  const S = v.S;
  const f = fieldRect(v);
  const t = S / tiles;
  const band = v.tileBand;
  const tilePx = t * v.scale;
  if (band ? tilePx >= 24 : tilePx > 34) {
    const font = uiFont(LABEL_MIN_PX, 600);
    const tileLabel = (text: string, fx: number, fy: number, side: Side, group: string) => {
      const b = chipBox(ctx, font, text, 3, 1);
      const [ex, ey] = toScreen(v, fx, fy); // the point on the field edge
      const [ox2, oy2] = OUT[side];
      const cands = pl.list();
      if (band) {
        // centered in the band
        const d = band.size / 2;
        putCand(cands, 0, ex + ox2 * d - b.w / 2, ey + oy2 * d - b.h / 2);
      } else {
        const din = Math.max(b.w, b.h) / 2 + 5;
        putCand(cands, 0, ex - ox2 * din - b.w / 2, ey - oy2 * din - b.h / 2);
      }
      cands.length = 1;
      (band ? pl.now : pl.label).call(pl, {
        prio: 10,
        w: b.w,
        h: b.h,
        text: b.text,
        em: LABEL_MIN_PX,
        group,
        cands,
        lineCost: 1,
        maxCost: 2,
        draw: (box, crossed) => {
          const inside = box.x + box.w > f.x && box.x < f.x + f.w && box.y + box.h > f.y && box.y < f.y + f.h;
          // In the band: drawn at the flush, over anything a later layer runs across the band (a robot's odometry
          // ring, a footprint at the field edge), with a halo in the stage color so such a line never cuts a glyph.
          // When such a line or footprint does run under the label, it goes on a chip in the stage color instead, like
          // a crossed label on the field (the halo alone still leaves the line under the letter).
          const paint = () =>
            drawChipText(ctx, text, box, {
              font,
              color: P.muted,
              bg: inside ? (crossed ? P.panel : null) : band && pl.runsUnder(box) ? P.bg2 : null,
              halo: inside ? P.fieldBg : P.bg2,
              padX: 3,
              padY: 1,
              src: 'field:tile',
            });
          if (band) pl.drawLater(paint);
          else paint();
        },
      });
    };
    const letters = band?.letters ?? sideOf(v, S / 2, 0);
    const numbers = band?.numbers ?? sideOf(v, 0, S / 2);
    for (let i = 0; i < tiles; i++) {
      tileLabel(String.fromCharCode(65 + i), (i + 0.5) * t, 0, letters, 'tile:x');
      tileLabel(String(i + 1), 0, (i + 0.5) * t, numbers, 'tile:y');
    }
  }
  // The bands belong to the tile labels: every other label stays out of them (on the field, next to what it names).
  if (band) {
    for (const side of [band.letters, band.numbers]) {
      const sz = band.size;
      const r: BoxRect =
        side === 'top' ? { x: f.x, y: f.y - sz, w: f.w, h: sz - 2 }
        : side === 'bottom' ? { x: f.x, y: f.y + f.h + 2, w: f.w, h: sz - 2 }
        : side === 'left' ? { x: f.x - sz, y: f.y, w: sz - 2, h: f.h }
        : { x: f.x + f.w + 2, y: f.y, w: sz - 2, h: f.h };
      pl.box(r, 0);
    }
  }
}

function line(ctx: CanvasRenderingContext2D, v: View, ax: number, ay: number, bx: number, by: number) {
  const [x0, y0] = toScreen(v, ax, ay);
  const [x1, y1] = toScreen(v, bx, by);
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
}

export function poly(ctx: CanvasRenderingContext2D, v: View, pts: number[], close = true) {
  ctx.beginPath();
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const [sx, sy] = toScreen(v, pts[i], pts[i + 1]);
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  if (close) ctx.closePath();
}

export function arrow(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, head = 7) {
  const a = Math.atan2(y1 - y0, x1 - x0);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - head * Math.cos(a - 0.45), y1 - head * Math.sin(a - 0.45));
  ctx.lineTo(x1 - head * Math.cos(a + 0.45), y1 - head * Math.sin(a + 0.45));
  ctx.closePath();
  ctx.fill();
}

export interface RobotStyle {
  color: string;
  /** The theme colors: the label chip and its text, and the halo of a label drawn without a placer. */
  P: Palette;
  w: number; // side to side (in)
  l: number; // front to back (in)
  /**
   * Where the box center is from (x, y) in the robot frame, [forward, left] in inches (RobotFootprint.center: a robot
   * that turns about an off-center point, Kinetic.setRobotExtents or a project's tracking offset).  With it, (x, y) is
   * the pose point: the dot (or the target's cross) and the heading arrow start there, and the box is shifted by it.
   * Absent: the box is centered on (x, y).
   */
  center?: XY;
  label?: string;
  ghost?: boolean; // dashed outline, no fill
  alpha?: number;
  labelBelow?: boolean;
  /** Dashed outline that keeps the fill and the heavy front edge (e.g. an odometry-only pose). */
  dash?: number[];
  /** Fill opacity of a solid robot (default 0.24). */
  fillAlpha?: number;
  /** The frame's label layout: the footprint is registered there and the label is placed by it (on a chip). */
  placer?: Placer;
  /** Label priority in the placer (default 100: robot labels win over everything else). */
  labelPrio?: number;
  /**
   * The label may be left out when every spot near the robot is taken (the "start" on the start-pose ghost, which
   * usually sits right under the live robot): it is never forced onto another label.  Default: always shown.
   */
  labelOptional?: boolean;
  /**
   * A follower's target pose (role targetPose, INTEROP-SPEC §4.4): a long-dashed outline with no fill, a heavier dashed
   * front edge, and a cross at the center instead of the dot, so it reads as "where the robot should be" by its shape
   * and its "Target" legend entry, never by color alone (WCAG 1.4.1).
   */
  target?: boolean;
  /**
   * The robot's estimate beside its actual pose (field/poseStyle.ts, the look every field card shares): the body at
   * ESTIMATE_OPACITY of a solid robot's, with a dashed outline (`dash`, default ESTIMATE_DASH) and the front edge and
   * heading arrow at ESTIMATE_LINE_OPACITY.  The label keeps full ink.
   */
  estimate?: boolean;
}

/** The dash of a target pose's outline (drawRobot's `target`); the legend glyph uses about half of it, [4, 2.5]. */
export const TARGET_DASH: readonly number[] = [8, 4];

/**
 * Robot outline (pose in pedro inches, heading in radians, 0 = +x).  The box is centered on (x, y), or shifted by
 * `st.center` for an off-center turning point; the dot and the heading arrow always start at (x, y).
 */
export function drawRobot(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, h: number, st: RobotStyle) {
  const marks = robotMarksAt(x, y, h, st);
  const pts = marks.corners;
  ctx.save();
  ctx.globalAlpha = st.alpha ?? 1;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  pts.forEach(([px, py], i) => {
    const [sx, sy] = toScreen(v, px, py);
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  });
  ctx.closePath();
  if (st.target) {
    ctx.setLineDash(TARGET_DASH as number[]);
    ctx.strokeStyle = st.color;
    ctx.lineWidth = 2;
    ctx.stroke();
    // front edge, heavier and still dashed (the heading reads without the arrow too)
    const [f0x, f0y] = toScreen(v, ...pts[0]);
    const [f1x, f1y] = toScreen(v, ...pts[1]);
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(f0x, f0y);
    ctx.lineTo(f1x, f1y);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (st.ghost) {
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = st.color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    const base = st.alpha ?? 1;
    if (st.estimate) ctx.globalAlpha = base * ESTIMATE_OPACITY;
    ctx.fillStyle = withAlpha(st.color, st.fillAlpha ?? 0.24);
    ctx.fill();
    if (st.estimate) ctx.globalAlpha = base * ESTIMATE_LINE_OPACITY;
    ctx.strokeStyle = st.color;
    ctx.lineWidth = 2;
    if (st.dash || st.estimate) ctx.setLineDash(st.dash ?? (ESTIMATE_DASH as number[]));
    ctx.stroke();
    ctx.setLineDash([]);
    // front edge, thicker
    const [f0x, f0y] = toScreen(v, ...pts[0]);
    const [f1x, f1y] = toScreen(v, ...pts[1]);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(f0x, f0y);
    ctx.lineTo(f1x, f1y);
    ctx.stroke();
  }
  // heading arrow, from the pose point
  const [sx, sy] = toScreen(v, x, y);
  const [ex, ey] = toScreen(v, ...marks.arrowEnd);
  // the box center (the pose point unless st.center): the footprint and the label go around it
  const [bx, by] = toScreen(v, ...marks.box);
  ctx.lineWidth = 2;
  arrow(ctx, sx, sy, ex, ey, st.color, 6);
  if (st.target) {
    // a cross at the target point (the live robot has a dot there)
    ctx.beginPath();
    ctx.moveTo(sx - 4, sy - 4);
    ctx.lineTo(sx + 4, sy + 4);
    ctx.moveTo(sx + 4, sy - 4);
    ctx.lineTo(sx - 4, sy + 4);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  auditDot(ctx, sx, sy, st.target ? 4 : 2.5, 'field:robot');
  const r = (Math.max(st.w, st.l) / 2) * v.scale * 1.05;
  const pl = st.placer;
  if (pl) {
    const reach = (Math.hypot(st.w, st.l) / 2) * v.scale;
    pl.soft(bx, by, reach, st.ghost || st.target ? 2 : 5);
    pl.block(sx, sy, 3);
    pl.block(ex, ey, 4);
  }
  if (st.label && pl) {
    ctx.restore();
    const font = uiFont(LABEL_MIN_PX, 600);
    const label = fitText(ctx, st.label, pl.w - 12, font);
    if (!label) return;
    const b = chipBox(ctx, font, label, 5, 2);
    const cands = pl.list();
    const n = aroundInto(cands, 0, bx, by, r, b.w, b.h, 3);
    if (st.labelBelow) {
      // below first
      const t = cands[0];
      cands[0] = cands[1];
      cands[1] = t;
    }
    // inside the canvas even at the field edge: then the same spots slid in from the sides
    for (let i = 0; i < n; i++) putCand(cands, n + i, Math.min(Math.max(cands[i][0], 2), pl.w - b.w - 2), Math.min(Math.max(cands[i][1], 2), pl.h - b.h - 2));
    cands.length = 2 * n;
    const color = st.color;
    pl.label({
      prio: st.labelPrio ?? 100,
      w: b.w,
      h: b.h,
      text: b.text,
      em: LABEL_MIN_PX,
      group: 'robot',
      cands,
      lineCost: 0.2,
      keep: !st.labelOptional,
      draw: (box) =>
        drawChipText(ctx, label, box, { font, color: st.P.text, bg: st.P.panel, border: withAlpha(color, 0.9), padX: 5, padY: 2, radius: 6, src: 'field:robot' }),
    });
    return;
  }
  if (st.label) {
    ctx.font = uiFont(LABEL_MIN_PX, 600);
    ctx.textAlign = 'center';
    // Kept inside the canvas (a robot at the field edge, a long "· odometry 12.3 s" suffix): cut with an ellipsis,
    // nudged in from the sides, and flipped below or above the robot when there is no room.
    const [cw, ch] = canvasCss(ctx);
    const label = fitText(ctx, st.label, cw - 8);
    const tw = ctx.measureText(label).width;
    const lx = Math.min(Math.max(bx, tw / 2 + 4), cw - tw / 2 - 4);
    let below = !!st.labelBelow;
    if (!below && by - r - 2 - 13 < 0) below = true;
    else if (below && by + r + 2 + 13 > ch) below = false;
    ctx.textBaseline = below ? 'top' : 'bottom';
    const ly = below ? by + r + 2 : by - r - 2;
    ctx.lineWidth = 3;
    ctx.strokeStyle = st.P.bg;
    ctx.strokeText(label, lx, ly);
    ctx.fillStyle = st.P.text;
    ctx.fillText(label, lx, ly);
    auditText(ctx, label, lx, ly, 'field:robot');
  }
  ctx.restore();
}

/**
 * A follower's target pose (role targetPose, INTEROP-SPEC §4.4) at (x, y, h) in pedro inches and radians: drawRobot's
 * `target` outline (long dashes, no fill, heavier dashed front edge, a cross at the center) with its label on a chip.
 */
export function drawTargetPose(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, h: number, st: Omit<RobotStyle, 'target' | 'ghost' | 'dash'>) {
  drawRobot(ctx, v, x, y, h, { ...st, target: true });
}

// ------------------------------------------------------------------------------------------------ target legend

/** The words of the target pose's legend entry (next to its dashed glyph: the shape and the word, never color alone). */
export const TARGET_LEGEND_TEXT = 'Target';

/**
 * Where the one-row "Target" legend box goes (bw x bh on a w x h canvas).  With the route legend's box `main`: right
 * under it (over it when `main` sits in the lower half, the other side when that does not fit), on the same side edge,
 * so the two read as one legend.  Otherwise (or when neither fits): the corner spot of `corners` with the lowest
 * `cost` (the corner order breaking ties).  A box must stay 4 px inside the canvas and off every `avoid` box (pass
 * `main` there too); null when nothing fits, so the entry is left out rather than clipped.  Self-contained (no module
 * names inside), so tests/targetLegend.test.mjs can load it from this file's text.
 */
export function legendStackBox(
  main: BoxRect | null,
  bw: number,
  bh: number,
  w: number,
  h: number,
  avoid: readonly (BoxRect | null | undefined)[],
  corners: readonly (readonly [number, number])[],
  cost?: (r: BoxRect) => number,
): BoxRect | null {
  const fits = (r: BoxRect) =>
    r.x >= 4 &&
    r.y >= 4 &&
    r.x + r.w <= w - 4 &&
    r.y + r.h <= h - 4 &&
    !avoid.some((a) => !!a && r.x < a.x + a.w && r.x + r.w > a.x && r.y < a.y + a.h && r.y + r.h > a.y);
  if (main) {
    const x = main.x + main.w / 2 > w / 2 ? main.x + main.w - bw : main.x;
    const below = { x, y: main.y + main.h + 4, w: bw, h: bh };
    const above = { x, y: main.y - 4 - bh, w: bw, h: bh };
    const order = main.y + main.h / 2 < h / 2 ? [below, above] : [above, below];
    for (const r of order) if (fits(r)) return r;
  }
  let best: BoxRect | null = null;
  let bestCost = Infinity;
  corners.forEach(([x, y], i) => {
    const r = { x, y, w: bw, h: bh };
    if (!fits(r)) return;
    const k = (cost ? cost(r) : 0) + i * 0.5;
    if (k < bestCost) {
      bestCost = k;
      best = r;
    }
  });
  return best;
}

/**
 * The "Target" legend entry of the Field widget (target poses, INTEROP-SPEC §4.4): a one-row box styled like the route
 * legend (field/routeDraw.ts drawLegend: 11 px text, 18 px row, 7 px padding) with a small dashed robot outline in `ink`
 * and the word.  It is stacked on the route legend's box `main` (as wide as it) or, without one, put in the least
 * crowded field corner; registered in the placer; nothing is drawn (null) when it cannot fit.
 */
export function drawTargetLegend(
  ctx: CanvasRenderingContext2D,
  ink: string,
  P: Palette,
  w: number,
  h: number,
  main: BoxRect | null,
  avoid: readonly (BoxRect | null | undefined)[],
  opts: { placer?: Placer; view?: View } = {},
): BoxRect | null {
  const rowH = 18;
  const pad = 7;
  const glyphW = 22;
  ctx.save();
  ctx.font = uiFont(11, 600);
  const own = glyphW + ctx.measureText(TARGET_LEGEND_TEXT).width + pad * 2;
  const bw = Math.ceil(Math.max(own, main ? main.w : 0));
  const bh = rowH + pad * 2 - 2;
  const v = opts.view;
  const corners: [number, number][] = v
    ? (['tl', 'bl', 'tr', 'br'] as const).map((k): [number, number] => {
        const [ax, ay] = cornerAnchor(v, w, h, k, 8);
        return [k[1] === 'l' ? ax : ax - bw, k[0] === 't' ? ay : ay - bh];
      })
    : [
        [8, 8],
        [8, h - 8 - bh],
      ];
  const pl = opts.placer;
  const at = legendStackBox(main, bw, bh, w, h, main ? [...avoid, main] : avoid, corners, pl ? (r) => pl.areaCost(r) : undefined);
  if (!at) {
    ctx.restore();
    return null;
  }
  ctx.fillStyle = withAlpha(P.panel, 0.94);
  ctx.strokeStyle = P.borderStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(at.x, at.y, at.w, at.h, P.radius);
  ctx.fill();
  ctx.stroke();
  // the glyph: a small robot outline, long-dashed, front edge heavier (right), a cross at its center
  const gx = at.x + pad + 10;
  const gy = at.y + pad + rowH / 2 - 1;
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 2.5]);
  ctx.strokeRect(gx - 7, gy - 5, 14, 10);
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(gx + 7, gy - 5);
  ctx.lineTo(gx + 7, gy + 5);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(gx - 2.5, gy - 2.5);
  ctx.lineTo(gx + 2.5, gy + 2.5);
  ctx.moveTo(gx + 2.5, gy - 2.5);
  ctx.lineTo(gx - 2.5, gy + 2.5);
  ctx.stroke();
  ctx.font = uiFont(11, 600);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = P.text;
  ctx.fillText(TARGET_LEGEND_TEXT, at.x + pad + glyphW, gy + 0.5);
  ctx.restore();
  pl?.box(at, 4);
  return at;
}

/** The colors drawOp takes: the theme Palette, and the token reader for topic colors like "--accent". */
export interface FieldColors {
  P: Palette;
  /** cssVar on screen, exportPalette(theme, accent).read in an export. */
  read: TokenReader;
}

/**
 * One FieldOverlay op (points already in the overlay's frame, converted here).  With a placer, its lines, dots, and
 * small filled shapes are registered there and a text op becomes a label placed around its anchor on a chip (in the
 * op's color, made readable), so any team's overlay text avoids the structure and the other labels.
 */
export function drawOp(
  ctx: CanvasRenderingContext2D,
  v: View,
  op: FieldOp,
  frame: Frame | undefined,
  robotW: number,
  robotL: number,
  colors: FieldColors,
  placer?: Placer,
  /** Label priority of a text op in the placer (field drawing 30, the robot's own overlays 40). */
  prio = 30,
) {
  const { P, read } = colors;
  const accent = P.accent;
  const conv = (x: number, y: number) => fromFrame(frame, v.S, x, y);
  const convPts = (pts: number[]) => {
    const out: number[] = [];
    for (let i = 0; i + 1 < pts.length; i += 2) out.push(...conv(pts[i], pts[i + 1]));
    return out;
  };
  ctx.save();
  if ((placer || canvasAuditOn()) && (op.op === 'line' || op.op === 'poly' || op.op === 'rect')) {
    const pts = op.op === 'rect' ? convPts([op.x, op.y, op.x + op.w, op.y, op.x + op.w, op.y + op.h, op.x, op.y + op.h]) : convPts(op.pts);
    const scr: number[] = [];
    for (let i = 0; i + 1 < pts.length; i += 2) scr.push(...toScreen(v, pts[i], pts[i + 1]));
    auditPath(ctx, scr, op.op !== 'line', 'field:op');
    if (placer) {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let i = 0; i + 1 < scr.length; i += 2) {
        x0 = Math.min(x0, scr[i]);
        x1 = Math.max(x1, scr[i]);
        y0 = Math.min(y0, scr[i + 1]);
        y1 = Math.max(y1, scr[i + 1]);
      }
      // a small filled shape reads as a mark (labels stay off it); anything else as lines
      // a hairline (a tile seam) matters less than a structure line
      if (op.op !== 'line' && op.fill && x1 - x0 <= 26 && y1 - y0 <= 26) placer.block((x0 + x1) / 2, (y0 + y1) / 2, Math.max(x1 - x0, y1 - y0) / 2);
      else placer.path(scr, op.op !== 'line', ((op as { width?: number }).width ?? 2) <= 1 ? 0.4 : 1);
    }
  }
  const stroke = resolveColorWith(read, (op as { color?: string }).color, accent);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = (op as { width?: number }).width ?? 2;
  switch (op.op) {
    case 'circle': {
      const [x, y] = conv(op.x, op.y);
      const [sx, sy] = toScreen(v, x, y);
      const rpx = Math.max(1, op.r * v.scale);
      ctx.beginPath();
      ctx.arc(sx, sy, rpx, 0, Math.PI * 2);
      if (canvasAuditOn() && rpx <= 12) auditDot(ctx, sx, sy, rpx, 'field:op');
      if (placer) {
        if (rpx <= 13) placer.block(sx, sy, rpx + 1);
        else placer.soft(sx, sy, rpx, 1);
      }
      if (op.fill) {
        ctx.fillStyle = resolveColorWith(read, op.fill, stroke);
        ctx.fill();
      }
      ctx.stroke();
      break;
    }
    case 'line': {
      if (op.dash) ctx.setLineDash([6, 5]);
      poly(ctx, v, convPts(op.pts), false);
      ctx.stroke();
      break;
    }
    case 'poly': {
      poly(ctx, v, convPts(op.pts), true);
      if (op.fill) {
        ctx.fillStyle = resolveColorWith(read, op.fill, stroke);
        ctx.fill();
      }
      ctx.stroke();
      break;
    }
    case 'rect': {
      // Every corner is converted: in the FTC frame the rectangle's sides run along the rotated axes.
      poly(ctx, v, convPts([op.x, op.y, op.x + op.w, op.y, op.x + op.w, op.y + op.h, op.x, op.y + op.h]), true);
      if (op.fill) {
        ctx.fillStyle = resolveColorWith(read, op.fill, stroke);
        ctx.fill();
      }
      ctx.stroke();
      break;
    }
    case 'text': {
      const [x, y] = conv(op.x, op.y);
      const [sx, sy] = toScreen(v, x, y);
      // never under the smallest readable size (a drawing may ask for 9.5 px)
      const font = uiFont(Math.max(LABEL_MIN_PX, op.size ?? 12), 600);
      const text = resolveColorWith(read, op.color, P.text);
      if (placer) {
        const panel = P.panel;
        const ink = P.text;
        const b = chipBox(ctx, font, op.text, 4, 1);
        const color = readableInk(text, panel, ink);
        placer.label({
          prio,
          w: b.w,
          h: b.h,
          text: b.text,
          em: Math.max(LABEL_MIN_PX, op.size ?? 12),
          group: 'field:op',
          cands: anchorCands(sx, sy, b.w, b.h, placer),
          lineCost: 0.5,
          maxCost: 3,
          draw: (box) => drawChipText(ctx, op.text, box, { font, color, bg: panel, border: withAlpha(text, 0.45), padX: 4, padY: 1, radius: 4, src: 'field:op' }),
        });
        break;
      }
      ctx.font = font;
      ctx.fillStyle = text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(op.text, sx, sy);
      auditText(ctx, op.text, sx, sy, 'field:op');
      break;
    }
    case 'robot': {
      const [x, y] = conv(op.x, op.y);
      drawRobot(ctx, v, x, y, frameHeadingToPedro(frame, op.h), { color: resolveColorWith(read, op.color, accent), P, w: op.w ?? robotW, l: op.l ?? robotL, ghost: true, placer });
      break;
    }
  }
  ctx.restore();
}

// ------------------------------------------------------------------------------------------------ FTC Dashboard canvas

/** The shapes of one canvas op list, kept per list (the Field widget keeps a parsed overlay per value). */
const canvasCache = new WeakMap<readonly DashCanvasOp[], CanvasPrim[]>();
/** CSS colors (named colors included) as the canvas reads them back: '#rrggbb' or 'rgba(...)'; '' = not a color. */
const cssColorCache = new Map<string, string>();
const NOT_A_COLOR = '#010203';

function cssColorOf(ctx: CanvasRenderingContext2D, c: string): string {
  const hit = cssColorCache.get(c);
  if (hit !== undefined) return hit;
  let out = '';
  if (parseCanvasColor(c)) out = c;
  else {
    ctx.save();
    ctx.fillStyle = NOT_A_COLOR;
    ctx.fillStyle = c;
    const got = String(ctx.fillStyle);
    ctx.restore();
    out = got.toLowerCase() === NOT_A_COLOR && c.toLowerCase() !== NOT_A_COLOR ? '' : got;
  }
  if (cssColorCache.size > 200) cssColorCache.clear();
  cssColorCache.set(c, out);
  return out;
}

/** The alpha inside a CSS color ("#4caf507a", "rgba(...)", named colors 1). */
function colorAlpha(ctx: CanvasRenderingContext2D, c: string): number {
  return parseCanvasColor(cssColorOf(ctx, c))?.[3] ?? 1;
}

/**
 * The color a canvas shape draws in: its own color (with `alpha` times the color's own alpha) laid over the field tile,
 * then moved toward the theme text color just enough for `min`:1 on both the tile and the mat (readableInk), so any
 * team's drawing holds WCAG AA contrast in both themes.  A string that is not a color becomes the text color.
 * `fold` false keeps the color opaque (a fill, whose alpha and color alpha the caller applies as globalAlpha, once).
 */
function canvasInk(ctx: CanvasRenderingContext2D, color: string, alpha: number, P: Palette, min: number, fold = true): string {
  const rgba = parseCanvasColor(cssColorOf(ctx, color));
  if (!rgba) return P.text;
  const tile = parseCanvasColor(P.fieldTile);
  const base = blendOver(rgba, tile ?? rgba, tile && fold ? alpha * rgba[3] : 1);
  return readableInk(readableInk(base, P.fieldTile, P.text, min), P.fieldBg, P.text, min);
}

/**
 * Draws an FTC Dashboard canvas (FieldOverlay.canvas, INTEROP-SPEC §6.3) on the view.  The ops go through the state
 * machine in canvasOps.ts (stroke, fill, width, alpha, and a transform whose parts replace each other; page-frame
 * mapping; stroke: false fills; splines at 32 samples); shapes are in the overlay's `frame`, page-frame shapes in the
 * FTC frame.  Lines and outlines hold 3:1 against the field (drawn opaque, their alpha folded into the color), fills keep
 * their alpha, and text holds 4.5:1 on its chip.  With a placer, every shape is registered there and every text op
 * becomes a label placed around its anchor, so it avoids the structure and the other labels like every other field
 * label.  `prio`: the label priority in the placer (the robot's own overlays 40).
 */
export function drawCanvasOps(
  ctx: CanvasRenderingContext2D,
  v: View,
  ops: readonly DashCanvasOp[],
  frame: Frame | undefined,
  P: Palette,
  placer?: Placer,
  prio = 40,
) {
  let prims = canvasCache.get(ops);
  if (!prims) {
    prims = resolveCanvasOps(ops, { minTextPx: LABEL_MIN_PX }).prims;
    canvasCache.set(ops, prims);
  }
  const audit = canvasAuditOn();
  for (const p of prims) {
    const f: Frame | undefined = p.page ? 'ftc' : frame;
    ctx.save();
    if (p.kind === 'text') {
      const [x, y] = fromFrame(f, v.S, p.x, p.y);
      const [sx, sy] = toScreen(v, x, y);
      const font = uiFont(p.size, 600);
      const panel = P.panel;
      const base = canvasInk(ctx, p.color, 1, P, 3);
      const color = readableInk(base, panel, P.text);
      if (placer) {
        const b = chipBox(ctx, font, p.text, 4, 1);
        const text = p.text;
        placer.label({
          prio,
          w: b.w,
          h: b.h,
          text: b.text,
          em: p.size,
          group: 'field:canvas',
          cands: anchorCands(sx, sy, b.w, b.h, placer),
          lineCost: 0.5,
          maxCost: 3,
          draw: (box) => drawChipText(ctx, text, box, { font, color, bg: panel, border: withAlpha(base, 0.45), padX: 4, padY: 1, radius: 4, src: 'field:canvas' }),
        });
      } else {
        ctx.font = font;
        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.text, sx, sy);
        auditText(ctx, p.text, sx, sy, 'field:canvas');
      }
      ctx.restore();
      continue;
    }
    // strokes: opaque, their alpha folded into the color; fills: the opaque color, drawn at alpha times its own alpha
    const ink = canvasInk(ctx, p.color, p.alpha, P, 3, !p.fill);
    ctx.lineWidth = Math.max(1, p.width);
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    if (p.fill) ctx.globalAlpha = Math.max(0, Math.min(1, p.alpha * colorAlpha(ctx, p.color)));
    if (p.kind === 'circle') {
      const [x, y] = fromFrame(f, v.S, p.x, p.y);
      const [sx, sy] = toScreen(v, x, y);
      const rpx = Math.max(1, p.r * v.scale);
      ctx.beginPath();
      ctx.arc(sx, sy, rpx, 0, Math.PI * 2);
      if (p.fill) ctx.fill();
      else ctx.stroke();
      if (audit && rpx <= 12) auditDot(ctx, sx, sy, rpx, 'field:canvas');
      if (placer) {
        if (rpx <= 13) placer.block(sx, sy, rpx + 1);
        else placer.soft(sx, sy, rpx, 1);
      }
    } else {
      const scr: number[] = [];
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let i = 0; i + 1 < p.pts.length; i += 2) {
        const [x, y] = fromFrame(f, v.S, p.pts[i], p.pts[i + 1]);
        const [sx, sy] = toScreen(v, x, y);
        scr.push(sx, sy);
        x0 = Math.min(x0, sx);
        x1 = Math.max(x1, sx);
        y0 = Math.min(y0, sy);
        y1 = Math.max(y1, sy);
      }
      ctx.beginPath();
      for (let i = 0; i + 1 < scr.length; i += 2) {
        if (i === 0) ctx.moveTo(scr[i], scr[i + 1]);
        else ctx.lineTo(scr[i], scr[i + 1]);
      }
      if (p.closed) ctx.closePath();
      if (p.fill) ctx.fill();
      else ctx.stroke();
      if (audit) auditPath(ctx, scr, p.closed, 'field:canvas');
      if (placer) {
        // a small filled shape reads as a mark (labels stay off it); anything else as lines (a hairline matters less)
        if (p.fill && x1 - x0 <= 26 && y1 - y0 <= 26) placer.block((x0 + x1) / 2, (y0 + y1) / 2, Math.max(x1 - x0, y1 - y0) / 2);
        else placer.path(scr, p.closed, p.width <= 1 ? 0.4 : 1);
      }
    }
    ctx.restore();
  }
}

/** A line broken at its spaces into lines at most maxW wide (a single word wider than that stays whole). */
export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  if (ctx.measureText(text).width <= maxW) return [text];
  const out: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const next = cur ? cur + ' ' + word : word;
    if (cur && ctx.measureText(next).width > maxW) {
      out.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

/** Text cut with an ellipsis so it is at most maxW wide in the context's current font (or `font`). */
export function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number, font?: string): string {
  if (font) ctx.font = font;
  if (ctx.measureText(text).width <= maxW) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid).trimEnd() + '…').width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? text.slice(0, lo).trimEnd() + '…' : '';
}

/**
 * A rounded info box with lines of text, anchored at a corner of the canvas and kept inside it: lines wider than the
 * canvas end in an ellipsis, and lines that do not fit in its height are left out (the last ones first).  Returns the
 * box drawn (null when nothing was drawn).  With opts.placer the box is registered there, so labels stay off it.
 */
export function drawInfoBox(
  ctx: CanvasRenderingContext2D,
  allLines: { text: string; color?: string }[],
  x: number,
  y: number,
  anchor: 'bl' | 'tl' | 'tr' | 'br',
  P: Palette,
  /**
   * small: smaller text and tighter padding (small fields); maxLines: at most this many lines; bounds: the area the
   * box stays in (default the canvas); maxW: the widest the box may be.  With bounds or maxW, a line too wide wraps
   * at its spaces instead of being cut.  dry: only measure (the box it would take; nothing drawn or registered).
   */
  opts: { small?: boolean; maxLines?: number; placer?: Placer; bounds?: BoxRect; maxW?: number; dry?: boolean } = {},
): BoxRect | null {
  if (!allLines.length) return null;
  ctx.save();
  ctx.font = monoFont(opts.small ? LABEL_MIN_PX - 0.5 : 12, 500);
  const lh = opts.small ? 14 : 17;
  const padX = opts.small ? 6 : 9;
  const padY = opts.small ? 3 : 6;
  // The canvas size in CSS px from its backing store and the device-pixel transform (prepCanvas), not clientWidth:
  // reading layout inside the draw loop can force a synchronous layout every frame.
  const [cw, ch] = canvasCss(ctx);
  const bd = opts.bounds ?? { x: 4, y: 4, w: cw - 8, h: ch - 8 };
  const roomH = anchor === 'bl' || anchor === 'br' ? y - bd.y : bd.y + bd.h - y;
  const maxLines = Math.max(0, Math.min(opts.maxLines ?? Infinity, Math.floor((roomH - padY * 2 + 2) / lh)));
  const maxTextW = Math.max(0, Math.min(bd.w, opts.maxW ?? Infinity) - padX * 2);
  const wrap = !!(opts.bounds || opts.maxW) && !opts.small;
  const lines = allLines
    .flatMap((l) => (wrap ? wrapText(ctx, l.text, maxTextW) : [l.text]).map((text) => ({ ...l, text: fitText(ctx, text, maxTextW) })))
    .slice(0, maxLines)
    .filter((l) => l.text);
  if (!lines.length) {
    ctx.restore();
    return null;
  }
  const w = Math.max(...lines.map((l) => ctx.measureText(l.text).width)) + padX * 2;
  const h = lines.length * lh + padY * 2 - 2;
  let bx = anchor === 'tr' || anchor === 'br' ? x - w : x;
  const by = anchor === 'bl' || anchor === 'br' ? y - h : y;
  if (bx < bd.x) bx = bd.x;
  if (opts.dry) {
    ctx.restore();
    return { x: bx, y: by, w, h };
  }
  ctx.fillStyle = withAlpha(P.panel, 0.92);
  ctx.strokeStyle = P.borderStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(bx, by, w, h, opts.small ? Math.min(P.radius, 6) : P.radius);
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  lines.forEach((l, i) => {
    ctx.fillStyle = l.color ?? P.text2;
    ctx.fillText(l.text, bx + padX, by + padY + i * lh);
    auditText(ctx, l.text, bx + padX, by + padY + i * lh, 'field:info');
  });
  ctx.restore();
  const box = { x: bx, y: by, w, h };
  // labels outside keep two em from its text on a shared line (padding inside + this)
  opts.placer?.box(box, 12);
  return box;
}

/** Trail color for a speed (in/s): slow = purple/blue, fast = red. */
export function speedColor(speed: number, max: number): string {
  const f = Math.max(0, Math.min(1, speed / max));
  const hue = 265 - f * 265;
  // Paper needs a much darker trail to keep 3:1 on the light field tiles (26% lightness measures 3.67 or more).
  return document.documentElement.dataset.theme === 'light' ? `hsl(${hue}, 75%, 26%)` : `hsl(${hue}, 85%, 58%)`;
}
