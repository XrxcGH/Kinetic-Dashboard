// The match-wide alliance's rules (FIVE-FEATURES-DECISIONS section 4): one Red or Blue for the whole app (the
// connection bar's chip), the robot's topic it follows, when it may change, and what to do when the app and the robot
// disagree.  The robot's value wins when it reports one; the app writes its own while the robot reports none.
//
// The robot's alliance is `Match/Alliance` (role matchAlliance, from Kinetic.alliance() in the robot library); a robot on
// an older library has only KineticAuto's "Auto/Alliance" chooser, which the app reads and writes the same way.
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
}

/** What the robot reports now. */
export function robotAlliance(
  topics: Readonly<Record<string, TopicInfo>>,
  values: Readonly<Record<string, TopicValue | undefined>>,
): RobotAlliance {
  const topic = robotAllianceTopic(topics);
  if (!topic) return { topic: undefined, value: null, writable: false };
  const r: RobotAlliance = { topic, value: parseAlliance(values[topic]), writable: !!topics[topic]?.writable };
  if (topics[topic]?.meta?.default === true) r.isDefault = true;
  return r;
}

/** The text to write for an alliance: a chooser's own option ("Red"), else "red" or "blue". */
export function allianceWriteValue(info: TopicInfo | undefined, a: Alliance): string {
  const options = info?.kind === 'chooser' && Array.isArray(info.meta?.options) ? info.meta.options : null;
  if (options) return options.find((o) => parseAlliance(o) === a) ?? allianceWord(a);
  return a;
}

/** The alliance is locked while the connected robot runs an OpMode (editable while stopped or in INIT). */
export function allianceLocked(op: Pick<OpModeStateMsg, 'state'> | null | undefined, live: boolean): boolean {
  return live && op?.state === 'RUNNING';
}

export type AllianceSyncStep =
  | { kind: 'none' }
  /** The robot reports another alliance: the app follows it (and says so). */
  | { kind: 'adopt'; alliance: Alliance }
  /** The robot reports none: the app sends its own. */
  | { kind: 'write'; topic: string; value: Alliance };

/**
 * One step of keeping the app and the robot on the same alliance.  `live`: connected to a robot (not a replay, not
 * competition mode).  `busy`: a write is on its way, or was just answered, so the robot's older value is not read as
 * its choice; or the robot's value has not arrived on this connection yet.  A default without a value is one whose
 * value is still on its way.  `picked`: a person chose the app's alliance and the robot has not confirmed it, so it
 * wins over an OpMode's default.  `offline`: that pick was made while not connected, so it wins over the robot's
 * older pick, too.
 */
export function allianceSyncStep(input: { live: boolean; busy: boolean; locked: boolean; app: Alliance; robot: RobotAlliance; picked?: boolean; offline?: boolean }): AllianceSyncStep {
  const { live, busy, locked, app, robot, picked, offline } = input;
  if (!live || busy || !robot.topic || (robot.isDefault && !robot.value)) return { kind: 'none' };
  if (picked && (robot.isDefault || (offline && robot.value !== app)) && robot.writable && !locked) return { kind: 'write', topic: robot.topic, value: app };
  if (robot.value) return robot.value === app ? { kind: 'none' } : { kind: 'adopt', alliance: robot.value };
  if (robot.writable && !locked) return { kind: 'write', topic: robot.topic, value: app };
  return { kind: 'none' };
}
