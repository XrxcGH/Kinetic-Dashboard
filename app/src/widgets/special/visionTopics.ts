// Which topics a vision card reads (the Limelight readout, the Camera widget's target marker, and the Shooter page):
// by ROLE within the camera's group first (API-DESIGN section 4), then the names older robot code and the simulator
// publish under the prefix ("Limelight/tx", ...).  Pure: runtime imports are relative and .ts-suffixed, so node tests can
// load this file; the widgets import it.
import { findTopicByRole, roleGroups, roleMetaOf, type RoleName } from '../../../shared/protocol.ts';
import { VISION_ROLES, groupOfPrefix, type TopicMap } from '../../robot/roles.ts';

/** The vision card's built-in prefix (LIMELIGHT_DEFAULTS.prefix).  With this prefix the card may find another camera. */
export const BUILTIN_VISION_PREFIX = 'Limelight/';

/** Whether a camera or group name is the Limelight's (the library names it "Limelight"). */
export function isLimelightName(name: string | undefined): boolean {
  return !!name && /limelight/i.test(name);
}

export type VisionLeaf =
  | 'valid'
  | 'tx'
  | 'ty'
  | 'ta'
  | 'fps'
  | 'range'
  | 'tags'
  | 'tagCount'
  | 'status'
  | 'latency'
  | 'stdDevs'
  | 'captureAge'
  | 'pipeline'
  | 'pose'
  | 'altPose';

/**
 * Each value the card reads: its role, and the names to try when no topic has the role: `names` under the prefix
 * ("<prefix>tx"), or for a pose `fieldNames` after "Field/<group>" (KineticVision publishes a camera's poses as
 * "Field/<name>" and "Field/<name> MT1", not under its prefix).
 */
export const VISION_LEAVES: readonly { leaf: VisionLeaf; role: RoleName; names: readonly string[]; fieldNames?: readonly string[] }[] = [
  { leaf: 'valid', role: 'visionValid', names: ['valid'] },
  { leaf: 'tx', role: 'tx', names: ['tx'] },
  { leaf: 'ty', role: 'ty', names: ['ty'] },
  { leaf: 'ta', role: 'ta', names: ['ta'] },
  { leaf: 'fps', role: 'fps', names: ['fps'] },
  { leaf: 'range', role: 'targetRange', names: ['rangeIn'] },
  { leaf: 'tags', role: 'tagIds', names: ['tags'] },
  { leaf: 'tagCount', role: 'tagCount', names: ['tagCount'] },
  { leaf: 'status', role: 'visionStatus', names: ['status'] },
  // KineticVision's leaf is latencyMs; the simulator renames it to ageMs.
  { leaf: 'latency', role: 'latencyMs', names: ['latencyMs', 'ageMs'] },
  // KineticVision's detail leaves (VISION-TOOLS-SPEC §3.1): std devs [x, y, heading] (in, in, rad), the total frame age
  // (ms), and the active pipeline index.
  { leaf: 'stdDevs', role: 'visionStdDevs', names: ['stdDevs'] },
  { leaf: 'captureAge', role: 'visionCaptureAge', names: ['captureAgeMs'] },
  { leaf: 'pipeline', role: 'pipelineIndex', names: ['pipeline'] },
  // The camera's robot pose ("Field/<name>") and its other MegaTag pose ("Field/<name> MT1", or " MT2" when the main pose
  // is MegaTag 1).
  { leaf: 'pose', role: 'visionPose', names: [], fieldNames: [''] },
  { leaf: 'altPose', role: 'visionPoseAlt', names: [], fieldNames: [' MT1', ' MT2'] },
];

function sameName(a: string | undefined, b: string | undefined): boolean {
  return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
}

/**
 * The topic of every value the card reads for this prefix.  The group is the prefix without its slash ("Limelight/"
 * is group "Limelight"): each value is the topic with its role in that group, else the first published
 * "<prefix><leaf>" name, else "<prefix><leaf>" (not published yet; the card waits for it).
 */
export function visionLeafTopics(topics: TopicMap, prefix: string): Record<VisionLeaf, string> {
  const p = prefix ?? '';
  const group = groupOfPrefix(p);
  const out = {} as Record<VisionLeaf, string>;
  for (const { leaf, role, names, fieldNames } of VISION_LEAVES) {
    const byRole = group ? findTopicByRole(topics, role, group) : undefined;
    const tries = fieldNames ? fieldNames.map((n) => `Field/${group ?? ''}${n}`) : names.map((n) => p + n);
    out[leaf] = byRole ?? tries.find((n) => topics[n] !== undefined) ?? tries[0];
  }
  return out;
}

/** Which MegaTag a camera pose is: 1, 2, or unknown (null). */
export type MegaTagNumber = 1 | 2 | null;

/** The MegaTag a pose topic's name says ("Field/Limelight MT2" is 2), else null. */
export function megaTagOfName(name: string | undefined): MegaTagNumber {
  const m = /(?:^|[\s/])MT([12])\s*$/i.exec(name ?? '');
  return m ? (m[1] === '1' ? 1 : 2) : null;
}

/**
 * Which MegaTag the camera's main pose and its other pose are, from the other pose's name (the Limelight adapter names
 * it after the MegaTag it did not pick: "Field/<name> MT1" while the main pose is MegaTag 2, else "... MT2").  Without
 * another pose, or with a name that says neither, both are unknown (null).
 */
export function megaTagPair(altTopic: string | undefined): { main: MegaTagNumber; alt: MegaTagNumber } {
  const alt = megaTagOfName(altTopic);
  return { main: alt === 1 ? 2 : alt === 2 ? 1 : null, alt };
}

const READOUT_ROLES: readonly string[] = VISION_ROLES.filter((r) => r !== 'visionPose');

/**
 * The cameras the card can read (sorted): groups with a vision role other than the pose, so a camera that sends only a
 * robot pose (the Field widget's ghost) is not offered as a source.
 */
export function visionSourceGroups(topics: TopicMap): string[] {
  return roleGroups(topics, READOUT_ROLES).filter((g) => g.trim());
}

/**
 * The prefix the card reads.  Only the built-in "Limelight/" changes: when nothing is published under it and no
 * camera is called Limelight, the first other camera (visionSourceGroups) as "<group>/".  Any prefix the user typed
 * is kept as it is.
 */
export function autoVisionPrefix(topics: TopicMap, prefix: string): string {
  if ((prefix ?? '').trim() !== BUILTIN_VISION_PREFIX) return prefix;
  for (const name in topics) if (name.startsWith(BUILTIN_VISION_PREFIX)) return prefix;
  const groups = visionSourceGroups(topics);
  if (groups.some((g) => sameName(g, groupOfPrefix(BUILTIN_VISION_PREFIX)))) return prefix;
  return groups.length ? `${groups[0]}/` : prefix;
}

/** Whether the card has something to read for this prefix: a name under it, or a vision role in its group. */
export function hasVisionSource(topics: TopicMap, prefix: string): boolean {
  const p = (prefix ?? '').trim();
  if (!p) return false;
  for (const name in topics) if (name.startsWith(p)) return true;
  const group = groupOfPrefix(p);
  return visionSourceGroups(topics).some((g) => sameName(g, group));
}

/** The topics of a camera's target marker. */
export interface TargetTopics {
  tx: string;
  ty: string;
  valid: string;
}

/**
 * The tx, ty, and valid topics for a camera picture.  A topic set to its built-in name means automatic: the topic with
 * the role in the group named like the shown camera (case-insensitive), else the built-in name (the Limelight's).  Any
 * other value, including an empty one (no marker), is the user's and is kept.
 */
export function cameraTargetTopics(topics: TopicMap, cameraName: string | undefined, configured: TargetTopics, builtIn: TargetTopics): TargetTopics {
  const cam = cameraName?.trim() || undefined;
  const one = (value: string | undefined, def: string, role: RoleName): string => {
    const v = (value ?? '').trim();
    if (v !== def) return v;
    return (cam && findTopicByRole(topics, role, cam)) || def;
  };
  return {
    tx: one(configured.tx, builtIn.tx, 'tx'),
    ty: one(configured.ty, builtIn.ty, 'ty'),
    valid: one(configured.valid, builtIn.valid, 'visionValid'),
  };
}

/** The camera a tx topic belongs to: its meta.group, else "Limelight" for a "Limelight/..." name, else undefined. */
export function targetGroup(topics: TopicMap, txTopic: string): string | undefined {
  const tx = (txTopic ?? '').trim();
  const g = roleMetaOf(topics[tx]).group;
  if (typeof g === 'string' && g.trim()) return g.trim();
  return /^limelight\//i.test(tx) ? 'Limelight' : undefined;
}

/**
 * Whether a robot camera's picture draws the tx/ty marker.  A topic of a known camera draws only on that camera (the
 * Limelight's only on the Limelight); a topic of a group no robot camera is named after, or of no group, draws on any
 * camera (vision code on an unnamed webcam).
 */
export function targetOnCamera(topics: TopicMap, txTopic: string, cameraName: string | undefined, robotCameras: readonly string[]): boolean {
  const group = targetGroup(topics, txTopic);
  if (!group) return true;
  if (sameName(group, cameraName)) return true;
  if (isLimelightName(group)) return isLimelightName(cameraName);
  return !robotCameras.some((n) => sameName(n, group));
}
