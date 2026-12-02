/**
 * The one scoring engine (PRACTICE-MATCH-SPEC P3, §4.8): turns practice inputs into points with a season pack's rules.
 * Used by the Practice Match page, the Auto Builder estimate (§4.11), and simulator runs (§4.12). There is no Java twin;
 * the robot and the simulator publish raw facts and the app scores them here.
 *
 * Pure and node-importable (node --test): type-only imports from @shared, runtime imports with the .ts extension. No
 * point value lives in this file; every number comes from the pack. Every result is a practice estimate.
 *
 * Time is match time in seconds from the start of AUTO (0) to the end of the last period (`seasonTiming(pack).totalS`).
 */
import type {
  Achievement, AllianceId, EventTier, Metric, PeriodKind, RankingPoint, ScoringPeriod, SeasonPack, StackSpec,
} from '@shared/season';
import { SCORING_PERIODS, assessList, parseElementRef, parseMetric, seasonTiming } from '../../shared/season.ts';

// ------------------------------------------------------------------------------------------------ inputs

/**
 * One achievement's value in one scoring period, by input kind:
 * `toggle` boolean per robot; `counter` a count; `levels` a level id (or null) per robot; `pattern` an element ref (or
 * null) per slot; `stack` one list per stack of element refs, bottom to top (for example `["nectar:red", "pollen"]`).
 */
export type PeriodValue = boolean | boolean[] | number | (string | null)[] | string[][];
export type AchievementValue = Partial<Record<ScoringPeriod, PeriodValue>>;

export type EventSource = 'you' | 'robot' | 'simulator' | 'shot';

/** A time-stamped change to a counter (a tap on +, a confirmed robot chip, or a shot-log result). */
export interface ScoreEvent {
  matchS: number;
  achievement: string;
  delta: number;
  source?: EventSource;
  /** From the shot log's legality check: false = launched from outside the pack's launch areas. */
  legal?: boolean | null;
}

/** A sample of a robot `scoreCount` topic (non-decreasing during an OpMode; a decrease is ignored). */
export interface CounterSample {
  achievement: string;
  matchS: number;
  value: number;
}

/** A sample of a gauge topic (a current count, for example pieces in a CELL). Only the final value is ever used. */
export interface GaugeReading {
  achievement: string;
  matchS: number;
  value: number;
}

export interface FoulCount {
  minor?: number;
  major?: number;
}

export interface MatchInputs {
  /** Direct values per achievement id (switches, at-rest counts, levels, stacks, and slots). */
  values?: Record<string, AchievementValue>;
  /** Counter changes, assigned to a period by `assignPeriod`. */
  events?: ScoreEvent[];
  /** Robot `scoreCount` samples applied directly (the simulator). Confirmed chips from a real robot arrive as events. */
  robotCounts?: CounterSample[];
  /** Gauge samples; applied only with `options.final`, never live. */
  gauges?: GaugeReading[];
  /** `committed`: fouls we gave away (credited to the opponent); `received`: fouls credited to us. */
  fouls?: { committed?: FoulCount; received?: FoulCount };
  /** `matchSetup` id → chosen choice id (DECODE MOTIF). */
  matchSetup?: Record<string, string>;
}

export interface ScoreOptions {
  /** Our alliance: decides owned colors (default red). */
  alliance?: AllianceId;
  /** Robots counted: 1 for Solo, 2 for Two robots (default the pack's robotsPerAlliance). */
  robots?: number;
  /** Ranking point thresholds to use (default `default`). */
  eventTier?: EventTier;
  /** True once the scoring window has ended (Review): gauges fill their at-rest counts. Never true live. */
  final?: boolean;
  /** Win and tie ranking points; absent in a solo match (they show as not available). */
  outcome?: 'win' | 'tie' | 'loss' | null;
}

// ------------------------------------------------------------------------------------------------ results

export interface PeriodScore {
  count: number;
  points: number;
}

export interface AchievementScore {
  id: string;
  label: string;
  auto: PeriodScore;
  teleop: PeriodScore;
  count: number;
  points: number;
}

export interface RpStatus {
  id: string;
  label: string;
  rp: number;
  metric: string | null;
  value: number | null;
  /** The tier's threshold; null with `tba` when the pack says it is not announced yet. */
  threshold: number | null;
  tba: boolean;
  /** null: not decided (TBA, or win/tie with no outcome). */
  met: boolean | null;
}

/** "Scored but penalized" (or not scored) launches from outside the launch areas, per launch rule. */
export interface PenalizedLaunch {
  achievement: string;
  rule: string;
  foul: 'minor' | 'major';
  pieces: number;
  /** True: the points were kept (Ultimate Goal GS12). */
  scored: boolean;
  /** Foul points credited to the opponent. */
  foulPoints: number;
}

export interface ScoreResult {
  byAchievement: Record<string, AchievementScore>;
  auto: number;
  teleop: number;
  /** auto + teleop. */
  noFouls: number;
  /** Fouls credited to us. */
  foulsReceived: number;
  /** Fouls we gave away (credited to the opponent), launch fouls included. Shown apart from the total. */
  foulsCommitted: number;
  /** noFouls + foulsReceived. */
  total: number;
  rp: RpStatus[];
  /** Ranking points earned in this match. */
  rankingScore: number;
  /** Every RP and tiebreaker metric of the pack, evaluated for this match (`avg:x` holds x's value; `random` null). */
  metrics: Record<string, number | null>;
  penalized: PenalizedLaunch[];
  /** Robot `scoreCount` samples that went down and were ignored. */
  ignoredDecreases: number;
  /** Plain notes about inputs that were not counted. */
  notes: string[];
}

// ------------------------------------------------------------------------------------------------ periods

export interface PeriodAssignment {
  kind: PeriodKind | 'pre' | 'after';
  periodId: string | null;
  /** Which points a change at this time earns; null before the start and after the end. */
  scoresAs: ScoringPeriod | null;
  /** True in a penalized period (the transition) for an achievement without `autoCutoff`. */
  penalized: boolean;
}

/**
 * The period a change at `matchTimeS` lands in. AUTO counts as AUTO and TELEOP as TELEOP. In the transition, an
 * achievement with `autoCutoff: teleopStart` counts as AUTO (BIOBUZZ §10.5 B: tips before TELEOP starts); any other
 * achievement counts as TELEOP and is flagged `penalized`. The very end of the match (0:00) still counts.
 */
export function assignPeriod(pack: SeasonPack | null, matchTimeS: number, achievement?: Achievement | string): PeriodAssignment {
  const timing = seasonTiming(pack);
  const a = typeof achievement === 'string' ? pack?.achievements.find((x) => x.id === achievement) : achievement;
  if (!(matchTimeS >= 0)) return { kind: 'pre', periodId: null, scoresAs: null, penalized: false };
  const periods = timing.periods;
  let p = periods.find((x) => matchTimeS >= x.startS && matchTimeS < x.endS);
  if (!p && matchTimeS === timing.totalS && periods.length) p = periods[periods.length - 1];
  if (!p) return { kind: 'after', periodId: null, scoresAs: null, penalized: false };
  if (p.kind === 'auto') return { kind: 'auto', periodId: p.id, scoresAs: 'auto', penalized: false };
  if (p.kind === 'teleop') return { kind: 'teleop', periodId: p.id, scoresAs: 'teleop', penalized: false };
  if (a?.autoCutoff === 'teleopStart') return { kind: 'transition', periodId: p.id, scoresAs: 'auto', penalized: false };
  return { kind: 'transition', periodId: p.id, scoresAs: 'teleop', penalized: true };
}

/** Match time (s) at which an achievement's input unlocks, or null when it has no `unlock`. */
export function unlockAtS(pack: SeasonPack, achievement: Achievement): number | null {
  if (!achievement.unlock) return null;
  const p = seasonTiming(pack).periods.find((x) => x.id === achievement.unlock!.phase);
  return p ? p.endS - achievement.unlock.remainingS : null;
}

// ------------------------------------------------------------------------------------------------ reserve

export interface ReserveState {
  /** How many may be entered now. */
  mayEnter: number;
  /** Still staged (not entered yet). */
  stillStaged: number;
  /** Ref Tablet minimum still out of play. */
  minOutOfPlay: number;
  /** Total allowed so far (entering more risks the reserve's rule). */
  allowed: number;
  /** True from `allAt`: every staged element may be entered. */
  allIn: boolean;
}

/**
 * The human-player reserve counter (§4.2, BIOBUZZ G426; marked derived). Before `allAt`: may enter
 * min(staged, ownTips) − entered, minimum out of play max(0, staged − ownTips). From `allAt`: staged − entered, minimum 0.
 * `remainingS` is the time left in the match. Null when the pack has no reserve.
 */
export function reserveAt(pack: SeasonPack, ownTips: number, entered: number, remainingS: number): ReserveState | null {
  const r = pack.staging?.reserve;
  if (!r) return null;
  const timing = seasonTiming(pack);
  let allInAt = r.allAt.remainingS;
  if (r.allAt.phase) {
    const p = timing.periods.find((x) => x.id === r.allAt.phase);
    if (p) allInAt = timing.totalS - p.endS + r.allAt.remainingS;
  }
  const tips = Math.max(0, Math.floor(ownTips));
  const ent = Math.max(0, Math.floor(entered));
  const allIn = remainingS <= allInAt;
  const allowed = allIn ? r.staged : Math.min(r.staged, tips);
  return {
    mayEnter: Math.max(0, allowed - ent),
    stillStaged: Math.max(0, r.staged - ent),
    minOutOfPlay: allIn ? 0 : Math.max(0, r.staged - tips),
    allowed,
    allIn,
  };
}

// ------------------------------------------------------------------------------------------------ stacks

function stackSpecOf(spec: SeasonPack | Achievement | StackSpec): StackSpec | undefined {
  if ('achievements' in spec) return spec.achievements.find((a) => a.input === 'stack')?.stack;
  if ('input' in spec) return spec.stack;
  return spec;
}

/**
 * The owner of a stack (bottom to top element refs): the alliance of the top-most owner element (BIOBUZZ: the top-most
 * NECTAR's color, whoever placed it). Null when no owner element is in the stack. `spec` is the pack (its first stack
 * achievement), the achievement, or its `stack` block.
 */
export function flowerOwner(stack: readonly string[], spec: SeasonPack | Achievement | StackSpec): AllianceId | null {
  const s = stackSpecOf(spec);
  if (!s) return null;
  for (let i = stack.length - 1; i >= 0; i--) {
    const r = parseElementRef(stack[i]);
    if (r && r.element === s.owner.element) return r.alliance;
  }
  return null;
}

function stackScore(stacks: string[][], s: StackSpec, alliance: AllianceId): PeriodScore {
  let points = 0;
  let owned = 0;
  for (const st of stacks.slice(0, s.count)) {
    if (!Array.isArray(st) || flowerOwner(st, s) !== alliance) continue;
    owned++;
    for (const ref of st) {
      const r = parseElementRef(ref);
      if (r && s.elements.includes(r.element)) points += s.perElementIfOwned;
    }
    const bb = s.bottomBonus;
    const bottom = st.length ? parseElementRef(st[0]) : null;
    if (bb && bottom && bottom.element === bb.element && (bottom.alliance === null || bottom.alliance === alliance)) points += bb.points;
  }
  return { count: owned, points };
}

// ------------------------------------------------------------------------------------------------ robot counters

/**
 * Turns `scoreCount` samples into +events. The counter counts from 0 at the OpMode start; a sample below the highest
 * value seen is ignored (and counted in `decreases`), and only rises above that highest value count.
 */
export function counterDeltas(samples: readonly CounterSample[], source: EventSource = 'robot'): { events: ScoreEvent[]; decreases: number } {
  const byAch = new Map<string, CounterSample[]>();
  for (const s of samples) {
    if (!Number.isFinite(s.value)) continue;
    const l = byAch.get(s.achievement) ?? [];
    l.push(s);
    byAch.set(s.achievement, l);
  }
  const events: ScoreEvent[] = [];
  let decreases = 0;
  for (const [achievement, list] of byAch) {
    const sorted = list.map((s, i) => ({ s, i })).sort((x, y) => x.s.matchS - y.s.matchS || x.i - y.i);
    let high = 0;
    for (const { s } of sorted) {
      if (s.value < high) decreases++;
      else if (s.value > high) {
        events.push({ matchS: s.matchS, achievement, delta: s.value - high, source });
        high = s.value;
      }
    }
  }
  events.sort((a, b) => a.matchS - b.matchS);
  return { events, decreases };
}

// ------------------------------------------------------------------------------------------------ scoring

function emptyScore(a: Achievement): AchievementScore {
  return { id: a.id, label: a.label, auto: { count: 0, points: 0 }, teleop: { count: 0, points: 0 }, count: 0, points: 0 };
}

function asBools(v: PeriodValue | undefined): boolean[] {
  if (typeof v === 'boolean') return [v];
  return Array.isArray(v) ? (v as unknown[]).map((x) => x === true) : [];
}

function asSlots(v: PeriodValue | undefined): (string | null)[] {
  if (typeof v === 'string') return [v];
  return Array.isArray(v) ? (v as unknown[]).map((x) => (typeof x === 'string' ? x : null)) : [];
}

function asStacks(v: PeriodValue | undefined): string[][] {
  return Array.isArray(v) ? (v as unknown[]).map((st) => (Array.isArray(st) ? st.filter((x): x is string => typeof x === 'string') : [])) : [];
}

function foulPoints(pack: SeasonPack, f: FoulCount | undefined): number {
  if (!f) return 0;
  return Math.max(0, f.minor ?? 0) * pack.fouls.minor + Math.max(0, f.major ?? 0) * pack.fouls.major;
}

function tierThreshold(rp: RankingPoint, tier: EventTier): number | null {
  const t = rp.threshold;
  if (!t) return null;
  if (tier !== 'default' && tier in t) return t[tier] ?? null;
  return t.default;
}

/** Scores one practice match. See `MatchInputs` and `ScoreOptions`; every number comes from the pack. */
export function scoreMatch(pack: SeasonPack, inputs: MatchInputs, options: ScoreOptions = {}): ScoreResult {
  const alliance = options.alliance ?? 'red';
  const robots = Math.max(1, Math.floor(options.robots ?? pack.robotsPerAlliance));
  const tier = options.eventTier ?? 'default';
  const values = inputs.values ?? {};
  const notes: string[] = [];
  const by: Record<string, AchievementScore> = {};
  const counts = new Map<string, Record<ScoringPeriod, number>>();
  for (const a of pack.achievements) {
    by[a.id] = emptyScore(a);
    counts.set(a.id, { auto: 0, teleop: 0 });
  }

  // Counter events: taps, confirmed chips, shot results, and robot samples applied directly.
  const robot = counterDeltas(inputs.robotCounts ?? [], 'robot');
  if (robot.decreases) notes.push('A robot score counter went down; the lower values were ignored.');
  const launchFouls = new Map<string, PenalizedLaunch>();
  const noted = new Set<string>();
  const note = (key: string, text: string) => {
    if (!noted.has(key)) notes.push(text);
    noted.add(key);
  };
  for (const e of [...(inputs.events ?? []), ...robot.events]) {
    const a = pack.achievements.find((x) => x.id === e.achievement);
    if (!a) {
      note(`unknown:${e.achievement}`, `"${e.achievement}" is not an achievement of ${pack.name}; it was not counted.`);
      continue;
    }
    if (!Number.isFinite(e.delta) || !Number.isFinite(e.matchS)) continue;
    if (a.input !== 'counter') {
      note(`input:${a.id}`, `${a.label} is not a counter, so its changes were not counted; set it in the scorer instead.`);
      continue;
    }
    const at = assignPeriod(pack, e.matchS, a);
    if (!at.scoresAs) {
      note(`time:${a.id}:${at.kind}`, `${a.label} ${at.kind === 'pre' ? 'before the start' : 'after the end'} was not counted.`);
      continue;
    }
    if (at.penalized && e.delta > 0) note(`transition:${a.id}`, `${a.label} in the transition counted toward TELEOP; scoring there is penalized.`);
    // Before the unlock nothing counts, an undo (negative delta) included, so undoing an uncounted tap changes nothing.
    const unlock = unlockAtS(pack, a);
    if (unlock !== null && e.matchS < unlock) {
      if (e.delta > 0) note(`lock:${a.id}`, `${a.label} before it unlocks${a.rule ? ` (${a.rule})` : ''} was not counted.`);
      continue;
    }
    let counted = true;
    if (e.legal === false) {
      const rule = pack.launch.rules.find((r) => r.achievements.includes(a.id));
      if (rule) {
        // An undo of an illegal launch takes back its piece (and its foul) the same way it was added.
        const key = `${rule.illegal.rule}:${a.id}`;
        const pl = launchFouls.get(key) ?? { achievement: a.id, rule: rule.illegal.rule, foul: rule.illegal.foul, pieces: 0, scored: rule.illegal.scores, foulPoints: 0 };
        pl.pieces = Math.max(0, pl.pieces + e.delta);
        const per = rule.illegal.foul === 'major' ? pack.fouls.major : pack.fouls.minor;
        pl.foulPoints = rule.illegal.unit === 'match' ? (pl.pieces > 0 ? per : 0) : pl.pieces * per;
        launchFouls.set(key, pl);
        counted = rule.illegal.scores;
      }
    }
    if (counted) counts.get(a.id)![at.scoresAs] += e.delta;
  }

  // Gauges: the last reading fills an at-rest count, only once the scoring window has ended.
  const gaugeFinal = new Map<string, GaugeReading>();
  if (options.final) {
    for (const g of inputs.gauges ?? []) {
      if (!Number.isFinite(g.value)) continue;
      const prev = gaugeFinal.get(g.achievement);
      if (!prev || g.matchS >= prev.matchS) gaugeFinal.set(g.achievement, g);
    }
  }

  for (const a of pack.achievements) {
    const s = by[a.id];
    const v = values[a.id] ?? {};
    for (const period of SCORING_PERIODS) {
      const ps = s[period];
      const per = a.points?.[period] ?? 0;
      switch (a.input) {
        case 'toggle': {
          ps.count = asBools(v[period]).slice(0, robots).filter(Boolean).length;
          ps.points = ps.count * per;
          break;
        }
        case 'counter': {
          let direct = typeof v[period] === 'number' ? (v[period] as number) : 0;
          const g = gaugeFinal.get(a.id);
          const atRest = assessList(a).some((x) => x === 'atRest' || x === 'endOfMatch');
          if (period === 'teleop' && g && atRest && typeof v.teleop !== 'number') direct = g.value;
          ps.count = Math.max(0, direct + counts.get(a.id)![period]);
          ps.points = ps.count * per;
          break;
        }
        case 'levels': {
          const lv = asSlots(v[period]).slice(0, robots);
          const levels = a.levels ?? [];
          for (const id of lv) {
            const l = levels.find((x) => x.id === id);
            if (l) {
              ps.count++;
              ps.points += l.points;
            }
          }
          const bonus = a.allianceBonus;
          const need = pack.robotsPerAlliance;
          if (bonus && robots >= need && lv.length >= need && lv.slice(0, need).every((x) => x === bonus.when.allRobots)) ps.points += bonus.points;
          break;
        }
        case 'stack': {
          if (a.stack) Object.assign(ps, stackScore(asStacks(v[period]), a.stack, alliance));
          break;
        }
        case 'pattern': {
          const spec = a.pattern;
          const slots = asSlots(v[period]);
          if (!spec || !slots.some((x) => x !== null)) break;
          const setup = pack.matchSetup.find((m) => m.id === spec.setup);
          const choice = setup?.choices.find((ch) => ch.id === inputs.matchSetup?.[spec.setup]);
          const pattern = choice?.pattern;
          if (!pattern?.length) {
            note(`setup:${a.id}`, `Pick the ${setup?.label ?? spec.setup} to score ${a.label}.`);
            break;
          }
          for (let i = 0; i < Math.min(spec.slots, slots.length); i++) if (slots[i] !== null && slots[i] === pattern[i % pattern.length]) ps.count++;
          ps.points = ps.count * (spec.perMatch[period] ?? per);
          break;
        }
      }
    }
    s.count = s.auto.count + s.teleop.count;
    s.points = s.auto.points + s.teleop.points;
  }

  const auto = pack.achievements.reduce((t, a) => t + by[a.id].auto.points, 0);
  const teleop = pack.achievements.reduce((t, a) => t + by[a.id].teleop.points, 0);
  const penalized = [...launchFouls.values()].filter((p) => p.pieces > 0);
  const foulsCommitted = foulPoints(pack, inputs.fouls?.committed) + penalized.reduce((t, p) => t + p.foulPoints, 0);
  const foulsReceived = foulPoints(pack, inputs.fouls?.received);
  const result: ScoreResult = {
    byAchievement: by,
    auto,
    teleop,
    noFouls: auto + teleop,
    foulsReceived,
    foulsCommitted,
    total: auto + teleop + foulsReceived,
    rp: [],
    rankingScore: 0,
    metrics: {},
    penalized,
    ignoredDecreases: robot.decreases,
    notes,
  };

  for (const rp of pack.rankingPoints) {
    if (rp.metric) {
      const value = evalMetric(pack, result, rp.metric);
      const threshold = tierThreshold(rp, tier);
      const tba = threshold === null;
      result.rp.push({ id: rp.id, label: rp.label, rp: rp.rp, metric: rp.metric, value, threshold, tba, met: tba || value === null ? null : value >= threshold });
    } else {
      const met = options.outcome ? options.outcome === rp.id : null;
      result.rp.push({ id: rp.id, label: rp.label, rp: rp.rp, metric: null, value: null, threshold: null, tba: false, met });
    }
  }
  result.rankingScore = result.rp.reduce((t, r) => t + (r.met ? r.rp : 0), 0);
  for (const id of [...pack.rankingPoints.map((r) => r.metric), ...pack.tiebreakers]) {
    if (id) result.metrics[id] = evalMetric(pack, result, id);
  }
  return result;
}

// ------------------------------------------------------------------------------------------------ metrics

function evalParsed(m: Metric, result: ScoreResult): number | null {
  switch (m.kind) {
    case 'count':
    case 'points': {
      const key = m.kind === 'count' ? 'count' : 'points';
      let t = 0;
      for (const id of m.achievements) {
        const s = result.byAchievement[id];
        if (!s) return null;
        t += m.period ? s[m.period][key] : s[key];
      }
      return t;
    }
    case 'pointsPart':
      return result[m.part];
    case 'rankingScore':
      return result.rankingScore;
    case 'avg':
      return evalParsed(m.of, result);
    case 'random':
      return null;
  }
}

/**
 * One metric for one match (`avg:x` gives x; `random` and unknown ids give null). `pack` completes the §4.8 signature;
 * the result already carries every achievement of the pack it was scored with.
 */
export function evalMetric(pack: SeasonPack, result: ScoreResult, id: string): number | null {
  const r = parseMetric(id);
  return r.ok ? evalParsed(r.metric, result) : null;
}

/**
 * Session values in the pack's tiebreak order (§4.8 session view): each metric averaged over the matches (rankingScore
 * becomes the average RP per match, like the official Ranking Score); `random` is null.
 */
export function sessionAverages(pack: SeasonPack, results: readonly ScoreResult[]): { metric: string; value: number | null }[] {
  return pack.tiebreakers.map((metric) => {
    if (metric === 'random') return { metric, value: null };
    const vals = results.map((r) => evalMetric(pack, r, metric)).filter((v): v is number => v !== null);
    return { metric, value: vals.length ? vals.reduce((t, v) => t + v, 0) / vals.length : null };
  });
}
