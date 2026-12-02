// Callout layout (CONTROLLERS-SPEC section 4.4), shared by the on-screen SVG and the PNG sheet.  Two label columns
// beside the controller body; each label is placed as close to its control's height as it can be without overlapping
// another, and its leader runs label edge → a 12-unit horizontal stub → straight to the control's anchor.
// Contract (tests/controllers/layout.test.mjs): no two boxes overlap (gap included), no leader crosses another leader
// or a box other than its own, every box is inside [0, width] × [0, height], and the result is deterministic.
// Pure: node --test loads it.

export interface CalloutIn {
  key: string;
  /** Where the leader ends, in diagram units (the body already offset to its place in the diagram). */
  anchor: [number, number];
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
  /** Polyline: the label edge, the end of the stub, the anchor. */
  leader: [number, number][];
}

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

function boxX(side: 'left' | 'right', o: LayoutOptions): number {
  return side === 'left' ? o.bodyX - o.colW : o.bodyX + o.bodyW + LEADER_STUB;
}

/** Places one column's labels in the given order: down pass, up pass (keeps them within bodyH when they fit), down pass. */
function placeColumn(order: CalloutIn[], o: LayoutOptions): CalloutOut[] {
  const m = CALLOUT_METRICS;
  const hs = order.map(calloutHeight);
  const ys = order.map((c) => c.anchor[1] - (m.padY + m.nameH / 2));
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
      leader: [[edge, ly], [stubEnd, ly], [c.anchor[0], c.anchor[1]]],
    };
  });
}

function firstCrossing(out: CalloutOut[]): [number, number] | null {
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) if (polylinesIntersect(out[i].leader, out[j].leader)) return [i, j];
  }
  return null;
}

function layoutSide(items: CalloutIn[], o: LayoutOptions): CalloutOut[] {
  const order = items.slice().sort((a, b) => a.anchor[1] - b.anchor[1] || a.anchor[0] - b.anchor[0] || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  let out = placeColumn(order, o);
  const limit = order.length * order.length;
  for (let iter = 0; iter < limit; iter++) {
    const hit = firstCrossing(out);
    if (!hit) break;
    const [i, j] = hit;
    [order[i], order[j]] = [order[j], order[i]];
    out = placeColumn(order, o);
  }
  return out;
}

/** Lays out every callout; height = max(bodyH, the columns' needs). */
export function layoutCallouts(items: readonly CalloutIn[], o: LayoutOptions): { items: CalloutOut[]; height: number } {
  const left = layoutSide(items.filter((c) => c.side === 'left'), o);
  const right = layoutSide(items.filter((c) => c.side === 'right'), o);
  const all = [...left, ...right];
  const height = Math.max(o.bodyH, ...all.map((c) => c.box.y + c.box.h));
  return { items: all, height };
}
