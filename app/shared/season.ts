/**
 * Season pack format `kinetic.season/1` (PRACTICE-MATCH-SPEC §4.1): types for the whole schema, the validator, the
 * metric grammar, the zone and element id grammars, and the one timing source `seasonTiming()` (§4.5).
 *
 * Every game fact (periods, cues, points, ranking points, fouls, rules, and result words) lives in a JSON pack, never in
 * code, so Kinetic works for any FTC team and any season. With no pack, `NO_SEASON_TIMING` and `GENERIC_RESULTS` keep
 * today's behavior (30 s AUTO, no transition, 120 s TELEOP, "Endgame" at 20 s; score, high, low, and miss).
 *
 * Pure and node-importable: only the pure `frame.ts` and `program/ftc.ts` imports, no DOM, no I/O. Zone ids are
 * checked here for their grammar, and against the pack's `fieldPreset` when the caller passes the preset's zone ids
 * (`validateSeason(raw, { zonesFor })`); the zones themselves and `resolveZone` live in `field/presets/index.ts`, because
 * `@shared` is the lowest layer and cannot import `src/field` (item 7b plan C11).
 */
import { FRAME_IDS, frameSpec, isFrameId, type FrameId, type LengthUnit } from './frame.ts';
import { FTC_DEFAULT_FRAME, FTC_FIELD_UNITS, FTC_GENERIC_RESULTS, FTC_NO_SEASON_MATCH, FTC_PACK_PROGRAM } from './program/ftc.ts';

// ------------------------------------------------------------------------------------------------ constants

/** The format string this version reads. */
export const SEASON_FORMAT = 'kinetic.season/1';
/** The format major this version reads; a pack with another major is refused with a plain message. */
export const SEASON_FORMAT_MAJOR = 1;

export type AllianceId = 'red' | 'blue';
export const ALLIANCES: readonly AllianceId[] = ['red', 'blue'];

/** What a period is for timing and scoring: derived from `driverControl` and `scoring` (see `periodKind`). */
export type PeriodKind = 'auto' | 'transition' | 'teleop';
/** The two periods points are split into (`Achievement.points` keys, metric `@auto`/`@teleop`). */
export type ScoringPeriod = 'auto' | 'teleop';
export const SCORING_PERIODS: readonly ScoringPeriod[] = ['auto', 'teleop'];

export type AchievementInputKind = 'toggle' | 'counter' | 'levels' | 'stack' | 'pattern';
export const ACHIEVEMENT_INPUTS: readonly AchievementInputKind[] = ['toggle', 'counter', 'levels', 'stack', 'pattern'];

export type AssessKind = 'live' | 'endOfAuto' | 'endOfMatch' | 'atRest';
export const ASSESS_KINDS: readonly AssessKind[] = ['live', 'endOfAuto', 'endOfMatch', 'atRest'];

export type ResultTone = 'ok' | 'warn' | 'err' | 'info' | 'neutral';
export const RESULT_TONES: readonly ResultTone[] = ['ok', 'warn', 'err', 'info', 'neutral'];

export type EventTier = 'default' | 'regional' | 'championship';
export const EVENT_TIERS: readonly EventTier[] = ['default', 'regional', 'championship'];

/** `points:<part>` names; an achievement may not use one as its id. */
export const POINT_PARTS = ['auto', 'teleop', 'noFouls', 'foulsReceived', 'foulsCommitted', 'total'] as const;
export type PointPart = (typeof POINT_PARTS)[number];

/** Rule check kinds this version understands (§4.14). Other kinds load with a warning and are ignored. */
export const RULE_CHECK_KINDS = [
  'autoSide', 'timeGate', 'possession', 'forbidControl', 'startBox', 'expansionBox', 'startPose', 'preload', 'actuators',
] as const;
export type RuleCheckKind = (typeof RULE_CHECK_KINDS)[number];

// ------------------------------------------------------------------------------------------------ schema types

/**
 * Outside ids for the same season (BIOBUZZ: FTC Events API 2026, FTCScout 2026, event portal 2027). `tba`, `frcEvents`,
 * and `statbotics` are the FRC sources (FRC-SPEC §3.7); this version keeps them but does not use them yet. Any other key
 * is kept too, with a note (item 12 plan P12), so a pack from a newer Kinetic still loads.
 */
export interface SeasonIds {
  ftcEventsApi?: number | string;
  ftcScout?: number | string;
  eventPortal?: number | string;
  tba?: number | string;
  frcEvents?: number | string;
  statbotics?: number | string;
  [key: string]: unknown;
}

/** The season id keys this version reads. */
export const SEASON_ID_KEYS_USED = ['ftcEventsApi', 'ftcScout', 'eventPortal'] as const;
/** Season id keys this version knows (number or text) but does not read yet: the FRC event data sources. */
export const SEASON_ID_KEYS_RESERVED = ['tba', 'frcEvents', 'statbotics'] as const;

/** Where the numbers came from; shown as "Rules from <document> <version> (checked <checkedOn>)". */
export interface SeasonSource {
  document: string;
  version: string;
  url: string;
  /** ISO date (YYYY-MM-DD). The Season rules card shows a staleness hint after 14 days. */
  checkedOn: string;
  teamUpdatesThrough?: string;
  qaUrl?: string;
}

export interface ChangelogEntry {
  version: string;
  date: string;
  /** Kinetic's own one-line note. */
  note: string;
}

export interface MinVersions {
  sdk?: string;
  rcApp?: string;
  hubFirmware?: string;
  /** The rule id that requires them. */
  rule?: string;
  /** Other programs name their own minimums (FRC-SPEC §3.7); FTC packs get a note for a key Kinetic does not use. */
  [key: string]: string | undefined;
}

/** A pack's event tier (FRC-SPEC §3.7, item 12 plan P22): its id is the key in `tiers`, and `label` names it. */
export interface PackTier {
  label: string;
}

/**
 * A number that can change with the event tier (FRC-SPEC §3.7): a plain number (or null for "not announced"), or a
 * default with values for some tiers, `{ "default": 100, "byTier": { "dcmp": 240 } }`. `tierValue` resolves it.
 */
export type TieredNumber = number | null | { default: number | null; byTier?: Record<string, number | null> };

/** One match period, in order. `scoring: "penalized"` marks a transition (no driver control, scoring penalized). */
export interface Period {
  id: string;
  label: string;
  seconds: number;
  driverControl: boolean;
  scoring?: 'normal' | 'penalized';
}

/** A timer cue: fires when `remainingS` seconds are left inside period `phase` (a period id). */
export interface Cue {
  id: string;
  label: string;
  phase: string;
  remainingS: number;
  /** Tone name: `chime` and `whistle` play FIRST's wind chimes and whistle; Kinetic plays its own for any other. */
  tone?: string;
  /** `endgame` replaces the Match timer's old fixed " · Endgame" label. */
  style?: 'endgame' | 'info';
}

/** A game element. `owned: true` gives `<id>:red` and `<id>:blue` variants (element refs). */
export interface Element {
  id: string;
  label: string;
  count?: number;
  perAlliance?: number;
  diameterIn?: number;
  colorName: string;
  owned?: boolean;
}

/** Human-player reserve counter (BIOBUZZ G426). Before `allAt`: min(staged, achievements) − entered; from it: staged − entered. */
export interface Reserve {
  /** Element ref, for example `nectar`. */
  element: string;
  staged: number;
  /** Each counted achievement (an own-alliance one when `ownOnly`) allows one more entry. */
  perAchievement: { id: string; ownOnly: boolean };
  /** From this many seconds left in the match (or in `phase`, a period id), every staged element may be entered. */
  allAt: { remainingS: number; phase?: string };
  rule: string;
  /** True: Kinetic derived the formula from the manual (Appendix A); the UI says so. */
  derived: boolean;
}

export interface Staging {
  preload: { element: string; count: number; rule?: string };
  startInZones: { zone: string; element: string; count: number }[];
  reserve?: Reserve;
}

/** A team-set value ("measured on your field"); `default: null` means "not set". */
export interface SeasonParam {
  id: string;
  label: string;
  unit: string;
  default: number | null;
  kind: 'measured' | 'rule';
  /** Element id a count counts. */
  element?: string;
  rule?: string;
}

export interface Level {
  id: string;
  label: string;
  points: number;
}

export interface StackSpec {
  /** Number of stacks (BIOBUZZ: 4 FLOWERS). */
  count: number;
  /** One display name per stack. */
  names: string[];
  /** Element ids that may be placed (and that score in an owned stack). */
  elements: string[];
  /** Points per element in a stack the alliance owns. */
  perElementIfOwned: number;
  /** Owner = the alliance of the top-most `element` (an owned element). */
  owner: { by: 'topmost'; element: string };
  /** Bonus when the bottom element is `element` of the owner's color. `reading: true` marks a manual reading. */
  bottomBonus?: { element: string; points: number; reading: boolean };
}

export interface PatternSpec {
  slots: number;
  /** `matchSetup` id whose chosen `pattern` the slots are compared against. */
  setup: string;
  /** Points per matching slot, by period. */
  perMatch: { auto?: number; teleop?: number };
}

/** A scoring achievement (§4.1 "Achievement object"). */
export interface Achievement {
  id: string;
  label: string;
  /** Section or rule number. */
  rule?: string;
  input: AchievementInputKind;
  /** Points per unit by period; an absent period scores 0. Not used by `levels`, `stack`, and `pattern` (their own blocks). */
  points?: { auto?: number; teleop?: number };
  levels?: Level[];
  allianceBonus?: { when: { allRobots: string }; points: number };
  stack?: StackSpec;
  pattern?: PatternSpec;
  /** When the scorer snapshots or asks; a list when assessed more than once (BIOBUZZ PARK: end of AUTO and end of match). */
  assess?: AssessKind | AssessKind[];
  /** `teleopStart`: counts before TELEOP starts (the transition included) go to AUTO. */
  autoCutoff?: 'teleopStart';
  /** Input disabled before `remainingS` seconds are left in period `phase` (a period id). */
  unlock?: { phase: string; remainingS: number };
  /** `both`: counted elements of either alliance. Default `own`. */
  sides?: 'own' | 'both';
}

export interface RpThreshold {
  default: number | null;
  regional?: number | null;
  championship?: number | null;
  /** Values for the pack's own `tiers` (item 12 plan P22); `rpThresholdFor` reads them first. */
  byTier?: Record<string, number | null>;
}

/** A ranking point. `win` and `tie` have no metric (not available in a solo match). `null` threshold shows "TBA". */
export interface RankingPoint {
  id: string;
  label: string;
  rp: number;
  metric?: string;
  threshold?: RpThreshold;
}

export interface Fouls {
  minor: number;
  major: number;
  creditTo: 'opponent';
}

export type RuleCheck =
  | { kind: 'autoSide'; red?: string[]; blue?: string[] }
  | { kind: 'timeGate'; action?: string; notBefore?: { remainingS: number; phase?: string }; during?: string[] }
  | { kind: 'possession'; max: number; elements: string[] }
  | { kind: 'forbidControl'; element: string; owner: 'opponent' }
  | { kind: 'startBox'; in: [number, number, number] }
  | {
      kind: 'expansionBox';
      in: [number, number, number];
      verticalFrom?: 'field' | 'robot';
      relativeTo?: 'robot' | 'field';
      softwareLimitsCount?: boolean;
    }
  | { kind: 'startPose' }
  | { kind: 'preload' }
  | { kind: 'actuators'; motors?: number; servos?: number; expansionHubs?: number };

/** A rule. `headline` is Kinetic's own words (12 words at most); manual text is never copied (P2). */
export interface Rule {
  id: string;
  headline: string;
  penalty: string;
  unit?: string;
  refs?: string[];
  check?: RuleCheck | RuleCheck[];
  /** `telemetry` and `wireless` rule ids must equal `MATCH_RULES` in protocol.ts (rules-consistency test). */
  role?: 'telemetry' | 'wireless';
}

/** A shot-log result word (§4.10). `achievement`: offers "+1 <achievement>"; `feeds`: feeds that achievement's assist. */
export interface ResultVocab {
  id: string;
  label: string;
  symbol: string;
  tone: ResultTone;
  hit: boolean;
  achievement?: string;
  feeds?: string;
}

/** Launch rule: `achievements` count as legal only from inside `areas` (zone refs). */
export interface LaunchRule {
  achievements: string[];
  areas: string[];
  containment: 'full' | 'partial';
  /** `scores: true` = "scored but penalized" (points kept, foul credited to the opponent). */
  illegal: { scores: boolean; foul: 'minor' | 'major'; unit: 'piece' | 'match'; rule: string };
}

/** A value-model factor: a number, a param's value, or 1 ÷ a param's value. */
export type ValueFactor = number | { param: string } | { per: string };

export interface ValueModel {
  id: string;
  label: string;
  perPiece: { achievement: string; factor: ValueFactor }[];
}

/** Outside field name → metric id. */
export interface ImportMap {
  ftcEventsApi?: Record<string, string>;
  ftcScout?: Record<string, string>;
}

export interface MatchSetupChoice {
  id: string;
  label: string;
  /** Element refs repeated across a `pattern` achievement's slots (DECODE MOTIF). */
  pattern?: string[];
}

/** Randomized per-match state the user picks before START (DECODE MOTIF). */
export interface MatchSetup {
  id: string;
  label: string;
  choices: MatchSetupChoice[];
}

/** A validated season pack. Unknown keys (for example `note`) are kept as they are. */
export interface SeasonPack {
  format: string;
  id: string;
  name: string;
  years: string;
  program: string;
  activeFrom?: string;
  activeTo?: string;
  seasonIds?: SeasonIds;
  source: SeasonSource;
  changelog: ChangelogEntry[];
  fieldPreset?: string;
  tagLayout?: string;
  minVersions?: MinVersions;
  /** The unit of the pack's field numbers. FTC packs may leave it out (inches); other programs must name it. */
  units?: LengthUnit;
  /** The frame the pack's field numbers are in (a `FrameSpec` id). FTC packs may leave it out (`pedro`). */
  frame?: FrameId;
  /** The pack's event tiers, keyed by tier id, for numbers that change with the tier (`byTier`). */
  tiers?: Record<string, PackTier>;
  alliances: AllianceId[];
  robotsPerAlliance: number;
  periods: Period[];
  cues: Cue[];
  elements: Element[];
  staging?: Staging;
  params: SeasonParam[];
  achievements: Achievement[];
  rankingPoints: RankingPoint[];
  tiebreakers: string[];
  fouls: Fouls;
  rules: Rule[];
  results: ResultVocab[];
  launch: { rules: LaunchRule[] };
  valueModels: ValueModel[];
  importMap?: ImportMap;
  matchSetup: MatchSetup[];
  [key: string]: unknown;
}

export interface SeasonError {
  /** Where in the pack, for example `achievements[3].id` or `rankingPoints[0].metric`. */
  path: string;
  message: string;
  /** A plain fix. */
  fix: string;
}

export interface SeasonValidation {
  /** The pack with defaults filled, or null when there are errors (a pack with errors cannot be selected). */
  pack: SeasonPack | null;
  errors: SeasonError[];
  /** Loadable but worth showing (for example a rule check kind this version ignores). */
  warnings: SeasonError[];
}

// ------------------------------------------------------------------------------------------------ generic results

/**
 * The shot-log words with no pack: today's set (score, high, low, miss). Old stored shots map to these. The words live
 * in shared/program/ftc.ts (item 12 plan P3).
 */
export const GENERIC_RESULTS: readonly ResultVocab[] = Object.freeze(FTC_GENERIC_RESULTS.map((r) => ({ ...r })) satisfies ResultVocab[]);

/** The pack's result words, or the generic ones when there is no pack or the pack has none. */
export function resultsFor(pack: SeasonPack | null): readonly ResultVocab[] {
  return pack && pack.results.length ? pack.results : GENERIC_RESULTS;
}

// ------------------------------------------------------------------------------------------------ timing

export interface TimingPeriod {
  id: string;
  label: string;
  kind: PeriodKind;
  /** Match time (s from the start of AUTO) at which the period starts and ends. */
  startS: number;
  endS: number;
  seconds: number;
  driverControl: boolean;
  penalized: boolean;
}

export interface TimingCue {
  id: string;
  label: string;
  /** Period id. */
  phase: string;
  kind: PeriodKind;
  remainingS: number;
  /** Match time (s) at which it fires. */
  atS: number;
  tone?: string;
  style?: 'endgame' | 'info';
}

export interface SeasonTiming {
  autoS: number;
  transitionS: number;
  teleopS: number;
  totalS: number;
  cues: TimingCue[];
  periods: TimingPeriod[];
}

function freezeTiming(t: SeasonTiming): SeasonTiming {
  t.cues.forEach((c) => Object.freeze(c));
  t.periods.forEach((p) => Object.freeze(p));
  Object.freeze(t.cues);
  Object.freeze(t.periods);
  return Object.freeze(t);
}

/**
 * Timing with no season pack ("None"): today's values (AUTO 30 s, no transition, TELEOP 120 s, "Endgame" at 20 s), from
 * FTC_NO_SEASON_MATCH in shared/program/ftc.ts (item 12 plan P3).
 */
export const NO_SEASON_TIMING: SeasonTiming = (() => {
  const m = FTC_NO_SEASON_MATCH;
  const totalS = m.autoS + m.teleopS;
  return freezeTiming({
    autoS: m.autoS,
    transitionS: 0,
    teleopS: m.teleopS,
    totalS,
    cues: [{ id: 'endgame', label: m.endgameLabel, phase: 'teleop', kind: 'teleop', remainingS: m.endgameRemainingS, atS: totalS - m.endgameRemainingS, style: 'endgame' }],
    periods: [
      { id: 'auto', label: m.autoLabel, kind: 'auto', startS: 0, endS: m.autoS, seconds: m.autoS, driverControl: false, penalized: false },
      { id: 'teleop', label: m.teleopLabel, kind: 'teleop', startS: m.autoS, endS: totalS, seconds: m.teleopS, driverControl: true, penalized: false },
    ],
  });
})();

/** A period's kind: `penalized` scoring marks a transition, driver control marks TELEOP, anything else is AUTO. */
export function periodKind(p: Pick<Period, 'driverControl' | 'scoring'>): PeriodKind {
  if (p.scoring === 'penalized') return 'transition';
  return p.driverControl ? 'teleop' : 'auto';
}

const timingCache = new WeakMap<SeasonPack, SeasonTiming>();

/** The one timing source (§4.5). `null` (no pack) returns `NO_SEASON_TIMING`. Results are cached per pack object. */
export function seasonTiming(pack: SeasonPack | null | undefined): SeasonTiming {
  if (!pack) return NO_SEASON_TIMING;
  const hit = timingCache.get(pack);
  if (hit) return hit;
  const periods: TimingPeriod[] = [];
  let t = 0;
  for (const p of pack.periods) {
    const kind = periodKind(p);
    periods.push({
      id: p.id, label: p.label, kind, startS: t, endS: t + p.seconds, seconds: p.seconds,
      driverControl: p.driverControl, penalized: p.scoring === 'penalized',
    });
    t += p.seconds;
  }
  const sum = (k: PeriodKind) => periods.filter((p) => p.kind === k).reduce((s, p) => s + p.seconds, 0);
  const cues: TimingCue[] = [];
  for (const c of pack.cues) {
    const p = periods.find((x) => x.id === c.phase);
    if (!p) continue;
    const cue: TimingCue = { id: c.id, label: c.label, phase: c.phase, kind: p.kind, remainingS: c.remainingS, atS: p.endS - c.remainingS };
    if (c.tone !== undefined) cue.tone = c.tone;
    if (c.style !== undefined) cue.style = c.style;
    cues.push(cue);
  }
  cues.sort((a, b) => a.atS - b.atS);
  const timing = freezeTiming({ autoS: sum('auto'), transitionS: sum('transition'), teleopS: sum('teleop'), totalS: t, cues, periods });
  timingCache.set(pack, timing);
  return timing;
}

/** The `style: endgame` cue (the Match timer's endgame label and threshold), or null. */
export function endgameCue(timing: SeasonTiming): TimingCue | null {
  return timing.cues.find((c) => c.style === 'endgame') ?? null;
}

// ------------------------------------------------------------------------------------------------ id grammars

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const TIER_ID_RE = /^[a-z][A-Za-z0-9-]*$/;
const ACHIEVEMENT_ID_RE = /^[A-Za-z][A-Za-z0-9]*$/;
const ELEMENT_ID_RE = /^[A-Za-z][A-Za-z0-9-]*$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Element ref: `<elementId>` or `<elementId>:<alliance>` for an owned element. */
export function parseElementRef(ref: string): { element: string; alliance: AllianceId | null } | null {
  const m = /^([A-Za-z][A-Za-z0-9-]*)(?::(red|blue))?$/.exec(ref);
  if (!m) return null;
  return { element: m[1], alliance: (m[2] as AllianceId | undefined) ?? null };
}

export type ZoneAlliance = AllianceId | 'own' | 'opponent';

/**
 * Zone ref grammar: dot-separated lowercase segments (`perimeter`, `loading.red`, `half.own`). A last segment of `red`,
 * `blue`, `own`, or `opponent` names the alliance; `own` and `opponent` resolve against the chosen alliance.
 */
export function parseZoneRef(ref: string): { base: string; alliance: ZoneAlliance | null } | null {
  if (!/^[a-z][a-zA-Z0-9-]*(?:\.[a-z][a-zA-Z0-9-]*)*$/.test(ref)) return null;
  const parts = ref.split('.');
  const last = parts[parts.length - 1];
  if (parts.length > 1 && (last === 'red' || last === 'blue' || last === 'own' || last === 'opponent')) {
    return { base: parts.slice(0, -1).join('.'), alliance: last };
  }
  return { base: ref, alliance: null };
}

export function isZoneRef(ref: unknown): ref is string {
  return typeof ref === 'string' && parseZoneRef(ref) !== null;
}

export function otherAlliance(a: AllianceId): AllianceId {
  return a === 'red' ? 'blue' : 'red';
}

/** `half.own` for red → `half.red`; `half.opponent` for red → `half.blue`; other refs unchanged. Null when not a zone ref. */
export function resolveZoneRef(ref: string, alliance: AllianceId): string | null {
  const z = parseZoneRef(ref);
  if (!z) return null;
  if (z.alliance === 'own') return `${z.base}.${alliance}`;
  if (z.alliance === 'opponent') return `${z.base}.${otherAlliance(alliance)}`;
  return ref;
}

// ------------------------------------------------------------------------------------------------ metric grammar

/** "a, b, and c" (Oxford comma) for messages; "a and b" for two. */
function orList(items: readonly string[], word: 'and' | 'or'): string {
  if (items.length <= 2) return items.join(` ${word} `);
  return `${items.slice(0, -1).join(', ')}, ${word} ${items[items.length - 1]}`;
}

export type Metric =
  | { kind: 'count'; achievements: string[]; period: ScoringPeriod | null }
  | { kind: 'points'; achievements: string[]; period: ScoringPeriod | null }
  | { kind: 'pointsPart'; part: PointPart }
  | { kind: 'rankingScore' }
  | { kind: 'avg'; of: Metric; inner: string }
  | { kind: 'random' };

export type MetricParse = { ok: true; metric: Metric } | { ok: false; error: string };

/**
 * Parses the fixed metric grammar (§4.1): `count:<id>`, `count:<id>@auto`, `points:<id>+<id>`,
 * `points:auto|teleop|noFouls|foulsReceived|foulsCommitted|total`, `rankingScore`, `avg:<metric>`, `random`. Syntax only;
 * `validateSeason` checks that the ids exist.
 *
 * Two small, symmetric additions to §4.1 so outside stats and other seasons map without code: `count:` takes `+` like
 * `points:` (DECODE GOAL RP counts two achievements), and both take an `@auto` or `@teleop` suffix (FTCScout
 * `autoParkPoints` = `points:park@auto`). Achievement ids never contain `+` or `@`, so the forms cannot be confused.
 */
export function parseMetric(id: string): MetricParse {
  if (typeof id !== 'string' || !id) return { ok: false, error: 'A metric must be a non-empty string.' };
  if (id === 'rankingScore') return { ok: true, metric: { kind: 'rankingScore' } };
  if (id === 'random') return { ok: true, metric: { kind: 'random' } };
  if (id.startsWith('avg:')) {
    const inner = id.slice(4);
    if (inner.startsWith('avg:')) return { ok: false, error: `"${id}" averages an average; use one avg: only.` };
    if (inner === 'random') return { ok: false, error: `"${id}" averages random, which has no value.` };
    const r = parseMetric(inner);
    if (!r.ok) return r;
    return { ok: true, metric: { kind: 'avg', of: r.metric, inner } };
  }
  const m = /^(count|points):(.+)$/.exec(id);
  if (m) {
    const kind = m[1] as 'count' | 'points';
    if (kind === 'points' && (POINT_PARTS as readonly string[]).includes(m[2])) return { ok: true, metric: { kind: 'pointsPart', part: m[2] as PointPart } };
    const pm = /^([^@]+)(?:@(auto|teleop))?$/.exec(m[2]);
    const ids = pm ? pm[1].split('+') : [];
    if (pm && ids.every((x) => ACHIEVEMENT_ID_RE.test(x))) {
      return { ok: true, metric: { kind, achievements: ids, period: (pm[2] as ScoringPeriod | undefined) ?? null } };
    }
    const forms = [`${kind}:<id>`, `${kind}:<id>+<id>`, `${kind}:<id>@auto`];
    if (kind === 'points') forms.push(`points:${POINT_PARTS.join('|')}`);
    return { ok: false, error: `"${id}" is not a ${kind} metric; use ${orList(forms, 'or')}.` };
  }
  return {
    ok: false,
    error: `"${id}" is not a metric. Metrics are count:<id>, count:<id>@auto, points:<id>+<id>, points:total, rankingScore, avg:<metric>, or random.`,
  };
}

/** Achievement ids a metric reads (empty for parts, rankingScore, and random). */
export function metricAchievements(m: Metric): string[] {
  if (m.kind === 'count' || m.kind === 'points') return m.achievements;
  if (m.kind === 'avg') return metricAchievements(m.of);
  return [];
}

// ------------------------------------------------------------------------------------------------ lookups

export function findAchievement(pack: SeasonPack, id: string): Achievement | undefined {
  return pack.achievements.find((a) => a.id === id);
}

export function findParam(pack: SeasonPack, id: string): SeasonParam | undefined {
  return pack.params.find((p) => p.id === id);
}

/** `assess` as a list. */
export function assessList(a: Achievement): AssessKind[] {
  if (a.assess === undefined) return [];
  return Array.isArray(a.assess) ? a.assess : [a.assess];
}

/** The pack's source line: "Rules from Competition Manual TU11 (checked 2026-12-02)". */
export function sourceLine(pack: SeasonPack): string {
  const s = pack.source;
  return `Rules from ${s.document} ${s.version} (checked ${s.checkedOn})`;
}

// ------------------------------------------------------------------------------------------------ programs, units, tiers

/**
 * What a pack's `program` changes in the validator (item 12 plan P22), keyed by the upper-case program text. FTC packs
 * may leave out `units` and `frame` (they default to inches and `pedro`), and their `minVersions` keys are the FTC ones.
 * A program not listed here must name `units` and `frame`, and its `minVersions` keys are kept as they are.
 */
interface PackProgramRules {
  units: LengthUnit;
  frame: FrameId;
  minVersionKeys: readonly string[];
}

const PACK_PROGRAM_RULES: Readonly<Record<string, PackProgramRules>> = {
  [FTC_PACK_PROGRAM]: { units: FTC_FIELD_UNITS, frame: FTC_DEFAULT_FRAME, minVersionKeys: ['sdk', 'rcApp', 'hubFirmware', 'rule'] },
};

function programRules(program: unknown): PackProgramRules | null {
  return typeof program === 'string' ? (PACK_PROGRAM_RULES[program.trim().toUpperCase()] ?? null) : null;
}

/** The unit of a pack's field numbers: its `units`, else the program's default (inches for FTC). */
export function packUnits(pack: Pick<SeasonPack, 'program' | 'units'>): LengthUnit {
  return pack.units ?? programRules(pack.program)?.units ?? FTC_FIELD_UNITS;
}

/** The frame of a pack's field numbers: its `frame`, else the program's default (`pedro` for FTC). */
export function packFrame(pack: Pick<SeasonPack, 'program' | 'frame'>): FrameId {
  return pack.frame ?? programRules(pack.program)?.frame ?? FTC_DEFAULT_FRAME;
}

/** A tiered number for an event tier: the tier's own value when the number has one, else its default. */
export function tierValue(v: TieredNumber | undefined, tier: string): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return v;
  const t = v.byTier;
  return t && Object.prototype.hasOwnProperty.call(t, tier) && t[tier] !== undefined ? t[tier] : v.default;
}

/**
 * A ranking point's threshold for an event tier: the pack tier's value (`byTier`), else the older `regional` and
 * `championship` keys, else `default`. Null when the ranking point has no threshold or the value is not announced.
 */
export function rpThresholdFor(rp: Pick<RankingPoint, 'threshold'>, tier: string): number | null {
  const th = rp.threshold;
  if (!th) return null;
  if (th.byTier && Object.prototype.hasOwnProperty.call(th.byTier, tier) && th.byTier[tier] !== undefined) return th.byTier[tier];
  if (tier === 'regional' || tier === 'championship') {
    const legacy = th[tier];
    if (legacy !== undefined) return legacy;
  }
  return th.default;
}

// ------------------------------------------------------------------------------------------------ validator

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

const RESERVED_ACHIEVEMENT_IDS = new Set<string>(POINT_PARTS);

function at(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

/** Collects errors and warnings. Every error about a key uses the key's own path (`periods[2].seconds`), even when missing. */
class Checker {
  errors: SeasonError[] = [];
  warnings: SeasonError[] = [];

  err(path: string, message: string, fix: string): void {
    this.errors.push({ path, message, fix });
  }

  warn(path: string, message: string, fix: string): void {
    this.warnings.push({ path, message, fix });
  }

  obj(o: Obj, key: string, path: string, required: boolean): Obj | undefined {
    const v = o[key];
    if (v === undefined) {
      if (required) this.err(at(path, key), `"${key}" is missing.`, `Add "${key}" as an object.`);
      return undefined;
    }
    if (!isObj(v)) {
      this.err(at(path, key), `"${key}" must be an object.`, `Make "${key}" a JSON object ({ ... }).`);
      return undefined;
    }
    return v;
  }

  arr(o: Obj, key: string, path: string, required: boolean): unknown[] {
    const v = o[key];
    if (v === undefined) {
      if (required) this.err(at(path, key), `"${key}" is missing.`, `Add "${key}" as a list ([ ... ]).`);
      return [];
    }
    if (!Array.isArray(v)) {
      this.err(at(path, key), `"${key}" must be a list.`, `Make "${key}" a JSON list ([ ... ]).`);
      return [];
    }
    return v;
  }

  str(o: Obj, key: string, path: string, required: boolean): string | undefined {
    const v = o[key];
    if (v === undefined) {
      if (required) this.err(at(path, key), `"${key}" is missing.`, `Add "${key}" as text.`);
      return undefined;
    }
    if (typeof v !== 'string' || !v.trim()) {
      this.err(at(path, key), `"${key}" must be non-empty text.`, `Set "${key}" to a short text value.`);
      return undefined;
    }
    return v;
  }

  num(o: Obj, key: string, path: string, required: boolean, opts: { min?: number; int?: boolean; nullable?: boolean } = {}): number | null | undefined {
    const v = o[key];
    const p = at(path, key);
    if (v === undefined) {
      if (required) this.err(p, `"${key}" is missing.`, `Add "${key}" as a number.`);
      return undefined;
    }
    if (v === null && opts.nullable) return null;
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      this.err(p, `"${key}" must be a number${opts.nullable ? ' or null' : ''}.`, `Set "${key}" to a number${opts.nullable ? ', or null for "not set"' : ''}.`);
      return undefined;
    }
    if (opts.int && !Number.isInteger(v)) {
      this.err(p, `"${key}" must be a whole number.`, `Use a whole number such as ${Math.round(v)}.`);
      return undefined;
    }
    if (opts.min !== undefined && v < opts.min) {
      this.err(p, `"${key}" is ${v}; it cannot be below ${opts.min}.`, `Use ${opts.min} or more.`);
      return undefined;
    }
    return v;
  }

  bool(o: Obj, key: string, path: string, required: boolean): boolean | undefined {
    const v = o[key];
    if (v === undefined) {
      if (required) this.err(at(path, key), `"${key}" is missing.`, `Add "${key}" as true or false.`);
      return undefined;
    }
    if (typeof v !== 'boolean') {
      this.err(at(path, key), `"${key}" must be true or false.`, `Set "${key}" to true or false.`);
      return undefined;
    }
    return v;
  }

  oneOf<T extends string>(o: Obj, key: string, path: string, allowed: readonly T[], required: boolean): T | undefined {
    const v = o[key];
    if (v === undefined) {
      if (required) this.err(at(path, key), `"${key}" is missing.`, `Set "${key}" to one of: ${allowed.join(', ')}.`);
      return undefined;
    }
    if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
      this.err(at(path, key), `"${key}" is ${JSON.stringify(v)}, which is not allowed.`, `Use one of: ${allowed.join(', ')}.`);
      return undefined;
    }
    return v as T;
  }

  date(o: Obj, key: string, path: string, required: boolean): string | undefined {
    const v = this.str(o, key, path, required);
    if (v !== undefined && (!ISO_DATE_RE.test(v) || Number.isNaN(Date.parse(v)))) {
      this.err(at(path, key), `"${key}" is "${v}", which is not a date.`, 'Write the date as YYYY-MM-DD, for example 2026-09-01.');
      return undefined;
    }
    return v;
  }

  /** Each entry must be an object with a unique `id` matching `re`; returns [object, path, id] for the valid ones. */
  idList(list: unknown[], path: string, what: string, re: RegExp, reHint: string): [Obj, string, string][] {
    const seen = new Set<string>();
    const out: [Obj, string, string][] = [];
    list.forEach((item, i) => {
      const p = `${path}[${i}]`;
      if (!isObj(item)) {
        this.err(p, `Each ${what} must be an object.`, `Write the ${what} as { "id": ..., ... }.`);
        return;
      }
      const id = this.str(item, 'id', p, true);
      if (id === undefined) return;
      if (!re.test(id)) {
        this.err(`${p}.id`, `The ${what} id "${id}" has characters that are not allowed.`, reHint);
        return;
      }
      if (seen.has(id)) {
        this.err(`${p}.id`, `Two ${what}s have the id "${id}".`, `Give each ${what} its own id.`);
        return;
      }
      seen.add(id);
      out.push([item, p, id]);
    });
    return out;
  }
}

interface Ctx {
  periodIds: Set<string>;
  periodSeconds: Map<string, number>;
  elements: Map<string, { owned: boolean }>;
  achievements: Map<string, AchievementInputKind | undefined>;
  params: Set<string>;
  /** Every well-formed zone ref and its path, checked against the field preset's zones at the end. */
  zoneRefs: { ref: string; path: string }[];
}

function listHint(ids: Iterable<string>): string {
  const a = [...ids];
  return a.length ? `Use one of: ${a.join(', ')}.` : 'Add it to the pack first.';
}

function checkElementRef(c: Checker, ctx: Ctx, ref: unknown, path: string, allowVariant = true): void {
  if (typeof ref !== 'string') {
    c.err(path, 'An element ref must be text.', 'Use an element id such as "pollen", or "nectar:red" for an owned element.');
    return;
  }
  const r = parseElementRef(ref);
  if (!r || !ctx.elements.has(r.element)) {
    c.err(path, `"${ref}" names an element that does not exist.`, listHint(ctx.elements.keys()));
    return;
  }
  if (r.alliance && !allowVariant) {
    c.err(path, `"${ref}" names a colored variant; this place takes the plain element id.`, `Use "${r.element}".`);
    return;
  }
  if (r.alliance && !ctx.elements.get(r.element)!.owned) {
    c.err(path, `"${ref}" adds a color, but "${r.element}" is not owned by an alliance.`, `Use "${r.element}", or set "owned": true on the element.`);
  }
}

function checkZoneRef(c: Checker, ctx: Ctx, ref: unknown, path: string): void {
  if (!isZoneRef(ref)) {
    c.err(path, `${JSON.stringify(ref)} is not a zone id.`, 'Use lowercase dot-separated names such as "loading.red", "half.own", or "perimeter".');
    return;
  }
  ctx.zoneRefs.push({ ref, path });
}

/**
 * Zone ids against the field preset's zones (7b S2). `half.own` and `half.opponent` need both `half.red` and
 * `half.blue`. Only runs when the caller can list a preset's zones (`@shared` cannot import `src/field`).
 */
function checkZonesOnPreset(c: Checker, ctx: Ctx, fieldPreset: unknown, zonesFor: ValidateOptions['zonesFor']): void {
  if (!zonesFor || !ctx.zoneRefs.length) return;
  if (fieldPreset === undefined) {
    c.warn('fieldPreset', 'The pack names zones but no field preset, so Kinetic cannot place them on the field.', 'Add "fieldPreset" with the id of the field the zones belong to, such as "biobuzz-2026".');
    return;
  }
  // A fieldPreset that is present but not text already has its own error; a second message would only repeat it.
  if (typeof fieldPreset !== 'string' || !fieldPreset.trim()) return;
  const known = zonesFor(fieldPreset);
  if (!known) {
    c.warn('fieldPreset', `Kinetic has no zones for the field preset "${fieldPreset}", so the pack's zone ids are not checked.`, 'Use a field preset that this version of Kinetic knows, or update Kinetic.');
    return;
  }
  const have = new Set(known);
  for (const { ref, path } of ctx.zoneRefs) {
    const z = parseZoneRef(ref)!;
    const need = z.alliance === 'own' || z.alliance === 'opponent' ? ALLIANCES.map((a) => `${z.base}.${a}`) : [ref];
    const missing = need.filter((id) => !have.has(id));
    if (missing.length) {
      c.err(path, `"${ref}" is not a zone of the field preset "${fieldPreset}" (missing ${orList(missing.map((m) => `"${m}"`), 'and')}).`, listHint(known));
    }
  }
}

function checkAchievementRef(c: Checker, ctx: Ctx, ref: unknown, path: string): void {
  if (typeof ref !== 'string' || !ctx.achievements.has(ref)) {
    c.err(path, `${JSON.stringify(ref)} names an achievement that does not exist.`, listHint(ctx.achievements.keys()));
  }
}

function checkParamRef(c: Checker, ctx: Ctx, ref: unknown, path: string): void {
  if (typeof ref !== 'string' || !ctx.params.has(ref)) {
    c.err(path, `${JSON.stringify(ref)} names a param that does not exist.`, listHint(ctx.params));
  }
}

function checkPhaseTime(c: Checker, ctx: Ctx, o: Obj, path: string, phaseKey: string, phaseRequired: boolean): void {
  const phase = c.str(o, phaseKey, path, phaseRequired);
  const r = c.num(o, 'remainingS', path, true, { min: 0 });
  if (phase !== undefined && !ctx.periodIds.has(phase)) {
    c.err(`${path}.${phaseKey}`, `"${phase}" is not a period id.`, listHint(ctx.periodIds));
    return;
  }
  if (phase !== undefined && typeof r === 'number' && r > (ctx.periodSeconds.get(phase) ?? Infinity)) {
    c.err(`${path}.remainingS`, `${r} s is longer than the ${phase} period (${ctx.periodSeconds.get(phase)} s).`, `Use a value from 0 to ${ctx.periodSeconds.get(phase)}.`);
  }
}

interface MetricRules {
  allowAvg: boolean;
  allowRandom: boolean;
  allowRankingScore: boolean;
}

function checkMetric(c: Checker, ctx: Ctx, id: unknown, path: string, rules: MetricRules): void {
  if (typeof id !== 'string') {
    c.err(path, 'A metric must be text.', 'Use a metric such as "count:hiveTip" or "points:total".');
    return;
  }
  const r = parseMetric(id);
  if (!r.ok) {
    c.err(path, r.error, 'Fix the metric to match the grammar in docs/seasons.md.');
    return;
  }
  const m = r.metric;
  if (m.kind === 'avg' && !rules.allowAvg) c.err(path, `"${id}" is an average; only tiebreakers may average.`, `Use "${m.inner}".`);
  if (m.kind === 'random' && !rules.allowRandom) c.err(path, '"random" is only allowed as the last tiebreaker.', 'Use a count: or points: metric.');
  const inner = m.kind === 'avg' ? m.of : m;
  if (inner.kind === 'rankingScore' && !rules.allowRankingScore) {
    c.err(path, '"rankingScore" is made from ranking points, so a ranking point cannot use it.', 'Use a count: or points: metric.');
  }
  for (const a of metricAchievements(m)) {
    if (!ctx.achievements.has(a)) c.err(path, `"${id}" names the achievement "${a}", which does not exist.`, listHint(ctx.achievements.keys()));
  }
}

function checkRuleCheck(c: Checker, ctx: Ctx, v: unknown, path: string): void {
  if (!isObj(v)) {
    c.err(path, 'A rule check must be an object with a "kind".', `Use { "kind": ... } with one of: ${RULE_CHECK_KINDS.join(', ')}.`);
    return;
  }
  const kind = c.str(v, 'kind', path, true);
  if (kind === undefined) return;
  if (!(RULE_CHECK_KINDS as readonly string[]).includes(kind)) {
    c.warn(`${path}.kind`, `This version of Kinetic does not know the rule check "${kind}" and ignores it.`, `Known checks: ${RULE_CHECK_KINDS.join(', ')}.`);
    return;
  }
  const box = (key: string) => {
    const b = v[key];
    if (!Array.isArray(b) || b.length !== 3 || !b.every((x) => typeof x === 'number' && x > 0)) {
      c.err(`${path}.${key}`, `"${key}" must be three positive numbers (inches).`, 'Write it as [18, 18, 18].');
    }
  };
  const strList = (key: string) => {
    if (v[key] === undefined) return;
    const l = v[key];
    if (!Array.isArray(l) || !l.every((x) => typeof x === 'string' && x)) c.err(`${path}.${key}`, `"${key}" must be a list of text values.`, 'Write it as ["A", "B"].');
  };
  switch (kind as RuleCheckKind) {
    case 'autoSide':
      strList('red');
      strList('blue');
      break;
    case 'timeGate': {
      if (v.action !== undefined) c.str(v, 'action', path, false);
      const nb = c.obj(v, 'notBefore', path, false);
      if (nb) checkPhaseTime(c, ctx, nb, `${path}.notBefore`, 'phase', false);
      if (v.during !== undefined) {
        const d = c.arr(v, 'during', path, false);
        d.forEach((p, i) => {
          if (typeof p !== 'string' || !ctx.periodIds.has(p)) c.err(`${path}.during[${i}]`, `${JSON.stringify(p)} is not a period id.`, listHint(ctx.periodIds));
        });
      }
      break;
    }
    case 'possession': {
      c.num(v, 'max', path, true, { min: 0, int: true });
      const els = c.arr(v, 'elements', path, true);
      els.forEach((e, i) => checkElementRef(c, ctx, e, `${path}.elements[${i}]`, false));
      break;
    }
    case 'forbidControl':
      checkElementRef(c, ctx, v.element, `${path}.element`, false);
      c.oneOf(v, 'owner', path, ['opponent'] as const, true);
      break;
    case 'startBox':
      box('in');
      break;
    case 'expansionBox':
      box('in');
      c.oneOf(v, 'verticalFrom', path, ['field', 'robot'] as const, false);
      c.oneOf(v, 'relativeTo', path, ['robot', 'field'] as const, false);
      c.bool(v, 'softwareLimitsCount', path, false);
      break;
    case 'actuators':
      c.num(v, 'motors', path, false, { min: 0, int: true });
      c.num(v, 'servos', path, false, { min: 0, int: true });
      c.num(v, 'expansionHubs', path, false, { min: 0, int: true });
      break;
    case 'startPose':
    case 'preload':
      break;
  }
}

function checkAchievement(c: Checker, ctx: Ctx, a: Obj, p: string, setupIds: Map<string, Obj>): void {
  c.str(a, 'label', p, true);
  c.str(a, 'rule', p, false);
  const input = c.oneOf(a, 'input', p, ACHIEVEMENT_INPUTS, true);
  const pts = c.obj(a, 'points', p, false);
  if (pts) for (const k of SCORING_PERIODS) c.num(pts, k, `${p}.points`, false, { min: 0 });
  if (pts) {
    for (const k of Object.keys(pts)) {
      if (!(SCORING_PERIODS as readonly string[]).includes(k) && k !== 'note') {
        c.err(`${p}.points.${k}`, `"${k}" is not a scoring period.`, 'Use "auto" and "teleop" only.');
      }
    }
  }
  if (a.assess !== undefined) {
    const list = Array.isArray(a.assess) ? a.assess : [a.assess];
    list.forEach((x, i) => {
      if (typeof x !== 'string' || !(ASSESS_KINDS as readonly string[]).includes(x)) {
        c.err(Array.isArray(a.assess) ? `${p}.assess[${i}]` : `${p}.assess`, `${JSON.stringify(x)} is not an assessment time.`, `Use one of: ${ASSESS_KINDS.join(', ')}.`);
      }
    });
  }
  c.oneOf(a, 'autoCutoff', p, ['teleopStart'] as const, false);
  c.oneOf(a, 'sides', p, ['own', 'both'] as const, false);
  const unlock = c.obj(a, 'unlock', p, false);
  if (unlock) checkPhaseTime(c, ctx, unlock, `${p}.unlock`, 'phase', true);

  if (input === 'levels') {
    const levels = c.arr(a, 'levels', p, true);
    if (Array.isArray(a.levels) && !levels.length) c.err(`${p}.levels`, 'A levels achievement needs at least one level.', 'Add levels such as { "id": "partial", "label": "Partial", "points": 5 }.');
    const ok = c.idList(levels, `${p}.levels`, 'level', ACHIEVEMENT_ID_RE, 'Use letters and digits, starting with a letter.');
    for (const [lv, lp] of ok) {
      c.str(lv, 'label', lp, true);
      c.num(lv, 'points', lp, true, { min: 0 });
    }
    const bonus = c.obj(a, 'allianceBonus', p, false);
    if (bonus) {
      c.num(bonus, 'points', `${p}.allianceBonus`, true, { min: 0 });
      const when = c.obj(bonus, 'when', `${p}.allianceBonus`, true);
      if (when) {
        const lvl = c.str(when, 'allRobots', `${p}.allianceBonus.when`, true);
        if (lvl !== undefined && !ok.some(([, , id]) => id === lvl)) {
          c.err(`${p}.allianceBonus.when.allRobots`, `"${lvl}" is not one of this achievement's levels.`, listHint(ok.map(([, , id]) => id)));
        }
      }
    }
  } else if (a.allianceBonus !== undefined) {
    c.err(`${p}.allianceBonus`, 'Only a levels achievement can have an alliance bonus.', 'Remove "allianceBonus" or set "input": "levels".');
  }

  if (input === 'stack') {
    const s = c.obj(a, 'stack', p, true);
    if (s) {
      const sp = `${p}.stack`;
      const count = c.num(s, 'count', sp, true, { min: 1, int: true });
      const names = c.arr(s, 'names', sp, true);
      if (typeof count === 'number' && Array.isArray(s.names) && names.length !== count) {
        c.err(`${sp}.names`, `There are ${names.length} names for ${count} stacks.`, `Give exactly ${count} names.`);
      }
      names.forEach((n, i) => {
        if (typeof n !== 'string' || !n) c.err(`${sp}.names[${i}]`, 'Each stack name must be text.', 'Use a short name such as "Audience".');
      });
      const els = c.arr(s, 'elements', sp, true);
      els.forEach((e, i) => checkElementRef(c, ctx, e, `${sp}.elements[${i}]`, false));
      c.num(s, 'perElementIfOwned', sp, true, { min: 0 });
      const owner = c.obj(s, 'owner', sp, true);
      if (owner) {
        c.oneOf(owner, 'by', `${sp}.owner`, ['topmost'] as const, true);
        checkElementRef(c, ctx, owner.element, `${sp}.owner.element`, false);
        if (typeof owner.element === 'string' && ctx.elements.has(owner.element) && !ctx.elements.get(owner.element)!.owned) {
          c.err(`${sp}.owner.element`, `"${owner.element}" decides the owner, so it must be owned by an alliance.`, `Set "owned": true on "${owner.element}".`);
        }
      }
      const bb = c.obj(s, 'bottomBonus', sp, false);
      if (bb) {
        checkElementRef(c, ctx, bb.element, `${sp}.bottomBonus.element`, false);
        c.num(bb, 'points', `${sp}.bottomBonus`, true, { min: 0 });
        c.bool(bb, 'reading', `${sp}.bottomBonus`, false);
      }
    }
  }

  if (input === 'pattern') {
    const pt = c.obj(a, 'pattern', p, true);
    if (pt) {
      const pp = `${p}.pattern`;
      c.num(pt, 'slots', pp, true, { min: 1, int: true });
      const setup = c.str(pt, 'setup', pp, true);
      if (setup !== undefined) {
        const s = setupIds.get(setup);
        if (!s) c.err(`${pp}.setup`, `"${setup}" is not a matchSetup id.`, listHint(setupIds.keys()));
        else if (Array.isArray(s.choices) && s.choices.some((ch) => !isObj(ch) || !Array.isArray(ch.pattern) || !ch.pattern.length)) {
          c.err(`${pp}.setup`, `Every choice of matchSetup "${setup}" needs a "pattern" for this achievement.`, 'Add "pattern": ["green", "purple", "purple"] to each choice.');
        }
      }
      const per = c.obj(pt, 'perMatch', pp, true);
      if (per) for (const k of SCORING_PERIODS) c.num(per, k, `${pp}.perMatch`, false, { min: 0 });
    }
  }
}

export interface ValidateOptions {
  /**
   * The zone ids of a field preset, or undefined when Kinetic has no such preset. With it, every zone id in the pack
   * (starting zones and launch areas) must exist on the pack's `fieldPreset`. The app passes `presetZoneIds` from
   * `field/presets/index.ts`; without it only the zone id grammar is checked.
   */
  zonesFor?: (presetId: string) => readonly string[] | undefined;
}

/**
 * Validates a raw season pack (parsed JSON). Errors carry a path and a plain fix, like the Auto Builder parse helpers.
 * An unknown `format` major is refused before anything else. Returns the pack with defaults filled (empty lists for
 * optional lists, `staging.reserve` also accepted at the top level), or `pack: null` when there are errors. With
 * `options.zonesFor`, zone ids are also checked against the pack's `fieldPreset` (see `ValidateOptions`).
 */
export function validateSeason(raw: unknown, options: ValidateOptions = {}): SeasonValidation {
  const c = new Checker();
  const fail = (): SeasonValidation => ({ pack: null, errors: c.errors, warnings: c.warnings });
  if (!isObj(raw)) {
    c.err('', 'The season pack is not a JSON object.', 'Check that the file is a season pack (it starts with { "format": "kinetic.season/1", ...).');
    return fail();
  }
  const format = raw.format;
  if (typeof format !== 'string') {
    c.err('format', 'The pack has no "format".', `Add "format": "${SEASON_FORMAT}".`);
    return fail();
  }
  const fm = /^kinetic\.season\/(\d+)(?:\.\d+)*$/.exec(format);
  if (!fm) {
    c.err('format', `"${format}" is not a Kinetic season pack format.`, `Use "format": "${SEASON_FORMAT}".`);
    return fail();
  }
  if (Number(fm[1]) !== SEASON_FORMAT_MAJOR) {
    c.err(
      'format',
      `This pack uses season format ${fm[1]}, and this version of Kinetic reads format ${SEASON_FORMAT_MAJOR}.`,
      Number(fm[1]) > SEASON_FORMAT_MAJOR ? 'Update Kinetic, or use a pack made for this version.' : `Use a pack made for format ${SEASON_FORMAT_MAJOR}.`,
    );
    return fail();
  }

  const pack = clone(raw);
  // Top-level `reserve` is accepted and moved into `staging` (§4.1 lists it in both places). It is never dropped silently:
  // with no `staging` to hold it, or with a second reserve already in `staging`, it is an error.
  if (pack.reserve !== undefined) {
    if (!isObj(pack.staging)) {
      c.err('reserve', 'The reserve needs a "staging" block to belong to.', 'Add "staging" with its "preload", and move "reserve" into it.');
    } else if (pack.staging.reserve !== undefined) {
      c.err('reserve', 'The pack has two reserves: one at the top level and one in "staging".', 'Keep one of them.');
    } else {
      pack.staging.reserve = pack.reserve;
      delete pack.reserve;
    }
  }

  // Identity and source
  const id = c.str(pack, 'id', '', true);
  if (id !== undefined && !ID_RE.test(id)) c.err('id', `The pack id "${id}" has characters that are not allowed.`, 'Use lowercase letters, digits, and dashes, such as "ftc-2026-biobuzz".');
  c.str(pack, 'name', '', true);
  c.str(pack, 'years', '', true);
  const program = c.str(pack, 'program', '', true);
  if (program !== undefined && !programRules(program)) {
    // A pack of a program this version does not know is kept (FRC packs import ahead of the program switch), but it is
    // never active (item 12 plan P4), so the note names the programs Kinetic knows.
    const known = Object.keys(PACK_PROGRAM_RULES);
    c.warn(
      'program',
      `This version of Kinetic knows the ${orList(known, 'and')} ${known.length === 1 ? 'program' : 'programs'} only, so a pack for "${program.trim()}" can be imported but never becomes active.`,
      `Use "program": ${orList(known.map((x) => `"${x}"`), 'or')} for a pack Kinetic can make active.`,
    );
  }
  const from = c.date(pack, 'activeFrom', '', false);
  const to = c.date(pack, 'activeTo', '', false);
  if (from && to && from > to) c.err('activeTo', `activeTo (${to}) is before activeFrom (${from}).`, 'Swap the two dates.');
  const ids = c.obj(pack, 'seasonIds', '', false);
  if (ids) {
    for (const k of [...SEASON_ID_KEYS_USED, ...SEASON_ID_KEYS_RESERVED]) {
      const v = ids[k];
      if (v !== undefined && typeof v !== 'number' && typeof v !== 'string') c.err(`seasonIds.${k}`, `"${k}" must be a number or text.`, 'Use the season number, such as 2026.');
    }
    // Keys this version does not read are legal and kept (item 12 plan P12); the note says they are not used yet.
    for (const k of Object.keys(ids)) {
      if (k === 'note' || (SEASON_ID_KEYS_USED as readonly string[]).includes(k)) continue;
      c.warn(`seasonIds.${k}`, `This version of Kinetic keeps the season id "${k}" but does not use it yet.`, 'Nothing to fix. A newer version of Kinetic may use it.');
    }
  }
  const src = c.obj(pack, 'source', '', true);
  if (src) {
    c.str(src, 'document', 'source', true);
    c.str(src, 'version', 'source', true);
    c.str(src, 'url', 'source', true);
    c.date(src, 'checkedOn', 'source', true);
    c.str(src, 'teamUpdatesThrough', 'source', false);
    c.str(src, 'qaUrl', 'source', false);
  }
  const changelog = c.arr(pack, 'changelog', '', false);
  changelog.forEach((e, i) => {
    const p = `changelog[${i}]`;
    if (!isObj(e)) return c.err(p, 'Each changelog entry must be an object.', 'Write { "version": ..., "date": ..., "note": ... }.');
    c.str(e, 'version', p, true);
    c.date(e, 'date', p, true);
    c.str(e, 'note', p, true);
  });
  c.str(pack, 'fieldPreset', '', false);
  c.str(pack, 'tagLayout', '', false);
  const progRules = programRules(pack.program);
  const mv = c.obj(pack, 'minVersions', '', false);
  if (mv) {
    // FTC packs: the FTC keys, and a note for any other; other programs name their own keys, each a version as text.
    const known = progRules?.minVersionKeys;
    for (const k of known ?? Object.keys(mv)) if (k !== 'note') c.str(mv, k, 'minVersions', false);
    if (known) {
      for (const k of Object.keys(mv)) {
        if (k === 'note' || known.includes(k)) continue;
        c.warn(`minVersions.${k}`, `This version of Kinetic does not use the minimum "${k}" for ${String(pack.program).trim()} packs.`, `Use ${orList(known.map((x) => `"${x}"`), 'or')}.`);
      }
    }
  }

  // Units, frame, and event tiers (item 12 plan P22)
  const units = c.oneOf(pack, 'units', '', ['in', 'm'] as const, !progRules && typeof pack.program === 'string');
  if (pack.frame === undefined) {
    if (!progRules && typeof pack.program === 'string') c.err('frame', '"frame" is missing.', `Name the frame of the pack's field numbers: ${FRAME_IDS.join(', ')}.`);
  } else if (!isFrameId(pack.frame)) {
    c.err('frame', `"frame" is ${JSON.stringify(pack.frame)}, which is not a frame Kinetic knows.`, `Use one of: ${FRAME_IDS.join(', ')}.`);
  } else if (units !== undefined && frameSpec(pack.frame)!.unit !== units) {
    const word = (u: LengthUnit) => (u === 'm' ? 'meters' : 'inches');
    c.warn('frame', `The frame "${pack.frame}" is in ${word(frameSpec(pack.frame)!.unit)}, but the pack's units are ${word(units)}.`, 'Check that "units" and "frame" describe the same numbers.');
  }
  const tiers = c.obj(pack, 'tiers', '', false);
  const tierIds = new Set<string>();
  if (tiers) {
    for (const [k, v] of Object.entries(tiers)) {
      const tp = `tiers.${k}`;
      if (!TIER_ID_RE.test(k) || k === 'default') {
        c.err(tp, `The tier id "${k}" is not allowed.`, 'Use letters, digits, and dashes, starting with a lowercase letter, and not "default".');
        continue;
      }
      if (!isObj(v)) {
        c.err(tp, `Tier "${k}" must be an object.`, 'Write { "label": "District championship" }.');
        continue;
      }
      c.str(v, 'label', tp, true);
      tierIds.add(k);
    }
  }

  // Alliances
  const alliances = c.arr(pack, 'alliances', '', true);
  if (Array.isArray(pack.alliances) && (alliances.length !== 2 || !alliances.includes('red') || !alliances.includes('blue'))) {
    const who = typeof pack.program === 'string' && pack.program.trim() ? pack.program.trim().toUpperCase() : FTC_PACK_PROGRAM;
    c.err('alliances', `${who} matches have a red and a blue alliance.`, 'Use "alliances": ["red", "blue"].');
  }
  c.num(pack, 'robotsPerAlliance', '', true, { min: 1, int: true });

  // Periods
  const ctx: Ctx = { periodIds: new Set(), periodSeconds: new Map(), elements: new Map(), achievements: new Map(), params: new Set(), zoneRefs: [] };
  const periods = c.arr(pack, 'periods', '', true);
  const kinds: PeriodKind[] = [];
  for (const [pd, p, pid] of c.idList(periods, 'periods', 'period', /^[A-Za-z][A-Za-z0-9-]*$/, 'Use letters, digits, and dashes, such as "auto".')) {
    c.str(pd, 'label', p, true);
    const sec = c.num(pd, 'seconds', p, true, { min: 0 });
    if (sec === 0) c.err(`${p}.seconds`, 'A period cannot be 0 seconds long.', 'Remove the period, or give it its length in seconds.');
    const dc = c.bool(pd, 'driverControl', p, true);
    const sc = c.oneOf(pd, 'scoring', p, ['normal', 'penalized'] as const, false);
    ctx.periodIds.add(pid);
    ctx.periodSeconds.set(pid, typeof sec === 'number' ? sec : Infinity);
    if (dc !== undefined) kinds.push(periodKind({ driverControl: dc, scoring: sc }));
  }
  if (Array.isArray(pack.periods)) {
    const rank: Record<PeriodKind, number> = { auto: 0, transition: 1, teleop: 2 };
    if (!kinds.includes('auto')) c.err('periods', 'There is no AUTO period (a period with "driverControl": false).', 'Add the AUTO period first, for example { "id": "auto", "label": "AUTO", "seconds": 30, "driverControl": false }.');
    if (!kinds.includes('teleop')) c.err('periods', 'There is no TELEOP period (a period with "driverControl": true).', 'Add the TELEOP period last, for example { "id": "teleop", "label": "TELEOP", "seconds": 120, "driverControl": true }.');
    for (let i = 1; i < kinds.length; i++) {
      if (rank[kinds[i]] < rank[kinds[i - 1]]) {
        c.err(`periods[${i}]`, 'Periods are out of order.', 'List AUTO first, then the transition, then TELEOP.');
        break;
      }
    }
  }

  // Cues
  const cues = c.arr(pack, 'cues', '', false);
  let endgameCueId: string | null = null;
  for (const [cu, p, cid] of c.idList(cues, 'cues', 'cue', /^[A-Za-z][A-Za-z0-9-]*$/, 'Use letters, digits, and dashes.')) {
    c.str(cu, 'label', p, true);
    checkPhaseTime(c, ctx, cu, p, 'phase', true);
    c.str(cu, 'tone', p, false);
    const style = c.oneOf(cu, 'style', p, ['endgame', 'info'] as const, false);
    // The endgame start comes only from the pack (item 12 plan P22): one endgame cue.  With more than one, endgameCue()
    // takes the earliest in the match (timing cues are sorted by time), not the first listed.
    if (style === 'endgame') {
      if (endgameCueId === null) endgameCueId = cid;
      else c.warn(`${p}.style`, `Cues "${endgameCueId}" and "${cid}" are both endgame cues; only the earlier one in the match starts the endgame.`, 'Give one cue "style": "endgame", and the others "style": "info".');
    }
  }

  // Elements
  const elements = c.arr(pack, 'elements', '', true);
  for (const [el, p, eid] of c.idList(elements, 'elements', 'element', ELEMENT_ID_RE, 'Use letters, digits, and dashes, starting with a letter (no ":").')) {
    c.str(el, 'label', p, true);
    c.num(el, 'count', p, false, { min: 0, int: true });
    c.num(el, 'perAlliance', p, false, { min: 0, int: true });
    c.num(el, 'diameterIn', p, false, { min: 0 });
    c.str(el, 'colorName', p, true);
    const owned = c.bool(el, 'owned', p, false);
    ctx.elements.set(eid, { owned: owned === true });
  }

  // Params
  const params = c.arr(pack, 'params', '', false);
  for (const [pa, p, pid] of c.idList(params, 'params', 'param', ACHIEVEMENT_ID_RE, 'Use letters and digits, starting with a letter.')) {
    c.str(pa, 'label', p, true);
    c.str(pa, 'unit', p, true);
    if (!('default' in pa)) c.err(p, '"default" is missing.', 'Add "default": null for a value the team measures, or a number.');
    else c.num(pa, 'default', p, true, { nullable: true });
    c.oneOf(pa, 'kind', p, ['measured', 'rule'] as const, true);
    if (pa.element !== undefined) checkElementRef(c, ctx, pa.element, `${p}.element`, false);
    c.str(pa, 'rule', p, false);
    ctx.params.add(pid);
  }

  // Match setup (before achievements: patterns name it)
  const setups = c.arr(pack, 'matchSetup', '', false);
  const setupMap = new Map<string, Obj>();
  for (const [ms, p, sid] of c.idList(setups, 'matchSetup', 'match setup', /^[A-Za-z][A-Za-z0-9-]*$/, 'Use letters, digits, and dashes.')) {
    c.str(ms, 'label', p, true);
    const choices = c.arr(ms, 'choices', p, true);
    if (Array.isArray(ms.choices) && !choices.length) c.err(`${p}.choices`, 'A match setup needs at least one choice.', 'Add the choices the user picks from before START.');
    // Plain text choices are accepted and turned into { id, label }.
    ms.choices = choices.map((ch) => (typeof ch === 'string' ? { id: ch, label: ch } : ch));
    for (const [ch, cp] of c.idList(ms.choices as unknown[], `${p}.choices`, 'choice', /^[A-Za-z0-9][A-Za-z0-9-]*$/, 'Use letters, digits, and dashes.')) {
      c.str(ch, 'label', cp, true);
      if (ch.pattern !== undefined) {
        const pat = c.arr(ch, 'pattern', cp, false);
        if (!pat.length) c.err(`${cp}.pattern`, 'A pattern needs at least one element.', 'List element refs such as ["green", "purple", "purple"].');
        pat.forEach((e, i) => checkElementRef(c, ctx, e, `${cp}.pattern[${i}]`));
      }
    }
    setupMap.set(sid, ms);
  }

  // Achievements
  const achievements = c.arr(pack, 'achievements', '', true);
  if (Array.isArray(pack.achievements) && !achievements.length) c.err('achievements', 'The pack has no achievements.', 'Add at least one scoring achievement.');
  const achList = c.idList(achievements, 'achievements', 'achievement', ACHIEVEMENT_ID_RE, 'Use letters and digits, starting with a letter, such as "hiveTip".');
  for (const [a, p, aid] of achList) {
    if (RESERVED_ACHIEVEMENT_IDS.has(aid)) {
      c.err(`${p}.id`, `"${aid}" is a reserved metric name.`, `Rename the achievement; ${orList(POINT_PARTS, 'and')} are taken by points:<part>.`);
      continue;
    }
    ctx.achievements.set(aid, typeof a.input === 'string' ? (a.input as AchievementInputKind) : undefined);
  }
  for (const [a, p] of achList) checkAchievement(c, ctx, a, p, setupMap);

  // Staging and reserve
  const staging = c.obj(pack, 'staging', '', false);
  if (staging) {
    const pre = c.obj(staging, 'preload', 'staging', true);
    if (pre) {
      checkElementRef(c, ctx, pre.element, 'staging.preload.element');
      c.num(pre, 'count', 'staging.preload', true, { min: 0, int: true });
      c.str(pre, 'rule', 'staging.preload', false);
    }
    const siz = c.arr(staging, 'startInZones', 'staging', false);
    siz.forEach((z, i) => {
      const p = `staging.startInZones[${i}]`;
      if (!isObj(z)) return c.err(p, 'Each start entry must be an object.', 'Write { "zone": ..., "element": ..., "count": ... }.');
      checkZoneRef(c, ctx, z.zone, `${p}.zone`);
      checkElementRef(c, ctx, z.element, `${p}.element`);
      c.num(z, 'count', p, true, { min: 0, int: true });
    });
    if (staging.startInZones === undefined) staging.startInZones = [];
    const res = c.obj(staging, 'reserve', 'staging', false);
    if (res) {
      const rp = 'staging.reserve';
      checkElementRef(c, ctx, res.element, `${rp}.element`, false);
      c.num(res, 'staged', rp, true, { min: 0, int: true });
      const per = c.obj(res, 'perAchievement', rp, true);
      if (per) {
        checkAchievementRef(c, ctx, per.id, `${rp}.perAchievement.id`);
        c.bool(per, 'ownOnly', `${rp}.perAchievement`, true);
      }
      const all = c.obj(res, 'allAt', rp, true);
      if (all) {
        if (all.phase !== undefined) checkPhaseTime(c, ctx, all, `${rp}.allAt`, 'phase', false);
        else c.num(all, 'remainingS', `${rp}.allAt`, true, { min: 0 });
      }
      c.str(res, 'rule', rp, true);
      c.bool(res, 'derived', rp, true);
    }
  }

  // Ranking points
  const rps = c.arr(pack, 'rankingPoints', '', false);
  for (const [r, p] of c.idList(rps, 'rankingPoints', 'ranking point', /^[A-Za-z][A-Za-z0-9-]*$/, 'Use letters, digits, and dashes.')) {
    c.str(r, 'label', p, true);
    c.num(r, 'rp', p, true, { min: 0 });
    if (r.metric !== undefined) {
      checkMetric(c, ctx, r.metric, `${p}.metric`, { allowAvg: false, allowRandom: false, allowRankingScore: false });
      const th = c.obj(r, 'threshold', p, true);
      if (th) {
        if (!('default' in th)) c.err(`${p}.threshold`, '"default" is missing.', 'Add the threshold for most events, such as "default": 16.');
        for (const tier of EVENT_TIERS) if (tier in th) c.num(th, tier, `${p}.threshold`, false, { min: 0, nullable: true });
        const byTier = c.obj(th, 'byTier', `${p}.threshold`, false);
        if (byTier) {
          for (const k of Object.keys(byTier)) {
            if (!tierIds.has(k)) c.err(`${p}.threshold.byTier.${k}`, `"${k}" is not one of the pack's tiers.`, tierIds.size ? listHint(tierIds) : 'Add the tier to "tiers" first.');
            else c.num(byTier, k, `${p}.threshold.byTier`, false, { min: 0, nullable: true });
          }
        }
      }
    } else if (r.threshold !== undefined) {
      c.err(`${p}.threshold`, 'A threshold needs a "metric" to compare against.', 'Add a "metric", or remove "threshold" (win and tie have neither).');
    }
  }

  // Tiebreakers
  const tbs = c.arr(pack, 'tiebreakers', '', false);
  tbs.forEach((t, i) => checkMetric(c, ctx, t, `tiebreakers[${i}]`, { allowAvg: true, allowRandom: true, allowRankingScore: true }));
  const ri = tbs.indexOf('random');
  if (ri >= 0 && ri !== tbs.length - 1) c.err(`tiebreakers[${ri}]`, '"random" must be the last tiebreaker.', 'Move "random" to the end.');

  // Fouls
  const fouls = c.obj(pack, 'fouls', '', true);
  if (fouls) {
    c.num(fouls, 'minor', 'fouls', true, { min: 0 });
    c.num(fouls, 'major', 'fouls', true, { min: 0 });
    c.oneOf(fouls, 'creditTo', 'fouls', ['opponent'] as const, true);
  }

  // Rules
  const rules = c.arr(pack, 'rules', '', false);
  const roles = new Set<string>();
  for (const [r, p] of c.idList(rules, 'rules', 'rule', /^[A-Za-z0-9][A-Za-z0-9.-]*$/, 'Use the rule number, such as "G407".')) {
    const h = c.str(r, 'headline', p, true);
    if (h !== undefined && wordCount(h) > 12) {
      c.err(`${p}.headline`, `The headline has ${wordCount(h)} words; the limit is 12.`, "Shorten it to 12 words or fewer, in Kinetic's own words (never the manual's text).");
    }
    c.str(r, 'penalty', p, true);
    c.str(r, 'unit', p, false);
    if (r.refs !== undefined) {
      const refs = c.arr(r, 'refs', p, false);
      if (!refs.every((x) => typeof x === 'string' && x)) c.err(`${p}.refs`, '"refs" must be a list of text values.', 'Write it as ["QA34", "QA40"].');
    }
    if (r.check !== undefined) {
      if (Array.isArray(r.check)) r.check.forEach((ck, i) => checkRuleCheck(c, ctx, ck, `${p}.check[${i}]`));
      else checkRuleCheck(c, ctx, r.check, `${p}.check`);
    }
    const role = c.oneOf(r, 'role', p, ['telemetry', 'wireless'] as const, false);
    if (role) {
      if (roles.has(role)) c.err(`${p}.role`, `Two rules have the role "${role}".`, 'Give the role to one rule only.');
      roles.add(role);
    }
  }

  // Results
  const results = c.arr(pack, 'results', '', false);
  for (const [r, p] of c.idList(results, 'results', 'result', /^[A-Za-z][A-Za-z0-9]*$/, 'Use letters and digits, starting with a letter, such as "intoCell".')) {
    c.str(r, 'label', p, true);
    c.str(r, 'symbol', p, true);
    c.oneOf(r, 'tone', p, RESULT_TONES, true);
    c.bool(r, 'hit', p, true);
    if (r.achievement !== undefined) checkAchievementRef(c, ctx, r.achievement, `${p}.achievement`);
    if (r.feeds !== undefined) checkAchievementRef(c, ctx, r.feeds, `${p}.feeds`);
  }

  // Launch rules
  const launch = c.obj(pack, 'launch', '', false);
  if (launch) {
    const lr = c.arr(launch, 'rules', 'launch', true);
    lr.forEach((l, i) => {
      const p = `launch.rules[${i}]`;
      if (!isObj(l)) return c.err(p, 'Each launch rule must be an object.', 'Write { "achievements": [...], "areas": [...], "containment": ..., "illegal": {...} }.');
      const achs = c.arr(l, 'achievements', p, true);
      if (Array.isArray(l.achievements) && !achs.length) c.err(`${p}.achievements`, 'A launch rule needs at least one achievement.', 'List the achievements it limits.');
      achs.forEach((a, j) => checkAchievementRef(c, ctx, a, `${p}.achievements[${j}]`));
      const areas = c.arr(l, 'areas', p, true);
      if (Array.isArray(l.areas) && !areas.length) c.err(`${p}.areas`, 'A launch rule needs at least one area.', 'List the zone ids launches must come from.');
      areas.forEach((z, j) => checkZoneRef(c, ctx, z, `${p}.areas[${j}]`));
      c.oneOf(l, 'containment', p, ['full', 'partial'] as const, true);
      const ill = c.obj(l, 'illegal', p, true);
      if (ill) {
        c.bool(ill, 'scores', `${p}.illegal`, true);
        c.oneOf(ill, 'foul', `${p}.illegal`, ['minor', 'major'] as const, true);
        c.oneOf(ill, 'unit', `${p}.illegal`, ['piece', 'match'] as const, true);
        c.str(ill, 'rule', `${p}.illegal`, true);
      }
    });
  }

  // Value models
  const vms = c.arr(pack, 'valueModels', '', false);
  for (const [vm, p] of c.idList(vms, 'valueModels', 'value model', /^[A-Za-z][A-Za-z0-9]*$/, 'Use letters and digits, starting with a letter.')) {
    c.str(vm, 'label', p, true);
    const per = c.arr(vm, 'perPiece', p, true);
    per.forEach((e, i) => {
      const ep = `${p}.perPiece[${i}]`;
      if (!isObj(e)) return c.err(ep, 'Each entry must be an object.', 'Write { "achievement": ..., "factor": ... }.');
      checkAchievementRef(c, ctx, e.achievement, `${ep}.achievement`);
      const f = e.factor;
      if (typeof f === 'number') {
        if (!Number.isFinite(f) || f < 0) c.err(`${ep}.factor`, 'The factor cannot be negative.', 'Use 0 or more.');
      } else if (isObj(f) && typeof f.param === 'string') checkParamRef(c, ctx, f.param, `${ep}.factor.param`);
      else if (isObj(f) && typeof f.per === 'string') checkParamRef(c, ctx, f.per, `${ep}.factor.per`);
      else c.err(`${ep}.factor`, 'The factor must be a number, { "param": id }, or { "per": id }.', 'Use a number such as 2, or { "per": "tipThreshold" }.');
    });
  }

  // Import map
  const im = c.obj(pack, 'importMap', '', false);
  if (im) {
    for (const src of ['ftcEventsApi', 'ftcScout']) {
      const m = c.obj(im, src, 'importMap', false);
      if (!m) continue;
      for (const [k, v] of Object.entries(m)) {
        if (k === 'note') continue;
        checkMetric(c, ctx, v, `importMap.${src}.${k}`, { allowAvg: false, allowRandom: false, allowRankingScore: true });
      }
    }
  }

  checkZonesOnPreset(c, ctx, pack.fieldPreset, options.zonesFor);

  if (c.errors.length) return fail();

  // Defaults for optional lists
  const out = pack as Obj;
  for (const k of ['changelog', 'cues', 'params', 'rankingPoints', 'tiebreakers', 'rules', 'results', 'valueModels', 'matchSetup']) {
    if (out[k] === undefined) out[k] = [];
  }
  if (out.launch === undefined) out.launch = { rules: [] };
  return { pack: out as SeasonPack, errors: [], warnings: c.warnings };
}
