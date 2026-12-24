/**
 * The practice log record: one saved practice match (`kinetic.practice/1`),
 * its Markdown, CSV, and JSON exports, the session view's numbers, the Test Day summary, and the browser fallback store.
 *
 *   Record     `buildPracticeMatch` turns the Practice page's sheet into a `PracticeMatch`: the pack it was scored with
 *              (id, manual version, checked date), mode, alliance, event tier, match setup, the team's params, the inputs,
 *              the counter events with their period, the change log, the result, notes, OpModes, the recording, and the
 *              ids of the shot-log rows of the match.  `parsePracticeMatch` reads one back (unknown keys are kept).
 *   Markdown   Per match: a header with the pack and manual version, the achievements by period, totals, ranking
 *              points, fouls with their rule ids, notes, OpModes, the recording, the shots, and the practice-estimate
 *              line.  Per session: the day's table, averages in the pack's tiebreak order, best, worst, and RP hit rates.
 *   CSV        One row per match: fixed columns, then one column per achievement and scoring period (points) from the pack.
 *   Storage    The desktop app keeps files in userData/practice/<yyyy-mm-dd>/<id>.practice.json (practice.* IPC); the
 *              browser keeps the last PRACTICE_LOCAL_MAX matches in localStorage (`readLocalPractice` never throws).
 *
 * Any team and any season: every label and column comes from the pack.  Every number is a practice estimate.
 * Pure and node-importable (node --test): type-only imports from @shared, runtime imports with the .ts extension.
 */
import type { AllianceId, EventTier, Metric, ScoringPeriod, SeasonPack } from '../../shared/season.ts';
import { SCORING_PERIODS, parseMetric, seasonTiming } from '../../shared/season.ts';
import { PRACTICE_NAME_RE } from '../../shared/ipc.ts';
import { plural } from '../lib/text.ts';
import { sessionAverages, type EventSource, type MatchInputs, type ScoreResult } from './score.ts';
import { cap, listWords, matchTimeText, periodLabelAt, scoreSheet, type MatchMode, type MatchSheet } from './match.ts';

// ------------------------------------------------------------------------------------------------ format

export const PRACTICE_FORMAT = 'kinetic.practice/1';
/** The practice log in the browser (no desktop app): a JSON list, oldest first. */
export const PRACTICE_LOCAL_KEY = 'kinetic.practice.log';
/** The most matches the browser keeps (the oldest go first). */
export const PRACTICE_LOCAL_MAX = 50;
/** A match id is also its file name: lowercase letters, digits, and dashes (`practice-20261203-140322`); the same rule
 *  the main process checks (shared/ipc.ts PRACTICE_NAME_RE), so a record that reads here can always be saved. */
export const PRACTICE_ID_RE = PRACTICE_NAME_RE;
/** The line every export carries. */
export const PRACTICE_ESTIMATE = 'Practice estimate. Official scores come from the referees.';

/** A counter change of the match (§4.8 `events`). */
export interface PracticeEvent {
  /** Local ms (the recorder's clock), when known. */
  lt?: number;
  matchS: number;
  /** The period label it happened in ("AUTO", "Transition", "TELEOP"). */
  period: string | null;
  achievement: string;
  delta: number;
  source: EventSource;
}

/** One line of the page's event list (every change, not only counters). */
export interface PracticeLogLine {
  matchS: number | null;
  period: string | null;
  what: string;
  change: string;
  source: EventSource;
}

export interface PracticePackRef {
  id: string;
  name: string;
  years?: string;
  /** The manual version the pack follows (its `source.version`). */
  version: string;
  document?: string;
  checkedOn: string;
}

export interface PracticeMatch {
  format: string;
  id: string;
  /** ISO time of the start (or of the first save, for a sheet filled in without a clock). */
  startedAt: string;
  /** ISO time of the last save. */
  savedAt: string;
  pack: PracticePackRef;
  mode: MatchMode;
  alliance: AllianceId;
  eventTier: EventTier;
  matchSetup: Record<string, string>;
  /** The team's Season rules params when it was saved. */
  params: Record<string, number | null>;
  inputs: MatchInputs & { reserveEntered?: number };
  events: PracticeEvent[];
  log: PracticeLogLine[];
  result: ScoreResult;
  notes: string;
  /** The OpModes the robot ran in the match (AUTO, then TELEOP). */
  opModes: string[];
  /** The recording file (or name) made during the match. */
  recording?: string;
  /** Ids of the shot-log rows of the match. */
  shots: string[];
  /** The match was stopped before its end. */
  aborted?: boolean;
  /** The Review at the end was finished. */
  reviewed?: boolean;
  [key: string]: unknown;
}

export interface BuildInput {
  pack: SeasonPack;
  sheet: MatchSheet;
  id: string;
  startedAt: string;
  savedAt?: string;
  mode: MatchMode;
  alliance: AllianceId;
  eventTier: EventTier;
  matchSetup: Record<string, string>;
  params?: Record<string, number | null>;
  notes?: string;
  opModes?: readonly (string | null | undefined)[];
  recording?: string | null;
  shots?: readonly string[];
  /** The scoring window ended (the Review): gauges count. Default true. */
  final?: boolean;
  aborted?: boolean;
  reviewed?: boolean;
}

/** The record of one practice match. */
export function buildPracticeMatch(b: BuildInput): PracticeMatch {
  const timing = seasonTiming(b.pack);
  const result = scoreSheet(b.pack, b.sheet, { alliance: b.alliance, mode: b.mode, eventTier: b.eventTier, matchSetup: b.matchSetup, final: b.final ?? true });
  const opModes: string[] = [];
  for (const o of b.opModes ?? []) if (o && !opModes.includes(o)) opModes.push(o);
  const rec: PracticeMatch = {
    format: PRACTICE_FORMAT,
    id: b.id,
    startedAt: b.startedAt,
    savedAt: b.savedAt ?? new Date().toISOString(),
    pack: {
      id: b.pack.id,
      name: b.pack.name,
      years: b.pack.years,
      version: b.pack.source.version,
      document: b.pack.source.document,
      checkedOn: b.pack.source.checkedOn,
    },
    mode: b.mode,
    alliance: b.alliance,
    eventTier: b.eventTier,
    matchSetup: { ...b.matchSetup },
    params: { ...(b.params ?? {}) },
    inputs: {
      values: b.sheet.values,
      events: b.sheet.events,
      fouls: b.sheet.fouls,
      matchSetup: { ...b.matchSetup },
      reserveEntered: b.sheet.reserveEntered,
    },
    events: b.sheet.events.map((e) => ({
      matchS: e.matchS,
      period: periodLabelAt(timing, e.matchS),
      achievement: e.achievement,
      delta: e.delta,
      source: e.source ?? 'you',
    })),
    log: b.sheet.log.map((l) => ({ matchS: l.matchS, period: l.period, what: l.what, change: l.change, source: l.source })),
    result,
    notes: b.notes ?? '',
    opModes,
    shots: [...(b.shots ?? [])],
  };
  if (b.recording) rec.recording = b.recording;
  if (b.aborted) rec.aborted = true;
  if (b.reviewed) rec.reviewed = true;
  return rec;
}

// ------------------------------------------------------------------------------------------------ reading

export type PracticeParse = { ok: true; match: PracticeMatch } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const strOr = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

/** A result with every number present (older or hand-edited files may miss some). */
function normalizeResult(r: Record<string, unknown>): ScoreResult {
  return {
    byAchievement: isObj(r.byAchievement) ? (r.byAchievement as ScoreResult['byAchievement']) : {},
    auto: num(r.auto),
    teleop: num(r.teleop),
    noFouls: num(r.noFouls, num(r.auto) + num(r.teleop)),
    foulsReceived: num(r.foulsReceived),
    foulsCommitted: num(r.foulsCommitted),
    total: num(r.total),
    rp: Array.isArray(r.rp) ? (r.rp as ScoreResult['rp']) : [],
    rankingScore: num(r.rankingScore),
    metrics: isObj(r.metrics) ? (r.metrics as ScoreResult['metrics']) : {},
    penalized: Array.isArray(r.penalized) ? (r.penalized as ScoreResult['penalized']) : [],
    ignoredDecreases: num(r.ignoredDecreases),
    notes: Array.isArray(r.notes) ? (r.notes as unknown[]).filter((x): x is string => typeof x === 'string') : [],
  };
}

/** Reads a saved match (text or parsed JSON). Any `kinetic.practice/1.x` reads; unknown keys are kept. */
export function parsePracticeMatch(raw: unknown): PracticeParse {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return { ok: false, error: 'Not valid JSON.' };
    }
  }
  if (!isObj(v)) return { ok: false, error: 'Not a JSON object.' };
  if (typeof v.format !== 'string' || !/^kinetic\.practice\/1(\.|$)/.test(v.format)) return { ok: false, error: `Not a ${PRACTICE_FORMAT} file.` };
  if (typeof v.id !== 'string' || !PRACTICE_ID_RE.test(v.id)) return { ok: false, error: 'The match id is missing or not a file name.' };
  if (typeof v.startedAt !== 'string' || Number.isNaN(Date.parse(v.startedAt))) return { ok: false, error: 'The start time is missing.' };
  if (!isObj(v.result) || typeof v.result.total !== 'number') return { ok: false, error: 'The result is missing.' };
  const p = isObj(v.pack) ? v.pack : {};
  const match: PracticeMatch = {
    ...v,
    format: v.format,
    id: v.id,
    startedAt: v.startedAt,
    savedAt: strOr(v.savedAt, v.startedAt),
    pack: { ...p, id: strOr(p.id), name: strOr(p.name, strOr(p.id, 'Season rules')), version: strOr(p.version), checkedOn: strOr(p.checkedOn) },
    mode: v.mode === 'two' ? 'two' : 'solo',
    alliance: v.alliance === 'blue' ? 'blue' : 'red',
    eventTier: v.eventTier === 'regional' || v.eventTier === 'championship' ? v.eventTier : 'default',
    matchSetup: isObj(v.matchSetup) ? (v.matchSetup as Record<string, string>) : {},
    params: isObj(v.params) ? (v.params as Record<string, number | null>) : {},
    inputs: isObj(v.inputs) ? (v.inputs as PracticeMatch['inputs']) : {},
    events: Array.isArray(v.events) ? (v.events as PracticeEvent[]) : [],
    log: Array.isArray(v.log) ? (v.log as PracticeLogLine[]) : [],
    result: normalizeResult(v.result),
    notes: strOr(v.notes),
    opModes: Array.isArray(v.opModes) ? (v.opModes as unknown[]).filter((x): x is string => typeof x === 'string') : [],
    shots: Array.isArray(v.shots) ? (v.shots as unknown[]).map(String) : [],
  };
  if (typeof v.recording !== 'string' || !v.recording) delete match.recording;
  return { ok: true, match };
}

// ------------------------------------------------------------------------------------------------ names and days

const pad = (n: number) => String(n).padStart(2, '0');

/** The local day of an ISO time: `2026-12-03` (the practice log's folder). */
export function practiceDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '0000-00-00';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "14:03" (local time of day). */
export function practiceTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The start time a match id carries (`practice-20261203-140322`), as an ISO time, or null. */
export function startFromId(id: string, ref: Date = new Date()): string | null {
  const m = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(id);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return Number.isNaN(d.getTime()) || d.getTime() > ref.getTime() + 86_400_000 ? null : d.toISOString();
}

/** Newest first, then by id. */
export function sortMatches(list: readonly PracticeMatch[]): PracticeMatch[] {
  return [...list].sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : a.id < b.id ? 1 : -1));
}

// ------------------------------------------------------------------------------------------------ words

const PART_WORDS: Record<string, string> = {
  auto: 'AUTO points',
  teleop: 'TELEOP points',
  noFouls: 'points without fouls',
  foulsReceived: 'fouls credited to us',
  foulsCommitted: 'fouls we gave away',
  total: 'total points',
};

function periodWord(pack: SeasonPack | null, p: ScoringPeriod): string {
  return pack ? (seasonTiming(pack).periods.find((x) => x.kind === p)?.label ?? p.toUpperCase()) : p.toUpperCase();
}

function achievementLabel(pack: SeasonPack | null, id: string, result?: ScoreResult): string {
  return pack?.achievements.find((a) => a.id === id)?.label ?? result?.byAchievement[id]?.label ?? id;
}

function describeMetric(pack: SeasonPack | null, m: Metric): string {
  switch (m.kind) {
    case 'count':
    case 'points': {
      const names = listWords(m.achievements.map((id) => achievementLabel(pack, id)));
      return `${names}${m.period ? ` (${periodWord(pack, m.period)})` : ''} ${m.kind === 'count' ? 'count' : 'points'}`;
    }
    case 'pointsPart':
      return PART_WORDS[m.part] ?? m.part;
    case 'rankingScore':
      return 'Ranking score (average RP per match)';
    case 'avg': {
      const inner = describeMetric(pack, m.of);
      return `Average ${/^[A-Z]{2}/.test(inner) ? inner : inner[0].toLowerCase() + inner.slice(1)}`;
    }
    case 'random':
      return 'Random draw';
  }
}

/** A metric id in words: `avg:points:noFouls` → "Average points without fouls". */
export function metricLabel(pack: SeasonPack | null, id: string): string {
  const r = parseMetric(id);
  return r.ok ? describeMetric(pack, r.metric) : id;
}

/** "Solo: our robot" or "Two robots". */
export function modeWords(rec: Pick<PracticeMatch, 'mode'>): string {
  return rec.mode === 'two' ? 'Two robots' : 'Solo: our robot';
}

const TIER_WORDS: Record<EventTier, string> = { default: 'default', regional: 'regional', championship: 'championship' };

/** "Rules: BIOBUZZ 2026-27, Competition Manual TU11 (checked 2026-12-02)". */
export function packWords(p: PracticePackRef): string {
  const name = [p.name || p.id, p.years].filter(Boolean).join(' ');
  const manual = [p.document, p.version].filter(Boolean).join(' ');
  return `Rules: ${name}${manual ? `, ${manual}` : ''}${p.checkedOn ? ` (checked ${p.checkedOn})` : ''}`;
}

/** "3 of 5 met" style ranking point words: met, not met, or not decided. */
function rpCounts(r: ScoreResult): { met: number; missed: number; open: number } {
  let met = 0;
  let missed = 0;
  let open = 0;
  for (const x of r.rp) {
    if (x.met === true) met++;
    else if (x.met === false) missed++;
    else open++;
  }
  return { met, missed, open };
}

/** The ranking points met in a match, in words ("SWARM and HIVE"), or "none". */
export function rpMetWords(r: ScoreResult): string {
  const met = r.rp.filter((x) => x.met === true).map((x) => x.label);
  return met.length ? listWords(met) : 'none';
}

/** The short summary Test Day attaches to a checklist step. */
export function practiceSummaryText(rec: PracticeMatch): string {
  const r = rec.result;
  const c = rpCounts(r);
  const lines = [
    `Practice match ${rec.id} (${modeWords(rec)}, ${cap(rec.alliance)} alliance${rec.aborted ? ', stopped early' : ''})`,
    `Total ${plural(r.total, 'point')}: AUTO ${r.auto}, TELEOP ${r.teleop}, fouls credited to us ${r.foulsReceived}. Fouls we gave away: ${r.foulsCommitted}.`,
    `Ranking points: ${r.rankingScore} (met: ${rpMetWords(r)}; ${c.missed} not met${c.open ? `, ${c.open} not decided` : ''}).`,
    packWords(rec.pack) + '.',
  ];
  if (rec.recording) lines.push(`Recording: ${rec.recording}`);
  if (rec.notes.trim()) lines.push(`Notes: ${rec.notes.trim().replace(/\s*\n\s*/g, ' ')}`);
  lines.push(PRACTICE_ESTIMATE);
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------------------ Markdown

/** A Markdown table cell: no pipes or line breaks. */
export function mdCell(v: unknown): string {
  return String(v ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function table(head: string[], align: string[], rows: unknown[][]): string[] {
  return [`| ${head.map(mdCell).join(' | ')} |`, `|${align.join('|')}|`, ...rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`)];
}

/** The achievements of a result in the pack's order (achievements the pack no longer has last). */
function achievementIds(rec: PracticeMatch, pack: SeasonPack | null): string[] {
  const have = Object.keys(rec.result.byAchievement);
  const order = pack ? pack.achievements.map((a) => a.id).filter((id) => have.includes(id)) : [];
  return [...order, ...have.filter((id) => !order.includes(id))];
}

function rpStatusWords(x: ScoreResult['rp'][number]): string {
  if (x.met === true) return '✓ met';
  if (x.tba) return 'TBA';
  if (x.met === false) return '✕ not met';
  return 'not decided';
}

const longDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${practiceDay(iso)} ${practiceTime(iso)}`;
};

/** One match as Markdown (§4.8 Export). `pack` (the same season, when available) gives labels and the period names. */
export function practiceMarkdown(rec: PracticeMatch, pack: SeasonPack | null = null): string {
  const r = rec.result;
  const out: string[] = [];
  out.push(`# Practice match ${rec.id}`, '');
  out.push(`${longDate(rec.startedAt)}. ${modeWords(rec)}, ${cap(rec.alliance)} alliance, ${TIER_WORDS[rec.eventTier]} ranking point targets.`);
  out.push(`${packWords(rec.pack)}.`);
  if (rec.aborted) out.push('The match was stopped before its end.');
  out.push('', `*${PRACTICE_ESTIMATE}*`, '');

  out.push('## Totals', '');
  out.push(
    ...table(
      ['AUTO', 'TELEOP', 'Fouls credited to us', 'Total', 'Fouls we gave away'],
      ['---:', '---:', '---:', '---:', '---:'],
      [[r.auto, r.teleop, r.foulsReceived, r.total, r.foulsCommitted]],
    ),
    '',
  );

  const ids = achievementIds(rec, pack);
  const auto = periodWord(pack, 'auto');
  const teleop = periodWord(pack, 'teleop');
  out.push('## Achievements', '');
  if (ids.length) {
    out.push(
      ...table(
        ['Achievement', `${auto} count`, `${auto} points`, `${teleop} count`, `${teleop} points`, 'Points'],
        ['---', '---:', '---:', '---:', '---:', '---:'],
        ids.map((id) => {
          const a = r.byAchievement[id];
          return [achievementLabel(pack, id, r), a.auto.count, a.auto.points, a.teleop.count, a.teleop.points, a.points];
        }),
      ),
      '',
    );
  } else out.push('Nothing scored.', '');

  out.push('## Ranking points', '');
  if (r.rp.length) {
    out.push(
      ...table(
        ['Ranking point', 'RP', 'Value', 'Target', 'Status'],
        ['---', '---:', '---:', '---:', '---'],
        r.rp.map((x) => [x.label, x.rp, x.value ?? '—', x.tba ? 'TBA' : (x.threshold ?? '—'), rpStatusWords(x)]),
      ),
      '',
      `Ranking points earned: ${r.rankingScore}.${rec.mode === 'solo' ? ' Solo match: the partner robot is not counted.' : ''}`,
      '',
    );
  } else out.push('These rules have no ranking points.', '');

  const fouls = rec.inputs.fouls;
  const fc = fouls?.committed ?? {};
  const fr = fouls?.received ?? {};
  const foulLines = rec.log.filter((l) => /^Fouls\b/.test(l.what));
  const rules = [...new Set(foulLines.map((l) => /\(([^()]+)\)\s*$/.exec(l.change)?.[1]).filter((x): x is string => !!x))];
  const penalties = r.penalized.filter((p) => p.pieces > 0);
  out.push('## Fouls', '');
  out.push(`- We committed: ${fc.minor ?? 0} MINOR, ${fc.major ?? 0} MAJOR (${plural(r.foulsCommitted, 'point')} to the opponent).`);
  out.push(`- Credited to us: ${fr.minor ?? 0} MINOR, ${fr.major ?? 0} MAJOR (${plural(r.foulsReceived, 'point')}).`);
  if (rules.length) out.push(`- Rules: ${listWords(rules)}.`);
  for (const p of penalties) {
    out.push(`- ${achievementLabel(pack, p.achievement, r)}: ${p.pieces} launched outside the launch areas (${p.rule}, ${p.foul.toUpperCase()}${p.scored ? ', scored but penalized' : ', not scored'}).`);
  }
  out.push('');

  if (r.notes.length) out.push('## Not counted', '', ...r.notes.map((n) => `- ${n}`), '');
  out.push('## Notes', '', rec.notes.trim() ? rec.notes.trim() : 'None.', '');
  out.push('## Robot', '');
  out.push(`- OpModes: ${rec.opModes.length ? rec.opModes.map((o) => `\`${o.replace(/`/g, "'")}\``).join(', ') : 'none (manual clock)'}`);
  out.push(`- Recording: ${rec.recording ? `\`${rec.recording.replace(/`/g, "'")}\`` : 'none'}`);
  out.push(`- Shot log: ${rec.shots.length ? `${plural(rec.shots.length, 'shot')} linked to this match` : 'no shots linked'}`);
  out.push('');

  out.push('## Events', '');
  if (rec.log.length) {
    out.push(
      ...table(
        ['Time', 'Period', 'What', 'Change', 'Source'],
        ['---:', '---', '---', '---', '---'],
        rec.log.map((l) => [matchTimeText(l.matchS), l.period ?? 'Before the start', l.what, l.change, SOURCE_WORDS[l.source] ?? l.source]),
      ),
      '',
    );
  } else out.push('No changes were logged.', '');
  return out.join('\n');
}

const SOURCE_WORDS: Record<string, string> = { you: 'You', robot: 'Robot', simulator: 'Simulator', shot: 'Shot log' };

// ------------------------------------------------------------------------------------------------ session

export interface SessionAverage {
  metric: string;
  label: string;
  value: number | null;
}

export interface RpRate {
  id: string;
  label: string;
  met: number;
  /** Matches where it was decided (met or not met). */
  decided: number;
  /** met ÷ decided, or null when none was decided. */
  rate: number | null;
}

export interface SessionSummary {
  count: number;
  /** In the pack's tiebreak order (`random` left out). */
  averages: SessionAverage[];
  best: PracticeMatch | null;
  worst: PracticeMatch | null;
  rpRates: RpRate[];
}

/**
 * The session view's numbers: averages in the pack's tiebreak order (the ranking score is the average RP per match),
 * the best and worst match by total points (ties: the earlier match), and how often each ranking point was met.
 * Matches scored with another pack still count for the totals, but metrics come from their stored results.
 */
export function sessionSummary(pack: SeasonPack | null, list: readonly PracticeMatch[]): SessionSummary {
  const ms = [...list].sort((a, b) => (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : 0));
  const results = ms.map((m) => m.result);
  const averages: SessionAverage[] = pack
    ? sessionAverages(pack, results)
        .filter((a) => a.metric !== 'random')
        .map((a) => ({ metric: a.metric, label: metricLabel(pack, a.metric), value: a.value }))
    : [];
  if (!pack && results.length) {
    const avg = (f: (r: ScoreResult) => number) => results.reduce((t, r) => t + f(r), 0) / results.length;
    averages.push(
      { metric: 'rankingScore', label: metricLabel(null, 'rankingScore'), value: avg((r) => r.rankingScore) },
      { metric: 'avg:points:noFouls', label: metricLabel(null, 'avg:points:noFouls'), value: avg((r) => r.noFouls) },
    );
  }
  let best: PracticeMatch | null = null;
  let worst: PracticeMatch | null = null;
  for (const m of ms) {
    if (!best || m.result.total > best.result.total) best = m;
    if (!worst || m.result.total < worst.result.total) worst = m;
  }
  const rates = new Map<string, RpRate>();
  for (const m of ms) {
    for (const x of m.result.rp) {
      const cur = rates.get(x.id) ?? { id: x.id, label: x.label, met: 0, decided: 0, rate: null };
      if (x.met !== null) {
        cur.decided++;
        if (x.met) cur.met++;
      }
      rates.set(x.id, cur);
    }
  }
  const order = pack?.rankingPoints.map((r) => r.id) ?? [];
  const rpRates = [...rates.values()]
    .map((r) => ({ ...r, rate: r.decided ? r.met / r.decided : null }))
    .sort((a, b) => {
      const ia = order.indexOf(a.id);
      const ib = order.indexOf(b.id);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    });
  return { count: ms.length, averages, best, worst, rpRates };
}

/** A number for a table: whole numbers as they are, others with one decimal; "—" for none. */
export function numText(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** "2 of 5 (40%)" or "Not decided". */
export function rateText(r: RpRate): string {
  return r.rate === null ? 'Not decided' : `${r.met} of ${r.decided} (${Math.round(r.rate * 100)}%)`;
}

/** A day of matches as Markdown (§4.8 Export, per session). */
export function sessionMarkdown(pack: SeasonPack | null, list: readonly PracticeMatch[], day?: string): string {
  const ms = [...list].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
  const s = sessionSummary(pack, ms);
  const out: string[] = [];
  out.push(`# Practice session ${day ?? (ms[0] ? practiceDay(ms[0].startedAt) : '')}`.trim(), '');
  if (ms[0]) out.push(`${packWords(ms[0].pack)}. ${ms.length} match${ms.length === 1 ? '' : 'es'}.`);
  out.push('', `*${PRACTICE_ESTIMATE}*`, '');
  out.push('## Matches', '');
  if (ms.length) {
    out.push(
      ...table(
        ['Time', 'Match', 'Total', 'AUTO', 'TELEOP', 'Fouls credited to us', 'Fouls we gave away', 'RP', 'RP met', 'Notes'],
        ['---', '---', '---:', '---:', '---:', '---:', '---:', '---:', '---', '---'],
        ms.map((m) => [practiceTime(m.startedAt), m.id, m.result.total, m.result.auto, m.result.teleop, m.result.foulsReceived, m.result.foulsCommitted, m.result.rankingScore, rpMetWords(m.result), m.notes]),
      ),
      '',
    );
  } else out.push('No matches.', '');
  if (s.averages.length) {
    out.push('## Averages (tiebreak order)', '');
    out.push(...table(['Metric', 'Average'], ['---', '---:'], s.averages.map((a) => [a.label, numText(a.value)])), '');
  }
  if (s.best && s.worst) {
    out.push('## Best and worst', '');
    out.push(`- Best: ${plural(s.best.result.total, 'point')} (${practiceTime(s.best.startedAt)}, ${s.best.id})`);
    out.push(`- Worst: ${plural(s.worst.result.total, 'point')} (${practiceTime(s.worst.startedAt)}, ${s.worst.id})`);
    out.push('');
  }
  if (s.rpRates.length) {
    out.push('## Ranking point hit rates', '');
    out.push(...table(['Ranking point', 'Met'], ['---', '---'], s.rpRates.map((r) => [r.label, rateText(r)])), '');
  }
  return out.join('\n');
}

// ------------------------------------------------------------------------------------------------ CSV

/** A CSV cell (RFC 4180 quoting; a leading = + - @ is prefixed so spreadsheets never run it as a formula). */
export function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The CSV header: fixed columns, then `<achievement id> <period> points` per achievement and scoring period. */
export function csvColumns(pack: SeasonPack | null, list: readonly PracticeMatch[] = []): { fixed: string[]; achievements: { id: string; period: ScoringPeriod; header: string }[] } {
  const fixed = [
    'match', 'day', 'time', 'season', 'manual', 'mode', 'alliance', 'event tier', 'aborted',
    'auto', 'teleop', 'no fouls', 'fouls credited to us', 'fouls we gave away', 'total', 'ranking points', 'rp met',
    'minor committed', 'major committed', 'minor credited', 'major credited', 'opmodes', 'recording', 'shots', 'notes',
  ];
  const ids: string[] = pack ? pack.achievements.map((a) => a.id) : [];
  for (const m of list) for (const id of Object.keys(m.result.byAchievement)) if (!ids.includes(id)) ids.push(id);
  const achievements = ids.flatMap((id) => SCORING_PERIODS.map((period) => ({ id, period, header: `${id} ${period} points` })));
  return { fixed, achievements };
}

/** One row per match (§4.8 Export CSV), oldest first. */
export function practiceCsv(pack: SeasonPack | null, list: readonly PracticeMatch[]): string {
  const ms = [...list].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
  const cols = csvColumns(pack, ms);
  const lines = [[...cols.fixed, ...cols.achievements.map((c) => c.header)].map(csvCell).join(',')];
  for (const m of ms) {
    const r = m.result;
    const f = m.inputs.fouls ?? {};
    const row: unknown[] = [
      m.id, practiceDay(m.startedAt), practiceTime(m.startedAt), m.pack.id, m.pack.version, m.mode, m.alliance, m.eventTier, m.aborted ? 'yes' : 'no',
      r.auto, r.teleop, r.noFouls, r.foulsReceived, r.foulsCommitted, r.total, r.rankingScore, r.rp.filter((x) => x.met === true).map((x) => x.id).join(' '),
      f.committed?.minor ?? 0, f.committed?.major ?? 0, f.received?.minor ?? 0, f.received?.major ?? 0,
      m.opModes.join(' | '), m.recording ?? '', m.shots.length, m.notes.replace(/\r?\n/g, ' '),
    ];
    for (const c of cols.achievements) row.push(r.byAchievement[c.id]?.[c.period]?.points ?? 0);
    lines.push(row.map(csvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

/** The record as JSON (§4.8 Export JSON; the same text the desktop app saves). */
export function practiceJson(rec: PracticeMatch): string {
  return JSON.stringify(rec, null, 2) + '\n';
}

// ------------------------------------------------------------------------------------------------ browser storage

/** The storage calls the browser fallback uses (localStorage, or a stand-in in tests). */
export type PracticeStorage = Pick<Storage, 'getItem' | 'setItem'>;

function storageOf(s?: PracticeStorage): PracticeStorage | null {
  if (s) return s;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** The matches kept in the browser, oldest first. Never throws: a broken or blocked store reads as empty. */
export function readLocalPractice(storage?: PracticeStorage): PracticeMatch[] {
  const s = storageOf(storage);
  if (!s) return [];
  try {
    const raw = JSON.parse(s.getItem(PRACTICE_LOCAL_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    const out: PracticeMatch[] = [];
    for (const x of raw) {
      const p = parsePracticeMatch(x);
      if (p.ok) out.push(p.match);
    }
    return out;
  } catch {
    return [];
  }
}

function writeLocal(s: PracticeStorage, list: PracticeMatch[]): boolean {
  try {
    s.setItem(PRACTICE_LOCAL_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** Saves (or replaces, by id) a match in the browser and keeps the newest PRACTICE_LOCAL_MAX. False when storage failed. */
export function writeLocalPractice(rec: PracticeMatch, storage?: PracticeStorage): boolean {
  const s = storageOf(storage);
  if (!s) return false;
  const list = readLocalPractice(s).filter((m) => m.id !== rec.id);
  list.push(rec);
  list.sort((a, b) => (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : 0));
  return writeLocal(s, list.slice(-PRACTICE_LOCAL_MAX));
}

/** Removes a match from the browser's log. */
export function deleteLocalPractice(id: string, storage?: PracticeStorage): boolean {
  const s = storageOf(storage);
  if (!s) return false;
  return writeLocal(
    s,
    readLocalPractice(s).filter((m) => m.id !== id),
  );
}
