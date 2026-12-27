// The shot log as the shot table reads it, and its distance bins: which bin has scored well enough to become a row.
import { resultsFor, type SeasonPack } from '@shared/season';
import { DEFAULT_BIN_IN, makeRates, resolveResult, shotDistance, type DistanceBin, type StatShot } from '../../practice/shotStats';
import { median } from '../../tuning/burst';
import { SHOT_TABLE_DEFAULTS, type ShotRow } from '../../tuning/shotTable';
import { DEFAULT_SPEED_UNITS, roundSpeed, speedScale } from '../../tuning/speedUnits';

/** The shot log fields the table reads: the statistics fields plus when the shot was taken and its target speed. */
export interface LogShot extends StatShot {
  time: number;
  targetTps: number | null;
  /** The unit of targetTps; missing in shots that 1.9.25 and older recorded. */
  speedUnit?: string;
}

/** The shots whose speed is in the table's unit: a speed in another one would be a wrong row. */
export const shotsInUnit = (shots: readonly LogShot[], units: string): LogShot[] =>
  shots.filter((s) => s.targetTps === null || !s.speedUnit || s.speedUnit === units);

export const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The stored shot log as LogShots (anything that is not a shot is skipped; older shots load as they are). */
export function logShots(raw: unknown): LogShot[] {
  if (!Array.isArray(raw)) return [];
  const out: LogShot[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
    const s = r as Record<string, unknown>;
    const time = finite(s.time) ?? finite(s.id);
    if (time === null) continue;
    out.push({
      time,
      result: typeof s.result === 'string' ? s.result : '',
      rangeIn: finite(s.rangeIn),
      tapedIn: finite(s.tapedIn),
      targetTps: finite(s.targetTps),
      ...(typeof s.speedUnit === 'string' && s.speedUnit ? { speedUnit: s.speedUnit } : {}),
      batteryV: finite(s.batteryV),
      legal: typeof s.legal === 'boolean' ? s.legal : null,
    });
  }
  return out;
}

/**
 * "Promote this bin to a row" needs at least PROMOTE_MIN_SHOTS rated shots in the bin, and at least PROMOTE_MIN_RATE of
 * them scored, since the current setup was set.  Kinetic design values chosen from the binomial odds, not sourced: a
 * distance that truly scores half its shots reaches 8 of 10 only about 5% of the time (56 of 1024 outcomes), while one
 * that truly scores 90% reaches it about 93% of the time, so a promoted row is very rarely a lucky streak.
 */
export const PROMOTE_MIN_SHOTS = 10;
export const PROMOTE_MIN_RATE = 0.8;

export type BinStatus = 'ready' | 'stale' | 'few' | 'low' | 'noSpeed' | 'inTable';

export interface ShotBin {
  fromIn: number;
  toIn: number;
  /** "36–42 in", as the shot log labels it. */
  label: string;
  /** Rated shots since the current setup was set, and how many scored. */
  n: number;
  hits: number;
  rate: number | null;
  /** Rated shots from before the current setup (they never count toward promoting). */
  older: number;
  /** The row a promotion writes: the median distance (0.5 in) and target speed (the robot's units) of the scoring shots. */
  d: number | null;
  v: number | null;
  /** Median battery volts of the scoring shots (null without readings). */
  batteryV: number | null;
  status: BinStatus;
  /** The row a promotion replaces (index in the sorted rows), or -1 when it adds a row. */
  row: number;
  /** One plain sentence: why the bin can or cannot become a row. */
  why: string;
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * The shot log's distance bins (the same bins and counts as `makeRates`) for the table: shots from before the current
 * setup (`setupAt`) count apart, as older; a bin with only older shots is stale.  A bin is ready to promote when it has
 * PROMOTE_MIN_SHOTS rated shots since the setup, scores PROMOTE_MIN_RATE or better, its scoring shots recorded a target
 * speed, and the table does not already hold that speed at that distance (`rows` sorted by distance).
 */
export function shotBins(
  log: readonly LogShot[],
  rows: readonly ShotRow[],
  opts: { pack?: SeasonPack | null; setupAt?: number | null; replaceWithin?: number; binIn?: number; units?: string } = {},
): ShotBin[] {
  const binIn = opts.binIn && opts.binIn > 0 ? opts.binIn : DEFAULT_BIN_IN;
  const pack = opts.pack ?? null;
  const since = opts.setupAt ?? null;
  const within = opts.replaceWithin ?? SHOT_TABLE_DEFAULTS.replaceWithin;
  const units = opts.units ?? DEFAULT_SPEED_UNITS;
  const shots = shotsInUnit(log, units);
  const digits = speedScale(units).digits;
  const results = resultsFor(pack);
  const fresh = since === null ? [...shots] : shots.filter((s) => s.time >= since);
  const old = since === null ? [] : shots.filter((s) => s.time < since);
  const key = (b: DistanceBin) => Math.round(b.fromIn / binIn);
  const bins = new Map<number, { fresh?: DistanceBin; old?: DistanceBin }>();
  for (const b of makeRates(fresh, { binIn, pack }).byDistance) bins.set(key(b), { fresh: b });
  for (const b of makeRates(old, { binIn, pack }).byDistance) bins.set(key(b), { ...bins.get(key(b)), old: b });
  return [...bins.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, e]) => {
      const ref = (e.fresh ?? e.old)!;
      const n = e.fresh?.n ?? 0;
      const hits = e.fresh?.hits ?? 0;
      const rate = e.fresh?.rate ?? null;
      const older = e.old?.n ?? 0;
      // the scoring shots of this bin since the setup (the same bin rule as makeRates: floor(d / width))
      const scoring = fresh.filter((s) => {
        const d = shotDistance(s);
        return d !== null && Math.floor(d / binIn + 1e-9) === k && !!resolveResult(s.result, results)?.vocab.hit;
      });
      const dMid = median(scoring.map((s) => shotDistance(s)!));
      const vMid = median(scoring.map((s) => s.targetTps).filter((v): v is number => v !== null && v > 0));
      const bMid = median(scoring.map((s) => s.batteryV).filter((v): v is number => typeof v === 'number' && Number.isFinite(v)));
      const d = dMid === null ? null : Math.round(dMid * 2) / 2;
      const v = vMid === null ? null : roundSpeed(vMid, digits);
      let row = -1;
      if (d !== null) {
        let gap = Infinity;
        rows.forEach((r, i) => {
          const g = Math.abs(r.d - d);
          if (g < gap) {
            gap = g;
            row = i;
          }
        });
        if (gap > within) row = -1;
      }
      let status: BinStatus;
      let why: string;
      if (!n && older) {
        status = 'stale';
        why = `${older === 1 ? 'The one shot here is' : `All ${older} shots here are`} from before the setup changed. Shoot this distance again.`;
      } else if (n < PROMOTE_MIN_SHOTS) {
        status = 'few';
        why = `Needs ${PROMOTE_MIN_SHOTS} shots since the setup changed; it has ${n}.`;
      } else if ((rate ?? 0) < PROMOTE_MIN_RATE - 1e-9) {
        status = 'low';
        why = `Scores ${pct(rate ?? 0)}; a row needs ${pct(PROMOTE_MIN_RATE)} or better.`;
      } else if (d === null || v === null) {
        status = 'noSpeed';
        why = 'The scoring shots have no target speed recorded.';
      } else if (row >= 0 && Math.abs(rows[row].v - v) < 0.5 / 10 ** digits) {
        status = 'inTable';
        why = `Row ${row + 1} already has ${v} ${units} near ${d} in.`;
      } else {
        status = 'ready';
        why = row >= 0 ? `Replaces row ${row + 1} (${rows[row].d} in, ${rows[row].v} ${units}) with ${d} in, ${v} ${units}.` : `Adds a row: ${d} in, ${v} ${units}.`;
      }
      return { fromIn: ref.fromIn, toIn: ref.toIn, label: ref.label, n, hits, rate, older, d, v, batteryV: bMid, status, row, why };
    });
}
