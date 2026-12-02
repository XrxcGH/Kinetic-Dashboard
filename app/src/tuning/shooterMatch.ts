// Finding a shooter's topics on any robot (pure, so node tests can load it).  Order (API-DESIGN section 4): a topic
// the user typed wins; then the topic with the shooter ROLE (setpoint, measured, atTarget, targetRange) in the
// shooter's mechanism group (or the group the user chose); then the names older robot code and the simulator publish
// (Shooter/TargetTps, ...); then, live only, a guess from the topic names (Launcher/target, Flywheel/rpm, ...); then
// the widget's built-in name.  useShooterTopic (shooterTopics.ts) wraps this for the widgets.
import type { TopicInfo } from '../../shared/protocol.ts';
import { SHOOTER_GROUP_HINT, roleTopicFor, shooterGroup, visionGroups, type TopicMap } from '../robot/roles.ts';

export interface ShooterTopicGuess {
  /** The speed the shooter is asked for. */
  target?: string;
  /** The speed it really has. */
  actual?: string;
  /** A boolean "at speed" / "ready". */
  atSpeed?: string;
  /** Distance to the goal (in). */
  range?: string;
}

export type ShooterKey = keyof ShooterTopicGuess;

/** The role of each shooter topic. */
export const SHOOTER_KEY_ROLE: Readonly<Record<ShooterKey, string>> = {
  target: 'setpoint',
  actual: 'measured',
  atSpeed: 'atTarget',
  range: 'targetRange',
};

const TARGET = /(target|setpoint|goal|desired|wanted|command|ref\b)/i;
const ACTUAL = /(vel|tps|rpm|speed|actual|measured)/i;
const NOT_ACTUAL = /(target|setpoint|goal|desired|offset|command|limit|max|min)/i;

/** A value the robot reports (not an input the dashboard writes, not a hardware monitor reading). */
function isReadout(t: TopicInfo): boolean {
  return !t.writable && (!t.kind || t.kind === 'value');
}

/** A guess from the topic names alone (for robot code that sets no roles). */
export function guessShooterTopics(topics: Record<string, TopicInfo>): ShooterTopicGuess {
  const all = Object.values(topics).filter(isReadout);
  const nums = all
    .filter((t) => t.type === 'double')
    .map((t) => t.name)
    .sort();
  const mech = nums.filter((n) => SHOOTER_GROUP_HINT.test(n));
  const target = mech.find((n) => TARGET.test(n));
  const actual = mech.find((n) => n !== target && ACTUAL.test(n) && !NOT_ACTUAL.test(n));
  const atSpeed = all
    .filter((t) => t.type === 'boolean' && SHOOTER_GROUP_HINT.test(t.name) && /(at.?speed|ready|up.?to.?speed)/i.test(t.name))
    .map((t) => t.name)
    .sort()[0];
  const range =
    nums.find((n) => /(range|dist)/i.test(n) && SHOOTER_GROUP_HINT.test(n)) ??
    nums.find((n) => /(range|dist)/i.test(n) && /(limelight|vision|camera|apriltag|goal|target)/i.test(n));
  return { target, actual, atSpeed, range };
}

// The guess depends on the topic list only, which changes far less often than the values: cache it per list.
const guessCache = new WeakMap<TopicMap, ShooterTopicGuess>();
function cachedGuess(topics: TopicMap): ShooterTopicGuess {
  let g = guessCache.get(topics);
  if (!g) guessCache.set(topics, (g = guessShooterTopics(topics)));
  return g;
}

/** Which topic a shooter widget reads, and why. */
export interface ShooterTopicResult {
  name: string;
  via: 'user' | 'role' | 'name' | 'guess' | 'none';
}

/**
 * The groups searched by role: the chosen group, else the shooter's mechanism group (shooterGroup).  The range also
 * looks in every camera group after it (a camera usually measures the distance to the goal).  Never "any group": the
 * simulator's Aim mechanism also has a 'measured' topic, and it is not the flywheel.
 */
export function shooterGroupsFor(topics: TopicMap, key: ShooterKey, group?: string): string[] {
  const first = (group ?? '').trim() || shooterGroup(topics);
  const out = first ? [first] : [];
  if (key === 'range') for (const g of visionGroups(topics)) if (!out.some((x) => x.toLowerCase() === g.toLowerCase())) out.push(g);
  return out;
}

/**
 * The topic a shooter widget reads (see the file comment).  `configured` is the widget's setting, `builtIn` its
 * default name (a setting equal to it counts as automatic), `group` the chosen mechanism ('' = automatic), and
 * `allowGuess` turns the name guess on (live, once the robot's full topic list has arrived).
 */
export function shooterTopicFor(
  topics: TopicMap,
  configured: string | null | undefined,
  builtIn: string,
  key: ShooterKey,
  group?: string,
  opts: { allowGuess?: boolean } = {},
): ShooterTopicResult {
  const conf = (configured ?? '').trim();
  if (conf && conf !== builtIn) return { name: conf, via: 'user' };
  const role = SHOOTER_KEY_ROLE[key];
  const groups = shooterGroupsFor(topics, key, group);
  // With no group to search, a group no topic has skips the role step but keeps the fallback names and the built-in.
  const found = roleTopicFor(topics, { builtIn, role, groups: groups.length ? groups : ['\u0000'] });
  if (found.via !== 'none') return found;
  if (opts.allowGuess) {
    const guess = cachedGuess(topics)[key];
    if (guess) return { name: guess, via: 'guess' };
  }
  return { name: builtIn, via: 'none' };
}

/** True when the widget reads a topic it found itself (not the one typed, not its built-in name). */
export function foundAutomatically(r: ShooterTopicResult, builtIn: string): boolean {
  return r.via === 'guess' || ((r.via === 'role' || r.via === 'name') && r.name !== builtIn);
}
