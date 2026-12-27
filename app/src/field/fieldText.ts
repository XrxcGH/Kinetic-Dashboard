// Text on a field canvas: measured sizes, one-line chips, text cut or wrapped to a width, and the info box.
import { auditText } from '../lib/canvasAudit';
import { monoFont, withAlpha, type Palette } from '../lib/canvas';
import { recordChipText, type BoxRect, type Placer } from './placer';

/** Smallest text drawn on a field canvas (px): a label that would need less is left out, never shrunk. */
export const LABEL_MIN_PX = 11;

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

/**
 * Width and font height of a text in `font`, which the context already has set (cached: the draw loop runs every frame).
 * The caller passes the font because reading ctx.font back builds its text anew each time.
 */
export function textSize(ctx: CanvasRenderingContext2D, text: string, font: string): TextSize {
  const key = font + '\u0000' + text;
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
  const s = textSize(ctx, text, font);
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
  const s = textSize(ctx, text, st.font);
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
  recordChipText(text, st.src);
  ctx.restore();
}

/** The canvas size in CSS px from its backing store and transform (no layout read inside the draw loop). */
export function canvasCss(ctx: CanvasRenderingContext2D): [number, number] {
  const tf = ctx.getTransform();
  return [ctx.canvas.width / (Math.abs(tf.a) || 1), ctx.canvas.height / (Math.abs(tf.d) || 1)];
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
 * canvas end in an ellipsis, and lines that do not fit in its height are left out (the last ones first). Returns the
 * box drawn (null when nothing was drawn). With opts.placer the box is registered there, so labels stay off it.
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
   * box stays in (default the canvas); maxW: the widest the box may be. With bounds or maxW, a line too wide wraps
   * at its spaces instead of being cut. dry: only measure (the box it would take; nothing drawn or registered).
   */
  opts: { small?: boolean; maxLines?: number; placer?: Placer; bounds?: BoxRect; maxW?: number; dry?: boolean } = {},
): BoxRect | null {
  if (!allLines.length) return null;
  ctx.save();
  ctx.font = monoFont(opts.small ? LABEL_MIN_PX : 12, 500);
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
