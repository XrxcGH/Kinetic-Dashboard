// The editing layers draw over the field's labels. This file registers their shapes with the label placer first, so the
// field labels keep off them, and holds the geometry that the registration and the drawing share.
import type { KRobotConfig } from '@shared/protocol';
import { frameHeadingToPedro, fromFrame, toScreen } from '../../field/fieldView';
import type { Placer } from '../../field/placer';
import { asFieldFrame, type RoutePlanView } from '../../field/routePlan';
import { collisionStretches, footprintCorners } from '../math/collision';
import { flipPose, toPedro } from '../math/frames';
import { poseAtTime } from '../math/timeline';
import { sampleAt, wrapDeg, type Trajectory } from '../math/trajectory';
import type { ToScreen } from './draw';
import type { AutoModel, Model, PathModel } from './editorModel';
import { pointOnPath } from './geometry';

/**
 * Weight of a line drawn after the field labels, so it would run over their text. Crossing one costs 4 (with the default
 * line cost of 0.5), which is more than a field label may cost (3): the label moves or, with no free spot, is left out.
 */
const OVER_WT = 8;

/** The route steps drawRoute draws a robot footprint for. */
const ROUTE_FOOTPRINT_KINDS = new Set(['start', 'intake', 'score', 'park', 'end']);

/**
 * Where a rotation knob sits for a robot at field point (x, y) turned rotRad, whose center is (cx, cy) on screen: beyond
 * the front edge, at least 26 px from the center.
 */
export function knobPoint(scr: ToScreen, robot: KRobotConfig, cx: number, cy: number, rotRad: number, x: number, y: number): [number, number] {
  const reach = Math.max(robot.lengthIn, robot.widthIn) / 2 + robot.bumperIn + 5;
  const [ex, ey] = scr(x + Math.cos(rotRad) * reach, y + Math.sin(rotRad) * reach);
  const L = Math.hypot(ex - cx, ey - cy);
  const want = Math.max(26, L);
  return L < 1e-6 ? [cx + want, cy] : [cx + ((ex - cx) / L) * want, cy + ((ey - cy) / L) * want];
}

/** A robot's outline (screen px, flat x and y) and center. */
interface Footprint {
  pts: number[];
  cx: number;
  cy: number;
}

/** The footprint of the robot at a pose of the path or project frame. */
function footprintScreen(scr: ToScreen, x: number, y: number, rotationDeg: number, robot: KRobotConfig): Footprint {
  const pts: number[] = [];
  for (const p of footprintCorners(robot, x, y, rotationDeg)) pts.push(...scr(p.x, p.y));
  const [cx, cy] = scr(x, y);
  return { pts, cx, cy };
}

/** Registers a robot footprint drawn after the field labels: labels keep off its outline and would rather not cover it. */
function registerFootprint(placer: Placer, fp: Footprint) {
  placer.path(fp.pts, true, OVER_WT);
  let r = 0;
  for (let i = 0; i + 1 < fp.pts.length; i += 2) r = Math.max(r, Math.hypot(fp.pts[i] - fp.cx, fp.pts[i + 1] - fp.cy));
  placer.soft(fp.cx, fp.cy, r, 1);
}

/** The rotation ticks of the open path (holonomic, trajectory shown): the robot's facing every ~16 in, 9 px long. */
export function rotationTicks(m: Model, pm: PathModel): [number, number, number, number][] {
  const traj = pm.traj;
  const out: [number, number, number, number][] = [];
  if (!traj || !pm.holonomic || !m.s.view.showTrajectory || traj.lengthIn <= 1) return out;
  const step = 16;
  for (let d = step; d < traj.lengthIn - step / 2; d += step) {
    const st = sampleAt(traj, timeAtDistance(traj, d));
    const [x0, y0] = pm.scr(st.x, st.y);
    const r = (st.rotationDeg * Math.PI) / 180;
    const [x1, y1] = pm.scr(st.x + Math.cos(r) * 4, st.y + Math.sin(r) * 4);
    const L = Math.hypot(x1 - x0, y1 - y0) || 1;
    out.push([x0, y0, x0 + ((x1 - x0) / L) * 9, y0 + ((y1 - y0) / L) * 9]);
  }
  return out;
}

function timeAtDistance(traj: Trajectory, d: number): number {
  const st = traj.states;
  // binary search by distance, then linear time between the two states
  let lo = 0;
  let hi = st.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (st[mid].distIn <= d) lo = mid;
    else hi = mid - 1;
  }
  const a = st[lo];
  const b = st[Math.min(lo + 1, st.length - 1)];
  const span = b.distIn - a.distIn;
  return span > 1e-9 ? a.timeS + ((d - a.distIn) / span) * (b.timeS - a.timeS) : a.timeS;
}

/** Centers of the "!" badges of the open path's colliding stretches: 16 px left of travel, at the middle of each. */
export function collisionBadges(pm: PathModel): [number, number][] {
  return collisionStretches(pm.issues).map((st) => {
    const mid = pointOnPath(pm.disp, (st.tStart + st.tEnd) / 2);
    const [x, y] = pm.scr(mid.x, mid.y);
    const a = (mid.headingDeg * Math.PI) / 180;
    const [qx, qy] = pm.scr(mid.x + Math.cos(a), mid.y + Math.sin(a));
    const L = Math.hypot(qx - x, qy - y) || 1;
    return [x + (-(qy - y) / L) * 16, y + ((qx - x) / L) * 16];
  });
}

/** The start and end robot ghosts of the open path: which, waypoint index, rotation (deg). */
export function endGhosts(pm: PathModel): ['start' | 'end', number, number][] {
  const n = pm.disp.waypoints.length;
  if (n < 2) return [];
  return [
    ['start', 0, pm.holonomic ? pm.disp.idealStartingState.rotationDeg : travelRotation(pm, 0)],
    ['end', n - 1, pm.holonomic ? pm.disp.goalEndState.rotationDeg : travelRotation(pm, n - 1)],
  ];
}

/** A tank robot's rotation at the path's first (i = 0) or last waypoint: it faces its travel. */
function travelRotation(pm: PathModel, i: number): number {
  const t = pm.traj;
  if (t && t.states.length) {
    const st = i === 0 ? t.states[0] : t.states[t.states.length - 1];
    return st.rotationDeg;
  }
  const h = pointOnPath(pm.disp, i).headingDeg;
  return wrapDeg(h + (pm.disp.reversed ? 180 : 0));
}

/**
 * Registers the editing layers that draw after the field labels: the open path, or each path of the open auto (`route` is
 * its plan), and their anchors. A label under the line the user edits would hide where it runs.
 */
export function registerEditLayers(m: Model, placer: Placer, route: RoutePlanView | null) {
  if (m.pm) registerPath(m, m.pm, placer);
  else if (m.am) registerAuto(m, m.am, placer, route);
}

function registerPath(m: Model, pm: PathModel, placer: Placer) {
  const s = m.s;
  const pts: number[] = [];
  for (const p of pm.curve) pts.push(...pm.scr(p.x, p.y));
  placer.path(pts, false, OVER_WT);
  // soft: a chip may still sit near an anchor when nothing else fits (dropping LOAD while dragging would flicker)
  const n = pm.disp.waypoints.length;
  pm.disp.waypoints.forEach((wp, i) => {
    const [ax, ay] = pm.scr(wp.anchor.x, wp.anchor.y);
    placer.soft(ax, ay, 10, 2);
    // the control lines and handles (drawn over the chips; the handles must stay easy to grab)
    for (const c of [i > 0 ? wp.prevControl : null, i < n - 1 ? wp.nextControl : null]) {
      if (!c) continue;
      const [cx, cy] = pm.scr(c.x, c.y);
      placer.line(ax, ay, cx, cy, OVER_WT);
      placer.block(cx, cy, 7);
    }
  });
  for (const [x0, y0, x1, y1] of rotationTicks(m, pm)) placer.line(x0, y0, x1, y1, OVER_WT);
  // event marker pins (their heads sit above the path)
  for (const mk of pm.disp.eventMarkers) {
    const p = pointOnPath(pm.disp, mk.t);
    const [x, y] = pm.scr(p.x, p.y);
    placer.block(x, y - 9, 8);
  }
  for (const [x, y] of collisionBadges(pm)) placer.block(x, y, 9);
  // the robots drawPath draws: at the preview time, the start and end ghosts, and the rotation targets
  const traj = pm.traj;
  if (traj && s.view.showRobot) {
    const st = sampleAt(traj, Math.max(0, Math.min(traj.totalTimeS, s.preview.timeS)));
    registerFootprint(placer, footprintScreen(pm.scr, st.x, st.y, st.rotationDeg, m.project.robot));
  }
  // a rotation knob: its stem from the robot center and the knob (drawn over the chips, so it stays easy to grab)
  const knob = (x: number, y: number, rotDeg: number) => {
    const [cx, cy] = pm.scr(x, y);
    const [kx, ky] = knobPoint(pm.scr, m.project.robot, cx, cy, (rotDeg * Math.PI) / 180, x, y);
    placer.line(cx, cy, kx, ky, OVER_WT);
    placer.block(kx, ky, 8);
  };
  for (const [, i, rot] of endGhosts(pm)) {
    const a = pm.disp.waypoints[i].anchor;
    registerFootprint(placer, footprintScreen(pm.scr, a.x, a.y, rot, m.project.robot));
    if (pm.holonomic) knob(a.x, a.y, rot);
  }
  if (pm.holonomic)
    for (const rt of pm.disp.rotationTargets) {
      const p = pointOnPath(pm.disp, rt.t);
      registerFootprint(placer, footprintScreen(pm.scr, p.x, p.y, rt.rotationDeg, m.project.robot));
      knob(p.x, p.y, rt.rotationDeg);
    }
}

function registerAuto(m: Model, am: AutoModel, placer: Placer, pv: RoutePlanView | null) {
  // the robot at the preview time (drawn after the route)
  if (m.s.view.showRobot) {
    const pose = poseAtTime(am.tl, m.s.preview.timeS);
    // it moves with the preview: the labels of the field and the route do not make way for it
    placer.moving = true;
    if (pose) registerFootprint(placer, footprintScreen(m.pscr, pose.x, pose.y, pose.rotationDeg, m.project.robot));
    placer.moving = false;
  }
  // the route's footprints (start, intake, score, park, end): drawRoute registers them only as it draws them
  if (pv) {
    const frame = asFieldFrame(m.project.frame) ?? 'pedro';
    const r = m.project.robot;
    const hl = (r.lengthIn + 2 * r.bumperIn) / 2;
    const hw = (r.widthIn + 2 * r.bumperIn) / 2;
    const poses = pv.steps.filter((st) => st.pose && ROUTE_FOOTPRINT_KINDS.has(st.kind)).map((st) => st.pose!);
    if (!pv.hasExplicitEnd && pv.endPose) poses.push(pv.endPose);
    for (const pose of poses) {
      const [px, py] = fromFrame(frame, m.S, pose[0], pose[1]);
      const h = frameHeadingToPedro(frame, pose[2] ?? 0);
      const c = Math.cos(h);
      const sn = Math.sin(h);
      const pts: number[] = [];
      for (const [fx, ly] of [
        [hl, hw],
        [hl, -hw],
        [-hl, -hw],
        [-hl, hw],
      ])
        pts.push(...toScreen(m.view, px + fx * c - ly * sn, py + fx * sn + ly * c));
      const [cx, cy] = toScreen(m.view, px, py);
      registerFootprint(placer, { pts, cx, cy });
    }
    // the route's markers (start mark, park flag, and end flag), in the same circles that drawRoute blocks later
    const fs = m.S * m.view.scale < 220 ? 12 : 16;
    const robotR = (Math.hypot(pv.robot?.w ?? 2 * hw, pv.robot?.l ?? 2 * hl) / 2) * m.view.scale;
    const markerAt = (pose: readonly number[], dx: number, r: number, error?: boolean) => {
      const [sx, sy] = toScreen(m.view, ...fromFrame(frame, m.S, pose[0], pose[1]));
      if (dx === 0) placer.block(sx, sy, error ? r + 5 : r);
      else placer.block(sx + fs * dx, sy - fs * 0.5, error ? r + 5 : r);
    };
    for (const st of pv.steps) {
      if (!st.pose) continue;
      if (st.kind === 'start') markerAt(st.pose, 0, Math.min(robotR, 14), !!st.error);
      else if (st.kind === 'park') markerAt(st.pose, 0.3, fs * 0.62, !!st.error);
      else if (st.kind === 'end') markerAt(st.pose, 0.35, fs * 0.62, !!st.error);
    }
    if (!pv.hasExplicitEnd && pv.endPose) markerAt(pv.endPose, 0.35, fs * 0.62);
  }
  for (const d of am.tl.drives) {
    const st = d.traj.states;
    const pts: number[] = [];
    // every third state (and the last): enough for a polyline the labels keep off, cheap every frame
    for (let i = 0; i < st.length; i++) {
      if (i % 3 !== 0 && i !== st.length - 1) continue;
      const p = toPedro(d.traj.frame, m.S, st[i].x, st[i].y);
      pts.push(...toScreen(m.view, p.x, p.y));
    }
    placer.path(pts, false, OVER_WT);
  }
  const sp = am.doc.startingPose;
  if (sp) {
    const pose = m.flipping ? flipPose(m.project.allianceFlip, m.project.frame, m.S, sp) : sp;
    placer.soft(...m.pscr(pose.x, pose.y), 12, 2);
  }
}
