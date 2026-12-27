// The shapes of the route's steps and of the tag-fix pose.  Every step kind has its own one, so color is never the only cue.
import { LABEL_MIN_PX } from './fieldText';
import { auditText } from '../lib/canvasAudit';
import { uiFont } from '../lib/canvas';
import type { RouteColors } from './routeColors';

export type Ctx = CanvasRenderingContext2D;

export function diamondPath(ctx: Ctx, x: number, y: number, d: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - d);
  ctx.lineTo(x + d, y);
  ctx.lineTo(x, y + d);
  ctx.lineTo(x - d, y);
  ctx.closePath();
}

export function starPath(ctx: Ctx, x: number, y: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.47 : r;
    if (i === 0) ctx.moveTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
    else ctx.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
  }
  ctx.closePath();
}

/** A rounded square with a clock face (the wait shape). */
export function clockGlyph(ctx: Ctx, x: number, y: number, s: number, color: string, fill: string) {
  ctx.beginPath();
  ctx.roundRect(x - s / 2, y - s / 2, s, s, Math.max(2, s * 0.22));
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  const r = s * 0.28;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.moveTo(x, y - r * 0.7);
  ctx.lineTo(x, y);
  ctx.lineTo(x + r * 0.6, y);
  ctx.stroke();
}

/** A flag on a pole whose foot is at (x, y): plain pennant (park) or checkered (end). */
export function flagGlyph(ctx: Ctx, x: number, y: number, size: number, ink: string, fill: string, checkered: boolean, halo: string) {
  const top = y - size;
  const fw = size * 0.8;
  const fh = size * 0.5;
  ctx.lineCap = 'round';
  // halo so the flag reads on any route line under it
  ctx.strokeStyle = halo;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, top);
  ctx.stroke();
  ctx.strokeRect(x, top, fw, fh);
  ctx.fillStyle = fill;
  ctx.fillRect(x, top, fw, fh);
  if (checkered) {
    ctx.fillStyle = ink;
    const cols = 4;
    const rows = 2;
    const cw = fw / cols;
    const rh = fh / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) if ((i + j) % 2 === 0) ctx.fillRect(x + i * cw, top + j * rh, cw, rh);
  }
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, top, fw, fh);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, top);
  ctx.stroke();
}

/** A downward triangle pin whose tip is at (x, y). */
export function pinPath(ctx: Ctx, x: number, y: number, s: number) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - s * 0.5, y - s);
  ctx.lineTo(x + s * 0.5, y - s);
  ctx.closePath();
}

export function arrowHead(ctx: Ctx, x: number, y: number, ang: number, size: number) {
  ctx.beginPath();
  ctx.moveTo(x + Math.cos(ang) * size * 0.35, y + Math.sin(ang) * size * 0.35);
  ctx.lineTo(x - size * Math.cos(ang - 0.5), y - size * Math.sin(ang - 0.5));
  ctx.lineTo(x - size * Math.cos(ang + 0.5), y - size * Math.sin(ang + 0.5));
  ctx.closePath();
  ctx.fill();
}

/** A small AprilTag glyph (square in square) centered at (x, y), for the tag-fix pose. */
export function tagGlyph(ctx: Ctx, x: number, y: number, s: number, color: string, fill: string, halo: string) {
  ctx.save();
  ctx.fillStyle = halo;
  ctx.fillRect(x - s / 2 - 1.5, y - s / 2 - 1.5, s + 3, s + 3);
  ctx.fillStyle = color;
  ctx.fillRect(x - s / 2, y - s / 2, s, s);
  const i = s * 0.62;
  ctx.fillStyle = fill;
  ctx.fillRect(x - i / 2, y - i / 2, i, i);
  const d = s * 0.26;
  ctx.fillStyle = color;
  ctx.fillRect(x - i / 2, y - i / 2, d, d);
  ctx.fillRect(x + i / 2 - d, y + i / 2 - d, d, d);
  ctx.restore();
}

/** Badge text: never under the smallest label size (the circle grows to fit it). */
export const badgeFont = () => uiFont(LABEL_MIN_PX, 800);

/**
 * A circular badge (a pill when `hw`, half its width, is more than r): opaque panel fill, colored ring, --text number (AA as text: --text on --panel).  A done step's
 * badge (alpha < 1) fades its ring and shows its number in --muted, so the number stays readable and nothing under the
 * badge shows through.
 */
export function badge(ctx: Ctx, x: number, y: number, r: number, text: string, ring: string, C: RouteColors, current: boolean, textColor = C.text, alpha = 1, hw = r) {
  const a0 = ctx.globalAlpha;
  ctx.beginPath();
  if (hw > r) ctx.roundRect(x - hw, y - r, 2 * hw, 2 * r, r);
  else ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = C.panel;
  ctx.fill();
  ctx.globalAlpha = a0 * alpha;
  ctx.strokeStyle = ring;
  ctx.lineWidth = current ? 3 : 2;
  ctx.stroke();
  ctx.globalAlpha = a0;
  ctx.font = badgeFont();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = alpha < 1 ? C.muted : textColor;
  ctx.fillText(text, x, y + 0.5);
  auditText(ctx, text, x, y + 0.5, 'route:badge');
}
