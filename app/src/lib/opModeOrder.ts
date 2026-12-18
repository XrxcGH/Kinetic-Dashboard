// The order the OpMode pickers list OpModes in: the team's groups by name, then Kinetic's own group, then the OpModes
// with no group ("Built-in" when they are all the SDK's built-in tests, else "Other").  Numbers in names sort as
// numbers, inside a group too, so a "00 " prefix puts an OpMode first and "2 Autonomous" comes before "10 Bench".  A
// group's sort prefix ("0 Competition") is not shown (groupLabel).  Pure: node --test loads it.
import type { OpModeInfo } from '@shared/protocol';

/** The group Kinetic's own OpModes use (Competition Mode, Device Tester, and the tuning OpModes). */
export const KINETIC_GROUP = 'Kinetic';

const BUILT_IN = /\(Built-in\)$/;

/** Name order with numbers compared as numbers ("2 Autonomous" before "10 Bench"). */
export function byName(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true });
}

/** A group name as shown: without a leading sort number ("0 Competition" is shown as "Competition"). */
export function groupLabel(group: string): string {
  return group.replace(/^\d+[\s._-]+/, '') || group;
}

export interface OpModeGroup {
  /** The robot's group name ('' for none); sort and match by this. */
  group: string;
  /** The heading to show. */
  label: string;
  items: OpModeInfo[];
}

/** The OpModes in picker order, grouped. */
export function opModeGroups(list: readonly OpModeInfo[]): OpModeGroup[] {
  const by = new Map<string, OpModeInfo[]>();
  for (const o of list) {
    const g = by.get(o.group) ?? [];
    g.push(o);
    by.set(o.group, g);
  }
  const rank = (g: string) => (g === '' ? 2 : g === KINETIC_GROUP ? 1 : 0);
  return [...by.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || byName(a, b))
    .map(([group, items]) => {
      const sorted = items.slice().sort((x, y) => byName(x.name, y.name));
      const label = group ? groupLabel(group) : sorted.every((o) => BUILT_IN.test(o.name)) ? 'Built-in' : 'Other';
      return { group, label, items: sorted };
    });
}
