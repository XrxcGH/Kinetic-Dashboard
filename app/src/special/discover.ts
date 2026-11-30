// Finding topics and tunables automatically, so widgets work with any team's code but default to sensible picks.
import type { TopicInfo, TopicKind, TunableField } from '@shared/protocol';
import { useRobot } from '../robot/store';

const SEP = '\u0001';

/** Names of every topic of a kind, re-rendering only when that list changes. */
export function useTopicNamesOfKind(kind: TopicKind): string[] {
  const joined = useRobot((s) => {
    const out: string[] = [];
    for (const name in s.topics) if (s.topics[name].kind === kind) out.push(name);
    out.sort();
    return out.join(SEP);
  });
  return joined ? joined.split(SEP) : [];
}

/** Every topic name (sorted), re-rendering only when the set of names changes. */
export function useTopicNames(filter?: (t: TopicInfo) => boolean): string[] {
  const joined = useRobot((s) => {
    const out: string[] = [];
    for (const name in s.topics) if (!filter || filter(s.topics[name])) out.push(name);
    out.sort();
    return out.join(SEP);
  });
  return joined ? joined.split(SEP) : [];
}

/** Topic names under a prefix, e.g. "HW/" (includes names seen only in values). */
export function useNamesWithPrefix(prefix: string): string[] {
  const joined = useRobot((s) => {
    const set = new Set<string>();
    for (const name in s.topics) if (name.startsWith(prefix)) set.add(name);
    for (const name in s.values) if (name.startsWith(prefix)) set.add(name);
    return Array.from(set).sort().join(SEP);
  });
  return joined ? joined.split(SEP) : [];
}

/** Uses `configured` when set, else the auto list. */
export function pick(configured: string[] | null | undefined, auto: string[]): string[] {
  return configured && configured.length ? configured : auto;
}

/** First tunable whose field name is `name` (exact), preferring groups that contain `preferGroup`. */
export function findTunableByName(byId: Record<string, TunableField>, name: string, preferGroup?: string): TunableField | undefined {
  let found: TunableField | undefined;
  for (const id in byId) {
    const f = byId[id];
    if (f.name !== name) continue;
    if (!found) found = f;
    if (preferGroup && f.group.includes(preferGroup)) return f;
  }
  return found;
}

/** The shot table: a double[][] named SHOT_TABLE, else any double[][] whose name mentions SHOT. */
export function findShotTable(byId: Record<string, TunableField>): TunableField | undefined {
  const exact = findTunableByName(byId, 'SHOT_TABLE');
  if (exact) return exact;
  for (const id in byId) {
    const f = byId[id];
    if (f.type === 'double[][]' && /SHOT|LOOKUP|TABLE/i.test(f.name)) return f;
  }
  return undefined;
}

const GAIN_SUFFIXES = ['P', 'I', 'D', 'F'] as const;

/** Flywheel PIDF gains: FLYWHEEL..._P/_I/_D/_F, else SHOOTER..., else any *PIDF_P. */
export function findFlywheelPidf(byId: Record<string, TunableField>): string[] {
  const fields = Object.values(byId).filter((f) => f.type === 'double' || f.type === 'float' || f.type === 'int');
  const tryPattern = (pre: RegExp) => {
    const out: string[] = [];
    for (const s of GAIN_SUFFIXES) {
      const f = fields.find((x) => pre.test(x.name) && new RegExp(`(^|_)(PIDF_|PID_|K)?${s}$`, 'i').test(x.name));
      if (f) out.push(f.id);
    }
    return out;
  };
  for (const pre of [/FLYWHEEL/i, /SHOOTER|LAUNCH/i, /PIDF/i]) {
    const r = tryPattern(pre);
    if (r.length >= 2) return r;
  }
  return [];
}

/** Scores how likely a tunable is a control gain (for the gain picker's ordering). */
export function gainScore(f: TunableField): number {
  if (!['double', 'float', 'int', 'long'].includes(f.type)) return 0;
  const n = f.name.toUpperCase();
  if (/PIDF?_?[PIDF]$/.test(n)) return 5;
  if (/(^|_)K_?[PIDFSVA]$/.test(n) || /^K[PIDFSVA]$/.test(n)) return 4;
  if (/_[PIDF]$/.test(n) || /(^|_)K[PIDFSVA](_|$)/.test(n)) return 3;
  if (/GAIN|PID|FEEDFORWARD|KP|KI|KD|KF|KS|KV/.test(n)) return 2;
  return 1;
}

/** String tunables in groups ending with ".Hardware" (or "Hardware"/"HardwareNames"): the device names the code expects. */
export function expectedDeviceNames(groups: { name: string; fields: TunableField[] }[]): string[] {
  const out: string[] = [];
  for (const g of groups) {
    const last = g.name.split(/[.$]/).pop() ?? g.name;
    if (!/^Hardware(Names|Map|Config)?$/i.test(last)) continue;
    for (const f of g.fields) {
      if (f.type === 'string' && typeof f.value === 'string' && f.value.trim() && !out.includes(f.value)) out.push(f.value);
    }
  }
  return out;
}
