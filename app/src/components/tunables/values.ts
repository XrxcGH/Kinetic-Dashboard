// Pure helpers of the tunable editors: value text, equality, parsing, and step sizes (no React; node-tested by
// tests/tunableValues.test.mjs).
import type { TunableField, TunableType } from '@shared/protocol';
import { numberProblem, parseDecimal } from '../../lib/num.ts';

export const INT_TYPES = new Set<string>(['int', 'long', 'short', 'byte']);
export const INT_RANGE: Record<string, [number, number]> = {
  byte: [-128, 127],
  short: [-32768, 32767],
  int: [-2147483648, 2147483647],
  long: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
};
export const NUMERIC_TYPES = new Set<string>(['double', 'float', 'int', 'long', 'short', 'byte']);

/** 'double[][]' -> 'double', 'int[]' -> 'int', 'double' -> 'double'. */
export function tunableElementType(t: TunableType | string): string {
  return t.replace(/\[\]/g, '');
}
export function tunableArrayDepth(t: TunableType | string): number {
  return (t.match(/\[\]/g) || []).length;
}

export function cleanNumber(n: number): number {
  return Number.isFinite(n) ? parseFloat(n.toPrecision(12)) : n;
}

export function numText(n: number): string {
  return String(cleanNumber(n));
}

/** Display text for any tunable value: strings are quoted, arrays bracketed, numbers without float noise. */
export function formatTunableValue(v: unknown): string {
  if (v === undefined) return '—';
  if (v === null) return 'null';
  if (typeof v === 'number') return numText(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map((x) => formatTunableValue(x)).join(', ') + ']';
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/** Deep equality with a tiny relative tolerance for numbers (Java float -> JSON double round trips). */
export function tunableValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!tunableValuesEqual(a[i], b[i])) return false;
    return true;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}

export type Parsed = { ok: true; value: unknown } | { ok: false; error?: string };

/** Parser for one scalar of the given element type. */
export function scalarParser(elType: string): (text: string) => Parsed {
  if (NUMERIC_TYPES.has(elType)) {
    const isInt = INT_TYPES.has(elType);
    return (text) => {
      const t = text.trim();
      if (!t) return { ok: false };
      const n = parseDecimal(t);
      if (!Number.isFinite(n)) return { ok: false, error: numberProblem(t) };
      if (!isInt) return { ok: true, value: n };
      // Never rounded: 1.150 can be meant as 1150 (a point between the thousands), and 1 would reach the robot.
      if (/^[+-]?[1-9]\d{0,2}\.\d{3}$/.test(t) && Number.isInteger(n)) return { ok: false, error: `"${t}" is not clear. Type it with no thousands separator.` };
      if (!Number.isInteger(n)) return { ok: false, error: `"${t}" is not a whole number. This value takes whole numbers only.` };
      const [lo, hi] = INT_RANGE[elType] ?? INT_RANGE.long;
      if (n < lo || n > hi) return { ok: false, error: `${n} is out of range for ${elType} (${lo} to ${hi}).` };
      return { ok: true, value: n };
    };
  }
  if (elType === 'char') {
    return (text) => (text.length ? { ok: true, value: text.slice(0, 1) } : { ok: false, error: 'A char needs exactly one character.' });
  }
  if (elType === 'boolean') {
    return (text) => {
      const t = text.trim().toLowerCase();
      if (t === 'true' || t === '1') return { ok: true, value: true };
      if (t === 'false' || t === '0') return { ok: true, value: false };
      return { ok: false, error: 'Use true or false.' };
    };
  }
  return (text) => ({ ok: true, value: text });
}

export function scalarFormat(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'number') return numText(v);
  return String(v);
}

export function defaultElement(elType: string, sample: unknown): unknown {
  if (sample !== undefined) return Array.isArray(sample) ? sample.slice() : sample;
  if (NUMERIC_TYPES.has(elType)) return 0;
  if (elType === 'boolean') return false;
  return '';
}

/** Step size for the +/- buttons, from the magnitude of the compiled default (stable while tuning). */
export function stepFor(field: TunableField): number {
  const isInt = INT_TYPES.has(field.type);
  const base = typeof field.defaultValue === 'number' && field.defaultValue !== 0 ? field.defaultValue : typeof field.value === 'number' ? field.value : 0;
  const d = Math.abs(base);
  if (!d) return isInt ? 1 : 0.1;
  const step = Math.pow(10, Math.floor(Math.log10(d)) - 1);
  return isInt ? Math.max(1, Math.round(step)) : step;
}
