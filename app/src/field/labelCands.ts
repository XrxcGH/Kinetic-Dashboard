// Where a label may go: lists of top-left corners, best first, for the placer (placer.ts).
import type { Placer } from './placer';

/** A candidate list: top-left corners, best first. */
export type Cands = [number, number][];

/**
 * Writes candidate i of a list, reusing the [x, y] pair already there (lists from Placer.list() keep their pairs
 * from one frame to the next, so a steady frame allocates none); returns i + 1.
 */
export function putCand(out: Cands, i: number, x: number, y: number): number {
  const c = out[i];
  if (c) {
    c[0] = x;
    c[1] = y;
  } else out[i] = [x, y];
  return i + 1;
}

/** ringCands written into `out` from index n (returns the new count; the caller sets out.length). */
export function ringInto(out: Cands, n: number, x: number, y: number, r: number, rings = 4): number {
  for (let ring = 0; ring <= rings; ring++) {
    const dist = ring * (r * 2 + 2);
    const k1 = ring === 0 ? 1 : 8 + ring * 4;
    for (let k = 0; k < k1; k++) {
      const a = -Math.PI / 4 + (k * 2 * Math.PI) / k1;
      n = putCand(out, n, x + Math.cos(a) * dist - r, y + Math.sin(a) * dist - r);
    }
  }
  return n;
}

/** Top-left corners for a 2r badge at rings of free spots around (x, y), nearest first. With `pl`: a pooled list. */
export function ringCands(x: number, y: number, r: number, rings = 4, pl?: Placer): Cands {
  const out = pl ? pl.list() : [];
  out.length = ringInto(out, 0, x, y, r, rings);
  return out;
}

/** aroundCands written into `out` from index n, leaving out its first `skip` spots (returns the new count). */
export function aroundInto(out: Cands, n: number, cx: number, cy: number, rad: number, w: number, h: number, gap = 3, skip = 0): number {
  for (let e = 0; e < 3; e++) {
    const extra = e * (h + gap);
    const d = rad + gap + extra;
    const dd = (rad + gap) * 0.72 + extra;
    for (let j = 0; j < 8; j++) {
      if (e * 8 + j < skip) continue;
      // above, below, right, left, then the corners: top right, top left, bottom right, bottom left
      const x = j < 2 ? cx - w / 2 : j === 2 ? cx + d : j === 3 ? cx - d - w : j === 4 || j === 6 ? cx + dd : cx - dd - w;
      const y = j === 0 ? cy - d - h : j === 1 ? cy + d : j < 4 ? cy - h / 2 : j < 6 ? cy - dd - h : cy + dd;
      n = putCand(out, n, x, y);
    }
  }
  return n;
}

/**
 * Top-left corners for a w x h label around a circle (cx, cy, rad): above, below, right, left, the four corners,
 * then the same one and two steps further out. With `pl`: a pooled list (valid for this frame).
 */
export function aroundCands(cx: number, cy: number, rad: number, w: number, h: number, gap = 3, pl?: Placer): Cands {
  const out = pl ? pl.list() : [];
  out.length = aroundInto(out, 0, cx, cy, rad, w, h, gap);
  return out;
}

/**
 * Top-left corners for a w x h label that belongs ON its anchor (field text like "HIVE"): centered first, then nudged
 * a little, then moved off by a line or its width, so it stays next to what it names. With `pl`: a pooled list.
 */
export function anchorCands(ax: number, ay: number, w: number, h: number, pl?: Placer): Cands {
  const out = pl ? pl.list() : [];
  const x = ax - w / 2;
  const y = ay - h / 2;
  const dy = h + 2;
  const nx = Math.min(w / 3, 12);
  let n = 0;
  n = putCand(out, n, x, y);
  n = putCand(out, n, x - nx, y);
  n = putCand(out, n, x + nx, y);
  n = putCand(out, n, x, y + dy);
  n = putCand(out, n, x, y - dy);
  n = putCand(out, n, x - nx, y + dy);
  n = putCand(out, n, x + nx, y + dy);
  n = putCand(out, n, x - nx, y - dy);
  n = putCand(out, n, x + nx, y - dy);
  n = putCand(out, n, ax + 6, y);
  n = putCand(out, n, ax - w - 6, y);
  n = putCand(out, n, x, y + 2 * dy);
  n = putCand(out, n, x, y - 2 * dy);
  out.length = n;
  return out;
}
