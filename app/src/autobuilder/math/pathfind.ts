// Grid A* pathfinding around no-go areas with smoothing and Bezier fitting.  Pure and
// test-importable.  Java mirror: com.kinetic.auto.KineticPathfinder.
//
// Implementation choices (the Java mirror must do the same):
//  - Input poses are in the project frame; they are converted to pedro, routed, and the fitted waypoints converted
//    back with fromPedro(project.frame).
//  - Checks in order, before the grid is built: a non-finite coordinate or rotation -> error "The start or the goal is
//    not a number"; start and goal closer than MIN_PATH_LEN_IN -> error "The start and goal are too close together".
//    Any unexpected failure -> "Route around failed: <message>".
//  - Step 7: a direction shorter than EPS_LEN normalizes to (1, 0).
//  - Stale heap entries: an entry is skipped when its cell is closed or its g differs from the cell's best g.
//  - A single-cell route (start and goal in the same cell) becomes the polyline [cell, cell] before step 6.
//  - Step 8 samples the fitted pedro path; a sample's cell is (floor(x / GRID_IN), floor(y / GRID_IN)); outside the
//    grid counts as blocked.
import type { AllianceColor, KPath, KPoint, KPose, KProject, KWaypoint } from '@shared/protocol';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { activeKeepOuts, pointPolyDist, shapeToPedro } from './collision.ts';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { fromPedro, toPedro } from './frames.ts';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { EPS_LEN, MIN_PATH_LEN_IN, samplePath } from './trajectory.ts';

export const GRID_IN = 2.0;
export const PATHFIND_CLEAR_IN = 1.0;
export const NEAREST_FREE_CELLS = 12;
export const SQRT2 = 1.4142135623730951;
export const FIT_FRACTION = 0.3;
export const FIT_FRACTION_TIGHT = 0.1;

export const PATHFIND_ERRORS = {
  start: 'No free space near the start',
  goal: 'No free space near the goal',
  none: 'No route around the no-go areas',
  close: 'The start and goal are too close together',
  nan: 'The start or the goal is not a number',
} as const;
export const PATHFIND_TIGHT_WARNING = 'The route is tight; check it on the field';

export interface PathfindInput {
  start: KPose;
  goal: KPose;
  project: KProject;
  alliance: AllianceColor;
  /** Include autoOnly keep-outs. */
  autoPeriod: boolean;
}

export interface PathfindResult {
  /** Fitted waypoints (project frame), first = start, last = goal; empty on error. */
  waypoints: KWaypoint[];
  warning: string | null;
  error: string | null;
}

/** The inflated occupancy grid (exported for drawing a debug overlay and for tests). */
export interface OccupancyGrid {
  cols: number;
  rows: number;
  cellIn: number;
  /** blocked[j * cols + i] (pedro coordinates, cell (i, j) center ((i + 0.5)·cellIn, (j + 0.5)·cellIn)). */
  blocked: Uint8Array;
  inflateIn: number;
}

/** Inflation radius Rinf (step 1). */
export function inflationRadius(project: KProject): number {
  const r = project.robot;
  const hl = r.lengthIn / 2 + r.bumperIn;
  const hw = r.widthIn / 2 + r.bumperIn;
  const ax = hl + Math.abs(r.trackingOffset.xIn);
  const ay = hw + Math.abs(r.trackingOffset.yIn);
  return Math.sqrt(ax * ax + ay * ay) + PATHFIND_CLEAR_IN;
}

export function buildGrid(project: KProject, alliance: AllianceColor, autoPeriod: boolean): OccupancyGrid {
  const S = project.fieldSizeIn;
  const wm = project.wallMarginIn;
  const Rinf = inflationRadius(project);
  const n = Math.ceil(S / GRID_IN - 1e-9);
  const blocked = new Uint8Array(n * n);
  const kos = activeKeepOuts(project, alliance, autoPeriod).map((k) => ({ k, ...shapeToPedro(k.shape, project.frame, S) }));
  const lo = Rinf + wm;
  const hi = S - Rinf - wm;
  for (let j = 0; j < n; j++) {
    const y = (j + 0.5) * GRID_IN;
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * GRID_IN;
      let b = x < lo || x > hi || y < lo || y > hi;
      if (!b) {
        const p = { x, y };
        for (const ko of kos) {
          let d: number;
          if (ko.poly) d = pointPolyDist(p, ko.poly);
          else {
            const dx = x - ko.center!.x;
            const dy = y - ko.center!.y;
            d = Math.max(0, Math.sqrt(dx * dx + dy * dy) - ko.r);
          }
          if (d < Rinf + ko.k.marginIn) {
            b = true;
            break;
          }
        }
      }
      if (b) blocked[j * n + i] = 1;
    }
  }
  return { cols: n, rows: n, cellIn: GRID_IN, blocked, inflateIn: Rinf };
}

/** True when the pedro point lies in a free cell (outside the grid = blocked). */
export function isFreeAt(g: OccupancyGrid, x: number, y: number): boolean {
  const i = Math.floor(x / g.cellIn);
  const j = Math.floor(y / g.cellIn);
  if (i < 0 || j < 0 || i >= g.cols || j >= g.rows) return false;
  return g.blocked[j * g.cols + i] === 0;
}

const center = (g: OccupancyGrid, c: number): KPoint => ({ x: ((c % g.cols) + 0.5) * g.cellIn, y: (Math.floor(c / g.cols) + 0.5) * g.cellIn });

/** Step 3: the cell for a point, moved to the nearest free cell when blocked (-1 when none). */
export function nearestFreeCell(g: OccupancyGrid, x: number, y: number): number {
  const ci = Math.min(Math.max(Math.floor(x / g.cellIn), 0), g.cols - 1);
  const cj = Math.min(Math.max(Math.floor(y / g.cellIn), 0), g.rows - 1);
  if (!g.blocked[cj * g.cols + ci]) return cj * g.cols + ci;
  let best = -1;
  let bestD = Infinity;
  for (let j = cj - NEAREST_FREE_CELLS; j <= cj + NEAREST_FREE_CELLS; j++) {
    if (j < 0 || j >= g.rows) continue;
    for (let i = ci - NEAREST_FREE_CELLS; i <= ci + NEAREST_FREE_CELLS; i++) {
      if (i < 0 || i >= g.cols || g.blocked[j * g.cols + i]) continue;
      const dx = (i + 0.5) * g.cellIn - x;
      const dy = (j + 0.5) * g.cellIn - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < bestD) {
        bestD = d;
        best = j * g.cols + i;
      }
    }
  }
  return best;
}

// ---- binary heap ordered by (f, h, seq)

interface HeapEntry {
  f: number;
  h: number;
  seq: number;
  cell: number;
  g: number;
}
const less = (a: HeapEntry, b: HeapEntry) => (a.f !== b.f ? a.f < b.f : a.h !== b.h ? a.h < b.h : a.seq < b.seq);

class Heap {
  items: HeapEntry[] = [];
  push(e: HeapEntry): void {
    const a = this.items;
    a.push(e);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!less(a[i], a[p])) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop(): HeapEntry | undefined {
    const a = this.items;
    if (!a.length) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && less(a[l], a[m])) m = l;
        if (r < a.length && less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}

const NEIGHBORS: [number, number][] = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

/** Step 4: A* from cell to cell; the cell indices of the route, or null. */
export function astar(g: OccupancyGrid, startCell: number, goalCell: number): number[] | null {
  const cols = g.cols;
  const total = g.cols * g.rows;
  const gi = goalCell % cols;
  const gj = Math.floor(goalCell / cols);
  const best = new Float64Array(total).fill(Infinity);
  const parent = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const heur = (c: number) => {
    const dx = Math.abs((c % cols) - gi);
    const dy = Math.abs(Math.floor(c / cols) - gj);
    return GRID_IN * (Math.max(dx, dy) + (SQRT2 - 1) * Math.min(dx, dy));
  };
  const heap = new Heap();
  let seq = 0;
  best[startCell] = 0;
  const h0 = heur(startCell);
  heap.push({ f: 0 + h0, h: h0, seq: seq++, cell: startCell, g: 0 });
  let found = false;
  for (let e = heap.pop(); e; e = heap.pop()) {
    if (closed[e.cell] || e.g !== best[e.cell]) continue;
    closed[e.cell] = 1;
    if (e.cell === goalCell) {
      found = true;
      break;
    }
    const ci = e.cell % cols;
    const cj = Math.floor(e.cell / cols);
    for (const [dx, dy] of NEIGHBORS) {
      const ni = ci + dx;
      const nj = cj + dy;
      if (ni < 0 || nj < 0 || ni >= cols || nj >= g.rows) continue;
      const nc = nj * cols + ni;
      if (g.blocked[nc] || closed[nc]) continue;
      const diag = dx !== 0 && dy !== 0;
      if (diag && (g.blocked[cj * cols + ni] || g.blocked[nj * cols + ci])) continue;
      const gNew = e.g + (diag ? GRID_IN * SQRT2 : GRID_IN);
      if (gNew < best[nc] - 1e-9) {
        best[nc] = gNew;
        parent[nc] = e.cell;
        const h = heur(nc);
        heap.push({ f: gNew + h, h, seq: seq++, cell: nc, g: gNew });
      }
    }
  }
  if (!found) return null;
  const route: number[] = [];
  for (let c = goalCell; c !== -1; c = parent[c]) route.push(c);
  route.reverse();
  return route;
}

/** Line of sight between two pedro points through free cells (step 5). */
export function lineOfSight(g: OccupancyGrid, a: KPoint, b: KPoint): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const n = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dy * dy) / (GRID_IN / 4)));
  for (let m = 0; m <= n; m++) {
    if (!isFreeAt(g, a.x + (dx * m) / n, a.y + (dy * m) / n)) return false;
  }
  return true;
}

/** Step 5: string pulling. */
export function smoothPolyline(g: OccupancyGrid, pts: KPoint[]): KPoint[] {
  const last = pts.length - 1;
  const out = [pts[0]];
  let i = 0;
  while (i < last) {
    let next = i + 1;
    for (let j = last; j >= i + 1; j--) {
      if (lineOfSight(g, pts[i], pts[j])) {
        next = j;
        break;
      }
    }
    out.push(pts[next]);
    i = next;
  }
  return out;
}

/** Step 7: Bezier waypoints through the anchors q (pedro). */
export function fitBezier(q: KPoint[], fraction: number): KWaypoint[] {
  const m = q.length - 1;
  const dist = (a: KPoint, b: KPoint) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    return Math.sqrt(dx * dx + dy * dy);
  };
  const out: KWaypoint[] = [];
  for (let k = 0; k <= m; k++) {
    let dx: number;
    let dy: number;
    if (k === 0) {
      dx = q[1].x - q[0].x;
      dy = q[1].y - q[0].y;
    } else if (k === m) {
      dx = q[m].x - q[m - 1].x;
      dy = q[m].y - q[m - 1].y;
    } else {
      dx = q[k + 1].x - q[k - 1].x;
      dy = q[k + 1].y - q[k - 1].y;
    }
    const l = Math.sqrt(dx * dx + dy * dy);
    if (l < EPS_LEN) {
      dx = 1;
      dy = 0;
    } else {
      dx = dx / l;
      dy = dy / l;
    }
    let next: KPoint | null = null;
    let prev: KPoint | null = null;
    if (k < m) {
      const len = dist(q[k], q[k + 1]);
      next = { x: q[k].x + dx * fraction * len, y: q[k].y + dy * fraction * len };
    }
    if (k > 0) {
      const len = dist(q[k - 1], q[k]);
      prev = { x: q[k].x - dx * fraction * len, y: q[k].y - dy * fraction * len };
    }
    out.push({ anchor: { x: q[k].x, y: q[k].y }, prevControl: prev, nextControl: next });
  }
  return out;
}

function pedroPath(waypoints: KWaypoint[]): KPath {
  return {
    version: 1,
    name: 'Pathfind',
    frame: 'pedro',
    waypoints,
    rotationTargets: [],
    eventMarkers: [],
    constraintZones: [],
    pointTowardsZones: [],
    globalConstraints: { maxVelIn: 1, maxAccIn: 1, maxDecIn: null, maxAngVelDeg: 1, maxAngAccDeg: 1, maxCentripetalIn: null, unlimited: false },
    useDefaultConstraints: true,
    idealStartingState: { velocityIn: 0, rotationDeg: 0 },
    goalEndState: { velocityIn: 0, rotationDeg: 0 },
    reversed: false,
  };
}

/** Step 8: every interior sample of the fitted path lies in a free cell. */
function fitIsClear(g: OccupancyGrid, wps: KWaypoint[], skipStart: number, skipEnd: number): boolean {
  let sm;
  try {
    sm = samplePath(pedroPath(wps));
  } catch {
    return false;
  }
  const L = sm.lengthIn;
  for (const s of sm.samples) {
    if (s.distIn >= skipStart && s.distIn <= L - skipEnd && !isFreeAt(g, s.x, s.y)) return false;
  }
  return true;
}

/**
 * Steps 1-8 of the pathfinder (the result is in the project frame).  Never throws.  The steps: (1) inflation radius,
 * (2) occupancy grid, (3) start and goal cells, (4) A*, (5) string pulling, (6) the exact start and goal replace the
 * first and last points, (7) Bezier fit, and (8) clearance check with one tighter refit; pathFromResult is step 9.
 */
export function findPath(input: PathfindInput): PathfindResult {
  const fail = (error: string): PathfindResult => ({ waypoints: [], warning: null, error });
  try {
    const { project } = input;
    const nums = [input.start.x, input.start.y, input.start.rotationDeg, input.goal.x, input.goal.y, input.goal.rotationDeg];
    if (!nums.every((v) => Number.isFinite(v))) return fail(PATHFIND_ERRORS.nan);
    const S = project.fieldSizeIn;
    const f = project.frame;
    const start = toPedro(f, S, input.start.x, input.start.y);
    const goal = toPedro(f, S, input.goal.x, input.goal.y);
    {
      const dx = goal.x - start.x;
      const dy = goal.y - start.y;
      if (!(Math.sqrt(dx * dx + dy * dy) >= MIN_PATH_LEN_IN)) return fail(PATHFIND_ERRORS.close);
    }
    const g = buildGrid(project, input.alliance, input.autoPeriod);
    const sc = nearestFreeCell(g, start.x, start.y);
    if (sc < 0) return fail(PATHFIND_ERRORS.start);
    const gc = nearestFreeCell(g, goal.x, goal.y);
    if (gc < 0) return fail(PATHFIND_ERRORS.goal);
    const route = astar(g, sc, gc);
    if (!route) return fail(PATHFIND_ERRORS.none);
    let pts = route.map((c) => center(g, c));
    if (pts.length === 1) pts = [pts[0], pts[0]];
    const smooth = smoothPolyline(g, pts);
    const q0 = smooth[0];
    const qm = smooth[smooth.length - 1];
    const q = smooth.slice();
    const far = (a: KPoint, b: KPoint) => {
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      return Math.sqrt(dx * dx + dy * dy) > 1e-6;
    };
    if (far(q[0], start)) q[0] = { x: start.x, y: start.y };
    if (far(q[q.length - 1], goal)) q[q.length - 1] = { x: goal.x, y: goal.y };
    const d0x = start.x - q0.x;
    const d0y = start.y - q0.y;
    const dmx = goal.x - qm.x;
    const dmy = goal.y - qm.y;
    const skipStart = Math.sqrt(d0x * d0x + d0y * d0y) + GRID_IN;
    const skipEnd = Math.sqrt(dmx * dmx + dmy * dmy) + GRID_IN;
    let wps = fitBezier(q, FIT_FRACTION);
    let warning: string | null = null;
    if (!fitIsClear(g, wps, skipStart, skipEnd)) {
      wps = fitBezier(q, FIT_FRACTION_TIGHT);
      if (!fitIsClear(g, wps, skipStart, skipEnd)) warning = PATHFIND_TIGHT_WARNING;
    }
    const back = (p: KPoint | null): KPoint | null => (p ? fromPedro(f, S, p.x, p.y) : null);
    const waypoints = wps.map((w) => ({ anchor: back(w.anchor)!, prevControl: back(w.prevControl), nextControl: back(w.nextControl) }));
    return { waypoints, warning, error: null };
  } catch (e) {
    return fail(`Route around failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** A complete path from a pathfinding result (step 9, the final step: build the path). */
export function pathFromResult(name: string, result: PathfindResult, input: PathfindInput): KPath | null {
  if (result.error || result.waypoints.length < 2) return null;
  const c = input.project.defaultConstraints;
  return {
    version: 1,
    name,
    frame: input.project.frame,
    waypoints: result.waypoints,
    rotationTargets: [],
    eventMarkers: [],
    constraintZones: [],
    pointTowardsZones: [],
    globalConstraints: { ...c },
    useDefaultConstraints: true,
    idealStartingState: { velocityIn: 0, rotationDeg: input.start.rotationDeg },
    goalEndState: { velocityIn: 0, rotationDeg: input.goal.rotationDeg },
    reversed: false,
  };
}
