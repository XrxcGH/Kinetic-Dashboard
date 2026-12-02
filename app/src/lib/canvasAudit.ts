// Dev-only registry of what canvas drawing code puts on screen, read by the UI audit (scripts/ui-audit, npm run audit:ui)
// to find labels that collide with each other, with dots and badges, or with structure lines.  It is OFF unless
// globalThis.__kineticAudit is truthy (only the audit sets it): every helper then returns at its first line.
//
// globalThis.__kineticCanvasText = { [canvasId]: { id, w, h, items: AuditItem[] } }.  Coordinates are canvas
// backing-store pixels (after the context transform); the audit converts them to CSS pixels.  The canvas gets a
// data-audit-id attribute so the audit can find it.

export interface AuditItem {
  kind: 'text' | 'mark' | 'seg';
  /** Who drew it, e.g. 'field:tile', 'field:op', 'field:robot'. */
  src: string;
  text?: string;
  /** Font size in backing-store px (text only). */
  px?: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Segment end (kind 'seg': x,y to x2,y2). */
  x2?: number;
  y2?: number;
}

interface AuditCanvas {
  id: string;
  w: number;
  h: number;
  items: AuditItem[];
}

type AuditGlobal = typeof globalThis & { __kineticAudit?: unknown; __kineticCanvasText?: Record<string, AuditCanvas>; __kineticCanvasSeq?: number };
const G = globalThis as AuditGlobal;

/** True while the UI audit runs (cheap: one property read). */
export const canvasAuditOn = (): boolean => !!G.__kineticAudit;

function entry(ctx: CanvasRenderingContext2D): AuditCanvas | null {
  const c = ctx.canvas as HTMLCanvasElement;
  if (!c || !c.dataset) return null; // OffscreenCanvas
  if (c.dataset.kineticExport) return null; // a detached PNG export canvas (lib/pngExport.ts): never on screen
  let id = c.dataset.auditId;
  if (!id) id = c.dataset.auditId = `c${(G.__kineticCanvasSeq = (G.__kineticCanvasSeq ?? 0) + 1)}`;
  const reg = (G.__kineticCanvasText ??= {});
  const e = (reg[id] ??= { id, w: c.width, h: c.height, items: [] });
  e.w = c.width;
  e.h = c.height;
  return e;
}

/** The point (x, y) in context units, mapped through the transform `m` to canvas pixels. */
function tx(m: DOMMatrix, x: number, y: number) {
  return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
}

function bbox(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
  const m = ctx.getTransform();
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ]) {
    const p = tx(m, x, y);
    xs.push(p.x);
    ys.push(p.y);
  }
  const l = Math.min(...xs);
  const t = Math.min(...ys);
  return { x: l, y: t, w: Math.max(...xs) - l, h: Math.max(...ys) - t };
}

/** Starts a new frame for this canvas (forgets what it drew before). */
export function auditFrame(ctx: CanvasRenderingContext2D): void {
  if (!G.__kineticAudit) return;
  const e = entry(ctx);
  if (e) e.items = [];
}

/** Records a label drawn with fillText/strokeText at (x, y) in the context's current font, alignment, and transform. */
export function auditText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, src: string): void {
  if (!G.__kineticAudit || !text) return;
  const e = entry(ctx);
  if (!e) return;
  const mt = ctx.measureText(text);
  const r = bbox(ctx, x - mt.actualBoundingBoxLeft, y - mt.actualBoundingBoxAscent, x + mt.actualBoundingBoxRight, y + mt.actualBoundingBoxDescent);
  const m = ctx.getTransform();
  const px = (parseFloat(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1] ?? '0') || 0) * Math.hypot(m.a, m.b);
  e.items.push({ kind: 'text', src, text, px, ...r });
}

/** Records a dot, badge, or icon (labels should not sit on it): a circle of radius r at (x, y), in context units. */
export function auditDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, src: string): void {
  if (!G.__kineticAudit) return;
  const e = entry(ctx);
  if (e) e.items.push({ kind: 'mark', src, ...bbox(ctx, x - r, y - r, x + r, y + r) });
}

/** Records the sides of a polyline [x0, y0, x1, y1, ...] (context units) as structure lines. */
export function auditPath(ctx: CanvasRenderingContext2D, pts: number[], close: boolean, src: string): void {
  if (!G.__kineticAudit) return;
  const n = pts.length >> 1;
  for (let i = 0; i + 1 < n; i++) auditSegment(ctx, pts[2 * i], pts[2 * i + 1], pts[2 * i + 2], pts[2 * i + 3], src);
  if (close && n > 2) auditSegment(ctx, pts[2 * n - 2], pts[2 * n - 1], pts[0], pts[1], src);
}

/** Records a structure line from (x0, y0) to (x1, y1), in context units. */
export function auditSegment(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, src: string): void {
  if (!G.__kineticAudit) return;
  const e = entry(ctx);
  if (!e) return;
  const m = ctx.getTransform();
  const a = tx(m, x0, y0);
  const b = tx(m, x1, y1);
  e.items.push({ kind: 'seg', src, x: a.x, y: a.y, x2: b.x, y2: b.y, w: 0, h: 0 });
}
