// The Auto Builder's AUTO estimate, held-count line, and Rules rows for the open auto.
// This file gathers the inputs of `autoEstimate` and `autoRuleRows` (math/score.ts) and turns their
// results into what the Timeline's chip, its held-count step line, and the Issues panel's "Rules" group show.
//
// Pure and node-importable (app/tests/autobuilder/estimateUi.test.mjs): type-only imports from @shared and the store,
// runtime imports with the .ts suffix, and React only for the one memo hook at the end.  The store readers (the open
// auto, the active season pack and its params, and the shot log) live in EstimateChip.tsx and IssuesPanel.tsx, which
// pass their values in here.
//
// Inputs, all from the caller:
//  - the open auto, the project (robot, robot.preload, and named commands with pieces and scores), and a timeline
//    builder (derived.ts autoTimeline in the app, `pureTimelineFor` in tests);
//  - the active season pack (lib/season.ts) and the team's params (season.params.<packId>, the same values the Season
//    rules card and the Practice page's tip assist read);
//  - the shot log (localStorage kinetic.shotSession, as stored), read through `statShots` for shotStats.ts makeRates;
//  - the alliance shown in the editor: the estimate is for that alliance, and the Rules rows check the drawn alliance
//    and, when the project flips, the other one too.
//
// A launch's distance comes from its named command's `scores.target` when that names a zone of the pack's field (the
// zone's center); otherwise the launch has no distance and the estimate uses the overall make rate (score.ts).
import { useMemo } from 'react';
import type { AllianceColor, KAuto, KKeepOutShape, KPath, KPoint, KProject } from '@shared/protocol';
import type { SeasonPack } from '@shared/season';
import { own } from '../lib/own.ts';
import type { StatShot } from '../practice/shotStats';
import type { Selection } from './store';
import type { AutoTimeline } from './math/timeline';
import {
  autoEstimate, autoRuleRows, estimateText, heldWalk, MIN_RATE_SHOTS,
  type AutoEstimate, type AutoEstimateInput, type AutoRulesInput, type EstimateParam, type HeldWalk, type RuleRow,
} from './math/score.ts';
import { buildTimeline } from './math/timeline.ts';
import { tryGenerateTrajectory } from './math/trajectory.ts';
import { flipPath, flipsFor } from './math/frames.ts';
import { resolveZone } from '../field/presets/index.ts';
import { formatSeconds } from './panels/logic.ts';
import { plural } from '../lib/text.ts';

/** The shot log's localStorage key (the Shooter page's SHOT_SESSION_KEY; the Auto Builder does not import a page). */
export const SHOT_LOG_KEY = 'kinetic.shotSession';

// ------------------------------------------------------------------------------------------------ inputs

/** Builds the auto's timeline for an alliance (null = the alliance the files are drawn for). */
export type TimelineFor = (alliance: AllianceColor | null) => AutoTimeline;

export interface EstimateSource {
  pack: SeasonPack | null;
  project: KProject;
  /** The open auto, or null when a path (or nothing) is open. */
  auto: KAuto | null;
  timelineFor: TimelineFor;
  /** The alliance shown in the editor (null = the drawn alliance). */
  alliance: AllianceColor | null;
  /** The team's season params (lib/season getSeasonParams or useSeasonParams). */
  params?: Readonly<Record<string, number | null>>;
  /** The shot log as stored (an array of shot records), or anything else for none. */
  shotLog?: unknown;
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The stored shot log as statistics shots (anything that is not a shot record is skipped). */
export function statShots(raw: unknown): StatShot[] {
  if (!Array.isArray(raw)) return [];
  const out: StatShot[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
    const s = r as Record<string, unknown>;
    out.push({
      result: typeof s.result === 'string' ? s.result : '',
      tapedIn: finite(s.tapedIn),
      rangeIn: finite(s.rangeIn),
      batteryV: finite(s.batteryV),
      legal: typeof s.legal === 'boolean' ? s.legal : null,
    });
  }
  return out;
}

/** The center of a zone shape. */
function shapeCenter(shape: KKeepOutShape): KPoint | null {
  if (shape.type !== 'polygon') return { x: shape.cx, y: shape.cy };
  if (!shape.points.length) return null;
  const n = shape.points.length;
  return { x: shape.points.reduce((s, p) => s + p.x, 0) / n, y: shape.points.reduce((s, p) => s + p.y, 0) / n };
}

/**
 * A scoring target's point for `autoEstimate`: the center of the field zone `target` names ("loading.own", a zone id
 * of the pack's field preset), in the frame of the auto's poses.  Null for no target, a pack with no field, or a name
 * that is not a zone, so that launch has no distance.
 */
export function zoneTargetPoint(pack: SeasonPack | null, frame: KProject['frame']): AutoEstimateInput['targetPoint'] {
  return (target, alliance) => {
    const preset = pack?.fieldPreset;
    if (!preset || !target) return null;
    const z = resolveZone(preset, target, alliance, frame);
    return z ? shapeCenter(z.shape) : null;
  };
}

/** A timeline builder with no cache (tests, and anywhere derived.ts is not loaded). */
export function pureTimelineFor(auto: KAuto, paths: Readonly<Record<string, KPath>>, project: KProject): TimelineFor {
  return (alliance) => {
    const flip = flipsFor(project, alliance);
    return buildTimeline(
      auto,
      (n) => {
        const p = own(paths, n);
        return p ? tryGenerateTrajectory(flip ? flipPath(p, project) : p, project).traj : null;
      },
      project,
      alliance,
    );
  };
}

const otherAlliance = (a: AllianceColor): AllianceColor => (a === 'red' ? 'blue' : 'red');

export interface GatheredInputs {
  /** autoEstimate's input: the alliance shown, its timeline, the params, the shots, and the target points. */
  estimate: AutoEstimateInput;
  /** autoRuleRows' input: the drawn alliance's timeline first, then the other alliance's when the project flips. */
  rules: AutoRulesInput;
  shots: StatShot[];
}

/** Everything `autoEstimate` and `autoRuleRows` read, from the open auto; null when no auto is open. */
export function gatherInputs(src: EstimateSource): GatheredInputs | null {
  const { pack, project, auto } = src;
  if (!auto) return null;
  const drawn = project.defaultAlliance;
  const shown = src.alliance ?? drawn;
  const drawnTl = src.timelineFor(null);
  const shownTl = shown === drawn ? drawnTl : src.timelineFor(shown);
  const timelines: AutoRulesInput['timelines'][number][] = [{ alliance: drawn, timeline: drawnTl }];
  if (project.allianceFlip !== 'none') {
    const other = otherAlliance(drawn);
    timelines.push({ alliance: other, timeline: other === shown ? shownTl : src.timelineFor(other) });
  }
  const shots = statShots(src.shotLog);
  const estimate: AutoEstimateInput = {
    pack,
    project,
    timeline: shownTl,
    alliance: shown,
    params: src.params ?? {},
    shots,
    targetPoint: zoneTargetPoint(pack, shownTl.frame ?? project.frame),
  };
  return { estimate, rules: { pack, project, auto, timelines }, shots };
}

// ------------------------------------------------------------------------------------------------ held-count line

export interface HeldSegment {
  t0: number;
  t1: number;
  held: number;
  /** Above the possession limit. */
  over: boolean;
}

export interface HeldLine {
  /** One segment per held count, in time order (a command that takes in and puts out at once gives a 0 s segment). */
  segments: HeldSegment[];
  /** The possession limit and its rule, when the season has one. */
  max: number | null;
  rule: string | null;
  /** The top of the line's scale (the limit or the highest count, at least 1). */
  yMax: number;
  totalS: number;
  peak: number;
  /** The first time the count goes above the limit, or null. */
  overAt: number | null;
  /** The limit line's words: "Limit 4". */
  maxText: string | null;
  /** The whole line in words (the strip's accessible name). */
  summary: string;
}

/**
 * The held-count step line of `walk` over an auto of `totalS` seconds; null when the robot never holds a piece (no
 * preload and no command with pieces), so the strip stays hidden.
 */
export function heldLine(walk: HeldWalk, totalS: number): HeldLine | null {
  if (!walk.events.length && walk.start <= 0) return null;
  const max = walk.limit?.max ?? null;
  const rule = walk.limit?.rule ?? null;
  const end = Math.max(totalS, walk.steps[walk.steps.length - 1]?.timeS ?? 0);
  const segments: HeldSegment[] = walk.steps.map((s, i) => ({
    t0: s.timeS,
    t1: i + 1 < walk.steps.length ? walk.steps[i + 1].timeS : end,
    held: s.held,
    over: max !== null && s.held > max,
  }));
  const peak = Math.max(...segments.map((s) => s.held));
  const overAt = segments.find((s) => s.over)?.t0 ?? null;
  const yMax = Math.max(1, peak, max ?? 0);
  const maxText = max !== null ? `Limit ${max}${rule ? ` (${rule})` : ''}` : null;
  const parts = [`Pieces held: starts with ${walk.start}, at most ${peak}`];
  if (max !== null) parts.push(`limit ${max}${rule ? ` (${rule})` : ''}`);
  if (overAt !== null) parts.push(`above the limit at ${formatSeconds(overAt)}`);
  return { segments, max, rule, yMax, totalS: end, peak, overAt, maxText, summary: `${parts.join('; ')}.` };
}

/** The held count at `timeS` (the count after every change at that time). */
export function heldAt(line: HeldLine, timeS: number): number {
  let held = line.segments[0]?.held ?? 0;
  for (const s of line.segments) if (s.t0 <= timeS + 1e-9) held = s.held;
  return held;
}

// ------------------------------------------------------------------------------------------------ the chip

/** What the chip shows: an estimate, or a plain empty state (never a zero score). */
export type EstimateState = 'noPack' | 'noScoring' | 'ready';

export interface EstimatePartRow {
  id: string;
  label: string;
  /** 'yes' and 'no' for LEAVE and PARK, 'count' for scored pieces, 'unknown' when it cannot be estimated. */
  status: 'yes' | 'no' | 'count' | 'unknown';
  /** "Yes, 3 points", "No", "1, 20 points", or the reason it is not estimated. */
  text: string;
  points: number;
}

export interface EstimateView {
  state: EstimateState;
  /** The chip's words: "Estimated AUTO: LEAVE 3 + PARK 5 = 8", or "No AUTO estimate". */
  chipText: string;
  /** The empty state's explanation (popover), when there is no estimate. */
  emptyText: string | null;
  estimate: AutoEstimate | null;
  parts: EstimatePartRow[];
  /** Every assumption, in words. */
  assumptions: string[];
  /** The params the estimate reads (editable in the popover). */
  params: EstimateParam[];
  /** The held-count line, or null. */
  held: HeldLine | null;
}

export const NO_ESTIMATE = 'No AUTO estimate';
export const NO_PACK_TEXT = 'No season rules are chosen. Pick a season in Settings > Project > Season rules to estimate AUTO points.';
export const NO_SCORING_TEXT =
  'Nothing in this auto can be scored yet. Set what each named command takes in, puts out, and scores in Project settings > Controller and commands.';
export const NOT_ESTIMATED_TEXT = 'Nothing in this auto can be estimated yet. Each part below says what it needs.';

function partRow(p: AutoEstimate['parts'][number]): EstimatePartRow {
  const base = { id: p.id, label: p.label, points: p.points };
  if (p.kind === 'pose') {
    if (p.met === null) return { ...base, status: 'unknown', text: p.reason ?? 'Not estimated' };
    return { ...base, status: p.met ? 'yes' : 'no', text: p.met ? `Yes, ${plural(p.points, 'point')}` : 'No' };
  }
  if (p.count === null) return { ...base, status: 'unknown', text: p.reason ?? 'Not estimated' };
  return { ...base, status: 'count', text: `${p.count}, ${plural(p.points, 'point')}` };
}

/** The assumptions the popover lists: score.ts's, plus the ones about the shot log as a whole. */
function assumptionTexts(e: AutoEstimate, shots: readonly StatShot[]): string[] {
  const out = e.assumptions.map((a) => a.text);
  if (e.assumptions.some((a) => /^rate:[^:]+:overall:/.test(a.id)))
    out.push('A launch with no known distance uses the overall make rate of the shot log');
  const rated = shots.filter((s) => !!s.result).length;
  if (e.assumptions.some((a) => /^rate:[^:]+:assumed$/.test(a.id)) && rated < MIN_RATE_SHOTS)
    out.push(rated ? `The shot log has ${plural(rated, 'rated shot')}, fewer than the ${MIN_RATE_SHOTS} a make rate needs` : 'The shot log has no rated shots yet');
  return out;
}

/** The chip, its popover, and the held line for the open auto. */
export function estimateView(src: EstimateSource): EstimateView | null {
  const g = gatherInputs(src);
  if (!g) return null;
  const e = src.pack ? autoEstimate(g.estimate) : null;
  // the estimate's own walk when there is one (no pack: the walk with no limit)
  const held = heldLine(e?.held ?? heldWalk(src.pack, src.project, g.estimate.timeline), g.estimate.timeline.totalS);
  if (!e) return { state: 'noPack', chipText: NO_ESTIMATE, emptyText: NO_PACK_TEXT, estimate: null, parts: [], assumptions: [], params: [], held };
  const parts = e.parts.map(partRow);
  const assumptions = assumptionTexts(e, g.shots);
  const scorable = e.parts.some((p) => p.met !== null || p.count !== null);
  if (!scorable)
    return { state: 'noScoring', chipText: NO_ESTIMATE, emptyText: parts.length ? NOT_ESTIMATED_TEXT : NO_SCORING_TEXT, estimate: e, parts, assumptions, params: e.params, held };
  return { state: 'ready', chipText: estimateText(e), emptyText: null, estimate: e, parts, assumptions, params: e.params, held };
}

// ------------------------------------------------------------------------------------------------ Rules rows

/** One row of the Issues panel's "Rules" group (the panel's IssueRow shape). */
export interface RulesIssueRow {
  id: string;
  level: 'warning';
  group: 'rules';
  message: string;
  where?: string;
  focus: { timeS?: number; alliance?: AllianceColor | null; select?: Selection };
}

/** autoRuleRows' rows as Issues panel rows (same words and focus targets). */
export function rulesIssueRows(rows: readonly RuleRow[]): RulesIssueRow[] {
  return rows.map((r) => {
    const out: RulesIssueRow = { id: r.id, level: r.level, group: 'rules', message: r.message, focus: { ...r.focus } };
    if (r.where) out.where = r.where;
    return out;
  });
}

/** The Rules rows of the open auto (empty when no auto is open). */
export function autoRulesRows(src: EstimateSource): RulesIssueRow[] {
  const g = gatherInputs(src);
  return g ? rulesIssueRows(autoRuleRows(g.rules)) : [];
}

// ------------------------------------------------------------------------------------------------ hook

/** React hook: `estimateView` of the source, recomputed only when one of its values changes. */
export function useAutoEstimate(src: EstimateSource): EstimateView | null {
  const { pack, project, auto, timelineFor, alliance, params, shotLog } = src;
  return useMemo(
    () => estimateView({ pack, project, auto, timelineFor, alliance, params, shotLog }),
    [pack, project, auto, timelineFor, alliance, params, shotLog],
  );
}
