// Number helpers shared by widgets and pages: finite checks, fixed-digit text, angles, and step sizes.

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** A finite number or undefined (booleans and strings are not numbers here). */
export function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** Fixed-digit text for a number, '—' when missing. */
export function fx(v: number | undefined | null, digits = 1): string {
  return v == null || !Number.isFinite(v) ? '—' : v.toFixed(digits);
}

export function deg(rad: number): number {
  return (rad * 180) / Math.PI;
}
export function rad(d: number): number {
  return (d * Math.PI) / 180;
}
/** Angle wrapped to (-180, 180]. */
export function wrapDeg(d: number): number {
  let a = d % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

/** Number array value (pose [x,y,h], path, ...) or undefined. */
export function numArray(v: unknown): number[] | undefined {
  if (!Array.isArray(v)) return undefined;
  for (const x of v) if (typeof x !== 'number') return undefined;
  return v as number[];
}

/** A "nice" step for +/- buttons: about a tenth of the value's magnitude (40 -> 1, 0.05 -> 0.001, 0 -> 0.01). */
export function niceStep(v: number): number {
  const a = Math.abs(v);
  if (!(a > 0)) return 0.01;
  return Math.pow(10, Math.floor(Math.log10(a)) - 1);
}

/** Rounds away float noise (0.1 + 0.2 -> 0.3) for values edited with step buttons. */
export function roundSig(v: number, digits = 10): number {
  if (!Number.isFinite(v) || v === 0) return v;
  return parseFloat(v.toPrecision(digits));
}

/** Index of the first sample with t >= x in a sorted array (binary search); t.length when there is none. */
export function lowerBound(t: number[], x: number): number {
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
