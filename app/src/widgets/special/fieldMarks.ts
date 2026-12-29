// What stands still on the live field: the markers, the reference point, the target poses, the measure tool, and the boxes
// (info, tool tip, and legend).
import { readableInk } from '../../field/fieldInk';
import { chipBox, drawChipText, drawInfoBox, LABEL_MIN_PX } from '../../field/fieldText';
import { cornerAnchor, fieldRect, frameHeadingToPedro, fromFrame, pedroVectorToFrame, tileName, toFrame, toScreen } from '../../field/fieldView';
import { aroundCands } from '../../field/labelCands';
import { drawTargetPose } from '../../field/robotDraw';
import { drawTargetLegend } from '../../field/targetLegend';
import { LABEL_FIELD } from '../../field/fieldScene';
import { drawLegend, type LegendKind } from '../../field/routeLegend';
import type { RouteHit } from '../../field/routeDraw';
import type { PoseSource } from '../../field/routePlan';
import { resolveColorWith } from '../../lib/canvas';
import { deg, fixed, numArray, shownDeg } from '../../lib/num';
import { tilesOf, topicFrameOf } from './fieldConfig';
import type { Corner, FieldFrame, Shown } from './fieldFrame';
import { topicGroupOf } from './fieldTopics';

/** The info box's corners, in order of preference (bottom right first). */
const INFO_CORNERS: readonly Corner[] = ['br', 'bl', 'tr', 'tl'];
/**
 * Inset (px) of the info box and tool tip from a tile label band at the field's left or right (cornerAnchor): their
 * lines share rows with the band's numbers or letters (centered in the 20 px band, up to about 13 px wide), and their
 * 12 px text (9 px padding) keeps two em (24 px) from them.
 */
const INFO_BAND_INSET = 12;

/**
 * The route step under the pointer: a ring on the canvas, and its tooltip first in the info box. Badge spots are known
 * only once the labels are placed, so the pointer is matched against the last frame's targets.
 */
export function drawHoveredStep(f: FieldFrame, hitLists: RouteHit[][]): boolean {
  const { ctx, v, hover, state, colors: { P } } = f;
  let hoverHit: RouteHit | null = null;
  if (hover && hitLists.length) {
    const [hx, hy] = toScreen(v, hover[0], hover[1]);
    let best = Infinity;
    for (const hit of state.hits.length ? state.hits : hitLists.flat()) {
      const d = Math.hypot(hit.x - hx, hit.y - hy);
      if (d <= hit.r && d < best) {
        best = d;
        hoverHit = hit;
      }
    }
  }
  if (hoverHit) {
    ctx.save();
    ctx.strokeStyle = P.bg;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(hoverHit.x, hoverHit.y, hoverHit.r + 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = P.text;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
    f.info.push({ text: hoverHit.text, color: P.text, prio: 1 });
  }
  return !!hoverHit;
}

/** Markers: a rounded pin with its label on a chip above it, or beside it where that is taken. */
export function drawMarkers(f: FieldFrame) {
  const { ctx, v, colors: { P }, placer, chipFont } = f;
  for (const m of f.config.markers) {
    const [sx, sy] = toScreen(v, m.x, m.y);
    ctx.fillStyle = P.warn;
    ctx.strokeStyle = P.bg2;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx - 6, sy - 12);
    ctx.lineTo(sx + 6, sy - 12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    placer.block(sx, sy - 7, 7);
    if (m.label) {
      const label = m.label;
      const b = chipBox(ctx, chipFont, label, 4, 1);
      // above the pin first, then right, left, below, the corners, and further out
      const ac = aroundCands(sx, sy - 7, 7, b.w, b.h, 3, placer);
      const a1 = ac[1];
      ac[1] = ac[2];
      ac[2] = ac[3];
      ac[3] = a1;
      placer.label({
        prio: 70,
        w: b.w,
        h: b.h,
        text: b.text,
        em: LABEL_MIN_PX,
        group: 'marker',
        cands: ac,
        lineCost: 0.3,
        softCost: 0.3,
        keep: true,
        draw: (box) => drawChipText(ctx, label, box, { font: chipFont, color: P.text, bg: P.panel, border: P.warn, padX: 4, padY: 1, radius: 4, src: 'field:marker' }),
      });
    }
  }
}

/** The reference point ("Zero here"): a cross in a ring. */
export function drawReference(f: FieldFrame) {
  const { ctx, v, colors: { P }, placer } = f;
  const reference = f.config.reference;
  if (!reference) return;
  const [rx, ry] = toScreen(v, reference.x, reference.y);
  ctx.strokeStyle = P.alt;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(rx - 9, ry);
  ctx.lineTo(rx + 9, ry);
  ctx.moveTo(rx, ry - 9);
  ctx.lineTo(rx, ry + 9);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(rx, ry, 5, 0, Math.PI * 2);
  ctx.stroke();
  placer.block(rx, ry, 9);
}

/**
 * Target poses: where a follower drives the robot, as a long-dashed outline with a cross at its center, under the robots, in
 * the color of the pose of its group. Road Runner and Pedro use opposite colors for target and actual, so the shape, the
 * label, and the legend say which is which. Returns the legend entry's color ('' = no target).
 */
export function drawTargets(f: FieldFrame): string {
  const { ctx, v, S, st, config: c, topics, colors: { P, read, series }, placer, rs } = f;
  const poses = topics.poseTopics;
  const center = rs.center;
  let targetInk = '';
  topics.targetTopics.forEach((name, k) => {
    const tv = numArray(st.values[name]);
    if (!tv || tv.length < 2) return;
    const topic = st.topics[name];
    const frame = topicFrameOf(topic, c.frame);
    const g = topicGroupOf(name, topic);
    const lg = g.toLowerCase();
    const pi = poses.findIndex((n) => topicGroupOf(n, st.topics[n]).toLowerCase() === lg);
    const color = resolveColorWith(read, topic?.meta?.color, series[(pi >= 0 ? pi : poses.length + k) % series.length]);
    if (!targetInk) targetInk = color;
    const [gx, gy] = fromFrame(frame, S, tv[0], tv[1]);
    drawTargetPose(ctx, v, gx, gy, frameHeadingToPedro(frame, tv[2] ?? 0), {
      color,
      P,
      w: rs.w,
      l: rs.l,
      label: c.showLabels ? (g ? `${g} target` : 'Target') : undefined,
      labelKey: name,
      center,
      labelBelow: true,
      placer,
      labelPrio: 60,
      // never pushed onto another label: the legend entry and the shape still say what it is
      labelOptional: true,
    });
  });
  return targetInk;
}

/** The distance of the main robot from the reference point (a line of the info box), and the measure tool. */
export function drawMeasure(f: FieldFrame, mainShown: Shown | null) {
  const { ctx, v, config: c, disp, colors: { P, read }, placer, small, info, measure: ms, hover, tool } = f;
  const accent = P.accent;
  if (c.reference && mainShown && f.poseBox) {
    const m = mainShown;
    // pedro displacement, shown in the readout frame
    const [dx, dy] = pedroVectorToFrame(disp, m.x - c.reference.x, m.y - c.reference.y);
    info.push({
      text: `From reference: ${fixed(Math.hypot(dx, dy), 1)} in (dx ${fixed(dx, 1)}, dy ${fixed(dy, 1)}), ${fixed(shownDeg(deg(m.h - c.reference.h)), 1)}°`,
      color: P.alt,
    });
  }

  // measure tool (its distance on a chip by the middle of the line; above everything but the robot label)
  const b = ms.b ?? (tool === 'measure' ? hover : null);
  if (ms.a) {
    const [ax, ay] = toScreen(v, ms.a[0], ms.a[1]);
    ctx.save();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(ax, ay, 4, 0, Math.PI * 2);
    ctx.fill();
    placer.block(ax, ay, 4);
    if (b) {
      const [bx, by] = toScreen(v, b[0], b[1]);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.setLineDash(ms.b ? [] : [5, 4]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(bx, by, 4, 0, Math.PI * 2);
      ctx.fill();
      placer.line(ax, ay, bx, by, 1);
      placer.block(bx, by, 4);
      const [dx, dy] = pedroVectorToFrame(disp, b[0] - ms.a[0], b[1] - ms.a[1]);
      const d = Math.hypot(dx, dy);
      const ang = deg(Math.atan2(dy, dx));
      const label = `${fixed(d, 1)} in`;
      const font = '700 13px ' + (read('--font-mono') || 'monospace');
      const cb = chipBox(ctx, font, label, 5, 2);
      const mxp = (ax + bx) / 2;
      const myp = (ay + by) / 2;
      placer.label({
        prio: 97,
        w: cb.w,
        h: cb.h,
        text: cb.text,
        em: 13,
        group: 'measure',
        cands: aroundCands(mxp, myp, 4, cb.w, cb.h, 4, placer),
        lineCost: 1,
        keep: true,
        draw: (box) => drawChipText(ctx, label, box, { font, color: P.text, bg: P.panel, border: accent, padX: 5, padY: 2, radius: 5, src: 'field:measure' }),
      });
      info.push({
        text: small
          ? `${fixed(d, 1)} in, ${fixed(shownDeg(ang, 0), 0)}°`
          : `Measure: ${fixed(d, 2)} in, angle ${fixed(shownDeg(ang), 1)}° (dx ${fixed(dx, 1)}, dy ${fixed(dy, 1)})`,
        color: accent,
        prio: 0,
      });
    }
    ctx.restore();
  }
}

/** The info box, the tip of the active tool, and the legend. */
export function drawInfoAndLegend(f: FieldFrame, legendKinds: Set<LegendKind>, legendInk: string, targetInk: string, source: PoseSource) {
  const { ctx, v, w, h, S, fieldPx, small, config: c, disp, colors: { P, RC }, placer, info, state, tool, hover: hp } = f;
  // the pointer position (in the readout frame; tile names follow the drawing)
  if (hp && hp[0] >= 0 && hp[1] >= 0 && hp[0] <= S && hp[1] <= S) {
    const [fx0, fy0] = toFrame(disp, S, hp[0], hp[1]);
    info.push({
      text: small ? `x ${fixed(fx0, 0)}, y ${fixed(fy0, 0)}` : `x ${fixed(fx0, 1)}, y ${fixed(fy0, 1)} in · ${tileName(S, tilesOf(c), hp[0], hp[1])}`,
      prio: 2,
    });
  }
  // Small fields (under about 220 px): one short line in small type, and only while the pointer or a tool asks for
  // it; at 150 to 200 px a full box would cover a third of the field.
  let shownInfo = info;
  if (small) {
    const best = info.filter((l) => l.prio != null).sort((a, b) => a.prio! - b.prio!)[0];
    shownInfo = best ? [best] : [];
  }
  // The boxes sit in the field's corners where the tile labels have a band, so they never cover them. There they stay
  // inside the field and wrap their lines to about 60 % of its width, so the other corners (the origin's axes, the
  // legend) keep their room.
  const fr = fieldRect(v);
  const bounds = v.tileBand ? { x: fr.x + 6, y: fr.y + 6, w: fr.w - 12, h: fr.h - 12 } : undefined;
  const maxW = Math.max(220, fieldPx * 0.6);
  const infoOpts = small ? { small: true, maxLines: 1, placer } : { placer, bounds, maxW };
  // The corner with the least under it (the robot's footprint above all, then marks and boxes), so the box does not
  // cover the robot it describes; it keeps its corner until another is clearly freer, so it does not hop around
  // while the robot drives.  The tool tip owns the top-right corner while a tool is on.
  let corner = state.infoCorner;
  if (shownInfo.length) {
    const corners = INFO_CORNERS.filter((k) => tool === 'none' || k !== 'tr');
    const costOf = (k: Corner) => {
      const [ax, ay] = cornerAnchor(v, w, h, k, 6, INFO_BAND_INSET);
      const box = drawInfoBox(ctx, shownInfo, ax, ay, k, P, { ...infoOpts, dry: true });
      return box ? placer.areaCost(box) + corners.indexOf(k) * 0.5 : Infinity;
    };
    let best = corners[0];
    let bestCost = Infinity;
    for (const k of corners) {
      const cost = costOf(k);
      if (cost < bestCost) {
        best = k;
        bestCost = cost;
      }
    }
    if (!corners.includes(corner) || costOf(corner) > bestCost + 2) corner = best;
    state.infoCorner = corner;
  }
  const [ibx, iby] = cornerAnchor(v, w, h, corner, 6, INFO_BAND_INSET);
  const infoBox = drawInfoBox(ctx, shownInfo, ibx, iby, corner, P, infoOpts);
  let tipBox: ReturnType<typeof drawInfoBox> = null;
  if (tool !== 'none') {
    const wide = w >= 330;
    const tip =
      tool === 'measure'
        ? wide
          ? `Measure: click two points (Esc ${f.escStops ? 'stops the robot' : 'to stop'})`
          : 'Click two points'
        : wide
          ? 'Marker: click to add, click a marker to remove'
          : 'Click to add or remove';
    const [tbx, tby] = cornerAnchor(v, w, h, 'tr', 8, INFO_BAND_INSET);
    tipBox = drawInfoBox(ctx, [{ text: tip, color: P.accent }], tbx, tby, 'tr', P, { placer, bounds, maxW });
  }

  // legend: only the kinds on the field, plus the pose sources while the source is known (from LABEL_FIELD up, like
  // the step labels: on smaller fields a legend box would cover what it explains), in the least crowded corner
  if (c.showLegend && fieldPx >= LABEL_FIELD) {
    if (source !== 'unknown') {
      legendKinds.add('fix');
      legendKinds.add('odo');
    }
    const legendBox = drawLegend(ctx, legendKinds, legendInk, RC, P, w, h, [infoBox, tipBox], { placer, view: v, memory: state.legendCorner });
    // "Target" (dashed outline plus the word) under the route legend, as wide as it, while a target pose is drawn;
    // its glyph holds 3:1 on the legend panel
    if (targetInk) drawTargetLegend(ctx, readableInk(targetInk, P.panel, P.text, 3), P, w, h, legendBox, [infoBox, tipBox], { placer, view: v });
  }
}
