// The MegaTag card's data: which topics hold the MegaTag 1, MegaTag 2,
// odometry, and fused poses, each pose in the drawing frame (Pedro inches), whether it is stale, its position error
// against odometry, and whether MegaTag 2 is missing while MegaTag 1 publishes.  Pure: runtime imports are relative and
// .ts-suffixed, so node tests load this file; MegaTagCard.tsx reads the store and draws.
//
// Topics, by role first, then the names the Limelight adapter and the simulator publish:
//   the camera's main pose   role visionPose      "Field/<camera>", else "Field/Limelight", "Field/Vision"
//   its other MegaTag pose   role visionPoseAlt   "Field/<camera> MT1" or "... MT2" (named after the MegaTag the robot
//                                                 code did not pick; megaTagPair in visionTopics.ts)
//   odometry                 robot/poseRank.ts mainPoseTopic (never a vision pose)
//   fused (optional)         role fusedPose       "Field/Fused"
//
// The stale rule (MEGATAG_STALE_MS): a camera pose is drawn stale when its camera reports no target (role visionValid
// in its group is false or 0), when its capture age (role visionCaptureAge in its group, else "<group>/captureAgeMs",
// plus the time since that value arrived) reaches MEGATAG_STALE_MS, or when the pose itself has not arrived for
// MEGATAG_STALE_MS.  The last part catches a frozen topic: switching limelight(..., megaTag2) at runtime renames the
// other pose topic and leaves the old one in the topic list with its last value, so it is drawn stale, never hidden by
// its name.  A pose of exactly (0, 0, 0) is "not computed" (the Limelight reports all zero for a MegaTag it did not
// compute) and is not drawn.  Odometry and the fused pose are never stale by age (a robot at rest sends no new pose).
import { findTopicByRole, resolveRoleTopic, roleMetaOf, topicsByRole, type TopicInfo } from '../../../shared/protocol.ts';
import { mainPoseTopic } from '../../robot/poseRank.ts';
import { VISION_POSE_ROLES } from '../../robot/roles.ts';
import { frameHeadingToPedro, framePointToPedro } from '../../field/routePlan.ts';
import { ghostCaptureAgeTopic, ghostValidTopic, topicFrameOf, type FrameSetting } from '../../widgets/special/fieldConfig.ts';
import { megaTagOfName, megaTagPair } from '../../widgets/special/visionTopics.ts';

type TopicMap = Record<string, TopicInfo>;

/** A camera pose this old (ms), by capture age or by its own arrival, is drawn stale. */
export const MEGATAG_STALE_MS = 1000;

/** Names tried when no topic has the role (the Limelight adapter's, the simulator's, and the older ones). */
export const MEGATAG_FALLBACK_NAMES = {
  visionPose: ['Field/Limelight', 'Field/Vision'],
  visionPoseAlt: ['Field/Limelight MT1', 'Field/Limelight MT2'],
  fusedPose: ['Field/Fused'],
} as const;

/** What a drawn pose is: MegaTag 1 or 2, a camera pose of unknown MegaTag ('vision'), odometry, or the fused pose. */
export type PoseSlot = 'mt1' | 'mt2' | 'vision' | 'odometry' | 'fused';

export const SLOT_LABEL: Record<PoseSlot, string> = {
  mt1: 'MegaTag 1',
  mt2: 'MegaTag 2',
  vision: 'Vision pose',
  odometry: 'Odometry',
  fused: 'Fused pose',
};

/** The short map label of each slot. */
export const SLOT_SHORT: Record<PoseSlot, string> = {
  mt1: 'MT1',
  mt2: 'MT2',
  vision: 'Vision',
  odometry: 'Odometry',
  fused: 'Fused',
};

/** The history series (robot/history.ts) of each error line: laptop-made names, never robot topics. */
export const ERROR_SERIES: Record<Exclude<PoseSlot, 'odometry'>, string> = {
  mt1: '$megaTag/mt1Error',
  mt2: '$megaTag/mt2Error',
  vision: '$megaTag/visionError',
  fused: '$megaTag/fusedError',
};

/** The topics the card reads. */
export interface MegaTagTopics {
  /** The camera group of the vision poses, when one is known. */
  group?: string;
  /** The camera's main pose (role visionPose). */
  main?: string;
  /** Every other-pose topic of that camera (role visionPoseAlt), best first; more than one after a MegaTag switch. */
  alts: string[];
  /** The odometry pose (never a vision pose). */
  odometry?: string;
  /** The fused pose (role fusedPose), when the robot has one. */
  fused?: string;
}

function isVisionPose(topics: TopicMap, name: string): boolean {
  const role = roleMetaOf(topics[name]).role;
  return typeof role === 'string' && VISION_POSE_ROLES.includes(role);
}

function groupOf(topics: TopicMap, name: string | undefined): string | undefined {
  if (!name) return undefined;
  const g = roleMetaOf(topics[name]).group;
  return typeof g === 'string' && g.trim() ? g.trim() : undefined;
}

function firstPublished(topics: TopicMap, names: readonly string[]): string | undefined {
  return names.find((n) => topics[n] !== undefined);
}

/**
 * The topics of the card: the camera with another MegaTag pose first (only a Limelight has one), its main pose and every
 * other-pose topic in that group; else the best visionPose and the fallback names.  The odometry pose is mainPoseTopic
 * unless that is a vision pose (a robot without odometry has none).
 */
export function megaTagTopics(topics: TopicMap): MegaTagTopics {
  const anyAlt = findTopicByRole(topics, 'visionPoseAlt');
  let group = groupOf(topics, anyAlt);
  let main: string | undefined;
  let alts: string[] = [];
  if (anyAlt) {
    alts = group ? topicsByRole(topics, 'visionPoseAlt', group) : [anyAlt];
    main = group ? findTopicByRole(topics, 'visionPose', group) ?? firstPublished(topics, [`Field/${group}`]) : undefined;
  } else {
    main = findTopicByRole(topics, 'visionPose');
    group = groupOf(topics, main);
    const altNames = group ? [`Field/${group} MT1`, `Field/${group} MT2`] : MEGATAG_FALLBACK_NAMES.visionPoseAlt;
    alts = altNames.filter((n) => topics[n] !== undefined);
  }
  main ??= firstPublished(topics, MEGATAG_FALLBACK_NAMES.visionPose);
  if (!alts.length) alts = MEGATAG_FALLBACK_NAMES.visionPoseAlt.filter((n) => topics[n] !== undefined);
  const odo = mainPoseTopic(topics);
  const fused = resolveRoleTopic(topics, 'fusedPose') ?? firstPublished(topics, MEGATAG_FALLBACK_NAMES.fusedPose);
  return {
    group,
    main,
    alts,
    odometry: odo && !isVisionPose(topics, odo) && odo !== main && !alts.includes(odo) && odo !== fused ? odo : undefined,
    fused,
  };
}

/**
 * Whether a camera's pose topic is its MegaTag 2 pose: by its own name, or because the camera's other pose, the one that
 * arrived last, is MegaTag 1.
 */
export function isMegaTag2(st: Pick<MegaTagState, 'topics' | 'valueTs'>, topic: string): boolean {
  const own = megaTagOfName(topic);
  if (own != null) return own === 2;
  if (!st.topics[`${topic} MT1`]) return false;
  return !st.topics[`${topic} MT2`] || (st.valueTs[`${topic} MT1`] ?? -Infinity) >= (st.valueTs[`${topic} MT2`] ?? -Infinity);
}

/** A pose value [x, y, heading] (inches, radians), or null. */
export function poseOf(v: unknown): [number, number, number] | null {
  if (!Array.isArray(v) && !ArrayBuffer.isView(v)) return null;
  const a = v as ArrayLike<unknown>;
  if (a.length < 2) return null;
  const x = Number(a[0]);
  const y = Number(a[1]);
  const h = a.length > 2 ? Number(a[2]) : 0;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, y, Number.isFinite(h) ? h : 0];
}

/** Whether a pose is exactly (0, 0, 0): what the Limelight reports for a MegaTag it did not compute. */
export function isZeroPose(p: readonly number[] | null): boolean {
  return !!p && p[0] === 0 && p[1] === 0 && (p[2] ?? 0) === 0;
}

/** A pose in a topic's frame -> the drawing frame (Pedro inches, heading in radians).  S = field side (in). */
export function toPedroPose(p: readonly number[], frame: 'pedro' | 'ftc', S: number): [number, number, number] {
  const [x, y] = framePointToPedro(frame, S, p[0], p[1]);
  return [x, y, frameHeadingToPedro(frame, p[2] ?? 0)];
}

/** Distance (in) between two poses in the same frame. */
export function poseErrorIn(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** The store state the card reads (robot/store.ts). */
export interface MegaTagState {
  topics: TopicMap;
  values: Record<string, unknown>;
  valueTs: Record<string, number>;
  /** The link (absent: live). */
  status?: string;
  source?: string;
  notResponding?: boolean;
}

export type PoseState = 'fresh' | 'stale' | 'zero' | 'none';
/** Why a pose is stale: no target, an old capture, a frozen topic, or no live robot. */
export type StaleWhy = 'noTarget' | 'old' | 'frozen' | 'offline';

export interface StaleCheck {
  stale: boolean;
  why?: StaleWhy;
  /** The age that made it stale, or the capture age when known (ms). */
  ageMs?: number;
}

/**
 * The stale rule for a camera pose (see the file comment).  `now` is the robot clock (robotNowMs); 0 means unknown, and
 * then only the camera's no-target answer makes a pose stale.
 */
export function cameraPoseStale(st: MegaTagState, topic: string, now: number): StaleCheck {
  const validTopic = ghostValidTopic(st.topics, topic);
  if (validTopic) {
    const v = st.values[validTopic];
    if (v === false || v === 0) return { stale: true, why: 'noTarget' };
  }
  if (!(now > 0)) return { stale: false };
  let capAge: number | undefined;
  const capTopic = ghostCaptureAgeTopic(st.topics, topic);
  const cap = capTopic ? st.values[capTopic] : undefined;
  const capTs = capTopic ? st.valueTs[capTopic] : undefined;
  if (typeof cap === 'number' && Number.isFinite(cap) && capTs != null) capAge = Math.max(0, cap + (now - capTs));
  if (capAge != null && capAge >= MEGATAG_STALE_MS) return { stale: true, why: 'old', ageMs: capAge };
  const ts = st.valueTs[topic];
  if (ts != null) {
    const own = Math.max(0, now - ts);
    if (own >= MEGATAG_STALE_MS) return { stale: true, why: 'frozen', ageMs: own };
  }
  return { stale: false, ageMs: capAge };
}

/** One pose of the card. */
export interface PoseReading {
  slot: PoseSlot;
  topic: string;
  label: string;
  /** In the drawing frame (Pedro inches, radians); null when there is no value or it is all zero. */
  pose: [number, number, number] | null;
  state: PoseState;
  why?: StaleWhy;
  ageMs?: number;
  /** Position error against odometry (in), when both are drawn and this pose is fresh. */
  errorIn?: number;
  /** An old other-pose topic left by a MegaTag switch (drawn stale, never hidden). */
  leftover?: boolean;
  /** Robot time (ms) of this pose's value. */
  ts?: number;
}

export interface MegaTagReading {
  odometry?: PoseReading;
  /** The camera and fused poses, in legend order: MegaTag 2, MegaTag 1 (or the vision pose), fused, then leftovers. */
  poses: PoseReading[];
  /** MegaTag 1 publishes (fresh) while MegaTag 2 is absent, all zero, or stale. */
  mt2Missing: boolean;
}

const ORDER: Record<PoseSlot, number> = { odometry: 0, mt2: 1, mt1: 2, vision: 3, fused: 4 };

/**
 * Every pose of the card right now.  `frameSetting` is the Field widget's frame setting (the app default) for topics
 * that do not name their frame; S is the field side (in).
 */
export function readMegaTag(st: MegaTagState, found: MegaTagTopics, now: number, frameSetting: FrameSetting, S: number): MegaTagReading {
  const convert = (topic: string, raw: [number, number, number] | null) => (raw ? toPedroPose(raw, topicFrameOf(st.topics[topic], frameSetting), S) : null);

  // The other pose in use: the one that arrived last (a MegaTag switch leaves the old one behind).
  let current: string | undefined;
  for (const a of found.alts) {
    if (current === undefined || (st.valueTs[a] ?? -Infinity) > (st.valueTs[current] ?? -Infinity)) current = a;
  }
  const pair = megaTagPair(current);

  const camera = (topic: string, slot: PoseSlot, leftover = false): PoseReading => {
    const raw = poseOf(st.values[topic]);
    const base = { slot, topic, label: SLOT_LABEL[slot], ts: st.valueTs[topic], ...(leftover ? { leftover } : {}) };
    if (!raw) return { ...base, pose: null, state: 'none' };
    if (isZeroPose(raw)) return { ...base, pose: null, state: 'zero' };
    const s = cameraPoseStale(st, topic, now);
    return { ...base, pose: convert(topic, raw), state: s.stale ? 'stale' : 'fresh', why: s.why, ageMs: s.ageMs };
  };
  const slotOf = (n: 1 | 2 | null): PoseSlot => (n === 1 ? 'mt1' : n === 2 ? 'mt2' : 'vision');

  const poses: PoseReading[] = [];
  if (found.main) poses.push(camera(found.main, slotOf(pair.main)));
  if (current) {
    const alt = camera(current, slotOf(pair.alt));
    // A renamed other pose that names no MegaTag: both are "vision"; the legend tells them apart.
    if (alt.slot === 'vision' && found.main) alt.label = 'Other vision pose';
    poses.push(alt);
  }
  for (const a of found.alts) if (a !== current) poses.push(camera(a, slotOf(megaTagOfName(a)), true));

  // A robot at rest sends no new odometry or fused pose, so only a lost link makes these old.
  const offline = st.source !== 'replay' && ((st.status != null && st.status !== 'connected') || !!st.notResponding);
  const own = (raw: unknown): Pick<PoseReading, 'state' | 'why'> => (!raw ? { state: 'none' } : offline ? { state: 'stale', why: 'offline' } : { state: 'fresh' });

  let odometry: PoseReading | undefined;
  if (found.odometry) {
    const raw = poseOf(st.values[found.odometry]);
    odometry = { slot: 'odometry', topic: found.odometry, label: SLOT_LABEL.odometry, pose: convert(found.odometry, raw), ...own(raw), ts: st.valueTs[found.odometry] };
  }
  if (found.fused) {
    const raw = poseOf(st.values[found.fused]);
    poses.push({ slot: 'fused', topic: found.fused, label: SLOT_LABEL.fused, pose: convert(found.fused, raw), ...own(raw), ts: st.valueTs[found.fused] });
  }

  const odoPose = odometry?.pose;
  for (const p of poses) if (odoPose && p.pose && p.state === 'fresh' && !p.leftover) p.errorIn = poseErrorIn(p.pose, odoPose);
  poses.sort((a, b) => Number(!!a.leftover) - Number(!!b.leftover) || ORDER[a.slot] - ORDER[b.slot]);

  const live = poses.filter((p) => !p.leftover);
  const mt1 = live.find((p) => p.slot === 'mt1');
  const mt2 = live.find((p) => p.slot === 'mt2');
  const mt2Missing = !!mt1 && mt1.state === 'fresh' && (!mt2 || mt2.state !== 'fresh');
  return { odometry, poses, mt2Missing };
}

/** A heading this old (ms) makes the MegaTag 2 pose of a turning robot wrong (the robot library's own limit). */
export const HEADING_OLD_MS = 500;

/**
 * Whether a Limelight has accepted no robot heading for HEADING_OLD_MS while the robot code sends some: any
 * "<camera>/headingAgeMs" (the Limelight adapter, only after the first limelightHeading call), judged by the library's
 * "<camera>/headingNotTaken" where it sends one (the age alone also passes the limit with a camera that answers slowly but
 * accepts every heading). Never for an old value, a
 * stopped OpMode, or a camera whose status already says that it is stopped or disconnected.
 */
export function headingNotTaken(st: MegaTagState & { opModeState?: { state: string } | null }, now: number): boolean {
  if (st.opModeState?.state !== 'INIT' && st.opModeState?.state !== 'RUNNING') return false;
  return Object.keys(st.topics).some((name) => {
    if (!name.endsWith('/headingAgeMs')) return false;
    const age = st.values[name];
    const status = st.values[name.replace(/headingAgeMs$/, 'status')];
    const said = st.values[name.replace(/headingAgeMs$/, 'headingNotTaken')];
    return typeof age === 'number' && (typeof said === 'boolean' ? said : age > HEADING_OLD_MS) && now - (st.valueTs[name] ?? -Infinity) < MEGATAG_STALE_MS && status !== 'DISCONNECTED' && status !== 'STOPPED';
  });
}

/** One error sample to add to robot/history.ts. */
export interface ErrorSample {
  series: string;
  tSec: number;
  value: number;
}

/** A pose value this much older (ms) than the last one added means the robot restarted its clock (robot/history.ts). */
export const CLOCK_BACK_MS = 5000;

/**
 * The error samples that are new since `last` (series -> robot ms of the pose value last added), one per fresh pose
 * with an error, timed at its pose value; `last` is updated in place.  A value far older than the last one (a robot
 * that restarted its clock, or a reconnect) starts the series over instead of waiting for the old time.
 */
export function newErrorSamples(reading: MegaTagReading, last: Map<string, number>): ErrorSample[] {
  const out: ErrorSample[] = [];
  for (const p of reading.poses) {
    if (p.leftover || p.errorIn == null || p.ts == null || p.slot === 'odometry') continue;
    const series = ERROR_SERIES[p.slot];
    const prev = last.get(series);
    if (out.some((o) => o.series === series) || (prev != null && prev >= p.ts && prev - p.ts <= CLOCK_BACK_MS)) continue;
    last.set(series, p.ts);
    out.push({ series, tSec: p.ts / 1000, value: p.errorIn });
  }
  return out;
}

/** "0.3 s" for an age in ms. */
export function ageText(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
}

/** A pose's state in words, for the legend and the map's accessible name. */
export function poseStateText(p: PoseReading): string {
  if (p.state === 'none') return 'No value yet';
  if (p.state === 'zero') return 'Not computed (all zero)';
  if (p.state === 'fresh') return p.slot === 'odometry' ? 'Reference' : 'Fresh';
  if (p.why === 'noTarget') return 'Stale: no target in view';
  if (p.why === 'offline') return 'Last value';
  if (p.why === 'old') return `Stale: ${ageText(p.ageMs ?? 0)} old`;
  return `Stale: no update for ${ageText(p.ageMs ?? 0)}`;
}

// ------------------------------------------------------------------------------------------------ map labels

/** A map label to place: its marker's center (px) and the text width (px). */
export interface LabelItem {
  x: number;
  y: number;
  w: number;
  /** The first direction to try: 0 = right, then counter-clockwise in eighths (1 = up right, 2 = up, ... 7 = down right). */
  prefer: number;
}

/** A placed label: its box (px; the text starts at left, its baseline is top + LABEL_BASELINE). */
export interface PlacedLabel {
  left: number;
  top: number;
}

/** Label box height and baseline (px) for 12 px text, and the half size of a marker's box. */
export const LABEL_H = 15;
export const LABEL_BASELINE = 11.5;
const MARKER_HALF = 9;
const DIRS: readonly [number, number][] = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];
const RADII = [10, 22, 36, 52];

function overlaps(a: { l: number; t: number; w: number; h: number }, b: { l: number; t: number; w: number; h: number }, pad = 2): boolean {
  return a.l < b.l + b.w + pad && b.l < a.l + a.w + pad && a.t < b.t + b.h + pad && b.t < a.t + a.h + pad;
}

/**
 * Places each label next to its marker on a side x side map: its preferred direction first, then the other seven, at
 * growing distances, where it stays inside the map and clear of every marker and every label placed before it.  A
 * label with no free place is left out (null); the legend still names every pose.
 */
export function placeMapLabels(items: readonly LabelItem[], side: number): (PlacedLabel | null)[] {
  const markers = items.map((it) => ({ l: it.x - MARKER_HALF, t: it.y - MARKER_HALF, w: MARKER_HALF * 2, h: MARKER_HALF * 2 }));
  const placed: { l: number; t: number; w: number; h: number }[] = [];
  return items.map((it) => {
    for (const r of RADII) {
      for (let i = 0; i < DIRS.length; i++) {
        const [ux, uy] = DIRS[(((it.prefer + i) % 8) + 8) % 8];
        const l = ux > 0 ? it.x + r : ux < 0 ? it.x - r - it.w : it.x - it.w / 2;
        const t = uy < 0 ? it.y - r - LABEL_H : uy > 0 ? it.y + r : it.y - LABEL_H / 2;
        const box = { l, t, w: it.w, h: LABEL_H };
        if (l < 2 || t < 2 || l + it.w > side - 2 || t + LABEL_H > side - 2) continue;
        if (markers.some((m) => overlaps(box, m, 0)) || placed.some((p) => overlaps(box, p))) continue;
        placed.push(box);
        return { left: l, top: t };
      }
    }
    return null;
  });
}

/** Poses this close together (inches) share one map label instead of four labels fighting over one spot. */
export const SAME_SPOT_IN = 1;

/**
 * One map label for all the drawn poses ("4 poses within 1 in") when every pose is within SAME_SPOT_IN inches of every
 * other, so their labels do not pile up around one point; null when they are apart or fewer than two.
 */
export function combinedMapLabel(poses: readonly (readonly number[])[]): string | null {
  if (poses.length < 2) return null;
  for (let i = 0; i < poses.length; i++) {
    for (let j = i + 1; j < poses.length; j++) {
      if (Math.hypot(poses[i][0] - poses[j][0], poses[i][1] - poses[j][1]) > SAME_SPOT_IN) return null;
    }
  }
  return `${poses.length} poses within ${SAME_SPOT_IN} in`;
}

// ------------------------------------------------------------------------------------------------ empty state

/** The card's state while the robot sends no camera pose (megaTagTopics found no main or other pose). */
export interface MegaTagEmpty {
  /** true while the robot sends what the camera sees (tx, ty, a target flag, or tags) but no pose. */
  aimOnly: boolean;
  title: string;
  /** Why the card is empty and what sends the pose (the Show me how button gives the code). */
  hint: string;
}

/** The roles of a camera's aim values: a robot that sends these aims from the camera without a field pose. */
const AIM_ROLES: readonly string[] = ['tx', 'ty', 'ta', 'visionValid', 'tagIds', 'tagCount', 'tagId'];

/** Whether the robot sends what a camera sees (by role, else the Limelight's older names) but no pose. */
export function sendsAimOnly(topics: TopicMap): boolean {
  for (const name in topics) {
    const role = roleMetaOf(topics[name]).role;
    if (typeof role === 'string' && AIM_ROLES.includes(role)) return true;
  }
  return ['Limelight/tx', 'Limelight/ty', 'Limelight/valid'].some((n) => topics[n] !== undefined);
}

/**
 * The empty state's words: the card needs the camera's pose on the field (role visionPose), which the Limelight adapter
 * sends only while the camera sees AprilTags.  A robot that aims from tx and ty alone sends none, so it is told so.
 */
export function megaTagEmptyState(topics: TopicMap): MegaTagEmpty {
  const aimOnly = sendsAimOnly(topics);
  const needs = "This card needs the camera's pose on the field (role visionPose), which the Limelight adapter sends while the camera sees AprilTags.";
  return {
    aimOnly,
    title: 'No MegaTag pose from the robot yet',
    hint: aimOnly
      ? `The robot sends what the camera sees, such as tx and ty, but no camera pose. ${needs} Code that aims from tx and ty alone sends no pose.`
      : `${needs} Start an OpMode that sends it.`,
  };
}
