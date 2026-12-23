// Draws a robot on the field: solid, a ghost, an estimate, or a follower's target.
import { auditDot, auditText } from '../lib/canvasAudit';
import { uiFont, withAlpha, type Palette } from '../lib/canvas';
import { arrow } from './fieldDraw';
import { canvasCss, chipBox, drawChipText, fitText, LABEL_MIN_PX } from './fieldText';
import { toScreen, type View } from './fieldView';
import { aroundInto, putCand } from './labelCands';
import type { Placer } from './placer';
import { ESTIMATE_DASH, ESTIMATE_LINE_OPACITY, ESTIMATE_OPACITY } from './poseStyle';
import { robotMarksAt, type XY } from './routePlan';

export interface RobotStyle {
  color: string;
  /** The theme colors: the label chip and its text, and the halo of a label drawn without a placer. */
  P: Palette;
  w: number; // side to side (in)
  l: number; // front to back (in)
  /**
   * Where the box center is from (x, y) in the robot frame, [forward, left] in inches (RobotFootprint.center: a robot
   * that turns about an off-center point, Kinetic.setRobotExtents or a project's tracking offset). With it, (x, y) is
   * the pose point: the dot (or the target's cross) and the heading arrow start there, and the box is shifted by it.
   * Absent: the box is centered on (x, y).
   */
  center?: XY;
  label?: string;
  ghost?: boolean; // dashed outline, no fill
  alpha?: number;
  labelBelow?: boolean;
  /** Dashed outline that keeps the fill and the heavy front edge (e.g. an odometry-only pose). */
  dash?: number[];
  /** Fill opacity of a solid robot (default 0.24). */
  fillAlpha?: number;
  /** The frame's label layout: the footprint is registered there and the label is placed by it (on a chip). */
  placer?: Placer;
  /** Label priority in the placer (default 100: robot labels win over everything else). */
  labelPrio?: number;
  /**
   * The label may be left out when every spot near the robot is taken (the "start" on the start-pose ghost, which
   * usually sits right under the live robot): it is never forced onto another label. Default: always shown.
   */
  labelOptional?: boolean;
  /**
   * A follower's target pose (role targetPose): a long-dashed outline with no fill, a heavier dashed
   * front edge, and a cross at the center instead of the dot, so it reads as "where the robot should be" by its shape
   * and its "Target" legend entry, never by color alone (WCAG 1.4.1).
   */
  target?: boolean;
  /**
   * The robot's estimate beside its actual pose (field/poseStyle.ts, the look every field card shares): the body at
   * ESTIMATE_OPACITY of a solid robot's, with a dashed outline (`dash`, default ESTIMATE_DASH) and the front edge and
   * heading arrow at ESTIMATE_LINE_OPACITY. The label keeps full ink.
   */
  estimate?: boolean;
}

/** The dash of a target pose's outline (drawRobot's `target`); the legend glyph uses about half of it, [4, 2.5]. */
export const TARGET_DASH: readonly number[] = [8, 4];

/**
 * Robot outline (pose in pedro inches, heading in radians, 0 = +x). The box is centered on (x, y), or shifted by
 * `st.center` for an off-center turning point; the dot and the heading arrow always start at (x, y).
 */
export function drawRobot(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, h: number, st: RobotStyle) {
  const marks = robotMarksAt(x, y, h, st);
  const pts = marks.corners;
  ctx.save();
  ctx.globalAlpha = st.alpha ?? 1;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  pts.forEach(([px, py], i) => {
    const [sx, sy] = toScreen(v, px, py);
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  });
  ctx.closePath();
  if (st.target) {
    ctx.setLineDash(TARGET_DASH as number[]);
    ctx.strokeStyle = st.color;
    ctx.lineWidth = 2;
    ctx.stroke();
    // front edge, heavier and still dashed (the heading reads without the arrow too)
    const [f0x, f0y] = toScreen(v, ...pts[0]);
    const [f1x, f1y] = toScreen(v, ...pts[1]);
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(f0x, f0y);
    ctx.lineTo(f1x, f1y);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (st.ghost) {
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = st.color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    const base = st.alpha ?? 1;
    if (st.estimate) ctx.globalAlpha = base * ESTIMATE_OPACITY;
    ctx.fillStyle = withAlpha(st.color, st.fillAlpha ?? 0.24);
    ctx.fill();
    if (st.estimate) ctx.globalAlpha = base * ESTIMATE_LINE_OPACITY;
    ctx.strokeStyle = st.color;
    ctx.lineWidth = 2;
    if (st.dash || st.estimate) ctx.setLineDash(st.dash ?? (ESTIMATE_DASH as number[]));
    ctx.stroke();
    ctx.setLineDash([]);
    // front edge, thicker
    const [f0x, f0y] = toScreen(v, ...pts[0]);
    const [f1x, f1y] = toScreen(v, ...pts[1]);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(f0x, f0y);
    ctx.lineTo(f1x, f1y);
    ctx.stroke();
  }
  // heading arrow, from the pose point
  const [sx, sy] = toScreen(v, x, y);
  const [ex, ey] = toScreen(v, ...marks.arrowEnd);
  // the box center (the pose point unless st.center): the footprint and the label go around it
  const [bx, by] = toScreen(v, ...marks.box);
  ctx.lineWidth = 2;
  arrow(ctx, sx, sy, ex, ey, st.color, 6);
  if (st.target) {
    // a cross at the target point (the live robot has a dot there)
    ctx.beginPath();
    ctx.moveTo(sx - 4, sy - 4);
    ctx.lineTo(sx + 4, sy + 4);
    ctx.moveTo(sx + 4, sy - 4);
    ctx.lineTo(sx - 4, sy + 4);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  auditDot(ctx, sx, sy, st.target ? 4 : 2.5, 'field:robot');
  const r = (Math.max(st.w, st.l) / 2) * v.scale * 1.05;
  const pl = st.placer;
  if (pl) {
    const reach = (Math.hypot(st.w, st.l) / 2) * v.scale;
    pl.soft(bx, by, reach, st.ghost || st.target ? 2 : 5);
    pl.block(sx, sy, 3);
    pl.block(ex, ey, 4);
  }
  if (st.label && pl) {
    ctx.restore();
    const font = uiFont(LABEL_MIN_PX, 600);
    const label = fitText(ctx, st.label, pl.w - 12, font);
    if (!label) return;
    const b = chipBox(ctx, font, label, 5, 2);
    const cands = pl.list();
    const n = aroundInto(cands, 0, bx, by, r, b.w, b.h, 3);
    if (st.labelBelow) {
      // below first
      const t = cands[0];
      cands[0] = cands[1];
      cands[1] = t;
    }
    // inside the canvas even at the field edge: then the same spots slid in from the sides
    for (let i = 0; i < n; i++) putCand(cands, n + i, Math.min(Math.max(cands[i][0], 2), pl.w - b.w - 2), Math.min(Math.max(cands[i][1], 2), pl.h - b.h - 2));
    cands.length = 2 * n;
    const color = st.color;
    pl.label({
      prio: st.labelPrio ?? 100,
      w: b.w,
      h: b.h,
      text: b.text,
      em: LABEL_MIN_PX,
      group: 'robot',
      cands,
      lineCost: 0.2,
      keep: !st.labelOptional,
      draw: (box) =>
        drawChipText(ctx, label, box, { font, color: st.P.text, bg: st.P.panel, border: withAlpha(color, 0.9), padX: 5, padY: 2, radius: 6, src: 'field:robot' }),
    });
    return;
  }
  if (st.label) {
    ctx.font = uiFont(LABEL_MIN_PX, 600);
    ctx.textAlign = 'center';
    // Kept inside the canvas (a robot at the field edge, a long "· odometry 12.3 s" suffix): cut with an ellipsis,
    // nudged in from the sides, and flipped below or above the robot when there is no room.
    const [cw, ch] = canvasCss(ctx);
    const label = fitText(ctx, st.label, cw - 8);
    const tw = ctx.measureText(label).width;
    const lx = Math.min(Math.max(bx, tw / 2 + 4), cw - tw / 2 - 4);
    let below = !!st.labelBelow;
    if (!below && by - r - 2 - 13 < 0) below = true;
    else if (below && by + r + 2 + 13 > ch) below = false;
    ctx.textBaseline = below ? 'top' : 'bottom';
    const ly = below ? by + r + 2 : by - r - 2;
    ctx.lineWidth = 3;
    ctx.strokeStyle = st.P.bg;
    ctx.strokeText(label, lx, ly);
    ctx.fillStyle = st.P.text;
    ctx.fillText(label, lx, ly);
    auditText(ctx, label, lx, ly, 'field:robot');
  }
  ctx.restore();
}

/**
 * A follower's target pose (role targetPose) at (x, y, h) in pedro inches and radians: drawRobot's
 * `target` outline (long dashes, no fill, heavier dashed front edge, a cross at the center) with its label on a chip.
 */
export function drawTargetPose(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, h: number, st: Omit<RobotStyle, 'target' | 'ghost' | 'dash'>) {
  drawRobot(ctx, v, x, y, h, { ...st, target: true });
}
