// The line of a recorded topic between its samples.  The robot sends a value only when it changes (robot/history.ts
// HOLD_GAP_S), so a longer time without a sample is drawn level, then as a step: the same rule as the live graphs
// (widgets/basic/TimeChart.tsx).  Drawing only: the samples, the CSV, and the statistics stay as recorded.
import { HOLD_GAP_S } from '../../robot/history.ts';
import type { ParsedRecording } from './recording.ts';

/** How one plotted column stands between its samples, in seconds on the plot's x axis. */
export interface HoldRule {
  /** The last value stands until here. */
  until: number;
  /** Times after which the value was not known until the next sample: a lost link, a removed topic. */
  ends: readonly number[];
}

/** The rule of each topic of a recording; null for a series the laptop measures (no sample means nothing was measured). */
export function holdRules(rec: ParsedRecording, names: readonly string[]): (HoldRule | null)[] {
  const t0 = rec.entries.length ? rec.entries[0].lt : 0;
  const lost: number[] = [];
  const removed: { t: number; names: readonly string[] }[] = [];
  let last: number | null = null;
  for (const { lt, m } of rec.entries) {
    const t = (lt - t0) / 1000;
    if (m.t === 'values') last = t;
    else if (m.t === 'hello' && last !== null) lost.push(last);
    else if (m.t === 'unannounce' && Array.isArray(m.names)) removed.push({ t, names: m.names });
  }
  const app = new Set((rec.appSeries ?? []).map((a) => a.name));
  return names.map((name) => {
    if (app.has(name)) return null;
    const ends = [...lost, ...removed.filter((r) => r.names.includes(name)).map((r) => r.t)].sort((a, b) => a - b);
    return { until: rec.durationMs / 1000, ends };
  });
}

/** The first end at or after a sample at `from` and before `to`, or null. */
const endBetween = (rule: HoldRule, from: number, to: number) => rule.ends.find((e) => e >= from && e < to) ?? null;

/** Calls `to` for each corner of a column's line over the rows i0..i1; `start` begins a new piece of line. */
export function traceHeld(
  times: ArrayLike<number>,
  column: readonly (number | null)[],
  i0: number,
  i1: number,
  rule: HoldRule,
  to: (t: number, v: number, start: boolean) => void,
): void {
  let at: number | null = null;
  let held = 0;
  for (let i = i0; i <= i1; i++) {
    const v = column[i];
    if (v == null) continue;
    const t = times[i];
    let start = at === null;
    if (at !== null && t - at > HOLD_GAP_S) {
      const end = endBetween(rule, at, t);
      to(end ?? t, held, false);
      start = end !== null;
    }
    to(t, v, start);
    at = t;
    held = v;
  }
  if (at === null || i1 < times.length - 1) return;
  const end = endBetween(rule, at, rule.until) ?? rule.until;
  if (end > at) to(end, held, false);
}

/** The value a column's level line has at time `t`, or null where no level line passes. */
export function heldAt(times: readonly number[], column: readonly (number | null)[], t: number, rule: HoldRule): number | null {
  let i = times.length - 1;
  while (i >= 0 && (times[i] > t || column[i] == null)) i--;
  if (i < 0 || t > rule.until) return null;
  let j = i + 1;
  while (j < times.length && column[j] == null) j++;
  const next = j < times.length ? times[j] : null;
  if (next !== null && next - times[i] <= HOLD_GAP_S) return null;
  return endBetween(rule, times[i], t) === null ? column[i] : null;
}
