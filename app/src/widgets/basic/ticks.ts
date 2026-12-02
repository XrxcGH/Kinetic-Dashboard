// Tick scale geometry: the numbers of a scale, where each label sits, and which labels fit without touching.
//
// Pure (no React, no DOM), so the unit tests (tests/ticks.test.mjs) can run it directly.  TickScale in common.tsx and
// the radial gauge in graphs.tsx draw from these boxes, so what is tested is what is drawn.

/** Label size of the scale: the 11 px caption minimum of theme.css (labels are mono, 0.6 em per character). */
export const TICK_FONT = 11;
/** Advance of one character of the mono font (Spline Sans Mono and its fallbacks are 0.6 em). */
export const TICK_CHAR = TICK_FONT * 0.6;
export const TICK_LEN = 6;
/** Height of a horizontal tick scale without labels, and with labels (baseline at TICK_LEN + 11, 3 px for descenders). */
export const SCALE_H_TICKS = TICK_LEN;
export const SCALE_H = TICK_LEN + 14;
/** Room kept between two labels side by side, and between two labels stacked (one under the other). */
export const LABEL_GAP_X = 8;
export const LABEL_GAP_Y = 4;

/** The label sets a scale tries, most first: all five, every other one, the two ends. */
export const LABEL_SETS: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4],
  [0, 2, 4],
  [0, 4],
];

/** A rounded scale number as text, with -0 written as "0". */
function numText(n: number): string {
  return String(Object.is(n, -0) ? 0 : n);
}

/** One scale number with at most two decimals and no trailing zeros ("12.6", "2800", "0"). */
export function tickLabel(v: number): string {
  if (!Number.isFinite(v)) return '';
  return numText(Number(v.toFixed(Math.abs(v) >= 1000 ? 0 : 2)));
}

/** Five labels from min to max with as few decimals as they need ("4", "6.25", "8.5", "10.75", "13"). */
export function tickLabels(min: number, max: number, count = 5): string[] {
  const vals = Array.from({ length: count }, (_, i) => min + ((max - min) * i) / (count - 1));
  const span = Math.abs(max - min) || 1;
  let d = 0;
  while (d < 3 && vals.some((v) => Math.abs(v - Number(v.toFixed(d))) > span * 1e-6)) d++;
  return vals.map((v) => numText(Number(v.toFixed(d))));
}

/** Width of `text` in the mono font at `font` px. */
export function labelWidth(text: string, font = TICK_FONT): number {
  return text.length * font * 0.6;
}

/** The ink box of a label (px, in the coordinates it is drawn in). */
export interface LabelBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** A label of a tick scale: where it is drawn (x, y, text-anchor) and the box it covers. */
export interface PlacedLabel {
  text: string;
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  box: LabelBox;
}

/** True when the boxes are at least gapX apart side by side, or at least gapY apart one above the other. */
export function boxesClear(a: LabelBox, b: LabelBox, gapX = LABEL_GAP_X, gapY = LABEL_GAP_Y): boolean {
  return a.x1 + gapX <= b.x0 || b.x1 + gapX <= a.x0 || a.y1 + gapY <= b.y0 || b.y1 + gapY <= a.y0;
}

/**
 * The first label set (five, three, or the two ends) whose neighbors all keep their gap, or none.  The labels are
 * checked where they are really drawn (an end label hugs its end, the others are centered on their tick), not by
 * adding up their widths.
 */
export function pickLabelSet(
  boxes: readonly LabelBox[],
  gapX = LABEL_GAP_X,
  gapY = LABEL_GAP_Y,
  sets: readonly (readonly number[])[] = LABEL_SETS,
  keepOut: readonly LabelBox[] = [],
): number[] {
  for (const set of sets) {
    let ok = set.every((i) => keepOut.every((k) => boxesClear(boxes[i], k, 4, 4)));
    for (let k = 1; k < set.length && ok; k++) ok = boxesClear(boxes[set[k - 1]], boxes[set[k]], gapX, gapY);
    if (ok) return [...set];
  }
  return [];
}

export interface ScaleGeometry {
  /** Length of the scale (px): its width, or its height when vertical. */
  length: number;
  vertical?: boolean;
  /** Swap the ends (a vertical scale has its minimum at the bottom unless reversed). */
  reverse?: boolean;
  /** Keep the first and last tick this many px inside the ends. */
  inset?: number;
}

/** Usable run of a scale: its length less the insets and half a 1.5 px major tick at each end. */
export function scaleRun(length: number, inset = 0): number {
  return length - 2 * inset - 1.5;
}

/** Position (px) along the scale of fraction f of the range. */
export function scaleAlong(f: number, g: ScaleGeometry): number {
  const inset = g.inset ?? 0;
  const run = scaleRun(g.length, inset);
  return inset + 0.75 + (!!g.reverse !== !!g.vertical ? 1 - f : f) * run;
}

/**
 * Where each of the five labels is drawn.  Horizontal: under its tick, centered, except that a label that would leave
 * the scale hugs that end (text-anchor start or end); y is the baseline.  Vertical: right of the ticks, centered on its
 * tick but kept inside the scale's height; y is the middle (dominant-baseline central).
 */
export function placeScaleLabels(texts: readonly string[], g: ScaleGeometry): PlacedLabel[] {
  const { length } = g;
  return texts.map((text, i) => {
    const p = scaleAlong(i / (texts.length - 1), g);
    const w = labelWidth(text);
    if (g.vertical) {
      const y = Math.min(Math.max(p, TICK_FONT / 2), length - TICK_FONT / 2);
      const x = TICK_LEN + 4;
      return { text, x, y, anchor: 'start', box: { x0: x, x1: x + w, y0: y - TICK_FONT / 2, y1: y + TICK_FONT / 2 } };
    }
    const half = w / 2;
    const anchor = p - half < 0 ? 'start' : p + half > length ? 'end' : 'middle';
    const x = anchor === 'start' ? 0 : anchor === 'end' ? length : p;
    const x0 = anchor === 'start' ? 0 : anchor === 'end' ? length - w : p - half;
    const y = TICK_LEN + 11;
    return { text, x, y, anchor, box: { x0, x1: x0 + w, y0: y - TICK_FONT, y1: y + 3 } };
  });
}

/** The labels a scale shows: indices into the five labels, in order (five, three, the two ends, or none). */
export function fittingScaleLabels(texts: readonly string[], g: ScaleGeometry): number[] {
  return pickLabelSet(placeScaleLabels(texts, g).map((l) => l.box));
}

/** Width of a vertical tick scale (tick marks plus, with labels, the widest label). */
export function scaleWidth(min: number, max: number, labels = true): number {
  if (!labels) return TICK_LEN;
  const widest = tickLabels(min, max).reduce((m, t) => Math.max(m, t.length), 0);
  return TICK_LEN + 4 + Math.ceil(widest * TICK_CHAR);
}

// ------------------------------------------------------------------------------------------------ radial gauge

/** A gauge's label sets: five, three, the two ends, then (when the value number needs the ends' room) the inner ones. */
const GAUGE_SETS: readonly (readonly number[])[] = [...LABEL_SETS, [1, 2, 3], [2]];

/**
 * The five labels of a radial gauge, centered at radius `lr` around (cx, cy) at the angles of 0, 25, 50, 75, and 100 %
 * of the dial, and which of them fit.  Labels side by side keep LABEL_GAP_X apart; labels stacked keep 2 px (the arc
 * already separates them).  No label is drawn within 4 px of a `keepOut` box (the value number and its units).
 */
export function gaugeLabels(
  min: number,
  max: number,
  geo: { cx: number; cy: number; lr: number; start: number; sweep: number; font: number },
  keepOut: readonly LabelBox[] = [],
): { placed: PlacedLabel[]; shown: number[] } {
  const texts = [0, 0.25, 0.5, 0.75, 1].map((f) => tickLabel(min + (max - min) * f));
  const placed = texts.map((text, i): PlacedLabel => {
    const a = geo.start + (geo.sweep * i) / 4;
    const x = geo.cx + geo.lr * Math.cos(a);
    const y = geo.cy + geo.lr * Math.sin(a);
    const w = labelWidth(text, geo.font);
    return { text, x, y, anchor: 'middle', box: { x0: x - w / 2, x1: x + w / 2, y0: y - geo.font / 2, y1: y + geo.font / 2 } };
  });
  return { placed, shown: pickLabelSet(placed.map((l) => l.box), LABEL_GAP_X, 2, GAUGE_SETS, keepOut) };
}

/** Ink box of a centered line of text: `size` px, baseline at y (digits and capitals reach about 0.75 em up). */
export function centeredTextBox(cx: number, y: number, chars: number, size: number): LabelBox {
  const w = labelWidth('x'.repeat(chars), size);
  return { x0: cx - w / 2, x1: cx + w / 2, y0: y - size * 0.78, y1: y + size * 0.22 };
}

/**
 * Size of a gauge's value number so that it stays between the two end labels it sits beside: at most `size`.  The end
 * labels keep their place (they say what the dial's range is) and the number gives way, down to `minSize`.  When it
 * would have to be smaller than that, it keeps its full size and the end labels give way instead (gaugeLabels with
 * the number as a keep-out box).
 */
export function gaugeValueSize(
  dial: { placed: PlacedLabel[]; shown: number[] },
  cx: number,
  y: number,
  chars: number,
  size: number,
  minSize: number,
): number {
  if (!dial.shown.includes(0) || !dial.shown.includes(4)) return size;
  const a = dial.placed[0].box;
  const b = dial.placed[4].box;
  const v = centeredTextBox(cx, y, chars, size);
  // Only when the number reaches down (or up) to the end labels' row.
  if (v.y1 + 4 <= Math.min(a.y0, b.y0) || v.y0 - 4 >= Math.max(a.y1, b.y1)) return size;
  const half = Math.min(cx - a.x1, b.x0 - cx) - 6;
  const fit = (2 * half) / Math.max(1, chars * 0.6);
  return fit >= minSize ? Math.min(size, fit) : size;
}
