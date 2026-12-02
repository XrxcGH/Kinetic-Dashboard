// Which topics a recording opens with on the plot: the shooter's measured speed and setpoint, and the battery voltage.
// Found by ROLE first (the meta.role and meta.group the recording's topic announcements carry, so any team's names
// work), with the same shooter-group and best-topic rules the live widgets use (robot/roles.ts), else by the names older
// robot code and the simulator publish.  Pure: the only runtime imports are roles.ts and shared/protocol.ts (with their
// .ts suffixes, so node tests can load this file).
import { findTopicByRole, type TopicInfo } from '../../../shared/protocol.ts';
import { shooterGroup, type TopicMap } from '../../robot/roles.ts';
import type { TopicStat } from './recording';

/** The subset of a TopicStat this module reads. */
export type SeriesStat = Pick<TopicStat, 'name' | 'role' | 'group'>;

/** Names a recording made before roles existed uses for the same three series, in plot order. */
export const LEGACY_PREFERRED = ['Shooter/VelocityTps', 'Shooter/TargetTps', 'Robot/Battery'] as const;

/** The recorded topics as a topic map that carries only what the role rules read (name, role, and group). */
function asTopicMap(stats: readonly SeriesStat[]): TopicMap {
  const map: TopicMap = {};
  for (const s of stats) {
    const info: TopicInfo = { name: s.name, type: 'double', writable: false };
    if (s.role !== undefined || s.group !== undefined) info.meta = { role: s.role, group: s.group } as TopicInfo['meta'];
    map[s.name] = info;
  }
  return map;
}

/**
 * The topics to plot first, at most three, in this order: the shooter group's 'measured' topic, its 'setpoint' topic,
 * and the 'batteryVolts' topic (any group).  Each one falls back to its legacy name (LEGACY_PREFERRED) when no topic
 * has the role, and is kept only when the recording has it.  Pass the plottable (numeric) topics.
 */
export function preferredSeries(stats: readonly SeriesStat[]): string[] {
  const topics = asTopicMap(stats);
  const shooter = shooterGroup(topics);
  const picks = [
    (shooter && findTopicByRole(topics, 'measured', shooter)) || LEGACY_PREFERRED[0],
    (shooter && findTopicByRole(topics, 'setpoint', shooter)) || LEGACY_PREFERRED[1],
    findTopicByRole(topics, 'batteryVolts') || LEGACY_PREFERRED[2],
  ];
  const out: string[] = [];
  for (const n of picks) if (topics[n] && !out.includes(n)) out.push(n);
  return out;
}
