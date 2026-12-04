// The practice match sheet (PRACTICE-MATCH-SPEC 4.7, item 7b plan S6): what the Practice Match page records for one
// match, as pure functions so node tests can check them.
//
//   Sheet     Per-achievement values (switches per robot, levels, pattern slots, stacks, and at-rest counts), counter
//             events stamped with match time (a live tap lands in the period it happens; `assignPeriod` in score.ts),
//             fouls on both sides, the reserve entries, and the visible event log.
//   Undo      Every change keeps the sheet before it, so Undo (Ctrl+Z) restores exactly that sheet, log line included.
//   Scoring   `scoreSheet` hands the sheet to the one scoring engine (practice/score.ts); every number comes from the
//             season pack.  Everything here is a practice estimate.
//   Views     The scorer's groups (end of AUTO, during the match, at the end), unlock reasons, the reserve counter, the
//             tip assist, ranking point rows, and the totals summary read by screen readers.
//
// Pure and node-importable: runtime imports carry the .ts extension.  The runtime store is practice/matchStore.ts.
import type {
  Achievement, AllianceId, EventTier, ScoringPeriod, SeasonPack, SeasonParam, SeasonTiming,
} from '../../shared/season.ts';
import { assessList, parseElementRef, seasonTiming } from '../../shared/season.ts';
import {
  assignPeriod, flowerOwner, reserveAt, scoreMatch, unlockAtS,
  type AchievementValue, type EventSource, type MatchInputs, type ReserveState, type ScoreEvent, type ScoreResult,
} from './score.ts';
import { formatMatchClock } from './clock.ts';

// ------------------------------------------------------------------------------------------------ types

/** Solo: only our robot counts; Two robots: both robots of the alliance. */
export type MatchMode = 'solo' | 'two';

export interface FoulTally {
  minor: number;
  major: number;
}

/** One line of the event list. */
export interface MatchLogEntry {
  id: number;
  /** Match time in s (null before the start). */
  matchS: number | null;
  /** The period label ("AUTO", "Transition", "TELEOP"), or null before the start. */
  period: string | null;
  achievement: string | null;
  /** What changed, for example "HIVE TIP" or "PARK (AUTO)". */
  what: string;
  /** The change, for example "+1", "Robot 1 on", or "Red ALLIANCE: + red NECTAR". */
  change: string;
  source: EventSource;
}

export interface MatchSheet {
  values: Record<string, AchievementValue>;
  /** Counter changes with their match time. */
  events: ScoreEvent[];
  fouls: { committed: FoulTally; received: FoulTally };
  /** Reserve elements entered by the human player (BIOBUZZ G426). */
  reserveEntered: number;
  log: MatchLogEntry[];
}

/** The sheet and its undo history (each entry is the sheet before one change). */
export interface MatchDoc {
  sheet: MatchSheet;
  history: MatchSheet[];
  seq: number;
}

/** The most changes Undo can take back. */
export const UNDO_LIMIT = 200;

export type MatchChange =
  /** A live counter: +/- at the current match time, or in `period` (a correction in the review). */
  | { kind: 'counter'; achievement: string; delta: number; period?: ScoringPeriod; atS?: number; legal?: boolean | null }
  /** An at-rest count (absolute). */
  | { kind: 'set'; achievement: string; period: ScoringPeriod; value: number }
  | { kind: 'toggle'; achievement: string; period: ScoringPeriod; robot: number; on: boolean }
  | { kind: 'level'; achievement: string; period: ScoringPeriod; robot: number; level: string | null }
  | { kind: 'slot'; achievement: string; period: ScoringPeriod; slot: number; ref: string | null }
  | { kind: 'stackAdd'; achievement: string; stack: number; ref: string }
  | { kind: 'stackPop'; achievement: string; stack: number }
  | { kind: 'foul'; side: 'committed' | 'received'; foul: 'minor' | 'major'; delta: number; rule?: string | null }
  | { kind: 'reserve'; delta: number };

export interface ChangeContext {
  pack: SeasonPack;
  /** Match time now (s), or null before the start. */
  matchS: number | null;
  mode: MatchMode;
  source?: EventSource;
}

/** The tallest stack the scorer builds (a guard against runaway clicks; no game stacks this high). */
export const STACK_MAX = 12;

// ------------------------------------------------------------------------------------------------ basics

export function emptySheet(): MatchSheet {
  return { values: {}, events: [], fouls: { committed: { minor: 0, major: 0 }, received: { minor: 0, major: 0 } }, reserveEntered: 0, log: [] };
}

export function emptyDoc(): MatchDoc {
  return { sheet: emptySheet(), history: [], seq: 0 };
}

/** True when nothing was entered yet. */
export function sheetIsEmpty(s: MatchSheet): boolean {
  return s.log.length === 0;
}

/** Robots counted: 1 in Solo, the pack's robots per alliance with Two robots. */
export function robotCount(pack: Pick<SeasonPack, 'robotsPerAlliance'>, mode: MatchMode): number {
  return mode === 'solo' ? 1 : Math.max(1, pack.robotsPerAlliance);
}

/** "Our robot" in Solo, else "Robot 1", "Robot 2", ... */
export function robotNames(pack: Pick<SeasonPack, 'robotsPerAlliance'>, mode: MatchMode): string[] {
  const n = robotCount(pack, mode);
  return mode === 'solo' ? ['Our robot'] : Array.from({ length: n }, (_, i) => `Robot ${i + 1}`);
}

/** "0:42": match time since the start. */
export function matchTimeText(matchS: number | null): string {
  return matchS == null ? '—' : formatMatchClock(matchS);
}

/** The period label at match time `matchS` (the last period at the very end), or null outside the match. */
export function periodLabelAt(timing: SeasonTiming, matchS: number | null): string | null {
  if (matchS == null || !(matchS >= 0)) return null;
  let found: string | null = null;
  for (const p of timing.periods) if (p.startS <= matchS) found = p.label;
  return matchS > timing.totalS ? null : found;
}

/** "red NECTAR" for `nectar:red`, "POLLEN" for `pollen`. */
export function elementText(pack: Pick<SeasonPack, 'elements'>, ref: string): string {
  const r = parseElementRef(ref);
  if (!r) return ref;
  const label = pack.elements.find((e) => e.id === r.element)?.label ?? r.element;
  return r.alliance ? `${r.alliance} ${label}` : label;
}

/** Every element ref a pack can place: owned elements once per alliance, others once. */
export function elementRefs(pack: Pick<SeasonPack, 'elements' | 'alliances'>, ids?: readonly string[]): string[] {
  const out: string[] = [];
  for (const e of pack.elements) {
    if (ids && !ids.includes(e.id)) continue;
    if (e.owned) for (const a of pack.alliances) out.push(`${e.id}:${a}`);
    else out.push(e.id);
  }
  return out;
}

/** "Red" for `red` (alliance ids and other lowercase words shown as labels). */
export const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** "A", "A and B", or "A, B, and C" (the Oxford comma). */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

const lowerFirst = (s: string) => (s && !/^[A-Z]{2}/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** The scoring period an achievement's final (at-rest or end-of-match) value goes in: TELEOP when it scores there. */
export function finalPeriod(a: Achievement): ScoringPeriod {
  if (a.input === 'pattern') return a.pattern?.perMatch.teleop !== undefined ? 'teleop' : 'auto';
  if (a.input === 'levels' || a.input === 'stack') return 'teleop';
  return a.points?.teleop !== undefined || a.points?.auto === undefined ? 'teleop' : 'auto';
}

// ------------------------------------------------------------------------------------------------ groups

export interface ScorerItem {
  achievement: Achievement;
  /** The period this control writes. */
  period: ScoringPeriod;
}

export interface ScorerGroups {
  /** Checked at the end of AUTO (LEAVE, AUTO PARK, a pattern): frozen by the snapshot card. */
  endOfAuto: ScorerItem[];
  /** Counted as it happens: live counters (each change lands in its period) and stacks. */
  live: ScorerItem[];
  /** Entered at the end: at-rest counts and end-of-match switches and levels (TELEOP PARK). */
  atEnd: ScorerItem[];
}

/** Where each achievement's control goes on the scorer (§4.7 "grouped AUTO, TELEOP, and At the end"). */
export function scorerGroups(pack: SeasonPack): ScorerGroups {
  const g: ScorerGroups = { endOfAuto: [], live: [], atEnd: [] };
  for (const a of pack.achievements) {
    const assess = assessList(a);
    switch (a.input) {
      case 'counter': {
        if (!assess.length || assess.includes('live')) g.live.push({ achievement: a, period: 'teleop' });
        else if (assess.includes('endOfAuto') && !assess.some((x) => x === 'atRest' || x === 'endOfMatch')) g.endOfAuto.push({ achievement: a, period: 'auto' });
        else g.atEnd.push({ achievement: a, period: finalPeriod(a) });
        break;
      }
      case 'stack':
        g.live.push({ achievement: a, period: 'teleop' });
        break;
      case 'toggle': {
        if (a.points?.auto !== undefined) g.endOfAuto.push({ achievement: a, period: 'auto' });
        if (a.points?.teleop !== undefined) g.atEnd.push({ achievement: a, period: 'teleop' });
        break;
      }
      case 'levels': {
        if (assess.includes('endOfAuto')) g.endOfAuto.push({ achievement: a, period: 'auto' });
        if (!assess.length || assess.some((x) => x !== 'endOfAuto')) g.atEnd.push({ achievement: a, period: 'teleop' });
        break;
      }
      case 'pattern': {
        if (a.pattern?.perMatch.auto !== undefined) g.endOfAuto.push({ achievement: a, period: 'auto' });
        if (a.pattern?.perMatch.teleop !== undefined) g.atEnd.push({ achievement: a, period: 'teleop' });
        break;
      }
    }
  }
  return g;
}

// ------------------------------------------------------------------------------------------------ unlock

/** The pack rule that gates an achievement's unlock (a `timeGate` rule with the same `notBefore`), else its own rule. */
export function unlockRule(pack: SeasonPack, a: Achievement): string | null {
  const u = a.unlock;
  if (!u) return null;
  for (const r of pack.rules) {
    const checks = r.check === undefined ? [] : Array.isArray(r.check) ? r.check : [r.check];
    for (const c of checks) {
      if (c.kind === 'timeGate' && c.notBefore && c.notBefore.remainingS === u.remainingS && (c.notBefore.phase ?? u.phase) === u.phase) return r.id;
    }
  }
  return a.rule ?? null;
}

/** "FLOWER unlocks at 1:00 left in TELEOP (G410)", or null when the achievement has no unlock. */
export function unlockReason(pack: SeasonPack, a: Achievement): string | null {
  const u = a.unlock;
  if (!u) return null;
  const period = pack.periods.find((p) => p.id === u.phase)?.label ?? u.phase;
  const rule = unlockRule(pack, a);
  return `${a.label} unlocks at ${formatMatchClock(u.remainingS)} left in ${period}${rule ? ` (${rule})` : ''}`;
}

/** The clock as the scorer needs it. */
export interface ClockFacts {
  status: 'ready' | 'running' | 'ended';
  /** Match time now (s); null before the start. */
  matchS: number | null;
}

/** True while an achievement's input is still locked (before the start, or before its unlock time; never after the end). */
export function isLocked(pack: SeasonPack, a: Achievement, clock: ClockFacts): boolean {
  const at = unlockAtS(pack, a);
  if (at === null || clock.status === 'ended') return false;
  return clock.matchS == null || clock.matchS < at;
}

// ------------------------------------------------------------------------------------------------ changes

function periodOf(v: AchievementValue | undefined, p: ScoringPeriod): AchievementValue[ScoringPeriod] {
  return v?.[p];
}

/** The match time a review correction uses for a period: the start of the first such period, or the end of the match. */
export function correctionTime(pack: SeasonPack | null, period: ScoringPeriod): number {
  const t = seasonTiming(pack);
  if (period === 'auto') return t.periods.find((p) => p.kind === 'auto')?.startS ?? 0;
  return t.totalS;
}

/** The count of a live counter's events that land in `period` (unlock and legality aside). */
export function counterInPeriod(pack: SeasonPack, sheet: MatchSheet, achievement: string, period: ScoringPeriod): number {
  const a = pack.achievements.find((x) => x.id === achievement);
  let n = 0;
  for (const e of sheet.events) {
    if (e.achievement !== achievement) continue;
    if (assignPeriod(pack, e.matchS, a).scoresAs === period) n += e.delta;
  }
  const direct = sheet.values[achievement]?.[period];
  return Math.max(0, n + (typeof direct === 'number' ? direct : 0));
}

function setValue(sheet: MatchSheet, id: string, period: ScoringPeriod, value: AchievementValue[ScoringPeriod]): MatchSheet {
  const cur = sheet.values[id] ?? {};
  return { ...sheet, values: { ...sheet.values, [id]: { ...cur, [period]: value } } };
}

/** The label of the first period of a kind ("AUTO", "TELEOP"). */
export function periodName(pack: SeasonPack, p: ScoringPeriod): string {
  return seasonTiming(pack).periods.find((x) => x.kind === p)?.label ?? p.toUpperCase();
}

/**
 * Applies one change to the doc and logs it; the sheet before it goes on the undo history.  Returns the same doc when
 * the change does nothing (a live tap before the start, a count below zero, an unknown achievement, a full stack).
 */
export function applyChange(doc: MatchDoc, change: MatchChange, ctx: ChangeContext): MatchDoc {
  const { pack } = ctx;
  const timing = seasonTiming(pack);
  const sheet = doc.sheet;
  const source = ctx.source ?? 'you';
  const a = 'achievement' in change ? pack.achievements.find((x) => x.id === change.achievement) : undefined;
  if ('achievement' in change && !a) return doc;
  let next: MatchSheet | null = null;
  let what = a?.label ?? '';
  let change_ = '';
  let atS = ctx.matchS;
  const robots = robotNames(pack, ctx.mode);
  switch (change.kind) {
    case 'counter': {
      if (!a || !Number.isFinite(change.delta) || change.delta === 0) return doc;
      atS = change.atS ?? (change.period ? correctionTime(pack, change.period) : ctx.matchS);
      if (atS == null) return doc;
      const lands = assignPeriod(pack, atS, a).scoresAs;
      if (!lands) return doc;
      const have = counterInPeriod(pack, sheet, a.id, lands);
      const delta = Math.max(-have, Math.round(change.delta));
      if (delta === 0) return doc;
      const ev: ScoreEvent = { matchS: atS, achievement: a.id, delta, source };
      if (change.legal !== undefined) ev.legal = change.legal;
      next = { ...sheet, events: [...sheet.events, ev] };
      change_ = `${delta > 0 ? '+' : '−'}${Math.abs(delta)} (${periodName(pack, lands)})`;
      if (change.period) atS = ctx.matchS;
      break;
    }
    case 'set': {
      if (!a) return doc;
      const value = Math.max(0, Math.round(change.value));
      const cur = periodOf(sheet.values[a.id], change.period);
      if (cur === value) return doc;
      next = setValue(sheet, a.id, change.period, value);
      change_ = `set to ${value}`;
      break;
    }
    case 'toggle': {
      if (!a || change.robot < 0 || change.robot >= robots.length) return doc;
      const cur = periodOf(sheet.values[a.id], change.period);
      const list = Array.isArray(cur) ? (cur as unknown[]).map((x) => x === true) : [];
      while (list.length < robots.length) list.push(false);
      if (list[change.robot] === change.on) return doc;
      list[change.robot] = change.on;
      next = setValue(sheet, a.id, change.period, list);
      what = `${a.label} (${periodName(pack, change.period)})`;
      change_ = `${robots[change.robot]}: ${change.on ? 'yes' : 'no'}`;
      break;
    }
    case 'level': {
      if (!a || change.robot < 0 || change.robot >= robots.length) return doc;
      const cur = periodOf(sheet.values[a.id], change.period);
      const list = Array.isArray(cur) ? (cur as unknown[]).map((x) => (typeof x === 'string' ? x : null)) : [];
      while (list.length < robots.length) list.push(null);
      if (list[change.robot] === change.level) return doc;
      list[change.robot] = change.level;
      next = setValue(sheet, a.id, change.period, list);
      what = `${a.label} (${periodName(pack, change.period)})`;
      change_ = `${robots[change.robot]}: ${change.level ? (a.levels?.find((l) => l.id === change.level)?.label ?? change.level) : 'none'}`;
      break;
    }
    case 'slot': {
      const slots = a?.pattern?.slots ?? 0;
      if (!a || change.slot < 0 || change.slot >= slots) return doc;
      const cur = periodOf(sheet.values[a.id], change.period);
      const list = Array.isArray(cur) ? (cur as unknown[]).map((x) => (typeof x === 'string' ? x : null)) : [];
      while (list.length < slots) list.push(null);
      if (list[change.slot] === change.ref) return doc;
      list[change.slot] = change.ref;
      next = setValue(sheet, a.id, change.period, list);
      what = `${a.label} (${periodName(pack, change.period)})`;
      change_ = `slot ${change.slot + 1}: ${change.ref ? elementText(pack, change.ref) : 'empty'}`;
      break;
    }
    case 'stackAdd':
    case 'stackPop': {
      const spec = a?.stack;
      if (!a || !spec || change.stack < 0 || change.stack >= spec.count) return doc;
      const cur = periodOf(sheet.values[a.id], 'teleop');
      const stacks = Array.from({ length: spec.count }, (_, i) => (Array.isArray(cur) && Array.isArray((cur as unknown[])[i]) ? [...((cur as unknown[][])[i] as string[])] : []));
      const st = stacks[change.stack];
      const name = spec.names[change.stack] ?? `Stack ${change.stack + 1}`;
      if (change.kind === 'stackAdd') {
        const r = parseElementRef(change.ref);
        if (!r || !spec.elements.includes(r.element) || st.length >= STACK_MAX) return doc;
        st.push(change.ref);
        change_ = `${name}: + ${elementText(pack, change.ref)}`;
      } else {
        const top = st.pop();
        if (top === undefined) return doc;
        change_ = `${name}: removed ${elementText(pack, top)}`;
      }
      next = setValue(sheet, a.id, 'teleop', stacks);
      break;
    }
    case 'foul': {
      const tally = sheet.fouls[change.side];
      const value = Math.max(0, tally[change.foul] + Math.round(change.delta));
      if (value === tally[change.foul]) return doc;
      next = { ...sheet, fouls: { ...sheet.fouls, [change.side]: { ...tally, [change.foul]: value } } };
      what = change.side === 'committed' ? 'Fouls we committed' : 'Fouls credited to us';
      const d = value - tally[change.foul];
      change_ = `${d > 0 ? '+' : '−'}${Math.abs(d)} ${change.foul.toUpperCase()}${change.rule ? ` (${change.rule})` : ''}`;
      break;
    }
    case 'reserve': {
      const r = pack.staging?.reserve;
      if (!r) return doc;
      const value = Math.min(r.staged, Math.max(0, sheet.reserveEntered + Math.round(change.delta)));
      if (value === sheet.reserveEntered) return doc;
      next = { ...sheet, reserveEntered: value };
      const label = pack.elements.find((e) => e.id === r.element)?.label ?? r.element;
      what = `${label} entered (${r.rule})`;
      change_ = `${value > sheet.reserveEntered ? '+' : '−'}${Math.abs(value - sheet.reserveEntered)}`;
      break;
    }
  }
  if (!next) return doc;
  const seq = doc.seq + 1;
  const entry: MatchLogEntry = {
    id: seq,
    matchS: atS,
    period: periodLabelAt(timing, atS),
    achievement: a?.id ?? null,
    what,
    change: change_,
    source,
  };
  next = { ...next, log: [...next.log, entry] };
  const history = [...doc.history, sheet];
  if (history.length > UNDO_LIMIT) history.splice(0, history.length - UNDO_LIMIT);
  return { sheet: next, history, seq };
}

/** Takes back the last change (its log line too). The same doc when there is nothing to undo. */
export function undoChange(doc: MatchDoc): MatchDoc {
  if (!doc.history.length) return doc;
  const history = doc.history.slice(0, -1);
  return { sheet: doc.history[doc.history.length - 1], history, seq: doc.seq };
}

/** What Undo would take back, for its button label ("Undo HIVE TIP +1"), or null. */
export function undoLabel(doc: MatchDoc): string | null {
  if (!doc.history.length) return null;
  const last = doc.sheet.log[doc.sheet.log.length - 1];
  return last ? `${last.what} ${last.change}` : null;
}

// ------------------------------------------------------------------------------------------------ scoring

export interface SheetOptions {
  alliance: AllianceId;
  mode: MatchMode;
  eventTier: EventTier;
  matchSetup: Record<string, string>;
  /** The scoring window ended (the match ended): gauges may fill their at-rest counts. */
  final: boolean;
}

/** The engine's inputs for a sheet. */
export function sheetInputs(sheet: MatchSheet, matchSetup: Record<string, string>): MatchInputs {
  return { values: sheet.values, events: sheet.events, fouls: sheet.fouls, matchSetup };
}

/** Scores a sheet with the pack (practice estimate). */
export function scoreSheet(pack: SeasonPack, sheet: MatchSheet, o: SheetOptions): ScoreResult {
  return scoreMatch(pack, sheetInputs(sheet, o.matchSetup), {
    alliance: o.alliance,
    robots: robotCount(pack, o.mode),
    eventTier: o.eventTier,
    final: o.final,
    outcome: null,
  });
}

/** One sentence for the totals' polite live region: "Total 48 points: AUTO 28, TELEOP 20, fouls credited to us 0." */
export function totalsSummary(r: Pick<ScoreResult, 'total' | 'auto' | 'teleop' | 'foulsReceived' | 'foulsCommitted'>): string {
  const pts = (n: number) => `${n} ${n === 1 ? 'point' : 'points'}`;
  let s = `Total ${pts(r.total)}: AUTO ${r.auto}, TELEOP ${r.teleop}, fouls credited to us ${r.foulsReceived}.`;
  if (r.foulsCommitted) s += ` Fouls we gave away: ${r.foulsCommitted}.`;
  return s;
}

// ------------------------------------------------------------------------------------------------ ranking points

export interface RpRow {
  id: string;
  label: string;
  rp: number;
  value: number | null;
  threshold: number | null;
  tba: boolean;
  met: boolean | null;
  /** 0..1 for the bar. */
  share: number;
  /** "12 of 16", "12 (threshold TBA)". */
  text: string;
  /** "met", "not met yet", or "TBA". */
  status: string;
  /** "Partner robot not counted" in Solo when the metric adds per-robot achievements. */
  note: string | null;
}

/** The ranking point rows of the RP card (metric RPs only; WIN and TIE need an opponent). */
export function rpRows(pack: SeasonPack, result: ScoreResult, mode: MatchMode): RpRow[] {
  const perRobot = new Set(pack.achievements.filter((a) => a.input === 'toggle' || a.input === 'levels').map((a) => a.id));
  const rows: RpRow[] = [];
  for (const r of result.rp) {
    if (!r.metric) continue;
    const value = r.value ?? 0;
    const usesRobots = /^(count|points):/.test(r.metric) && r.metric.split(':')[1].split('@')[0].split('+').some((id) => perRobot.has(id));
    rows.push({
      id: r.id,
      label: r.label,
      rp: r.rp,
      value: r.value,
      threshold: r.threshold,
      tba: r.tba,
      met: r.met,
      share: r.threshold && r.threshold > 0 ? Math.min(1, Math.max(0, value / r.threshold)) : r.met ? 1 : 0,
      text: r.tba ? `${value} (threshold TBA)` : `${value} of ${r.threshold}`,
      status: r.tba ? 'TBA' : r.met ? 'met' : 'not met yet',
      note: mode === 'solo' && usesRobots ? 'Partner robot not counted' : null,
    });
  }
  return rows;
}

/** The ranking points that need an opponent ("WIN and TIE"), named for the card's note, or null. */
export function outcomeRpNote(pack: SeasonPack): string | null {
  const names = pack.rankingPoints.filter((r) => !r.metric).map((r) => r.label);
  if (!names.length) return null;
  return `${listWords(names)} need an opponent, so a solo practice match does not count ${names.length === 1 ? 'it' : 'them'}.`;
}

// ------------------------------------------------------------------------------------------------ reserve

export interface ReserveView extends ReserveState {
  element: string;
  rule: string;
  derived: boolean;
  entered: number;
  staged: number;
  /** "risk of G426 (MINOR per NECTAR or element)" when more were entered than allowed, else null. */
  risk: string | null;
}

/** The human-player reserve counter now (BIOBUZZ G426), or null when the pack has none. */
export function reserveView(pack: SeasonPack, sheet: MatchSheet, result: ScoreResult, clock: ClockFacts): ReserveView | null {
  const r = pack.staging?.reserve;
  if (!r) return null;
  const totalS = seasonTiming(pack).totalS;
  const remainingS = clock.status === 'ended' ? 0 : clock.matchS == null ? totalS : Math.max(0, totalS - clock.matchS);
  const ownTips = result.byAchievement[r.perAchievement.id]?.count ?? 0;
  const st = reserveAt(pack, ownTips, sheet.reserveEntered, remainingS);
  if (!st) return null;
  const penalty = pack.rules.find((x) => x.id === r.rule)?.penalty;
  const over = sheet.reserveEntered > st.allowed;
  return {
    ...st,
    element: pack.elements.find((e) => e.id === r.element)?.label ?? r.element,
    rule: r.rule,
    derived: r.derived,
    entered: sheet.reserveEntered,
    staged: r.staged,
    risk: over ? `risk of ${r.rule}${penalty ? ` (${penalty})` : ''}` : null,
  };
}

// ------------------------------------------------------------------------------------------------ tip assist

export interface TipAssist {
  /** The achievement the assist counts toward (HIVE TIP). */
  achievement: string;
  /** "Launched into CELL since the last tip: 5 of 8 (your measured count)". */
  text: string;
  launched: number;
  /** The measured count for the next tip, or null when the needed param is not set. */
  need: number | null;
  /** The param the next tip needs (unset: the card asks for it). */
  param: SeasonParam | null;
  first: boolean;
}

/** A result's `feeds` achievement and the result label, from the pack's shot-log words. */
export function feedingResult(pack: SeasonPack): { achievement: string; label: string; result: string } | null {
  const r = pack.results.find((x) => x.feeds);
  return r?.feeds ? { achievement: r.feeds, label: r.label, result: r.id } : null;
}

/** The params of the assist: the count after the first (the value model's `{per: param}`) and for the first one. */
export function assistParams(pack: SeasonPack, achievement: string): { first: SeasonParam | null; after: SeasonParam | null } {
  let afterId: string | null = null;
  for (const m of pack.valueModels) {
    for (const p of m.perPiece) {
      if (p.achievement === achievement && typeof p.factor === 'object' && 'per' in p.factor) afterId = p.factor.per;
    }
  }
  const after = afterId ? (pack.params.find((p) => p.id === afterId) ?? null) : null;
  const first = pack.params.find((p) => p.id !== afterId && /^first/i.test(p.id) && (!after || p.element === after.element)) ?? null;
  return { first, after };
}

/** A shot of this match whose result feeds an assist (shot id → its match time and the achievement). */
export type ShotFeeds = Record<string, { matchS: number; achievement: string }>;

/**
 * The tip assist (§4.7): launches into the CELL since the last tip, against the measured count for the first tip and
 * for every tip after it.  It never adds a tip by itself.  Null when no shot-log word feeds an achievement.
 */
export function tipAssist(pack: SeasonPack, sheet: MatchSheet, feeds: ShotFeeds, params: Record<string, number | null>, result: ScoreResult): TipAssist | null {
  const f = feedingResult(pack);
  if (!f) return null;
  const a = pack.achievements.find((x) => x.id === f.achievement);
  if (!a) return null;
  const tips = result.byAchievement[a.id]?.count ?? 0;
  let lastTip = -Infinity;
  for (const e of sheet.events) if (e.achievement === a.id && e.delta > 0 && e.matchS > lastTip) lastTip = e.matchS;
  const launched = Object.values(feeds).filter((x) => x.achievement === a.id && x.matchS > lastTip).length;
  const ps = assistParams(pack, a.id);
  const first = tips === 0;
  const param = first ? (ps.first ?? ps.after) : ps.after;
  const v = param ? params[param.id] : null;
  const need = typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
  const since = first ? 'since the start' : 'since the last tip';
  const what = `Launched ${lowerFirst(f.label)} ${since}`;
  const text = need === null ? `${what}: ${launched}` : `${what}: ${launched} of ${need} (your measured count)`;
  return { achievement: a.id, text, launched, need, param, first };
}

/** The note the assist shows while its param is not set. */
export const TIP_ASSIST_UNSET = 'Set your tip counts in Season rules to see this';

// ------------------------------------------------------------------------------------------------ counters

/** "lands in AUTO" / "lands in TELEOP (penalized)" for a live counter at match time `matchS`, or null. */
export function landsInText(pack: SeasonPack, a: Achievement, matchS: number | null): string | null {
  if (matchS == null) return null;
  const at = assignPeriod(pack, matchS, a);
  if (!at.scoresAs) return null;
  return `lands in ${periodName(pack, at.scoresAs)}${at.penalized ? ' (penalized)' : ''}`;
}

/** Points per unit of an achievement in a period, for the counter's "x 20" note. */
export function pointsEach(a: Achievement, period: ScoringPeriod): number {
  return a.points?.[period] ?? 0;
}

/** Plain words for an achievement's points: "AUTO 20, TELEOP 20 each". */
export function pointsWords(pack: SeasonPack, a: Achievement): string {
  const parts: string[] = [];
  for (const p of ['auto', 'teleop'] as const) {
    const n = a.points?.[p];
    if (n !== undefined && n !== 0) parts.push(`${periodName(pack, p)} ${n}`);
  }
  return parts.length ? `${parts.join(', ')} each` : '';
}

/** Owner and bottom bonus of one stack, in words. */
export function stackWords(pack: SeasonPack, a: Achievement, stack: readonly string[], alliance: AllianceId): { owner: string; bonus: string | null; mine: boolean } {
  const spec = a.stack;
  if (!spec) return { owner: '', bonus: null, mine: false };
  const owner = flowerOwner(stack, spec);
  const ownerLabel = pack.elements.find((e) => e.id === spec.owner.element)?.label ?? spec.owner.element;
  const ownerText = owner ? `Owner: ${cap(owner)}${owner === alliance ? ' (us)' : ''}` : `No owner (no ${ownerLabel})`;
  let bonus: string | null = null;
  const bb = spec.bottomBonus;
  if (bb) {
    const b = stack.length ? parseElementRef(stack[0]) : null;
    const label = pack.elements.find((e) => e.id === bb.element)?.label ?? bb.element;
    const has = !!b && b.element === bb.element && !!owner && (b.alliance === null || b.alliance === owner);
    bonus = has ? `Bottom ${label} bonus: +${bb.points}${bb.reading ? ' (a reading of the manual)' : ''}` : `No bottom ${label} bonus`;
  }
  return { owner: ownerText, bonus, mine: owner === alliance };
}

/** The phase pill glyph (never color alone: the text is always next to it). */
export function phaseGlyph(status: ClockFacts['status'], handsOff: boolean): string {
  if (status === 'ended') return '■';
  if (handsOff) return '◐';
  return status === 'running' ? '●' : '○';
}
