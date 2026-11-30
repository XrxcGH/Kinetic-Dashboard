// Field geometry + canvas drawing for the Field widget.  Internally every point is in the "pedro" frame:
// origin at a field corner, x right, y up, 0..size inches.  The 'ftc' frame is centered: ftc = pedro - size/2.
import type { FieldOp } from '@shared/protocol';
import { cssVar } from '../lib/theme';
import { monoFont, resolveColor, uiFont, withAlpha } from './util';

export type Frame = 'pedro' | 'ftc';
export type Rotation = 0 | 90 | 180 | 270;

export interface View {
  cx: number; // screen center of the field (CSS px)
  cy: number;
  scale: number; // px per inch
  rot: Rotation; // field rotated counter-clockwise on screen
  mirror: boolean; // flip left/right after rotating
  S: number; // field size, inches
}

const COS: Record<Rotation, number> = { 0: 1, 90: 0, 180: -1, 270: 0 };
const SIN: Record<Rotation, number> = { 0: 0, 90: 1, 180: 0, 270: -1 };

export function makeView(w: number, h: number, S: number, rot: Rotation, mirror: boolean, margin = 14): View {
  const side = Math.max(10, Math.min(w, h) - margin * 2);
  return { cx: w / 2, cy: h / 2, scale: side / S, rot, mirror, S };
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

/** Converts a point from a topic's frame into pedro. */
export function fromFrame(frame: Frame | undefined, S: number, x: number, y: number): [number, number] {
  return frame === 'ftc' ? [x + S / 2, y + S / 2] : [x, y];
}
/** Converts a pedro point into the display frame. */
export function toFrame(frame: Frame, S: number, x: number, y: number): [number, number] {
  return frame === 'ftc' ? [x - S / 2, y - S / 2] : [x, y];
}

/** Tile name like "C1": letters along x, numbers along y (6 x 6 tiles by default). */
export function tileName(S: number, tiles: number, x: number, y: number): string {
  if (x < 0 || y < 0 || x > S || y > S) return '';
  const t = S / tiles;
  const col = Math.min(tiles - 1, Math.floor(x / t));
  const row = Math.min(tiles - 1, Math.floor(y / t));
  return String.fromCharCode(65 + col) + (row + 1);
}

// ------------------------------------------------------------------------------------------------ drawing

export function drawField(ctx: CanvasRenderingContext2D, v: View, tiles: number) {
  const S = v.S;
  const [x0, y0] = toScreen(v, 0, 0);
  const [x1, y1] = toScreen(v, S, S);
  const left = Math.min(x0, x1);
  const top = Math.min(y0, y1);
  const size = S * v.scale;
  ctx.fillStyle = cssVar('--field-bg');
  ctx.fillRect(left, top, size, size);
  const t = S / tiles;
  ctx.fillStyle = cssVar('--field-tile');
  for (let i = 0; i < tiles; i++)
    for (let j = 0; j < tiles; j++) {
      if ((i + j) % 2) continue;
      poly(ctx, v, [i * t, j * t, (i + 1) * t, j * t, (i + 1) * t, (j + 1) * t, i * t, (j + 1) * t]);
      ctx.fill();
    }
  ctx.strokeStyle = cssVar('--field-line');
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= tiles; i++) {
    line(ctx, v, i * t, 0, i * t, S);
    line(ctx, v, 0, i * t, S, i * t);
  }
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.strokeStyle = cssVar('--border-strong');
  ctx.strokeRect(left, top, size, size);

  // origin + axes so the orientation is always clear
  const len = Math.min(18, S / 6);
  const [ox, oy] = toScreen(v, 0, 0);
  const [ax, ay] = toScreen(v, len, 0);
  const [bx, by] = toScreen(v, 0, len);
  ctx.lineWidth = 2;
  arrow(ctx, ox, oy, ax, ay, cssVar('--stop'));
  arrow(ctx, ox, oy, bx, by, cssVar('--go'));
  ctx.font = uiFont(11, 600);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = cssVar('--stop');
  const [lx, ly] = toScreen(v, len + 5, 0);
  ctx.fillText('x', lx, ly);
  ctx.fillStyle = cssVar('--go');
  const [mx, my] = toScreen(v, 0, len + 5);
  ctx.fillText('y', mx, my);

  // tile labels along two edges (letters along x, numbers along y)
  if (t * v.scale > 34) {
    ctx.font = uiFont(10, 500);
    ctx.fillStyle = withAlpha(cssVar('--muted') || '#888888', 0.9);
    for (let i = 0; i < tiles; i++) {
      const [px, py] = toScreen(v, (i + 0.5) * t, 3);
      ctx.fillText(String.fromCharCode(65 + i), px, py);
      const [qx, qy] = toScreen(v, 3, (i + 0.5) * t);
      ctx.fillText(String(i + 1), qx, qy);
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
  w: number; // side to side (in)
  l: number; // front to back (in)
  label?: string;
  ghost?: boolean; // dashed outline, no fill
  alpha?: number;
  labelBelow?: boolean;
}

/** Robot outline (pose in pedro inches, heading in radians, 0 = +x). */
export function drawRobot(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, h: number, st: RobotStyle) {
  const c = Math.cos(h);
  const s = Math.sin(h);
  const hl = st.l / 2;
  const hw = st.w / 2;
  const corner = (f: number, l: number): [number, number] => [x + f * c - l * s, y + f * s + l * c];
  const pts = [corner(hl, hw), corner(hl, -hw), corner(-hl, -hw), corner(-hl, hw)];
  ctx.save();
  ctx.globalAlpha = st.alpha ?? 1;
  ctx.beginPath();
  pts.forEach(([px, py], i) => {
    const [sx, sy] = toScreen(v, px, py);
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  });
  ctx.closePath();
  if (st.ghost) {
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = st.color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    ctx.fillStyle = withAlpha(st.color, 0.22);
    ctx.fill();
    ctx.strokeStyle = st.color;
    ctx.lineWidth = 2;
    ctx.stroke();
    // front edge, thicker
    const [f0x, f0y] = toScreen(v, ...pts[0]);
    const [f1x, f1y] = toScreen(v, ...pts[1]);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(f0x, f0y);
    ctx.lineTo(f1x, f1y);
    ctx.stroke();
  }
  // heading arrow
  const [sx, sy] = toScreen(v, x, y);
  const [ex, ey] = toScreen(v, x + c * hl * 0.9, y + s * hl * 0.9);
  ctx.lineWidth = 2;
  arrow(ctx, sx, sy, ex, ey, st.color, 6);
  ctx.beginPath();
  ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
  ctx.fill();
  if (st.label) {
    ctx.font = uiFont(11, 600);
    ctx.textAlign = 'center';
    ctx.textBaseline = st.labelBelow ? 'top' : 'bottom';
    const r = (Math.max(st.w, st.l) / 2) * v.scale * 1.05;
    ctx.lineWidth = 3;
    ctx.strokeStyle = cssVar('--bg');
    ctx.strokeText(st.label, sx, st.labelBelow ? sy + r + 2 : sy - r - 2);
    ctx.fillStyle = cssVar('--text');
    ctx.fillText(st.label, sx, st.labelBelow ? sy + r + 2 : sy - r - 2);
  }
  ctx.restore();
}

/** One FieldOverlay op (points already in the overlay's frame, converted here). */
export function drawOp(ctx: CanvasRenderingContext2D, v: View, op: FieldOp, frame: Frame | undefined, robotW: number, robotL: number) {
  const accent = cssVar('--accent');
  const conv = (x: number, y: number) => fromFrame(frame, v.S, x, y);
  const convPts = (pts: number[]) => {
    const out: number[] = [];
    for (let i = 0; i + 1 < pts.length; i += 2) out.push(...conv(pts[i], pts[i + 1]));
    return out;
  };
  ctx.save();
  const stroke = resolveColor((op as { color?: string }).color, accent);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = (op as { width?: number }).width ?? 2;
  switch (op.op) {
    case 'circle': {
      const [x, y] = conv(op.x, op.y);
      const [sx, sy] = toScreen(v, x, y);
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(1, op.r * v.scale), 0, Math.PI * 2);
      if (op.fill) {
        ctx.fillStyle = resolveColor(op.fill, stroke);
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
        ctx.fillStyle = resolveColor(op.fill, stroke);
        ctx.fill();
      }
      ctx.stroke();
      break;
    }
    case 'rect': {
      const [x, y] = conv(op.x, op.y);
      poly(ctx, v, [x, y, x + op.w, y, x + op.w, y + op.h, x, y + op.h], true);
      if (op.fill) {
        ctx.fillStyle = resolveColor(op.fill, stroke);
        ctx.fill();
      }
      ctx.stroke();
      break;
    }
    case 'text': {
      const [x, y] = conv(op.x, op.y);
      const [sx, sy] = toScreen(v, x, y);
      ctx.font = uiFont(op.size ?? 12, 600);
      ctx.fillStyle = resolveColor(op.color, cssVar('--text'));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(op.text, sx, sy);
      break;
    }
    case 'robot': {
      const [x, y] = conv(op.x, op.y);
      drawRobot(ctx, v, x, y, op.h, { color: resolveColor(op.color, accent), w: op.w ?? robotW, l: op.l ?? robotL, ghost: true });
      break;
    }
  }
  ctx.restore();
}

/** A rounded info box with lines of text, anchored at a corner of the canvas. */
export function drawInfoBox(ctx: CanvasRenderingContext2D, lines: { text: string; color?: string }[], x: number, y: number, anchor: 'bl' | 'tl' | 'tr' | 'br') {
  if (!lines.length) return;
  ctx.save();
  ctx.font = monoFont(12, 500);
  const lh = 16;
  const pad = 6;
  const w = Math.max(...lines.map((l) => ctx.measureText(l.text).width)) + pad * 2;
  const h = lines.length * lh + pad * 2 - 2;
  const bx = anchor === 'tr' || anchor === 'br' ? x - w : x;
  const by = anchor === 'bl' || anchor === 'br' ? y - h : y;
  ctx.fillStyle = withAlpha(cssVar('--panel') || '#1d1730', 0.88);
  ctx.strokeStyle = cssVar('--border');
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(bx, by, w, h, 5);
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  lines.forEach((l, i) => {
    ctx.fillStyle = l.color ?? cssVar('--text-2');
    ctx.fillText(l.text, bx + pad, by + pad + i * lh);
  });
  ctx.restore();
}

/** Trail color for a speed (in/s): slow = purple/blue, fast = red. */
export function speedColor(speed: number, max: number): string {
  const f = Math.max(0, Math.min(1, speed / max));
  const hue = 265 - f * 265;
  return `hsl(${hue}, 85%, 58%)`;
}
