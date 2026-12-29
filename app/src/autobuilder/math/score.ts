// The Auto Builder's AUTO estimate and its Rules rows.  Pure and
// test-importable: type-only imports from @shared and the store, runtime imports with the .ts suffix.  The UI (the
// estimate chip, the held-count line, and the "Rules" group of the Issues panel) gets them through
// ../useAutoEstimate.ts.
//
// Every game value comes from the season pack: the preload, the possession limit, the points, the params, the rule ids,
// and the zones (through the pack's field preset and `resolveZone`).  Nothing here says "legal": rows say "risk of".
//
// Implementation choices:
//  - Named commands run where the timeline puts them, plus the named commands of the event markers of each driven path
//    (from the marker's time, scheduled like an auto; a marker with no command runs the named command of its name).  A command's pieces apply at its end (t1): `in` first ("fill" =
//    up to the possession limit), then `out` (never more than it holds).  A command that scores but sets no `out` puts
//    out every piece it holds, and the estimate lists that as an assumption.
//  - The held count starts at `robot.preload` when set, else at the pack's preload, else 0.
//  - LEAVE and PARK use the pack's `leave` and `park` achievements and the `perimeter` and own `loading` zones of the
//    pack's field preset (no preset in the pack: no zones, so no zone checks),
//    judged from the footprint (bumpers included) at min(auto length, AUTO): LEAVE when it stays more than 0.25 in from
//    the perimeter's edges, PARK when it overlaps the own loading zone (touching counts).
//  - Pieces put out by a command that scores a counter achievement are scored when they are put out by the end of AUTO;
//    later ones are left out and listed.  Make rates come from `makeRates`: the distance bin at that pose when the UI
//    gives a target point and the bin has at least 10 shots, the overall rate when there is no distance and at least 10
//    shots, else an assumed 100%.
//  - A value model factor `{per: param}` is a threshold count (a tip): the first unit needs the first-unit param (the
//    one the Practice page's tip assist reads, practice/match.ts `assistParams`), each later unit needs the threshold
//    param, both used as measured.  An unset first-unit param falls back to the threshold and is listed; an unset
//    threshold leaves the achievement out of the total.  A number factor (or `{param}`) gives that many units per made
//    piece.
import type {
  AllianceColor, KAuto, KKeepOutShape, KNamedCommandInfo, KNamedCommandScores, KPoint, KProject,
} from '@shared/protocol';
import type { Achievement, Rule, RuleCheck, SeasonPack, SeasonParam } from '@shared/season';
import { own } from '../../lib/own.ts';
import type { NodePath } from '../commandTree';
import type { Selection } from '../store';
import type { AutoTimeline } from './timeline';
import { findAchievement, findParam, seasonTiming } from '../../../shared/season.ts';
import { makeRates, type ShotRates, type StatShot } from '../../practice/shotStats.ts';
import { assistParams } from '../../practice/match.ts';
import { resolveZone } from '../../field/presets/index.ts';
import { collisionTimes, footprintPedro, pointInPolygon, polyPolyDist, segSegDist, shapePolygon } from './collision.ts';
import { buildTimeline, namedSeconds, poseAtTime } from './timeline.ts';
import { timeAtT } from './trajectory.ts';
import { formatSeconds } from '../panels/logic.ts';
import { plural } from '../../lib/text.ts';
import { envelopeBoxFor, envelopeCheck } from '../../practice/legality.ts';
import { robotEnvelope } from '../modelParse.ts';

/** Shots a make rate needs before the estimate uses it (fewer: an assumed 100%). */
export const MIN_RATE_SHOTS = 10;
/** LEAVE: the footprint must stay farther than this from the perimeter's edges (in). Also the wall touch at the start. */
export const LEAVE_EPS_IN = 0.25;
/** G402: how far the footprint must reach into the opponent's half before it counts as crossing (in). */
export const CROSS_EPS_IN = 0.25;
/** Touching a zone's edge counts as in (in). */
const EDGE_EPS_IN = 1e-6;

// ------------------------------------------------------------------------------------------------ small helpers

/** "30 s" (whole seconds stay whole; same text as lib/season's secondsLabel, kept here so this file stays pure). */
function secondsLabel(s: number): string {
  return `${Number.isInteger(s) ? s : s.toFixed(1)} s`;
}

const hasOwn = (o: object | undefined, k: string): boolean => !!o && Object.prototype.hasOwnProperty.call(o, k);

/** A project's named-command info (own keys only, so a name such as "__proto__" never reads the prototype). */
function namedInfo(project: KProject, name: string): KNamedCommandInfo | null {
  const all = project.namedCommands;
  return own(all, name) ?? null;
}

/** The pack's rules with a check of `kind`, in pack order. */
function rulesWith(pack: SeasonPack | null, kind: RuleCheck['kind']): { rule: Rule; check: RuleCheck }[] {
  const out: { rule: Rule; check: RuleCheck }[] = [];
  for (const rule of pack?.rules ?? []) {
    const checks = rule.check === undefined ? [] : Array.isArray(rule.check) ? rule.check : [rule.check];
    for (const check of checks) if (check.kind === kind) out.push({ rule, check });
  }
  return out;
}

/** The possession limit (the first `possession` check), or null. */
export function possessionLimit(pack: SeasonPack | null): { max: number; rule: string } | null {
  const hit = rulesWith(pack, 'possession')[0];
  return hit && hit.check.kind === 'possession' ? { max: hit.check.max, rule: hit.rule.id } : null;
}

/** The label of a pack element id ("POLLEN"), or the id itself. */
function elementLabel(pack: SeasonPack | null, id: string | undefined): string {
  if (!id) return '';
  return pack?.elements.find((e) => e.id === id)?.label ?? id;
}

/** "2 POLLEN" or "2 pieces" when the element is not known. */
function piecesText(n: number, pack: SeasonPack | null, element: string | undefined): string {
  return element ? `${n} ${elementLabel(pack, element)}` : plural(n, 'piece');
}

/** "Step 2.1" for an auto node; "Marker “Grab”" for a marker command. */
function stepText(node: NodePath, marker?: string): string {
  if (marker) return `Marker “${marker}”`;
  return node.length ? `Step ${node.map((n) => n + 1).join('.')}` : 'Auto';
}

const allianceWord = (a: AllianceColor) => (a === 'red' ? 'Red' : 'Blue');

/** A zone shape as a polygon (a circle becomes a 32-sided polygon). */
function zonePolygon(shape: KKeepOutShape): KPoint[] {
  const poly = shapePolygon(shape);
  if (poly) return poly;
  if (shape.type !== 'circle') return [];
  const out: KPoint[] = [];
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * 2 * Math.PI;
    out.push({ x: shape.cx + shape.r * Math.cos(a), y: shape.cy + shape.r * Math.sin(a) });
  }
  return out;
}

interface ZonePoly {
  name: string;
  poly: KPoint[];
}

/**
 * A season zone as a Pedro polygon, from the pack's field preset (zones resolve from the pack); null when the pack
 * names no preset or the preset has no such zone. The project is only read for its frame elsewhere.
 */
function zoneFor(pack: SeasonPack | null, id: string, alliance: AllianceColor): ZonePoly | null {
  const preset = pack?.fieldPreset;
  if (!preset) return null;
  const z = resolveZone(preset, id, alliance, 'pedro');
  if (!z) return null;
  const poly = zonePolygon(z.shape);
  return poly.length >= 3 ? { name: z.name, poly } : null;
}

/** Smallest distance between the edges of two polygons (0 when they cross or touch). */
function edgeDist(A: readonly KPoint[], B: readonly KPoint[]): number {
  let best = Infinity;
  for (let i = 0; i < A.length; i++) {
    const a = A[i];
    const b = A[(i + 1) % A.length];
    for (let j = 0; j < B.length; j++) best = Math.min(best, segSegDist(a, b, B[j], B[(j + 1) % B.length]));
  }
  return best;
}

/** Distance from a point to a polygon's edges (inside or out). */
function boundaryDist(p: KPoint, P: readonly KPoint[]): number {
  return edgeDist([p, p], P);
}

/** True when the footprint stays inside `P` and farther than `eps` from its edges. */
function insideClear(F: readonly KPoint[], P: readonly KPoint[], eps: number): boolean {
  return F.every((p) => pointInPolygon(p, [...P])) && edgeDist(F, P) > eps;
}

/** True when every footprint corner is in `P` or within `eps` of it. */
function insideOrOn(F: readonly KPoint[], P: readonly KPoint[], eps: number): boolean {
  return F.every((p) => pointInPolygon(p, [...P]) || boundaryDist(p, P) <= eps);
}

/** True when the footprint overlaps `P` (touching counts). */
function overlaps(F: readonly KPoint[], P: readonly KPoint[]): boolean {
  return polyPolyDist([...F], [...P]) <= EDGE_EPS_IN;
}

/** True when the footprint reaches more than `eps` into `P` (a corner of one deep inside the other). */
function reachesInto(F: readonly KPoint[], P: readonly KPoint[], eps: number): boolean {
  const deep = (p: KPoint, Q: readonly KPoint[]) => pointInPolygon(p, [...Q]) && boundaryDist(p, Q) > eps;
  return F.some((p) => deep(p, P)) || P.some((p) => deep(p, F));
}

function footprintAt(project: KProject, pose: { x: number; y: number; rotationDeg: number }): KPoint[] {
  return footprintPedro(project.robot, project.frame, project.fieldSizeIn, pose.x, pose.y, pose.rotationDeg);
}

// ------------------------------------------------------------------------------------------------ named-command runs

/** One run of a named command: where the timeline (or a path's event marker) puts it. */
export interface NamedRun {
  name: string;
  /** When its pieces apply: the command's end (s from the start of the auto). */
  timeS: number;
  /** The auto command node (for a marker command, the path step that runs the marker). */
  node: NodePath;
  /** The event marker's name when the run comes from a path's marker. */
  marker?: string;
}

/**
 * Every named-command run of an auto timeline in time order: the auto's own named steps and the named commands of the
 * event markers of each driven path (a marker past the end of a cut drive is skipped).
 */
export function namedRuns(tl: AutoTimeline, project: KProject): NamedRun[] {
  const runs: NamedRun[] = [];
  for (const it of tl.items) if (it.type === 'named' && it.label) runs.push({ name: it.label, timeS: it.t1, node: it.node });
  for (const d of tl.drives) {
    for (const m of d.traj.path.eventMarkers) {
      const at = d.t0 + timeAtT(d.traj, m.t);
      if (at > d.t1 + 1e-9) continue;
      if (!m.command) {
        // no command: the marker runs the named command of the same name, which (like any named step) ends its preview
        // seconds after it starts
        if (m.name) runs.push({ name: m.name, timeS: at + namedSeconds(project, m.name), node: d.node, marker: m.name });
        continue;
      }
      const sub = buildTimeline({ version: 1, name: m.name, startingPose: null, command: m.command }, () => null, project);
      for (const it of sub.items) {
        if (it.type === 'named' && it.label) runs.push({ name: it.label, timeS: at + it.t1, node: d.node, marker: m.name });
      }
    }
  }
  return runs.map((r, i) => ({ r, i })).sort((a, b) => a.r.timeS - b.r.timeS || a.i - b.i).map((x) => x.r);
}

// ------------------------------------------------------------------------------------------------ held count

export interface PieceEvent extends NamedRun {
  /** Pieces taken in ("fill" resolved against the possession limit). */
  inCount: number;
  /** Pieces put out (never more than held). */
  outCount: number;
  fill: boolean;
  /** Held right after `in` (the count the possession check reads). */
  heldPeak: number;
  /** Held after the command. */
  held: number;
  /** The command's `pieces.element`, when set. */
  element?: string;
  scores?: KNamedCommandScores;
  /** True when it ends after the AUTO period. */
  pastAuto: boolean;
}

export interface HeldStep {
  timeS: number;
  held: number;
}

export interface HeldWalk {
  start: number;
  /** Where the start count came from: the project's robot.preload, the pack's preload, or neither (0). */
  startSource: 'robot' | 'pack' | 'none';
  /** The pack's preload count, when it has one. */
  packPreload: number | null;
  /** The pack's preload element, when it has one. */
  preloadElement?: string;
  /** The possession limit and its rule, when the pack has one. */
  limit: { max: number; rule: string } | null;
  /** The step line: the start at 0 s, then one step per change of the held count. */
  steps: HeldStep[];
  /** Every named-command run with pieces or scores, in time order. */
  events: PieceEvent[];
  /** The first time the held count goes above the limit: the start (event null) or a command. */
  over: { held: number; timeS: number; event: PieceEvent | null } | null;
  /** Assumptions and corrections the walk made (shown with the estimate). */
  notes: string[];
}

/** Walks the held count along an auto. */
export function heldWalk(pack: SeasonPack | null, project: KProject, tl: AutoTimeline): HeldWalk {
  const autoS = seasonTiming(pack).autoS;
  const limit = possessionLimit(pack);
  const pre = pack?.staging?.preload;
  const packPreload = pre && Number.isFinite(pre.count) ? pre.count : null;
  const robotPreload = project.robot.preload;
  const hasRobot = typeof robotPreload === 'number' && Number.isInteger(robotPreload) && robotPreload >= 0;
  const start = hasRobot ? robotPreload : packPreload ?? 0;
  const startSource: HeldWalk['startSource'] = hasRobot ? 'robot' : packPreload !== null ? 'pack' : 'none';
  const notes: string[] = [];
  const noted = new Set<string>();
  const note = (key: string, text: string) => {
    if (noted.has(key)) return;
    noted.add(key);
    notes.push(text);
  };

  let held = start;
  const steps: HeldStep[] = [{ timeS: 0, held }];
  const events: PieceEvent[] = [];
  let over: HeldWalk['over'] = limit && start > limit.max ? { held: start, timeS: 0, event: null } : null;

  for (const run of namedRuns(tl, project)) {
    const info = namedInfo(project, run.name);
    if (!info || (!info.pieces && !info.scores)) continue;
    const p = info.pieces ?? {};
    const fill = p.in === 'fill';
    let inCount = 0;
    if (fill) {
      if (limit) inCount = Math.max(0, limit.max - held);
      else note(`fill:${run.name}`, `“${run.name}” fills up, but the season sets no possession limit, so it adds no pieces`);
    } else if (typeof p.in === 'number') inCount = p.in;
    const heldPeak = held + inCount;
    let outCount = 0;
    if (typeof p.out === 'number') {
      outCount = Math.min(p.out, heldPeak);
      if (p.out > heldPeak) note(`short:${run.name}`, `“${run.name}” puts out ${plural(p.out, 'piece')} but holds ${heldPeak} there, so it counts ${heldPeak}`);
    } else if (info.scores) {
      outCount = heldPeak;
      note(`all:${run.name}`, `“${run.name}” scores but sets no pieces out, so it counts as putting out every piece it holds`);
    }
    const ev: PieceEvent = { ...run, inCount, outCount, fill, heldPeak, held: heldPeak - outCount, pastAuto: run.timeS > autoS + 1e-9 };
    if (p.element) ev.element = p.element;
    if (info.scores) ev.scores = info.scores;
    events.push(ev);
    if (!over && limit && heldPeak > limit.max) over = { held: heldPeak, timeS: run.timeS, event: ev };
    if (ev.held !== held || heldPeak !== held) {
      if (heldPeak !== held) steps.push({ timeS: run.timeS, held: heldPeak });
      if (ev.held !== heldPeak) steps.push({ timeS: run.timeS, held: ev.held });
    }
    held = ev.held;
  }
  const walk: HeldWalk = { start, startSource, packPreload, limit, steps, events, over, notes };
  if (pre?.element) walk.preloadElement = pre.element;
  return walk;
}

// ------------------------------------------------------------------------------------------------ make rates

export interface LaunchRate {
  /** Share of launched pieces that score (0 to 1). */
  rate: number;
  source: 'bin' | 'overall' | 'assumed';
  /** The distance from the target (in), when known. */
  distanceIn: number | null;
  /** The bin label ("36–42 in"), for a bin rate or an assumed one with a distance. */
  binLabel?: string;
  /** Shots behind the rate (0 when assumed with no shots). */
  shots: number;
  hits: number;
}

/**
 * The make rate for a launch at `distanceIn`: the distance bin's rate when it has at least
 * MIN_RATE_SHOTS shots; with no distance, the overall rate when it has that many; else an assumed 100%.
 */
export function launchRate(rates: ShotRates | null, distanceIn: number | null): LaunchRate {
  if (rates && distanceIn !== null && Number.isFinite(distanceIn)) {
    const bin = rates.byDistance.find((b) => distanceIn >= b.fromIn - 1e-9 && distanceIn < b.toIn - 1e-9);
    if (bin && bin.n >= MIN_RATE_SHOTS && bin.rate !== null)
      return { rate: bin.rate, source: 'bin', distanceIn, binLabel: bin.label, shots: bin.n, hits: bin.hits };
    const out: LaunchRate = { rate: 1, source: 'assumed', distanceIn, shots: bin?.n ?? 0, hits: bin?.hits ?? 0 };
    if (bin) out.binLabel = bin.label;
    return out;
  }
  const o = rates?.overall;
  if (o && o.n >= MIN_RATE_SHOTS && o.rate !== null) return { rate: o.rate, source: 'overall', distanceIn: null, shots: o.n, hits: o.hits };
  return { rate: 1, source: 'assumed', distanceIn: null, shots: o?.n ?? 0, hits: o?.hits ?? 0 };
}

/** Units of a threshold achievement from made pieces: the first needs `first`, each later one `every`. */
export function thresholdUnits(made: number, first: number, every: number): number {
  if (!(first > 0) || !(every > 0) || made + 1e-9 < first) return 0;
  return 1 + Math.floor((made - first) / every + 1e-9);
}

// ------------------------------------------------------------------------------------------------ estimate

export interface EstimateParam {
  id: string;
  label: string;
  unit: string;
  element?: string;
  /** The value used, or null when it is not set. */
  value: number | null;
  /** 'set' (the team's value), 'default' (the pack's default), or 'unset'. */
  source: 'set' | 'default' | 'unset';
}

export interface EstimatePart {
  /** The achievement id. */
  id: string;
  label: string;
  /** 'pose' (LEAVE and PARK, judged from the footprint) or 'pieces' (scored by launched pieces). */
  kind: 'pose' | 'pieces';
  /** pose: met or not; pieces: units counted (0 when none); null when it cannot be estimated. */
  met: boolean | null;
  count: number | null;
  points: number;
  /** Why it is not estimated, when `met` or `count` is null. */
  reason?: string;
}

export interface Assumption {
  id: string;
  text: string;
}

export interface AutoEstimate {
  /** The AUTO period (s) from the pack. */
  autoS: number;
  /** The time LEAVE and PARK are judged at: min(auto length, AUTO). */
  evalS: number;
  /** True when the auto runs past the AUTO period. */
  pastAuto: boolean;
  /** Pieces put out after AUTO (left out of the total). */
  excludedPieces: number;
  parts: EstimatePart[];
  total: number;
  held: HeldWalk;
  /** Every assumption the estimate made, for the chip's popover. */
  assumptions: Assumption[];
  /** The params the estimate read (editable in the popover). */
  params: EstimateParam[];
}

export interface AutoEstimateInput {
  pack: SeasonPack | null;
  project: KProject;
  /** The timeline built for `alliance` (poses already flipped). */
  timeline: AutoTimeline;
  alliance: AllianceColor;
  /** The team's season params (lib/season getSeasonParams); a missing key reads the pack's default. */
  params?: Readonly<Record<string, number | null>>;
  /** The shot log (for `makeRates`). */
  shots?: readonly StatShot[];
  /** Distance bin width (in) for the make rates (makeRates' default when absent). */
  binIn?: number;
  /** A scoring target's point in the project frame (for the distance bin), or null when it is not known. */
  targetPoint?: (target: string | null, alliance: AllianceColor) => KPoint | null;
}

function paramValue(p: SeasonParam, params: Readonly<Record<string, number | null>> | undefined): EstimateParam {
  const out: EstimateParam = { id: p.id, label: p.label, unit: p.unit, value: null, source: 'unset' };
  if (p.element) out.element = p.element;
  const set = params && hasOwn(params, p.id) ? params[p.id] : undefined;
  if (typeof set === 'number' && Number.isFinite(set)) {
    out.value = set;
    // getSeasonParams merges the pack defaults in, so a value equal to the default reads as the default
    out.source = set === p.default ? 'default' : 'set';
  } else if (set === undefined && typeof p.default === 'number' && Number.isFinite(p.default)) {
    out.value = p.default;
    out.source = 'default';
  }
  return out;
}

/**
 * The first-unit count of a threshold achievement: the same param the Practice page's tip assist reads (practice/match.ts
 * `assistParams`), so the estimate and the assist never disagree on which count is the first tip's.
 */
function firstUnitParam(pack: SeasonPack, achievement: string, threshold: SeasonParam): SeasonParam | null {
  const { first, after } = assistParams(pack, achievement);
  return after && after.id === threshold.id ? first : null;
}

function pctText(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

/**
 * LEAVE and AUTO PARK judged from one robot pose: the pack's `leave` and `park`
 * achievements, from the footprint (bumpers included) against the `perimeter` and own `loading` zones of the pack's
 * field preset.  `pose` is in the project's frame and inches (as `poseAtTime` gives it); null when it is not known.  The
 * one judge: `autoEstimate` (the planned pose at min(auto length, AUTO)) and the Practice page's Sim match
 * (practice/simMatch.ts, the simulator's pose at the end of AUTO) both call it.  Leave first, then park, each only when
 * the pack has it.
 */
export function poseAchievementParts(
  pack: SeasonPack,
  project: KProject,
  pose: { x: number; y: number; rotationDeg: number } | null,
  alliance: AllianceColor,
): EstimatePart[] {
  const parts: EstimatePart[] = [];
  const foot = pose ? footprintAt(project, pose) : null;
  const leave = findAchievement(pack, 'leave');
  const park = findAchievement(pack, 'park');
  const posePart = (a: Achievement, zone: ZonePoly | null, zoneWord: string, judge: (F: KPoint[], Z: KPoint[]) => boolean) => {
    const pts = a.points?.auto ?? 0;
    if (!foot) return { id: a.id, label: a.label, kind: 'pose' as const, met: null, count: null, points: 0, reason: 'The auto has no start pose or path, so the robot pose is not known' };
    if (!zone) return { id: a.id, label: a.label, kind: 'pose' as const, met: null, count: null, points: 0, reason: `The field has no ${zoneWord} zone` };
    const met = judge(foot, zone.poly);
    return { id: a.id, label: a.label, kind: 'pose' as const, met, count: met ? 1 : 0, points: met ? pts : 0 };
  };
  if (leave) parts.push(posePart(leave, zoneFor(pack, 'perimeter', alliance), 'perimeter', (F, Z) => insideClear(F, Z, LEAVE_EPS_IN)));
  if (park) parts.push(posePart(park, zoneFor(pack, 'loading.own', alliance), 'loading', overlaps));
  return parts;
}

/** The AUTO estimate of one auto for one alliance. Null without a season pack. */
export function autoEstimate(input: AutoEstimateInput): AutoEstimate | null {
  const { pack, project, timeline: tl, alliance } = input;
  if (!pack) return null;
  const autoS = seasonTiming(pack).autoS;
  const evalS = Math.min(tl.totalS, autoS);
  const pastAuto = tl.totalS > autoS + 1e-9;
  const held = heldWalk(pack, project, tl);
  const parts: EstimatePart[] = [];
  const assumptions: Assumption[] = [];
  const params: EstimateParam[] = [];
  const addParam = (p: EstimateParam) => {
    if (!params.some((x) => x.id === p.id)) params.push(p);
  };

  // ---- LEAVE and PARK from the footprint at evalS
  const pose = poseAtTime(tl, evalS);
  const poseParts = poseAchievementParts(pack, project, pose, alliance);
  parts.push(...poseParts);
  const poseLabels = poseParts.map((p) => p.label);
  if (poseLabels.length)
    assumptions.push({ id: 'pose', text: `${poseLabels.join(' and ')} judged from the robot outline, bumpers included, at ${formatSeconds(evalS)}` });

  // ---- pieces scored by counter achievements
  const rates = input.shots && input.shots.length ? makeRates(input.shots, { pack, binIn: input.binIn }) : null;
  const byAch = new Map<string, { a: Achievement; made: number; assumed: number; measured: LaunchRate[] }>();
  let excludedPieces = 0;
  const skipped = new Set<string>();
  for (const ev of held.events) {
    if (!ev.scores || ev.outCount <= 0) continue;
    if (ev.pastAuto) {
      excludedPieces += ev.outCount;
      continue;
    }
    const id = ev.scores.achievement;
    const a = findAchievement(pack, id);
    if (!a || a.input !== 'counter') {
      if (!skipped.has(id)) {
        skipped.add(id);
        assumptions.push({
          id: `skip:${id}`,
          text: a ? `${a.label} is not counted per piece, so “${ev.name}” adds no points for it` : `“${ev.name}” scores “${id}”, which the season does not have`,
        });
      }
      continue;
    }
    const at = input.targetPoint ? poseAtTime(tl, ev.timeS) : null;
    const target = at && input.targetPoint ? input.targetPoint(ev.scores.target ?? null, alliance) : null;
    const distanceIn = target && at ? Math.hypot(target.x - at.x, target.y - at.y) : null;
    const r = launchRate(rates, distanceIn);
    let entry = byAch.get(id);
    if (!entry) byAch.set(id, (entry = { a, made: 0, assumed: 0, measured: [] }));
    entry.made += ev.outCount * r.rate;
    if (r.source === 'assumed') entry.assumed += ev.outCount;
    else entry.measured.push(r);
  }

  for (const { a, made, assumed, measured } of byAch.values()) {
    const pts = a.points?.auto ?? 0;
    const whole = Math.floor(made + 1e-9);
    const vm = pack.valueModels.flatMap((m) => m.perPiece).find((p) => p.achievement === a.id);
    const f = vm?.factor;
    const part: EstimatePart = { id: a.id, label: a.label, kind: 'pieces', met: null, count: null, points: 0 };
    if (assumed)
      assumptions.push({ id: `rate:${a.id}:assumed`, text: `${plural(assumed, 'piece')} for ${a.label} at an assumed ${pctText(1)} make rate (fewer than ${MIN_RATE_SHOTS} logged shots)` });
    for (const r of measured) {
      const where = r.source === 'bin' ? `at ${r.binLabel}` : 'overall';
      const id = `rate:${a.id}:${r.source}:${r.binLabel ?? ''}`;
      if (!assumptions.some((x) => x.id === id))
        assumptions.push({ id, text: `${a.label} make rate ${pctText(r.rate)} ${where} (${r.hits} of ${r.shots} logged shots)` });
    }
    if (f && typeof f === 'object' && 'per' in f) {
      const thr = findParam(pack, f.per);
      if (!thr) {
        part.reason = `The season's value model names a missing param “${f.per}”`;
        parts.push(part);
        continue;
      }
      const t = paramValue(thr, input.params);
      addParam(t);
      const firstP = firstUnitParam(pack, a.id, thr);
      const fv = firstP ? paramValue(firstP, input.params) : null;
      if (fv) addParam(fv);
      const el = (p: EstimateParam) => (p.element ? ` ${elementLabel(pack, p.element)}` : '');
      if (t.value === null || !(t.value > 0)) {
        part.reason = `Set your counts (“${thr.label}”) to estimate ${a.label}`;
        parts.push(part);
        continue;
      }
      let first = t.value;
      if (fv && fv.value !== null && fv.value > 0) {
        first = fv.value;
        assumptions.push({ id: `param:${fv.id}`, text: `${fv.label}: ${fv.value}${el(fv)}, measured` });
      } else if (fv) assumptions.push({ id: `param:${fv.id}`, text: `${fv.label} is not set, so it uses ${t.value}; the first ${a.label} may need fewer` });
      assumptions.push({ id: `param:${t.id}`, text: `${thr.label}: ${t.value}${el(t)}, measured` });
      const units = thresholdUnits(whole, first, t.value);
      part.count = units;
      part.points = units * pts;
    } else {
      let factor = 1;
      if (typeof f === 'number') factor = f;
      else if (f && typeof f === 'object' && 'param' in f) {
        const p = findParam(pack, f.param);
        const v = p ? paramValue(p, input.params) : null;
        if (v) addParam(v);
        if (!v || v.value === null) {
          part.reason = `Set “${p?.label ?? f.param}” to estimate ${a.label}`;
          parts.push(part);
          continue;
        }
        factor = v.value;
      }
      const units = Math.floor(whole * factor + 1e-9);
      part.count = units;
      part.points = units * pts;
    }
    parts.push(part);
  }

  for (const n of held.notes) assumptions.push({ id: `held:${n}`, text: n });
  if (pastAuto) {
    const tail = excludedPieces ? `; ${plural(excludedPieces, 'piece')} put out after it` : '';
    assumptions.push({ id: 'pastAuto', text: `The auto runs past the ${secondsLabel(autoS)} AUTO period, so points after it are left out${tail}` });
  }
  const total = parts.reduce((s, p) => s + p.points, 0);
  return { autoS, evalS, pastAuto, excludedPieces, parts, total, held, assumptions, params };
}

/** The chip text: "Estimated AUTO: LEAVE 3 + PARK 5 + 1 HIVE TIP 20 = 28" (parts that score points only). */
export function estimateText(e: AutoEstimate): string {
  const bits = e.parts.filter((p) => p.points > 0).map((p) => (p.kind === 'pieces' ? `${p.count} ${p.label} ${p.points}` : `${p.label} ${p.points}`));
  const sum = bits.length > 1 ? `${bits.join(' + ')} = ${e.total}` : (bits[0] ?? `${e.total}`);
  return `Estimated AUTO: ${sum}${e.pastAuto ? ' (time past AUTO left out)' : ''}`;
}

// ------------------------------------------------------------------------------------------------ Rules rows

/** What a Rules row checks. 'envelope' is the expansion box after the start. */
export type RuleRowKind = 'possession' | 'preload' | 'autoSide' | 'startPose' | 'startBox' | 'autoTime' | 'envelope';

/** One row of the Issues panel's "Rules" group (same focus targets as the panel's other rows). */
export interface RuleRow {
  id: string;
  kind: RuleRowKind;
  /** The pack rule id ("G407"), or null for the AUTO length row. */
  rule: string | null;
  level: 'warning';
  message: string;
  where?: string;
  focus: { timeS?: number; alliance?: AllianceColor | null; select?: Selection };
}

export interface AutoRulesInput {
  pack: SeasonPack | null;
  project: KProject;
  auto: KAuto;
  /** One timeline per alliance to check (the drawn alliance first; the other too when the project flips). */
  timelines: readonly { alliance: AllianceColor; timeline: AutoTimeline }[];
}

/** The first rule id with a check of `kind`, or a fallback. */
function ruleId(pack: SeasonPack | null, kind: RuleCheck['kind'], fallback?: string): string | null {
  return rulesWith(pack, kind)[0]?.rule.id ?? fallback ?? null;
}

/** One thing wrong with a start pose. */
export interface StartFlaw {
  kind: 'startHalf' | 'startWall' | 'startLoading';
  message: string;
  /** How far off it is (in). */
  offIn: number;
}

/**
 * The start pose rule for one alliance: own half, touching the wall, and not in the own loading zone.  The answer checks
 * one pose (project frame, already flipped for the alliance); null when the season has no such rule.  The path optimizer
 * asks for every start it tries, with a `tight` (in) that keeps it clear of the limits.
 */
export function startPoseCheck(pack: SeasonPack | null, project: KProject, alliance: AllianceColor): ((pose: { x: number; y: number; rotationDeg: number }, tight?: number) => StartFlaw[]) | null {
  const rule = ruleId(pack, 'startPose');
  if (!rule) return null;
  const own = zoneFor(pack, 'half.own', alliance);
  const wall = zoneFor(pack, 'perimeter', alliance);
  const loading = zoneFor(pack, 'loading.own', alliance);
  return (pose, tight = 0) => {
    const F = footprintAt(project, pose);
    const out: StartFlaw[] = [];
    if (own && !insideOrOn(F, own.poly, LEAVE_EPS_IN - tight))
      out.push({ kind: 'startHalf', message: `The start pose is not on your half (risk of ${rule})`, offIn: Math.max(...F.map((p) => (pointInPolygon(p, own.poly) ? 0 : boundaryDist(p, own.poly)))) });
    const gap = wall ? edgeDist(F, wall.poly) : 0;
    if (gap > LEAVE_EPS_IN - tight) out.push({ kind: 'startWall', message: `The start pose does not touch the field wall (risk of ${rule})`, offIn: gap - LEAVE_EPS_IN + tight });
    if (loading && polyPolyDist(F, loading.poly) <= EDGE_EPS_IN + tight)
      out.push({ kind: 'startLoading', message: `The start pose is in the ${loading.name} (risk of ${rule})`, offIn: Math.max(0, ...F.map((p) => (pointInPolygon(p, loading.poly) ? boundaryDist(p, loading.poly) : 0))) });
    return out;
  };
}

/**
 * The "Rules" rows of an auto: held count above the possession limit, a preload
 * other than the pack's, crossing into the opponent's half during AUTO, the start pose (own half, touching the wall,
 * not in the own loading zone), the robot larger than the start box, the robot's expansion check (one row per
 * practice/legality.ts envelopeCheck issue, ids "rules:envelope:<n>", fixed in Project settings > Extensions), and an
 * auto longer than AUTO. Warnings only. The one function the Rules group reads.
 */
export function autoRuleRows(input: AutoRulesInput): RuleRow[] {
  const { pack, project, auto } = input;
  const rows: RuleRow[] = [];
  const autoS = seasonTiming(pack).autoS;
  const drawn = input.timelines[0];
  const allianceOf = (a: AllianceColor) => (a === project.defaultAlliance ? null : a);

  if (pack && drawn) {
    // ---- possession
    const walk = heldWalk(pack, project, drawn.timeline);
    if (walk.over && walk.limit) {
      const { held, timeS, event } = walk.over;
      const what = event ? `Holds ${plural(held, 'piece')} after “${event.name}”` : `Starts with ${plural(held, 'piece')}`;
      rows.push({
        id: 'rules:possession',
        kind: 'possession',
        rule: walk.limit.rule,
        level: 'warning',
        message: `${what}, more than the ${walk.limit.max} allowed (risk of ${walk.limit.rule})`,
        where: event ? `${stepText(event.node, event.marker)} · ${formatSeconds(timeS)}` : 'Start',
        focus: event ? { timeS, select: { kind: 'command', node: event.node } } : { timeS: 0 },
      });
    }

    // ---- preload
    if (walk.startSource === 'robot' && walk.packPreload !== null && walk.start !== walk.packPreload) {
      const rule = ruleId(pack, 'preload', pack.staging?.preload.rule);
      const el = walk.preloadElement;
      rows.push({
        id: 'rules:preload',
        kind: 'preload',
        rule,
        level: 'warning',
        message: `The robot starts with ${piecesText(walk.start, pack, el)}, not the ${walk.packPreload} the season preloads${rule ? ` (risk of ${rule})` : ''}`,
        where: 'Start',
        focus: { timeS: 0 },
      });
    }

    // ---- crossing into the opponent's half during AUTO
    const sideRule = ruleId(pack, 'autoSide');
    if (sideRule) {
      for (const { alliance, timeline: tl } of input.timelines) {
        const half = zoneFor(pack, 'half.opponent', alliance);
        if (!half) continue;
        const end = Math.min(tl.totalS, autoS);
        let t0 = -1;
        let t1 = -1;
        for (const t of collisionTimes(end)) {
          const pose = poseAtTime(tl, t);
          if (!pose) break;
          const hit = reachesInto(footprintAt(project, pose), half.poly, CROSS_EPS_IN);
          if (hit) {
            if (t0 < 0) t0 = t;
            t1 = t;
          } else if (t0 >= 0) break;
        }
        if (t0 < 0) continue;
        const drive = tl.drives.find((d) => d.t0 <= t0 + 1e-9 && t0 <= d.t1 + 1e-9);
        const dur = t1 - t0;
        rows.push({
          id: `rules:autoSide:${alliance}`,
          kind: 'autoSide',
          rule: sideRule,
          level: 'warning',
          message: `Crossing to the opponent's side risks ${sideRule} (disrupting their AUTO)`,
          where: `${allianceWord(alliance)} alliance · ${formatSeconds(t0)}${dur > 0 ? ` for ${formatSeconds(dur)}` : ''}`,
          focus: drive ? { timeS: t0, alliance: allianceOf(alliance), select: { kind: 'command', node: drive.node } } : { timeS: t0, alliance: allianceOf(alliance) },
        });
      }
    }

    // ---- the start pose
    const poseRule = ruleId(pack, 'startPose');
    if (poseRule) {
      for (const { alliance, timeline: tl } of input.timelines) {
        const sp = tl.startPose;
        if (!sp) continue;
        const select: Selection | undefined = auto.startingPose
          ? { kind: 'startingPose' }
          : tl.drives.length
            ? { kind: 'command', node: tl.drives.reduce((a, d) => (d.t0 < a.t0 ? d : a)).node }
            : undefined;
        const focus: RuleRow['focus'] = select ? { timeS: 0, alliance: allianceOf(alliance), select } : { timeS: 0, alliance: allianceOf(alliance) };
        const where = `${allianceWord(alliance)} alliance · Start`;
        for (const f of startPoseCheck(pack, project, alliance)?.(sp) ?? [])
          rows.push({ id: `rules:${f.kind}:${alliance}`, kind: 'startPose', rule: poseRule, level: 'warning', message: f.message, where, focus });
      }
    }

    // ---- the start box
    const box = rulesWith(pack, 'startBox')[0];
    if (box && box.check.kind === 'startBox') {
      const r = project.robot;
      const dims = [r.lengthIn + 2 * r.bumperIn, r.widthIn + 2 * r.bumperIn];
      const robotSorted = [...dims].sort((a, b) => b - a);
      const boxSorted = [box.check.in[0], box.check.in[1]].sort((a, b) => b - a);
      if (robotSorted[0] > boxSorted[0] + 1e-9 || robotSorted[1] > boxSorted[1] + 1e-9) {
        const n = (v: number) => String(Number(v.toFixed(2)));
        rows.push({
          id: 'rules:startBox',
          kind: 'startBox',
          rule: box.rule.id,
          level: 'warning',
          message: `The robot is ${n(dims[0])} × ${n(dims[1])} in with bumpers, larger than the ${n(box.check.in[0])} × ${n(box.check.in[1])} in start box (risk of ${box.rule.id})`,
          where: 'Start',
          focus: { timeS: 0 },
        });
      }
    }
  }

  // ---- the envelope rows (R105 after the start).  practice/legality.ts envelopeCheck is
  // the one R105 function: one row per issue it lists (a side or the height over the box, a reach only a software stop
  // limits, a reach it cannot read), each fixed in Project settings > Extensions (the Issues panel opens it there from
  // the "rules:envelope" id, so the focus moves nothing on the field).  No envelope (status 'none') adds nothing; a
  // check that is not complete and names no issue gets its one line.  The pack sets the box (envelopeBoxFor).
  const env = envelopeCheck(robotEnvelope(project.robot), project.robot, project.robot.mechanisms, envelopeBoxFor(pack));
  if (env.box && env.status !== 'none') {
    const rule = env.box.rule;
    const issues = env.issues.length || env.status === 'inside' ? env.issues : [{ text: env.text }];
    issues.forEach((issue, i) =>
      rows.push({
        id: `rules:envelope:${i}`,
        kind: 'envelope',
        rule,
        level: 'warning',
        message: issue.text.replace(/\.$/, ''),
        where: 'Project settings · Extensions',
        focus: {},
      }),
    );
  }

  // ---- an auto longer than AUTO (the existing row, from the season's AUTO period)
  const tl = drawn?.timeline;
  if (tl && tl.totalS > autoS + 1e-9)
    rows.push({
      id: 'rules:autoTime',
      kind: 'autoTime',
      rule: null,
      level: 'warning',
      message: `The auto takes ${formatSeconds(tl.totalS)}, longer than the ${secondsLabel(autoS)} AUTO period`,
      focus: { timeS: autoS },
    });
  return rows;
}
