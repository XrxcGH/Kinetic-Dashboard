// Depth of an overlap between two convex shapes, and other shapes cut into convex pieces for it.
import type { KPoint } from '@shared/protocol';

const cross = (a: KPoint, b: KPoint, c: KPoint) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const turnSign = (poly: KPoint[]) => {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) sum += cross(poly[0], poly[i], poly[(i + 1) % poly.length]);
  return sum < 0 ? -1 : 1;
};

/** How far two convex shapes reach into each other (in): the shortest move that parts them, 0 when they are apart. */
export function overlapDepth(a: KPoint[], b: KPoint[]): number {
  let least = Infinity;
  for (const [p, q] of [[a, b], [b, a]]) {
    const sign = turnSign(p);
    for (let i = 0; i < p.length; i++) {
      const u = p[i];
      const v = p[(i + 1) % p.length];
      const l = Math.hypot(v.x - u.x, v.y - u.y);
      if (l < 1e-9) continue;
      // how far q's furthest corner lies inside this edge
      let deep = -Infinity;
      for (const c of q) deep = Math.max(deep, (sign * cross(u, v, c)) / l);
      least = Math.min(least, deep);
    }
  }
  return Math.max(0, least);
}

/** A convex polygon as it is, any other one in triangles (cut off ear by ear). */
export function convexParts(poly: KPoint[]): KPoint[][] {
  const sign = turnSign(poly);
  const at = (p: KPoint[], i: number) => p[(i + p.length) % p.length];
  if (poly.every((c, i) => sign * cross(at(poly, i - 1), c, at(poly, i + 1)) >= -1e-9)) return [poly];
  const out: KPoint[][] = [];
  const rest = poly.slice();
  while (rest.length > 3) {
    const ear = rest.findIndex((c, i) => {
      const a = at(rest, i - 1);
      const b = at(rest, i + 1);
      if (sign * cross(a, c, b) <= 1e-12) return false;
      return !rest.some((p) => p !== a && p !== b && p !== c && sign * cross(a, c, p) >= 0 && sign * cross(c, b, p) >= 0 && sign * cross(b, a, p) >= 0);
    });
    // an outline that crosses itself may have none left: take what there is
    const i = Math.max(0, ear);
    out.push([at(rest, i - 1), rest[i], at(rest, i + 1)]);
    rest.splice(i, 1);
  }
  return [...out, rest];
}
