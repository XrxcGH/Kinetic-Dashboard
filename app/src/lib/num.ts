// Number helpers shared by widgets and pages: finite checks, fixed-digit text, angles, and step sizes.

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** A finite number or undefined (booleans and strings are not numbers here). */
export function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/**
 * Typed number text with its decimal comma as a point ("2,5" -> "2.5"), or null when the comma is not clearly a decimal
 * one: "1,000" could mean 1 or 1000, and "1,234.5" and "1,2,3" are no single decimal.  Text after the number (a unit)
 * is kept.
 */
export function decimalPoint(text: string): string | null {
  if (!text.includes(',')) return text;
  if (text.includes('.') || text.indexOf(',') !== text.lastIndexOf(',')) return null;
  if (/^\s*[+-]?[1-9]\d{0,2},\d{3}(?!\d)/.test(text)) return null;
  return text.replace(',', '.');
}

/** The number a person typed, with a decimal point or comma; NaN when empty, unclear (see decimalPoint), or no number. */
export function parseDecimal(text: string): number {
  const t = decimalPoint(text.trim());
  return t ? Number(t) : NaN;
}

/** The number a person typed, or undefined when it is empty, unclear, or no number. */
export function numOrUndef(s: string): number | undefined {
  const n = parseDecimal(s);
  return Number.isFinite(n) ? n : undefined;
}

/** Why typed text is no number the app can store, in words; '' when it is one, or empty. */
export function numberProblem(text: string): string {
  const t = text.trim();
  if (!t || Number.isFinite(parseDecimal(t))) return '';
  return decimalPoint(t) === null ? `"${t}" is not clear. Type it with no thousands separator.` : `"${t}" is not a number.`;
}

/** Typed number text one step up or down, within the limits (empty counts as 0); null when the text is no clear number. */
export function stepText(text: string, dir: 1 | -1, { step = 1, min = -Infinity, max = Infinity }: { step?: number; min?: number; max?: number }): string | null {
  const from = text.trim() === '' ? 0 : parseDecimal(text);
  return Number.isFinite(from) ? String(roundSig(clamp(from + dir * step, min, max))) : null;
}

/** Fixed-digit text for a number, never "-0.0".  From `limit` on as "1.80e+308": in full it would have hundreds of digits. */
export function fixed(v: number, digits: number, limit = 1e9): string {
  if (Math.abs(v) >= limit) return v.toExponential(2);
  const s = v.toFixed(digits);
  return /^-[0.]+$/.test(s) ? s.slice(1) : s;
}

/** Fixed-digit text with a real minus sign, and with "+" unless `plus` is false: "+840", "−840", or "0".  Rounded first, then the sign. */
export function signed(v: number, digits = 0, plus = true): string {
  const s = fixed(v, digits);
  return s.startsWith('-') ? `−${s.slice(1)}` : plus && Number(s) > 0 ? `+${s}` : s;
}

/** A number as text; one past the whole numbers a double holds exactly (counts, timestamps) as "1.80e+308". */
export function plainText(v: number): string {
  return Math.abs(v) > Number.MAX_SAFE_INTEGER ? fixed(v, 0) : String(v);
}

/** A drawing's coordinate kept within what an SVG shape can take, far outside any view; not a number counts as far away. */
export function drawable(px: number, max = 1e5): number {
  return px > -max ? Math.min(px, max) : -max;
}

/** Fixed-digit text for a number, '—' when missing. */
export function fx(v: number | undefined | null, digits = 1): string {
  return v == null || !Number.isFinite(v) ? '—' : fixed(v, digits);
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
/** The same for a readout: rounded as shown before the wrap, so -179.98 is 180.0 and never -180.0. */
export function shownDeg(d: number, digits = 1): number {
  return wrapDeg(Number((d % 360).toFixed(digits)));
}

/** The most ticks, grid lines, or labels one axis gets. */
export const TICKS_MAX = 500;

/**
 * The values first, first + step, ... up to last.  Counted, never by a comparison alone: next to a huge number a step
 * changes nothing, so `v += step` would never pass `last`, and the window (with STOP) would freeze.
 */
export function ticksFrom(first: number, last: number, step: number): number[] {
  const out: number[] = [];
  if (!(step > 0) || !Number.isFinite(first)) return out;
  for (let i = 0; i < TICKS_MAX; i++) {
    const v = first + i * step;
    if (!(v <= last) || !Number.isFinite(v) || (i > 0 && v === out[i - 1])) break;
    out.push(v);
  }
  return out;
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
