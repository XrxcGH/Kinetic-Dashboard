/**
 * Shot legality (PRACTICE-MATCH-SPEC §4.10, item 7b plan S9): was the robot's footprint inside a launch area of the
 * season pack when it launched? `legal` is `true`, `false`, or `null` (no launch-area rule, no pose, no robot size, no
 * alliance for `own` areas, or an area that is not on the field), plus the shot-log status words ("Scored", "Scored but
 * penalized", or the result's own label).
 *
 * Pure and node-importable (node --test): type-only imports from @shared, runtime imports with the .ts extension.
 * Layer exception (item 7b plan risk 2, CLEANUP §3.3 table style): `practice/` imports the footprint and polygon helpers
 * of `autobuilder/math/collision.ts` (a lateral import; that module is pure and small) instead of copying them.
 * `envelopeCheck` (the expansion box) is not here; it is PRACTICE T16.
 */
import type { KKeepOutShape, KPoint, KRobotConfig } from '@shared/protocol';
import type { AllianceId, LaunchRule, ResultVocab, SeasonPack } from '@shared/season';
import { parseZoneRef } from '../../shared/season.ts';
import { footprintCorners, pointInPolygon, pointPolyDist, polyPolyDist, segDist, shapePolygon } from '../autobuilder/math/collision.ts';
import { resolveZone, type FieldZone } from '../field/presets/index.ts';
import { footprintFromExtents, robotSizeFromMeta, type FieldFrame, type RobotExtents, type RobotFootprint } from '../field/routePlan.ts';

/** Inches. Touching a zone's edge counts as in (tape lines belong to their zone). */
const EDGE_EPS_IN = 1e-6;

/** The robot's outline for legality: frame size plus bumpers, and the pose point's offset from the frame center. */
export interface LegalityRobot {
  widthIn: number;
  lengthIn: number;
  bumperIn?: number;
  trackingOffset?: { xIn: number; yIn: number };
}

export type LegalityReason =
  /** The footprint meets the rule's containment in at least one area. */
  | 'inside'
  /** The footprint does not meet the rule's containment in any area. */
  | 'outside'
  /** The result's achievement has no launch rule: legal from anywhere. */
  | 'notLimited'
  /** No pack, or the pack has no launch rules. */
  | 'noRule'
  /** The result names no achievement, so no rule can be picked (for example a miss). */
  | 'noTarget'
  | 'noPose'
  | 'noRobot'
  /** The rule names `own` or `opponent` areas and no alliance was given. */
  | 'noAlliance'
  /** The footprint is in none of the areas found, but some of the rule's areas are not on the field preset. */
  | 'noZones';

export interface ShotLegality {
  legal: boolean | null;
  reason: LegalityReason;
  /** The launch rule that applied, or null. */
  rule: LaunchRule | null;
  /** Plain words for the shot log and its tooltip. */
  text: string;
}

export interface LegalityInput {
  pack: SeasonPack | null | undefined;
  /** The achievement the shot was for (`resultAchievement(vocab)`), or null. */
  achievement: string | null | undefined;
  /** `[x, y, headingDeg]` in `frame`, taken when the shot was recorded. */
  pose: readonly number[] | null | undefined;
  /** The pose's frame. Default 'pedro'. */
  frame?: FieldFrame;
  robot: LegalityRobot | null | undefined;
  /** The team's alliance, for `own` and `opponent` areas. */
  alliance: AllianceId | null | undefined;
  /** Field preset whose zones the areas name. Default: the pack's `fieldPreset`. */
  presetId?: string;
  /** Zone lookup; default `resolveZone` of `field/presets` (tests may pass their own). */
  resolve?: (presetId: string, zoneId: string, alliance: AllianceId | null, frame: FieldFrame) => FieldZone | null;
}

/** The achievement a result word counts toward or feeds (`achievement`, else `feeds`), or null. */
export function resultAchievement(vocab: Pick<ResultVocab, 'achievement' | 'feeds'> | null | undefined): string | null {
  return vocab?.achievement ?? vocab?.feeds ?? null;
}

/** The pack's launch rule for an achievement, or null when it is legal from anywhere. */
export function launchRuleFor(pack: SeasonPack | null | undefined, achievement: string): LaunchRule | null {
  return pack?.launch?.rules.find((r) => r.achievements.includes(achievement)) ?? null;
}

/**
 * A legality robot from a box around the pose point (routePlan's RobotFootprint: `center` = the box center from the pose
 * point, forward and left): the same box with the pose point as the tracking offset (the pose point from the box
 * center, which is minus `center`).
 */
export function legalityRobotOf(fp: RobotFootprint): LegalityRobot {
  const out: LegalityRobot = { widthIn: fp.w, lengthIn: fp.l };
  if (fp.center) out.trackingOffset = { xIn: 0 - fp.center[0], yIn: 0 - fp.center[1] };
  return out;
}

/**
 * The robot outline to use, first found wins: the pose topic's meta (`Kinetic.setRobotSize`, or
 * `Kinetic.setRobotExtents` with its off-center turning point), the size the robot code publishes without a pose
 * (`published`: Kinetic/RobotSize, read with fieldConfig's publishedRobotSize), the project's robot (around its tracking
 * point), then the app settings (around the per-side distances of Settings > Project > Field and robot, when given and
 * they add up to its size). Null when none gives a positive size.
 */
export function robotForLegality(
  meta: Record<string, unknown> | null | undefined,
  project?: Pick<KRobotConfig, 'widthIn' | 'lengthIn' | 'bumperIn' | 'trackingOffset'> | null,
  settings?: { widthIn: number; lengthIn: number; extents?: RobotExtents | null } | null,
  published?: RobotFootprint | null,
): LegalityRobot | null {
  const m = robotSizeFromMeta(meta);
  if (m) return legalityRobotOf(m);
  if (published && published.w > 0 && published.l > 0) return legalityRobotOf(published);
  const ok = (r: { widthIn: number; lengthIn: number } | null | undefined) =>
    !!r && Number.isFinite(r.widthIn) && Number.isFinite(r.lengthIn) && r.widthIn > 0 && r.lengthIn > 0;
  if (project && ok(project)) return { widthIn: project.widthIn, lengthIn: project.lengthIn, bumperIn: project.bumperIn, trackingOffset: project.trackingOffset };
  if (settings && ok(settings)) {
    const e = settings.extents;
    if (e && Math.abs(e.left + e.right - settings.widthIn) < 0.01 && Math.abs(e.front + e.rear - settings.lengthIn) < 0.01) {
      return legalityRobotOf({ ...footprintFromExtents(e), w: settings.widthIn, l: settings.lengthIn });
    }
    return { widthIn: settings.widthIn, lengthIn: settings.lengthIn };
  }
  return null;
}

/** Footprint corners at a pose (same frame as x and y; heading in degrees, 0 = +x), through the Auto Builder's helper. */
export function footprintAt(robot: LegalityRobot, x: number, y: number, headingDeg: number): KPoint[] {
  // footprintCorners reads only these four fields of the robot config.
  const cfg = {
    widthIn: robot.widthIn,
    lengthIn: robot.lengthIn,
    bumperIn: robot.bumperIn ?? 0,
    trackingOffset: robot.trackingOffset ?? { xIn: 0, yIn: 0 },
  } as KRobotConfig;
  return footprintCorners(cfg, x, y, headingDeg);
}

export type Containment = 'full' | 'partial' | 'none';

/** How much of a footprint polygon lies in a zone shape (both in the same frame). Touching an edge counts as in. */
export function containmentIn(foot: readonly KPoint[], shape: KKeepOutShape): Containment {
  if (shape.type === 'circle') {
    const c = { x: shape.cx, y: shape.cy };
    const all = foot.every((p) => Math.hypot(p.x - c.x, p.y - c.y) <= shape.r + EDGE_EPS_IN);
    if (all) return 'full';
    return pointPolyDist(c, [...foot]) <= shape.r + EDGE_EPS_IN ? 'partial' : 'none';
  }
  const F = [...foot];
  const zone = shapePolygon(shape)!;
  const cornersIn = F.every((p) => pointPolyDist(p, zone) <= EDGE_EPS_IN);
  // A concave zone can poke a vertex into the footprint even when every corner is in.
  const poke = zone.some((v) => pointInPolygon(v, F) && boundaryDist(v, F) > EDGE_EPS_IN);
  if (cornersIn && !poke) return 'full';
  return polyPolyDist(F, zone) <= EDGE_EPS_IN ? 'partial' : 'none';
}

/** Distance from p to a polygon's edges (also when p is inside). */
function boundaryDist(p: KPoint, P: KPoint[]): number {
  let best = Infinity;
  for (let i = 0; i < P.length; i++) best = Math.min(best, segDist(p, P[i], P[(i + 1) % P.length]));
  return best;
}

/** "GS12, MAJOR 30": the rule and the foul it costs, from the pack's foul values. */
export function foulText(pack: SeasonPack | null | undefined, rule: LaunchRule): string {
  const kind = rule.illegal.foul === 'major' ? 'MAJOR' : 'MINOR';
  const pts = pack?.fouls?.[rule.illegal.foul];
  return `${rule.illegal.rule}, ${kind}${typeof pts === 'number' ? ` ${pts}` : ''}`;
}

/** True for `own` and `opponent` zone refs, which resolve only against an alliance. */
function needsAlliance(ref: string): boolean {
  const z = parseZoneRef(ref);
  return z?.alliance === 'own' || z?.alliance === 'opponent';
}

/** Legality of one shot (see the file header). Never throws; a missing input gives `legal: null` with the reason. */
export function shotLegality(input: LegalityInput): ShotLegality {
  const { pack, achievement, pose, robot } = input;
  const frame: FieldFrame = input.frame ?? 'pedro';
  if (!pack || !pack.launch?.rules.length) return { legal: null, reason: 'noRule', rule: null, text: 'No launch-area rule' };
  if (!achievement) return { legal: null, reason: 'noTarget', rule: null, text: 'Not checked: the result counts toward no achievement' };
  const rule = launchRuleFor(pack, achievement);
  if (!rule) return { legal: true, reason: 'notLimited', rule: null, text: 'Legal from anywhere' };
  if (!pose || pose.length < 3 || !pose.slice(0, 3).every((v) => Number.isFinite(v))) {
    return { legal: null, reason: 'noPose', rule, text: 'Not checked: no robot pose' };
  }
  if (!robot) return { legal: null, reason: 'noRobot', rule, text: 'Not checked: no robot size' };
  const alliance = input.alliance ?? null;
  if (!alliance && rule.areas.some(needsAlliance)) {
    return { legal: null, reason: 'noAlliance', rule, text: 'Not checked: no alliance chosen' };
  }
  const presetId = input.presetId ?? pack.fieldPreset;
  const resolve = input.resolve ?? resolveZone;
  const found = presetId ? rule.areas.map((a) => resolve(presetId, a, alliance, frame)) : rule.areas.map(() => null);
  const zones = found.filter((z): z is FieldZone => z !== null);
  const foot = footprintAt(robot, pose[0], pose[1], pose[2]);
  const want: Containment[] = rule.containment === 'full' ? ['full'] : ['full', 'partial'];
  if (zones.some((z) => want.includes(containmentIn(foot, z.shape)))) return { legal: true, reason: 'inside', rule, text: 'Inside the launch area' };
  // Outside every area found; with an area missing from the field, the robot may have been in that one.
  if (zones.length < found.length) return { legal: null, reason: 'noZones', rule, text: 'Not checked: a launch area is not on this field' };
  return { legal: false, reason: 'outside', rule, text: `Outside the launch area (${foulText(pack, rule)})` };
}

export type ShotStatusKind = 'scored' | 'penalized' | 'notScored' | 'miss' | 'none';

export interface ShotStatus {
  kind: ShotStatusKind;
  /** The status column text. */
  text: string;
  /** The rule and foul for penalized or unscored launches ("GS12, MAJOR 30"), else empty. */
  detail: string;
}

/**
 * The shot log's status column (§4.10): a hit that is not illegal is "Scored"; a hit from outside the launch area is
 * "Scored but penalized" when the rule keeps the points (never a miss), else "Not scored"; a miss shows its own label.
 */
export function shotStatus(vocab: ResultVocab | null | undefined, legality: Pick<ShotLegality, 'legal' | 'rule'> | null, pack?: SeasonPack | null): ShotStatus {
  if (!vocab) return { kind: 'none', text: '', detail: '' };
  if (!vocab.hit) return { kind: 'miss', text: vocab.label, detail: '' };
  if (legality?.legal === false && legality.rule) {
    const detail = foulText(pack, legality.rule);
    return legality.rule.illegal.scores
      ? { kind: 'penalized', text: 'Scored but penalized', detail }
      : { kind: 'notScored', text: 'Not scored: outside the launch area', detail };
  }
  return { kind: 'scored', text: 'Scored', detail: '' };
}
