// What the user is drawing right now on the field editor: a new no-go area or zone, the measuring line, and snap guides.
import type { KPoint } from '@shared/protocol';
import { toScreen } from '../../field/fieldView';
import { monoFont, withAlpha } from '../../lib/canvas';
import { shapePolygon } from '../math/collision';
import type { DragKind, SnapMarks } from './dragEdits';
import { drawStretch, haloText, pathOf, ring, type EditorColors } from './draw';
import { fmt, type Model } from './editorModel';
import { curveRange, flipDisp, rectFromCorners } from './geometry';

export interface Drafts {
  drag: DragKind | null;
  /** Corners of the polygon being drawn (project frame). */
  polygon: KPoint[] | null;
  measure: { a: KPoint; b: KPoint } | null;
  marks: SnapMarks;
  /** The pointer, in screen px. */
  pointer: { x: number; y: number } | null;
}

export function drawDrafts(ctx: CanvasRenderingContext2D, m: Model, C: EditorColors, { drag: d, polygon, measure, marks, pointer }: Drafts) {
  ctx.save();
  ctx.strokeStyle = C.keepOut;
  ctx.fillStyle = withAlpha(C.keepOut, 0.12);
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  if (d?.kind === 'draftRect') {
    const sh = rectFromCorners(d.start, d.end, 1, 0.001);
    const poly = (shapePolygon(sh) ?? []).map((p) => m.pscr(p.x, p.y));
    pathOf(ctx, poly, true);
    ctx.fill();
    ctx.stroke();
  } else if (d?.kind === 'draftCircle') {
    const [cx, cy] = m.pscr(d.start.x, d.start.y);
    const r = Math.hypot(d.end.x - d.start.x, d.end.y - d.start.y) * m.view.scale;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(1, r), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (d?.kind === 'zoneDraft' && m.pm) {
    const pts = curveRange(m.pm.curve, d.t0, d.t1).map((p) => m.pm!.scr(p.x, p.y));
    ctx.setLineDash([]);
    drawStretch(ctx, pts.map(([x, y]) => ({ x, y })), d.zone === 'constraint' ? C.zone : C.aim, 16, 0.45);
  }
  if (polygon && polygon.length) {
    const pts = polygon.map((p) => m.pscr(p.x, p.y));
    const cur = pointer ? [pointer.x, pointer.y] : null;
    pathOf(ctx, cur ? [...pts, cur as [number, number]] : pts);
    ctx.stroke();
    ctx.setLineDash([]);
    pts.forEach(([x, y], i) => {
      ctx.fillStyle = i === 0 ? C.keepOut : C.P.panel;
      ctx.beginPath();
      ctx.rect(x - 4.5, y - 4.5, 9, 9);
      ctx.fill();
      ctx.stroke();
    });
    if (polygon.length >= 3) ring(ctx, pts[0][0], pts[0][1], 10, C.keepOut, 1.5);
  }
  ctx.restore();
  if (measure) {
    const a = m.pscr(measure.a.x, measure.a.y);
    const b = m.pscr(measure.b.x, measure.b.y);
    ctx.save();
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const [x, y] of [a, b]) {
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = C.ink;
      ctx.fill();
    }
    ctx.restore();
    const dx = measure.b.x - measure.a.x;
    const dy = measure.b.y - measure.a.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const ang = Math.atan2(dy, dx) * (180 / Math.PI);
    haloText(ctx, `${fmt(dist)} in (${Math.round(dist * 25.4)} mm) · ${fmt(ang, 0)}°`, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 14, C.ink, C.halo, monoFont(11, 600));
  }
  // snap guides (dashed, accent) and seams the point snapped to
  if (d && m.s.view.showGuides && (marks.guides.length || marks.seams.length)) {
    const toS = (frame: 'path' | 'project', p: KPoint): [number, number] => {
      if (frame === 'project' || !m.pm) return m.pscr(p.x, p.y);
      const q = flipDisp(m.pm.dflip, p.x, p.y);
      return m.pm.scr(q.x, q.y);
    };
    ctx.save();
    const [fx0, fy0] = toScreen(m.view, 0, 0);
    const [fx1, fy1] = toScreen(m.view, m.S, m.S);
    ctx.beginPath();
    ctx.rect(Math.min(fx0, fx1), Math.min(fy0, fy1), Math.abs(fx1 - fx0), Math.abs(fy1 - fy0));
    ctx.clip();
    ctx.strokeStyle = C.accent;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    for (const g of marks.guides) {
      const a = toS(g.frame, g.a);
      const b = toS(g.frame, g.b);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
      ring(ctx, a[0], a[1], 5, C.accent, 1.5);
    }
    ctx.globalAlpha = 0.7;
    ctx.setLineDash([2, 4]);
    for (const sl of marks.seams) {
      const span = 2 * m.S;
      const p0 = sl.axis === 'x' ? { x: sl.value, y: -span } : { x: -span, y: sl.value };
      const p1 = sl.axis === 'x' ? { x: sl.value, y: span } : { x: span, y: sl.value };
      const a = toS(sl.frame, p0);
      const b = toS(sl.frame, p1);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
    ctx.restore();
  }
}
