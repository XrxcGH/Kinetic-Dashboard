/**
 * Robot-reported game counts (PRACTICE-MATCH-SPEC §3 and §4.12, item 7b plan S10a): finds the `scoreCount`,
 * `launchCount`, and `heldCount` topics and the gauges (a number topic with meta `achievement` and no count role), and
 * turns their values into events with a pure diff. The robot and the simulator publish raw facts; the Practice page
 * scores them with the season pack (`practice/score.ts`), so nothing here knows a point value.
 *
 * Counters (`scoreCount`, `launchCount`) never go down during an OpMode. A rise above the highest value seen is an
 * event; a value below it is ignored and logged once per topic until the next reset (the same rule as `counterDeltas`
 * in `score.ts`). Call `resetRobotCounts` when an OpMode starts: the counters then count from 0. A fresh state made for
 * a robot that is already running takes each counter's first value as the baseline instead, so connecting mid-match
 * never reports old counts as new. Gauges and `heldCount` keep their last value only and never make events: the gauge
 * fills the Review step's at-rest count, and the held count is a readout ("Held 3 of 4 (G407)").
 *
 * Pure and node-importable (node --test): type-only imports from @shared, runtime imports with the .ts extension.
 */
import type { TopicInfo, TopicValue } from '@shared/protocol';
import type { SeasonPack } from '@shared/season';
import { ROLE_FALLBACK_NAMES, roleMetaOf } from '../../shared/protocol.ts';

// ------------------------------------------------------------------------------------------------ discovery

export type RobotCountKind = 'score' | 'launch' | 'held' | 'gauge';

/** One robot topic that reports a game count. */
export interface RobotCountTopic {
  name: string;
  kind: RobotCountKind;
  /** `score` and `gauge`: the season pack achievement id (meta `achievement`). */
  achievement?: string;
  /** `held` and `launch`: the season pack element id (meta `element`), when the robot names one. */
  element?: string;
  /** `score`: the alliance it counts for (meta `alliance`); absent = the team's own. */
  alliance?: 'red' | 'blue';
}

export interface RobotCountDiscovery {
  /** Sorted by name. */
  counts: RobotCountTopic[];
  /** `scoreCount` topics without meta `achievement`: they cannot be scored, so they are left out (sorted). */
  missingAchievement: string[];
}

const COUNT_ROLES: Readonly<Record<string, RobotCountKind>> = { scoreCount: 'score', launchCount: 'launch', heldCount: 'held' };

function nonEmpty(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

/**
 * The count topics of a topic list. Only `double` topics count. `launchCount` falls back to the older names in
 * `ROLE_FALLBACK_NAMES.launchCount` ("Shooter/Shots", the simulator's topic) when no topic has the role.
 */
export function discoverRobotCounts(topics: Readonly<Record<string, TopicInfo>>): RobotCountDiscovery {
  const counts: RobotCountTopic[] = [];
  const missingAchievement: string[] = [];
  let launchByRole = false;
  for (const t of Object.values(topics)) {
    if (!t || t.type !== 'double') continue;
    const meta = roleMetaOf(t);
    const kind = typeof meta.role === 'string' ? COUNT_ROLES[meta.role] : undefined;
    const achievement = nonEmpty(meta.achievement);
    const element = nonEmpty(meta.element);
    if (kind === 'score') {
      if (!achievement) {
        missingAchievement.push(t.name);
        continue;
      }
      const alliance = meta.alliance === 'red' || meta.alliance === 'blue' ? meta.alliance : undefined;
      counts.push({ name: t.name, kind, achievement, ...(alliance ? { alliance } : {}) });
    } else if (kind === 'launch' || kind === 'held') {
      if (kind === 'launch') launchByRole = true;
      counts.push({ name: t.name, kind, ...(element ? { element } : {}) });
    } else if (achievement) {
      counts.push({ name: t.name, kind: 'gauge', achievement });
    }
  }
  if (!launchByRole) {
    // an older name counts only while it has no count role of its own (a gauge meta on it is dropped)
    const name = (ROLE_FALLBACK_NAMES.launchCount ?? []).find((n) => {
      const role = roleMetaOf(topics[n]).role;
      return topics[n]?.type === 'double' && !(typeof role === 'string' && COUNT_ROLES[role]);
    });
    if (name) {
      const i = counts.findIndex((c) => c.name === name);
      if (i >= 0) counts.splice(i, 1);
      counts.push({ name, kind: 'launch' });
    }
  }
  counts.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  missingAchievement.sort();
  return { counts, missingAchievement };
}

// ------------------------------------------------------------------------------------------------ diff

export interface RobotCountState {
  /** `score` and `launch` topics: the highest value seen since the last reset. */
  high: Record<string, number>;
  /** `held` and `gauge` topics: the last value. */
  last: Record<string, number>;
  /** Counter topics whose decrease was already logged since the last reset. */
  decreaseLogged: Record<string, true>;
  /** true after `resetRobotCounts` (an OpMode start): a counter's first value counts from 0. */
  fromZero: boolean;
}

export type RobotEvent =
  | { kind: 'score'; topic: string; achievement: string; alliance?: 'red' | 'blue'; delta: number; value: number; ts: number }
  | { kind: 'launch'; topic: string; element?: string; delta: number; value: number; ts: number };

export interface RobotCountDiff {
  state: RobotCountState;
  /** In the order of `counts` (sorted by topic name). */
  events: RobotEvent[];
  /** One line per counter topic the first time it goes down (for the robot log or the console). */
  logs: string[];
}

/** A state for a robot that may already be running: each counter's first value is its baseline. */
export function newRobotCountState(): RobotCountState {
  return { high: {}, last: {}, decreaseLogged: {}, fromZero: false };
}

/** The state when an OpMode starts: the counters count from 0 again; held and gauge values are kept. */
export function resetRobotCounts(state: RobotCountState): RobotCountState {
  return { high: {}, last: { ...state.last }, decreaseLogged: {}, fromZero: true };
}

function finite(v: TopicValue): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/**
 * Applies one batch of values (a `values` message's `v`, robot time `ts`) to the state. Topics not in `values` are
 * unchanged. Returns a new state; the input state is not changed.
 */
export function diffRobotCounts(
  state: RobotCountState,
  counts: readonly RobotCountTopic[],
  values: Readonly<Record<string, TopicValue>>,
  ts: number,
): RobotCountDiff {
  const next: RobotCountState = {
    high: { ...state.high },
    last: { ...state.last },
    decreaseLogged: { ...state.decreaseLogged },
    fromZero: state.fromZero,
  };
  const events: RobotEvent[] = [];
  const logs: string[] = [];
  for (const c of counts) {
    if (!Object.prototype.hasOwnProperty.call(values, c.name)) continue;
    const v = finite(values[c.name]);
    if (v === undefined) continue;
    if (c.kind === 'held' || c.kind === 'gauge') {
      next.last[c.name] = v;
      continue;
    }
    const seen = Object.prototype.hasOwnProperty.call(next.high, c.name);
    if (!seen && !next.fromZero) {
      next.high[c.name] = v; // the baseline of a robot that was already running
      continue;
    }
    const high = seen ? next.high[c.name] : 0;
    next.high[c.name] = high;
    if (v > high) {
      next.high[c.name] = v;
      const delta = v - high;
      if (c.kind === 'score') {
        events.push({ kind: 'score', topic: c.name, achievement: c.achievement ?? '', ...(c.alliance ? { alliance: c.alliance } : {}), delta, value: v, ts });
      } else {
        events.push({ kind: 'launch', topic: c.name, ...(c.element ? { element: c.element } : {}), delta, value: v, ts });
      }
    } else if (v < high && !next.decreaseLogged[c.name]) {
      next.decreaseLogged[c.name] = true;
      const role = c.kind === 'score' ? 'scoreCount' : 'launchCount';
      logs.push(`${c.name} went down from ${high} to ${v}. Kinetic ignores the decrease: a ${role} topic counts up from 0 during an OpMode.`);
    }
  }
  return { state: next, events, logs };
}

// ------------------------------------------------------------------------------------------------ readouts

/** The last value of each gauge, by achievement id (two gauges for one achievement add up). */
export function gaugeTotals(state: RobotCountState, counts: readonly RobotCountTopic[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of counts) {
    if (c.kind !== 'gauge' || !c.achievement) continue;
    const v = state.last[c.name];
    if (v === undefined) continue;
    out[c.achievement] = (out[c.achievement] ?? 0) + v;
  }
  return out;
}

/**
 * Pieces held now: the sum of the `heldCount` topics that have a value (only those naming one of `elements`, or no
 * element, when `elements` is given). `undefined` when none has a value.
 */
export function heldTotal(state: RobotCountState, counts: readonly RobotCountTopic[], elements?: readonly string[]): number | undefined {
  let sum: number | undefined;
  for (const c of counts) {
    if (c.kind !== 'held') continue;
    if (elements && c.element && !elements.includes(c.element)) continue;
    const v = state.last[c.name];
    if (v === undefined) continue;
    sum = (sum ?? 0) + v;
  }
  return sum;
}

/** The pack's possession limit: the first rule with a `possession` check (its id, max, and elements), or null. */
export function possessionLimit(pack: SeasonPack | null | undefined): { rule: string; max: number; elements: string[] } | null {
  for (const r of pack?.rules ?? []) {
    const checks = Array.isArray(r.check) ? r.check : r.check ? [r.check] : [];
    for (const c of checks) {
      if (c.kind === 'possession') return { rule: r.id, max: c.max, elements: [...c.elements] };
    }
  }
  return null;
}

export interface HeldReadout {
  /** "Held 3 of 4 (G407)", "Held 3", or "Held: no data". */
  text: string;
  /** true above the limit (the page adds a warning style and the words "risk of G407"; never color alone). */
  over: boolean;
}

function countText(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** The held-count line for a value and the pack's possession limit (either may be missing). */
export function heldReadout(held: number | undefined, limit: { rule: string; max: number } | null): HeldReadout {
  if (held === undefined) return { text: 'Held: no data', over: false };
  if (!limit) return { text: `Held ${countText(held)}`, over: false };
  const over = held > limit.max;
  const base = `Held ${countText(held)} of ${countText(limit.max)} (${limit.rule})`;
  return { text: over ? `${base}, risk of ${limit.rule}` : base, over };
}
