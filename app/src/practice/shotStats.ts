/**
 * Shot statistics: `makeRates(shots, {binIn: 6, bandV: 0.5})` gives the
 * overall make rate, rates per distance bin and per battery band, and counts per result word. Used by the shot log
 * (overall rate only), the analytics view, the game value card, and MECHANISM-TOOLS-SPEC T32 (the shot
 * table's evidence column and "promote this bin to a row").
 *
 * Result ids resolve in the pack's vocabulary first, then in the generic one (score, high, low, and miss), so shots
 * stored before season packs keep counting. A hit from outside the launch area is still a hit (never a miss); it is also
 * counted in `penalized`.
 *
 * The analytics view builds on `makeRates`: `rateGrid` crosses the distance bins
 * with the battery bands, `ratesByPiece` gives the same rates for each game piece (Queen Bee G6, the piece column filled
 * from the per-element launch count), and `shotAnalytics` returns all three in one call.
 *
 * Pure and node-importable (node --test): type-only imports from @shared, runtime imports with the .ts extension.
 */
import type { ResultVocab, SeasonPack } from '@shared/season';
import { GENERIC_MISSES, GENERIC_RESULTS, parseElementRef, resultsFor } from '../../shared/season.ts';
import { elementText } from './match.ts';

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
  /** The game piece launched: an element id or ref (`pollen`, `nectar:red`) from the launch count's `meta.element`. */
  piece?: string | null;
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
 * A stored result id in the active vocabulary, else a generic miss (short, long, left, or right), else in the generic
 * vocabulary (older shots); null for '' and unknown ids.
 * `generic` is true when the generic vocabulary answered while the active one is a pack's.
 */
export function resolveResult(id: string | null | undefined, results: readonly ResultVocab[]): { vocab: ResultVocab; generic: boolean } | null {
  if (!id) return null;
  const own = results.find((r) => r.id === id);
  if (own) return { vocab: own, generic: false };
  const miss = GENERIC_MISSES.find((r) => r.id === id);
  if (miss) return { vocab: miss, generic: false };
  const gen = GENERIC_RESULTS.find((r) => r.id === id);
  return gen ? { vocab: gen, generic: results !== GENERIC_RESULTS } : null;
}

/** The distance a shot was taken from: the taped distance when written down, else the robot's range; null when neither.  0 is not a distance: older versions stored it when there was no target. */
export function shotDistance(s: StatShot): number | null {
  if (typeof s.tapedIn === 'number' && Number.isFinite(s.tapedIn) && s.tapedIn > 0) return s.tapedIn;
  if (typeof s.rangeIn === 'number' && Number.isFinite(s.rangeIn) && s.rangeIn > 0) return s.rangeIn;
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

const hasBattery = (s: StatShot) => typeof s.batteryV === 'number' && Number.isFinite(s.batteryV);

/** Distance bins crossed with battery bands, on top of `makeRates` (the same bins, bands, labels, and vocabulary). */
export interface RateGrid {
  /** Ascending distance bins (rows) with their totals across the bands. */
  rows: DistanceBin[];
  /** Ascending battery bands (columns) with their totals across the bins. */
  cols: BatteryBand[];
  /** `cells[row][col]`; n 0 and rate null where no shot fell. */
  cells: RateCell[][];
  /** Shots with a known result left out because they have no distance or no battery reading. */
  leftOut: number;
}

/**
 * Make rates per distance bin and battery band together, so a battery effect is not read as a distance effect. Only
 * shots with a known result, a distance, and a battery reading are placed; the others are counted in `leftOut`.
 */
export function rateGrid(shots: readonly StatShot[], opts: RateOptions = {}): RateGrid {
  const binIn = opts.binIn && opts.binIn > 0 ? opts.binIn : DEFAULT_BIN_IN;
  const both = shots.filter((s) => shotDistance(s) !== null && hasBattery(s));
  const all = makeRates(both, opts);
  const rows = all.byDistance;
  const cols = all.byBattery;
  const colOf = new Map(cols.map((c, i) => [c.fromV, i]));
  const groups = new Map<number, StatShot[]>();
  for (const s of both) {
    const k = trim(binOf(shotDistance(s)!, binIn) * binIn);
    const g = groups.get(k);
    if (g) g.push(s);
    else groups.set(k, [s]);
  }
  const cells = rows.map((row) => {
    const line = cols.map(() => cell());
    for (const b of makeRates(groups.get(row.fromIn) ?? [], opts).byBattery) {
      const i = colOf.get(b.fromV);
      if (i !== undefined) line[i] = { n: b.n, hits: b.hits, rate: b.rate };
    }
    return line;
  });
  return { rows, cols, cells, leftOut: makeRates(shots, opts).overall.n - all.overall.n };
}

/** The rates of one game piece. */
export interface PieceRates extends ShotRates {
  /** The stored piece: an element id or ref. */
  piece: string;
  /** "POLLEN", "red NECTAR", or the stored piece when the pack does not name it. */
  label: string;
}

export interface PieceBreakdown {
  /** The pack's elements in its order (red before blue for owned ones), then other pieces A to Z; only pieces with rated shots. */
  pieces: PieceRates[];
  /** Shots with a known result and no piece (no per-element launch count, or a row added by hand). */
  noPiece: number;
}

/** The label of a stored piece: the pack element's label ("POLLEN", "red NECTAR"), else the stored text. */
export function pieceLabel(piece: string, pack?: SeasonPack | null): string {
  const r = parseElementRef(piece);
  return pack && r && pack.elements.some((e) => e.id === r.element) ? elementText(pack, piece) : piece;
}

/** Make rates per game piece (Queen Bee G6): `makeRates` on each piece's shots, with the same options. */
export function ratesByPiece(shots: readonly StatShot[], opts: RateOptions = {}): PieceBreakdown {
  const pack = opts.pack ?? null;
  const groups = new Map<string, StatShot[]>();
  const none: StatShot[] = [];
  for (const s of shots) {
    const p = typeof s.piece === 'string' ? s.piece.trim() : '';
    if (!p) {
      none.push(s);
      continue;
    }
    const g = groups.get(p);
    if (g) g.push(s);
    else groups.set(p, [s]);
  }
  const order = (piece: string): [number, number] => {
    const r = parseElementRef(piece);
    const i = r && pack ? pack.elements.findIndex((e) => e.id === r.element) : -1;
    // red before blue only within a pack element; other pieces go A to Z by their stored text
    if (i < 0) return [Infinity, 0];
    return [i, r?.alliance === 'red' ? 1 : r?.alliance === 'blue' ? 2 : 0];
  };
  const pieces = [...groups.entries()]
    .map(([piece, g]) => ({ ...makeRates(g, opts), piece, label: pieceLabel(piece, pack) }))
    .filter((p) => p.overall.n > 0)
    .sort((a, b) => {
      const [ai, aa] = order(a.piece);
      const [bi, ba] = order(b.piece);
      if (ai !== bi) return ai < bi ? -1 : 1;
      if (aa !== ba) return aa - ba;
      return a.piece < b.piece ? -1 : a.piece > b.piece ? 1 : 0;
    });
  return { pieces, noPiece: makeRates(none, opts).overall.n };
}

/** Everything the analytics view shows: the rates of all shots, the distance-by-battery grid, and the rates per piece. */
export interface ShotAnalytics {
  all: ShotRates;
  grid: RateGrid;
  byPiece: PieceBreakdown;
}

export function shotAnalytics(shots: readonly StatShot[], opts: RateOptions = {}): ShotAnalytics {
  return { all: makeRates(shots, opts), grid: rateGrid(shots, opts), byPiece: ratesByPiece(shots, opts) };
}
