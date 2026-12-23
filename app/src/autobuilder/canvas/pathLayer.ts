// The open path on the field editor (curve, zones, robots, handles, and markers) and the other paths of its folder.
import type { KPath } from '@shared/protocol';
import { chipBox, drawChipText, fitText, LABEL_MIN_PX } from '../../field/fieldText';
import { toScreen } from '../../field/fieldView';
import { aroundInto } from '../../field/labelCands';
import type { Placer } from '../../field/placer';
import { monoFont, uiFont, withAlpha } from '../../lib/canvas';
import { collisionStretches } from '../math/collision';
import { toPedro } from '../math/frames';
import { sampleAt } from '../math/trajectory';
import { alertBadge, drawAnchor, drawControl, drawCrosshair, drawDiamond, drawFootprint, drawKnob, drawPin, drawSpeedBand, drawStretch, drawZoneHandle, haloText, inkMargin, pathOf, type EditorColors } from './draw';
import { collisionBadges, endGhosts, knobPoint, rotationTicks } from './editLayers';
import { curveOf, displayPath, fmt, type Model, type PathModel } from './editorModel';
import { curveRange, pointOnPath } from './geometry';
import { HIT_PX, PRIORITY, sameItem, type HitItem, type HitScene } from './hitTest';

/** The other paths of the open path's folder, as faint dotted lines with their names. */
export function drawOtherPaths(ctx: CanvasRenderingContext2D, m: Model, pm: PathModel, C: EditorColors, placer: Placer) {
  const s = m.s;
  if (!s.view.showOtherPaths) return;
  const folder = pm.doc.folder ?? null;
  for (const f of Object.values(s.files)) {
    if (f.kind !== 'path' || f.name === pm.name) continue;
    const p = f.doc as KPath;
    if ((p.folder ?? null) !== folder) continue;
    const disp = displayPath(p, m.project, m.flipping);
    const pts = curveOf(disp).map((q) => {
      const a = toPedro(disp.frame, m.S, q.x, q.y);
      return toScreen(m.view, a.x, a.y);
    });
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = C.muted;
    ctx.lineWidth = 2;
    ctx.setLineDash([2, 4]);
    ctx.lineCap = 'round';
    pathOf(ctx, pts);
    ctx.stroke();
    ctx.restore();
    if (pts.length < 2) continue;
    // labels would rather not cover the faint line, but may (it is context, not something to grab)
    placer.path(pts.flat(), false, 0.3);
    // The name goes near the middle of the curve, because path ends sit on zones and starting spots with labels of
    // their own. It is dropped when the field is too crowded: the file list has it too.
    const font = uiFont(LABEL_MIN_PX, 600);
    const text = fitText(ctx, p.name, 120, font);
    const chip = chipBox(ctx, font, text, 4, 1);
    const cands = placer.list();
    let n = 0;
    for (const f of [0.5, 0.35, 0.65]) {
      const [x, y] = pts[Math.min(pts.length - 1, Math.floor(pts.length * f))];
      n = aroundInto(cands, n, x, y, 4, chip.w, chip.h, 3);
    }
    cands.length = n;
    placer.label({
      prio: 20,
      w: chip.w,
      h: chip.h,
      text: inkMargin(chip.text),
      em: LABEL_MIN_PX,
      group: 'ab:otherPath',
      cands,
      maxCost: 3,
      draw: (box) => drawChipText(ctx, text, box, { font, color: C.muted, bg: C.P.panel, border: withAlpha(C.muted, 0.45), padX: 4, padY: 1, radius: 4, src: 'ab:otherPath' }),
    });
  }
}

/** Draws the open path and registers what the pointer can hit. */
export function drawPath(ctx: CanvasRenderingContext2D, m: Model, pm: PathModel, C: EditorColors, scene: HitScene, placer: Placer, hover: HitItem | null) {
  const { s, project } = m;
  const sel = s.selection;
  const disp = pm.disp;
  const n = disp.waypoints.length;
  const scr = pm.scr;
  const isHov = (it: HitItem) => sameItem(hover, it);
  const curveScr = pm.curve.map((p) => ({ ...p, sx: 0, sy: 0 }));
  for (const p of curveScr) [p.sx, p.sy] = scr(p.x, p.y);
  const scrPts = curveScr.map((p) => [p.sx, p.sy] as [number, number]);
  const rangeScr = (t0: number, t1: number) => curveRange(pm.curve, t0, t1).map((p) => scr(p.x, p.y));
  const posAt = (t: number) => pointOnPath(disp, t);

  // zones under everything else of the path
  disp.constraintZones.forEach((z) => drawStretch(ctx, rangeScr(z.minT, z.maxT), C.zone, 16, 0.3));
  disp.pointTowardsZones.forEach((z) => drawStretch(ctx, rangeScr(z.minT, z.maxT), C.aim, 16, 0.28, [2, 6]));

  // trajectory colored by speed
  const traj = pm.traj;
  if (traj && s.view.showTrajectory) {
    const pts = traj.states.map((st) => scr(st.x, st.y));
    drawSpeedBand(ctx, pts, traj.states.map((st) => st.velIn), pm.vPhys, 7);
  }
  // the Bezier curve
  ctx.save();
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = traj && s.view.showTrajectory ? 1.5 : 2;
  ctx.lineJoin = 'round';
  pathOf(ctx, scrPts);
  ctx.stroke();
  ctx.restore();
  scene.curves.push({ pts: curveScr.map((p) => ({ x: p.sx, y: p.sy, t: p.t })), r: HIT_PX.curve, priority: PRIORITY.curve, make: (t) => ({ kind: 'curve', t }) });

  // rotation ticks: the robot's facing every ~16 in (holonomic only)
  const ticks = rotationTicks(m, pm);
  if (ticks.length) {
    ctx.save();
    ctx.strokeStyle = withAlpha(C.ink, 0.55);
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    for (const [x0, y0, x1, y1] of ticks) {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.restore();
  }

  // colliding stretches (the alliance on screen): dashed warn overlay + "!" badge
  for (const st of collisionStretches(pm.issues)) {
    const pts = rangeScr(st.tStart, st.tEnd);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = C.halo;
    ctx.lineWidth = 7;
    pathOf(ctx, pts);
    ctx.stroke();
    ctx.strokeStyle = C.warn;
    ctx.lineWidth = 4;
    ctx.setLineDash([7, 5]);
    ctx.stroke();
    ctx.restore();
  }
  for (const [x, y] of collisionBadges(pm)) alertBadge(ctx, x, y, C);

  const robot = project.robot;

  // robot at the preview time (under the handles, so they stay visible and grabbable)
  if (traj && s.view.showRobot) {
    const st = sampleAt(traj, Math.max(0, Math.min(traj.totalTimeS, s.preview.timeS)));
    drawFootprint(ctx, scr, robot, st.x, st.y, st.rotationDeg, { color: C.robot, mechanisms: true, labels: true, scale: m.view.scale }, C);
  }

  // start and end robot ghosts with rotation knobs (holonomic)
  if (n >= 2) {
    for (const [which, i, rot] of endGhosts(pm)) {
      const a = disp.waypoints[i].anchor;
      drawFootprint(ctx, scr, robot, a.x, a.y, rot, { color: which === 'start' ? C.P.go : C.ink, ghost: true, scale: m.view.scale, alpha: 0.9 }, C);
      if (pm.holonomic) {
        const [cx, cy] = scr(a.x, a.y);
        const [kx, ky] = knobPoint(scr, robot, cx, cy, (rot * Math.PI) / 180, a.x, a.y);
        const item: HitItem = { kind: 'stateKnob', which };
        const selected = sel.kind === 'waypoint' && sel.index === i && sel.handle === 'anchor';
        drawKnob(ctx, cx, cy, kx, ky, which === 'start' ? C.P.go : C.ink, { selected: false, hovered: isHov(item) }, C);
        if (selected || isHov(item)) haloText(ctx, `${fmt(rot, 0)}°`, kx, ky - 15, C.ink, C.halo, monoFont(10, 600));
        scene.points.push({ item, x: kx, y: ky, r: HIT_PX.knob, priority: PRIORITY.stateKnob });
      }
    }
  }

  // rotation targets: ghost robots on the path, a diamond to drag along, a knob to turn
  if (pm.holonomic) {
    disp.rotationTargets.forEach((rt, i) => {
      const p = posAt(rt.t);
      const selected = sel.kind === 'rotationTarget' && sel.index === i;
      drawFootprint(ctx, scr, robot, p.x, p.y, rt.rotationDeg, { color: C.rot, ghost: true, scale: m.view.scale, weight: selected ? 1.4 : 1 }, C);
      const [cx, cy] = scr(p.x, p.y);
      const [kx, ky] = knobPoint(scr, robot, cx, cy, (rt.rotationDeg * Math.PI) / 180, p.x, p.y);
      const knob: HitItem = { kind: 'rotKnob', index: i };
      const pos: HitItem = { kind: 'rotTarget', index: i };
      drawKnob(ctx, cx, cy, kx, ky, C.rot, { selected, hovered: isHov(knob) }, C);
      drawDiamond(ctx, cx, cy, C.rot, { selected, hovered: isHov(pos) }, C);
      if (selected || isHov(knob) || isHov(pos)) haloText(ctx, `${fmt(rt.rotationDeg, 0)}°`, kx, ky - 15, C.ink, C.halo, monoFont(10, 600));
      scene.points.push({ item: knob, x: kx, y: ky, r: HIT_PX.knob, priority: PRIORITY.rotKnob });
      scene.points.push({ item: pos, x: cx, y: cy, r: HIT_PX.marker, priority: PRIORITY.rotTarget });
    });
  } else if (disp.rotationTargets.length) {
    // non-holonomic: targets are ignored by the math (the validator warns); show them muted
    disp.rotationTargets.forEach((rt) => {
      const p = posAt(rt.t);
      const [cx, cy] = scr(p.x, p.y);
      ctx.save();
      ctx.globalAlpha = 0.5;
      drawDiamond(ctx, cx, cy, C.muted, { selected: false, hovered: false }, C);
      ctx.restore();
    });
  }

  // zone end handles and names
  const zoneHandles = (zone: 'constraint' | 'pointTowards', list: { name: string; minT: number; maxT: number }[], color: string) => {
    list.forEach((z, i) => {
      const selected = sel.kind === (zone === 'constraint' ? 'constraintZone' : 'pointTowardsZone') && sel.index === i;
      for (const end of ['min', 'max'] as const) {
        const t = end === 'min' ? z.minT : z.maxT;
        const p = posAt(t);
        const [x, y] = scr(p.x, p.y);
        const [qx, qy] = scr(p.x + Math.cos((p.headingDeg * Math.PI) / 180), p.y + Math.sin((p.headingDeg * Math.PI) / 180));
        const item: HitItem = { kind: 'zoneEnd', zone, index: i, end };
        drawZoneHandle(ctx, x, y, Math.atan2(qy - y, qx - x), color, { selected, hovered: isHov(item) }, C);
        scene.points.push({ item, x, y, r: HIT_PX.zoneEnd, priority: PRIORITY.zoneEnd });
      }
      const mid = posAt((z.minT + z.maxT) / 2);
      const [x, y] = scr(mid.x, mid.y);
      const [qx, qy] = scr(mid.x + Math.cos((mid.headingDeg * Math.PI) / 180), mid.y + Math.sin((mid.headingDeg * Math.PI) / 180));
      const L = Math.hypot(qx - x, qy - y) || 1;
      // perpendicular pointing down the screen: event marker pins point up, so the names do not collide
      let nx = (qy - y) / L;
      let ny = -(qx - x) / L;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      haloText(ctx, fitText(ctx, z.name, 140), x + nx * 20, y + ny * 20, color, C.halo, uiFont(10, 700));
    });
  };
  zoneHandles('constraint', disp.constraintZones, C.zone);
  zoneHandles('pointTowards', disp.pointTowardsZones, C.aim);

  // point-towards aim points (dashed line from the zone middle to the crosshair)
  disp.pointTowardsZones.forEach((z, i) => {
    const mid = posAt((z.minT + z.maxT) / 2);
    const [mx, my] = scr(mid.x, mid.y);
    const [x, y] = scr(z.x, z.y);
    ctx.save();
    ctx.strokeStyle = withAlpha(C.aim, 0.8);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.restore();
    const item: HitItem = { kind: 'aim', index: i };
    drawCrosshair(ctx, x, y, C.aim, { selected: sel.kind === 'pointTowardsZone' && sel.index === i, hovered: isHov(item) }, C);
    scene.points.push({ item, x, y, r: HIT_PX.marker + 2, priority: PRIORITY.aim });
  });

  // control lines and handles, then anchors
  const wsel = sel.kind === 'waypoint' ? sel : null;
  disp.waypoints.forEach((w, i) => {
    const [ax, ay] = scr(w.anchor.x, w.anchor.y);
    for (const which of ['prev', 'next'] as const) {
      if ((which === 'prev' && i === 0) || (which === 'next' && i === n - 1)) continue;
      const c = which === 'prev' ? w.prevControl : w.nextControl;
      if (!c) continue;
      const [x, y] = scr(c.x, c.y);
      const item: HitItem = { kind: 'control', index: i, which };
      drawControl(ctx, ax, ay, x, y, { selected: !!wsel && wsel.index === i && wsel.handle === which, hovered: isHov(item), dim: !!w.locked }, C);
      if (!w.locked) scene.points.push({ item, x, y, r: HIT_PX.control, priority: PRIORITY.control });
    }
  });
  disp.waypoints.forEach((w, i) => {
    const [x, y] = scr(w.anchor.x, w.anchor.y);
    const item: HitItem = { kind: 'anchor', index: i };
    drawAnchor(ctx, x, y, i + 1, { selected: !!wsel && wsel.index === i && wsel.handle === 'anchor', hovered: isHov(item), locked: !!w.locked, linked: !!w.linkedName, first: i === 0, last: i === n - 1 }, C);
    scene.points.push({ item, x, y, r: HIT_PX.anchor, priority: PRIORITY.anchor });
  });

  // event markers: pins (zoned ones also get an end pin and a thin bracket along the path)
  disp.eventMarkers.forEach((mk, i) => {
    const selected = sel.kind === 'eventMarker' && sel.index === i;
    if (typeof mk.endT === 'number') {
      const pts = rangeScr(mk.t, mk.endT);
      ctx.save();
      ctx.strokeStyle = C.marker;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      pathOf(ctx, pts);
      ctx.stroke();
      ctx.restore();
      const pe = posAt(mk.endT);
      const [ex, ey] = scr(pe.x, pe.y);
      const endItem: HitItem = { kind: 'marker', index: i, end: true };
      drawPin(ctx, ex, ey, C.marker, { selected, hovered: isHov(endItem), end: true }, C);
      scene.points.push({ item: endItem, x: ex, y: ey - 5, r: HIT_PX.marker, priority: PRIORITY.marker });
    }
    const p = posAt(mk.t);
    const [x, y] = scr(p.x, p.y);
    const item: HitItem = { kind: 'marker', index: i, end: false };
    drawPin(ctx, x, y, C.marker, { selected, hovered: isHov(item) }, C);
    scene.points.push({ item, x, y: y - 9, r: HIT_PX.marker, priority: PRIORITY.marker });
    if (!mk.name) return;
    // the name, beside the pin and off the path (a chip, so a line it cannot avoid stays under it)
    const font = uiFont(LABEL_MIN_PX, 600);
    const text = fitText(ctx, mk.name, 140, font);
    const chip = chipBox(ctx, font, text, 4, 1);
    const cands = placer.list();
    cands.length = aroundInto(cands, 0, x, y - 9, 9, chip.w, chip.h, 3);
    placer.label({
      prio: 60,
      w: chip.w,
      h: chip.h,
      text: inkMargin(chip.text),
      em: LABEL_MIN_PX,
      group: 'ab:marker',
      cands,
      keep: true,
      draw: (box) => drawChipText(ctx, text, box, { font, color: C.ink, bg: C.P.panel, border: withAlpha(C.marker, 0.6), padX: 4, padY: 1, radius: 4, src: 'ab:marker' }),
    });
  });
}
