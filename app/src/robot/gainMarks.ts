// Marks for a changed gain (robot/events.ts): when a change gets one, and its text.
import type { MarkData, Mark } from './events.ts';

/**
 * Significant digits a gain value shows in a mark label: at least the minimum, and up to the maximum when the value
 * needs them (0.0105 shows as 0.0105, not 0.011); more only when two values would still read the same.
 */
const GAIN_MIN_SIG = 2;
const GAIN_MAX_SIG = 4;
const GAIN_MAX_DECIMALS = 8;

function finiteNumber(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function decimalsForSig(v: number, sig: number): number {
  return Math.max(0, Math.min(GAIN_MAX_DECIMALS, sig - 1 - Math.floor(Math.log10(Math.abs(v)))));
}

/** The fewest decimals (from GAIN_MIN_SIG to GAIN_MAX_SIG significant digits) that show `v` exactly. */
function decimalsFor(v: number): number {
  if (v === 0) return 0;
  const lo = decimalsForSig(v, GAIN_MIN_SIG);
  const hi = decimalsForSig(v, GAIN_MAX_SIG);
  for (let d = lo; d < hi; d++) if (Math.abs(Number(v.toFixed(d)) - v) <= Math.abs(v) * 1e-9) return d;
  return hi;
}

/**
 * The "before → after" text of a gain change, both values with the same decimals: "0.010 → 0.020", "1.5 → 2.0",
 * "0.0012 → 0.0013", "0.0100 → 0.0105" (more decimals until the two differ). An unknown `before` gives "→ 0.020".
 */
export function gainChangeText(before: unknown, after: unknown): string {
  const b = finiteNumber(before);
  const a = finiteNumber(after);
  if (a === undefined) return before == null ? `→ ${String(after)}` : `${String(before)} → ${String(after)}`;
  let d = Math.max(decimalsFor(a), b === undefined ? 0 : decimalsFor(b));
  if (b !== undefined && b !== a) while (d < GAIN_MAX_DECIMALS && b.toFixed(d) === a.toFixed(d)) d++;
  return b === undefined ? `→ ${a.toFixed(d)}` : `${b.toFixed(d)} → ${a.toFixed(d)}`;
}

/** The short name of a value target for a mark label: the last part of its path ("Lift/kP" → "kP"). */
export function gainNameOf(target: { id: string; path?: string }): string {
  const full = target.path || target.id;
  const parts = full.split(/[/.]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : full;
}

/** False when `after` is the value `before` already was (two equal numbers, or the same value): nothing changed. */
export function isGainChange(before: unknown, after: unknown): boolean {
  const b = finiteNumber(before);
  const a = finiteNumber(after);
  if (a !== undefined && b !== undefined) return a !== b;
  return !Object.is(before, after);
}

/** A `gain` mark: "kP 0.010 → 0.020", with the name and both values in `data`. */
export function gainMark(name: string, before: unknown, after: unknown, data?: MarkData): Mark {
  const d: MarkData = { ...data, name, after };
  const b = finiteNumber(before);
  if (b !== undefined) d.before = b;
  else if (before != null) d.before = before;
  return { kind: 'gain', label: `${name} ${gainChangeText(before, after)}`, data: d };
}
