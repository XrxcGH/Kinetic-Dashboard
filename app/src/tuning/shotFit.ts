// The shot table model (MECHANISM-TOOLS-SPEC §4.7.4, plan item 10 S35; T32's pure part). The robot-side runtime stays
// `shotTable.ts`'s clamped straight-line interpolation (`velocityAt`, `inRange`), which matches the robot's table. Added
// here: extra output columns (for example a hood position) interpolated the same way, per-row battery volts and evidence
// (shots and hits near the row, from the shot log through `practice/shotStats.ts`), a hardware setup tag (compression,
// wheel, and hood) that marks rows stale after a change, linear and quadratic fits with residuals and leave-one-out error
// (advisory only: the robot never uses them), a warning when rows were captured at very different battery volts (the
// threshold is stated in the warning), and an FTCLib or SolversLib InterpLUT export that keeps every lookup strictly
// inside the first and last rows (InterpLUT refuses a value at or beyond its ends; §4.2.3).
//
// A table row is the robot's double[] `{distance, speed, extra outputs...}`; battery, evidence, and setup live in the app.
// `shotTable.ts` re-exports this module, so UI code imports from there. Pure and node-importable (node --test).
import { olsFit } from './characterize/fit.ts';
import { DEFAULT_BAND_V, DEFAULT_BIN_IN, makeRates, resolveResult, shotDistance, type RateOptions, type StatShot } from '../practice/shotStats.ts';
import { resultsFor } from '../../shared/season.ts';

/** The hardware a row was captured on. Free text per field (for example compression "1.5 in", wheel "gray 72A"). */
export interface ShotSetup {
  compression?: string | null;
  wheel?: string | null;
  hood?: string | null;
}

export const SETUP_FIELDS = ['compression', 'wheel', 'hood'] as const;
export type SetupField = (typeof SETUP_FIELDS)[number];

/** Plain names for the setup fields (sentence case, for "Changed: wheel"). */
export const SETUP_LABEL: Record<SetupField, string> = { compression: 'compression', wheel: 'wheel', hood: 'hood' };

/** One shot table row with the app-side extras. `d` and `v` as in `ShotRow` (inches, ticks/s). */
export interface ShotTableRow {
  d: number;
  v: number;
  /** Extra output columns after the speed, in the table's column order (NaN where a row is missing one). */
  out?: number[];
  /** Battery volts when the row was captured (null when unknown). */
  batteryV?: number | null;
  /** The setup the row was captured on (null when untagged). */
  setup?: ShotSetup | null;
}

// ---------------------------------------------------------------------------------------------- value and columns

/** A double[][] tunable value as rows with every column: {d, v, out: the rest}. Bad cells are NaN (the editor flags
 *  them). A row with no extra cells has no `out`. */
export function parseTableValue(value: unknown): ShotTableRow[] {
  if (!Array.isArray(value)) return [];
  return value.map((r) => {
    if (!Array.isArray(r)) return { d: NaN, v: NaN };
    const row: ShotTableRow = { d: Number(r[0]), v: Number(r[1]) };
    if (r.length > 2) row.out = r.slice(2).map(Number);
    return row;
  });
}

/** The number of extra output columns of a table (the widest row's). */
export function outputCount(rows: readonly ShotTableRow[]): number {
  let n = 0;
  for (const r of rows) n = Math.max(n, r.out?.length ?? 0);
  return n;
}

/** Rows back to the robot's double[][]: [d, v, ...outputs], each row padded to the table's width with NaN (which the
 *  editor flags before sending). */
export function tableValue(rows: readonly ShotTableRow[]): number[][] {
  const w = outputCount(rows);
  return rows.map((r) => {
    const out = r.out ?? [];
    return [r.d, r.v, ...Array.from({ length: w }, (_, i) => (i < out.length ? out[i] : NaN))];
  });
}

/** Column `c` of a row: 'v' for the speed, or the index of an extra output. */
function cell(r: ShotTableRow, c: 'v' | number): number {
  return c === 'v' ? r.v : (r.out?.[c] ?? NaN);
}

/**
 * Clamped straight-line interpolation of one column at distance d (rows sorted by distance), exactly like
 * `velocityAt` for the speed: the first row's value at or before it, the last row's at or after it. NaN for no rows.
 */
export function columnAt(rows: readonly ShotTableRow[], d: number, column: 'v' | number = 'v'): number {
  if (!rows.length) return NaN;
  if (d <= rows[0].d) return cell(rows[0], column);
  const last = rows.length - 1;
  if (d >= rows[last].d) return cell(rows[last], column);
  let i = 1;
  while (rows[i].d < d) i++;
  const t = (d - rows[i - 1].d) / (rows[i].d - rows[i - 1].d);
  const a = cell(rows[i - 1], column);
  return a + t * (cell(rows[i], column) - a);
}

/** The speed and every extra output at distance d, each interpolated the same way. */
export function outputsAt(rows: readonly ShotTableRow[], d: number): { v: number; out: number[] } {
  const w = outputCount(rows);
  return { v: columnAt(rows, d, 'v'), out: Array.from({ length: w }, (_, i) => columnAt(rows, d, i)) };
}

// ---------------------------------------------------------------------------------------------- evidence

export interface RowEvidence {
  /** Shots with a result whose distance is nearest this row and within `withinIn`. */
  n: number;
  hits: number;
  rate: number | null;
  /** Median battery volts of those shots (null without readings). */
  batteryV: number | null;
}

/**
 * Evidence per row from the shot log: each rated shot counts for the nearest row only, when it is within `withinIn`
 * inches (default half of the shot log's distance bin, 3 in). Results resolve through `makeRates` (the pack's words, then
 * the generic ones), so the counts match the shot log's.
 */
export function rowEvidence(
  rows: readonly ShotTableRow[],
  shots: readonly StatShot[],
  opts: { withinIn?: number; pack?: RateOptions['pack'] } = {},
): RowEvidence[] {
  const within = opts.withinIn ?? DEFAULT_BIN_IN / 2;
  const mine: StatShot[][] = rows.map(() => []);
  for (const s of shots) {
    const d = shotDistance(s);
    if (d === null) continue;
    let best = -1;
    let gap = Infinity;
    rows.forEach((r, i) => {
      const g = Math.abs(r.d - d);
      if (g < gap) {
        gap = g;
        best = i;
      }
    });
    if (best >= 0 && gap <= within) mine[best].push(s);
  }
  const results = resultsFor(opts.pack ?? null);
  return mine.map((list) => {
    const rates = makeRates(list, { pack: opts.pack ?? null });
    // the same shots the counts use: a result that resolves in the pack's or the generic words
    const volts = list
      .filter((s) => !!resolveResult(s.result, results) && typeof s.batteryV === 'number' && Number.isFinite(s.batteryV))
      .map((s) => s.batteryV as number)
      .sort((a, b) => a - b);
    const mid = volts.length ? (volts.length % 2 ? volts[(volts.length - 1) / 2] : (volts[volts.length / 2 - 1] + volts[volts.length / 2]) / 2) : null;
    return { n: rates.overall.n, hits: rates.overall.hits, rate: rates.overall.rate, batteryV: mid };
  });
}

/** A row's battery volts: the one captured with the row, else the median of its evidence, else null. */
export function rowBattery(row: ShotTableRow, evidence?: RowEvidence | null): number | null {
  if (typeof row.batteryV === 'number' && Number.isFinite(row.batteryV)) return row.batteryV;
  return evidence?.batteryV ?? null;
}

// ---------------------------------------------------------------------------------------------- setup and stale rows

export type RowSetupStatus = 'current' | 'stale' | 'untagged';

export interface RowStatus {
  status: RowSetupStatus;
  /** The setup fields that differ from the current setup (stale rows only). */
  changed: SetupField[];
}

const norm = (x: string | null | undefined) => (typeof x === 'string' ? x.trim().replace(/\s+/g, ' ').toLowerCase() : '');

/** True when the setup has at least one non-empty field. */
export function hasSetup(s: ShotSetup | null | undefined): boolean {
  return !!s && SETUP_FIELDS.some((f) => norm(s[f]) !== '');
}

/**
 * A row against the current setup: 'stale' when a field both name differs (case and spacing ignored), 'untagged' when
 * the current setup names fields and the row shares none of them, else 'current'. With no current setup nothing is stale.
 */
export function rowSetupStatus(row: ShotTableRow, current: ShotSetup | null | undefined): RowStatus {
  if (!hasSetup(current)) return { status: 'current', changed: [] };
  let shared = 0;
  const changed: SetupField[] = [];
  for (const f of SETUP_FIELDS) {
    const now = norm(current![f]);
    const then = norm(row.setup?.[f]);
    if (!now || !then) continue;
    shared++;
    if (now !== then) changed.push(f);
  }
  if (changed.length) return { status: 'stale', changed };
  return { status: shared ? 'current' : 'untagged', changed: [] };
}

/** Every row's status against the current setup. */
export function markStale(rows: readonly ShotTableRow[], current: ShotSetup | null | undefined): RowStatus[] {
  return rows.map((r) => rowSetupStatus(r, current));
}

/** "Captured with a different wheel and hood." for a stale row, else null. */
export function staleText(s: RowStatus): string | null {
  if (s.status !== 'stale') return null;
  const names = s.changed.map((f) => SETUP_LABEL[f]);
  const list = names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
  return `Captured with a different ${list}. Check this row again.`;
}

// ---------------------------------------------------------------------------------------------- fits (advisory)

export interface ShotFit {
  ok: boolean;
  /** Plain reason when not ok. */
  reason: string | null;
  degree: 1 | 2;
  /** v = c0 + c1·d + c2·d² in the table's units (c2 = 0 for a line). */
  coef: [number, number, number];
  /** v − fit per row (row order as given). */
  residuals: number[];
  rmse: number;
  r2: number;
  /** Leave-one-out: each row's error when the fit is made without it, and their RMS. Null with too few rows. */
  loo: { errors: number[]; rmse: number } | null;
}

/** A note to show with any fit: the robot follows the table, not the curve. */
export const FIT_NOTE =
  'The fit is only a guide: the robot interpolates in straight lines between rows. Leave-one-out error shows how well the curve predicts a row it did not see.';

/** Value of a fit at d. */
export function fitAt(f: Pick<ShotFit, 'coef'>, d: number): number {
  return f.coef[0] + f.coef[1] * d + f.coef[2] * d * d;
}

function fitOnce(d: number[], v: number[], degree: 1 | 2): { coef: [number, number, number]; ok: boolean; reason: string | null; r2: number } {
  // centered distance keeps the quadratic's columns apart; coefficients are mapped back to d afterward
  const m = d.reduce((a, b) => a + b, 0) / d.length;
  const x = d.map((di) => di - m);
  const cols = degree === 1 ? [x] : [x, x.map((xi) => xi * xi)];
  const r = olsFit(cols, v, { intercept: true });
  if (!r.ok) return { coef: [NaN, NaN, NaN], ok: false, reason: r.reason, r2: NaN };
  const a = r.intercept;
  const b = r.coef[0];
  const c = degree === 2 ? r.coef[1] : 0;
  return { coef: [a - b * m + c * m * m, b - 2 * c * m, c], ok: true, reason: null, r2: r.r2 };
}

/**
 * A linear (degree 1) or quadratic (degree 2) fit of one column against distance, with residuals and leave-one-out
 * error. Needs degree + 2 finite rows (one spare to judge it); leave-one-out needs one more than that.
 */
export function fitShotCurve(rows: readonly ShotTableRow[], degree: 1 | 2, column: 'v' | number = 'v'): ShotFit {
  const use = rows.filter((r) => Number.isFinite(r.d) && Number.isFinite(cell(r, column)));
  const d = use.map((r) => r.d);
  const v = use.map((r) => cell(r, column));
  const need = degree + 2;
  const blank: ShotFit = { ok: false, reason: null, degree, coef: [NaN, NaN, NaN], residuals: rows.map(() => NaN), rmse: NaN, r2: NaN, loo: null };
  if (use.length < need) {
    return { ...blank, reason: `A ${degree === 1 ? 'line' : 'curve'} needs at least ${need} rows to judge it; the table has ${use.length}.` };
  }
  const f = fitOnce(d, v, degree);
  if (!f.ok) return { ...blank, reason: f.reason };
  const residuals = rows.map((r) => (Number.isFinite(r.d) && Number.isFinite(cell(r, column)) ? cell(r, column) - fitAt(f, r.d) : NaN));
  const used = residuals.filter(Number.isFinite);
  const rmse = Math.sqrt(used.reduce((s, e) => s + e * e, 0) / used.length);
  let loo: ShotFit['loo'] = null;
  if (use.length >= need + 1) {
    const errors = use.map((_, i) => {
      const g = fitOnce(d.filter((_, j) => j !== i), v.filter((_, j) => j !== i), degree);
      return g.ok ? v[i] - fitAt(g, d[i]) : NaN;
    });
    const fin = errors.filter(Number.isFinite);
    loo = { errors, rmse: fin.length ? Math.sqrt(fin.reduce((s, e) => s + e * e, 0) / fin.length) : NaN };
  }
  return { ok: true, reason: null, degree, coef: f.coef, residuals, rmse, r2: f.r2, loo };
}

/** Both fits and which predicts unseen rows better (lower leave-one-out RMS; null when it cannot be judged). */
export function compareShotFits(
  rows: readonly ShotTableRow[],
  column: 'v' | number = 'v',
): { linear: ShotFit; quadratic: ShotFit; better: 1 | 2 | null } {
  const linear = fitShotCurve(rows, 1, column);
  const quadratic = fitShotCurve(rows, 2, column);
  let better: 1 | 2 | null = null;
  if (linear.loo && Number.isFinite(linear.loo.rmse)) better = 1;
  if (quadratic.loo && Number.isFinite(quadratic.loo.rmse) && (better === null || quadratic.loo.rmse < linear.loo!.rmse)) better = 2;
  return { linear, quadratic, better };
}

// ---------------------------------------------------------------------------------------------- battery spread

/**
 * Rows captured more than this many volts apart get a warning: two of the shot log's 0.5 V battery bands
 * (`DEFAULT_BAND_V`). A flywheel's top speed scales with the battery (about 8% less headroom at 12 V than at 13 V), so a
 * speed found on a tired battery recovers more slowly between shots on a full one, and the reverse. Kinetic design value.
 */
export const BATTERY_SPREAD_V = 2 * DEFAULT_BAND_V;

export interface BatterySpread {
  /** Rows with a battery reading. */
  n: number;
  min: number | null;
  max: number | null;
  spread: number | null;
  threshold: number;
  warn: boolean;
  /** The warning (with the threshold stated), or null. */
  text: string | null;
}

/** The battery spread over the rows (their own volts, else their evidence's median). */
export function batterySpread(rows: readonly ShotTableRow[], evidence?: readonly (RowEvidence | null | undefined)[]): BatterySpread {
  const volts = rows.map((r, i) => rowBattery(r, evidence?.[i])).filter((x): x is number => x !== null);
  const out: BatterySpread = { n: volts.length, min: null, max: null, spread: null, threshold: BATTERY_SPREAD_V, warn: false, text: null };
  if (volts.length < 2) return out;
  out.min = Math.min(...volts);
  out.max = Math.max(...volts);
  out.spread = out.max - out.min;
  out.warn = out.spread > BATTERY_SPREAD_V + 1e-9;
  if (out.warn) {
    out.text =
      `Rows were captured between ${out.min.toFixed(1)} V and ${out.max.toFixed(1)} V, a ${out.spread.toFixed(1)} V spread ` +
      `(Kinetic warns over ${BATTERY_SPREAD_V.toFixed(1)} V). Check the rows from the lowest battery again on a charged one.`;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------- InterpLUT export

export interface LutExport {
  ok: boolean;
  reason: string | null;
  /** One `lut.add(d, value);` per row, sorted by distance. */
  lines: string[];
  /** The lines plus `lut.createLUT();`. */
  java: string;
  /** Lookups must stay in [queryMin, queryMax], strictly inside the first and last rows. */
  queryMin: number;
  queryMax: number;
  /** The clamped lookup to paste where the code reads the table. */
  getJava: string;
  /** Plain note for the export card. */
  note: string;
}

/** A Java double literal: up to `digits` decimals, trailing zeros dropped, always with a decimal point. */
export function javaDouble(x: number, digits = 4): string {
  const s = Number(x.toFixed(digits)).toString();
  return /[.eE]/.test(s) ? s : `${s}.0`;
}

/**
 * The table as FTCLib or SolversLib InterpLUT calls for one column (default the speed), with the lookup clamped to
 * strictly inside the first and last rows (InterpLUT refuses a value at or beyond its ends): the margin is 0.01 in, or a
 * quarter of the smallest row gap when rows are closer than 0.04 in. Refused with a reason for fewer than two rows,
 * a missing value, or two rows at the same distance.
 */
export function lutExport(
  rows: readonly ShotTableRow[],
  opts: { column?: 'v' | number; variable?: string; distance?: string } = {},
): LutExport {
  const column = opts.column ?? 'v';
  const lut = opts.variable ?? 'lut';
  const dist = opts.distance ?? 'distanceIn';
  const sorted = [...rows].sort((a, b) => a.d - b.d);
  const fail = (reason: string): LutExport => ({ ok: false, reason, lines: [], java: '', queryMin: NaN, queryMax: NaN, getJava: '', note: '' });
  if (sorted.length < 2) return fail('An InterpLUT needs at least two rows.');
  // the distances as written into the Java (4 decimals), so the duplicate check and the margin match what InterpLUT sees
  const ds = sorted.map((r) => Number(javaDouble(r.d)));
  for (let i = 0; i < sorted.length; i++) {
    if (!Number.isFinite(sorted[i].d) || !Number.isFinite(cell(sorted[i], column))) return fail(`Row ${i + 1} (by distance) is missing a value.`);
    if (i > 0 && !(ds[i] > ds[i - 1])) return fail(`Two rows are at ${javaDouble(sorted[i].d)} in. Keep one of them.`);
  }
  let gap = Infinity;
  for (let i = 1; i < ds.length; i++) gap = Math.min(gap, ds[i] - ds[i - 1]);
  const margin = Math.min(0.01, gap / 4);
  const first = ds[0];
  const last = ds[ds.length - 1];
  const queryMin = first + margin;
  const queryMax = last - margin;
  const lines = sorted.map((r, i) => `${lut}.add(${javaDouble(ds[i])}, ${javaDouble(cell(r, column))});`);
  const lo = javaDouble(queryMin, 6);
  const hi = javaDouble(queryMax, 6);
  return {
    ok: true,
    reason: null,
    lines,
    java: [...lines, `${lut}.createLUT();`].join('\n'),
    queryMin,
    queryMax,
    getJava: `${lut}.get(Math.max(${lo}, Math.min(${hi}, ${dist})))`,
    note: `InterpLUT refuses a distance at or beyond its first and last rows, so clamp each lookup to ${lo} to ${hi} in, strictly inside them.`,
  };
}
