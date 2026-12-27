// The labeled tick scale under (or beside) the bar, voltage, and slider widgets.  The numbers and the label geometry
// come from ticks.ts and niceScale.ts (pure, unit-tested).  Re-exported by common.tsx.
import { niceScale, niceScaleWidth, type ScaleTick } from './niceScale';
import { SCALE_H, SCALE_H_TICKS, TICK_FONT, TICK_LEN, pickLabelSet, placeScaleLabels, scaleAlong, scaleRun, scaleWidth, tickLabels, type PlacedLabel } from './ticks';

/**
 * A scale with five labeled major ticks (min ... max) and minor ticks between them.  A horizontal scale sits under a
 * bar or slider of the same length; a vertical scale sits to the right of a vertical bar (min at the bottom).
 * `reverse` swaps the ends; `inset` keeps the first and last tick that many px inside the ends (a track border, or
 * half a slider thumb).  Labels drop to three, two, or none when they do not fit.
 */
export function TickScale({
  min,
  max,
  length,
  vertical = false,
  reverse = false,
  labels = true,
  inset = 0,
}: {
  min: number;
  max: number;
  length: number;
  vertical?: boolean;
  reverse?: boolean;
  labels?: boolean;
  inset?: number;
}) {
  const run = scaleRun(length, inset);
  if (!(run >= 10)) return null;
  const texts = tickLabels(min, max);
  const geo = { length, vertical, reverse, inset };
  // Every label is checked where it is drawn (end labels hug the ends), so neighbors never touch.
  const placed = placeScaleLabels(texts, geo);
  const shown = labels ? pickLabelSet(placed.map((l) => l.box)) : [];
  const seg = run / 4;
  const sub = seg >= 44 ? 5 : seg >= 16 ? 2 : 1;
  const total = 4 * sub;
  const ticks = Array.from({ length: total + 1 }, (_, i) => ({ p: scaleAlong(i / total, geo), major: i % sub === 0 }));
  return tickSvg(vertical, length, scaleWidth(min, max, labels), ticks, placed, shown);
}

/**
 * A tick scale on round numbers (niceScale.ts): the majors of a 1-2-5 step wherever they fall, minors between them,
 * and a short tick at an end that is not on a step.  The same look and props as TickScale.
 */
export function NiceTickScale({
  min,
  max,
  length,
  vertical = false,
  reverse = false,
  labels = true,
  inset = 0,
}: {
  min: number;
  max: number;
  length: number;
  vertical?: boolean;
  reverse?: boolean;
  labels?: boolean;
  inset?: number;
}) {
  const s = niceScale(min, max, { length, vertical, reverse, inset }, labels);
  if (!s.ticks.length) return null;
  return tickSvg(vertical, length, niceScaleWidth(min, max, labels), s.ticks, s.labels, s.shown);
}

/** The ticks and the labels that are shown (`width` counts only for a vertical scale). */
function tickSvg(vertical: boolean, length: number, width: number, ticks: readonly ScaleTick[], labels: readonly PlacedLabel[], shown: readonly number[]) {
  if (vertical) {
    return (
      <svg className="bw-ticks" width={width} height={length} aria-hidden focusable="false">
        {ticks.map((t, i) => (
          <line key={i} className={t.major ? 'major' : 'minor'} x1={0} x2={t.major ? TICK_LEN : TICK_LEN * 0.55} y1={t.p} y2={t.p} />
        ))}
        {shown.map((i) => (
          <text key={i} className="mono" x={labels[i].x} y={labels[i].y} fontSize={TICK_FONT} dominantBaseline="central">
            {labels[i].text}
          </text>
        ))}
      </svg>
    );
  }
  return (
    <svg className="bw-ticks" width={length} height={shown.length ? SCALE_H : SCALE_H_TICKS} aria-hidden focusable="false">
      {ticks.map((t, i) => (
        <line key={i} className={t.major ? 'major' : 'minor'} x1={t.p} x2={t.p} y1={0} y2={t.major ? TICK_LEN : TICK_LEN * 0.55} />
      ))}
      {shown.map((i) => (
        <text key={i} className="mono" x={labels[i].x} y={labels[i].y} fontSize={TICK_FONT} textAnchor={labels[i].anchor}>
          {labels[i].text}
        </text>
      ))}
    </svg>
  );
}
