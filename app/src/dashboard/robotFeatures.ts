// Robot features found in the robot's topics, by role (DEFAULT-TABS-SPEC §7.1).  A feature names data the robot
// sends that has its own cards in the Tuning tab of the default layout (and, in generation 1 layouts, in the other
// tabs).  defaultLayout.detectRobotFeatures() adds the features found in the tunables (a flywheel's gains, a shot
// table) to these.
//
// Pure (no React, no store, no DOM), so tests/robotFeatures.test.mjs runs it in node: keep the runtime imports
// relative, with the .ts suffix.
import { resolveRoleTopic, roleGroups, type TopicInfo } from '../../shared/protocol.ts';
import { shooterGroup, topicGroup, visionGroups } from '../robot/roles.ts';

/**
 * Things a robot can send that have their own cards in the default layout.  The names are saved in each layout's
 * generation record (layoutRev.ts), so never rename them.
 */
export const ALL_FEATURES = [
  'choosers',
  'camera',
  'shooterSpeed',
  'atSpeed',
  'range',
  'flywheel',
  'shotTable',
  'llValid',
  'llStatus',
  'llAngles',
  'limelight',
] as const;
export type RobotFeature = (typeof ALL_FEATURES)[number];

export function isRobotFeature(x: unknown): x is RobotFeature {
  return typeof x === 'string' && (ALL_FEATURES as readonly string[]).includes(x);
}

/** The saved feature names that this app version knows (unknown or misspelled names are dropped). */
export function knownFeatures(names: Iterable<unknown>): Set<RobotFeature> {
  const out = new Set<RobotFeature>();
  for (const n of names) if (isRobotFeature(n)) out.add(n);
  return out;
}

/**
 * The features in the robot's topics (and its camera count, hello.cameras): each one by role, through
 * resolveRoleTopic(), so it also finds the older names (ROLE_FALLBACK_NAMES) of robots without roles.
 * - shooterSpeed: a 'measured' topic (or Shooter/VelocityTps); atSpeed: 'atTarget'; range: 'targetRange'
 * - llValid: 'visionValid'; llStatus: 'visionStatus'; llAngles: 'tx'
 * - limelight: a camera group (a topic with a vision role and a group), or any name under Limelight/ (the Limelight
 *   widget reads by that prefix)
 * - camera: a camera in hello.cameras, a camera group, or a Limelight
 * - choosers: a topic of kind 'chooser'
 * - flywheel: a mechanism group the robot code declares a flywheel (describe("flywheel", ...)), under any name, else
 *   one named like a shooter ("Launcher"; shooterGroup), or the older name Shooter/VelocityTps.  Not any 'measured'
 *   topic: an arm or a lift is not a flywheel (it keeps the PID tuner).  Flywheel gains in the tunables count too
 *   (detectRobotFeatures).
 */
export function topicFeatures(topics: Record<string, TopicInfo>, cameraCount = 0): Set<RobotFeature> {
  const out = new Set<RobotFeature>();
  const has = (role: string) => resolveRoleTopic(topics, role) !== undefined;
  if (has('measured')) out.add('shooterSpeed');
  if (has('atTarget')) out.add('atSpeed');
  if (has('targetRange')) out.add('range');
  if (has('visionValid')) out.add('llValid');
  if (has('visionStatus')) out.add('llStatus');
  if (has('tx')) out.add('llAngles');
  const cameraGroups = visionGroups(topics).length > 0;
  let limelightNames = false;
  for (const name in topics) {
    if (name.startsWith('Limelight/')) limelightNames = true;
    if (topics[name]?.kind === 'chooser') out.add('choosers');
  }
  if (cameraGroups || limelightNames) out.add('limelight');
  if (cameraCount > 0 || cameraGroups || limelightNames) out.add('camera');
  if (Object.hasOwn(topics, 'Shooter/VelocityTps') || shooterGroup(topics) !== undefined) out.add('flywheel');
  return out;
}

/**
 * What the notes call the mechanism behind an at-speed or flywheel card: its group as the team named it ("Arm"),
 * 'shooter' for the older Shooter/ names and for flywheel gains with no group, or 'mechanism' for an at-target topic
 * with no group.
 */
export function mechanismNoun(topics: Record<string, TopicInfo>, feature: 'atSpeed' | 'flywheel'): string {
  let group: string | undefined;
  if (feature === 'flywheel') group = shooterGroup(topics) ?? 'shooter';
  else {
    const name = resolveRoleTopic(topics, 'atTarget');
    group = roleGroups(topics, ['atTarget'])[0] ?? (name ? topicGroup(topics, name) : undefined);
  }
  if (!group?.trim()) return 'mechanism';
  return group.toLowerCase() === 'shooter' ? 'shooter' : group;
}
