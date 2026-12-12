// Sim match (PRACTICE-MATCH-SPEC §4.12; item 10 plan S53, T15): the Practice page scores the simulator's autonomous and
// teleop from the simulator's own counts.  The run-time part is the Practice page (pages/PracticePage.tsx) and the match
// store's `source` field (practice/matchStore.ts); this file is the pure part.
//
//   Available    Only while the robot link says it is the simulator (`hello.robot.sim`) and competition mode is off.  A
//                real robot never runs a Sim match: its counts stay chips to confirm (practice/RobotEventChips.tsx).
//   Start        The practice clock's Follow the robot starts the match when the simulator's AUTONOMOUS OpMode starts;
//                a match started that way while Sim match is on is a sim match.  A manual Start runs a plain practice
//                match, so nothing is judged from the simulator's pose for it.
//   Live         The simulator's `scoreCount` rises apply by themselves with the source "simulator" (RobotEventChips).
//   End of AUTO  LEAVE and AUTO PARK from the simulator's pose when AUTO ends, through the one judge the Auto Builder
//                estimate uses (autobuilder/math/score.ts `poseAchievementParts`), set as switches with the source
//                "simulator" and frozen like a confirmed snapshot ("Change" unfreezes them).
//   Review       A gauge (a number topic with meta `achievement`, such as the CELL count) is never applied while the
//                match runs; its last value fills that achievement's at-rest count when the match ends.
//   Labels       "simulated, demo model (tip counts: F, then N)", with F and N from the simulator's tip topic.
//
// Pure and node-loadable (node --test): type-only imports from @shared, runtime imports with the .ts extension.  The
// AUTO length is the season pack's (its periods), never a number written here.
import type { AutoFrame, KProject, TopicInfo } from '@shared/protocol';
import type { AllianceId, PeriodKind, ScoringPeriod, SeasonPack } from '@shared/season';
import type { ClockEvent } from './clock.ts';
import type { MatchChange, MatchSheet } from './match.ts';
import { findAchievement } from '../../shared/season.ts';
import { assistParams, finalPeriod, listWords } from './match.ts';
import { discoverRobotCounts } from './robotEvents.ts';
import { poseAchievementParts, type EstimatePart } from '../autobuilder/math/score.ts';
import { convertPoint, convertRotation } from '../autobuilder/math/frames.ts';
import { defaultProject } from '../autobuilder/model.ts';

// ------------------------------------------------------------------------------------------------ the mode

/** Where a practice match's counts come from: 'manual' (you score it; the default) or 'sim' (Sim match). */
export type MatchSource = 'manual' | 'sim';

/** The robot link as a Sim match sees it. */
export interface SimLink {
  /** `hello.robot.sim`: the link is the Kinetic simulator. */
  sim: boolean;
  /** Competition mode (R704 and R904): nothing is read from the robot. */
  competition: boolean;
}

/** A Sim match can run: the link is the simulator and competition mode is off. */
export function simMatchAvailable(link: SimLink): boolean {
  return link.sim === true && !link.competition;
}

/** The source that applies now: a chosen Sim match only while it is available, so a real robot is never in Sim match. */
export function effectiveMatchSource(chosen: MatchSource, link: SimLink): MatchSource {
  return chosen === 'sim' && simMatchAvailable(link) ? 'sim' : 'manual';
}

// ------------------------------------------------------------------------------------------------ the start rule

/**
 * The start rule: a clock start is a sim match's start when Sim match applies and the robot (Follow the robot, on the
 * simulator's AUTONOMOUS OpMode START) started it.  A manual Start is a plain practice match.
 */
export function startsSimMatch(ev: Pick<ClockEvent, 'type'> & { source?: string | null }, chosen: MatchSource, link: SimLink): boolean {
  return ev.type === 'start' && ev.source === 'robot' && effectiveMatchSource(chosen, link) === 'sim';
}

/** A clock event that ends AUTO: the phase that follows the last AUTO period of the match's timing. */
export function endsAuto(ev: ClockEvent, periods: readonly { kind: PeriodKind }[]): boolean {
  if (ev.type !== 'phase' || ev.phase === 'auto' || ev.index <= 0) return false;
  return periods[ev.index - 1]?.kind === 'auto';
}

// ------------------------------------------------------------------------------------------------ the pose

/** A pose in a project's frame: inches and degrees (the shape `poseAtTime` gives). */
export interface FramePose {
  x: number;
  y: number;
  rotationDeg: number;
}

/**
 * A pose topic's value ([x, y, heading] in inches and radians, in `from`) in the project's frame, through the Auto
 * Builder's own frame functions (frames.ts `convertPoint` and `convertRotation`).  Null when the value is not a pose.
 */
export function poseInProjectFrame(value: unknown, from: AutoFrame, project: Pick<KProject, 'frame' | 'fieldSizeIn'>): FramePose | null {
  if (!Array.isArray(value) || value.length < 3) return null;
  const [x, y, h] = value as unknown[];
  if (typeof x !== 'number' || typeof y !== 'number' || typeof h !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(h)) return null;
  const p = convertPoint(from, project.frame, project.fieldSizeIn, x, y);
  return { x: p.x, y: p.y, rotationDeg: convertRotation(from, project.frame, (h * 180) / Math.PI) };
}

/** The robot outline to judge with: bumpers included in `w` and `l`, or the frame and bumpers apart. */
export interface JudgeRobot {
  /** Side to side, bumpers included (in). */
  w: number;
  /** Front to back, bumpers included (in). */
  l: number;
  /** The frame without bumpers (in), when known; `bumperIn` is then added on every side. */
  frameIn?: { w: number; l: number };
  bumperIn?: number;
  /** The pose point from the frame center (in; x forward, y left). */
  trackingOffset?: { xIn: number; yIn: number };
}

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/**
 * The project the judge reads: a new project (the Pedro frame) with this robot outline.  With no usable outline it keeps
 * the new project's robot (18 × 18 in, the FTC maximum) and says so (`robotKnown` false).
 */
export function judgeProject(robot: JudgeRobot | null, fieldSizeIn?: number | null): { project: KProject; robotKnown: boolean } {
  const project = defaultProject();
  if (positive(fieldSizeIn)) project.fieldSizeIn = fieldSizeIn;
  if (!robot || !positive(robot.w) || !positive(robot.l)) return { project, robotKnown: false };
  const frame = robot.frameIn && positive(robot.frameIn.w) && positive(robot.frameIn.l) ? robot.frameIn : null;
  const bumper = frame && typeof robot.bumperIn === 'number' && Number.isFinite(robot.bumperIn) && robot.bumperIn >= 0 ? robot.bumperIn : 0;
  project.robot = {
    ...project.robot,
    widthIn: frame ? frame.w : robot.w,
    lengthIn: frame ? frame.l : robot.l,
    bumperIn: bumper,
    trackingOffset: robot.trackingOffset ? { xIn: robot.trackingOffset.xIn, yIn: robot.trackingOffset.yIn } : { xIn: 0, yIn: 0 },
  };
  return { project, robotKnown: true };
}

// ------------------------------------------------------------------------------------------------ end of AUTO

/** LEAVE and AUTO PARK judged from the simulator's pose when AUTO ended, and the switch changes they make. */
export interface SimAutoSnapshot {
  /** The judge's parts (score.ts `poseAchievementParts`): met, not met, or not judged with a reason. */
  parts: EstimatePart[];
  /** One AUTO switch per judged part, for our robot (the first robot). */
  changes: MatchChange[];
  /** The robot outline was the new project's default (18 × 18 in), not the robot's. */
  defaultRobot: boolean;
}

/** Why nothing was judged when the simulator sent no pose (the judge's own reason speaks of an auto's planned path). */
const NO_SIM_POSE = 'The simulator sent no robot pose';

/**
 * The end-of-AUTO snapshot (§4.12): the one judge on the simulator's pose.  With no pose, each part keeps the judge's
 * result (not judged) and says the simulator sent none.
 */
export function autoEndSnapshot(pack: SeasonPack, project: KProject, pose: FramePose | null, alliance: AllianceId, robotKnown = true): SimAutoSnapshot {
  const judged = poseAchievementParts(pack, project, pose, alliance);
  const parts = pose ? judged : judged.map((p) => (p.met === null ? { ...p, reason: NO_SIM_POSE } : p));
  const changes: MatchChange[] = [];
  for (const p of parts) {
    if (p.met === null) continue;
    changes.push({ kind: 'toggle', achievement: p.id, period: 'auto', robot: 0, on: p.met });
  }
  return { parts, changes, defaultRobot: !robotKnown };
}

/** "From the simulator's pose at the end of AUTO: LEAVE yes, PARK no." (parts it could not judge say why). */
export function snapshotText(s: SimAutoSnapshot): string {
  if (!s.parts.length) return 'These rules have nothing to judge from the pose at the end of AUTO.';
  const why = (r: string | undefined) => {
    const t = (r ?? 'unknown').replace(/\.$/, '');
    return t.charAt(0).toLowerCase() + t.slice(1);
  };
  const bits = s.parts.map((p) => (p.met === null ? `${p.label} not judged (${why(p.reason)})` : `${p.label} ${p.met ? 'yes' : 'no'}`));
  const outline = s.defaultRobot ? ' The robot size is not known, so an 18 × 18 in outline was used.' : '';
  return `From the simulator's pose at the end of AUTO: ${listWords(bits)}.${outline}`;
}

/**
 * The labels of what the judge sets from the pose at the end of AUTO (LEAVE and AUTO PARK, each only when the pack has
 * it), read from the judge itself so no achievement id is written here.
 */
export function poseJudgedLabels(pack: SeasonPack): string[] {
  return poseAchievementParts(pack, defaultProject(), null, 'red').map((p) => p.label);
}

// ------------------------------------------------------------------------------------------------ the Review

/** One at-rest count the simulator's gauge fills when the match ends. */
export interface SimPrefill {
  achievement: string;
  label: string;
  period: ScoringPeriod;
  value: number;
}

/**
 * The Review prefill (§4.12): each gauge's last value (by achievement id) as that counter's at-rest count.  Empty while
 * the match has not ended, because a gauge is never applied live.  Achievements the pack does not have, or that are not
 * counts, are left out.
 */
export function reviewPrefill(pack: SeasonPack, gauges: Readonly<Record<string, number>>, clockStatus: 'ready' | 'running' | 'ended'): SimPrefill[] {
  if (clockStatus !== 'ended') return [];
  const out: SimPrefill[] = [];
  for (const id of Object.keys(gauges).sort()) {
    const v = gauges[id];
    const a = findAchievement(pack, id);
    if (!a || a.input !== 'counter' || typeof v !== 'number' || !Number.isFinite(v)) continue;
    out.push({ achievement: a.id, label: a.label, period: finalPeriod(a), value: Math.max(0, Math.round(v)) });
  }
  return out;
}

/** Each gauge's value now, by achievement id (two gauges for one achievement add up), from the robot's topics and values. */
export function gaugeValues(topics: Readonly<Record<string, TopicInfo>>, values: Readonly<Record<string, unknown>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of discoverRobotCounts(topics).counts) {
    const v = values[c.name];
    if (c.kind !== 'gauge' || !c.achievement || typeof v !== 'number' || !Number.isFinite(v)) continue;
    out[c.achievement] = (out[c.achievement] ?? 0) + v;
  }
  return out;
}

/** The achievements the robot's gauges count (sorted, each once): what the Review prefill can fill when the match ends. */
export function gaugeAchievements(topics: Readonly<Record<string, TopicInfo>>): string[] {
  const ids = new Set<string>();
  for (const c of discoverRobotCounts(topics).counts) if (c.kind === 'gauge' && c.achievement) ids.add(c.achievement);
  return [...ids].sort();
}

/** The "set" changes a prefill still makes on this sheet (a count that already equals it is left alone). */
export function prefillChanges(prefill: readonly SimPrefill[], sheet: MatchSheet): MatchChange[] {
  const out: MatchChange[] = [];
  for (const p of prefill) {
    const cur = sheet.values[p.achievement]?.[p.period];
    if (cur === p.value) continue;
    out.push({ kind: 'set', achievement: p.achievement, period: p.period, value: p.value });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ labels

/** The simulator's tip counts: the first tip's pieces and the pieces for each tip after it (null when not published). */
export interface SimTipCounts {
  /** The achievement the simulator's `scoreCount` topic counts (the tips), or null when it publishes none. */
  achievement: string | null;
  first: number | null;
  then: number | null;
}

const countOf = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

/**
 * The tip counts the simulator runs with: the meta of its `scoreCount` topic named after the pack's two tip params
 * (practice/match.ts `assistParams`: the first-tip param and the threshold param of the achievement it counts).
 */
export function simTipCounts(pack: SeasonPack | null, topics: Readonly<Record<string, TopicInfo>>): SimTipCounts {
  if (!pack) return { achievement: null, first: null, then: null };
  for (const t of Object.values(topics)) {
    const meta = t?.meta;
    if (!meta || meta.role !== 'scoreCount' || typeof meta.achievement !== 'string') continue;
    const { first, after } = assistParams(pack, meta.achievement);
    if (!after) continue;
    const then = countOf(meta[after.id]);
    const firstN = first ? countOf(meta[first.id]) : null;
    return { achievement: meta.achievement, first: firstN ?? then, then };
  }
  return { achievement: null, first: null, then: null };
}

/** "simulated, demo model (tip counts: 5, then 10)"; without published counts, "simulated, demo model". */
export function simLabel(c: Pick<SimTipCounts, 'first' | 'then'>): string {
  return c.first !== null && c.then !== null ? `simulated, demo model (tip counts: ${c.first}, then ${c.then})` : 'simulated, demo model';
}
