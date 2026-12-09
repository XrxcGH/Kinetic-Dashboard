/**
 * The game value card's math (PRACTICE-MATCH-SPEC §4.13; item 10 plan S57): shots made, make rates (from `makeRates`),
 * bursts and cycles, points per cycle from the active pack's `valueModels`, the projected TELEOP points, and what each
 * improvement is worth per match.
 *
 * `detectCycles()` is THE one cycle detector (the shot analytics of T25 call it too): a burst is launches closer than
 * `burstGapS` (default 2 s; a gap of exactly `burstGapS` starts a new burst); the cycle time is the time between burst
 * starts (in TELEOP when a TELEOP window is given); pieces per cycle are the launches of a burst, capped at the
 * possession limit.  Median and spread (the middle half) are reported.
 *
 * Every game value comes from the pack: the TELEOP length, the possession limit, the points, the params, the ranking
 * points, and PARK.  A pack without `valueModels`, or a factor whose param is not set, gives a "what to set" line and
 * never a made-up number.  Everything here is an estimate: a simple linear model that ignores defense and partners.
 *
 * Implementation choices:
 *  - Launches come from the shot log (each row is a launch, pending rows included) and from the robot's `launchCount`
 *    steps of a practice match.  For a match with robot launches, the robot's count is used (it sees every launch);
 *    otherwise the shot log's rows.  Rows of a practice match use match time and the TELEOP window; rows taken outside
 *    a match (a drill) use the clock time, and a pause of DRILL_BREAK_S or more is a break, not a cycle.
 *  - Points per piece use the achievement's TELEOP points (a `stack` achievement: its points per owned element).
 *  - Projected TELEOP points = TELEOP seconds ÷ cycle time × points per cycle (fractional cycles: a linear model).
 *  - A `{per: param}` factor is a threshold count (a tip): the outlook counts the units from the made pieces, the first
 *    unit needing the first-unit param (practice/match.ts `assistParams`) when set, else the threshold param.
 *
 * Pure and node-importable (node --test): type-only imports from @shared, runtime imports with the .ts extension.
 */
import type { Achievement, EventTier, SeasonPack, SeasonParam, ValueFactor, ValueModel } from '@shared/season';
import { seasonTiming } from '../../shared/season.ts';
import { makeRates, type ShotRates, type StatShot } from './shotStats.ts';
import { possessionLimit } from './robotEvents.ts';
import { assistParams } from './match.ts';

/** The shot log's localStorage key (the same as pages/shooter/ShotSession.tsx `SHOT_SESSION_KEY`; a test checks it). */
export const SHOT_LOG_KEY = 'kinetic.shotSession';
/** Launches closer than this (s) are one burst (§4.13). */
export const DEFAULT_BURST_GAP_S = 2;
/** Outside a practice match, a pause this long (s) or longer is a break between drills, not a cycle. */
export const DRILL_BREAK_S = 60;
/** Below this many shots the card calls a make rate rough. */
export const ROUGH_RATE_SHOTS = 10;
/** The make-rate step of the sensitivity table (10 percentage points). */
export const RATE_STEP = 0.1;

// ------------------------------------------------------------------------------------------------ spread

/** Median and spread of a list of numbers. `p25` and `p75` bound the middle half (linear interpolation). */
export interface Spread {
  n: number;
  median: number;
  p25: number;
  p75: number;
  min: number;
  max: number;
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** The median and spread, or null for an empty list. */
export function spreadOf(values: readonly number[]): Spread | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  return { n: v.length, median: quantile(v, 0.5), p25: quantile(v, 0.25), p75: quantile(v, 0.75), min: v[0], max: v[v.length - 1] };
}

// ------------------------------------------------------------------------------------------------ cycles

/** One launch: its time (s; match time for a practice match), how many pieces it put out (default 1), and its group. */
export interface Launch {
  t: number;
  count?: number;
  /** Launches of different groups (matches, a day of drills) never share a burst or a cycle. Default ''. */
  group?: string;
}

export interface CycleOptions {
  /** Launches closer than this (s) are one burst. Default DEFAULT_BURST_GAP_S. */
  burstGapS?: number;
  /** The possession limit: pieces per cycle are capped at it. Null or absent: no cap. */
  possessionMax?: number | null;
  /** TELEOP in launch time (s): only launches with startS <= t < endS count. Null or absent: every launch counts. */
  teleop?: { startS: number; endS: number } | null;
  /** A pause between burst starts this long (s) or longer is a break, not a cycle. Null or absent: no breaks. */
  breakS?: number | null;
}

export interface Burst {
  group: string;
  startS: number;
  endS: number;
  /** Launches in the burst (a launch's `count` included). */
  launches: number;
  /** Launches capped at the possession limit. */
  pieces: number;
  /** True when the cap applied. */
  capped: boolean;
}

export interface Cycles {
  bursts: Burst[];
  /** Times between burst starts (s), in order, within each group. */
  cycles: number[];
  /** Median and spread of the cycle times, or null with fewer than two bursts in a group. */
  cycleS: Spread | null;
  /** Median and spread of pieces per burst, or null with no bursts. */
  pieces: Spread | null;
  /** Launches counted (inside the TELEOP window when one is given). */
  launches: number;
  /** Launches left out because they were outside the TELEOP window. */
  outside: number;
  /** Bursts whose launches were above the possession limit. */
  cappedBursts: number;
  /** Pauses left out as breaks. */
  breaks: number;
}

/**
 * THE cycle detector (§4.13; T25 calls it too).  Bursts are launches closer than `burstGapS`; cycles are the times
 * between burst starts in the same group (in TELEOP when a window is given); pieces per cycle are the launches of a
 * burst capped at the possession limit.
 */
export function detectCycles(launches: readonly Launch[], opts: CycleOptions = {}): Cycles {
  const gap = typeof opts.burstGapS === 'number' && opts.burstGapS > 0 ? opts.burstGapS : DEFAULT_BURST_GAP_S;
  const max = typeof opts.possessionMax === 'number' && opts.possessionMax > 0 ? opts.possessionMax : null;
  const win = opts.teleop ?? null;
  const breakS = typeof opts.breakS === 'number' && opts.breakS > 0 ? opts.breakS : null;
  const groups = new Map<string, { t: number; n: number }[]>();
  let counted = 0;
  let outside = 0;
  for (const l of launches) {
    if (!Number.isFinite(l.t)) continue;
    const n = typeof l.count === 'number' && Number.isFinite(l.count) ? Math.max(0, Math.round(l.count)) : 1;
    if (n === 0) continue;
    if (win && !(l.t >= win.startS && l.t < win.endS)) {
      outside += n;
      continue;
    }
    counted += n;
    const g = l.group ?? '';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push({ t: l.t, n });
  }
  const bursts: Burst[] = [];
  const cycles: number[] = [];
  let breaks = 0;
  for (const [group, list] of groups) {
    list.sort((a, b) => a.t - b.t);
    const mine: Burst[] = [];
    let last = -Infinity;
    for (const l of list) {
      const cur = mine[mine.length - 1];
      if (cur && l.t - last < gap - 1e-9) {
        cur.endS = l.t;
        cur.launches += l.n;
      } else {
        mine.push({ group, startS: l.t, endS: l.t, launches: l.n, pieces: 0, capped: false });
      }
      last = l.t;
    }
    for (let i = 0; i < mine.length; i++) {
      const b = mine[i];
      b.capped = max !== null && b.launches > max;
      b.pieces = b.capped ? max! : b.launches;
      if (i > 0) {
        const c = b.startS - mine[i - 1].startS;
        if (breakS !== null && c >= breakS) breaks++;
        else cycles.push(c);
      }
    }
    bursts.push(...mine);
  }
  return {
    bursts,
    cycles,
    cycleS: spreadOf(cycles),
    pieces: spreadOf(bursts.map((b) => b.pieces)),
    launches: counted,
    outside,
    cappedBursts: bursts.filter((b) => b.capped).length,
    breaks,
  };
}

/** Several detector results as one (each keeps its own groups; the spreads are taken over everything). */
export function combineCycles(...parts: readonly Cycles[]): Cycles {
  const bursts = parts.flatMap((p) => p.bursts);
  const cycles = parts.flatMap((p) => p.cycles);
  return {
    bursts,
    cycles,
    cycleS: spreadOf(cycles),
    pieces: spreadOf(bursts.map((b) => b.pieces)),
    launches: parts.reduce((s, p) => s + p.launches, 0),
    outside: parts.reduce((s, p) => s + p.outside, 0),
    cappedBursts: parts.reduce((s, p) => s + p.cappedBursts, 0),
    breaks: parts.reduce((s, p) => s + p.breaks, 0),
  };
}

/** TELEOP in match time (s) from the pack's periods (no pack: the plain timing), or null when it has no TELEOP. */
export function teleopWindow(pack: SeasonPack | null): { startS: number; endS: number; seconds: number } | null {
  const t = seasonTiming(pack).periods.filter((p) => p.kind === 'teleop');
  if (!t.length) return null;
  return { startS: t[0].startS, endS: t[t.length - 1].endS, seconds: t.reduce((s, p) => s + p.seconds, 0) };
}

// ------------------------------------------------------------------------------------------------ the shot log

/** The fields of a stored shot-log row the card reads (pages/shooter/ShotSession.tsx `SessionShot`). */
export interface LogShot extends StatShot {
  /** Date.now() when recorded. */
  time: number;
  matchId?: string;
  matchS?: number;
  period?: string;
  pending?: boolean;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The stored shot log (`kinetic.shotSession`) as rows the card reads; anything malformed is skipped, never thrown. */
export function readShotLog(raw: unknown): LogShot[] {
  if (!Array.isArray(raw)) return [];
  const out: LogShot[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const time = num(o.time);
    if (time === null) continue;
    const s: LogShot = { time, result: typeof o.result === 'string' ? o.result : '', tapedIn: num(o.tapedIn), rangeIn: num(o.rangeIn), batteryV: num(o.batteryV) };
    if (typeof o.legal === 'boolean') s.legal = o.legal;
    if (typeof o.matchId === 'string' && o.matchId) s.matchId = o.matchId;
    const ms = num(o.matchS);
    if (ms !== null) s.matchS = ms;
    if (typeof o.period === 'string') s.period = o.period;
    if (o.pending === true) s.pending = true;
    out.push(s);
  }
  return out;
}

/** A robot launchCount step of a practice match (practice/RobotEventChips.tsx `RobotLaunch`). */
export interface RobotLaunchStep {
  matchId: string;
  matchS: number;
  count: number;
}

export interface LaunchSets {
  /** Practice-match launches in match time, grouped by match (the robot's count where it has one). */
  match: Launch[];
  /** Launches outside a match (drills) in clock time (s), one group. */
  drill: Launch[];
}

/** The launches the cycle detector reads: the robot's launchCount steps for a match that has them, else shot-log rows. */
export function cycleLaunches(shots: readonly LogShot[], robot: readonly RobotLaunchStep[] = []): LaunchSets {
  const robotMatches = new Set(robot.filter((r) => r.count > 0).map((r) => r.matchId));
  const match: Launch[] = robot.filter((r) => r.count > 0 && Number.isFinite(r.matchS)).map((r) => ({ t: r.matchS, count: r.count, group: r.matchId }));
  const drill: Launch[] = [];
  for (const s of shots) {
    if (s.matchId && typeof s.matchS === 'number') {
      if (!robotMatches.has(s.matchId)) match.push({ t: s.matchS, group: s.matchId });
    } else if (!s.matchId) drill.push({ t: s.time / 1000, group: 'drill' });
  }
  return { match, drill };
}

/** What the shot log and the robot measured: shots made, make rates, and cycles. */
export interface Measured {
  rates: ShotRates;
  /** Hits in the whole log (this session) and in the latest practice match that has shots. */
  made: { session: number; attempts: number; lastMatch: { id: string; hits: number; attempts: number } | null };
  cycles: Cycles;
  possession: { rule: string; max: number; elements: string[] } | null;
}

export function measure(shots: readonly LogShot[], pack: SeasonPack | null, robot: readonly RobotLaunchStep[] = [], burstGapS = DEFAULT_BURST_GAP_S): Measured {
  const rates = makeRates(shots, { pack });
  let last: LogShot | null = null;
  for (const s of shots) if (s.matchId && (!last || s.time > last.time)) last = s;
  let lastMatch: Measured['made']['lastMatch'] = null;
  if (last?.matchId) {
    const r = makeRates(shots.filter((s) => s.matchId === last!.matchId), { pack });
    lastMatch = { id: last.matchId, hits: r.overall.hits, attempts: r.overall.n };
  }
  const possession = possessionLimit(pack);
  const sets = cycleLaunches(shots, robot);
  const win = teleopWindow(pack);
  const cycles = combineCycles(
    detectCycles(sets.match, { burstGapS, possessionMax: possession?.max, teleop: win }),
    detectCycles(sets.drill, { burstGapS, possessionMax: possession?.max, breakS: DRILL_BREAK_S }),
  );
  return { rates, made: { session: rates.overall.hits, attempts: rates.overall.n, lastMatch }, cycles, possession };
}

// ------------------------------------------------------------------------------------------------ points per piece

/** Points one unit of an achievement is worth in TELEOP (a stack: its points per owned element), or null. */
export function teleopPoints(a: Achievement): number | null {
  const p = a.points?.teleop;
  if (typeof p === 'number') return p;
  const s = a.stack?.perElementIfOwned;
  return typeof s === 'number' ? s : null;
}

export interface FactorValue {
  /** The factor, or null when its param is not set (or not in the pack). */
  value: number | null;
  /** The param the factor reads. */
  param: SeasonParam | null;
  /** The param id when the pack has no such param. */
  unknownParam?: string;
  kind: 'number' | 'param' | 'per';
}

/** A value-model factor: a number, a param's value (`{param}`), or 1 ÷ a param's value (`{per}`). */
export function factorValue(pack: SeasonPack, f: ValueFactor, params: Record<string, number | null>): FactorValue {
  if (typeof f === 'number') return { value: f, param: null, kind: 'number' };
  const id = 'per' in f ? f.per : f.param;
  const kind = 'per' in f ? 'per' : 'param';
  const param = pack.params.find((p) => p.id === id) ?? null;
  if (!param) return { value: null, param: null, unknownParam: id, kind };
  const v = params[id];
  if (typeof v !== 'number' || !Number.isFinite(v)) return { value: null, param, kind };
  if (kind === 'per') return { value: v > 0 ? 1 / v : null, param, kind };
  return { value: v, param, kind };
}

export interface PiecePart {
  achievement: string;
  label: string;
  /** TELEOP points of one unit, or null when the pack gives none. */
  points: number | null;
  factor: FactorValue;
  /** points × factor, or null. */
  value: number | null;
}

export interface PieceValue {
  model: ValueModel;
  /** Marginal points of one made piece in TELEOP, or null when something is not set. */
  value: number | null;
  parts: PiecePart[];
  /** Params to set before the estimate can use this model. */
  missing: SeasonParam[];
  /** Plain problems in the pack itself (an unknown achievement or param, no TELEOP points). */
  problems: string[];
}

/** The marginal TELEOP points of one made piece under a value model. */
export function pieceValue(pack: SeasonPack, model: ValueModel, params: Record<string, number | null>): PieceValue {
  const parts: PiecePart[] = [];
  const missing: SeasonParam[] = [];
  const problems: string[] = [];
  for (const pp of model.perPiece) {
    const a = pack.achievements.find((x) => x.id === pp.achievement);
    const points = a ? teleopPoints(a) : null;
    const factor = factorValue(pack, pp.factor, params);
    if (!a) problems.push(`The value model "${model.label}" names "${pp.achievement}", which this pack does not have.`);
    else if (points === null) problems.push(`${a.label} has no TELEOP points in this pack.`);
    if (factor.unknownParam) problems.push(`The value model "${model.label}" reads the param "${factor.unknownParam}", which this pack does not have.`);
    else if (factor.value === null && factor.param && !missing.includes(factor.param)) missing.push(factor.param);
    parts.push({ achievement: pp.achievement, label: a?.label ?? pp.achievement, points, factor, value: points !== null && factor.value !== null ? points * factor.value : null });
  }
  const ok = parts.length > 0 && parts.every((p) => p.value !== null);
  return { model, value: ok ? parts.reduce((s, p) => s + (p.value ?? 0), 0) : null, parts, missing, problems };
}

/** The value model the card starts with: one the shot log's result words feed, else the pack's first; null when none. */
export function defaultValueModel(pack: SeasonPack | null): ValueModel | null {
  if (!pack || !pack.valueModels.length) return null;
  const fed = new Set(pack.results.flatMap((r) => [r.feeds, r.achievement].filter((x): x is string => !!x)));
  return pack.valueModels.find((m) => m.perPiece.some((p) => fed.has(p.achievement))) ?? pack.valueModels[0];
}

// ------------------------------------------------------------------------------------------------ projection

export interface ValueInputs {
  /** Share of launched pieces that score (0 to 1). */
  makeRate: number;
  /** Seconds per cycle (> 0). */
  cycleS: number;
  /** Pieces launched per cycle. */
  pieces: number;
  /** Marginal TELEOP points of one made piece. */
  pieceValue: number;
  /** TELEOP seconds. */
  teleopS: number;
}

export interface Projection {
  /** Points per cycle = pieces × make rate × points per piece. */
  perCycle: number;
  /** TELEOP seconds ÷ cycle time (fractional). */
  cycles: number;
  /** Pieces made in TELEOP. */
  made: number;
  /** Projected TELEOP points. */
  points: number;
}

/** Points per cycle (pieces × make rate × points per piece). */
export function pointsPerCycle(pieces: number, makeRate: number, value: number): number {
  return pieces * makeRate * value;
}

/** Projected TELEOP points = TELEOP seconds ÷ cycle time × points per cycle. Null when an input cannot be used. */
export function projectTeleop(i: ValueInputs): Projection | null {
  if (![i.makeRate, i.cycleS, i.pieces, i.pieceValue, i.teleopS].every((x) => Number.isFinite(x))) return null;
  if (i.cycleS <= 0 || i.teleopS <= 0 || i.pieces < 0 || i.makeRate < 0) return null;
  const perCycle = pointsPerCycle(i.pieces, i.makeRate, i.pieceValue);
  const cycles = i.teleopS / i.cycleS;
  return { perCycle, cycles, made: cycles * i.pieces * i.makeRate, points: cycles * perCycle };
}

/** Units of a threshold achievement from made pieces: the first needs `first`, each later one `every`. */
export function thresholdUnits(made: number, first: number, every: number): number {
  if (!(first > 0) || !(every > 0) || made + 1e-9 < first) return 0;
  return 1 + Math.floor((made - first) / every + 1e-9);
}

export interface RpNeed {
  label: string;
  /** The threshold for the event tier, or null when the pack says "to be announced". */
  need: number | null;
}

export interface Outlook {
  achievement: string;
  label: string;
  /** Units (tips) the TELEOP made pieces reach, counted from the start of TELEOP. */
  units: number;
  /** The params used ("POLLEN for the first tip" falls back to the threshold param when not set). */
  firstParam: SeasonParam | null;
  firstFallback: boolean;
  /** Ranking points counted by this achievement (metric `count:<id>`), in pack order. */
  rp: RpNeed[];
}

/**
 * For a value model with a `{per: param}` factor (BIOBUZZ tips): the units the made pieces reach and the ranking
 * points that count them.  Null when the model has no such factor or its param is not set.
 */
export function thresholdOutlook(pack: SeasonPack, model: ValueModel, params: Record<string, number | null>, made: number, tier: EventTier = 'default'): Outlook | null {
  const pp = model.perPiece.find((p) => typeof p.factor === 'object' && 'per' in p.factor);
  if (!pp || typeof pp.factor !== 'object' || !('per' in pp.factor)) return null;
  const a = pack.achievements.find((x) => x.id === pp.achievement);
  const every = params[pp.factor.per];
  if (!a || typeof every !== 'number' || !(every > 0)) return null;
  const { first: firstParam } = assistParams(pack, a.id);
  const fv = firstParam ? params[firstParam.id] : null;
  const firstFallback = !(typeof fv === 'number' && fv > 0);
  const first = firstFallback ? every : (fv as number);
  const rp: RpNeed[] = [];
  for (const r of pack.rankingPoints) {
    if (r.metric !== `count:${a.id}`) continue;
    const t = r.threshold;
    const v = t ? (t[tier] !== undefined ? t[tier] : t.default) : null;
    rp.push({ label: r.label, need: typeof v === 'number' ? v : null });
  }
  return { achievement: a.id, label: a.label, units: thresholdUnits(made, first, every), firstParam, firstFallback, rp };
}

/** "HIVE TIP count: about 5 in TELEOP. POLLINATOR 1 needs 4, and POLLINATOR 2 needs 7, over the whole match." */
export function outlookText(o: Outlook): string {
  const head = `${o.label} count: about ${o.units} in TELEOP.`;
  if (!o.rp.length) return head;
  const needs = o.rp.map((r) => `${r.label} needs ${r.need === null ? 'a number to be announced' : r.need}`);
  const joined = needs.length === 1 ? needs[0] : needs.length === 2 ? `${needs[0]}, and ${needs[1]}` : `${needs.slice(0, -1).join(', ')}, and ${needs[needs.length - 1]}`;
  return `${head} ${joined}, over the whole match.`;
}

// ------------------------------------------------------------------------------------------------ PARK

export interface ParkValue {
  achievement: string;
  label: string;
  /** Points per match for parking every time it is assessed. */
  points: number;
  /** "end of AUTO 5 + end of match 5". */
  parts: string;
}

/** The pack's PARK (a per-robot achievement named PARK) and what parking reliably is worth per match; null when none. */
export function parkValue(pack: SeasonPack | null): ParkValue | null {
  const a = pack?.achievements.find((x) => (x.input === 'toggle' || x.input === 'levels') && (x.id.toLowerCase() === 'park' || /\bpark\b/i.test(x.label)));
  if (!a) return null;
  const assess = a.assess === undefined ? [] : Array.isArray(a.assess) ? a.assess : [a.assess];
  const parts: string[] = [];
  let points = 0;
  if (a.input === 'levels') {
    const best = Math.max(0, ...(a.levels ?? []).map((l) => l.points));
    points = best;
    parts.push(`end of match ${best}`);
  } else {
    const auto = a.points?.auto ?? 0;
    const tele = a.points?.teleop ?? 0;
    const atAuto = assess.length === 0 || assess.includes('endOfAuto');
    const atEnd = assess.length === 0 || assess.includes('endOfMatch');
    if (atAuto && auto) {
      points += auto;
      parts.push(`end of AUTO ${auto}`);
    }
    if (atEnd && tele) {
      points += tele;
      parts.push(`end of match ${tele}`);
    }
  }
  if (!(points > 0)) return null;
  return { achievement: a.id, label: a.label, points, parts: parts.join(' + ') };
}

// ------------------------------------------------------------------------------------------------ sensitivity

export type SensitivityId = 'rate' | 'cycle' | 'pieces' | 'park';

export interface SensitivityRow {
  id: SensitivityId;
  label: string;
  /** Points per match this improvement adds, or null when it does not apply (the note says why). */
  delta: number | null;
  note: string;
}

/** What +10% make rate, −1 s cycle time, +1 piece per cycle, and +1 reliable PARK are each worth per match. */
export function sensitivity(base: ValueInputs, opts: { possession?: { rule: string; max: number } | null; park?: ParkValue | null } = {}): SensitivityRow[] {
  const now = projectTeleop(base);
  const rows: SensitivityRow[] = [];
  const diff = (p: Partial<ValueInputs>) => {
    const next = projectTeleop({ ...base, ...p });
    return now && next ? next.points - now.points : null;
  };
  const pct = (r: number) => `${Math.round(r * 100)}%`;
  if (base.makeRate >= 1 - 1e-9) rows.push({ id: 'rate', label: 'Make rate +10%', delta: null, note: 'Already 100%.' });
  else {
    const to = Math.min(1, base.makeRate + RATE_STEP);
    rows.push({ id: 'rate', label: 'Make rate +10%', delta: diff({ makeRate: to }), note: `${pct(base.makeRate)} to ${pct(to)}.` });
  }
  if (base.cycleS - 1 <= 0) rows.push({ id: 'cycle', label: 'Cycle time −1 s', delta: null, note: 'The cycle time is 1 s or less.' });
  else rows.push({ id: 'cycle', label: 'Cycle time −1 s', delta: diff({ cycleS: base.cycleS - 1 }), note: `${fmt(base.cycleS)} s to ${fmt(base.cycleS - 1)} s.` });
  const lim = opts.possession ?? null;
  if (lim && base.pieces + 1 > lim.max + 1e-9) {
    const at = base.pieces >= lim.max - 1e-9;
    if (at) rows.push({ id: 'pieces', label: '+1 piece per cycle', delta: null, note: `Already at the limit of ${lim.max} (${lim.rule}).` });
    else rows.push({ id: 'pieces', label: '+1 piece per cycle', delta: diff({ pieces: lim.max }), note: `${fmt(base.pieces)} to ${lim.max}, the limit (${lim.rule}).` });
  } else rows.push({ id: 'pieces', label: '+1 piece per cycle', delta: diff({ pieces: base.pieces + 1 }), note: `${fmt(base.pieces)} to ${fmt(base.pieces + 1)}.` });
  const park = opts.park ?? null;
  if (park) rows.push({ id: 'park', label: `+1 reliable ${park.label}`, delta: park.points, note: `If the robot did not park before: ${park.parts}.` });
  return rows;
}

/** One decimal at most ("8.5", "8"). */
export function fmt(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** "about +6 points per match" (expected-points style); "less than 1 point per match" for a small gain. */
export function aboutText(delta: number | null): string {
  if (delta === null || !Number.isFinite(delta)) return 'Not available';
  const r = Math.round(delta);
  if (r === 0) return delta > 0 ? 'less than 1 point per match' : 'no change';
  const sign = r > 0 ? '+' : '−';
  return `about ${sign}${Math.abs(r)} ${Math.abs(r) === 1 ? 'point' : 'points'} per match`;
}

// ------------------------------------------------------------------------------------------------ the whole estimate

export interface GameValueInput {
  pack: SeasonPack | null;
  params: Record<string, number | null>;
  /** 0 to 1, or null when neither measured nor entered. */
  makeRate: number | null;
  cycleS: number | null;
  pieces: number | null;
  /** The chosen value model id (default: `defaultValueModel`). */
  modelId?: string | null;
  tier?: EventTier;
}

export interface GameValueEstimate {
  model: ValueModel | null;
  piece: PieceValue | null;
  teleopS: number | null;
  possession: { rule: string; max: number; elements: string[] } | null;
  /** Pieces per cycle after the possession cap. */
  pieces: number | null;
  piecesCapped: boolean;
  projection: Projection | null;
  outlook: Outlook | null;
  sensitivity: SensitivityRow[];
  park: ParkValue | null;
  /** What to set before there is an estimate (plain sentences); empty when the estimate is complete. */
  needs: string[];
}

/** Where a param's value comes from, in words: "it is measured on your field" or "it comes from the game manual (10.5.1)". */
export function paramSource(p: SeasonParam): string {
  if (p.kind === 'rule') return `it comes from the game manual${p.rule ? ` (${p.rule})` : ''}`;
  return 'it is measured on your field';
}

/** Everything the card shows below its inputs. Never a made-up number: a missing input is a line in `needs`. */
export function gameValue(i: GameValueInput): GameValueEstimate {
  const { pack } = i;
  const needs: string[] = [];
  const possession = possessionLimit(pack);
  const park = parkValue(pack);
  const out: GameValueEstimate = { model: null, piece: null, teleopS: null, possession, pieces: null, piecesCapped: false, projection: null, outlook: null, sensitivity: [], park, needs };
  if (!pack) {
    needs.push('Pick a season in Settings > Project > Season rules to turn shots into points.');
    return out;
  }
  const win = teleopWindow(pack);
  out.teleopS = win?.seconds ?? null;
  if (!win) needs.push('This season pack has no TELEOP period, so there is nothing to project.');
  const model = (i.modelId ? pack.valueModels.find((m) => m.id === i.modelId) : null) ?? defaultValueModel(pack);
  out.model = model;
  if (!model) needs.push('This season pack has no value models. Add a valueModels entry to the pack to estimate points per piece.');
  else {
    out.piece = pieceValue(pack, model, i.params);
    for (const p of out.piece.missing) needs.push(`Set ${p.label} (${p.unit}): ${paramSource(p)}, and the estimate needs it.`);
    needs.push(...out.piece.problems);
  }
  const rate = i.makeRate;
  if (rate === null || !Number.isFinite(rate) || rate < 0 || rate > 1) needs.push('Enter a make rate, or record shots in the shot log.');
  const cyc = i.cycleS;
  if (cyc === null || !Number.isFinite(cyc) || cyc <= 0) needs.push('Enter a cycle time, or record bursts of shots in the shot log.');
  let pieces = i.pieces;
  if (pieces === null || !Number.isFinite(pieces) || pieces <= 0) {
    needs.push('Enter the pieces per cycle, or record bursts of shots in the shot log.');
    pieces = null;
  } else if (possession && pieces > possession.max) {
    pieces = possession.max;
    out.piecesCapped = true;
  }
  out.pieces = pieces;
  if (needs.length || !out.piece || out.piece.value === null || !win || rate === null || cyc === null || pieces === null) return out;
  const base: ValueInputs = { makeRate: rate, cycleS: cyc, pieces, pieceValue: out.piece.value, teleopS: win.seconds };
  out.projection = projectTeleop(base);
  if (out.projection) out.outlook = thresholdOutlook(pack, model!, i.params, out.projection.made, i.tier);
  out.sensitivity = sensitivity(base, { possession, park });
  return out;
}
