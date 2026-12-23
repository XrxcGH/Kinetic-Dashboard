// The Kinetic log tab's level filter (LiveLog.tsx): which levels show at first and after Reset filters.  Debug lines are
// off by default: they are for the people who work on the robot code, one click away.  Pure, so node tests load it.
import type { LogLevel } from '../../../shared/protocol.ts';

export const DEFAULT_LEVELS: readonly LogLevel[] = ['info', 'warn', 'error'];

/** Whether the shown levels are exactly the default ones (then Reset filters has nothing to do for them). */
export function isDefaultLevels(levels: ReadonlySet<LogLevel>): boolean {
  return levels.size === DEFAULT_LEVELS.length && DEFAULT_LEVELS.every((l) => levels.has(l));
}
