// While an optimizer result waits for an answer: the old route under the new one, and a square with an arrow at each
// place that moved.  The old route is dashed on an open path and dotted on an open auto, whose own route has dashes where
// it drives a path twice.  Line styles and squares tell them apart without color.  An open auto marks only its poses, or
// a long one would be all squares.  The old start has its name, because the robot is put down there by hand.
import type { KAuto, KPath, KPoint } from '@shared/protocol';
import { chipBox, drawChipText, LABEL_MIN_PX } from '../../../field/fieldText';
import { toScreen } from '../../../field/fieldView';
import { aroundCands } from '../../../field/labelCands';
import type { Placer } from '../../../field/placer';
import { uiFont } from '../../../lib/canvas';
import { pathOf, type EditorColors } from '../../canvas/draw';
import { curveOf, displayPath, type Model } from '../../canvas/editorModel';
import { flipPose, toPedro } from '../../math/frames';
import { useAutoBuilder } from '../../store';
import type { OptimizeResult } from '../types';
import { comparison } from './state';

/** The label of the old start gets a line to its mark from this distance on (px). */
const LEADER_GAP = 5;
/** A place that moved less than this (in) gets no mark. */
const MOVED_IN = 0.25;

const movedCache = new WeakMap<OptimizeResult, boolean>();
/** Whether a waypoint (`posesOnly`: a start or an end) of the waiting result moved, so the field shows squares. */
export function anyMoved(posesOnly: boolean): boolean {
  const r = comparison();
  if (!r) return false;
  let v = movedCache.get(r);
  if (v === undefined) {
    const files = useAutoBuilder.getState().files;
    v = r.paths.some((c) => {
      const old = (files[`path:${c.name}`]?.doc as KPath | undefined)?.waypoints ?? [];
      return old.some((w, i) => marked(i, old.length, posesOnly) && c.path.waypoints[i] && Math.hypot(c.path.waypoints[i].anchor.x - w.anchor.x, c.path.waypoints[i].anchor.y - w.anchor.y) >= MOVED_IN);
    });
    movedCache.set(r, v);
  }
  return v;
}
const marked = (i: number, n: number, posesOnly: boolean) => !posesOnly || i === 0 || i === n - 1;

interface Moved {
  from: [number, number];
  to: [number, number];
  start: boolean;
}

/**
 * Draws the old routes and the marks of what moved, all under the new route.  The labels keep off the marks.  Returns
 * what draws the mark of the old start, which the robot at the new start would hide.
 */
export function drawComparison(ctx: CanvasRenderingContext2D, m: Model, C: EditorColors, placer: Placer): () => void {
  const result = comparison();
  const onTop: (() => void)[] = [];
  if (!result) return () => {};
  const drives = m.am ? new Set(m.am.tl.drives.map((d) => d.path)) : null;
  const files = useAutoBuilder.getState().files;
  const moves: Moved[] = [];
  // The start of an auto is its own starting pose, else where its first drive starts.
  const oldStart = m.am ? (files[`auto:${m.am.name}`]?.doc as KAuto | undefined)?.startingPose : null;
  const newStart = m.am?.doc.startingPose;
  const first = m.am?.tl.drives.length ? m.am.tl.drives.reduce((a, d) => (d.t0 < a.t0 ? d : a)).path : null;
  if (oldStart && newStart && Math.hypot(newStart.x - oldStart.x, newStart.y - oldStart.y) >= MOVED_IN) {
    const at = (p: typeof oldStart) => {
      const q = m.flipping ? flipPose(m.project.allianceFlip, m.project.frame, m.S, p) : p;
      return m.pscr(q.x, q.y);
    };
    moves.push({ from: at(oldStart), to: at(newStart), start: true });
  }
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
      if (!to || !marked(i, old.waypoints.length, !!drives) || Math.hypot(to.x - w.anchor.x, to.y - w.anchor.y) < MOVED_IN) return;
      moves.push({ from: scr(old.frame, w.anchor), to: scr(now.frame, to), start: i === 0 && (drives ? !oldStart && c.name === first : true) });
    });
  }
  // Two paths that meet in a moved pose give the same mark twice; the start is the one that keeps its name.
  const seen = new Set<string>();
  for (const v of moves.sort((a, b) => Number(b.start) - Number(a.start))) {
    const id = [...v.from, ...v.to].map(Math.round).join();
    if (!seen.has(id)) {
      const mark = drawMove(ctx, v, C, placer);
      if (v.start) onTop.push(mark);
      else mark();
    }
    seen.add(id);
  }
  return () => onTop.forEach((mark) => mark());
}

/** Reserves the room of a mark, and queues the label of a start.  Returns what draws the mark. */
function drawMove(ctx: CanvasRenderingContext2D, { from: [x0, y0], to: [x1, y1], start }: Moved, C: EditorColors, placer: Placer): () => void {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const half = start ? 7 : 5;
  placer.box({ x: x0 - half, y: y0 - half, w: 2 * half, h: 2 * half }, 1);
  let label: { x: number; y: number; w: number; h: number } | null = null;
  let marked = false;
  // from the label to the square; the label and the mark are drawn at different times
  const leader = () => {
    if (!label || !marked) return;
    const tx = Math.max(label.x, Math.min(x0, label.x + label.w));
    const ty = Math.max(label.y, Math.min(y0, label.y + label.h));
    const far = Math.hypot(tx - x0, ty - y0);
    if (far <= half + LEADER_GAP) return;
    const at = half / Math.max(Math.abs(tx - x0), Math.abs(ty - y0));
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x0 + (tx - x0) * at, y0 + (ty - y0) * at);
    ctx.lineTo(tx, ty);
    ctx.strokeStyle = C.halo;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();
  };
  if (start) {
    const font = uiFont(LABEL_MIN_PX, 700);
    const chip = chipBox(ctx, font, 'Old start', 4, 1);
    placer.label({
      prio: 70, // before the step numbers, which have more places to go
      w: chip.w,
      h: chip.h,
      em: LABEL_MIN_PX,
      group: 'ab:oldStart',
      cands: aroundCands(x0, y0, half, chip.w, chip.h, 3, placer),
      leader: [x0, y0],
      leaderFrom: half + LEADER_GAP,
      keep: true,
      draw: (box) => {
        label = { x: box.x, y: box.y, w: chip.w, h: chip.h };
        leader();
        drawChipText(ctx, 'Old start', box, { font, color: C.P.text, bg: C.P.panel, border: C.ink, padX: 4, padY: 1, radius: 4, src: 'ab:oldStart' });
      },
    });
  }
  const arrow = len > (start ? 14 : 26);
  const stop = start ? Math.max(0, Math.min(12, len - half - 12)) : 12;
  const ux = (x1 - x0) / (len || 1);
  const uy = (y1 - y0) / (len || 1);
  // The arrow stops at the edge of the waypoint's disc; a short move has room for the square only, but a start always
  // gets one that shows.
  const [tx, ty] = [x1 - ux * stop, y1 - uy * stop];
  if (arrow) placer.line(x0, y0, tx, ty);
  return () => {
    marked = true;
    leader();
    ctx.save();
    ctx.lineJoin = 'round';
    if (arrow) {
      const line = () => {
        ctx.beginPath();
        ctx.moveTo(x0 + ux * (half + 1), y0 + uy * (half + 1));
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
    ctx.rect(x0 - half, y0 - half, 2 * half, 2 * half);
    ctx.fill();
    ctx.stroke();
    if (start) {
      ctx.fillStyle = C.ink;
      ctx.fillRect(x0 - 3, y0 - 3, 6, 6);
    }
    ctx.restore();
  };
}
