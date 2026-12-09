// The Fusion card's data (VISION-TOOLS-SPEC §3.4 and §4.5; item 7c plan S25, amendment W14-e): every pose estimator the
// robot publishes, found by role, and each one's mode, latest decision, counts per reason, would-be correction, and std
// devs; plus the timeline of accepted and rejected frames, built from the growth of the counts.  Pure: the only runtime
// import is shared/protocol.ts (with its .ts suffix), so node tests load this file; FusionCard.tsx reads the store.
//
// Topics (KineticPoseEstimator.send(), one estimator per name):
//   Field/<name>        role fusedPose        the fused pose (meta.group = name)
//   <name>/decision     role visionDecision   the latest frame's reason name ("accepted", "jump", ...)
//   <name>/counts       number[]              frames per reason, indexed like REASONS below
//   <name>/correction   [dx, dy, dHeading]    this loop's would-be correction (in, in, rad)
//   <name>/mode         "shadow" or "apply"   (library 1.9.0 and later)
//   <name>/stdDevs      [vision x, y, heading, odometry x, y, heading] (in, in, rad; library 1.9.0 and later)
// An estimator is found by its visionDecision topic, or by a fusedPose topic whose estimator leaves exist (the decision
// topic appears only after the first vision frame), never by the name "Fused": a team can name it anything.
//
// The page's layout rule (visionPageLayout) lives here too, so a node test can check it without React.
import { roleMetaOf, type TopicInfo } from '../../../shared/protocol.ts';

type TopicMap = Record<string, TopicInfo>;

/** The estimator's reason names, in the order of its counts array (KineticPoseEstimator.reasonName). */
export const REASONS = [
  'accepted',
  'noTags',
  'stale',
  'tooOldForBuffer',
  'outOfOrder',
  'jump',
  'spinning',
  'moving',
  'lowArea',
  'tagNotAllowed',
  'highStdDev',
  'outOfField',
  'rateLimit',
  'disabled',
] as const;
export type ReasonName = (typeof REASONS)[number];

/** A reason in words, capitalized for a label. */
export const REASON_LABEL: Record<ReasonName, string> = {
  accepted: 'Accepted',
  noTags: 'No tags',
  stale: 'Stale',
  tooOldForBuffer: 'Too old for the buffer',
  outOfOrder: 'Out of order',
  jump: 'Jump',
  spinning: 'Spinning',
  moving: 'Moving',
  lowArea: 'Low area',
  tagNotAllowed: 'Tag not allowed',
  highStdDev: 'High std dev',
  outOfField: 'Out of field',
  rateLimit: 'Rate limit',
  disabled: 'Disabled',
};

/** What each reason means, for a tooltip (KineticPoseEstimator's constants). */
export const REASON_HINT: Record<ReasonName, string> = {
  accepted: 'The frame was used.',
  noTags: 'The frame saw no tags.',
  stale: 'The frame was older than maxAgeMs.',
  tooOldForBuffer: 'The frame was older than the odometry buffer, or its capture time was on another clock.',
  outOfOrder: 'The frame was captured at or before a frame already accepted.',
  jump: 'The frame was farther than maxJumpIn from the fused pose.',
  spinning: 'The robot turned faster than maxSpinDegPerSec around the capture.',
  moving: 'The robot drove faster than maxSpeedInPerSec around the capture.',
  lowArea: 'The target area was under minArea.',
  tagNotAllowed: 'A tag in view was not in allowedTags.',
  highStdDev: 'A single tag beyond maxRangeIn, or std devs that cannot be used.',
  outOfField: 'The pose was outside the field bounds, or not a number.',
  rateLimit: 'The frame came sooner than minIntervalMs after the last accepted frame.',
  disabled: 'The estimator is disabled (enabled(false)), so every frame is refused.',
};

/** The leaves every estimator publishes (any one of them marks a fusedPose topic as an estimator's). */
const LEAVES = ['decision', 'counts', 'correction', 'mode', 'stdDevs'] as const;

export interface EstimatorTopics {
  /** The estimator's name (KineticPoseEstimator's constructor argument). */
  name: string;
  /** Its fused pose topic (role fusedPose), when published. */
  pose?: string;
  decision?: string;
  counts?: string;
  correction?: string;
  mode?: string;
  stdDevs?: string;
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The estimator a topic belongs to: its meta.group, else `fallback` (a name taken from the topic name). */
function ownerOf(t: TopicInfo, fallback: string): string {
  const g = roleMetaOf(t).group;
  return typeof g === 'string' && g.trim() ? g.trim() : fallback;
}

/** Every estimator the robot publishes, by role (visionDecision, or fusedPose with estimator leaves), sorted A-Z. */
export function fusionEstimators(topics: TopicMap): EstimatorTopics[] {
  const found = new Map<string, EstimatorTopics>();
  const entry = (name: string): EstimatorTopics => {
    const key = name.toLowerCase();
    let e = found.get(key);
    if (!e) found.set(key, (e = { name }));
    return e;
  };
  const leavesOf = (name: string) => LEAVES.some((l) => Object.hasOwn(topics, `${name}/${l}`));
  for (const n in topics) {
    const role = roleMetaOf(topics[n]).role;
    if (role === 'visionDecision') {
      const fallback = n.endsWith('/decision') ? n.slice(0, -'/decision'.length) : n.includes('/') ? n.slice(0, n.indexOf('/')) : n;
      const name = ownerOf(topics[n], fallback);
      if (!name) continue;
      const e = entry(name);
      if (!e.decision || n === `${e.name}/decision`) e.decision = n;
    } else if (role === 'fusedPose') {
      const fallback = n.startsWith('Field/') ? n.slice('Field/'.length) : n;
      const name = ownerOf(topics[n], fallback);
      if (!name || !leavesOf(name)) continue;
      const e = entry(name);
      if (!e.pose || n === `Field/${e.name}`) e.pose = n;
    }
  }
  const out = [...found.values()];
  for (const e of out) {
    if (!e.decision && Object.hasOwn(topics, `${e.name}/decision`)) e.decision = `${e.name}/decision`;
    if (!e.pose) {
      const p = `Field/${e.name}`;
      if (Object.hasOwn(topics, p)) e.pose = p;
    }
    for (const l of ['counts', 'correction', 'mode', 'stdDevs'] as const) {
      const n = `${e.name}/${l}`;
      if (Object.hasOwn(topics, n)) e[l] = n;
    }
  }
  return out.sort((a, b) => (sameName(a.name, b.name) ? 0 : a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1));
}

/** Whether the robot publishes any pose estimator (the Fusion card's rule on the Vision page). */
export function hasEstimator(topics: TopicMap): boolean {
  return fusionEstimators(topics).length > 0;
}

/** The topics a reading needs, in a fixed order (for a store selector). */
export function estimatorTopicList(e: EstimatorTopics): string[] {
  return [e.decision, e.counts, e.correction, e.mode, e.stdDevs].filter((t): t is string => !!t);
}

// ------------------------------------------------------------------------------------------------ values

export type FusionMode = 'shadow' | 'apply';
export type Triple = [number, number, number];

export interface FusionStdDevs {
  /** Vision x, y (in) and heading (rad): the latest accepted frame's, or the base ones before one. */
  vision: Triple;
  /** Odometry x, y (in) and heading (rad), when the estimator sends them. */
  odometry: Triple | null;
}

export interface FusionReading {
  /** Null when the robot does not send it (a library before 1.9.0). */
  mode: FusionMode | null;
  /** The latest frame's reason name, or null before the first frame. */
  decision: string | null;
  /** Frames per reason (REASONS order, at least REASONS.length entries), or null when not sent. */
  counts: number[] | null;
  total: number;
  accepted: number;
  rejected: number;
  /** This loop's would-be correction (in, in, rad), or null when not sent. */
  correction: Triple | null;
  /** Null when the robot does not send them (a library before 1.9.0). */
  stdDevs: FusionStdDevs | null;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** "shadow" or "apply" (any case; 0 and 1 as the estimator's constants), else null. */
export function parseMode(v: unknown): FusionMode | null {
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    return s === 'shadow' || s === 'apply' ? s : null;
  }
  if (v === 0) return 'shadow';
  if (v === 1) return 'apply';
  return null;
}

/** A counts array: REASONS.length entries or more, each a whole number of 0 or more (anything else counts 0). */
export function parseCounts(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null;
  const n = Math.max(v.length, REASONS.length);
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const x = v[i];
    out[i] = finite(x) && x > 0 ? Math.floor(x) : 0;
  }
  return out;
}

function triple(v: unknown, at: number): Triple | null {
  if (!Array.isArray(v) || v.length < at + 3) return null;
  const a = v[at], b = v[at + 1], c = v[at + 2];
  return finite(a) && finite(b) && finite(c) ? [a, b, c] : null;
}

/** [vision x, y, heading, odometry x, y, heading]; the odometry part is optional. */
export function parseStdDevs(v: unknown): FusionStdDevs | null {
  const vision = triple(v, 0);
  return vision ? { vision, odometry: triple(v, 3) } : null;
}

/** One estimator's values from the store's value map. */
export function readFusion(values: Record<string, unknown>, e: EstimatorTopics): FusionReading {
  const counts = e.counts ? parseCounts(values[e.counts]) : null;
  const total = counts ? counts.reduce((a, b) => a + b, 0) : 0;
  const accepted = counts ? counts[0] : 0;
  const d = e.decision ? values[e.decision] : undefined;
  return {
    mode: e.mode ? parseMode(values[e.mode]) : null,
    decision: typeof d === 'string' && d.trim() ? d.trim() : null,
    counts,
    total,
    accepted,
    rejected: total - accepted,
    correction: e.correction ? triple(values[e.correction], 0) : null,
    stdDevs: e.stdDevs ? parseStdDevs(values[e.stdDevs]) : null,
  };
}

/** A known reason name, else null. */
export function reasonOf(name: string | null | undefined): ReasonName | null {
  if (!name) return null;
  const i = (REASONS as readonly string[]).indexOf(name);
  return i < 0 ? null : REASONS[i];
}

/** A decision in words: the reason's label, else the name as sent, else "No frames yet". */
export function decisionLabel(name: string | null | undefined): string {
  if (!name) return 'No frames yet';
  const r = reasonOf(name);
  return r ? REASON_LABEL[r] : name;
}

export interface CountBar {
  reason: ReasonName;
  label: string;
  count: number;
  /** count / the largest count (0 to 1), the bar's length. */
  share: number;
}

/** The bars of the counts chart: Accepted always, then every reason with a count, in REASONS order. */
export function countBars(counts: readonly number[] | null): CountBar[] {
  const c = counts ?? [];
  const max = Math.max(1, ...REASONS.map((_, i) => c[i] ?? 0));
  const out: CountBar[] = [];
  REASONS.forEach((reason, i) => {
    const count = c[i] ?? 0;
    if (i === 0 || count > 0) out.push({ reason, label: REASON_LABEL[reason], count, share: count / max });
  });
  return out;
}

// ------------------------------------------------------------------------------------------------ timeline

/** Frames that arrived between two counts samples. */
export interface FrameEvent {
  /** When the counts grew (laptop's robot clock, ms). */
  tMs: number;
  accepted: number;
  rejected: number;
  /** New frames per reason (REASONS order). */
  perReason: number[];
}

/**
 * The frames between two counts samples, or null when nothing grew.  A count that went down means the estimator
 * restarted (the robot code started again), so the new counts are all new frames.
 */
export function frameEvent(prev: readonly number[] | null, next: readonly number[] | null, tMs: number): FrameEvent | null {
  if (!next || !prev) return null;
  const restarted = next.some((v, i) => v < (prev[i] ?? 0));
  const perReason = REASONS.map((_, i) => Math.max(0, (next[i] ?? 0) - (restarted ? 0 : (prev[i] ?? 0))));
  const accepted = perReason[0];
  const rejected = perReason.reduce((a, b) => a + b, 0) - accepted;
  if (accepted + rejected === 0) return null;
  return { tMs, accepted, rejected, perReason };
}

/** The events still inside the window ending at nowMs (oldest first), plus `e` when given. */
export function keepEvents(events: readonly FrameEvent[], e: FrameEvent | null, nowMs: number, windowMs: number): FrameEvent[] {
  const out = events.filter((x) => x.tMs > nowMs - windowMs && x.tMs <= nowMs + 1000);
  if (e) out.push(e);
  return out;
}

export interface TimelineBucket {
  /** Seconds before now at the bucket's start and end (start > end). */
  fromSec: number;
  toSec: number;
  accepted: number;
  rejected: number;
  /** Rejected frames per reason, largest first (no Accepted entry). */
  reasons: { reason: ReasonName; label: string; count: number }[];
}

/** The window split into `n` equal buckets, oldest first. */
export function timelineBuckets(events: readonly FrameEvent[], nowMs: number, windowMs: number, n: number): TimelineBucket[] {
  const step = windowMs / n;
  const buckets = Array.from({ length: n }, (_, i) => ({
    fromSec: ((n - i) * step) / 1000,
    toSec: ((n - i - 1) * step) / 1000,
    accepted: 0,
    rejected: 0,
    per: new Array<number>(REASONS.length).fill(0),
  }));
  for (const e of events) {
    const ago = nowMs - e.tMs;
    if (ago >= windowMs || ago < -1000) continue;
    const i = Math.min(n - 1, Math.max(0, n - 1 - Math.floor(Math.max(0, ago) / step)));
    const b = buckets[i];
    b.accepted += e.accepted;
    b.rejected += e.rejected;
    for (let r = 1; r < REASONS.length; r++) b.per[r] += e.perReason[r] ?? 0;
  }
  return buckets.map((b) => ({
    fromSec: b.fromSec,
    toSec: b.toSec,
    accepted: b.accepted,
    rejected: b.rejected,
    reasons: REASONS.map((reason, i) => ({ reason, label: REASON_LABEL[reason], count: b.per[i] }))
      .filter((x) => x.reason !== 'accepted' && x.count > 0)
      .sort((a, b2) => b2.count - a.count),
  }));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const secText = (s: number) => (Number.isInteger(s) ? String(s) : s.toFixed(1));

/** A bucket in words: "8 to 6 s ago: 12 accepted, 3 rejected (jump 2, stale 1)", or "...: no frames". */
export function bucketText(b: TimelineBucket): string {
  const when = b.toSec === 0 ? `Last ${secText(b.fromSec)} s` : `${secText(b.fromSec)} to ${secText(b.toSec)} s ago`;
  if (b.accepted + b.rejected === 0) return `${when}: no frames`;
  const why = b.reasons.map((r) => `${r.label.toLowerCase()} ${r.count}`).join(', ');
  return `${when}: ${b.accepted} accepted, ${b.rejected} rejected${why ? ` (${why})` : ''}`;
}

/** The whole window in words, for the timeline's summary line. */
export function timelineSummary(buckets: readonly TimelineBucket[], windowSec: number): string {
  const acc = buckets.reduce((a, b) => a + b.accepted, 0);
  const rej = buckets.reduce((a, b) => a + b.rejected, 0);
  if (acc + rej === 0) return `No frames in the last ${windowSec} s.`;
  return `Last ${windowSec} s: ${plural(acc, 'frame')} accepted and ${plural(rej, 'frame')} rejected.`;
}

// ------------------------------------------------------------------------------------------------ text

/** A distance std dev in inches, such as "8.00 in" (under 10) or "12.3 in". */
export function inchesText(v: number): string {
  return `${v.toFixed(v < 10 ? 2 : 1)} in`;
}

/** A heading std dev in radians with degrees, such as "0.500 rad (28.6°)" (under 1) or "1.50 rad (85.9°)". */
export function radiansText(v: number): string {
  return `${v.toFixed(v < 1 ? 3 : 2)} rad (${((v * 180) / Math.PI).toFixed(1)}°)`;
}

// ------------------------------------------------------------------------------------------------ page layout

export interface VisionPageLayout {
  /** The page-sized state panel: "not connected", "no camera or vision", or none. */
  state: 'notConnected' | 'empty' | null;
  /** The card grid shows (cards, the Tools card, or both). */
  grid: boolean;
  /** The Tools card shows in the grid. */
  tools: boolean;
}

/**
 * The Vision page's layout (amendment W14-b).  With no card for this robot, the page shows its state panel (not
 * connected, or connected with no camera or vision), and the Tools card stays below it while any tool exists, since the
 * tools work offline.  With a card (a live robot, or competition mode's Limelight card), the grid shows as before.
 */
export function visionPageLayout(live: boolean, cardCount: number, toolCount: number): VisionPageLayout {
  const tools = toolCount > 0;
  return {
    state: cardCount > 0 ? null : live ? 'empty' : 'notConnected',
    grid: cardCount > 0 || tools,
    tools,
  };
}
