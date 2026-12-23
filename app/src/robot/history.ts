// Time-series history of numeric topic values, kept OUTSIDE React state for speed.
// Graph widgets read it every animation frame.  Time is robot seconds (ts / 1000).

const MAX_SAMPLES = 30000; // per topic (~5 min at 100 Hz)
const KEEP_SECONDS = 600;
/** A series is trimmed back to KEEP_SECONDS once its oldest sample is this much older (trims about once a minute). */
const TRIM_SLACK_SECONDS = 60;
/** A robot sample this much older than the newest means the robot restarted its clock (its app restarted). */
const CLOCK_BACK_SECONDS = 5;

export interface Series {
  t: number[]; // robot seconds
  v: number[];
  /** A series the laptop measures: it gets every sample, so time without one means nothing was measured. */
  laptop?: boolean;
  /** Times (robot seconds) after which the value was not known until the next sample: a lost link, a removed topic. */
  ends?: number[];
}

/**
 * The robot sends a value only when it changes, up to 50 times a second.  So this long (s) without a sample means that the
 * value stood still, and a graph draws it level.  Samples closer than this are joined by a straight line: the slowest
 * telemetry (four times a second) is still one smooth signal.
 */
export const HOLD_GAP_S = 0.5;

const series = new Map<string, Series>();
let latestTs = 0; // robot seconds of the newest sample seen

/** First number inside a string ("1180 ticks/s (target 1200)" -> 1180).  NaN if none. */
export function firstNumber(s: string): number {
  const m = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(s);
  return m ? parseFloat(m[0]) : NaN;
}

/** Converts a topic value to a number for graphing (booleans -> 0/1, strings -> first number), or NaN. */
export function toNumber(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') return firstNumber(v);
  return NaN;
}

/**
 * Adds one sample.  `advance = false` keeps it from moving latestTime() (the right edge of every live graph): the
 * laptop's own series (robot/linkStats.ts LINK_LATENCY_KEY, timed on the estimated robot clock) must not push the
 * robot's data off the left of the graphs.
 */
export function pushSample(name: string, tSec: number, value: number, advance = true) {
  if (!Number.isFinite(value)) return;
  let s = series.get(name);
  if (!s) {
    s = advance ? { t: [], v: [] } : { t: [], v: [], laptop: true };
    series.set(name, s);
  }
  const n = s.t.length;
  if (n > 0 && tSec < s.t[n - 1]) {
    if (s.t[n - 1] - tSec > CLOCK_BACK_SECONDS) {
      // Far older than the newest (the robot restarted its clock): start over.
      s.t.length = 0;
      s.v.length = 0;
      delete s.ends;
      s.t.push(tSec);
      s.v.push(value);
    } else {
      // A little out of order (a sample batch that overlaps the one before by a few ms): put it in its place, so the
      // series stays sorted and keeps its history instead of starting over about once a second.
      let i = n - 1;
      while (i > 0 && s.t[i - 1] > tSec) i--;
      s.t.splice(i, 0, tSec);
      s.v.splice(i, 0, value);
    }
  } else {
    s.t.push(tSec);
    s.v.push(value);
  }
  if (advance) {
    if (tSec > latestTs) latestTs = tSec;
    else if (tSec < latestTs - CLOCK_BACK_SECONDS) clockWentBack(tSec);
  }
  if (s.t.length > MAX_SAMPLES) {
    const drop = s.t.length - MAX_SAMPLES + 1000;
    s.t.splice(0, Math.min(drop, s.t.length));
    s.v.splice(0, Math.min(drop, s.v.length));
  } else if (tSec - s.t[0] > KEEP_SECONDS + TRIM_SLACK_SECONDS) {
    // Older than KEEP_SECONDS: trimmed about once a minute, and never more (a 1 Hz series keeps its last 10 minutes).
    // The newest of the old samples stays: its value was held into the time that is kept.
    let drop = 0;
    while (drop + 1 < s.t.length && s.t[drop + 1] < tSec - KEEP_SECONDS) drop++;
    if (drop) {
      s.t.splice(0, drop);
      s.v.splice(0, drop);
      if (s.ends) s.ends = s.ends.filter((e) => e >= s.t[0]);
    }
  }
}

/**
 * The robot's values stop being known at latestTime(): all of them (the link was lost, seen at the next hello, which
 * brings every value again), or those of `names` (the robot removed the topics).
 */
export function endValues(names: Iterable<string> = series.keys()) {
  for (const name of names) {
    const s = series.get(name);
    const n = s?.t.length;
    if (!s || !n || s.laptop) continue;
    if (s.ends?.length && s.ends[s.ends.length - 1] >= s.t[n - 1]) continue;
    (s.ends ??= []).push(Math.max(latestTs, s.t[n - 1]));
  }
}

/** When the value of sample `i` stopped being known, or null when it stood until the next sample (or still stands). */
export function endAfter(s: Series, i: number): number | null {
  if (!s.ends) return null;
  const next = i + 1 < s.t.length ? s.t[i + 1] : Infinity;
  return s.ends.find((e) => e >= s.t[i] && e < next) ?? null;
}

/**
 * The robot restarted its clock (a robot sample far older than the newest): the right edge of the graphs follows the new
 * clock, and every series with samples newer than it (the old clock's) starts over.  A laptop series that the store
 * already moved onto the new clock (shiftSeries) keeps its samples.
 */
function clockWentBack(tSec: number) {
  latestTs = tSec;
  for (const s of series.values()) {
    if (s.t.length && s.t[s.t.length - 1] > tSec) {
      s.t.length = 0;
      s.v.length = 0;
      delete s.ends;
    }
  }
}

/** Moves a series by dt seconds (the laptop link series, when the robot restarts its clock; see robot/store.ts). */
export function shiftSeries(name: string, dt: number) {
  const s = series.get(name);
  if (!s || !Number.isFinite(dt) || dt === 0) return;
  for (let i = 0; i < s.t.length; i++) s.t[i] += dt;
}

export function getSeries(name: string): Series | undefined {
  return series.get(name);
}

export function latestTime(): number {
  return latestTs;
}

export function clearHistory() {
  series.clear();
  latestTs = 0;
}
