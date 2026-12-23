// The default Tuning tab's "At speed" card, in the words of the mechanism it found: "Shooter: at speed", or "Arm: at
// target" for a mechanism that moves to a position.  The layout keeps the card's own title and texts, so saved layouts
// get these words too, and a title or text the user typed stays.
// Pure (no React, no store), so node tests can load it: keep the runtime imports relative, with the .ts suffix.
import type { TopicInfo } from '../../shared/protocol.ts';
import { shooterGroup, topicGroup } from '../robot/roles.ts';
import { speedTargetFor } from '../widgets/basic/speedIdle.ts';
import { isEmptyValue, readRoles } from './roleBind.ts';

export const AT_SPEED_TITLE = 'At speed';
export const AT_SPEED_TEXT = 'AT SPEED';
const AT_TARGET_TEXT = 'AT TARGET';

type Topics = Record<string, TopicInfo>;

/** true when a config finds its topic by the at-target role. */
function bindsAtTarget(config: Record<string, unknown> | undefined): boolean {
  return readRoles(config).some((b) => b.key === 'topic' && b.bind === 'mechanism' && b.role === 'atTarget');
}

/** true for a flywheel or a roller; false for a mechanism that moves to a position, or one that does not say. */
function turnsAtSpeed(topics: Topics, topic: string): boolean {
  return topicGroup(topics, topic)?.toLowerCase() === shooterGroup(topics)?.toLowerCase() || speedTargetFor(topics, topic) !== undefined;
}

/** The title the card shows for the at-target topic it found, or undefined to show its own. */
export function atTargetTitle(inst: { type: string; title: string; config?: Record<string, unknown> }, topics: Topics, topic: unknown): string | undefined {
  if (inst.type !== 'boolean-box' || inst.title !== AT_SPEED_TITLE || typeof topic !== 'string' || !topics[topic]) return undefined;
  if (!isEmptyValue('topic', inst.config?.topic) || !bindsAtTarget(inst.config)) return undefined;
  const group = topicGroup(topics, topic);
  return group ? `${group}: ${turnsAtSpeed(topics, topic) ? 'at speed' : 'at target'}` : undefined;
}

/** The card's text when true: "AT SPEED" becomes "AT TARGET" for a mechanism that moves to a position. */
export function atTargetText(config: { topic: string; trueText?: string }, topics: Topics): string | undefined {
  if (config.trueText !== AT_SPEED_TEXT || !topics[config.topic] || !bindsAtTarget(config as Record<string, unknown>)) return config.trueText;
  return turnsAtSpeed(topics, config.topic) ? AT_SPEED_TEXT : AT_TARGET_TEXT;
}
