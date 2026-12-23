// Draws the robot's own field drawings: FieldOverlay ops, and FTC Dashboard canvases (canvasOps.ts works out their shapes).
import type { DashCanvasOp, FieldOp } from '@shared/protocol';
import { auditDot, auditPath, auditText, canvasAuditOn } from '../lib/canvasAudit';
import { resolveColorWith, uiFont, withAlpha, type Palette, type TokenReader } from '../lib/canvas';
import { blendOver, parseCanvasColor, resolveCanvasOps, type CanvasPrim } from './canvasOps';
import { poly } from './fieldDraw';
import { readableInk } from './fieldInk';
import { chipBox, drawChipText, LABEL_MIN_PX } from './fieldText';
import { frameHeadingToPedro, fromFrame, toScreen, type Frame, type View } from './fieldView';
import { anchorCands } from './labelCands';
import type { Placer } from './placer';
import { drawRobot } from './robotDraw';

/** The colors drawOp takes: the theme Palette, and the token reader for topic colors like "--accent". */
export interface FieldColors {
  P: Palette;
  /** cssVar on screen, exportPalette(theme, accent).read in an export. */
  read: TokenReader;
}

/**
 * One FieldOverlay op (points already in the overlay's frame, converted here). With a placer, its lines, dots, and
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
 * team's drawing holds WCAG AA contrast in both themes. A string that is not a color becomes the text color.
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
 * Draws an FTC Dashboard canvas (FieldOverlay.canvas) on the view. The ops go through the state
 * machine in canvasOps.ts (stroke, fill, width, alpha, and a transform whose parts replace each other; page-frame
 * mapping; stroke: false fills; splines at 32 samples); shapes are in the overlay's `frame`, page-frame shapes in the
 * FTC frame. Lines and outlines hold 3:1 against the field (drawn opaque, their alpha folded into the color), fills keep
 * their alpha, and text holds 4.5:1 on its chip. With a placer, every shape is registered there and every text op
 * becomes a label placed around its anchor, so it avoids the structure and the other labels like every other field
 * label. `prio`: the label priority in the placer (the robot's own overlays 40).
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
