// Draws the running pathfind leg (field/pathfindLive.ts) on a field canvas: the planned path (optional: the 2D Field
// widget already draws Field/AutoTrajectory with its other paths), the driven trail since the leg started, and the goal
// marker (a ring with a center dot and a heading tick; a cross in the ring after a failure) with its name on a chip.
// Shared by the 2D Field widget (with the Autos page field) and the Auto Builder canvas.  Shape and words carry the
// meaning, never color alone: the planned path is dashed, the trail solid, the goal a ring with a label.
import { onRobotMessage, useRobot } from '../robot/store';
import { getTrail } from '../robot/poseTrail';
import { chipBox, drawChipText, LABEL_MIN_PX } from './fieldText';
import { toScreen, type View } from './fieldView';
import { aroundCands } from './labelCands';
import type { Placer } from './placer';
import { uiFont, withAlpha, type Palette } from '../lib/canvas';
import {
  PATHFIND_POSE_TOPIC, PATHFIND_TOPICS, pathfindFrame, pathfindGoalLabel, pathfindText, readPathfindLive, trailSince, type PathfindLive,
} from './pathfindLive';

// ---- when the leg started (robot ms): the first message with a new Run value
let legStart: number | null = null;
let lastRun: unknown = undefined;
onRobotMessage((msg) => {
  if (msg.t !== 'values') return;
  // the robot clock restarted (a new robot app counts legs from 1 again): forget the old leg
  if (legStart != null && msg.ts < legStart) {
    legStart = null;
    lastRun = undefined;
  }
  const run = msg.v[PATHFIND_TOPICS.run];
  if (run === undefined || run === lastRun) return;
  lastRun = run;
  legStart = msg.ts;
});

/** The leg's driven trail (pedro inches, flat), from the runner pose's history; empty while no leg runs. */
export function pathfindTrail(S: number): number[] {
  const st = useRobot.getState();
  if (st.values[PATHFIND_TOPICS.status] !== 'running') return [];
  return trailSince(getTrail(PATHFIND_POSE_TOPIC), legStart, pathfindFrame(st), S);
}

/** The leg to draw now, or null. */
export function currentPathfind(S: number): PathfindLive | null {
  return readPathfindLive(useRobot.getState(), S);
}

/** The leg's sentence for an accessible name or readout ('' when there is none), re-rendered when it changes. */
export function usePathfindText(S: number): string {
  return useRobot((s) => {
    const live = readPathfindLive(s, S);
    return live ? pathfindText(live) : '';
  });
}

export interface PathfindDrawStyle {
  P: Palette;
  /** Goal marker and its chip border. */
  goalInk: string;
  /** Driven trail. */
  trailInk: string;
  /** Planned path (drawn dashed); omit to leave the planned path to the caller. */
  plannedInk?: string;
  planned?: readonly number[];
  trail?: readonly number[];
  /** Labels go through the frame's placer when there is one (keep off other labels), else beside the ring. */
  placer?: Placer;
  /** Draw the goal's name (off on very small fields). */
  label?: boolean;
}

function polyline(ctx: CanvasRenderingContext2D, v: View, pts: readonly number[]): number[] {
  const scr: number[] = [];
  ctx.beginPath();
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const [x, y] = toScreen(v, pts[i], pts[i + 1]);
    scr.push(x, y);
    if (i) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
  return scr;
}

/** Draws the leg: planned path (when given), driven trail, then the goal marker on top. */
export function drawPathfindLive(ctx: CanvasRenderingContext2D, v: View, live: PathfindLive, st: PathfindDrawStyle) {
  const { P } = st;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (st.planned && st.planned.length >= 4 && st.plannedInk && live.status === 'running') {
    const scr = polyline(ctx, v, st.planned);
    ctx.setLineDash([7, 5]);
    ctx.strokeStyle = st.plannedInk;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
    st.placer?.path(scr, false, 0.5);
  }
  if (st.trail && st.trail.length >= 4) {
    const scr = polyline(ctx, v, st.trail);
    // a thin halo keeps the trail readable over tiles, tape, and the planned path
    ctx.strokeStyle = withAlpha(P.bg, 0.55);
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = st.trailInk;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    st.placer?.path(scr, false, 0.5);
  }
  const g = live.goal;
  if (g) {
    const [gx, gy] = toScreen(v, g.x, g.y);
    const failed = live.status === 'failed';
    const ink = failed ? P.stop : st.goalInk;
    const r = 8;
    // heading tick: from the ring out, along the goal heading (screen direction of a 1 in step)
    const [hx, hy] = toScreen(v, g.x + Math.cos(g.h), g.y + Math.sin(g.h));
    const len = Math.hypot(hx - gx, hy - gy) || 1;
    const ux = (hx - gx) / len;
    const uy = (hy - gy) / len;
    ctx.strokeStyle = P.bg;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(gx, gy, r, 0, Math.PI * 2);
    if (!failed) {
      ctx.moveTo(gx + ux * r, gy + uy * r);
      ctx.lineTo(gx + ux * (r + 7), gy + uy * (r + 7));
    }
    ctx.stroke();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.stroke();
    if (failed) {
      const k = r * 0.5;
      ctx.beginPath();
      ctx.moveTo(gx - k, gy - k);
      ctx.lineTo(gx + k, gy + k);
      ctx.moveTo(gx + k, gy - k);
      ctx.lineTo(gx - k, gy + k);
      ctx.stroke();
    } else {
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(gx, gy, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    st.placer?.block(gx, gy, r + 3);
    if (st.label !== false) {
      const text = pathfindGoalLabel(live);
      const font = uiFont(LABEL_MIN_PX, 600);
      const b = chipBox(ctx, font, text, 4, 1);
      const draw = (box: { x: number; y: number; w: number; h: number }) =>
        drawChipText(ctx, text, box, { font, color: P.text, bg: P.panel, border: withAlpha(ink, 0.9), padX: 4, padY: 1, radius: 4, src: 'field:pathfind' });
      if (st.placer) {
        st.placer.label({ prio: 65, w: b.w, h: b.h, text: b.text, em: LABEL_MIN_PX, group: 'pathfind', cands: aroundCands(gx, gy, r + 2, b.w, b.h, 3, st.placer), lineCost: 0.3, keep: true, draw });
      } else {
        // beside the ring, kept inside the canvas
        const cw = ctx.canvas.clientWidth || ctx.canvas.width;
        let x = gx + r + 6;
        if (x + b.w > cw - 4) x = gx - r - 6 - b.w;
        const y = Math.max(4, gy - b.h / 2);
        draw({ x, y, w: b.w, h: b.h });
      }
    }
  }
  ctx.restore();
}
