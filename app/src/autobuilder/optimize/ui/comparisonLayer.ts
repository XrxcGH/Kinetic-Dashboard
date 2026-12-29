// While an optimizer result waits for an answer: the old route under the new one, and a square with an arrow at each
// place that moved.  The old route is dashed on an open path and dotted on an open auto, whose own route has dashes where
// it drives a path twice.  Line styles and squares tell them apart without color.
import type { KPath, KPoint } from '@shared/protocol';
import { toScreen } from '../../../field/fieldView';
import { pathOf, type EditorColors } from '../../canvas/draw';
import { curveOf, displayPath, type Model } from '../../canvas/editorModel';
import { toPedro } from '../../math/frames';
import { useAutoBuilder } from '../../store';
import type { OptimizeResult } from '../types';
import { comparison } from './state';

/** A place that moved less than this (in) gets no mark. */
const MOVED_IN = 0.25;

const movedCache = new WeakMap<OptimizeResult, boolean>();
/** Whether a waypoint of the waiting result moved, so the field shows squares. */
export function anyMoved(): boolean {
  const r = comparison();
  if (!r) return false;
  let v = movedCache.get(r);
  if (v === undefined) {
    const files = useAutoBuilder.getState().files;
    v = r.paths.some((c) => {
      const old = (files[`path:${c.name}`]?.doc as KPath | undefined)?.waypoints ?? [];
      return old.some((w, i) => c.path.waypoints[i] && Math.hypot(c.path.waypoints[i].anchor.x - w.anchor.x, c.path.waypoints[i].anchor.y - w.anchor.y) >= MOVED_IN);
    });
    movedCache.set(r, v);
  }
  return v;
}

/** Draws the old routes; returns what draws the moved places, over the new route (null = nothing to compare). */
export function drawComparison(ctx: CanvasRenderingContext2D, m: Model, C: EditorColors): (() => void) | null {
  const result = comparison();
  if (!result) return null;
  const drives = m.am ? new Set(m.am.tl.drives.map((d) => d.path)) : null;
  const files = useAutoBuilder.getState().files;
  const moves: [number, number, number, number][] = [];
  for (const c of result.paths) {
    if (drives ? !drives.has(c.name) : c.name !== m.pm?.name) continue;
    const doc = files[`path:${c.name}`]?.doc as KPath | undefined;
    if (!doc) continue;
    const old = displayPath(doc, m.project, m.flipping);
    const now = displayPath(c.path, m.project, m.flipping);
    const scr = (frame: KPath['frame'], p: KPoint) => {
      const q = toPedro(frame, m.S, p.x, p.y);
      return toScreen(m.view, q.x, q.y);
    };
    ctx.save();
    ctx.lineJoin = 'round';
    pathOf(ctx, curveOf(old).map((p) => scr(old.frame, p)));
    ctx.strokeStyle = C.halo;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = C.muted;
    if (drives) {
      ctx.lineCap = 'round';
      ctx.lineWidth = 3.5;
      ctx.setLineDash([0.1, 7]);
    } else {
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 6]);
    }
    ctx.stroke();
    ctx.restore();
    old.waypoints.forEach((w, i) => {
      const to = now.waypoints[i]?.anchor;
      if (to && Math.hypot(to.x - w.anchor.x, to.y - w.anchor.y) >= MOVED_IN) moves.push([...scr(old.frame, w.anchor), ...scr(now.frame, to)]);
    });
  }
  return () => {
    // Two paths that meet in a moved pose give the same mark twice.
    const seen = new Set<string>();
    for (const [x0, y0, x1, y1] of moves) {
      const id = [x0, y0, x1, y1].map(Math.round).join();
      if (!seen.has(id)) drawMove(ctx, x0, y0, x1, y1, C);
      seen.add(id);
    }
  };
}

function drawMove(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, C: EditorColors) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const ux = (x1 - x0) / (len || 1);
  const uy = (y1 - y0) / (len || 1);
  ctx.save();
  ctx.lineJoin = 'round';
  // The arrow stops at the edge of the waypoint's disc; a short move has room for the square only.
  if (len > 26) {
    const [tx, ty] = [x1 - ux * 12, y1 - uy * 12];
    const line = () => {
      ctx.beginPath();
      ctx.moveTo(x0 + ux * 6, y0 + uy * 6);
      ctx.lineTo(tx, ty);
      ctx.moveTo(tx - ux * 6 - uy * 4, ty - uy * 6 + ux * 4);
      ctx.lineTo(tx, ty);
      ctx.lineTo(tx - ux * 6 + uy * 4, ty - uy * 6 - ux * 4);
      ctx.stroke();
    };
    ctx.strokeStyle = C.halo;
    ctx.lineWidth = 4.5;
    line();
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.5;
    line();
  }
  ctx.fillStyle = C.halo;
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 1.75;
  ctx.beginPath();
  ctx.rect(x0 - 5, y0 - 5, 10, 10);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
