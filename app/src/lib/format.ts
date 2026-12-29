// Value formatting shared by widgets and pages.
import { fixed, plainText } from './num.ts';

export interface NumberFormat {
  /** Digits after the decimal point; undefined = automatic (up to 3 significant decimals). */
  precision?: number;
  units?: string;
}

export function formatNumber(n: number, precision?: number): string {
  if (!Number.isFinite(n)) return Number.isNaN(n) ? 'NaN' : n > 0 ? '∞' : '-∞';
  if (Math.abs(n) > Number.MAX_SAFE_INTEGER) return plainText(n);
  if (precision != null && precision >= 0) return fixed(n, Math.min(precision, 10), Infinity);
  if (Number.isInteger(n)) return String(n);
  const abs = Math.abs(n);
  if (abs >= 1000) return n.toFixed(1);
  if (abs >= 100) return n.toFixed(2);
  if (abs >= 1) return n.toFixed(3);
  if (abs === 0) return '0';
  if (abs < 0.0001) return n.toExponential(2);
  return n.toFixed(4);
}

/** A count, the same on every computer: "150,000". */
export function formatCount(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

/**
 * Decimal places for a chart legend's live value by its units, so a legend matches the readouts and
 * does not change width with magnitude: counts, ticks/s, and rpm get 0; deg, in, ms, and % get 1; V, A, and s get 2.
 * Other or no units: undefined (formatNumber's automatic decimals).
 */
export function legendDecimals(units: string | null | undefined): number | undefined {
  const u = (units ?? '').trim().toLowerCase().replace(/^\((.*)\)$/, '$1').trim();
  if (!u) return undefined;
  return LEGEND_DECIMALS[u];
}

const LEGEND_DECIMALS: Readonly<Record<string, number>> = {
  'ticks/s': 0, 'ticks/sec': 0, tps: 0, ticks: 0, rpm: 0, count: 0, counts: 0,
  deg: 1, '°': 1, degrees: 1, in: 1, inch: 1, inches: 1, ms: 1, '%': 1,
  v: 2, volts: 2, a: 2, amps: 2, s: 2, sec: 2,
};

/** The units in a chart line's label ("Measured (ticks/s)" -> "ticks/s"), or null. */
export function unitsInLabel(label: string | null | undefined): string | null {
  const m = /\(([^()]+)\)\s*$/.exec(label ?? '');
  return m ? m[1].trim() : null;
}

/** Any topic value as display text. */
export function formatValue(v: unknown, fmt: NumberFormat = {}): string {
  if (v === undefined) return '';
  if (v === null) return 'null';
  if (typeof v === 'number') return formatNumber(v, fmt.precision);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) {
    return '[' + v.map((x) => (typeof x === 'number' ? formatNumber(x, fmt.precision) : formatValue(x, fmt))).join(', ') + ']';
  }
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/** 83500 -> "1:23.5", 5000 -> "0:05" */
export function formatDuration(ms: number, tenths = false): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const totalSec = ms / 1000;
  const m = Math.floor(totalSec / 60);
  const s = totalSec - m * 60;
  if (tenths) return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
  const si = Math.floor(s);
  return `${m}:${si < 10 ? '0' : ''}${si}`;
}

/** An age: 20400 -> "0:20", 3725000 -> "1:02:05". */
export function formatAge(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`;
}

/** Local clock time "14:03:22.120" for a Date.now()-style ms value. */
export function formatClock(ms: number, millis = true): string {
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${millis ? '.' + p(d.getMilliseconds(), 3) : ''}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** The last segment of a "/"-separated topic name. */
export function leafName(name: string): string {
  const i = name.lastIndexOf('/');
  return i >= 0 ? name.slice(i + 1) : name;
}
