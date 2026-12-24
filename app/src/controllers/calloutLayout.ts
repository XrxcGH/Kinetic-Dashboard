// Callout layout, shared by the on-screen SVG and the PNG sheet.  Two label columns
// beside the controller body.  Every leader has two halves: over the controls it runs level (with a corner or two when
// another control is in the way), and in the free strip between the controls and the labels it runs straight to its
// label.  The level halves depend on the drawing only, never on the labels, and the labels stand in the order of the
// level halves, so no two leaders can cross.  Each label is placed as close to its leader's height as it can be.
// Contract (tests/controllers/layout.test.mjs): no two boxes overlap (gap included), no leader crosses another leader,
// a box other than its own, or a control other than its own, every box is inside [0, width] × [0, height], and the
// result is deterministic.
// Pure: node --test loads it.

export interface CalloutIn {
  key: string;
  /** The leader's half over the controls (leaderRoutes), offset to the body's place in the diagram. */
  route: readonly [number, number][];
  side: 'left' | 'right';
  /** 0..2 (section 4.3: one binding wraps to 2 lines; two or more show one line each for the first two; unbound shows 1). */
  actionLines: 0 | 1 | 2;
  /** The "+N more" line (3 or more bindings). */
  more: boolean;
}

export interface CalloutOut {
  key: string;
  side: 'left' | 'right';
  box: { x: number; y: number; w: number; h: number };
  /** Polyline: the label edge, the end of the stub, the edge of the controls, up to two corners, and the control. */
  leader: [number, number][];
}

/** The part of a drawn control that the leaders need (families' ControlGeom): its box, or the circle in it. */
export interface RouteControl {
  id: string;
  side: 'left' | 'right';
  box: { x: number; y: number; w: number; h: number };
  round?: boolean;
  /** Where its leader ends when nothing is in the way. */
  anchor: readonly [number, number];
}

/** A leader stays at least this far outside another control. */
export const OBSTACLE_CLEARANCE = 3;
/** Closer than this to another control costs as much as a corner. */
const ROOMY = 8;
/** Two leaders stay at least this far apart over the controls. */
const LEADER_GAP = 8;
/** The free strip for the straight halves starts this far outside the outermost control. */
const STRIP_PAD = 8;
/** Corners are tried every this many units. */
const ROUTE_STEP = 3;
/** What one corner costs, in units of length. */
const CORNER_COST = 40;

/** Diagram units. */
export const CALLOUT_METRICS = { padY: 6, nameH: 20, actionH: 22, moreH: 18 } as const;
/** The horizontal part of every leader. */
export const LEADER_STUB = 12;

export function calloutHeight(c: Pick<CalloutIn, 'actionLines' | 'more'>): number {
  const m = CALLOUT_METRICS;
  return m.padY * 2 + m.nameH + c.actionLines * m.actionH + (c.more ? m.moreH : 0);
}

/** The y of the leader on the label: the middle of the name line. */
export function leaderY(boxY: number): number {
  return boxY + CALLOUT_METRICS.padY + CALLOUT_METRICS.nameH / 2;
}

export interface LayoutOptions {
  /** x of the body's left edge (the left column is [bodyX - colW, bodyX]). */
  bodyX: number;
  bodyW: number;
  /** The diagram is at least this tall; the columns grow it when they need more. */
  bodyH: number;
  colW: number;
  /** Space between two labels. */
  gap: number;
  /** No label above this y. */
  top: number;
}

type Pt = [number, number];

function orient(a: Pt, b: Pt, c: Pt): number {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return Math.abs(v) < 1e-9 ? 0 : v > 0 ? 1 : -1;
}

function onSeg(a: Pt, b: Pt, p: Pt): boolean {
  return Math.min(a[0], b[0]) - 1e-9 <= p[0] && p[0] <= Math.max(a[0], b[0]) + 1e-9 && Math.min(a[1], b[1]) - 1e-9 <= p[1] && p[1] <= Math.max(a[1], b[1]) + 1e-9;
}

/** Do segments ab and cd touch or cross? */
export function segmentsIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSeg(a, b, c)) return true;
  if (o2 === 0 && onSeg(a, b, d)) return true;
  if (o3 === 0 && onSeg(c, d, a)) return true;
  if (o4 === 0 && onSeg(c, d, b)) return true;
  return false;
}

/** Do two polylines touch or cross anywhere? */
export function polylinesIntersect(p: readonly Pt[], q: readonly Pt[]): boolean {
  for (let i = 0; i + 1 < p.length; i++) {
    for (let j = 0; j + 1 < q.length; j++) if (segmentsIntersect(p[i], p[i + 1], q[j], q[j + 1])) return true;
  }
  return false;
}

/** Does segment ab touch the rectangle? */
export function segmentHitsBox(a: Pt, b: Pt, r: { x: number; y: number; w: number; h: number }): boolean {
  const inside = (p: Pt) => p[0] >= r.x && p[0] <= r.x + r.w && p[1] >= r.y && p[1] <= r.y + r.h;
  if (inside(a) || inside(b)) return true;
  const c: Pt[] = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];
  for (let i = 0; i < 4; i++) if (segmentsIntersect(a, b, c[i], c[(i + 1) % 4])) return true;
  return false;
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
}

/** The distance between two segments (0 when they touch or cross). */
function segmentGap(a: Pt, b: Pt, c: Pt, d: Pt): number {
  // boxes this far apart need no exact distance
  const apart = Math.max(Math.min(a[0], b[0]) - Math.max(c[0], d[0]), Math.min(c[0], d[0]) - Math.max(a[0], b[0]), Math.min(a[1], b[1]) - Math.max(c[1], d[1]), Math.min(c[1], d[1]) - Math.max(a[1], b[1]));
  if (apart >= LEADER_GAP) return apart;
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(distToSegment(a, c, d), distToSegment(b, c, d), distToSegment(c, a, b), distToSegment(d, a, b));
}

/** Does this line come closer to the control than the clearance? */
export function hitsControl(line: readonly Pt[], g: RouteControl, clearance = OBSTACLE_CLEARANCE): boolean {
  const { x, y, w, h } = g.box;
  const box = { x: x - clearance, y: y - clearance, w: w + 2 * clearance, h: h + 2 * clearance };
  return line.some((p, i) => {
    const q = line[i + 1];
    if (!q || Math.max(p[0], q[0]) < box.x || Math.min(p[0], q[0]) > box.x + box.w || Math.max(p[1], q[1]) < box.y || Math.min(p[1], q[1]) > box.y + box.h) return false;
    return g.round ? distToSegment([x + w / 2, y + h / 2], p, q) < w / 2 + clearance : segmentHitsBox(p, q, box);
  });
}

/** Is p on or inside this control?  (A stick's click sits inside the stick's well.) */
export function insideControl(p: readonly [number, number], g: RouteControl): boolean {
  const { x, y, w, h } = g.box;
  if (g.round) return Math.hypot(p[0] - x - w / 2, p[1] - y - h / 2) <= w / 2;
  return p[0] >= x && p[0] <= x + w && p[1] >= y && p[1] <= y + h;
}

/** The half of a leader over the controls, from the free strip to the control. */
interface Route {
  pts: Pt[];
  cost: number;
}

/**
 * The ways from this control to the free strip (x = strip) that are clear of the other controls, the best first: level
 * from its anchor or its side, up or down first and then level, or out of its side, up or down, and level.
 */
function routesOf(g: RouteControl, controls: readonly RouteControl[], strip: number, height: number): Route[] {
  const others = controls.filter((c) => c !== g && !insideControl(g.anchor, c));
  const out: Route[] = [];
  const add = (pts: Pt[], extra: number) => {
    if (others.some((c) => hitsControl(pts, c))) return;
    let cost = extra + (others.some((c) => hitsControl(pts, c, ROOMY)) ? CORNER_COST : 0);
    for (let i = 0; i + 1 < pts.length; i++) cost += Math.abs(pts[i + 1][0] - pts[i][0]) + Math.abs(pts[i + 1][1] - pts[i][1]);
    out.push({ pts, cost });
  };
  const { x: bx, y: by, w, h } = g.box;
  const dir = g.side === 'left' ? -1 : 1;
  const cx = bx + w / 2;
  const side: Pt = [dir < 0 ? bx : bx + w, by + h / 2];
  add([[strip, g.anchor[1]], [...g.anchor]], 0);
  add([[strip, side[1]], side], 0);
  // a control with a free way out needs no corner
  if (!out.length) {
    for (let y = 0; y <= height; y += ROUTE_STEP) {
      if (y < by - STRIP_PAD) add([[strip, y], [cx, y], [cx, by]], CORNER_COST);
      if (y > by + h + STRIP_PAD) add([[strip, y], [cx, y], [cx, by + h]], CORNER_COST);
      for (let x = side[0] + dir * STRIP_PAD; (strip - x) * dir > 0; x += dir * ROUTE_STEP) add([[strip, y], [x, y], [x, side[1]], side], 2 * CORNER_COST);
    }
  }
  // a control that is walled in keeps the straight line
  if (!out.length) out.push({ pts: [[strip, g.anchor[1]], [...g.anchor]], cost: 0 });
  return out.sort((a, b) => a.cost - b.cost);
}

function tooClose(p: readonly Pt[], q: readonly Pt[]): boolean {
  for (let i = 0; i + 1 < p.length; i++) {
    for (let j = 0; j + 1 < q.length; j++) if (segmentGap(p[i], p[i + 1], q[j], q[j + 1]) < LEADER_GAP) return true;
  }
  return false;
}

/** One route for each control of a side: the cheapest set in which no two come too close. */
function pickRoutes(all: { id: string; routes: Route[] }[]): Map<string, Pt[]> {
  all.sort((a, b) => a.routes.length - b.routes.length || (a.id < b.id ? -1 : 1));
  // the least that the controls from i on can cost
  const rest = all.map((_, i) => all.slice(i).reduce((s, a) => s + a.routes[0].cost, 0)).concat(0);
  let bestCost = Infinity;
  let best = all.map((a) => a.routes[0].pts);
  const picked: Pt[][] = [];
  const walk = (i: number, cost: number) => {
    if (i === all.length) {
      bestCost = cost;
      best = picked.slice();
      return;
    }
    for (const r of all[i].routes) {
      if (cost + r.cost + rest[i + 1] >= bestCost) return;
      if (picked.some((p) => tooClose(p, r.pts))) continue;
      picked.push(r.pts);
      walk(i + 1, cost + r.cost);
      picked.pop();
    }
  };
  walk(0, 0);
  return new Map(all.map((a, i) => [a.id, best[i]]));
}

/**
 * Every control's route, from the free strip to the control, in body units.  It depends on the drawing only, so a
 * leader stays where it is when labels come and go.
 */
export function leaderRoutes(controls: readonly RouteControl[], height: number): Map<string, Pt[]> {
  const strip = {
    left: Math.min(...controls.map((g) => g.box.x)) - STRIP_PAD,
    right: Math.max(...controls.map((g) => g.box.x + g.box.w)) + STRIP_PAD,
  };
  const of = (side: 'left' | 'right') => pickRoutes(controls.filter((g) => g.side === side).map((g) => ({ id: g.id, routes: routesOf(g, controls, strip[side], height) })));
  return new Map([...of('left'), ...of('right')]);
}

function boxX(side: 'left' | 'right', o: LayoutOptions): number {
  return side === 'left' ? o.bodyX - o.colW : o.bodyX + o.bodyW + LEADER_STUB;
}

/** Places one column's labels in the order of their leaders: down pass, up pass (keeps them within bodyH when they fit), down pass. */
function layoutSide(items: CalloutIn[], o: LayoutOptions): CalloutOut[] {
  const m = CALLOUT_METRICS;
  const exitY = (c: CalloutIn) => c.route[0][1];
  const order = items.slice().sort((a, b) => exitY(a) - exitY(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const hs = order.map(calloutHeight);
  const ys = order.map((c) => exitY(c) - (m.padY + m.nameH / 2));
  const total = hs.reduce((s, h) => s + h, 0) + Math.max(0, order.length - 1) * o.gap;
  const limit = Math.max(o.bodyH, o.top + total);
  let cursor = o.top;
  for (let i = 0; i < ys.length; i++) {
    ys[i] = Math.max(ys[i], cursor);
    cursor = ys[i] + hs[i] + o.gap;
  }
  let next = limit + o.gap;
  for (let i = ys.length - 1; i >= 0; i--) {
    ys[i] = Math.min(ys[i], next - o.gap - hs[i]);
    next = ys[i];
  }
  cursor = o.top;
  for (let i = 0; i < ys.length; i++) {
    ys[i] = Math.max(ys[i], cursor);
    cursor = ys[i] + hs[i] + o.gap;
  }
  const w = o.colW - LEADER_STUB;
  return order.map((c, i) => {
    const x = boxX(c.side, o);
    const ly = leaderY(ys[i]);
    const edge = c.side === 'left' ? x + w : x;
    const stubEnd = c.side === 'left' ? edge + LEADER_STUB : edge - LEADER_STUB;
    return {
      key: c.key,
      side: c.side,
      box: { x, y: ys[i], w, h: hs[i] },
      leader: [[edge, ly], [stubEnd, ly], ...c.route],
    };
  });
}

/** Lays out every callout; height = max(bodyH, the columns' needs). */
export function layoutCallouts(items: readonly CalloutIn[], o: LayoutOptions): { items: CalloutOut[]; height: number } {
  const all = (['left', 'right'] as const).flatMap((s) => layoutSide(items.filter((c) => c.side === s), o));
  const height = Math.max(o.bodyH, ...all.map((c) => c.box.y + c.box.h));
  return { items: all, height };
}
