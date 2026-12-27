// How the Battery card's parts share its box (pure).
import { clamp } from '../../lib/num';
import { BATTERY_TEXT } from '../../robot/selectors';
import { SCALE_H, SCALE_H_TICKS } from './ticks';

/**
 * The card's inner height (px, inside its padding) from which the last 5 minutes show as a trend under the bar.  A
 * card 3 rows tall on the 64 px grid is about 120 px inside, so 3 rows and more have the trend; 2 rows (about 58 px)
 * show the volts and the bar only.
 */
export const BATTERY_TREND_MIN_H = 110;

export interface BatteryLayout {
  /** The volts' font size and the head row's height. */
  font: number;
  headH: number;
  /**
   * How the status shows beside the volts: the word badge (Good, Getting low, Low: charge it, Under load) when the
   * volts and the badge fit the card's width, else the glyph in a circle (the word in its tooltip), or the glyph before
   * the volts on a card too short for either.  Never color alone.
   */
  mark: 'badge' | 'glyph' | 'inline';
  /** The bar's height, and whether its scale has ticks and labels. */
  barH: number;
  ticks: boolean;
  labels: boolean;
  /** The trend's height (0: no trend). */
  trendH: number;
  /** The gap between the parts. */
  gap: number;
}

/** Heights of the status marks (theme.css .badge min-height; basic.css .bw-battery-mark). */
const BADGE_H = 22;
const GLYPH_H = 20;
/** The space above the scale (battery.css .bw-battery-bar > .bw-ticks margin-top). */
const BATTERY_SCALE_GAP = 3;

/**
 * How a `width` x `height` battery card is laid out: the volts and the status on top, the bar with its scale under
 * them, and the trend under that once the card is BATTERY_TREND_MIN_H or taller.  The parts always fit the height
 * (from a 2-row card on the smallest grid, about 26 px inside, up): a short card gives up the scale's labels, then its
 * ticks, before the status mark moves in front of the volts.  The word badge shows only when the volts (`voltsChars`
 * digits) and the badge with `word` both fit the width.  Exported for tests.
 */
export function batteryLayout(width: number, height: number, word = BATTERY_TEXT.good.word, voltsChars = 5): BatteryLayout {
  // Estimates on the safe side: mono digits 0.6 em, the units at half size after a 0.3 em space, and the badge's 12 px
  // semibold text (about 7 px a character, with its icon and space) inside 22 px of padding and border.
  const badgeW = 22 + 7 * (word.length + 2);
  const fits = (font: number) => font * (0.6 * voltsChars + 0.3) + Math.max(11, font / 2) * 0.9 + 8 + badgeW <= width;
  const scaleOf = (labels: boolean, ticks: boolean) => (labels ? SCALE_H + BATTERY_SCALE_GAP : ticks ? SCALE_H_TICKS + BATTERY_SCALE_GAP : 0);
  const markOf = (room: number, font: number): BatteryLayout['mark'] => (fits(font) && room >= BADGE_H ? 'badge' : room >= GLYPH_H ? 'glyph' : 'inline');
  const headOf = (font: number, mark: BatteryLayout['mark']) =>
    // One line of the volts (line-height 1.15); the small epsilon keeps a whole pixel from rounding up.
    Math.max(Math.ceil(font * 1.15 - 1e-6), mark === 'badge' ? BADGE_H : mark === 'glyph' ? GLYPH_H : 0);
  if (height >= BATTERY_TREND_MIN_H) {
    const gap = 8;
    const font = clamp(Math.min(height * 0.18, width / 6.4), 16, 32);
    const mark = markOf(Infinity, font);
    const headH = headOf(font, mark);
    const barH = 10;
    const trendH = Math.floor(height - headH - barH - scaleOf(true, true) - 2 * gap);
    if (trendH >= 32) return { font, headH, mark, barH, ticks: true, labels: true, trendH, gap };
  }
  const gap = height < 50 ? 4 : height < 90 ? 6 : 8;
  const barH = clamp(Math.round(height * 0.12), 6, 14);
  // The scale's labels from a 2-row card on the 64 px grid (about 58 px inside), its ticks from 42 px.
  const tiers: [boolean, boolean][] = [];
  if (height >= 58) tiers.push([true, true]);
  if (height >= 42) tiers.push([false, true]);
  tiers.push([false, false]);
  let room = 0;
  let labels = false;
  let ticks = false;
  for (const [l, t] of tiers) {
    labels = l;
    ticks = t;
    room = Math.floor(height - barH - scaleOf(l, t) - gap);
    if (room >= GLYPH_H) break;
  }
  const font = clamp(Math.min(room / 1.15, width / 6.4), 12, 40);
  const mark = markOf(room, font);
  return { font, headH: headOf(font, mark), mark, barH, ticks, labels, trendH: 0, gap };
}
