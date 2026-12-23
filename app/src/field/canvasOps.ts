// FTC Dashboard canvas ops (FieldOverlay.canvas, mirrored by KineticAdapters.ftcDashboardPacket; INTEROP-SPEC §4.3 and
// §6.3) turned into plain shapes: a small state machine over the ops, with no canvas, DOM, or theme in it, so it has a
// node test (tests/canvasOps.test.mjs).  overlayDraw.ts's drawCanvasOps draws the result on a field view.
//
// The state: stroke and fill color, stroke width, alpha, and the transform.  Translate, rotation, and scale each
// REPLACE their component (they never compose with the one before), and a point maps as origin + R·(S·p).  Ops with
// usePageFrame are in page (screen) coordinates of FTC Dashboard's field view, mapped as field x = 72 − page y and
// field y = 72 − page x, and the transform does not apply to them.  A circle or polygon with stroke: false is filled.
// Splines are sampled at 32 points.  Image ops point at assets hosted by FTC Dashboard and are skipped.
//
// Units are FTC Dashboard's: inches and radians.  Every shape comes out in the overlay's frame (FieldOverlay.frame,
// 'ftc' by default), except page-frame shapes, which are always in the FTC frame (`page: true`).
import type { DashCanvasOp } from '@shared/protocol';

/** Points per spline (a quintic in t from 0 to 1). */
export const CANVAS_SPLINE_SAMPLES = 32;
/** Half the field in FTC Dashboard's page frame (in): page (0, 0) is field (72, 72). */
export const PAGE_HALF = 72;
/** Ops read per overlay at most (the robot side drops the rest too). */
export const MAX_CANVAS_OPS = 2000;
/** Default and limits of a text op's size (px): never under the smallest readable label, never a headline. */
export const CANVAS_TEXT_PX = 12;
export const CANVAS_TEXT_MAX_PX = 18;

/** The drawing state between ops. */
export interface CanvasState {
  stroke: string;
  fill: string;
  /** Stroke width (CSS px, as FTC Dashboard draws it). */
  width: number;
  alpha: number;
  /** Transform: origin (tx, ty), rotation (rad, counter-clockwise), and scale (sx, sy). */
  tx: number;
  ty: number;
  rot: number;
  sx: number;
  sy: number;
}

/** A shape ready to draw: points in the overlay's frame (or the FTC frame when `page`). */
export type CanvasPrim =
  | { kind: 'circle'; x: number; y: number; r: number; fill: boolean; color: string; width: number; alpha: number; page: false }
  | { kind: 'path'; pts: number[]; closed: boolean; fill: boolean; color: string; width: number; alpha: number; page: boolean }
  | { kind: 'text'; x: number; y: number; text: string; color: string; size: number; alpha: number; page: boolean };

export interface CanvasResult {
  prims: CanvasPrim[];
  /** Ops left out: images, unknown types, bad numbers, and ops past MAX_CANVAS_OPS. */
  skipped: number;
}

/** The state before the first op: the browser canvas defaults FTC Dashboard starts from. */
export function canvasInitialState(): CanvasState {
  return { stroke: '#000000', fill: '#000000', width: 1, alpha: 1, tx: 0, ty: 0, rot: 0, sx: 1, sy: 1 };
}

const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * Applies a state op (stroke, fill, strokeWidth, alpha, translate, rotation, scale) to `s` and returns true; any other
 * op leaves `s` alone and returns false.  Translate, rotation, and scale replace their part of the transform.
 */
export function applyCanvasState(s: CanvasState, op: DashCanvasOp): boolean {
  switch (op.type) {
    case 'stroke':
      if (typeof op.color === 'string' && op.color.trim()) s.stroke = op.color.trim();
      return true;
    case 'fill':
      if (typeof op.color === 'string' && op.color.trim()) s.fill = op.color.trim();
      return true;
    case 'strokeWidth':
      if (fin(op.width) && op.width >= 0) s.width = op.width;
      return true;
    case 'alpha':
      if (fin(op.alpha)) s.alpha = Math.max(0, Math.min(1, op.alpha));
      return true;
    case 'translate':
      if (fin(op.x) && fin(op.y)) {
        s.tx = op.x;
        s.ty = op.y;
      }
      return true;
    case 'rotation':
      if (fin(op.rotation)) s.rot = op.rotation;
      return true;
    case 'scale':
      if (fin(op.scaleX) && fin(op.scaleY)) {
        s.sx = op.scaleX;
        s.sy = op.scaleY;
      }
      return true;
    default:
      return false;
  }
}

/** A point through the transform: origin + R·(S·p). */
export function canvasPoint(s: Pick<CanvasState, 'tx' | 'ty' | 'rot' | 'sx' | 'sy'>, x: number, y: number): [number, number] {
  const px = s.sx * x;
  const py = s.sy * y;
  const c = Math.cos(s.rot);
  const n = Math.sin(s.rot);
  return [s.tx + c * px - n * py, s.ty + n * px + c * py];
}

/** A page-frame point (FTC Dashboard's screen coordinates, inches from the top left) in the FTC field frame. */
export function pageToField(px: number, py: number, half = PAGE_HALF): [number, number] {
  return [half - py, half - px];
}

type SplineOp = Extract<DashCanvasOp, { type: 'spline' }>;

/** A spline's points [x0, y0, x1, y1, ...]: x(t) = ax t⁵ + bx t⁴ + cx t³ + dx t² + ex t + fx (y alike), t from 0 to 1. */
export function splineSamples(op: SplineOp, n = CANVAS_SPLINE_SAMPLES): number[] {
  const out: number[] = [];
  const m = Math.max(2, Math.floor(n));
  for (let i = 0; i < m; i++) {
    const t = i / (m - 1);
    out.push(
      ((((op.ax * t + op.bx) * t + op.cx) * t + op.dx) * t + op.ex) * t + op.fx,
      ((((op.ay * t + op.by) * t + op.cy) * t + op.dy) * t + op.ey) * t + op.fy,
    );
  }
  return out;
}

/** The size (px) of a CSS font such as "16px Arial", within the readable limits; CANVAS_TEXT_PX when it has none. */
export function canvasFontPx(font: unknown, minPx = 11): number {
  const m = typeof font === 'string' ? /(\d+(?:\.\d+)?)px/.exec(font) : null;
  const px = m ? Number(m[1]) : CANVAS_TEXT_PX;
  return Math.max(minPx, Math.min(CANVAS_TEXT_MAX_PX, Number.isFinite(px) ? px : CANVAS_TEXT_PX));
}

/** Point pairs from two coordinate arrays (the shorter one decides), or null when a number is missing or not finite. */
function pairs(xs: unknown, ys: unknown): [number, number][] | null {
  if (!Array.isArray(xs) || !Array.isArray(ys)) return null;
  const n = Math.min(xs.length, ys.length);
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    if (!fin(xs[i]) || !fin(ys[i])) return null;
    out.push([xs[i], ys[i]]);
  }
  return out;
}

/** A local point placed at (x, y), turned by theta, with the pivot at (pivotX, pivotY) of the shape (image and grid ops). */
function placed(x: number, y: number, theta: number, pivotX: number, pivotY: number, lx: number, ly: number): [number, number] {
  const ux = lx - pivotX;
  const uy = ly - pivotY;
  const c = Math.cos(theta);
  const n = Math.sin(theta);
  return [x + c * ux - n * uy, y + n * ux + c * uy];
}

/**
 * Runs the state machine over the ops and returns the shapes, in order.  `half` is the page frame's half field (72 in).
 * State ops change only what follows them.  Nothing in `ops` is changed.
 */
export function resolveCanvasOps(ops: readonly DashCanvasOp[] | null | undefined, opts: { half?: number; samples?: number; minTextPx?: number } = {}): CanvasResult {
  const half = opts.half ?? PAGE_HALF;
  const samples = opts.samples ?? CANVAS_SPLINE_SAMPLES;
  const prims: CanvasPrim[] = [];
  let skipped = 0;
  if (!Array.isArray(ops)) return { prims, skipped };
  const s = canvasInitialState();
  const n = Math.min(ops.length, MAX_CANVAS_OPS);
  skipped += ops.length - n;
  const map = (x: number, y: number, page: boolean): [number, number] => (page ? pageToField(x, y, half) : canvasPoint(s, x, y));
  for (let i = 0; i < n; i++) {
    const op = ops[i];
    if (!op || typeof op !== 'object') {
      skipped++;
      continue;
    }
    if (applyCanvasState(s, op)) continue;
    switch (op.type) {
      case 'circle': {
        if (!fin(op.x) || !fin(op.y) || !fin(op.radius)) {
          skipped++;
          break;
        }
        const [x, y] = canvasPoint(s, op.x, op.y);
        const fill = op.stroke === false;
        prims.push({
          kind: 'circle',
          x,
          y,
          r: Math.abs(op.radius) * (Math.abs(s.sx) + Math.abs(s.sy)) / 2,
          fill,
          color: fill ? s.fill : s.stroke,
          width: s.width,
          alpha: s.alpha,
          page: false,
        });
        break;
      }
      case 'polygon':
      case 'polyline': {
        const p = pairs(op.xPoints, op.yPoints);
        if (!p || p.length < 2) {
          skipped++;
          break;
        }
        const pts: number[] = [];
        for (const [x, y] of p) pts.push(...canvasPoint(s, x, y));
        const fill = op.type === 'polygon' && op.stroke === false;
        prims.push({ kind: 'path', pts, closed: op.type === 'polygon', fill, color: fill ? s.fill : s.stroke, width: s.width, alpha: s.alpha, page: false });
        break;
      }
      case 'spline': {
        const k = ['ax', 'bx', 'cx', 'dx', 'ex', 'fx', 'ay', 'by', 'cy', 'dy', 'ey', 'fy'] as const;
        if (!k.every((key) => fin(op[key]))) {
          skipped++;
          break;
        }
        const raw = splineSamples(op, samples);
        const pts: number[] = [];
        for (let j = 0; j + 1 < raw.length; j += 2) pts.push(...canvasPoint(s, raw[j], raw[j + 1]));
        prims.push({ kind: 'path', pts, closed: false, fill: false, color: s.stroke, width: s.width, alpha: s.alpha, page: false });
        break;
      }
      case 'text': {
        const text = typeof op.text === 'string' ? op.text.trim() : '';
        if (!text || !fin(op.x) || !fin(op.y)) {
          skipped++;
          break;
        }
        const page = op.usePageFrame === true;
        const [x, y] = map(op.x, op.y, page);
        // FTC Dashboard's theta turns the text; labels here stay upright so they can be read in any view rotation
        prims.push({ kind: 'text', x, y, text, color: op.stroke ? s.stroke : s.fill, size: canvasFontPx(op.font, opts.minTextPx), alpha: s.alpha, page });
        break;
      }
      case 'grid': {
        const nx = Math.floor(op.numTicksX);
        const ny = Math.floor(op.numTicksY);
        const nums = [op.x, op.y, op.width, op.height, op.theta ?? 0, op.pivotX ?? 0, op.pivotY ?? 0];
        if (!nums.every(fin) || !(nx >= 2) || !(ny >= 2) || nx > 200 || ny > 200) {
          skipped++;
          break;
        }
        const page = op.usePageFrame === true;
        const at = (lx: number, ly: number) => {
          const [px, py] = placed(op.x, op.y, op.theta ?? 0, op.pivotX ?? 0, op.pivotY ?? 0, lx, ly);
          return map(px, py, page);
        };
        // one line per tick: numTicksX lines across x (both edges included), numTicksY across y
        for (let j = 0; j < nx; j++) {
          const lx = (op.width * j) / (nx - 1);
          prims.push({ kind: 'path', pts: [...at(lx, 0), ...at(lx, op.height)], closed: false, fill: false, color: s.stroke, width: s.width, alpha: s.alpha, page });
        }
        for (let j = 0; j < ny; j++) {
          const ly = (op.height * j) / (ny - 1);
          prims.push({ kind: 'path', pts: [...at(0, ly), ...at(op.width, ly)], closed: false, fill: false, color: s.stroke, width: s.width, alpha: s.alpha, page });
        }
        break;
      }
      default:
        // image (an asset hosted by FTC Dashboard) and unknown types
        skipped++;
    }
  }
  return { prims, skipped };
}

// ------------------------------------------------------------------------------------------------ colors

/** [r, g, b, a] of #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), or rgba() (r, g, b 0 to 255, a 0 to 1); null for anything else. */
export function parseCanvasColor(c: unknown): [number, number, number, number] | null {
  if (typeof c !== 'string') return null;
  const s = c.trim();
  const h = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (h) {
    let x = h[1];
    if (x.length <= 4) x = x.split('').map((ch) => ch + ch).join('');
    const a = x.length === 8 ? parseInt(x.slice(6, 8), 16) / 255 : 1;
    return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16), a];
  }
  const f = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(s);
  if (!f) return null;
  let a = 1;
  if (f[4] != null) a = f[4].endsWith('%') ? parseFloat(f[4]) / 100 : parseFloat(f[4]);
  const ch = (v: string) => Math.max(0, Math.min(255, Math.round(parseFloat(v))));
  return [ch(f[1]), ch(f[2]), ch(f[3]), Math.max(0, Math.min(1, Number.isFinite(a) ? a : 1))];
}

/** #rrggbb of `color` laid over `bg` at opacity a (both [r, g, b]). */
export function blendOver(color: readonly number[], bg: readonly number[], a: number): string {
  const k = Math.max(0, Math.min(1, a));
  const ch = (i: number) => Math.round(bg[i] + (color[i] - bg[i]) * k).toString(16).padStart(2, '0');
  return `#${ch(0)}${ch(1)}${ch(2)}`;
}
