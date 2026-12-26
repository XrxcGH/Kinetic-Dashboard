// The unit a shooter's speeds come in, and the sizes that go with it: what counts as a step or as noise, how many
// decimals a speed needs, and how many of them make one turn.  Pure, node-tested.  No speed is ever converted.
import { roleMetaOf, type TopicInfo } from '../../shared/protocol.ts';

/** The unit when the robot declares none. */
export const DEFAULT_SPEED_UNITS = 'ticks/s';

/**
 * The unit written beside the numbers of the topics `names`: the first one the robot sends with them, while the setting
 * is still the default one (`builtIn`); a unit the user typed wins.
 */
export function unitsSent(topics: Readonly<Record<string, TopicInfo>>, names: readonly string[], configured = DEFAULT_SPEED_UNITS, builtIn = DEFAULT_SPEED_UNITS): string {
  if (configured.trim() !== builtIn) return configured;
  for (const name of names) {
    const u = roleMetaOf(topics[name]).units;
    if (typeof u === 'string' && u.trim()) return u.trim();
  }
  return configured;
}

export interface SpeedScale {
  /** The smallest at-speed band around the target. */
  bandFloor: number;
  /** The smallest change of the target that counts as a step. */
  minStep: number;
  /** Decimals a speed is shown and recorded with. */
  digits: number;
  /** One click of a speed box's arrows. */
  nudge: number;
  /** The speed of the first row added to an empty shot table. */
  start: number;
  /** How many of the unit's distance make one turn; null: the encoder's ticks per turn, or not a rotation. */
  perRev: number | null;
}

const TICKS: SpeedScale = { bandFloor: 25, minStep: 50, digits: 0, nudge: 10, start: 1200, perRev: null };
/** The same sizes for a motor with 28 ticks per turn, in round numbers. */
const SCALES: [RegExp, SpeedScale][] = [
  [/^(ticks?|counts?)?$|^(encoder)?(ticks?|counts?)\/|^tps$/, TICKS],
  [/^rpm$|^(rev|revs|revolutions?|rotations?|rot|r|turns?)\/m(in)?$/, { bandFloor: 50, minStep: 100, digits: 0, nudge: 20, start: 2500, perRev: 60 }],
  [/^rps$|^(rev|revs|revolutions?|rotations?|rot|r|turns?)\/s$/, { bandFloor: 1, minStep: 2, digits: 1, nudge: 0.5, start: 40, perRev: 1 }],
  [/^rad(ians?)?\/s$/, { bandFloor: 5, minStep: 10, digits: 1, nudge: 2, start: 250, perRev: 2 * Math.PI }],
  [/^(deg|degrees?|°)\/s$/, { bandFloor: 300, minStep: 600, digits: 0, nudge: 100, start: 15000, perRev: 360 }],
];
/** Any other unit: nothing is known about its size, so only the share of the target counts. */
const OTHER: SpeedScale = { bandFloor: 0, minStep: 1e-6, digits: 2, nudge: 1, start: 100, perRev: null };

export function speedScale(units: string): SpeedScale {
  const u = units
    .trim()
    .toLowerCase()
    .replace(/\s+per\s+/g, '/')
    .replace(/\s+/g, '')
    .replace(/\/(sec|second)s?$/, '/s')
    .replace(/\/minutes?$/, '/min');
  return SCALES.find(([re]) => re.test(u))?.[1] ?? OTHER;
}

/**
 * The at-speed band's floor: the setting, or the one that fits the units while the setting is automatic.  Automatic is
 * stored as the built-in 25 ticks/s; `typed` tells it from a 25 that a person typed.
 */
export function bandFloorFor(configured: number, units: string, typed = false): number {
  return configured === TICKS.bandFloor && !typed ? speedScale(units).bandFloor : configured;
}

export function roundSpeed(v: number, digits: number): number {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}
