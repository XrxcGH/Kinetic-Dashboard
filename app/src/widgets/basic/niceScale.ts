// A straight tick scale on round numbers (1-2-5 steps): the voltage bar's 4, 6, 8, 10, 12 instead of the even scale's
// 4, 6.25, 8.5, 10.75, 13 (DEFAULT-TABS §6.2).  The labels sit on the majors of niceTicks() in ticks.ts, wherever they
// fall along the scale, and drop to every other one, then to the first and last, when neighbors would touch.
//
// Pure (no React, no DOM): runtime imports are relative and .ts-suffixed, so tests/niceScale.test.mjs runs it directly.
// NiceTickScale in TickScale.tsx draws exactly these ticks and labels.
import {
  TICK_CHAR,
  TICK_FONT,
  TICK_LEN,
  labelWidth,
  niceTickMarks,
  pickLabelSet,
  scaleAlong,
  scaleRun,
  tickLabel,
  type PlacedLabel,
  type ScaleGeometry,
} from './ticks.ts';

/** Minor ticks closer than this (px) are left out; the majors and the end ticks stay. */
export const MIN_MINOR_GAP = 5;

/** One tick of the scale: its place along the scale (px) and whether it is a major (long) tick. */
export interface ScaleTick {
  p: number;
  major: boolean;
}

/** A nice scale laid out at one length: every tick, a label for each major, and which labels are shown. */
export interface NiceScale {
  ticks: ScaleTick[];
  labels: PlacedLabel[];
  shown: number[];
}

/** The label sets a nice scale tries, most first: all, every other one (from the first), and the first and last. */
export function niceLabelSets(n: number): number[][] {
  if (!(n >= 1)) return [];
  const all = Array.from({ length: n }, (_, i) => i);
  const sets = [all, all.filter((i) => i % 2 === 0), n >= 2 ? [0, n - 1] : [0]];
  const seen = new Set<string>();
  return sets.filter((s) => {
    const key = s.join(',');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Where one label is drawn at fraction f of the scale.  Horizontal: under its tick, centered, except that a label that
 * would leave the scale hugs that end (text-anchor start or end); y is the baseline.  Vertical: right of the ticks,
 * centered on its tick but kept inside the scale's height; y is the middle (dominant-baseline central).  The same rules
 * as placeScaleLabels in ticks.ts, for labels that are not evenly spaced.
 */
export function placeLabelAt(text: string, f: number, g: ScaleGeometry): PlacedLabel {
  const { length } = g;
  const p = scaleAlong(f, g);
  const w = labelWidth(text);
  if (g.vertical) {
    const y = Math.min(Math.max(p, TICK_FONT / 2), length - TICK_FONT / 2);
    const x = TICK_LEN + 4;
    return {
      text,
      x,
      y,
      anchor: 'start',
      box: { x0: x, x1: x + w, y0: y - TICK_FONT / 2, y1: y + TICK_FONT / 2 },
    };
  }
  const half = w / 2;
  const anchor = p - half < 0 ? 'start' : p + half > length ? 'end' : 'middle';
  const x = anchor === 'start' ? 0 : anchor === 'end' ? length : p;
  const x0 = anchor === 'start' ? 0 : anchor === 'end' ? length - w : p - half;
  const y = TICK_LEN + 11;
  return {
    text,
    x,
    y,
    anchor,
    box: { x0, x1: x0 + w, y0: y - TICK_FONT, y1: y + 3 },
  };
}

/**
 * The ticks and labels of a nice scale from min to max (either order, any finite numbers) laid out along `g`.  Majors
 * fall on 1-2-5 steps (at most `maxMajors` of them), minors sit between them while they keep MIN_MINOR_GAP apart, and
 * an end that is not on a step still gets a short tick, so the scale always spans the whole bar.  `labels` false (a
 * short card) keeps the ticks and shows no labels.  A range that is not finite, or a scale too short to draw, gives
 * nothing.
 */
export function niceScale(min: number, max: number, g: ScaleGeometry, labels = true, maxMajors = 6): NiceScale {
  const none: NiceScale = { ticks: [], labels: [], shown: [] };
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(scaleRun(g.length, g.inset ?? 0) >= 10)) return none;
  const marks = niceTickMarks(min, max, maxMajors);
  if (!marks.length) return none;
  const run = scaleRun(g.length, g.inset ?? 0);
  const apart = (a: { f: number }, b: { f: number }) => Math.abs(a.f - b.f) * run;
  let gap = Infinity;
  for (let k = 1; k < marks.length; k++) gap = Math.min(gap, apart(marks[k], marks[k - 1]));
  const thinned = marks.some((m) => m.kind === 'minor') && gap < MIN_MINOR_GAP ? marks.filter((m) => m.kind !== 'minor') : marks;
  // An end tick that would crowd its neighbor adds nothing (the major beside it already marks that end).
  const kept = thinned.filter((m, k) => m.kind !== 'end' || !thinned.some((o, j) => j !== k && o.kind !== 'end' && apart(m, o) < MIN_MINOR_GAP));
  const ticks = kept.map((m) => ({
    p: scaleAlong(m.f, g),
    major: m.kind === 'major',
  }));
  const majors = kept.filter((m) => m.kind === 'major');
  const placed = majors.map((m) => placeLabelAt(tickLabel(m.v), m.f, g));
  const shown = labels
    ? pickLabelSet(
        placed.map((l) => l.box),
        undefined,
        undefined,
        niceLabelSets(placed.length),
      )
    : [];
  return { ticks, labels: placed, shown };
}

/** Width of a vertical nice scale: the tick marks plus, with labels, the widest major's label. */
export function niceScaleWidth(min: number, max: number, labels = true, maxMajors = 6): number {
  if (!labels) return TICK_LEN;
  const widest = niceTickMarks(min, max, maxMajors)
    .filter((m) => m.kind === 'major')
    .reduce((w, m) => Math.max(w, tickLabel(m.v).length), 0);
  return TICK_LEN + 4 + Math.ceil(widest * TICK_CHAR);
}
