// The Kinetic mark ("Settled Step"): a control loop's step response.  A start dot, a rise, one overshoot, and the
// settle onto a flat target line, drawn in a 256 unit box.  Pure geometry and the loader's motion, with no DOM, so the
// app (KineticMark.tsx), the icon script (scripts/make-icon.mjs), and the tests (tests/brand/) share one source.
//
//   MARK_PATH       the trace, ONE constant (swap it here and every copy follows: app, icon, CSS loader, docs)
//   MARK_DOT        the start dot
//   markJoins()     the two round joins where the trace leaves the dot, so the trace's edges meet the dot in a smooth
//                   curve instead of a sharp notch (a filled path drawn with the trace and the dot)
//   curvePath(h)    the family of traces the loader moves through: h is the overshoot above the target line; the logo
//                   is h = LOGO_H, and every visible bend keeps a radius of about 40 units at every h
//   loaderStep()    the loader's motion: the overshoot swings undamped while waiting, then damping MARK_LOADER.zeta
//   loaderFrame()   settles it exactly onto the logo; reduced motion skips all of it

export type Pt = readonly [number, number];
export type Cubic = readonly [Pt, Pt, Pt, Pt];

/** The mark's box (viewBox 0 0 256 256). */
export const MARK_BOX = 256;
/** A viewBox cropped to the mark with 2 units to spare (x 16..249, y 49..211), for inline uses sized by width. */
export const MARK_TIGHT_VIEWBOX = '14 47 237 166';
/** The logo's outer edges in the 256 box: the dot's left edge, the end cap, the peak's top, and the dot's bottom. */
export const MARK_BOUNDS = { x0: 16, x1: 249, y0: 49, y1: 211 } as const;
/**
 * The square viewBox, shifted so the logo's outer edges are equally far from the box on the left and right, and on the
 * top and bottom (the drawing's own center is at 132.5, 130, not 128, 128).
 */
export const MARK_CENTER_SHIFT = {
  x: (MARK_BOUNDS.x0 + MARK_BOUNDS.x1) / 2 - MARK_BOX / 2,
  y: (MARK_BOUNDS.y0 + MARK_BOUNDS.y1) / 2 - MARK_BOX / 2,
} as const;
export const MARK_SQUARE_VIEWBOX = `${MARK_CENTER_SHIFT.x} ${MARK_CENTER_SHIFT.y} ${MARK_BOX} ${MARK_BOX}`;
/** The trace.  Stroke MARK_STROKE wide with round caps and joins. */
export const MARK_PATH = 'M 44 183 C 68 183 74.3 64 134 64 C 163.5 64 171.5 93 201 93 H 234';
export const MARK_STROKE = 30;
/** The start dot. */
export const MARK_DOT = { cx: 44, cy: 183, r: 28 } as const;
/**
 * Radii of the round joins between the trace and the dot: under the rise (its lower edge, where the trace leaves the
 * dot almost along the dot's outline, so a small join still shows a kink) and over it (a tight inside corner).
 */
export const MARK_JOIN_RADII = { under: 40, over: 12 } as const;

// ------------------------------------------------------------------------------------------------ path parsing

/** The trace as cubic segments (absolute M, C, L, H, and V only; a line becomes a straight cubic). */
export function parsePath(d: string): Cubic[] {
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  const out: Cubic[] = [];
  let i = 0;
  let cur: Pt = [0, 0];
  const num = () => {
    const v = Number(tokens[i++]);
    if (!Number.isFinite(v)) throw new Error(`mark path: number expected in "${d}"`);
    return v;
  };
  const line = (to: Pt) => {
    out.push([cur, [cur[0] + (to[0] - cur[0]) / 3, cur[1] + (to[1] - cur[1]) / 3], [cur[0] + (2 * (to[0] - cur[0])) / 3, cur[1] + (2 * (to[1] - cur[1])) / 3], to]);
    cur = to;
  };
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M') cur = [num(), num()];
    else if (cmd === 'C') {
      const c: Cubic = [cur, [num(), num()], [num(), num()], [num(), num()]];
      out.push(c);
      cur = c[3];
    } else if (cmd === 'L') line([num(), num()]);
    else if (cmd === 'H') line([num(), cur[1]]);
    else if (cmd === 'V') line([cur[0], num()]);
    else throw new Error(`mark path: unsupported command "${cmd}" (absolute M, C, L, H, V only)`);
  }
  return out;
}

export function bezPoint(c: Cubic, t: number): Pt {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const e = 3 * u * t * t;
  const f = t * t * t;
  return [a * c[0][0] + b * c[1][0] + e * c[2][0] + f * c[3][0], a * c[0][1] + b * c[1][1] + e * c[2][1] + f * c[3][1]];
}

export function bezDeriv(c: Cubic, t: number): Pt {
  const u = 1 - t;
  const k = (i: 0 | 1) => 3 * u * u * (c[1][i] - c[0][i]) + 6 * u * t * (c[2][i] - c[1][i]) + 3 * t * t * (c[3][i] - c[2][i]);
  return [k(0), k(1)];
}

function bezDeriv2(c: Cubic, t: number): Pt {
  const u = 1 - t;
  const k = (i: 0 | 1) => 6 * u * (c[2][i] - 2 * c[1][i] + c[0][i]) + 6 * t * (c[3][i] - 2 * c[2][i] + c[1][i]);
  return [k(0), k(1)];
}

/** Radius of curvature at t (Infinity on a straight piece). */
export function bendRadius(c: Cubic, t: number): number {
  const [dx, dy] = bezDeriv(c, t);
  const [ex, ey] = bezDeriv2(c, t);
  const cross = Math.abs(dx * ey - dy * ex);
  return cross < 1e-9 ? Infinity : Math.pow(dx * dx + dy * dy, 1.5) / cross;
}

/** The trace as a polyline, `per` points per segment (for distance fields and lengths). */
export function flatten(cubics: readonly Cubic[], per = 64): Pt[] {
  const pts: Pt[] = [];
  cubics.forEach((c, k) => {
    for (let i = k === 0 ? 0 : 1; i <= per; i++) pts.push(bezPoint(c, i / per));
  });
  return pts;
}

/**
 * The tightest bend of the trace where it shows: outside the dot (a point of the trace within MARK_DOT.r - half the
 * stroke of the dot's center is covered by the dot whole).
 */
export function minVisibleBend(d: string): number {
  const cover = MARK_DOT.r - MARK_STROKE / 2;
  let min = Infinity;
  for (const c of parsePath(d)) {
    for (let i = 0; i <= 400; i++) {
      const t = i / 400;
      const [x, y] = bezPoint(c, t);
      if (Math.hypot(x - MARK_DOT.cx, y - MARK_DOT.cy) <= cover) continue;
      min = Math.min(min, bendRadius(c, t));
    }
  }
  return min;
}

// ------------------------------------------------------------------------------------------------ round joins

const fmt = (n: number, digits = 1) => String(+n.toFixed(digits));

export interface MarkJoin {
  /** Center of the join's arc (outside the mark). */
  center: Pt;
  /** Where the arc touches the dot, and where it touches the trace's edge. */
  onDot: Pt;
  onTrace: Pt;
  /** The trace's center line point under onTrace, and its parameter on the first segment. */
  foot: Pt;
  t: number;
  radius: number;
}

export interface MarkJoins {
  /** Both joins as one filled path (draw it with the trace and the dot, same color). */
  d: string;
  joins: MarkJoin[];
  /** The fraction of the trace's length past which both joins are in place (a drawing trace shows them from here). */
  at: number;
}

/**
 * The round joins between the trace and the dot.  The trace is 30 wide and the dot 56, so where an edge of the trace
 * leaves the dot the two outlines cross at an angle: a sharp notch, most visible under the rise (and sharper the
 * steeper the rise).  Each join is a circle touching both outlines (MARK_JOIN_RADII); the filled path is the sliver
 * between that arc, the dot, and the trace, closed through the inside of the mark.
 */
export function markJoins(trace: string = MARK_PATH, radii: { under: number; over: number } = MARK_JOIN_RADII): MarkJoins {
  const cubics = parsePath(trace);
  const first = cubics[0];
  const w = MARK_STROKE / 2;
  const C: Pt = [MARK_DOT.cx, MARK_DOT.cy];
  const joins: MarkJoin[] = [];
  for (const side of [1, -1]) {
    const radius = side === 1 ? radii.under : radii.over;
    const reach = MARK_DOT.r + radius;
    // g(t): how far the circle of `radius` resting on this edge of the trace at t is from touching the dot.
    const at = (t: number) => {
      const P = bezPoint(first, t);
      const [dx, dy] = bezDeriv(first, t);
      const l = Math.hypot(dx, dy) || 1;
      const n: Pt = [(side * -dy) / l, (side * dx) / l];
      const F: Pt = [P[0] + (w + radius) * n[0], P[1] + (w + radius) * n[1]];
      return { P, n, F, g: Math.hypot(F[0] - C[0], F[1] - C[1]) - reach };
    };
    let lo = 0;
    let hi = -1;
    for (let i = 1; i <= 400; i++) {
      if (at(i / 400).g >= 0) {
        hi = i / 400;
        lo = (i - 1) / 400;
        break;
      }
    }
    if (hi < 0) continue;
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if (at(mid).g >= 0) hi = mid;
      else lo = mid;
    }
    const { P, n, F } = at(hi);
    const dc = Math.hypot(F[0] - C[0], F[1] - C[1]);
    joins.push({
      center: F,
      onDot: [C[0] + ((F[0] - C[0]) * MARK_DOT.r) / dc, C[1] + ((F[1] - C[1]) * MARK_DOT.r) / dc],
      onTrace: [P[0] + w * n[0], P[1] + w * n[1]],
      foot: P,
      t: hi,
      radius,
    });
  }
  const d = joins
    .map((j) => {
      const a: Pt = [j.onDot[0] - j.center[0], j.onDot[1] - j.center[1]];
      const b: Pt = [j.onTrace[0] - j.center[0], j.onTrace[1] - j.center[1]];
      const sweep = a[0] * b[1] - a[1] * b[0] > 0 ? 1 : 0;
      const p = (q: Pt) => `${fmt(q[0], 2)} ${fmt(q[1], 2)}`;
      return `M ${p(j.onDot)} A ${j.radius} ${j.radius} 0 0 ${sweep} ${p(j.onTrace)} L ${p(j.foot)} L ${p(C)} Z`;
    })
    .join(' ');
  // Length along the trace to the farther foot, as a fraction of the whole.
  const pts = flatten(cubics, 128);
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const tMax = Math.max(0, ...joins.map((j) => j.t));
  const firstPts = flatten([first], 256);
  let upto = 0;
  for (let i = 1; i < firstPts.length && (i - 1) / 256 < tMax; i++) upto += Math.hypot(firstPts[i][0] - firstPts[i - 1][0], firstPts[i][1] - firstPts[i - 1][1]);
  return { d, joins, at: total > 0 ? (upto + w) / total : 0 };
}

/** The logo's joins (computed once). */
export const MARK_JOINS_PATH = markJoins(MARK_PATH).d;

// ------------------------------------------------------------------------------------------------ the curve family

/** The logo's overshoot (units above the target line), and the range the loader swings through. */
export const LOGO_H = 29;
export const H_MIN = 4;
export const H_MAX = 66;
const PEAK_X = 134;
const TARGET_Y = 93;
const START_Y = 183;
/** Sets the bend radius under the peak and at the settle (about 40 units with a stroke of 30). */
const BEND = 45;

/**
 * One trace of the family: start dot, rise, overshoot peak at x 134, settle, flat target line at y 93.  `h` is the
 * overshoot above the target, clamped to [H_MIN, H_MAX].  The peak's two halves share their tangent and curvature
 * scale, so every bend stays round.  curvePath(LOGO_H) is MARK_PATH exactly (1 decimal).
 */
export function curvePath(h: number): string {
  const hh = Math.max(H_MIN, Math.min(H_MAX, h));
  const py = TARGET_Y - hh;
  const b = Math.sqrt((BEND * (START_Y - py)) / 1.5);
  const c = b * Math.sqrt((TARGET_Y - py) / (START_Y - py));
  const d = Math.sqrt((BEND * (TARGET_Y - py)) / 1.5);
  const sx = PEAK_X + c + d + 8;
  return `M 44 ${START_Y} C 68 ${START_Y} ${fmt(PEAK_X - b)} ${fmt(py)} ${PEAK_X} ${fmt(py)} C ${fmt(PEAK_X + c)} ${fmt(py)} ${fmt(sx - d)} ${TARGET_Y} ${fmt(sx)} ${TARGET_Y} H 234`;
}

// ------------------------------------------------------------------------------------------------ the loader's motion

/**
 * The approved connecting animation: a 1.1 s draw-in from the dot, the overshoot swinging undamped around the logo's
 * height (amplitude 25, period 1.5 s) while the work runs, then damping 0.32 once it is done, which settles the
 * trace onto the logo (snapped once the error is below 0.15 units and its rate below 0.6 units/s, as in the approved
 * reference), where it holds still.
 */
export const MARK_LOADER = { amp: 25, periodS: 1.5, drawS: 1.1, zeta: 0.32, settleE: 0.15, settleV: 0.6 } as const;
/**
 * How long a full loader waits before it shows (ms): most loads finish within the 1.1 s draw-in, and one that ends
 * before this never shows a half-drawn trace.  The box keeps its size while it waits, so nothing moves when it shows.
 * The small loader (the CSS .spinner) and the button busy loaders show at once.
 */
export const LOADER_DELAY_MS = 300;
/** At or below this size (px) the loader is the small one: the draw-in alone, looped (the CSS .spinner). */
export const SMALL_LOADER_MAX_PX = 20;
/** The small loader's and the reduced-motion mark's opacity while waiting. */
export const WAITING_OPACITY = 0.45;

export interface LoaderState {
  /** The overshoot's error from LOGO_H, and its rate (units, units/s). */
  e: number;
  v: number;
  /** How much of the trace is drawn, 0..1. */
  reveal: number;
  /** On the logo and still: no more frames needed. */
  settled: boolean;
}

export function loaderStart(): LoaderState {
  return { e: MARK_LOADER.amp, v: 0, reveal: 0, settled: false };
}

/** Advances the loader by dt seconds; `done` once the work finished (connected, loaded). */
export function loaderStep(s: LoaderState, dt: number, done: boolean): LoaderState {
  if (s.settled) return s;
  const W = (2 * Math.PI) / MARK_LOADER.periodS;
  const z = done ? MARK_LOADER.zeta : 0;
  const step = Math.min(0.05, Math.max(0, dt));
  let { e, v } = s;
  for (let i = 0; i < 4; i++) {
    const h = step / 4;
    v += (-W * W * e - 2 * z * W * v) * h;
    e += v * h;
  }
  // Undamped: hold the swing's energy at the amplitude exactly (no drift from the integration).  Waiting again after
  // it had started to settle (the status flapped): grow the swing back at most one amplitude per period, never in
  // one frame.
  if (!done) {
    const en = Math.hypot(e, v / W);
    if (en > 0) {
      const amp = MARK_LOADER.amp;
      const target = Math.min(amp, en + (amp * step) / MARK_LOADER.periodS);
      e *= target / en;
      v *= target / en;
    }
  }
  const reveal = Math.min(1, s.reveal + step / MARK_LOADER.drawS);
  const settled = done && reveal >= 1 && Math.abs(e) < MARK_LOADER.settleE && Math.abs(v) < MARK_LOADER.settleV;
  return settled ? { e: 0, v: 0, reveal: 1, settled: true } : { e, v, reveal, settled: false };
}

export interface LoaderFrame {
  /** The trace to draw. */
  d: string;
  /** The joins to draw ('' while the drawing trace has not reached them). */
  joins: string;
  /** How much of the trace shows, 0..1 (1 = all of it). */
  reveal: number;
  opacity: number;
  /** Nothing moves: no more frames are needed. */
  still: boolean;
}

/** What to draw for a loader state.  Reduced motion: the logo, still, at WAITING_OPACITY until done. */
export function loaderFrame(s: LoaderState, opts: { reduced: boolean; done: boolean }): LoaderFrame {
  if (opts.reduced) return { d: MARK_PATH, joins: MARK_JOINS_PATH, reveal: 1, opacity: opts.done ? 1 : WAITING_OPACITY, still: true };
  if (s.settled) return { d: MARK_PATH, joins: MARK_JOINS_PATH, reveal: 1, opacity: 1, still: true };
  const d = curvePath(LOGO_H + s.e);
  const j = markJoins(d);
  return { d, joins: s.reveal >= Math.min(1, j.at) ? j.d : '', reveal: s.reveal, opacity: 1, still: false };
}
