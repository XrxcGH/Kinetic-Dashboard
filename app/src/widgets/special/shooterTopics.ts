// Finding a shooter's topics on any robot.  The flywheel tuner, shot table, and trajectory widgets default to the
// names one team's code publishes (Shooter/TargetTps, Shooter/VelocityTps, Shooter/AtSpeed, Shooter/RangeIn).  When a
// widget still has such a built-in default and the robot's full topic list does not contain it, these helpers guess
// the team's own names instead (Launcher/target, Flywheel/rpm, ...).  A name the user typed is never replaced.
import type { TopicInfo } from '@shared/protocol';
import { useRobot } from '../../robot/store';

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

const MECH = /(shoot|flywheel|launch|outtake|cannon|catapult)/i;
const TARGET = /(target|setpoint|goal|desired|wanted|command|ref\b)/i;
const ACTUAL = /(vel|tps|rpm|speed|actual|measured)/i;
const NOT_ACTUAL = /(target|setpoint|goal|desired|offset|command|limit|max|min)/i;

/** A value the robot reports (not an input the dashboard writes, not a hardware monitor reading). */
function isReadout(t: TopicInfo): boolean {
  return !t.writable && (!t.kind || t.kind === 'value');
}

export function guessShooterTopics(topics: Record<string, TopicInfo>): ShooterTopicGuess {
  const all = Object.values(topics).filter(isReadout);
  const nums = all
    .filter((t) => t.type === 'double')
    .map((t) => t.name)
    .sort();
  const mech = nums.filter((n) => MECH.test(n));
  const target = mech.find((n) => TARGET.test(n));
  const actual = mech.find((n) => n !== target && ACTUAL.test(n) && !NOT_ACTUAL.test(n));
  const atSpeed = all
    .filter((t) => t.type === 'boolean' && MECH.test(t.name) && /(at.?speed|ready|up.?to.?speed)/i.test(t.name))
    .map((t) => t.name)
    .sort()[0];
  const range =
    nums.find((n) => /(range|dist)/i.test(n) && MECH.test(n)) ??
    nums.find((n) => /(range|dist)/i.test(n) && /(limelight|vision|camera|apriltag|goal|target)/i.test(n));
  return { target, actual, atSpeed, range };
}

// The guess depends on the topic list only, which changes far less often than the values: cache it per list.
let cacheTopics: Record<string, TopicInfo> | null = null;
let cacheGuess: ShooterTopicGuess = {};
function cachedGuess(topics: Record<string, TopicInfo>): ShooterTopicGuess {
  if (topics !== cacheTopics) {
    cacheTopics = topics;
    cacheGuess = guessShooterTopics(topics);
  }
  return cacheGuess;
}

/**
 * The topic a shooter widget reads: `configured`, unless it is still the built-in default `builtIn`, the robot's
 * full topic list has arrived, the robot does not publish it, and a fitting topic of this robot was found.
 */
export function useShooterTopic(configured: string, builtIn: string, role: keyof ShooterTopicGuess): { name: string; guessed: boolean } {
  const guess = useRobot((s) => {
    if (!configured || configured !== builtIn || !s.topicsListed || s.source !== 'live') return '';
    if (configured in s.topics || s.values[configured] !== undefined) return '';
    return cachedGuess(s.topics)[role] ?? '';
  });
  return guess ? { name: guess, guessed: true } : { name: configured, guessed: false };
}
