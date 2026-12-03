/**
 * Shot statistics (PRACTICE-MATCH-SPEC §4.10, item 7b plan S9): `makeRates(shots, {binIn: 6, bandV: 0.5})` gives the
 * overall make rate, rates per distance bin and per battery band, and counts per result word. Used by the shot log
 * (overall rate only), the analytics view (T25), the game value card (§4.13), and MECHANISM-TOOLS-SPEC T32 (the shot
 * table's evidence column and "promote this bin to a row").
 *
 * Result ids resolve in the pack's vocabulary first, then in the generic one (score, high, low, and miss), so shots
 * stored before season packs keep counting. A hit from outside the launch area is still a hit (never a miss); it is also
 * counted in `penalized`.
 *
 * Pure and node-importable (node --test): type-only imports from @shared, runtime imports with the .ts extension.
 */
import type { ResultVocab, SeasonPack } from '@shared/season';
import { GENERIC_RESULTS, resultsFor } from '../../shared/season.ts';

/** The fields a shot needs for statistics (a subset of the shot log's record). */
export interface StatShot {
  /** Result id from a vocabulary; '' (or absent) = no result chosen yet. */
  result?: string | null;
  /** Taped distance (in), preferred over the robot's range when written down. */
  tapedIn?: number | null;
  /** The robot's range (in) when recorded. */
  rangeIn?: number | null;
  batteryV?: number | null;
  legal?: boolean | null;
}

export interface RateCell {
  /** Shots with a known result. */
  n: number;
  hits: number;
  /** hits ÷ n, or null when n is 0. */
  rate: number | null;
}

export interface DistanceBin extends RateCell {
  fromIn: number;
  toIn: number;
  /** "36–42 in". */
  label: string;
}

export interface BatteryBand extends RateCell {
  fromV: number;
  toV: number;
  /** "12.0–12.5 V". */
  label: string;
}

export interface ResultCount {
  id: string;
  label: string;
  symbol: string;
  hit: boolean;
  count: number;
  /** True when the id came from the generic vocabulary while a pack was active (an older shot). */
  generic: boolean;
}

export interface ShotRates {
  overall: RateCell;
  /** Ascending; only bins that have shots. Shots with no distance are left out (`noDistance`). */
  byDistance: DistanceBin[];
  /** Ascending; only bands that have shots. Shots with no battery reading are left out (`noBattery`). */
  byBattery: BatteryBand[];
  /** Per result word: the active vocabulary in its order (zeros included), then generic words that older shots used. */
  counts: ResultCount[];
  /** Shots with no result yet. */
  unrated: number;
  /** Shots whose result id is in neither vocabulary (left out of the rates). */
  unknown: number;
  /** Hits from outside the launch area (`legal === false`); still counted as hits. */
  penalized: number;
  noDistance: number;
  noBattery: number;
}

export interface RateOptions {
  /** Distance bin width (in). Default 6. */
  binIn?: number;
  /** Battery band width (V). Default 0.5. */
  bandV?: number;
  /** The active pack (its `results`), or null for the generic vocabulary. */
  pack?: SeasonPack | null;
}

export const DEFAULT_BIN_IN = 6;
export const DEFAULT_BAND_V = 0.5;

/**
 * A stored result id in the active vocabulary, else in the generic one (older shots); null for '' and unknown ids.
 * `generic` is true when the generic vocabulary answered while the active one is a pack's.
 */
export function resolveResult(id: string | null | undefined, results: readonly ResultVocab[]): { vocab: ResultVocab; generic: boolean } | null {
  if (!id) return null;
  const own = results.find((r) => r.id === id);
  if (own) return { vocab: own, generic: false };
  const gen = GENERIC_RESULTS.find((r) => r.id === id);
  return gen ? { vocab: gen, generic: results !== GENERIC_RESULTS } : null;
}

/** The distance a shot was taken from: the taped distance when written down, else the robot's range; null when neither. */
export function shotDistance(s: StatShot): number | null {
  if (typeof s.tapedIn === 'number' && Number.isFinite(s.tapedIn)) return s.tapedIn;
  if (typeof s.rangeIn === 'number' && Number.isFinite(s.rangeIn)) return s.rangeIn;
  return null;
}

/** "7 of 10 (70%)", or "No shots" when the cell is empty. */
export function rateText(c: RateCell): string {
  if (!c.n || c.rate === null) return 'No shots';
  return `${c.hits} of ${c.n} (${Math.round(c.rate * 100)}%)`;
}

const cell = (): RateCell => ({ n: 0, hits: 0, rate: null });
const add = (c: RateCell, hit: boolean) => {
  c.n++;
  if (hit) c.hits++;
};
const finish = <T extends RateCell>(c: T): T => {
  c.rate = c.n ? c.hits / c.n : null;
  return c;
};
/** Bin index for a value; the tiny nudge keeps 12.5 / 0.5 from landing in the band below through rounding. */
const binOf = (v: number, w: number) => Math.floor(v / w + 1e-9);
const trim = (n: number) => Number(n.toFixed(6));

export function makeRates(shots: readonly StatShot[], opts: RateOptions = {}): ShotRates {
  const binIn = opts.binIn && opts.binIn > 0 ? opts.binIn : DEFAULT_BIN_IN;
  const bandV = opts.bandV && opts.bandV > 0 ? opts.bandV : DEFAULT_BAND_V;
  const results = resultsFor(opts.pack ?? null);
  const overall = cell();
  const bins = new Map<number, RateCell>();
  const bands = new Map<number, RateCell>();
  const counts = new Map<string, ResultCount>();
  for (const r of results) counts.set(r.id, { id: r.id, label: r.label, symbol: r.symbol, hit: r.hit, count: 0, generic: false });
  let unrated = 0;
  let unknown = 0;
  let penalized = 0;
  let noDistance = 0;
  let noBattery = 0;

  for (const s of shots) {
    if (!s.result) {
      unrated++;
      continue;
    }
    const res = resolveResult(s.result, results);
    if (!res) {
      unknown++;
      continue;
    }
    const { vocab, generic } = res;
    let c = counts.get(vocab.id);
    if (!c) {
      c = { id: vocab.id, label: vocab.label, symbol: vocab.symbol, hit: vocab.hit, count: 0, generic };
      counts.set(vocab.id, c);
    }
    c.count++;
    const hit = vocab.hit;
    if (hit && s.legal === false) penalized++;
    add(overall, hit);
    const d = shotDistance(s);
    if (d === null) noDistance++;
    else {
      const k = binOf(d, binIn);
      if (!bins.has(k)) bins.set(k, cell());
      add(bins.get(k)!, hit);
    }
    if (typeof s.batteryV === 'number' && Number.isFinite(s.batteryV)) {
      const k = binOf(s.batteryV, bandV);
      if (!bands.has(k)) bands.set(k, cell());
      add(bands.get(k)!, hit);
    } else noBattery++;
  }

  const byDistance = [...bins.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, c]) => {
      const fromIn = trim(k * binIn);
      const toIn = trim((k + 1) * binIn);
      return finish({ ...c, fromIn, toIn, label: `${fromIn}–${toIn} in` });
    });
  // One decimal for 0.5 V bands; two when the band width needs it (0.25 V).
  const vDigits = Math.abs(bandV * 10 - Math.round(bandV * 10)) < 1e-9 ? 1 : 2;
  const byBattery = [...bands.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, c]) => {
      const fromV = trim(k * bandV);
      const toV = trim((k + 1) * bandV);
      return finish({ ...c, fromV, toV, label: `${fromV.toFixed(vDigits)}–${toV.toFixed(vDigits)} V` });
    });
  return { overall: finish(overall), byDistance, byBattery, counts: [...counts.values()], unrated, unknown, penalized, noDistance, noBattery };
}
