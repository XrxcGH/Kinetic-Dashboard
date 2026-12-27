// The open auto on the field editor: its route, the paths it drives, its starting pose, and the robot at the preview time.
import { routeColors } from '../../field/routeColors';
import type { LegendKind } from '../../field/routeLegend';
import { drawRoute } from '../../field/routeDraw';
import { asFieldFrame, type RoutePlanView } from '../../field/routePlan';
import { toScreen } from '../../field/fieldView';
import type { Placer } from '../../field/placer';
import { monoFont } from '../../lib/canvas';
import { cssVar, useTheme } from '../../lib/theme';
import { flipPose, toPedro } from '../math/frames';
import { poseAtTime, type AutoTimeline } from '../math/timeline';
import { physicalCaps } from '../math/trajectory';
import { drawFootprint, drawKnob, drawSpeedBand, drawStretch, haloText, hoverHalo, ring, type EditorColors } from './draw';
import { knobPoint } from './editLayers';
import { fmt, type AutoModel, type Model } from './editorModel';
import { HIT_PX, PRIORITY, sameItem, type HitItem, type HitScene } from './hitTest';

/** What the HUD needs from the drawn auto. */
export interface DrawnAuto {
  /** The route's badges and markers with their tooltips. */
  hits: { x: number; y: number; r: number; text: string }[];
  kinds: Set<LegendKind>;
  /** The readout of the path under the pointer. */
  hoverText: string | null;
}

/** Draws the open auto (`pv` is its route plan) and registers what the pointer can hit. */
export function drawAuto(ctx: CanvasRenderingContext2D, m: Model, am: AutoModel, C: EditorColors, scene: HitScene, placer: Placer, pv: RoutePlanView | null, hover: HitItem | null): DrawnAuto {
  const { s, project } = m;
  const tl = am.tl;
  const P = C.P;
  const RC = routeColors(P, cssVar, useTheme.getState().theme);
  const ink = m.alliance === 'red' ? RC.red : RC.blue;
  const fieldPx = m.S * m.view.scale;
  const sel = s.selection;
  const selNode = sel.kind === 'command' ? sel.node.join('.') : null;
  // highlight under the route: the selected path, else the path driving at the preview time
  let focus = tl.drives.find((d) => d.node.join('.') === selNode) ?? null;
  if (!focus) focus = tl.drives.find((d) => d.t0 <= s.preview.timeS && s.preview.timeS <= d.t1) ?? null;
  const drivePts = (d: AutoTimeline['drives'][number]) =>
    d.traj.states.map((st) => {
      const p = toPedro(d.traj.frame, m.S, st.x, st.y);
      const [x, y] = toScreen(m.view, p.x, p.y);
      return { x, y, t: st.t };
    });
  if (focus && s.view.showTrajectory) {
    const pts = focus.traj.states.map((st) => {
      const p = toPedro(focus!.traj.frame, m.S, st.x, st.y);
      return toScreen(m.view, p.x, p.y);
    });
    drawStretch(ctx, pts.map(([x, y]) => ({ x, y })), C.accent, 14, 0.25);
    drawSpeedBand(ctx, pts, focus.traj.states.map((st) => st.velIn), physicalCaps(project).vPhys || 60, 5);
  }
  let kinds = new Set<LegendKind>();
  let hits: DrawnAuto['hits'] = [];
  try {
    if (pv) {
      let current = -1;
      pv.steps.forEach((st, i) => {
        if (typeof st.t0 === 'number' && typeof st.t1 === 'number' && st.t0 <= s.preview.timeS && s.preview.timeS <= st.t1 && st.kind !== 'start' && st.kind !== 'end') current = i;
      });
      // the frame's placer, so the route's labels keep off the field labels already placed
      const r = drawRoute(
        ctx,
        {
          topic: 'Auto Builder',
          plan: pv,
          frame: asFieldFrame(project.frame) ?? 'pedro',
          ink,
          robotW: project.robot.widthIn + 2 * project.robot.bumperIn,
          robotL: project.robot.lengthIn + 2 * project.robot.bumperIn,
          current: s.preview.timeS > 0 ? current : undefined,
          pulse: null,
        },
        { view: m.view, colors: RC, placer, labels: fieldPx >= 300, small: fieldPx < 220 },
      );
      // r.hits is final only after this flush: the step badges add their hit circles when they are placed
      placer.flush();
      kinds = r.kinds;
      hits = r.hits;
    }
  } catch {
    /* a plan that cannot be drawn: the paths below still show */
  }
  // hit curves to select a path command
  let hoverText: string | null = null;
  tl.drives
    .slice()
    .sort((a, b) => a.t0 - b.t0)
    .forEach((d, k) => {
      const pts = drivePts(d);
      if (!pts.length) return;
      const item = (t: number): HitItem => ({ kind: 'autoPath', path: d.path, node: d.node, t });
      scene.curves.push({ pts: pts.filter((_, i) => i % 3 === 0 || i === pts.length - 1), r: HIT_PX.curve + 2, priority: PRIORITY.curve, make: item });
      // the route layer already numbers every step (drives included) and names the paths; hovering a path shows
      // its name and time next to the pointer
      const hovered = hover?.kind === 'autoPath' && hover.path === d.path && hover.node.join('.') === d.node.join('.');
      if (hovered)
        hoverText = d.pathfind
          ? `${d.path} · a preview: the robot plans this path when the step starts · ${fmt(d.t0, 2)}–${fmt(d.t1, 2)} s`
          : `Path ${k + 1}: ${d.path} · ${fmt(d.t0, 2)}–${fmt(d.t1, 2)} s · double-click to edit`;
    });
  // explicit starting pose: draggable, with a rotation knob when selected
  const sp = am.doc.startingPose;
  if (sp) {
    const pose = m.flipping ? flipPose(project.allianceFlip, project.frame, m.S, sp) : sp;
    const [x, y] = m.pscr(pose.x, pose.y);
    const selected = sel.kind === 'startingPose';
    const item: HitItem = { kind: 'startPose' };
    if (sameItem(hover, item)) hoverHalo(ctx, x, y, 14, C);
    ring(ctx, x, y, 8, C.accent, 3);
    if (selected) ring(ctx, x, y, 12, C.ink, 1.5);
    scene.points.push({ item, x, y, r: HIT_PX.anchor, priority: PRIORITY.startPose });
    if (selected) {
      const r = (pose.rotationDeg * Math.PI) / 180;
      const [kx, ky] = knobPoint(m.pscr, project.robot, x, y, r, pose.x, pose.y);
      const kItem: HitItem = { kind: 'startPoseKnob' };
      drawKnob(ctx, x, y, kx, ky, C.accent, { selected: false, hovered: sameItem(hover, kItem) }, C);
      haloText(ctx, `${fmt(pose.rotationDeg, 0)}°`, kx, ky - 15, C.ink, C.halo, monoFont(10, 600));
      scene.points.push({ item: kItem, x: kx, y: ky, r: HIT_PX.knob, priority: PRIORITY.startPoseKnob });
    }
  }
  // robot at the preview time
  if (s.view.showRobot) {
    const pose = poseAtTime(tl, s.preview.timeS);
    if (pose) drawFootprint(ctx, m.pscr, project.robot, pose.x, pose.y, pose.rotationDeg, { color: C.robot, mechanisms: true, labels: true, scale: m.view.scale }, C);
  }
  return { hits, kinds, hoverText };
}
