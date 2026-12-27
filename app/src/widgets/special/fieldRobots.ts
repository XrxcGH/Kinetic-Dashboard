// The moving things on the live field: every robot pose with its trail, the main robot's pose source and expansion check,
// the fused poses, and the vision ghost.
import { auditText } from '../../lib/canvasAudit';
import { resolveColorWith, uiFont, withAlpha } from '../../lib/canvas';
import { deg, numArray, wrapDeg } from '../../lib/num';
import { plural } from '../../lib/text';
import { drawEnvelopeOutline } from '../../field/envelopeDraw';
import { speedColor } from '../../field/fieldInk';
import { chipBox, drawChipText, LABEL_MIN_PX } from '../../field/fieldText';
import { frameHeadingToPedro, fromFrame, toScreen, type Frame } from '../../field/fieldView';
import { aroundCands } from '../../field/labelCands';
import { drawRobot, labelLeader, LEADER_GAP } from '../../field/robotDraw';
import { estimateErrorText, posePairError, samePose } from '../../field/poseStyle';
import { mixColor } from '../../field/routeColors';
import { tagGlyph } from '../../field/routeShapes';
import { fmt1, footprintReach, fusedDecisionOf, poseSourceOf, type PoseSource } from '../../field/routePlan';
import { getStartPose, getTrail, getTravel } from '../../robot/poseTrail';
import { oldSince } from '../../robot/selectors';
import { robotNowMs } from '../../robot/store';
import { ghostReadoutText, ghostState, topicFrameOf } from './fieldConfig';
import type { FieldFrame, Shown } from './fieldFrame';
import { kindLabel, poseLabel, readTags } from './fieldTopics';
import { fusedLabel, fusedMarker, fusedTraceSegments } from './fusedTrace';

/** Pose source color cross-fade. */
const FADE_MS = 200;

/** Draws every pose with its trail, an old one as a gray outline. Returns the main robot as drawn (null without a pose) and its pose source. */
export function drawPoses(f: FieldFrame): { shown: Shown | null; source: PoseSource; animating: boolean } {
  const { ctx, v, S, st, config: c, topics, colors, placer, small, state, dt, pair, mainPose, rs } = f;
  const { P, read, series } = colors;
  const center = rs.center;
  let animating = false;
  let mainShown: Shown | null = null;
  let mainSource: PoseSource = 'unknown';
  const old = oldSince(topics.poseTopics) != null;
  topics.poseTopics.forEach((name, i) => {
    const topic = st.topics[name];
    const frame = topicFrameOf(topic, c.frame);
    const color = old ? P.muted : resolveColorWith(read, topic?.meta?.color, series[i % series.length]);
    // the estimate of an actual pose is drawn see-through and dashed (poseStyle.ts)
    const estimate = pair?.estimate === name ? true : undefined;
    if (f.trailMs > 0) drawTrail(f, name, frame, color);
    if (c.showStartGhost && i === 0) drawStartGhost(f, name, frame);
    const pose = numArray(st.values[name]);
    if (!pose || pose.length < 2) return;
    const [tx, ty] = fromFrame(frame, S, pose[0], pose[1]);
    const th = frameHeadingToPedro(frame, pose[2] ?? 0);
    let sh = state.shown.get(name);
    if (!sh || !c.smooth || !(Math.hypot(sh.x - tx, sh.y - ty) <= 30) || !Number.isFinite(sh.h)) {
      sh = { x: tx, y: ty, h: th };
    } else {
      const k = 1 - Math.exp(-dt / 0.045);
      const dh = Math.atan2(Math.sin(th - sh.h), Math.cos(th - sh.h)); // the short way round (no loop: a heading can be any number)
      sh = { x: sh.x + (tx - sh.x) * k, y: sh.y + (ty - sh.y) * k, h: sh.h + dh * k };
      if (Math.hypot(sh.x - tx, sh.y - ty) > 0.02 || Math.abs(dh) > 0.001) animating = true;
    }
    state.shown.set(name, sh);
    if (pair?.truth === name) {
      // the actual pose: the solid robot
      const named = c.showLabels && !(mainPose && samePose({ x: tx, y: ty, h: th }, mainPose));
      drawRobot(ctx, v, sh.x, sh.y, sh.h, { color, P, w: rs.w, l: rs.l, ghost: old, center, label: named ? kindLabel(name, topics, st, small) : undefined, labelKey: name, placer, labelPrio: 95 });
      return;
    }
    if (i !== 0) {
      drawRobot(ctx, v, sh.x, sh.y, sh.h, { color, P, w: rs.w, l: rs.l, ghost: old, center, estimate, label: c.showLabels ? kindLabel(name, topics, st, small) : undefined, labelKey: name, placer, labelPrio: 90 });
      return;
    }
    mainShown = sh;
    const main = drawMainRobot(f, name, pose, [tx, ty], sh, color, estimate, old);
    mainSource = main.source;
    if (main.animating) animating = true;
  });
  if (!mainShown) state.poseSource.text = '';

  // the estimate's error against the actual pose, in the info box while the readout is not shown (its
  // status line has the error, and the canvas's accessible name always has it)
  if (pair && f.poseLines && !old) {
    const err = posePairError(st.topics, st.values, pair.truth, pair.estimate, S, c.frame === 'auto' ? 'pedro' : c.frame);
    if (err) f.info.push({ text: estimateErrorText(err), color: P.text });
  }
  return { shown: mainShown, source: mainSource, animating };
}

/** The fading trail of one pose topic. */
function drawTrail(f: FieldFrame, name: string, frame: Frame, color: string) {
  const { ctx, v, S, config: c, placer, now, trailMs } = f;
  const trail = getTrail(name);
  const ref = now > 0 ? now : trail.length ? trail[trail.length - 1].t : 0;
  ctx.save();
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  for (let k = trail.length - 1; k > 0; k--) {
    const p1 = trail[k];
    const age = ref - p1.t;
    if (age > trailMs) break;
    const p0 = trail[k - 1];
    const a = 1 - age / trailMs;
    const [x0, y0] = fromFrame(frame, S, p0.x, p0.y);
    const [x1, y1] = fromFrame(frame, S, p1.x, p1.y);
    const segDt = (p1.t - p0.t) / 1000;
    const speed = segDt > 0 ? Math.hypot(x1 - x0, y1 - y0) / segDt : 0;
    ctx.strokeStyle = c.trailBySpeed ? speedColor(speed, 60) : color;
    ctx.globalAlpha = Math.max(0.05, a * 0.9);
    const [s0x, s0y] = toScreen(v, x0, y0);
    const [s1x, s1y] = toScreen(v, x1, y1);
    ctx.beginPath();
    ctx.moveTo(s0x, s0y);
    ctx.lineTo(s1x, s1y);
    ctx.stroke();
    // a faint line for the layout: a label over the trail gets its chip
    placer.line(s0x, s0y, s1x, s1y, 0.2);
  }
  ctx.restore();
}

/** The outline of the robot where the OpMode started. */
function drawStartGhost(f: FieldFrame, name: string, frame: Frame) {
  const { ctx, v, S, config: c, colors: { P }, placer, rs } = f;
  const center = rs.center;
  const sp = getStartPose(name);
  if (!sp) return;
  const [gx, gy] = fromFrame(frame, S, sp.x, sp.y);
  drawRobot(ctx, v, gx, gy, frameHeadingToPedro(frame, sp.h), {
    color: P.muted,
    P,
    w: rs.w,
    l: rs.l,
    center,
    ghost: true,
    label: c.showLabels ? 'Start' : undefined,
    labelBelow: true,
    placer,
    labelPrio: 50,
    // left out rather than drawn over the live robot's label when the robot is still near its start
    labelOptional: true,
  });
}

/**
 * The main robot, eased to `sh` from its pose (value `pose`, at tx, ty), in the color of its pose source: a tag fix is green
 * and solid with a tag glyph, and odometry only is amber and dashed with an uncertainty ring.  An `old` pose says no source.
 */
function drawMainRobot(f: FieldFrame, name: string, pose: number[], [tx, ty]: [number, number], sh: Shown, color: string, estimate: true | undefined, old: boolean): { source: PoseSource; animating: boolean } {
  const { ctx, v, S, w, st, config: c, topics, project, colors, placer, small, state, tNow, reduceMotion, chipFont, rs } = f;
  const { P, RC } = colors;
  const center = rs.center;
  const odo = state.odo;
  let animating = false;
  const ps = state.poseSource;
  const tags = c.poseSource === 'off' ? undefined : readTags(st, pose, c.tagsTopic, name);
  const src = c.poseSource === 'off' || old ? 'unknown' : poseSourceOf(tags, fusedDecisionOf(st, name));
  const robotNow = robotNowMs();
  const clock = robotNow > 0 ? 'robot' : 'local';
  const clk = robotNow > 0 ? robotNow : tNow;
  if (ps.clock !== clock) {
    odo.reset();
    ps.clock = clock;
    ps.val = undefined;
  }
  if (pose !== ps.val || src !== odo.source) {
    // The robot re-sends a value only when it changes, so a fix holds until the value that ends it: count the
    // time since tags from now, not from when the (possibly long-standing) fix was first seen.
    if (src === 'odometry' && odo.source === 'fix') odo.update('fix', tx, ty, clk);
    odo.update(src, tx, ty, clk);
    ps.val = pose;
  }
  ps.src = src;
  ps.tags = tags;
  const target = src === 'fix' ? RC.fix : src === 'odometry' ? RC.odo : color;
  if (target !== ps.to) {
    const shownNow = ps.to ? mixColor(ps.from, ps.to, Math.min(1, (tNow - ps.t0) / FADE_MS)) : target;
    ps.from = reduceMotion ? target : shownNow;
    ps.to = target;
    ps.t0 = tNow;
  }
  const k = Math.min(1, (tNow - ps.t0) / FADE_MS);
  if (k < 1 && !reduceMotion) animating = true;
  const drawColor = reduceMotion ? target : mixColor(ps.from, ps.to, k);
  const [rsx, rsy] = toScreen(v, sh.x, sh.y);
  // from the pose point to the farthest corner (half the diagonal for a centered box)
  const halfDiag = footprintReach(rs);
  if (src === 'odometry') {
    // The ring sits outside the footprint by the uncertainty, so it is visible from the first inch.
    const rr = (halfDiag + odo.radiusIn(clk)) * v.scale;
    ctx.save();
    ctx.fillStyle = withAlpha(RC.odo, 0.07);
    ctx.strokeStyle = RC.odo;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(rsx, rsy, rr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    // the ring for the layout too (as a 24-sided polygon): a label crossing it gets its chip or moves off it
    const ring: number[] = [];
    for (let k = 0; k < 24; k++) ring.push(rsx + Math.cos((k * Math.PI) / 12) * rr, rsy + Math.sin((k * Math.PI) / 12) * rr);
    placer.path(ring, true, 0.5);
  }
  let suffix = '';
  let line = '';
  if (src === 'fix') {
    const n = Math.max(1, Math.round(tags ?? 1));
    suffix = ` · ${plural(n, 'tag')}`;
    line = `Pose: tag fix (${plural(n, 'tag')})`;
  } else if (src === 'odometry') {
    const since = odo.sinceFixSec(clk);
    suffix = since != null ? ` · odometry ${fmt1(since)} s` : ' · odometry';
    line = since != null ? `Pose: odometry only, ${fmt1(since)} s since tags` : 'Pose: odometry only, no tag fix yet';
  }
  ps.text = line;
  if (src === 'fix') {
    // the tag glyph first, so the robot label (placed at the flush) keeps off it
    const gs = small ? 7 : 9;
    const gx = rsx + halfDiag * v.scale * 0.72 + gs * 0.3;
    const gy = rsy + halfDiag * v.scale * 0.72 + gs * 0.3;
    placer.block(gx, gy, gs / 2 + 2.5);
  }
  drawRobot(ctx, v, sh.x, sh.y, sh.h, {
    color: drawColor,
    P,
    w: rs.w,
    l: rs.l,
    center,
    dash: src === 'odometry' ? [6, 4] : undefined,
    fillAlpha: src === 'odometry' ? 0.12 : undefined,
    ghost: old,
    estimate,
    label: c.showLabels ? kindLabel(name, topics, st, small) + (small ? '' : suffix) : undefined,
    labelKey: name,
    placer,
    labelPrio: 100,
  });
  if (src === 'fix') {
    const gs = small ? 7 : 9;
    tagGlyph(ctx, rsx + halfDiag * v.scale * 0.72 + gs * 0.3, rsy + halfDiag * v.scale * 0.72 + gs * 0.3, gs, drawColor, P.panel, P.bg);
  }
  // The open project's expansion check: while it says "risk", a dashed outline of the extensions' reach around this
  // robot, with a "!" badge and the check's words.
  const env = project?.envelope;
  if (env?.status === 'risk')
    drawEnvelopeOutline(
      ctx,
      { x: sh.x, y: sh.y, headingRad: sh.h, frame: 'pedro', fieldSizeIn: S, robot: { w: rs.w, l: rs.l }, center, sides: env.sides, status: env.status, text: env.text, shortText: env.shortText },
      {
        toScreen: (x, y) => toScreen(v, x, y),
        placer,
        measure: (text) => chipBox(ctx, chipFont, text, 4, 1),
        around: (cx, cy, r, bw, bh) => aroundCands(cx, cy, r, bw, bh, 3, placer),
        chip: (text, box) => drawChipText(ctx, text, box, { font: chipFont, color: P.text, bg: P.panel, border: P.warn, padX: 4, padY: 1, radius: 4, src: 'field:envelope' }),
        onText: (text, x, y) => auditText(ctx, text, x, y, 'field:envelope'),
        colors: { line: P.warn, fill: P.panel, glyph: P.text },
        badgeFont: uiFont(LABEL_MIN_PX, 800),
        badgeR: small ? 6 : 7,
        maxTextW: w - 16,
        short: small,
      },
    );
  // In the info box from INFO_POSE_FIELD up, while the readout under the field is not shown (poseLines); on smaller
  // fields the box would sit on the robot, and the robot's label ("· 2 tags", "· odometry 1.4 s") already says it.
  if (line && f.poseLines) f.info.push({ text: line, color: target });
  return { source: src, animating };
}

/**
 * Fused poses: each estimator output as a dotted trace (the robots' trail window and fade) and a diamond marker with a
 * heading tick, labeled "Fused", so line style, shape, and words tell it from the robots, the ghost, and the targets.
 */
export function drawFusedPoses(f: FieldFrame) {
  const { ctx, v, S, st, config: c, colors: { P, read }, placer, small, now, trailMs } = f;
  const fusedNames = f.topics.fusedTopics;
  fusedNames.forEach((name) => {
    const topic = st.topics[name];
    const frame = topicFrameOf(topic, c.frame);
    const col = resolveColorWith(read, topic?.meta?.color, P.text);
    if (trailMs > 0) {
      const trail = getTrail(name);
      const ref = now > 0 ? now : trail.length ? trail[trail.length - 1].t : 0;
      ctx.save();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.setLineDash([1, 5]);
      // the dots run on from piece to piece and stay put on the field (a short piece would start each one over)
      for (const sg of fusedTraceSegments(trail, frame, S, ref, trailMs, getTravel(name))) {
        const [s0x, s0y] = toScreen(v, sg.x0, sg.y0);
        const [s1x, s1y] = toScreen(v, sg.x1, sg.y1);
        ctx.globalAlpha = sg.alpha;
        ctx.lineDashOffset = sg.along * v.scale;
        ctx.beginPath();
        ctx.moveTo(s0x, s0y);
        ctx.lineTo(s1x, s1y);
        ctx.stroke();
        placer.line(s0x, s0y, s1x, s1y, 0.2);
      }
      ctx.restore();
    }
    const m = fusedMarker(st.values[name], frame, S);
    if (!m) return;
    const [mx, my] = toScreen(v, m.x, m.y);
    const [hx, hy] = toScreen(v, m.x + Math.cos(m.h), m.y + Math.sin(m.h));
    const hl = Math.hypot(hx - mx, hy - my) || 1;
    const r = small ? 5 : 7;
    ctx.save();
    ctx.lineWidth = 2;
    ctx.strokeStyle = col;
    ctx.fillStyle = withAlpha(P.panel, 0.85);
    ctx.beginPath();
    ctx.moveTo(mx, my - r);
    ctx.lineTo(mx + r, my);
    ctx.lineTo(mx, my + r);
    ctx.lineTo(mx - r, my);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(mx + ((hx - mx) / hl) * r * 2, my + ((hy - my) / hl) * r * 2);
    ctx.stroke();
    ctx.restore();
    placer.block(mx, my, r + 2);
    if (c.showLabels) {
      const font = uiFont(LABEL_MIN_PX, 600);
      const text = fusedLabel(name, fusedNames.length);
      const cb = chipBox(ctx, font, text, 5, 2);
      placer.label({
        prio: 85,
        key: name,
        w: cb.w,
        h: cb.h,
        text: cb.text,
        em: LABEL_MIN_PX,
        group: 'robot',
        cands: aroundCands(mx, my, r + 2, cb.w, cb.h, 3, placer),
        lineCost: 0.2,
        keep: false,
        leader: [mx, my],
        leaderFrom: r + LEADER_GAP,
        draw: (box) => {
          labelLeader(ctx, box, mx, my, r + LEADER_GAP, withAlpha(col, 0.9));
          drawChipText(ctx, text, box, { font, color: P.text, bg: P.panel, border: withAlpha(col, 0.9), padX: 5, padY: 2, radius: 6, src: 'field:fused' });
        },
      });
    }
  });
}

/**
 * The vision ghost: the vision pose, dashed, with its distance to the main robot. It fades with its age and hides 1 s after
 * the last pose, or at once when its camera says it sees no target (ghostState).
 */
export function drawVisionGhost(f: FieldFrame) {
  const { ctx, v, S, st, config: c, topics, colors: { P }, placer, small, state, now, poseLines, mainPose, info, rs } = f;
  const center = rs.center;
  const cmpTopic = topics.compareTopic;
  let ghostOn = false;
  let ghostLine = '';
  if (cmpTopic) {
    const cp = numArray(st.values[cmpTopic]);
    const gs = ghostState(st, cmpTopic, now);
    if (cp && cp.length >= 2 && gs.show) {
      ghostOn = true;
      const frame = topicFrameOf(st.topics[cmpTopic], c.frame);
      const [cx, cy] = fromFrame(frame, S, cp[0], cp[1]);
      const ch = frameHeadingToPedro(frame, cp[2] ?? 0);
      const col = P.alt;
      drawRobot(ctx, v, cx, cy, ch, {
        color: col,
        P,
        w: rs.w,
        l: rs.l,
        center,
        ghost: true,
        alpha: gs.alpha,
        label: c.showLabels && !(mainPose && samePose({ x: cx, y: cy, h: ch }, mainPose)) ? kindLabel(cmpTopic, topics, st, small) : undefined,
        labelBelow: true,
        labelKey: cmpTopic,
        placer,
        labelPrio: 80,
      });
      // In the info box like the pose source line (poseLines).  The readout's Details and the canvas's accessible name
      // always have the comparison and its age (ghostText).
      const mainName = topics.poseTopics[0];
      const main = mainName ? numArray(st.values[mainName]) : undefined;
      if (mainName && main && main.length >= 2) {
        const mainFrame = topicFrameOf(st.topics[mainName], c.frame);
        const [mx, my] = fromFrame(mainFrame, S, main[0], main[1]);
        const [a0, a1] = toScreen(v, mx, my);
        const [b0, b1] = toScreen(v, cx, cy);
        ctx.save();
        ctx.globalAlpha = gs.alpha;
        ctx.strokeStyle = col;
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(a0, a1);
        ctx.lineTo(b0, b1);
        ctx.stroke();
        ctx.restore();
        placer.line(a0, a1, b0, b1, 0.8);
        const d = Math.hypot(cx - mx, cy - my);
        const dh = wrapDeg(deg(ch - frameHeadingToPedro(mainFrame, main[2] ?? 0)));
        ghostLine = ghostReadoutText(poseLabel(cmpTopic), { main: poseLabel(mainName), d, dh }, gs.ageMs);
        if (poseLines) info.push({ text: ghostLine, color: col });
      } else {
        // no main pose to compare with (a typed topic need not be a camera's, so no "vision pose" here)
        ghostLine = ghostReadoutText(poseLabel(cmpTopic), null, gs.ageMs);
        if (gs.ageMs != null && poseLines) info.push({ text: ghostLine, color: col });
      }
    }
  }
  state.ghostShown = ghostOn;
  state.ghostText = ghostLine;
}
