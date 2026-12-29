// What the field editor draws over the field: the live robot, the notes, the legends, and the readout at the pointer.
import { AUTO_TOPICS } from '@shared/protocol';
import { drawInfoBox } from '../../field/fieldText';
import { cornerAnchor, fieldRect, frameHeadingToPedro, fromFrame } from '../../field/fieldView';
import type { BoxRect, Placer } from '../../field/placer';
import { drawRobot } from '../../field/robotDraw';
import { currentPathfind, drawPathfindLive, pathfindTrail } from '../../field/pathfindDraw';
import { pathfindText, plannedPath } from '../../field/pathfindLive';
import { POSE_KIND_WORD } from '../../field/poseStyle';
import { drawLegend } from '../../field/routeLegend';
import { routeColors } from '../../field/routeColors';
import { asFieldFrame } from '../../field/routePlan';
import { monoFont } from '../../lib/canvas';
import { numArray } from '../../lib/num';
import { cssVar, useTheme } from '../../lib/theme';
import { truthPoseTopic } from '../../robot/poseRank';
import { escStopsNow } from '../../robot/autoStop';
import { useRobot } from '../../robot/store';
import { sampleAt, timeAtT } from '../math/trajectory';
import { anyMoved } from '../optimize/ui/comparisonLayer';
import { comparison, optimizerOpen } from '../optimize/ui/state';
import type { AutoBuilderState } from '../store';
import type { DrawnAuto } from './autoLayer';
import { drawNotes, drawSpeedLegend, type EditorColors, type NoteLine } from './draw';
import { fmt, type Model } from './editorModel';
import { nearestOnScreenCurve, type HitScene } from './hitTest';

const TOOL_HINT: Partial<Record<AutoBuilderState['tool'], string>> = {
  addWaypoint: 'Click the field to add a waypoint at the end',
  rotationTarget: 'Click the path to add a rotation target',
  eventMarker: 'Click the path to add an event marker',
  constraintZone: 'Drag along the path to add a constraint zone',
  pointTowards: 'Drag along the path to add a point-towards zone',
  keepOutRect: 'Drag to draw a rectangular no-go area',
  keepOutCircle: 'Drag from the center to draw a round no-go area',
  keepOutPolygon: 'Click to add corners; click the first corner or press Enter to finish',
  measure: 'Drag to measure a distance',
};

/** The live robot, while the open path or auto is the one the robot runs, and the leg its pathfinder planned. */
export function drawLive(ctx: CanvasRenderingContext2D, m: Model, C: EditorColors) {
  const r = useRobot.getState();
  if (r.status !== 'connected' && r.source !== 'replay') return;
  // a pathfind leg shows whatever file is open, because its path has no file of its own; a failed one shows its goal
  // until the next leg or OpMode
  const pf = currentPathfind(m.S);
  if (pf) {
    const planned = pf.status === 'running' ? plannedPath(r, m.S) : [];
    drawPathfindLive(ctx, m.view, pf, { P: C.P, goalInk: C.P.text, trailInk: C.live, plannedInk: C.P.text2, planned, trail: pathfindTrail(m.S) });
  }
  const status = r.values[AUTO_TOPICS.status];
  if (status !== 'running') return;
  const name = m.am ? r.values[AUTO_TOPICS.name] : r.values[AUTO_TOPICS.path];
  const mine = m.am ? m.am.name : m.pm?.name;
  if (!(pf && pf.status === 'running') && (!mine || name !== mine)) return;
  const rw = m.project.robot.widthIn + 2 * m.project.robot.bumperIn;
  const rl = m.project.robot.lengthIn + 2 * m.project.robot.bumperIn;
  const draw = (topic: string, label: string, ghost: boolean, estimate?: boolean) => {
    const v = numArray(r.values[topic]);
    if (!v || v.length < 3) return;
    const frame = asFieldFrame(r.topics[topic]?.meta?.frame) ?? 'pedro';
    const [x, y] = fromFrame(frame, m.S, v[0], v[1]);
    drawRobot(ctx, m.view, x, y, frameHeadingToPedro(frame, v[2]), { color: ghost ? C.ink : C.live, P: C.P, w: rw, l: rl, ghost, estimate, label, labelBelow: ghost });
  };
  draw(AUTO_TOPICS.target, 'Target', true);
  // with an actual pose, the runner's pose is its estimate (see-through and dashed) and the actual pose is the solid
  // robot; each says which in its label (the look of every field card, field/poseStyle.ts)
  const truth = truthPoseTopic(r.topics);
  if (truth && truth !== AUTO_TOPICS.pose && (numArray(r.values[truth])?.length ?? 0) >= 3) {
    draw(AUTO_TOPICS.pose, `${POSE_KIND_WORD.estimate} (live)`, false, true);
    draw(truth, POSE_KIND_WORD.actual, false);
  } else draw(AUTO_TOPICS.pose, 'Robot (live)', false);
}

/** The notes in the top-left corner: a trajectory error, the flipped-alliance note, and the tool hint. */
export function hudNotes(m: Model, C: EditorColors): NoteLine[] {
  const P = C.P;
  const notes: NoteLine[] = [];
  if (m.pm?.trajError) notes.push({ text: `Cannot build the trajectory: ${m.pm.trajError}`, color: P.text, icon: 'warn' });
  const pf = currentPathfind(m.S);
  if (pf?.status === 'failed') notes.push({ text: pathfindText(pf), color: P.text, icon: 'warn' });
  if (m.flipping) notes.push({ text: `${m.alliance === 'red' ? 'Red' : 'Blue'} alliance preview (flipped); edits change the ${m.project.defaultAlliance} drawing`, color: P.text2 });
  if (comparison()) notes.push({ text: `${m.am ? 'Dotted' : 'Dashed'}: the old route.${anyMoved(!!m.am) ? ` Squares: where a moved ${m.am ? 'pose' : 'waypoint'} was.` : ''}`, color: P.text });
  else if (optimizerOpen()) notes.push({ text: 'Close Optimize to edit on the field.', color: P.text2 });
  const hint = TOOL_HINT[m.s.tool];
  if (hint && (m.pm || m.s.tool.startsWith('keepOut') || m.s.tool === 'measure')) notes.push({ text: `${hint}. ${escStopsNow() ? 'Esc stops the robot too.' : 'Esc to stop.'}`, color: P.text });
  return notes;
}

/**
 * Where the open path's speed legend goes (its bottom-right corner), or null when it is not shown: in the canvas
 * corner when the canvas has room for it beside or below the field (and its tile label band), else in the field's
 * own corner, off the band.  (Legend sizes: speed 172 x 40 px, compact 161 x 22 px.)
 */
export function speedLegendAt(m: Model, w: number, h: number): { x: number; y: number; vMax: number; compact: boolean } | null {
  if (!m.pm?.traj || !m.s.view.showTrajectory || h <= 200 || w <= 240) return null;
  const fr = fieldRect(m.view);
  const freeX = Math.min(fr.x, w - fr.x - fr.w);
  const freeY = Math.min(fr.y, h - fr.y - fr.h);
  const compact = w < 560 || h < 480;
  const outside = freeX >= (compact ? 161 : 172) + 32 || freeY >= (compact ? 22 : 40) + 32;
  // bottom right: the bottom-left corner holds the frame's origin and axes
  const [x, y] = outside ? [w - 8, h - 8] : cornerAnchor(m.view, w, h, 'br', 8);
  return { x, y, vMax: m.pm.vPhys, compact };
}

export interface HudInput {
  w: number;
  h: number;
  /** The pointer, in screen px. */
  pointer: { x: number; y: number } | null;
  dragging: boolean;
  dragReadout: string | null;
  /** The open auto as drawn this frame (null when a path or nothing is open). */
  auto: DrawnAuto | null;
}

/** Draws the notes, the legend, and the readout. Returns true when a readout shows. */
export function drawHud(ctx: CanvasRenderingContext2D, m: Model, C: EditorColors, scene: HitScene, placer: Placer, { w, h, pointer: hp, dragging, dragReadout, auto }: HudInput): boolean {
  const P = C.P;
  const notes = hudNotes(m, C);
  // these boxes go into the placer too, so the labels still to place and the legend's corner keep off them
  const avoid: (BoxRect | null)[] = [];
  const hud = (b: BoxRect | null) => {
    placer.box(b, 2);
    avoid.push(b);
  };
  if (notes.length) hud(drawNotes(ctx, notes, 8, 8, w - 16, C));
  // the open path's speed legend, or the open auto's route legend beside the field, else in the least crowded corner
  const legend = speedLegendAt(m, w, h);
  if (legend) {
    hud(drawSpeedLegend(ctx, legend.x, legend.y, legend.vMax, C, 'br', legend.compact));
  } else if (auto && h > 260 && w > 360 && auto.kinds.size) {
    const RC = routeColors(P, cssVar, useTheme.getState().theme);
    avoid.push(drawLegend(ctx, auto.kinds, m.alliance === 'red' ? RC.red : RC.blue, RC, P, w, h, avoid, { placer, view: m.view }));
  }
  // hover readout: speed and time on the trajectory, or the route step's tooltip
  let readout: string | null = dragging ? dragReadout : null;
  let dot: [number, number] | null = null;
  if (!readout && hp && !dragging) {
    if (m.pm?.traj) {
      const curve = scene.curves[0];
      const near = curve ? nearestOnScreenCurve(curve.pts, hp.x, hp.y) : null;
      if (near && near.dist <= 14) {
        const traj = m.pm.traj;
        const time = timeAtT(traj, near.t);
        const st = sampleAt(traj, time);
        readout = `v ${fmt(st.velIn)} in/s · t ${fmt(time, 2)} s`;
        dot = m.pm.scr(st.x, st.y);
      }
    } else if (auto) {
      const hit = auto.hits.find((h) => Math.hypot(h.x - hp.x, h.y - hp.y) <= h.r + 4);
      if (hit) readout = hit.text;
      else if (auto.hoverText) readout = auto.hoverText;
    }
  }
  if (dot) {
    ctx.save();
    ctx.fillStyle = C.ink;
    ctx.strokeStyle = C.halo;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(dot[0], dot[1], 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  if (readout && hp) {
    ctx.save();
    ctx.font = monoFont(12, 500);
    const tw = ctx.measureText(readout).width + 18;
    ctx.restore();
    const right = hp.x + 14 + tw <= w - 4;
    const above = hp.y - 14 - 30 >= 4;
    drawInfoBox(ctx, [{ text: readout, color: P.text }], right ? hp.x + 14 : hp.x - 14, above ? hp.y - 12 : hp.y + 16, right ? (above ? 'bl' : 'tl') : above ? 'br' : 'tr', P, { placer });
  }
  return !!(readout && hp);
}
