// The shot table card's settings, and its topics found by role.
import { SHOT_TABLE_DEFAULTS, type ShotTableConfig } from '../../tuning/shotTable';
import { useShooterTopic } from '../../tuning/shooterTopics';

/** The shot table card's settings: the shared table settings plus the mechanism group its topics are found in. */
export interface ShotTableWidgetConfig extends ShotTableConfig {
  /** The mechanism group whose range, target, and actual topics are found by role ('' or absent = the shooter's). */
  group?: string;
  /** The advisory fit drawn over the chart (absent = off). */
  fit?: FitMode;
}

/** The fit overlay: none, a line, or a quadratic curve. */
export type FitMode = 'off' | 'linear' | 'quadratic';

/**
 * The table settings with the topics found by role in the chosen mechanism group.  With no group chosen the table
 * hook finds them itself (automatic: the shooter's group); a topic found here reaches it as a chosen name.
 */
export function useGroupTopics(raw: ShotTableWidgetConfig): ShotTableConfig {
  const group = (raw.group ?? '').trim();
  const d = SHOT_TABLE_DEFAULTS;
  const range = useShooterTopic(group ? (raw.rangeTopic ?? d.rangeTopic) : '', d.rangeTopic, 'range', group);
  const target = useShooterTopic(group ? (raw.targetTopic ?? d.targetTopic) : '', d.targetTopic, 'target', group);
  const actual = useShooterTopic(group ? (raw.actualTopic ?? d.actualTopic) : '', d.actualTopic, 'actual', group);
  if (!group) return raw;
  return { ...raw, rangeTopic: range.name, targetTopic: target.name, actualTopic: actual.name };
}
