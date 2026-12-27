// Constants and types of the season pack schema.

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

/** Rule check kinds this version understands. Other kinds load with a warning and are ignored. */
export const RULE_CHECK_KINDS = [
  'autoSide', 'timeGate', 'possession', 'forbidControl', 'startBox', 'expansionBox', 'startPose', 'preload', 'actuators',
] as const;
export type RuleCheckKind = (typeof RULE_CHECK_KINDS)[number];

// ------------------------------------------------------------------------------------------------ schema types

/** Outside ids for the same season (BIOBUZZ: FTC Events API 2026, FTCScout 2026, event portal 2027). */
export interface SeasonIds {
  ftcEventsApi?: number | string;
  ftcScout?: number | string;
  eventPortal?: number | string;
}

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
}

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

/** A scoring achievement. */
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

/** A rule. `headline` is Kinetic's own words (12 words at most); manual text is never copied. */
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

/** A shot-log result word. `achievement`: offers "+1 <achievement>"; `feeds`: feeds that achievement's assist. */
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
