// The free numbers of one path, and the path they give.  What a rule fixes gets no number at all, so the search cannot
// touch it: a locked waypoint, a held stretch, a drawn direction, a turn angle.
import type { KPath, KPoint, KProject, KWaypoint } from '@shared/protocol';
import { DEG, isHolonomic, wrapDeg } from '../math/trajectory.ts';
import { round3 } from '../model.ts';
import type { Beside } from './beside.ts';
import { rollsAt } from './check.ts';
import { heldSegments, joinKind, travelAngle } from './held.ts';
import type { OptimizeOptions } from './types.ts';

/** One free number: where the search starts, how far a first step goes, and its limits. */
export interface Var {
  start: number;
  step: number;
  lo: number;
  hi: number;
  /** Of a path: the waypoint it changes, or for a rotation target its place (waypoint units). */
  at?: number;
}

/** How a pose moves (path frame). */
export interface Move {
  dx: number;
  dy: number;
  turnDeg: number;
}

export interface PathPlan {
  name: string;
  path: KPath;
  vars: Var[];
  /** The numbers of the straightened route: handles that point along the way to the neighbor waypoints. */
  straight: number[];
  /** The same with the free middle waypoints on the straight way between the fixed ones. */
  direct: number[];
  /**
   * The waypoints (path frame), those that may move and that `inside` allows averaged with their neighbors this many
   * times (Infinity = on the straight way between the fixed ones).
   */
  averaged(times: number, inside?: (j: number) => boolean): KPoint[];
  /** The numbers for middle waypoints at `at`, with handles without a jump in the bend from one curve to the next. */
  through(at: KPoint[], inside?: (j: number) => boolean): number[];
  /** The path for the numbers x (from index `at` on) with the moved waypoints; rounded like every edit. */
  build(x: ArrayLike<number>, at: number, moves?: ReadonlyMap<number, Move>): KPath;
}

/** A handle shorter than this has no clear direction once it is rounded, and hides a sharp bend (in). */
const MIN_HANDLE_IN = 1;
/** Rotation targets keep this distance from each other and from the ends (waypoint units). */
const TARGET_GAP = 0.02;
/** A rotation target this close to a point marker belongs to it. */
const MARKER_GAP = 0.05;

interface Side {
  /** Drawn direction (rad, of travel) and length. */
  drawn: number;
  /** The direction to start from: drawn, or in between at a smoothed corner. */
  angle: number;
  length: number;
  dirVar: number;
  lenVar: number;
}
interface Spot {
  anchorVar: number;
  prev: Side | null;
  next: Side | null;
}

const dist = (a: KPoint, b: KPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The free numbers of a path.  `smoothed` corners become smooth joins, unless they are cusps. */
export function planPath(name: string, path: KPath, project: KProject, options: OptimizeOptions, beside: Beside[] = [], smoothed: (j: number) => boolean = () => false): PathPlan {
  const w = path.waypoints;
  const n = w.length;
  const vars: Var[] = [];
  let place = 0;
  const free = (start: number, step: number, lo: number, hi: number) => vars.push({ start: clamp(start, lo, hi), step, lo, hi, at: place }) - 1;
  const holonomic = isHolonomic(path, project);
  const held = heldSegments(path, options.heldStretches, beside).map((h) => h !== null);
  const chord = (i: number) => dist(w[i].anchor, w[i + 1].anchor);

  const spots = w.map((p, j): Spot => {
    place = j;
    const spot: Spot = { anchorVar: -1, prev: null, next: null };
    if (p.locked) return spot;
    const inner = j > 0 && j < n - 1;
    const heldPrev = j > 0 && held[j - 1];
    const heldNext = j < n - 1 && held[j];
    if (options.waypoints && inner && !p.linkedName && !heldPrev && !heldNext) {
      const step = clamp(0.12 * (chord(j - 1) + chord(j)), 1, 8);
      spot.anchorVar = free(0, step, -72, 72);
      free(0, step, -72, 72);
    }
    if (!options.curves) return spot;

    const side = (which: 'prev' | 'next'): Side => {
      const c = which === 'prev' ? p.prevControl : p.nextControl;
      const seg = chord(which === 'prev' ? j - 1 : j);
      const drawn = c ? dist(c, p.anchor) : 0;
      const lo = Math.min(MIN_HANDLE_IN, Math.max(0.05, seg / 6));
      const hi = Math.max(drawn, 1.5 * seg, 6);
      const angle = travelAngle(path, j, which);
      return { drawn: angle, angle, length: drawn, dirVar: -1, lenVar: free(drawn, clamp(0.15 * seg, 0.5, 10), lo, hi) };
    };
    if (j > 0 && !heldPrev) spot.prev = side('prev');
    if (j < n - 1 && !heldNext) spot.next = side('next');
    const turn = () => free(0, 0.3, -Math.PI, Math.PI);
    if (!inner) {
      // a robot without strafing faces the way it drives, and a rolling one cannot change direction at once
      const s = spot.prev ?? spot.next;
      if (s && holonomic && !rollsAt(path, j === 0 ? 'start' : 'end')) s.dirVar = turn();
    } else if (spot.prev && spot.next) {
      const kind = joinKind(path, j);
      if (kind === 'smooth') spot.prev.dirVar = spot.next.dirVar = turn();
      else if (kind === 'corner' && smoothed(j)) {
        const a = spot.prev.angle;
        const b = spot.next.angle;
        spot.prev.angle = spot.next.angle = Math.atan2(Math.sin(a) + Math.sin(b), Math.cos(a) + Math.cos(b));
        spot.prev.dirVar = spot.next.dirVar = turn();
      } else {
        spot.prev.dirVar = turn();
        spot.next.dirVar = turn();
      }
    }
    return spot;
  });

  const targets = holonomic && options.turnTiming ? freeTargets(path, held) : [];
  for (const t of targets) {
    if (!t.free) continue;
    place = path.rotationTargets[t.index].t;
    t.at = free(place, 0.15, t.lo, t.hi);
  }

  const build = (x: ArrayLike<number>, at: number, moves?: ReadonlyMap<number, Move>): KPath => {
    const waypoints = w.map((p, j): KWaypoint => {
      const s = spots[j];
      const m = moves?.get(j);
      const dx = (m?.dx ?? 0) + (s.anchorVar >= 0 ? x[at + s.anchorVar] : 0);
      const dy = (m?.dy ?? 0) + (s.anchorVar >= 0 ? x[at + s.anchorVar + 1] : 0);
      // the direction of travel is the heading of a robot that cannot strafe
      const spin = !holonomic && m ? m.turnDeg * DEG : 0;
      const moved = dx !== 0 || dy !== 0;
      if (!moved && !spin && !s.prev && !s.next) return p;
      const anchor = moved ? { x: round3(p.anchor.x + dx), y: round3(p.anchor.y + dy) } : p.anchor;
      const handle = (c: KPoint | null, h: Side | null, sign: 1 | -1): KPoint | null => {
        if (h) {
          const a = h.angle + spin + (h.dirVar >= 0 ? x[at + h.dirVar] : 0);
          const l = sign * x[at + h.lenVar];
          // an unchanged handle stays as it is: rounding it anew could make a tight join a little tighter
          if (!moved && a === h.drawn && x[at + h.lenVar] === vars[h.lenVar].start) return c;
          return { x: round3(anchor.x + l * Math.cos(a)), y: round3(anchor.y + l * Math.sin(a)) };
        }
        if (!c || (!moved && !spin)) return c;
        const hx = c.x - p.anchor.x;
        const hy = c.y - p.anchor.y;
        return {
          x: round3(anchor.x + hx * Math.cos(spin) - hy * Math.sin(spin)),
          y: round3(anchor.y + hx * Math.sin(spin) + hy * Math.cos(spin)),
        };
      };
      return { ...p, anchor, prevControl: handle(p.prevControl, s.prev, -1), nextControl: handle(p.nextControl, s.next, 1) };
    });
    const out: KPath = { ...path, waypoints };
    const turned = (s: KPath['goalEndState'], j: number) => {
      const d = moves?.get(j)?.turnDeg ?? 0;
      return d ? { ...s, rotationDeg: round3(wrapDeg(s.rotationDeg + d)) } : s;
    };
    out.idealStartingState = turned(path.idealStartingState, 0);
    out.goalEndState = turned(path.goalEndState, n - 1);
    if (targets.some((t) => t.free)) {
      const ts = targets.map((t) => (t.free ? x[at + t.at] : path.rotationTargets[t.index].t));
      // in order, with their gaps: from the back for the room each one has, then from the front
      const room = ts.slice();
      for (let i = targets.length - 1, max = Infinity; i >= 0; i--) {
        room[i] = targets[i].free ? Math.min(targets[i].hi, max) : ts[i];
        max = room[i] - targets[i].gap;
      }
      for (let i = 0, min = -Infinity; i < targets.length; i++) {
        if (targets[i].free) ts[i] = round3(Math.min(room[i], Math.max(ts[i], targets[i].lo, min)));
        min = ts[i] + (targets[i + 1]?.gap ?? 0);
      }
      const rotationTargets = path.rotationTargets.slice();
      targets.forEach((t, i) => {
        if (t.free) rotationTargets[t.index] = { ...rotationTargets[t.index], t: ts[i] };
      });
      out.rotationTargets = rotationTargets;
    }
    return out;
  };
  /** The numbers for middle waypoints at `at`, with handles that point along the way to the neighbors. */
  const along = (at: KPoint[]): number[] => {
    const x = vars.map((v) => v.start);
    const set = (i: number, v: number) => (x[i] = clamp(v, vars[i].lo, vars[i].hi));
    spots.forEach((s, j) => {
      const a = at[Math.max(0, j - 1)];
      const b = at[Math.min(n - 1, j + 1)];
      if (s.anchorVar >= 0) {
        set(s.anchorVar, at[j].x - w[j].anchor.x);
        set(s.anchorVar + 1, at[j].y - w[j].anchor.y);
      }
      for (const h of [s.prev, s.next]) {
        if (!h) continue;
        set(h.lenVar, dist(at[j], h === s.prev ? a : b) / 3);
        if (h.dirVar >= 0) set(h.dirVar, wrapDeg((Math.atan2(b.y - a.y, b.x - a.x) - h.angle) / DEG) * DEG);
      }
    });
    return x;
  };
  const anchors = w.map((p) => p.anchor);
  const line = anchors.map((p, j) => {
    let a = j;
    let b = j;
    while (spots[a].anchorVar >= 0) a--;
    while (spots[b].anchorVar >= 0) b++;
    const f = a === b ? 0 : (j - a) / (b - a);
    return f ? { x: anchors[a].x + f * (anchors[b].x - anchors[a].x), y: anchors[a].y + f * (anchors[b].y - anchors[a].y) } : p;
  });
  const straight = along(anchors);
  const direct = spots.some((s) => s.anchorVar >= 0) ? along(line) : straight;
  const averaged = (times: number, inside: (j: number) => boolean = () => true): KPoint[] => {
    const free = (j: number) => spots[j].anchorVar >= 0 && inside(j);
    let at = anchors.map((p, j) => (times === Infinity && free(j) ? line[j] : p));
    for (let k = 0; k < Math.min(times, 1000) && times !== Infinity; k++) {
      at = at.map((p, j) => (free(j) ? { x: (at[j - 1].x + 2 * p.x + at[j + 1].x) / 4, y: (at[j - 1].y + 2 * p.y + at[j + 1].y) / 4 } : p));
    }
    return at;
  };
  const through = (to: KPoint[], inside: (j: number) => boolean = () => true): number[] => {
    const at = to.map((p, j) => (spots[j].anchorVar >= 0 && inside(j) ? p : anchors[j]));
    const fixed = spots.map((s, j) => {
      const h = s.prev ?? s.next;
      if (inside(j) && h && h.dirVar >= 0) return null;
      const a = h?.drawn ?? travelAngle(path, j, j ? 'prev' : 'next');
      return { x: Math.cos(a), y: Math.sin(a) };
    });
    const x = vars.map((v) => v.start);
    const set = (i: number, v: number) => (x[i] = clamp(v, vars[i].lo, vars[i].hi));
    splineTangents(at, fixed).forEach((d, j) => {
      const s = spots[j];
      if (!inside(j)) return;
      if (s.anchorVar >= 0) {
        set(s.anchorVar, at[j].x - anchors[j].x);
        set(s.anchorVar + 1, at[j].y - anchors[j].y);
      }
      for (const h of [s.prev, s.next]) {
        if (!h) continue;
        set(h.lenVar, (Math.hypot(d.x, d.y) * dist(at[j], at[h === s.prev ? j - 1 : j + 1])) / 3);
        if (h.dirVar >= 0) set(h.dirVar, wrapDeg((Math.atan2(d.y, d.x) - h.angle) / DEG) * DEG);
      }
    });
    return x;
  };
  return { name, path, vars, straight, direct, averaged, through, build };
}

/** The derivative (per in of chord) at each point of the cubic spline through `at`; `fixed` ones are given. */
function splineTangents(at: KPoint[], fixed: (KPoint | null)[]): KPoint[] {
  const last = at.length - 1;
  const h = at.slice(1).map((p, i) => Math.max(1e-6, dist(p, at[i])));
  const slope = (i: number, k: 'x' | 'y') => (at[i + 1][k] - at[i][k]) / h[i];
  const solve = (k: 'x' | 'y'): number[] => {
    // each row: before, own, after, right side; solved from the front, then back
    const rows = at.map((_, j): [number, number, number, number] => {
      const f = fixed[j];
      if (f) return [0, 1, 0, f[k]];
      if (j === 0) return [0, 2, 1, 3 * slope(0, k)];
      if (j === last) return [1, 2, 0, 3 * slope(last - 1, k)];
      return [h[j], 2 * (h[j - 1] + h[j]), h[j - 1], 3 * (h[j] * slope(j - 1, k) + h[j - 1] * slope(j, k))];
    });
    for (let j = 1; j <= last; j++) {
      const f = rows[j][0] / rows[j - 1][1];
      rows[j][1] -= f * rows[j - 1][2];
      rows[j][3] -= f * rows[j - 1][3];
    }
    const out = new Array<number>(at.length).fill(0);
    for (let j = last; j >= 0; j--) out[j] = (rows[j][3] - (j < last ? rows[j][2] * out[j + 1] : 0)) / rows[j][1];
    return out;
  };
  const x = solve('x');
  const y = solve('y');
  return x.map((v, j) => ({ x: v, y: y[j] }));
}

interface Target {
  index: number;
  free: boolean;
  lo: number;
  hi: number;
  /** Smallest distance to the target before it. */
  gap: number;
  at: number;
}

/** The rotation targets in order, and how far each may move. */
function freeTargets(path: KPath, held: boolean[]): Target[] {
  const n = path.waypoints.length;
  const sorted = path.rotationTargets.map((r, index) => ({ t: r.t, index })).sort((a, b) => a.t - b.t || a.index - b.index);
  const out = sorted.map(({ t, index }, i): Target => {
    const gap = i ? Math.min(TARGET_GAP, t - sorted[i - 1].t) : TARGET_GAP;
    const inHeld = held.some((h, s) => h && t >= s - 1e-9 && t <= s + 1 + 1e-9);
    const byMarker = path.eventMarkers.some((m) => typeof m.endT !== 'number' && Math.abs(m.t - t) <= MARKER_GAP + 1e-9);
    // as far as the free segments around it reach
    let a = Math.min(Math.floor(t), n - 2);
    let b = a;
    while (a > 0 && !held[a - 1]) a--;
    while (b < n - 2 && !held[b + 1]) b++;
    const lo = a + TARGET_GAP;
    const hi = b + 1 - TARGET_GAP;
    return { index, free: !inHeld && !byMarker && t > lo && t < hi, lo, hi, gap, at: -1 };
  });
  // a target between two fixed ones without room for the gaps stays
  out.forEach((t, i) => {
    if (t.free && t.gap <= 0) t.free = false;
    if (t.free && out[i + 1] && !out[i + 1].free && out[i + 1].gap <= 0) t.free = false;
  });
  return out;
}
