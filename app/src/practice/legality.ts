/**
 * Shot legality: was the robot's footprint inside a launch area of the
 * season pack when it launched? `legal` is `true`, `false`, or `null` (no launch-area rule, no pose, no robot size, no
 * alliance for `own` areas, or an area that is not on the field), plus the shot-log status words ("Scored", "Scored but
 * penalized", or the result's own label).
 *
 * Pure and node-importable (node --test): type-only imports from @shared, runtime imports with the .ts extension.
 * Layer exception (item 7b plan risk 2, CLEANUP §3.3 table style): `practice/` imports the footprint and polygon helpers
 * of `autobuilder/math/collision.ts` (a lateral import; that module is pure and small) instead of copying them.
 * `envelopeCheck` is the one R105 function: the expansion box after the
 * start, from `robot.envelope` and the mechanisms' calibration (see its own comment, below the shot functions).
 */
import type { KEnvelopeExtension, KKeepOutShape, KMechanism, KPoint, KRobotConfig, KRobotEnvelope } from '@shared/protocol';
import type { AllianceId, LaunchRule, ResultVocab, RuleCheck, SeasonPack } from '@shared/season';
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
 * The shot log's status column: a hit that is not illegal is "Scored"; a hit from outside the launch area is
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

// ---------------------------------------------------------------------------------------------------------------------
// Expansion box (R105 after the start)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The expansion box: the footprint's short and long sides and the height, all in inches, and the rule that sets them.
 * `softwareLimitsCount` false (the default, as in R105) means a software stop never shortens a reach.
 */
export interface EnvelopeBox {
  shortIn: number;
  longIn: number;
  heightIn: number;
  rule: string;
  softwareLimitsCount: boolean;
}

/** R105 as the BIOBUZZ pack states it: 18 x 24 in footprint and 29 in tall after the start, mechanical limits only. */
export const DEFAULT_ENVELOPE_BOX: EnvelopeBox = { shortIn: 18, longIn: 24, heightIn: 29, rule: 'R105', softwareLimitsCount: false };

/** The season pack's expansion box (its `expansionBox` rule check), or null: a season without one has no size to check. */
export function envelopeBoxFor(pack: SeasonPack | null | undefined): EnvelopeBox | null {
  for (const r of pack?.rules ?? []) {
    const checks: RuleCheck[] = Array.isArray(r.check) ? r.check : r.check ? [r.check] : [];
    for (const c of checks) {
      if (c.kind !== 'expansionBox') continue;
      const [a, b, h] = c.in;
      return { shortIn: Math.min(a, b), longIn: Math.max(a, b), heightIn: h, rule: r.id, softwareLimitsCount: c.softwareLimitsCount === true };
    }
  }
  return null;
}

/** Where an extension's reach came from: its mechanism's hard stops or typed mechanical max, or only a software stop. */
export type EnvelopeReachSource = 'mechanical' | 'software';

/**
 * One extension's reach in inches: past the bumpers on its side (`front`, `back`, `left`, `right`), or the top above the
 * floor (`up`). `reachIn` is the one the check uses; null when it is not known (`note` says why, in words).
 */
export interface EnvelopeReach {
  name: string;
  side: KEnvelopeExtension['side'];
  /** The robot.mechanisms[] entry it reads, or null for a typed extension. */
  mechanism: string | null;
  mechanicalIn: number | null;
  softwareIn: number | null;
  reachIn: number | null;
  source: EnvelopeReachSource | null;
  note: string | null;
}

export type EnvelopeStatus =
  /** Every reach is known and the robot stays inside the box. */
  | 'inside'
  /** A side or the height is past the box with the reaches known (the others may be unknown). */
  | 'risk'
  /** Nothing is past the box, but a reach or the robot size is not known. */
  | 'unknown'
  /** The project has no envelope in the form Kinetic reads, or the season has no box to hold it to. */
  | 'none';

export interface EnvelopeIssue {
  kind: 'over' | 'software' | 'unknown';
  /** The extension it is about, or null for a whole side or the height. */
  extension: string | null;
  text: string;
}

export interface EnvelopeResult {
  status: EnvelopeStatus;
  /** null: the season sets no size limit. */
  box: EnvelopeBox | null;
  /** Front to back, side to side, and height in inches (frame + bumpers + the known reaches); null without a robot size. */
  lengthIn: number | null;
  widthIn: number | null;
  heightIn: number | null;
  /** The limit each one is held to: the long side along the envelope's `longAxis`. null without a box. */
  limits: { lengthIn: number; widthIn: number; heightIn: number } | null;
  over: { length: boolean; width: boolean; height: boolean };
  /** The longest known reach past the bumpers on each side (0 when none), for the Field overlay. */
  sides: { front: number; back: number; left: number; right: number };
  reaches: EnvelopeReach[];
  issues: EnvelopeIssue[];
  /** One line for a lint row or a badge: "risk of", never "legal". */
  text: string;
}

/** Inches. A size at the limit is inside. */
const ENVELOPE_EPS_IN = 1e-6;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** 12.25 -> "12.3", 24 -> "24". */
const inches = (v: number): string => String(Math.round(v * 10) / 10);
/** A box limit to the hundredth, so a size shown past it never reads as equal to it: 18.25 -> "18.25". */
const limitInches = (v: number): string => String(Math.round(v * 100) / 100);
/** A size past its limit, never shown equal to it: 18.01 over 18 -> "18.01", not "18". */
function overInches(size: number, limit: number): string {
  for (const f of [10, 100]) if (Math.round(size * f) / f > limit) return String(Math.round(size * f) / f);
  return String(Math.ceil(size * 1000) / 1000);
}
/** A mechanism unit (MECHANISM_UNITS) as a word, for "inches per ...". */
const UNIT_WORD = new Map<string, string>([['in', 'inch'], ['deg', 'degree'], ['rev', 'revolution'], ['ticks', 'tick']]);

/** "a", "a and b", "a, b, and c". */
function wordList(items: readonly string[]): string {
  if (items.length <= 2) return items.join(' and ');
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/**
 * The reach of one extension. A mechanism extension reads the named robot.mechanisms[] entry's `kinetic` config:
 * the travel between the hard stops, |topTicks - zeroTicks| / ticksPerUnit, and the software
 * limit `limits.max`, both in its `units`, mapped to inches as `baseIn + value * inPerUnit` (`inPerUnit` defaults to 1
 * for units of "in"; `baseIn` to 0). Nothing is copied into the envelope. A typed extension uses `mechanicalMaxIn` and
 * `softwareMaxIn` as they are.
 */
export function extensionReach(
  ext: KEnvelopeExtension,
  mechanisms: readonly KMechanism[] | null | undefined,
  box: EnvelopeBox | null = DEFAULT_ENVELOPE_BOX,
): EnvelopeReach {
  const out: EnvelopeReach = { name: ext.name, side: ext.side, mechanism: ext.mechanism ?? null, mechanicalIn: null, softwareIn: null, reachIn: null, source: null, note: null };
  if (ext.mechanism) {
    const m = (mechanisms ?? []).find((x) => x.name === ext.mechanism);
    if (!m) {
      out.note = `${ext.name}: the robot has no mechanism named "${ext.mechanism}", so its reach is not known.`;
      return out;
    }
    const k = isObj(m.kinetic) ? m.kinetic : null;
    const units = typeof k?.units === 'string' ? k.units : null;
    const tpu = units === 'ticks' ? 1 : num(k?.ticksPerUnit);
    const cal = isObj(k?.calibration) ? k.calibration : null;
    const top = num(cal?.topTicks);
    const zero = num(cal?.zeroTicks);
    const travel = tpu !== null && tpu > 0 && top !== null && zero !== null ? Math.abs(top - zero) / tpu : null;
    const max = isObj(k?.limits) ? num(k.limits.max) : null;
    if (travel === null && max === null) {
      out.note = `${ext.name}: ${m.name} is not calibrated and has no software limit, so its reach is not known.`;
      return out;
    }
    const perUnit = num(ext.inPerUnit) ?? (units === 'in' ? 1 : null);
    if (perUnit === null) {
      out.note = `${ext.name}: set its inches per ${UNIT_WORD.get(units ?? '') ?? 'unit'} so the travel of ${m.name} can be read in inches.`;
      return out;
    }
    const base = num(ext.baseIn) ?? 0;
    if (travel !== null) out.mechanicalIn = base + travel * perUnit;
    if (max !== null) out.softwareIn = base + max * perUnit;
  } else {
    out.mechanicalIn = num(ext.mechanicalMaxIn);
    out.softwareIn = num(ext.softwareMaxIn);
    if (out.mechanicalIn === null && out.softwareIn === null) {
      out.note = `${ext.name}: no reach is set, so it is not checked.`;
      return out;
    }
  }
  if (box?.softwareLimitsCount && out.mechanicalIn !== null && out.softwareIn !== null) {
    const soft = out.softwareIn < out.mechanicalIn;
    out.reachIn = soft ? out.softwareIn : out.mechanicalIn;
    out.source = soft ? 'software' : 'mechanical';
  } else if (out.mechanicalIn !== null) {
    out.reachIn = out.mechanicalIn;
    out.source = 'mechanical';
  } else {
    out.reachIn = out.softwareIn;
    out.source = 'software';
  }
  return out;
}

/**
 * The one R105 check. Front to back and side to side are the frame plus bumpers plus the
 * longest known reach on each side; opposite sides add, and extensions on the same side do not. They are held to the
 * box's long side along `envelope.longAxis` and its short side across it. The height is the larger of `heightIn` and
 * every `up` reach (from the floor), held to the box's height. A size at the limit is inside. Without a box the sizes are
 * still added up, and the status is 'none'.
 *
 * Callers pass `robotEnvelope(robot)` (the Auto Builder model's reader, which returns null for an envelope in another
 * form), the robot's frame, and `robot.mechanisms`. Pure and never throws. Its words say "risk of" a rule, never "legal".
 */
export function envelopeCheck(
  envelope: KRobotEnvelope | null | undefined,
  robot: Pick<KRobotConfig, 'widthIn' | 'lengthIn' | 'bumperIn'> | null | undefined,
  mechanisms: readonly KMechanism[] | null | undefined,
  box: EnvelopeBox | null = DEFAULT_ENVELOPE_BOX,
): EnvelopeResult {
  const along = envelope?.longAxis === 'width' ? 'width' : 'length';
  const limits = box && {
    lengthIn: along === 'length' ? box.longIn : box.shortIn,
    widthIn: along === 'width' ? box.longIn : box.shortIn,
    heightIn: box.heightIn,
  };
  const result: EnvelopeResult = {
    status: 'none',
    box,
    lengthIn: null,
    widthIn: null,
    heightIn: null,
    limits,
    over: { length: false, width: false, height: false },
    sides: { front: 0, back: 0, left: 0, right: 0 },
    reaches: [],
    issues: [],
    text: 'Not checked: the project has no robot envelope',
  };
  if (!envelope) return result;

  const reaches = (envelope.extensions ?? []).map((x) => extensionReach(x, mechanisms, box));
  result.reaches = reaches;
  const unknown: string[] = [];
  let up = num(envelope.heightIn);
  for (const r of reaches) {
    if (r.reachIn === null) {
      unknown.push(r.name);
      result.issues.push({ kind: 'unknown', extension: r.name, text: r.note ?? `${r.name}: its reach is not known.` });
      continue;
    }
    if (r.side === 'up') up = up === null ? r.reachIn : Math.max(up, r.reachIn);
    else result.sides[r.side] = Math.max(result.sides[r.side], r.reachIn);
    if (r.source === 'software' && box && !box.softwareLimitsCount) {
      result.issues.push({
        kind: 'software',
        extension: r.name,
        text: `${r.name}: only a software stop limits it (${inches(r.reachIn)} in). Software stops do not count for ${box.rule}; ${r.mechanism ? `calibrate ${r.mechanism} between its hard stops` : 'set its mechanical reach'}.`,
      });
    }
  }

  const w = num(robot?.widthIn);
  const l = num(robot?.lengthIn);
  const sized = w !== null && l !== null && w > 0 && l > 0;
  if (sized) {
    const bumpers = 2 * Math.max(0, num(robot?.bumperIn) ?? 0);
    result.lengthIn = l + bumpers + result.sides.front + result.sides.back;
    result.widthIn = w + bumpers + result.sides.left + result.sides.right;
  }
  result.heightIn = up;
  if (!box || !limits) {
    result.text = 'Not checked: the season rules have no size limit';
    return result;
  }

  const overs: string[] = [];
  const check = (key: 'length' | 'width' | 'height', size: number | null, limit: number, label: string) => {
    if (size === null || size <= limit + ENVELOPE_EPS_IN) return;
    result.over[key] = true;
    const shown = overInches(size, limit);
    overs.push(`${shown} in ${label} (limit ${limitInches(limit)} in)`);
    result.issues.push({ kind: 'over', extension: null, text: `${shown} in ${label} is over the ${limitInches(limit)} in limit: risk of ${box.rule}.` });
  };
  check('length', result.lengthIn, limits.lengthIn, 'front to back');
  check('width', result.widthIn, limits.widthIn, 'side to side');
  check('height', result.heightIn, limits.heightIn, 'tall');

  if (overs.length) {
    result.status = 'risk';
    result.text = `Risk of ${box.rule}: ${wordList(overs)}`;
  } else if (!sized) {
    result.status = 'unknown';
    result.text = 'Not fully checked: no robot size';
  } else if (unknown.length) {
    result.status = 'unknown';
    result.text = `Not fully checked: the reach of ${wordList(unknown)} is not known`;
  } else if (result.heightIn === null) {
    result.status = 'unknown';
    result.text = 'Not fully checked: no robot height';
  } else {
    result.status = 'inside';
    result.text = `Inside the ${limitInches(box.shortIn)} × ${limitInches(box.longIn)} in footprint and ${limitInches(box.heightIn)} in height`;
  }
  return result;
}
