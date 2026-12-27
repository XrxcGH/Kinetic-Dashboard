// What the robot reports when a shot is recorded, the rows its launch count adds, and the mark in a running recording.
// Everything is optional: without a pose, a battery topic, or a launch count, those fields stay empty.
import { resolveRoleTopic, type TopicInfo } from '@shared/protocol';
import type { AllianceId } from '@shared/season';
import { getSeries } from '../../robot/history';
import { rankPoseTopics } from '../../robot/poseRank';
import { bandFloorFor, speedScale } from '../../tuning/speedUnits';
import { computeStepStats } from '../../tuning/stepResponse';
import type { FieldFrame } from '../../field/routePlan';
import { publishedRobotSize, topicFrameOf } from '../../widgets/special/fieldConfig';
import { robotForLegality, type LegalityRobot } from '../../practice/legality';
import { type SessionShot, shortText, type ShotMatch } from './shotLog';

/**
 * App-side roles for two optional robot topics read at each shot mark. The shared role list does not have them; a topic
 * with this meta role is found all the same.
 */
export const PREDICTED_MISS_ROLE = 'predictedMiss';
export const PREDICTED_PIECE_ROLE = 'predictedPiece';

/** A single launch count jump never adds more rows than this. */
export const MAX_ROWS_PER_LAUNCH = 6;

/** What the robot reports at one moment, for a shot record. */
export interface ShotContext {
  pose: [number, number, number] | null;
  frame?: FieldFrame;
  poseTopic?: string;
  batteryV: number | null;
  robot: LegalityRobot | null;
  alliance: AllianceId | null;
  /** The robot's predictedPiece topic (an element id or ref), or null. */
  piece: string | null;
  /** The robot's predictedMiss topic as text, or null. */
  predictedMiss: string | null;
}

/**
 * The pose (the Field widget's main pose topic, its heading in degrees), its frame (meta.frame, else the app's Field
 * frame setting), the battery volts (role batteryVolts, else Robot/Battery), and the robot outline (the robot code's
 * size, else the Auto Builder project's, else the app settings'), and the optional predictedPiece and predictedMiss topics.
 */
export function shotContext(
  topics: Readonly<Record<string, TopicInfo>>,
  values: Readonly<Record<string, unknown>>,
  opts: {
    frameSetting?: 'auto' | 'pedro' | 'ftc';
    project?: { w: number; l: number } | null;
    app?: { w?: number; l?: number } | null;
    alliance?: AllianceId | null;
  } = {},
): ShotContext {
  const map = topics as Record<string, TopicInfo>;
  const poseTopic = rankPoseTopics(map)[0];
  const v = poseTopic ? values[poseTopic] : undefined;
  let pose: [number, number, number] | null = null;
  let frame: FieldFrame | undefined;
  if (poseTopic && Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((n) => typeof n === 'number' && Number.isFinite(n))) {
    const [x, y, h] = v as number[];
    const deg = ((h * 180) / Math.PI) % 360;
    pose = [Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(deg * 10) / 10];
    frame = topicFrameOf(map[poseTopic], opts.frameSetting ?? 'auto');
  }
  const bt = resolveRoleTopic(map, 'batteryVolts');
  const bv = bt ? values[bt] : undefined;
  const batteryV = typeof bv === 'number' && Number.isFinite(bv) && bv > 0 ? Math.round(bv * 100) / 100 : null;
  // The project's robot size already includes its bumpers.
  const project = opts.project && opts.project.w > 0 && opts.project.l > 0 ? { widthIn: opts.project.w, lengthIn: opts.project.l, bumperIn: 0, trackingOffset: { xIn: 0, yIn: 0 } } : null;
  const app = opts.app?.w && opts.app?.l ? { widthIn: opts.app.w, lengthIn: opts.app.l } : null;
  const robot = robotForLegality(poseTopic ? map[poseTopic]?.meta : null, project, app, publishedRobotSize({ topics: map, values }));
  const roleText = (role: string) => {
    const t = resolveRoleTopic(map, role);
    return (t && shortText(values[t])) || null;
  };
  return {
    pose,
    ...(pose && frame ? { frame, poseTopic } : {}),
    batteryV,
    robot,
    alliance: opts.alliance ?? null,
    piece: roleText(PREDICTED_PIECE_ROLE),
    predictedMiss: roleText(PREDICTED_MISS_ROLE),
  };
}

/** The shot fields a context and a running match give. */
export function contextFields(ctx: ShotContext, match: ShotMatch | null): Partial<SessionShot> {
  const out: Partial<SessionShot> = { pose: ctx.pose, batteryV: ctx.batteryV, robot: ctx.robot, alliance: ctx.alliance };
  if (ctx.frame) out.frame = ctx.frame;
  if (ctx.poseTopic) out.poseTopic = ctx.poseTopic;
  if (ctx.piece) out.piece = ctx.piece;
  if (ctx.predictedMiss) out.predictedMiss = ctx.predictedMiss;
  if (match && match.matchId) {
    out.matchId = match.matchId;
    if (Number.isFinite(match.matchS)) out.matchS = Math.round(match.matchS * 10) / 10;
    if (match.period) out.period = match.period;
  }
  return out;
}

/** The `shot` mark of a recorded shot or launch row. `n` is its row number. */
export function shotMark(shot: SessionShot, n: number): { kind: 'shot'; label: string; data: Record<string, unknown> } {
  const label = shot.pending ? `Launch ${n} detected` : `Shot ${n}${shot.rangeIn != null ? `: ${shot.rangeIn.toFixed(1)} in` : ''}`;
  const data: Record<string, unknown> = { id: shot.id };
  for (const k of ['rangeIn', 'targetTps', 'pose', 'frame', 'batteryV', 'matchId', 'matchS', 'period', 'piece', 'predictedMiss'] as const) {
    const v = shot[k];
    if (v !== undefined && v !== null) data[k] = v;
  }
  return { kind: 'shot', label, data };
}

/** The pending rows for a launch count rise of `delta` (one per launch, at most MAX_ROWS_PER_LAUNCH). */
export function launchRows(delta: number, base: Omit<SessionShot, 'id' | 'pending'>, firstId: number): SessionShot[] {
  const n = Math.max(0, Math.min(MAX_ROWS_PER_LAUNCH, Math.floor(delta)));
  return Array.from({ length: n }, (_, i) => ({ ...base, id: firstId + i, pending: true }));
}

/**
 * The pending rows for one batch of launch count rises: one row per launch, in the order of the
 * launch topics, each with the piece its topic names (meta element, kept as sent: `nectar:red` and `nectar:blue` stay
 * apart; a topic with no element keeps the base's piece). At most MAX_ROWS_PER_LAUNCH rows in all.
 */
export function pieceLaunchRows(launches: readonly { delta: number; element?: string }[], base: Omit<SessionShot, 'id' | 'pending'>, firstId: number): SessionShot[] {
  const out: SessionShot[] = [];
  for (const l of launches) {
    const rows = launchRows(Math.min(l.delta, MAX_ROWS_PER_LAUNCH - out.length), l.element ? { ...base, piece: l.element } : base, firstId + out.length);
    out.push(...rows);
  }
  return out;
}

/** The at-speed band the dip is measured against: a fraction of the target, with a floor in the speed's units. */
export type DipBand = { frac: number; floor: number; floorTyped?: boolean };

/** Last "dip on feed" (% of target) after the flywheel reached speed, from the recent history. */
export function recentDip(targetTopic: string, actualTopic: string, band: DipBand, units: string): number | undefined {
  const a = getSeries(actualTopic);
  if (!a || !a.t.length) return undefined;
  const s = computeStepStats(getSeries(targetTopic), a, { bandFrac: band.frac, bandFloor: bandFloorFor(band.floor, units, band.floorTyped), minStep: speedScale(units).minStep, lookbackS: 60, now: a.t[a.t.length - 1] });
  return s.dipPct ?? undefined;
}
