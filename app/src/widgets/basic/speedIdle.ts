// A mechanism that turns at a speed (a flywheel, an intake roller) is off while its target speed is 0: "not at speed"
// would read as a fault then.  This finds the target topic that goes with an at-target topic.  Only for speeds: an arm or
// a lift at a target of 0 is at a position, not off.
// Pure (no React, no store), so tests/speedIdle.test.mjs runs it in node: keep the runtime imports relative, with the .ts
// suffix.
import { ROLE_FALLBACK_NAMES, findTopicByRole, roleMetaOf, type TopicInfo } from '../../../shared/protocol.ts';
import { SHOOTER_GROUP_HINT, topicGroup } from '../../robot/roles.ts';

const SPEED_UNITS = /\/\s*(s|sec|second|min|minute)$|^(rpm|rps|tps)$/i;

/** true when a mechanism's target is a speed: by its kind, else its units, else a group named like a shooter. */
function isSpeedTarget(t: TopicInfo, group: string): boolean {
  const m = roleMetaOf(t);
  const kind = m.mech?.type;
  if (kind) return kind === 'flywheel' || kind === 'roller';
  const units = (m.units ?? '').trim();
  return units ? SPEED_UNITS.test(units) : SHOOTER_GROUP_HINT.test(group);
}

/** The target speed topic of the at-target topic `name`, or undefined when it is not one or its mechanism has no speed. */
export function speedTargetFor(topics: Record<string, TopicInfo>, name: string | undefined): string | undefined {
  const t = name ? topics[name] : undefined;
  if (!t || !name) return undefined;
  const role = roleMetaOf(t).role;
  if (role ? role !== 'atTarget' : !ROLE_FALLBACK_NAMES.atTarget?.includes(name)) return undefined;
  const group = topicGroup(topics, name);
  if (!group) return undefined;
  const target =
    findTopicByRole(topics, 'setpoint', group) ??
    ROLE_FALLBACK_NAMES.setpoint?.find((n) => !!topics[n] && topicGroup(topics, n)?.toLowerCase() === group.toLowerCase());
  return target && isSpeedTarget(topics[target], group) ? target : undefined;
}

/** A target speed under this is a stop, in any unit (0.01 rps is 0.6 rpm). */
const OFF_BELOW = 0.01;

/** true when a target speed says the mechanism is off (a negative speed runs it in reverse; no value yet is not off). */
export function isOffSpeed(target: unknown): boolean {
  return typeof target === 'number' && Math.abs(target) < OFF_BELOW;
}
