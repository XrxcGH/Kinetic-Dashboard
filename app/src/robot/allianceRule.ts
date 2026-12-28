// The match-wide alliance's rules: one Red or Blue for the whole app (the connection bar's chip) and the robot.
//
// Who decides (the robot library's half is in MatchState.java, and docs/robot-api.md "Match alliance" says it for teams):
//  1. The newest pick by a person wins, wherever it was made: the chip, the Auto/Alliance chooser, a gamepad picker, or
//     another dashboard.  An OpMode's default never beats a pick, and a pick ends when the robot app restarts.
//  2. The app sends only what a person picked.  An alliance it only remembers is shown as "not set on the robot".
//  3. A pick made while not connected is sent by itself only when nobody picked on the robot meanwhile (it still has the
//     pick the app last saw, or none after a restart), and never in INIT or a run.  Otherwise the robot's stays, and the
//     app shows both and asks for one click.
//  4. No dashboard changes the robot's alliance while an OpMode runs: the chip and the chooser refuse the click and say
//     why.  The app says so whenever it changes the alliance by itself.
//  5. An auto fixed to one alliance runs for it.  The app shows that one, and the pick stays for the next OpMode.
//
// The robot's alliance is `Match/Alliance` (role matchAlliance).  A library from 1.9.29 has it from the start of the
// robot app, and its meta says which pick it is (`pick`, "" for none) and the alliance a fixed auto uses (`inUse`).  An
// older one has it only once robot code reads it, or has only KineticAuto's "Auto/Alliance" chooser.
//
// Pure (relative .ts imports only, so node tests can load it); robot/alliance.ts holds the store and the writes.
import { AUTO_TOPICS, findTopicByRole, type OpModeStateMsg, type TopicInfo, type TopicValue } from '../../shared/protocol.ts';

export type Alliance = 'red' | 'blue';

/** The robot library's match-wide alliance topic (Kinetic.ALLIANCE_TOPIC). */
export const MATCH_ALLIANCE_TOPIC = 'Match/Alliance';

/** "red" or "blue" for a robot value ("red", "Blue", " RED "), else null ("" means the robot knows none). */
export function parseAlliance(v: unknown): Alliance | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  return s === 'red' || s === 'blue' ? s : null;
}

/** "Red" or "Blue". */
export function allianceWord(a: Alliance): string {
  return a === 'red' ? 'Red' : 'Blue';
}

/** The other alliance. */
export function otherAllianceOf(a: Alliance): Alliance {
  return a === 'red' ? 'blue' : 'red';
}

/**
 * The robot topic that carries its alliance: role matchAlliance, else `Match/Alliance`, else the "Auto/Alliance"
 * chooser of a robot on an older library; undefined when the robot has none.
 */
export function robotAllianceTopic(topics: Readonly<Record<string, TopicInfo>>): string | undefined {
  const byRole = findTopicByRole(topics as Record<string, TopicInfo>, 'matchAlliance');
  if (byRole) return byRole;
  if (topics[MATCH_ALLIANCE_TOPIC]) return MATCH_ALLIANCE_TOPIC;
  const chooser = topics[AUTO_TOPICS.alliance];
  return chooser && chooser.kind === 'chooser' ? AUTO_TOPICS.alliance : undefined;
}

export interface RobotAlliance {
  topic: string | undefined;
  /** The robot's alliance, or null while it reports none (or has no topic). */
  value: Alliance | null;
  /** The app may write the topic (it is writable). */
  writable: boolean;
  /** Nobody picked the value: it is the default of the robot's OpMode (meta `default`). */
  isDefault?: true;
  /** Which pick it is, "" for none (meta `pick`); left out by a library before 1.9.29. */
  pick?: string;
  /** The alliance the OpMode in INIT or running is fixed to, when it is not the picked one (meta `inUse`). */
  inUse?: Alliance;
  /** The alliance the OpMode in INIT or running is fixed to, also when it is the picked one or nobody picked (meta `fixed`, from 1.9.32). */
  fixed?: Alliance;
}

/** What the robot reports now. */
export function robotAlliance(
  topics: Readonly<Record<string, TopicInfo>>,
  values: Readonly<Record<string, TopicValue | undefined>>,
): RobotAlliance {
  const topic = robotAllianceTopic(topics);
  if (!topic) return { topic: undefined, value: null, writable: false };
  const r: RobotAlliance = { topic, value: parseAlliance(values[topic]), writable: !!topics[topic]?.writable };
  const meta = topics[topic]?.meta as Record<string, unknown> | undefined;
  if (meta?.default === true) r.isDefault = true;
  if (typeof meta?.pick === 'string') r.pick = meta.pick;
  const inUse = parseAlliance(meta?.inUse);
  if (inUse) r.inUse = inUse;
  const fixed = parseAlliance(meta?.fixed);
  if (fixed) r.fixed = fixed;
  return r;
}

/** What the "Auto/Alliance" chooser says about the option it shows; null while that option is a pick in use. */
export function allianceChoiceNote(robot: RobotAlliance): string | null {
  if (!robot.value) return null;
  const value = allianceWord(robot.value);
  const unpicked = robot.isDefault || robot.pick === '';
  const fixed = robot.inUse ?? (unpicked ? robot.fixed : undefined);
  if (fixed) return `This OpMode is fixed to ${allianceWord(fixed)}.${unpicked ? '' : ` ${value} stays for the next one.`}`;
  return unpicked ? `Nobody picked. ${value} is the default.` : null;
}

/** The robot's pick in one word, to see whether it is still the same one; "" while nobody picked. */
export function robotPick(robot: RobotAlliance): string {
  return robot.value && !robot.isDefault ? `${robot.pick ?? ''}:${robot.value}` : '';
}

/**
 * The text to write for a person's pick: a chooser's own option ("Red"), "Red" or "Blue" for a library from 1.9.29
 * (which takes "red" on an empty topic for an older app that only remembers it), else "red" or "blue".
 */
export function allianceWriteValue(info: TopicInfo | undefined, a: Alliance): string {
  const options = info?.kind === 'chooser' && Array.isArray(info.meta?.options) ? info.meta.options : null;
  if (options) return options.find((o) => parseAlliance(o) === a) ?? allianceWord(a);
  return typeof (info?.meta as Record<string, unknown> | undefined)?.pick === 'string' ? allianceWord(a) : a;
}

/** The alliance is locked while the connected robot runs an OpMode (editable while stopped or in INIT). */
export function allianceLocked(op: Pick<OpModeStateMsg, 'state'> | null | undefined, live: boolean): boolean {
  return live && op?.state === 'RUNNING';
}

/** A person's pick that the robot does not have yet. */
export interface PendingPick {
  alliance: Alliance;
  /** The robot's pick (robotPick) the app last saw before it. */
  base: string;
  /** Made while not connected, or the connection ended before the robot took it. */
  offline: boolean;
  /** The app asked the person: the robot's pick (robotPick) at that time. */
  asked?: string;
}

export type AllianceSyncStep =
  /** Show the robot's alliance.  `drop`: the waiting pick is settled (the robot has it, or a newer one). */
  | { kind: 'follow'; drop?: true }
  /** Show the robot's alliance; the pick waits (an OpMode runs, or the robot cannot take it yet). */
  | { kind: 'wait' }
  /** Send the waiting pick, and say so. */
  | { kind: 'write'; topic: string; value: Alliance }
  /** The robot's stays; show both and let the person choose. */
  | { kind: 'ask' };

/** One step of keeping the app and the robot on the same alliance, once the robot's value and OpMode state are known. */
export function allianceSyncStep(robot: RobotAlliance, state: OpModeStateMsg['state'], pending: PendingPick | null): AllianceSyncStep {
  if (!pending) return { kind: 'follow' };
  const now = robotPick(robot);
  if (now && robot.value === pending.alliance) return { kind: 'follow', drop: true };
  if (state === 'RUNNING' || !robot.topic) return { kind: 'wait' };
  // Asked once, only a click settles it, or a newer pick on the robot.
  if (pending.asked !== undefined) return now && now !== pending.asked ? { kind: 'follow', drop: true } : { kind: 'ask' };
  if (!robot.writable) return { kind: 'wait' };
  if ((now && now !== pending.base) || (pending.offline && state === 'INIT')) return { kind: 'ask' };
  return { kind: 'write', topic: robot.topic, value: pending.alliance };
}
