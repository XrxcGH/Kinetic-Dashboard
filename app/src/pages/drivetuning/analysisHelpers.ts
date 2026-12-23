// Shared by the Drive Tuning analyzers: reading a run's values and columns, value text, and building a result.
// Pure: node tests import it, so runtime imports use .ts suffixes.
import type { DriveTestKind } from '@shared/protocol';
import { NOMINAL_VOLTS } from '../../tuning/drive/units.ts';
import type { CatalogCheck, TestAnalysis, TestRun } from './analysisTypes.ts';

/** One column of the sample rows by name, or null when the robot did not send it. */
export function column(run: Pick<TestRun, 'columns' | 'rows'>, name: string): number[] | null {
  const i = run.columns ? run.columns.indexOf(name) : -1;
  if (i < 0) return null;
  return run.rows.map((r) => (i < r.length ? r[i] : NaN));
}

export function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : NaN;
}
export function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
/** A list of objects (trials, passes, marks); empty when the robot did not send it. */
export function objs(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.map(obj) : [];
}
export function nums(v: unknown): number[] {
  return Array.isArray(v) ? v.map(num) : [];
}
export const finite = Number.isFinite;

/** Significant-figure text for a value ("0.0153", "61.2", "12,345"); "n/a" for a non-number. */
export function fmtValue(v: unknown, sig = 4): string {
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v;
  if (typeof v !== 'number' || !finite(v)) return 'n/a';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1000) return v.toFixed(0);
  const digits = Math.max(0, sig - 1 - Math.floor(Math.log10(a)));
  return Number(v.toFixed(Math.min(digits, 8))).toString();
}

/** A percentage with one decimal ("1.2%"). */
export function fmtPct(fraction: number): string {
  return finite(fraction) ? `${(fraction * 100).toFixed(1)}%` : 'n/a';
}

export function analysis(test: DriveTestKind, partial: Partial<TestAnalysis>): TestAnalysis {
  const values = partial.values ?? [];
  const ok = partial.ok ?? true;
  const notes = [...(partial.notes ?? [])];
  // A run that finished but measures nothing this library stores (Pedro's DECEL on a Road Runner robot) is still a
  // good run: say so instead of refusing it.
  if (ok && values.length === 0 && !partial.reason && !REPORT_ONLY.has(test)) notes.push(NO_TARGET_NOTE);
  return {
    test,
    ok,
    reason: partial.reason ?? null,
    values,
    produces: partial.produces ?? [],
    notes,
    warnings: partial.warnings ?? [],
    scatter: partial.scatter,
    ...(partial.checks?.length ? { checks: partial.checks } : {}),
    canon: partial.canon ?? {},
  };
}

/** One line for a catalog check that is not flagged (a flagged one is in the warnings). */
export function catalogCheckText(c: CatalogCheck): string {
  const u = c.units ? ` ${c.units}` : '';
  if (c.units === 'in/s') {
    return `${c.label}: ${fmtValue(c.measured, 4)}${u}, ${fmtPct(c.measured / c.catalog)} of the free speed ${fmtValue(c.catalog, 4)}${u} from ${c.basis} (catalog).`;
  }
  return `${c.label}: ${fmtValue(c.measured, 4)}${u}; ${c.basis} gives ${fmtValue(c.catalog, 4)} (catalog, ${c.diff >= 0 ? '+' : ''}${fmtPct(c.diff)}).`;
}

/** The note on a finished run whose numbers this library has no place for. */
export const NO_TARGET_NOTE = 'This library has no setting for this number, so nothing is written. The result is kept for reference and for later tests.';

/** Tests whose result is a report, not a value: no NO_TARGET_NOTE when they give none. */
const REPORT_ONLY = new Set<DriveTestKind>(['ODOMETRY_CHECK', 'LOCALIZATION', 'FEEDBACK', 'PIDF_LOOP', 'PREDICTIVE_BRAKE', 'CENTRIPETAL', 'OCTOQUAD']);

export function refused(test: DriveTestKind, reason: string, extra: Partial<TestAnalysis> = {}): TestAnalysis {
  return analysis(test, { ...extra, ok: false, reason, values: [] });
}

export const RR = "Road Runner's fit, written";
export const PEDRO = "Pedro's estimator, written";
export const KINETIC = "Kinetic's fit, written";
export const KINETIC_SUGGEST = "Kinetic's suggestion";

/** The robot's own refusal or stop, when the run did not finish. */
export function runFailed(run: TestRun): string | null {
  if (run.ok) return null;
  const msg = (run.message || (typeof run.values.error === 'string' ? run.values.error : '') || '').trim();
  return msg || 'The test did not finish.';
}

/** The motor power columns the robot sent (p0, p1, ...). */
export function powerColumns(run: TestRun): number[][] {
  const ps: number[][] = [];
  for (let i = 0; i < 8; i++) {
    const c = column(run, `p${i}`);
    if (!c) break;
    ps.push(c);
  }
  return ps;
}

/** Applied volts per row: the mean of the given power columns (signed) × the battery voltage. */
export function appliedVolts(run: TestRun, n: number, pick: (p: number[]) => number): number[] | null {
  const vb = column(run, 'vbatt');
  const ps = powerColumns(run);
  if (!vb || ps.length === 0) return null;
  const out: number[] = new Array(n);
  for (let r = 0; r < n; r++) {
    const row = ps.map((c) => c[r]);
    const v = finite(vb[r]) && vb[r] > 0 ? vb[r] : NOMINAL_VOLTS;
    out[r] = pick(row) * v;
  }
  return out;
}

export const maxPower = (p: number[]) => Math.max(0, ...p.filter(finite));
export const meanAbs = (p: number[]) => {
  const f = p.filter(finite);
  return f.length ? f.reduce((s, x) => s + Math.abs(x), 0) / f.length : NaN;
};

/**
 * How many rows there are up to the last one with power. The robot keeps recording at zero power while it coasts and
 * the review prompt waits (up to 20 s); those rows are not part of the test.
 */
export function poweredEnd(run: TestRun): number {
  const ps = (run.columns ?? []).flatMap((c, i) => (/^p\d$/.test(c) ? [i] : []));
  if (!ps.length) return run.rows.length;
  let end = run.rows.length;
  while (end > 0 && !ps.some((i) => Math.abs(run.rows[end - 1][i]) > 0)) end--;
  return end;
}

/** Rows to leave out of a ramp fit: RR drops the first sample and the last two of the ramp, which stops at row `end`. */
export function trimMask(n: number, end: number): boolean[] {
  return Array.from({ length: n }, (_, i) => i === 0 || i >= end - 2);
}

/** Scatter x values without the rows a fit always leaves out, so the plot's own fit uses the same samples. */
export function plotted(x: readonly number[], left: readonly boolean[]): number[] {
  return x.map((v, i) => (left[i] ? NaN : v));
}

/** Combines a trim mask and the student's exclusion (either may be shorter: missing = kept). */
export function mergeMask(a: boolean[], b: ArrayLike<boolean> | undefined): boolean[] {
  return a.map((v, i) => v || !!(b && b[i]));
}

export function sign(v: unknown): number {
  const n = num(v);
  return n > 0 ? 1 : n < 0 ? -1 : 0;
}

/** Feedforward in the Kinetic follower's units (power per in/s, or volts when the project is in volts mode). */
export function kineticFf(voltsValue: number, units: 'power' | 'volts' | undefined): number {
  return units === 'volts' ? voltsValue : voltsValue / NOMINAL_VOLTS;
}
export function kineticFfUnits(base: 'per in/s' | 'per in/s²' | '', units: 'power' | 'volts' | undefined): string {
  const u = units === 'volts' ? 'V' : 'power';
  return base ? `${u} ${base}` : u;
}

/** The finished trials of a braking test: speed at the cut, and the distance or angle to the stop. */
export function brakeTrials(run: TestRun, speedKey: string, distKey: string) {
  return objs(run.values.trials)
    .map((tr) => ({ speed: Math.abs(num(tr[speedKey])), distance: Math.abs(num(tr[distKey])), end: tr.endReason }))
    .filter((t) => finite(t.speed) && finite(t.distance) && t.speed > 0);
}
