// FTCScout import (PRACTICE-MATCH-SPEC §4.15, §3 P8; item 11 S23, T20b): optional, read-only public stats for the team
// number the user types.  Every request goes through the main process's stats.fetch (electron/ipc/stats.ts, S22): the
// renderer never calls FTCScout itself.  This module only builds the requests and maps the answers.
//
//   REST     GET /rest/v1/teams/<n>/events/<season>      one entry per event, with the OPR per component (`stats.opr`)
//            GET /rest/v1/teams/<n>/quick-stats?season=   total, AUTO, and TELEOP OPR with ranks (`eg` is never shown)
//   GraphQL  POST /graphql                                per match: the fields the pack maps (per robot for keys with
//                                                         {robot}, such as LEAVE and PARK), nothing else
//
// Field names come only from the season pack: `importMap.ftcScout` (outside field name → metric id) and
// `seasonIds.ftcScout` (the season number).  A key with "{robot}" is a per-robot field: the team's station number
// replaces it (autoLeave{robot} reads autoLeave1 for station One).  A field that is missing, not a number (or true or
// false), or from another season becomes null, shown as "Not available", never a guess.
//
// GraphQL reports its errors in the body with HTTP 200, so stats.fetch answers ok: true; mapMatches reads `errors`.
// Pure and node-importable (node --test): type-only imports from @shared, runtime imports with the .ts extension.
import type { SeasonPack } from '@shared/season';
import type { StatsFetchRequest, StatsFetchResult } from '@shared/ipc';
import { parseMetric } from '../../shared/season.ts';
import { normalizeTeamNumber } from '../lib/teamIdentity.ts';
import { evalMetric, type ScoreResult } from './score.ts';

/** FTCScout's site, for the credit line. */
export const FTCSCOUT_SITE = 'https://ftcscout.org';
/** What a missing value shows. */
export const NOT_AVAILABLE = 'Not available';
/** The per-robot placeholder in an importMap key. */
export const ROBOT_SLOT = '{robot}';

/** The sentences this module adds to stats.fetch's own (those name the source and the failure). */
export const SCOUT_TEXT = {
  noSeason: 'These season rules do not name an FTCScout season, so there is nothing to load.',
  noPack: 'Pick season rules in Settings > Project to load season stats.',
  noTeam: 'Enter a team number to load its season stats.',
  competition: 'Turn off competition mode to load season stats. Kinetic makes no internet requests for stats during a competition.',
  desktop: 'Season stats need the Kinetic desktop app.',
  unreadable: 'FTCScout sent an answer Kinetic cannot read.',
  noTeamFound: 'FTCScout has no team with that number.',
  gqlErrors: 'FTCScout could not answer the match details for these season rules. Its field names may have changed.',
  askFailed: 'Kinetic could not ask FTCScout. Try again.',
} as const;

const GQL_NAME = /^[_A-Za-z][_0-9A-Za-z]{0,63}$/;

// ------------------------------------------------------------------------------------------------ the pack's map

/** One mapped FTCScout field. */
export interface ScoutField {
  /** The key as the pack writes it ("autoParkPoints" or "autoLeave{robot}"). */
  field: string;
  metric: string;
  perRobot: boolean;
}

/**
 * The pack's FTCScout fields (`importMap.ftcScout`, in the pack's order).  The "note" key, values that are not a metric,
 * and keys that are not plain GraphQL names (after {robot} becomes a digit) are left out.
 */
export function scoutFields(pack: SeasonPack | null | undefined): ScoutField[] {
  const map = pack?.importMap?.ftcScout;
  if (!map || typeof map !== 'object') return [];
  const out: ScoutField[] = [];
  for (const [field, metric] of Object.entries(map)) {
    if (field === 'note' || typeof metric !== 'string' || !parseMetric(metric).ok) continue;
    const slots = field.split(ROBOT_SLOT).length - 1;
    if (slots > 1 || !GQL_NAME.test(field.replace(ROBOT_SLOT, '1'))) continue;
    out.push({ field, metric, perRobot: slots === 1 });
  }
  return out;
}

/** The pack's FTCScout season (`seasonIds.ftcScout`) as a year, or null when it has none or it is not a year. */
export function scoutSeason(pack: SeasonPack | null | undefined): number | null {
  const v = pack?.seasonIds?.ftcScout;
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d{4}\s*$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 2000 && n <= 2999 ? n : null;
}

/** Robots per alliance for the per-robot fields (the pack's, else 2). */
function robotSlots(pack: SeasonPack | null | undefined): number {
  const n = pack?.robotsPerAlliance;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 4 ? n : 2;
}

// ------------------------------------------------------------------------------------------------ requests

export interface ScoutRequests {
  events: StatsFetchRequest;
  quick: StatsFetchRequest;
  /** Null when the pack maps no field (no match details to ask for). */
  matches: StatsFetchRequest | null;
}

/** The GraphQL selection for one alliance: each mapped field, per-robot fields once per robot. */
function allianceSelection(fields: readonly ScoutField[], robots: number): string[] {
  const names: string[] = [];
  for (const f of fields) {
    if (!f.perRobot) names.push(f.field);
    else for (let i = 1; i <= robots; i++) names.push(f.field.replace(ROBOT_SLOT, String(i)));
  }
  return [...new Set(names)];
}

/** The match details query: the team's matches of the season, and the mapped fields of both alliances' scores. */
export function matchesQuery(season: number, fields: readonly ScoutField[], robots = 2): string {
  const sel = allianceSelection(fields, robots).join(' ');
  return [
    'query KineticTeamMatches($number: Int!, $season: Int!) {',
    '  teamByNumber(number: $number) {',
    '    matches(season: $season) {',
    '      eventCode alliance station',
    '      match {',
    '        matchNum tournamentLevel',
    '        scores {',
    '          __typename',
    `          ... on MatchScores${season} { red { ${sel} } blue { ${sel} } }`,
    '        }',
    '      }',
    '    }',
    '  }',
    '}',
  ].join('\n');
}

/**
 * The stats.fetch requests for one Load or Refresh, or a sentence saying why there is nothing to ask (no pack, no
 * FTCScout season, or no team number).
 */
export function scoutRequests(pack: SeasonPack | null | undefined, team: string, refresh = false): { ok: true; requests: ScoutRequests } | { ok: false; reason: string } {
  if (!pack) return { ok: false, reason: SCOUT_TEXT.noPack };
  const season = scoutSeason(pack);
  if (season === null) return { ok: false, reason: SCOUT_TEXT.noSeason };
  const n = normalizeTeamNumber(team);
  if (!n) return { ok: false, reason: SCOUT_TEXT.noTeam };
  const fields = scoutFields(pack);
  const extra = refresh ? { refresh: true } : {};
  return {
    ok: true,
    requests: {
      events: { source: 'ftcscout', route: `/rest/v1/teams/${n}/events/${season}`, ...extra },
      quick: { source: 'ftcscout', route: `/rest/v1/teams/${n}/quick-stats`, query: { season }, ...extra },
      matches: fields.length
        ? { source: 'ftcscout', route: '/graphql', graphql: { query: matchesQuery(season, fields, robotSlots(pack)), variables: { number: Number(n), season } }, ...extra }
        : null,
    },
  };
}

/** Why Load is off, or null when it may run (competition mode first: no request at all while it is on). */
export function loadBlock(o: { pack: SeasonPack | null | undefined; team: string; competition: boolean; desktop: boolean }): string | null {
  if (o.competition) return SCOUT_TEXT.competition;
  if (!o.desktop) return SCOUT_TEXT.desktop;
  const r = scoutRequests(o.pack, o.team);
  return r.ok ? null : r.reason;
}

// ------------------------------------------------------------------------------------------------ mapping

/** One mapped value; null is "Not available". */
export interface ScoutValue {
  field: string;
  metric: string;
  value: number | null;
}

export interface ScoutEvent {
  eventCode: string;
  /** The team's rank at the event, when FTCScout has one. */
  rank: number | null;
  /** Qualification matches played. */
  played: number | null;
  /** False when the event has no stats yet (not played, or not uploaded). */
  hasStats: boolean;
  /** OPR per mapped component (per-robot fields are match details only, not here). */
  opr: ScoutValue[];
}

export interface ScoutQuickStat {
  value: number | null;
  rank: number | null;
}

/** QuickStats: total, AUTO, and TELEOP (driver-controlled) OPR.  `eg` is never read (its meaning is unclear). */
export interface ScoutQuick {
  tot: ScoutQuickStat;
  auto: ScoutQuickStat;
  dc: ScoutQuickStat;
  /** Teams ranked this season. */
  count: number | null;
}

export interface ScoutMatch {
  eventCode: string;
  matchNum: number | null;
  level: string | null;
  alliance: 'red' | 'blue' | null;
  /** The team's station on its alliance (1, 2, ...), or null. */
  station: number | null;
  /** The mapped fields of the team's alliance, per-robot fields read at the team's station. */
  values: ScoutValue[];
}

export type Mapped<T> = { ok: true; value: T } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** A finite number, true or false as 1 or 0, else null (never a guess). */
export function scoutNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return null;
}

const whole = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** REST events → one entry per event of that season (entries that name another season are left out). */
export function mapEvents(data: unknown, fields: readonly ScoutField[], season: number): Mapped<ScoutEvent[]> {
  if (!Array.isArray(data)) return { ok: false, error: SCOUT_TEXT.unreadable };
  const alliance = fields.filter((f) => !f.perRobot);
  const out: ScoutEvent[] = [];
  for (const e of data) {
    if (!isObj(e)) continue;
    if (e.season !== undefined && e.season !== season) continue;
    const eventCode = text(e.eventCode);
    if (!eventCode) continue;
    const stats = isObj(e.stats) ? e.stats : null;
    const opr = stats && isObj(stats.opr) ? stats.opr : null;
    out.push({
      eventCode,
      rank: stats ? whole(stats.rank) : null,
      played: stats ? whole(stats.qualMatchesPlayed) : null,
      hasStats: !!opr,
      opr: alliance.map((f) => ({ field: f.field, metric: f.metric, value: opr ? scoutNumber(opr[f.field]) : null })),
    });
  }
  return { ok: true, value: out };
}

function quickStat(v: unknown): ScoutQuickStat {
  return isObj(v) ? { value: scoutNumber(v.value), rank: whole(v.rank) || null } : { value: null, rank: null };
}

/** REST quick-stats → total, AUTO, and TELEOP OPR with ranks.  An answer for another season is all "Not available". */
export function mapQuick(data: unknown, season: number): Mapped<ScoutQuick> {
  if (!isObj(data)) return { ok: false, error: SCOUT_TEXT.unreadable };
  const empty: ScoutQuickStat = { value: null, rank: null };
  if (data.season !== undefined && data.season !== season) return { ok: true, value: { tot: empty, auto: empty, dc: empty, count: null } };
  return { ok: true, value: { tot: quickStat(data.tot), auto: quickStat(data.auto), dc: quickStat(data.dc), count: whole(data.count) || null } };
}

const STATIONS: Record<string, number> = { One: 1, Two: 2, Three: 3, Four: 4 };

function station(v: unknown): number | null {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 4) return v;
  return typeof v === 'string' ? (STATIONS[v] ?? (/^[1-4]$/.test(v) ? Number(v) : null)) : null;
}

function allianceOf(v: unknown): 'red' | 'blue' | null {
  const s = typeof v === 'string' ? v.toLowerCase() : '';
  return s === 'red' || s === 'blue' ? s : null;
}

/**
 * GraphQL match details → one entry per match the team played.  GraphQL errors arrive with HTTP 200 (stats.fetch
 * says ok), so `errors` in the body is checked first.  Scores of another season's type are all "Not available".
 */
export function mapMatches(data: unknown, fields: readonly ScoutField[], season: number): Mapped<ScoutMatch[]> {
  if (!isObj(data)) return { ok: false, error: SCOUT_TEXT.unreadable };
  if (Array.isArray(data.errors) && data.errors.length) return { ok: false, error: SCOUT_TEXT.gqlErrors };
  const body = isObj(data.data) ? data.data : null;
  if (!body || !('teamByNumber' in body)) return { ok: false, error: SCOUT_TEXT.unreadable };
  if (body.teamByNumber === null) return { ok: false, error: SCOUT_TEXT.noTeamFound };
  const team = isObj(body.teamByNumber) ? body.teamByNumber : null;
  if (!team || !Array.isArray(team.matches)) return { ok: false, error: SCOUT_TEXT.unreadable };
  const out: ScoutMatch[] = [];
  for (const p of team.matches) {
    if (!isObj(p)) continue;
    const m = isObj(p.match) ? p.match : null;
    const a = allianceOf(p.alliance);
    const st = station(p.station);
    const scores = m && isObj(m.scores) && m.scores.__typename === `MatchScores${season}` ? m.scores : null;
    const side = scores && a && isObj(scores[a]) ? (scores[a] as Record<string, unknown>) : null;
    out.push({
      eventCode: text(p.eventCode) ?? '',
      matchNum: m ? whole(m.matchNum) : null,
      level: m ? text(m.tournamentLevel) : null,
      alliance: a,
      station: st,
      values: fields.map((f) => {
        const key = f.perRobot ? (st === null ? null : f.field.replace(ROBOT_SLOT, String(st))) : f.field;
        return { field: f.field, metric: f.metric, value: side && key ? scoutNumber(side[key]) : null };
      }),
    });
  }
  return { ok: true, value: out };
}

// ------------------------------------------------------------------------------------------------ a Load or Refresh

/** One part of the stats (events, quick stats, or match details) and how it was last fetched. */
export interface StatsPart<T> {
  value: T | null;
  /** When the shown value was fetched from FTCScout (ms since the epoch), or null before any. */
  fetchedAt: number | null;
  fromCache: boolean;
  /** The last attempt's failure (the shown value, if any, is from an earlier fetch). */
  error: string | null;
  /** The last attempt got no answer at all (offline, timeout, refused redirect). */
  offline: boolean;
}

export interface SeasonStats {
  team: string;
  season: number;
  events: StatsPart<ScoutEvent[]>;
  quick: StatsPart<ScoutQuick>;
  /** Null when the pack maps no match fields. */
  matches: StatsPart<ScoutMatch[]> | null;
}

export type StatsFetcher = (req: StatsFetchRequest) => Promise<StatsFetchResult>;

const emptyPart = <T>(): StatsPart<T> => ({ value: null, fetchedAt: null, fromCache: false, error: null, offline: false });

async function fetchPart<T>(fetcher: StatsFetcher, req: StatsFetchRequest, map: (data: unknown) => Mapped<T>, prev: StatsPart<T> | null): Promise<StatsPart<T>> {
  const keep = prev ?? emptyPart<T>();
  let r: StatsFetchResult;
  try {
    r = await fetcher(req);
  } catch {
    return { ...keep, error: SCOUT_TEXT.askFailed, offline: false };
  }
  if (!r || !r.ok) return { ...keep, error: r?.error || SCOUT_TEXT.askFailed, offline: !r || r.status === 0 };
  const m = map(r.data);
  if (!m.ok) return { ...keep, error: m.error, offline: false };
  return { value: m.value, fetchedAt: r.fetchedAt, fromCache: r.fromCache, error: null, offline: false };
}

/**
 * One Load (or Refresh, with `refresh`): the events, the quick stats, and the match details, asked at the same time.
 * A part that fails keeps what `previous` showed for the same team and season, with the error beside it.
 */
export async function loadSeasonStats(
  fetcher: StatsFetcher,
  o: { pack: SeasonPack | null | undefined; team: string; refresh?: boolean; previous?: SeasonStats | null },
): Promise<{ ok: true; stats: SeasonStats } | { ok: false; reason: string }> {
  const plan = scoutRequests(o.pack, o.team, o.refresh === true);
  if (!plan.ok) return plan;
  const season = scoutSeason(o.pack) as number;
  const team = normalizeTeamNumber(o.team);
  const fields = scoutFields(o.pack);
  const prev = o.previous && o.previous.team === team && o.previous.season === season ? o.previous : null;
  const { events, quick, matches } = plan.requests;
  const [ev, qs, ms] = await Promise.all([
    fetchPart(fetcher, events, (d) => mapEvents(d, fields, season), prev?.events ?? null),
    fetchPart(fetcher, quick, (d) => mapQuick(d, season), prev?.quick ?? null),
    matches ? fetchPart(fetcher, matches, (d) => mapMatches(d, fields, season), prev?.matches ?? null) : Promise.resolve(null),
  ]);
  return { ok: true, stats: { team, season, events: ev, quick: qs, matches: ms } };
}

/** The parts that were asked for. */
function parts(s: SeasonStats): StatsPart<unknown>[] {
  return [s.events, s.quick, ...(s.matches ? [s.matches] : [])];
}

/** Each different error of the last attempt, in order. */
export function statsErrors(s: SeasonStats | null): string[] {
  return s ? [...new Set(parts(s).map((p) => p.error).filter((e): e is string => !!e))] : [];
}

/** True when the last attempt reached nothing (every part offline). */
export function statsOffline(s: SeasonStats | null): boolean {
  return !!s && parts(s).every((p) => p.offline);
}

/** True when any part has data to show. */
export function statsHaveData(s: SeasonStats | null): boolean {
  return !!s && parts(s).some((p) => p.value !== null);
}

/** True when a part that failed this time still shows data from an earlier fetch (a failed Refresh). */
export function statsKept(s: SeasonStats | null): boolean {
  return !!s && parts(s).some((p) => p.error !== null && p.value !== null);
}

/** The oldest fetch time of the data shown (what "Fetched <time>" names), or null. */
export function statsFetchedAt(s: SeasonStats | null): number | null {
  const times = s ? parts(s).map((p) => (p.value !== null ? p.fetchedAt : null)).filter((t): t is number => t !== null) : [];
  return times.length ? Math.min(...times) : null;
}

/** The event to show first: the last one with stats, else the last one, else null. */
export function defaultEvent(events: readonly ScoutEvent[] | null): ScoutEvent | null {
  if (!events?.length) return null;
  for (let i = events.length - 1; i >= 0; i--) if (events[i].hasStats) return events[i];
  return events[events.length - 1];
}

/** The practice average of each mapped metric over the given practice results (null when it has no value). */
export function practiceAverages(pack: SeasonPack, results: readonly ScoreResult[], fields: readonly ScoutField[]): Map<string, number | null> {
  const out = new Map<string, number | null>();
  for (const f of fields) {
    if (out.has(f.metric)) continue;
    const vals = results
      .map((r) => {
        try {
          return evalMetric(pack, r, f.metric);
        } catch {
          return null; // a saved match scored with other rules may lack the achievement
        }
      })
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    out.set(f.metric, vals.length ? vals.reduce((t, v) => t + v, 0) / vals.length : null);
  }
  return out;
}

/** A value for the table: up to one decimal place, or "Not available". */
export function statText(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return NOT_AVAILABLE;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
