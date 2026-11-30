// Time-series history of numeric topic values, kept OUTSIDE React state for speed.
// Graph widgets read it every animation frame.  Time is robot seconds (ts / 1000).

const MAX_SAMPLES = 30000; // per topic (~5 min at 100 Hz)
const KEEP_SECONDS = 600;

export interface Series {
  t: number[]; // robot seconds
  v: number[];
}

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

export function pushSample(name: string, tSec: number, value: number) {
  if (!Number.isFinite(value)) return;
  let s = series.get(name);
  if (!s) {
    s = { t: [], v: [] };
    series.set(name, s);
  }
  const n = s.t.length;
  if (n > 0 && tSec < s.t[n - 1]) {
    // Out of order (robot restarted its clock): start over.
    s.t.length = 0;
    s.v.length = 0;
  }
  s.t.push(tSec);
  s.v.push(value);
  if (tSec > latestTs) latestTs = tSec;
  if (s.t.length > MAX_SAMPLES || (s.t.length > 0 && tSec - s.t[0] > KEEP_SECONDS)) {
    const drop = Math.max(s.t.length - MAX_SAMPLES, 0) + 1000;
    s.t.splice(0, Math.min(drop, s.t.length));
    s.v.splice(0, Math.min(drop, s.v.length));
  }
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
