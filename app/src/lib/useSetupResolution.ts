// The robot's resolved selection for a starter-template project (FB-L5; lib/templateSetup.ts): the `Setup/<target id>`
// topics while the robot publishes them, else the last resolution published for this project folder, kept in
// localStorage (lib/setupResolution.ts) so `auto` selectors and derived ticks read offline too.
import { useEffect, useMemo } from 'react';
import { useRobot } from '../robot/store';
import { saveSetupResolution, savedSetupResolution } from './setupResolution';
import { parseSetupTopics, SETUP_TOPIC_PREFIX, type SetupValue } from './templateSetup';

/**
 * The resolution for `dir`: the live `Setup/` topics when the robot sends them (saved for the folder as they change),
 * else the saved one.  Null when neither exists.  Re-renders only when a `Setup/` value changes.
 */
export function useSetupResolution(dir: string | null | undefined): Record<string, SetupValue> | null {
  const joined = useRobot((s) => {
    const parts: string[] = [];
    for (const name in s.values) if (name.startsWith(SETUP_TOPIC_PREFIX)) parts.push(`${name}=${JSON.stringify(s.values[name])}`);
    return parts.sort().join('\n');
  });
  const live = useMemo(() => {
    if (!joined) return null;
    const values: Record<string, unknown> = {};
    for (const line of joined.split('\n')) {
      const i = line.indexOf('=');
      try {
        values[line.slice(0, i)] = JSON.parse(line.slice(i + 1));
      } catch {
        /* skip */
      }
    }
    return parseSetupTopics(values);
  }, [joined]);
  useEffect(() => {
    if (dir && live) saveSetupResolution(dir, live);
  }, [dir, live]);
  return useMemo(() => live ?? savedSetupResolution(dir), [live, dir]);
}
