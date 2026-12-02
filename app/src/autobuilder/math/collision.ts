// Swept-footprint collision checks against no-go areas and field walls (AUTO-DESIGN.md 2.14).  Pure and
// test-importable.  Owner: math agent.  Java mirror: com.kinetic.auto.KineticCollision.
//
// Choices the design left open (the Java mirror must do the same):
//  - A keep-out collides when dist <= 0 OR dist < marginIn.  (The design's "dist < marginIn" alone never fires for a
//    margin of 0, e.g. the preset "Blue half", because overlapping shapes have distance 0.)  Touching counts.
//  - The trajectory's own frame (traj.frame = the path file's frame) is used for the footprint corners; the corners are
//    then converted with toPedro(traj.frame).  Keep-out shapes are in the project frame and converted with
//    toPedro(project.frame).  `at` is converted from traj.frame to the project frame.  (Same result as the design when
//    the path frame equals the project frame, which is how the editor creates paths.)
//  - Issues of one trajectory are sorted by t0S, then obstacle order (keep-outs in list order, then the wall).
import type { AllianceColor, KKeepOut, KKeepOutShape, KPoint, KProject, KRobotConfig } from '@shared/protocol';
import type { Trajectory } from './trajectory';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { sampleAt, DEG } from './trajectory.ts';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { convertPoint, toPedro } from './frames.ts';

export const COLLIDE_DT_S = 0.02;

export interface CollisionIssue {
  pathName: string;
  alliance: AllianceColor;
  /** Keep-out id, or 'wall'. */
  obstacleId: string;
  obstacleName: string;
  t0S: number;
  t1S: number;
  durationS: number;
  /** Waypoint t of the first and last colliding sample (to mark the path stretch). */
  tStart: number;
  tEnd: number;
  /** The run's middle sample position (project frame). */
  at: KPoint;
  message: string;
}

/** Keep-outs that robots of `alliance` must avoid (enabled; scope both or that alliance). */
export function activeKeepOuts(project: KProject, alliance: AllianceColor, autoPeriod = true): KKeepOut[] {
  return project.keepOut.filter((k) => k.enabled && (k.alliance === 'both' || k.alliance === alliance) && (autoPeriod || !k.autoOnly));
}

/** Bumper footprint corners at a pose (same frame as x, y), CCW from front-left (design 2.14). */
export function footprintCorners(robot: KRobotConfig, x: number, y: number, rotationDeg: number): KPoint[] {
  const hl = robot.lengthIn / 2 + robot.bumperIn;
  const hw = robot.widthIn / 2 + robot.bumperIn;
  const r = rotationDeg * DEG;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const ox = robot.trackingOffset.xIn;
  const oy = robot.trackingOffset.yIn;
  const cx = x - (ox * c - oy * s);
  const cy = y - (ox * s + oy * c);
  const corner = (fx: number, fy: number): KPoint => ({ x: cx + fx * c - fy * s, y: cy + fx * s + fy * c });
  return [corner(hl, hw), corner(-hl, hw), corner(-hl, -hw), corner(hl, -hw)];
}

/** Polygon of a rect or polygon shape (design 2.14 corner order); null for circles. */
export function shapePolygon(shape: KKeepOutShape): KPoint[] | null {
  if (shape.type === 'circle') return null;
  if (shape.type === 'polygon') return shape.points;
  const r = shape.rotationDeg * DEG;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const p = (fx: number, fy: number): KPoint => ({ x: shape.cx + fx * c - fy * s, y: shape.cy + fx * s + fy * c });
  return [p(shape.w / 2, shape.h / 2), p(-shape.w / 2, shape.h / 2), p(-shape.w / 2, -shape.h / 2), p(shape.w / 2, -shape.h / 2)];
}

/** The shape with every vertex (and circle center) converted from `frame` to pedro. */
export function shapeToPedro(shape: KKeepOutShape, frame: KProject['frame'], S: number): { poly: KPoint[] | null; center: KPoint | null; r: number } {
  if (shape.type === 'circle') return { poly: null, center: toPedro(frame, S, shape.cx, shape.cy), r: shape.r };
  const poly = shapePolygon(shape)!;
  return { poly: poly.map((p) => toPedro(frame, S, p.x, p.y)), center: null, r: 0 };
}

// ------------------------------------------------------------------------------------------------ primitives

/** Even-odd ray cast (design 2.14). */
export function pointInPolygon(p: KPoint, poly: KPoint[]): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    if (yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from p to the segment ab. */
export function segDist(p: KPoint, a: KPoint, b: KPoint): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const l2 = abx * abx + aby * aby;
  let t = l2 < 1e-18 ? 0 : ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = p.x - (a.x + t * abx);
  const dy = p.y - (a.y + t * aby);
  return Math.sqrt(dx * dx + dy * dy);
}

const cross = (o: KPoint, p: KPoint, q: KPoint) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
const onSeg = (a: KPoint, b: KPoint, p: KPoint) =>
  Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y);

/** Distance between the segments ab and cd (0 when they cross or touch, collinear overlap included). */
export function segSegDist(a: KPoint, b: KPoint, c: KPoint, d: KPoint): number {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  if (d1 === 0 && onSeg(c, d, a)) return 0;
  if (d2 === 0 && onSeg(c, d, b)) return 0;
  if (d3 === 0 && onSeg(a, b, c)) return 0;
  if (d4 === 0 && onSeg(a, b, d)) return 0;
  return Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b));
}

/** Distance between two polygons (0 when one has a vertex inside the other or their edges meet). */
export function polyPolyDist(A: KPoint[], B: KPoint[]): number {
  for (const p of A) if (pointInPolygon(p, B)) return 0;
  for (const p of B) if (pointInPolygon(p, A)) return 0;
  let best = Infinity;
  for (let i = 0; i < A.length; i++) {
    const a = A[i];
    const b = A[(i + 1) % A.length];
    for (let j = 0; j < B.length; j++) {
      const d = segSegDist(a, b, B[j], B[(j + 1) % B.length]);
      if (d < best) best = d;
    }
  }
  return best;
}

/** Distance from a point to a polygon's boundary, 0 inside. */
export function pointPolyDist(p: KPoint, P: KPoint[]): number {
  if (pointInPolygon(p, P)) return 0;
  let best = Infinity;
  for (let i = 0; i < P.length; i++) {
    const d = segDist(p, P[i], P[(i + 1) % P.length]);
    if (d < best) best = d;
  }
  return best;
}

/** max(0, distance from the circle's center to the polygon − r). */
export function circlePolyDist(c: KPoint, r: number, P: KPoint[]): number {
  return Math.max(0, pointPolyDist(c, P) - r);
}

/** Distance from a point to a shape (0 inside); shape and point in the same frame. */
export function pointShapeDistance(p: KPoint, shape: KKeepOutShape): number {
  if (shape.type === 'circle') {
    const dx = p.x - shape.cx;
    const dy = p.y - shape.cy;
    return Math.max(0, Math.sqrt(dx * dx + dy * dy) - shape.r);
  }
  return pointPolyDist(p, shapePolygon(shape)!);
}

/** Distance between a shape and a polygon (0 when they overlap); same frame. */
export function shapePolygonDistance(shape: KKeepOutShape, poly: KPoint[]): number {
  if (shape.type === 'circle') return circlePolyDist({ x: shape.cx, y: shape.cy }, shape.r, poly);
  return polyPolyDist(shapePolygon(shape)!, poly);
}

/** True when a footprint at `dist` from a keep-out collides with it (see the header). */
export function collidesAt(dist: number, marginIn: number): boolean {
  return dist <= 0 || dist < marginIn;
}

// ------------------------------------------------------------------------------------------------ trajectory check

/** Collision sample times for a trajectory of length T seconds (design 2.14). */
export function collisionTimes(T: number): number[] {
  const out: number[] = [];
  const last = Math.floor(T / COLLIDE_DT_S + 1e-9);
  for (let j = 0; j <= last; j++) out.push(j * COLLIDE_DT_S);
  if (T - out[out.length - 1] > 1e-9) out.push(T);
  return out;
}

/** Footprint polygon (pedro) of a trajectory state given in `frame`. */
export function footprintPedro(robot: KRobotConfig, frame: KProject['frame'], S: number, x: number, y: number, rotationDeg: number): KPoint[] {
  return footprintCorners(robot, x, y, rotationDeg).map((p) => toPedro(frame, S, p.x, p.y));
}

/** Design 2.14: every collision of one trajectory (already flipped for `alliance` when needed). */
export function checkTrajectory(traj: Trajectory, pathName: string, project: KProject, alliance: AllianceColor): CollisionIssue[] {
  const S = project.fieldSizeIn;
  const wm = project.wallMarginIn;
  const frame = traj.frame ?? project.frame;
  const keepOuts = activeKeepOuts(project, alliance, true).map((k) => ({ k, ...shapeToPedro(k.shape, project.frame, S) }));
  const times = collisionTimes(traj.totalTimeS);
  const states = times.map((t) => sampleAt(traj, t));
  const feet = states.map((s) => footprintPedro(project.robot, frame, S, s.x, s.y, s.rotationDeg));
  const suffix = alliance !== project.defaultAlliance ? ` on the ${alliance} alliance` : '';
  const out: { issue: CollisionIssue; order: number }[] = [];

  const emitRuns = (hits: boolean[], id: string, name: string, order: number, wall: boolean) => {
    let first = -1;
    for (let j = 0; j <= hits.length; j++) {
      const h = j < hits.length && hits[j];
      if (h && first < 0) first = j;
      if (!h && first >= 0) {
        const last = j - 1;
        const count = last - first + 1;
        const mid = Math.floor((first + last) / 2);
        const at = convertPoint(frame, project.frame, S, states[mid].x, states[mid].y);
        const durationS = count * COLLIDE_DT_S;
        const near = `near (${Math.round(at.x)}, ${Math.round(at.y)})`;
        const message = wall
          ? `${pathName} leaves the field for ${durationS.toFixed(1)} s ${near}${suffix}`
          : `${pathName} enters “${name}” for ${durationS.toFixed(1)} s ${near}${suffix}`;
        out.push({
          issue: {
            pathName,
            alliance,
            obstacleId: id,
            obstacleName: name,
            t0S: times[first],
            t1S: times[last],
            durationS,
            tStart: states[first].t,
            tEnd: states[last].t,
            at,
            message,
          },
          order,
        });
        first = -1;
      }
    }
  };

  keepOuts.forEach((ko, idx) => {
    const hits = feet.map((f) => {
      const d = ko.poly ? polyPolyDist(f, ko.poly) : circlePolyDist(ko.center!, ko.r, f);
      return collidesAt(d, ko.k.marginIn);
    });
    emitRuns(hits, ko.k.id, ko.k.name, idx, false);
  });
  const wallHits = feet.map((f) => f.some((p) => p.x < wm || p.x > S - wm || p.y < wm || p.y > S - wm));
  emitRuns(wallHits, 'wall', 'Field wall', keepOuts.length, true);

  out.sort((a, b) => a.issue.t0S - b.issue.t0S || a.order - b.order);
  return out.map((o) => o.issue);
}

/** Merged colliding stretches of a path (waypoint t ranges) for highlighting, optionally for one alliance. */
export function collisionStretches(issues: CollisionIssue[], alliance?: AllianceColor | null): { tStart: number; tEnd: number; obstacleIds: string[]; messages: string[] }[] {
  const list = issues
    .filter((i) => !alliance || i.alliance === alliance)
    .slice()
    .sort((a, b) => a.tStart - b.tStart || a.tEnd - b.tEnd);
  const out: { tStart: number; tEnd: number; obstacleIds: string[]; messages: string[] }[] = [];
  for (const i of list) {
    const last = out[out.length - 1];
    if (last && i.tStart <= last.tEnd) {
      last.tEnd = Math.max(last.tEnd, i.tEnd);
      if (!last.obstacleIds.includes(i.obstacleId)) last.obstacleIds.push(i.obstacleId);
      last.messages.push(i.message);
    } else out.push({ tStart: i.tStart, tEnd: i.tEnd, obstacleIds: [i.obstacleId], messages: [i.message] });
  }
  return out;
}

/** Ids of keep-outs (and 'wall') that have at least one issue. */
export function collidingObstacleIds(issues: CollisionIssue[]): Set<string> {
  return new Set(issues.map((i) => i.obstacleId));
}
