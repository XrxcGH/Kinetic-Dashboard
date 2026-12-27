// Tick scale geometry: the numbers of a scale, where each label sits, and which labels fit without touching.
//
// Pure (no React, no DOM), so the unit tests (tests/ticks.test.mjs) can run it directly.  TickScale in common.tsx and
// the radial gauge in GaugeDial.tsx draw from these boxes, so what is tested is what is drawn.
import { plainText } from '../../lib/num.ts';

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
  return plainText(Object.is(n, -0) ? 0 : n);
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

/** Where a radial gauge's labels sit: centered at radius `lr` around (cx, cy); the dial runs from `start` over `sweep`
 *  radians; labels are `font` px. */
export interface GaugeGeometry {
  cx: number;
  cy: number;
  lr: number;
  start: number;
  sweep: number;
  font: number;
}

/** A gauge's labels shown together: the result of gaugeLabels and gaugeLabelsAt. */
export interface GaugeLabels {
  placed: PlacedLabel[];
  shown: number[];
}

/**
 * The label sets a gauge with n labels tries, most first: all, every other one, the two ends, then (when the value
 * number needs the ends' room) the inner ones and the middle one.  For five labels these are the sets the even scale
 * has always used: [0-4], [0, 2, 4], [0, 4], [1, 2, 3], and [2].
 */
export function gaugeLabelSets(n: number): number[][] {
  if (!(n >= 1)) return [];
  const all = Array.from({ length: n }, (_, i) => i);
  const sets = [all, all.filter((i) => i % 2 === 0)];
  if (n >= 2) sets.push([0, n - 1]);
  if (n >= 3) sets.push(all.slice(1, -1), [Math.floor((n - 1) / 2)]);
  const seen = new Set<string>();
  return sets.filter((s) => {
    const key = s.join(',');
    if (s.length === 0 || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** One gauge label centered at angle `a` (radians) of the label circle. */
function gaugeLabelAt(text: string, a: number, geo: GaugeGeometry): PlacedLabel {
  const x = geo.cx + geo.lr * Math.cos(a);
  const y = geo.cy + geo.lr * Math.sin(a);
  const w = labelWidth(text, geo.font);
  return { text, x, y, anchor: 'middle', box: { x0: x - w / 2, x1: x + w / 2, y0: y - geo.font / 2, y1: y + geo.font / 2 } };
}

/**
 * The five labels of a radial gauge, centered at radius `lr` around (cx, cy) at the angles of 0, 25, 50, 75, and 100 %
 * of the dial, and which of them fit.  Labels side by side keep LABEL_GAP_X apart; labels stacked keep 2 px (the arc
 * already separates them).  No label is drawn within 4 px of a `keepOut` box (the value number and its units).
 */
export function gaugeLabels(min: number, max: number, geo: GaugeGeometry, keepOut: readonly LabelBox[] = []): GaugeLabels {
  const texts = [0, 0.25, 0.5, 0.75, 1].map((f) => tickLabel(min + (max - min) * f));
  const placed = texts.map((text, i) => gaugeLabelAt(text, geo.start + (geo.sweep * i) / 4, geo));
  return { placed, shown: pickLabelSet(placed.map((l) => l.box), LABEL_GAP_X, 2, gaugeLabelSets(5), keepOut) };
}

/**
 * gaugeLabels for any values of the range (the majors of a nice scale): each label sits at its value's angle, and the
 * first set of gaugeLabelSets() whose neighbors keep their gap (and stay 4 px from every `avoid` box) is shown, so
 * labels never touch.  Values outside min..max are placed at the nearer end.
 */
export function gaugeLabelsAt(values: readonly number[], min: number, max: number, geo: GaugeGeometry, avoid: readonly LabelBox[] = []): GaugeLabels {
  const span = max - min;
  const placed = values.map((v) => {
    const f = span ? Math.min(1, Math.max(0, (v - min) / span)) : 0;
    return gaugeLabelAt(tickLabel(v), geo.start + geo.sweep * f, geo);
  });
  return { placed, shown: pickLabelSet(placed.map((l) => l.box), LABEL_GAP_X, 2, gaugeLabelSets(placed.length), avoid) };
}

// ------------------------------------------------------------------------------------------------ nice scales

/** Mantissas of a nice step (1, 2, or 5 times a power of ten). */
const NICE_MANTISSAS = [1, 2, 5] as const;

/** A number rounded to `d` decimals, with -0 written as 0. */
function roundTo(v: number, d: number): number {
  return Number(v.toFixed(Math.min(20, Math.max(0, d)))) + 0;
}

/** Decimals a step of mantissa x 10^e needs. */
function stepDecimals(e: number): number {
  return Math.max(0, -e);
}

/**
 * Major ticks at 1-2-5 steps: the smallest step 1, 2, or 5 x 10^n that gives at most `maxMajors` multiples inside
 * min..max (either order), and how many minor ticks sit between two majors (one for a step of 1 or 2, halving it; four
 * for a step of 5, one per unit).  4-13 gives 4, 6, 8, 10, 12 (step 2, a minor every 1); 0-50 gives 0, 10, ..., 50.
 * A range of zero width gives its one value; a range that is not finite gives no ticks.
 */
export function niceTicks(min: number, max: number, maxMajors = 6): { majors: number[]; minorPerMajor: number; step: number } {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { majors: [], minorPerMajor: 0, step: 0 };
  const span = hi - lo;
  if (!(span > 0)) return { majors: [roundTo(lo, 12)], minorPerMajor: 0, step: 0 };
  const cap = Math.max(2, Math.floor(maxMajors));
  // Start two decades below the span (far too many ticks) and grow the step until the majors fit.
  for (let e = Math.floor(Math.log10(span)) - 2; e < 400; e++) {
    for (const m of NICE_MANTISSAS) {
      const step = m * 10 ** e;
      const first = Math.ceil(lo / step - 1e-9);
      const last = Math.floor(hi / step + 1e-9);
      if (last - first + 1 > cap) continue;
      const d = stepDecimals(e);
      const majors: number[] = [];
      // counted from first: above 2^53, k++ would stay at the same number for ever
      for (let i = 0; i <= last - first; i++) {
        const v = roundTo((first + i) * step, d);
        if (v !== majors[majors.length - 1]) majors.push(v);
      }
      return { majors, minorPerMajor: m === 5 ? 4 : 1, step: roundTo(step, d) };
    }
  }
  return { majors: [lo, hi], minorPerMajor: 0, step: span };
}

/** One tick of a scale: its value, its place (0 at min, 1 at max), and whether it is a major, a minor, or an end. */
export interface TickMark {
  v: number;
  f: number;
  kind: 'major' | 'minor' | 'end';
}

/**
 * Every tick of a nice scale in value order: the majors of niceTicks(), the minors between and beyond them, and an end
 * tick at min and at max when neither falls on a tick (4-13: majors 4 to 12, minors at 5, 7, 9, 11, and 13).  Minors
 * are left out when there would be more than `maxTicks` ticks in all.
 */
export function niceTickMarks(min: number, max: number, maxMajors = 6, maxTicks = 120): TickMark[] {
  const { majors, minorPerMajor, step } = niceTicks(min, max, maxMajors);
  const span = max - min;
  const fOf = (v: number) => (span ? (v - min) / span : 0);
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (!span || !step) return majors.map((v) => ({ v, f: fOf(v), kind: 'major' as const }));
  const per = minorPerMajor + 1;
  const minor = step / per;
  const d = stepDecimals(Math.floor(Math.log10(minor)));
  const first = Math.ceil(lo / minor - 1e-9);
  const last = Math.floor(hi / minor + 1e-9);
  const marks: TickMark[] =
    last - first + 1 <= maxTicks
      ? Array.from({ length: last - first + 1 }, (_, j) => {
          const k = first + j;
          const v = roundTo(k * minor, d + 1);
          return { v, f: fOf(v), kind: ((k % per) + per) % per === 0 ? 'major' : 'minor' };
        })
      : majors.map((v) => ({ v, f: fOf(v), kind: 'major' as const }));
  const eps = Math.abs(minor) * 1e-6;
  if (!marks.length || Math.abs(marks[0].v - lo) > eps) marks.unshift({ v: lo, f: fOf(lo), kind: 'end' });
  if (Math.abs(marks[marks.length - 1].v - hi) > eps) marks.push({ v: hi, f: fOf(hi), kind: 'end' });
  return marks;
}

// ------------------------------------------------------------------------------------------------ gauge thresholds

/** The amber and red limits a gauge can carry (each one optional; the same keys as ThresholdCfg in form.tsx). */
export interface GaugeLimits {
  warnBelow?: number;
  errBelow?: number;
  warnAbove?: number;
  errAbove?: number;
}

/** A colored band of the dial track: from f0 to f1 (0 at min, 1 at max, f0 < f1). */
export interface GaugeBand {
  f0: number;
  f1: number;
  level: 'warn' | 'err';
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The bands a gauge colors on its track: red below errBelow, amber from there up to warnBelow, red above errAbove, and
 * amber from warnAbove up to there.  Each band is cut to the range; empty bands are left out.
 */
export function gaugeBands(min: number, max: number, lim: GaugeLimits): GaugeBand[] {
  const span = max - min;
  if (!Number.isFinite(span) || !span) return [];
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const out: GaugeBand[] = [];
  const add = (from: number, to: number, level: GaugeBand['level']) => {
    const a = Math.max(lo, from);
    const b = Math.min(hi, to);
    if (!(b > a)) return;
    const fa = (a - min) / span;
    const fb = (b - min) / span;
    out.push({ f0: Math.min(fa, fb), f1: Math.max(fa, fb), level });
  };
  if (finite(lim.errBelow)) add(lo, lim.errBelow, 'err');
  if (finite(lim.warnBelow)) add(finite(lim.errBelow) ? lim.errBelow : lo, lim.warnBelow, 'warn');
  if (finite(lim.errAbove)) add(lim.errAbove, hi, 'err');
  if (finite(lim.warnAbove)) add(lim.warnAbove, finite(lim.errAbove) ? lim.errAbove : hi, 'warn');
  return out;
}

/**
 * A value against the limits (the order of thresholdClass in common.tsx: red before amber) and the words a screen
 * reader hears with it: "too low", "low", "too high", "high", or nothing.
 */
export function gaugeStatus(v: number, lim: GaugeLimits): { level: 'ok' | 'warn' | 'err'; words: '' | 'low' | 'too low' | 'high' | 'too high' } {
  if (!Number.isFinite(v)) return { level: 'ok', words: '' };
  if (finite(lim.errBelow) && v < lim.errBelow) return { level: 'err', words: 'too low' };
  if (finite(lim.errAbove) && v > lim.errAbove) return { level: 'err', words: 'too high' };
  if (finite(lim.warnBelow) && v < lim.warnBelow) return { level: 'warn', words: 'low' };
  if (finite(lim.warnAbove) && v > lim.warnAbove) return { level: 'warn', words: 'high' };
  return { level: 'ok', words: '' };
}

/** True when any of the four limits is set. */
export function hasLimits(lim: GaugeLimits): boolean {
  return [lim.warnBelow, lim.errBelow, lim.warnAbove, lim.errAbove].some(finite);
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
export function gaugeValueSize(dial: GaugeLabels, cx: number, y: number, chars: number, size: number, minSize: number): number {
  const last = dial.placed.length - 1;
  if (last < 1 || !dial.shown.includes(0) || !dial.shown.includes(last)) return size;
  const a = dial.placed[0].box;
  const b = dial.placed[last].box;
  const v = centeredTextBox(cx, y, chars, size);
  // Only when the number reaches down (or up) to the end labels' row.
  if (v.y1 + 4 <= Math.min(a.y0, b.y0) || v.y0 - 4 >= Math.max(a.y1, b.y1)) return size;
  const half = Math.min(cx - a.x1, b.x0 - cx) - 6;
  const fit = (2 * half) / Math.max(1, chars * 0.6);
  return fit >= minSize ? Math.min(size, fit) : size;
}
