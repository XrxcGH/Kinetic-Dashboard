// Where a radial gauge puts its two end labels when they do not fit inside the dial: just outside the ends of the arc,
// beside the round caps (the "0" left of the left cap and the "60" right of the right one), so a small dial still says
// what its range is while the value number keeps its size in the gap at the bottom (DEFAULT-TABS §6.2, review M3).
//
// Pure (no React, no DOM): runtime imports are relative and .ts-suffixed, so tests/dialLayout.test.mjs runs it directly.
// GaugeDial in graphs.tsx uses it.
import { boxesClear, labelWidth, type LabelBox, type PlacedLabel } from './ticks.ts';

/** Gap (px) between an outside end label and the arc's stroke. */
export const END_LABEL_GAP = 3;

/** The dial an outside end label sits beside. */
export interface DialArc {
  cx: number;
  cy: number;
  /** Radius of the arc's center line, and its stroke width. */
  r: number;
  sw: number;
  /** Angles (radians, SVG: clockwise from +x) of the arc's two ends; the gap between them is at the bottom. */
  start: number;
  end: number;
  /** The SVG's size: a label never leaves it. */
  width: number;
  height: number;
  /** Label font size (px). */
  font: number;
  /** Extra room (px) to keep beyond the stroke, for marks drawn just outside it (a target notch). */
  clear?: number;
}

/**
 * The two end labels placed outside the arc: each one vertically on the bottom edge of its end's round cap and
 * horizontally clear of the stroke (END_LABEL_GAP px past the arc's outer edge, plus `clear`, over the label's whole
 * height, so the arc bulging out above the cap never touches it).  Null when either label would leave the SVG or come within 4 px of
 * a `keepOut` box (the value number, its units, and the labels shown inside the dial).
 */
export function outsideEndLabels(first: string, last: string, d: DialArc, keepOut: readonly LabelBox[] = []): PlacedLabel[] | null {
  const { cx, cy, r, sw, width, height, font } = d;
  if (![cx, cy, r, sw, width, height, font].every(Number.isFinite) || !(r > 0) || !(font > 0)) return null;
  const extra = Math.max(0, d.clear ?? 0);
  const outer = r + sw / 2 + extra;
  const place = (text: string, a: number): PlacedLabel | null => {
    const capX = cx + r * Math.cos(a);
    const capY = cy + r * Math.sin(a);
    const yc = Math.min(capY + sw / 2, height - 1 - font / 2);
    const y0 = yc - font / 2;
    const y1 = yc + font / 2;
    // How far out the label's inner side must stay so every point of it is END_LABEL_GAP clear of the stroke: of the
    // arc's circle (at the label row nearest the center's height, where the circle is widest) and of the round cap.
    const reach = (rad: number, dy: number) => (dy < rad ? Math.sqrt(rad * rad - dy * dy) : 0);
    const dyArc = y1 < cy ? cy - y1 : y0 > cy ? y0 - cy : 0;
    const dyCap = y1 < capY ? capY - y1 : y0 > capY ? y0 - capY : 0;
    const arcHalf = reach(outer + END_LABEL_GAP, dyArc);
    const capHalf = reach(sw / 2 + extra + END_LABEL_GAP, dyCap);
    const left = Math.cos(a) < 0;
    const w = labelWidth(text, font);
    if (left) {
      const x1 = Math.min(capX - capHalf, cx - arcHalf);
      const x0 = x1 - w;
      if (x0 < 0) return null;
      return {
        text,
        x: x0 + w / 2,
        y: yc,
        anchor: 'middle',
        box: { x0, x1, y0, y1 },
      };
    }
    const x0 = Math.max(capX + capHalf, cx + arcHalf);
    const x1 = x0 + w;
    if (x1 > width) return null;
    return {
      text,
      x: x0 + w / 2,
      y: yc,
      anchor: 'middle',
      box: { x0, x1, y0, y1 },
    };
  };
  const a = place(first, d.start);
  const b = place(last, d.end);
  if (!a || !b || a.box.y0 < 0 || b.box.y0 < 0) return null;
  for (const l of [a, b]) if (!keepOut.every((k) => boxesClear(l.box, k, 4, 4))) return null;
  if (!boxesClear(a.box, b.box)) return null;
  return [a, b];
}

/** Gap (px) between a needle's tip and the nearest label. */
export const NEEDLE_LABEL_GAP = 4;

/** How long a needle turning around (cx, cy) may be and still stay clear of every label box (Infinity with none). */
export function needleReach(cx: number, cy: number, boxes: readonly LabelBox[]): number {
  let reach = Infinity;
  for (const b of boxes) {
    const dx = Math.max(b.x0 - cx, 0, cx - b.x1);
    const dy = Math.max(b.y0 - cy, 0, cy - b.y1);
    reach = Math.min(reach, Math.hypot(dx, dy) - NEEDLE_LABEL_GAP);
  }
  return reach;
}
/**
 * How long to draw a needle of `length` at angle `a` that passes under the dial's number: where only a stub (under
 * `stub` px) would come out on the far side, like a stray mark beside the digits, it ends under the number.
 */
export function needleUnder(cx: number, cy: number, a: number, length: number, box: LabelBox, stub: number): number {
  const [c, s] = [Math.cos(a), Math.sin(a)];
  let near = 0;
  let far = Infinity;
  for (const [d, lo, hi] of [
    [c, box.x0 - cx, box.x1 - cx],
    [s, box.y0 - cy, box.y1 - cy],
  ]) {
    if (Math.abs(d) < 1e-9) {
      if (lo > 0 || hi < 0) return length;
      continue;
    }
    near = Math.max(near, Math.min(lo / d, hi / d));
    far = Math.min(far, Math.max(lo / d, hi / d));
  }
  return near < far && length > near && length - far < stub ? Math.min(length, (near + far) / 2) : length;
}