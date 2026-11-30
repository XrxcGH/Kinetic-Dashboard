// Value formatting shared by widgets and pages.

export interface NumberFormat {
  /** Digits after the decimal point; undefined = automatic (up to 3 significant decimals). */
  precision?: number;
  units?: string;
}

export function formatNumber(n: number, precision?: number): string {
  if (!Number.isFinite(n)) return Number.isNaN(n) ? 'NaN' : n > 0 ? '∞' : '-∞';
  if (precision != null && precision >= 0) return n.toFixed(Math.min(precision, 10));
  if (Number.isInteger(n)) return String(n);
  const abs = Math.abs(n);
  if (abs >= 1000) return n.toFixed(1);
  if (abs >= 100) return n.toFixed(2);
  if (abs >= 1) return n.toFixed(3);
  if (abs === 0) return '0';
  if (abs < 0.0001) return n.toExponential(2);
  return n.toFixed(4);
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

/** Short type text for a value (used in the topic tree when no TopicInfo exists). */
export function valueTypeName(v: unknown): string {
  if (Array.isArray(v)) return v.length && typeof v[0] === 'string' ? 'string[]' : typeof v[0] === 'boolean' ? 'boolean[]' : 'double[]';
  if (typeof v === 'number') return 'double';
  return typeof v;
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

/** Local clock time "14:03:22.120" for a Date.now()-style ms value. */
export function formatClock(ms: number, millis = true): string {
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${millis ? '.' + p(d.getMilliseconds(), 3) : ''}`;
}

/** Robot ms -> "12.345 s" */
export function formatRobotTime(ms: number): string {
  return `${(ms / 1000).toFixed(3)} s`;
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
