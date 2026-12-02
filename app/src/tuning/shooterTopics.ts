// Finding a shooter's topics on any robot.  The flywheel tuner, shot table, and trajectory widgets default to the
// built-in names Shooter/TargetTps, Shooter/VelocityTps, Shooter/AtSpeed, and Shooter/RangeIn.  While a widget still
// has such a default, it reads the topic with the shooter ROLE in the shooter's mechanism group instead (or in the
// group chosen in its settings), then the built-in names, then (live only) a guess from this robot's own names
// (Launcher/target, Flywheel/rpm, ...).  A name the user typed is never replaced.  The rule itself is pure, in
// shooterMatch.ts; this file is the hook.
import { useMemo } from 'react';
import { useRobot } from '../robot/store';
import { foundAutomatically, shooterTopicFor, type ShooterKey, type ShooterTopicResult } from './shooterMatch';

export { guessShooterTopics } from './shooterMatch';
export type { ShooterTopicGuess } from './shooterMatch';

export interface ShooterTopic extends ShooterTopicResult {
  /** True when the widget reads a topic it found itself: by role or a name other than its built-in one, or a guess. */
  guessed: boolean;
}

/**
 * The topic a shooter widget reads: `configured` when the user typed one; otherwise by role in `group` ('' or
 * undefined = the shooter's mechanism group), the built-in names, and (live, once the full topic list has arrived, and
 * only while the built-in name has no value) a guess from the names.  Lookups by role and name also run in a replay.
 */
export function useShooterTopic(configured: string, builtIn: string, key: ShooterKey, group = ''): ShooterTopic {
  const topics = useRobot((s) => s.topics);
  const allowGuess = useRobot((s) => s.source === 'live' && s.topicsListed && !(builtIn && s.values[builtIn] !== undefined));
  return useMemo(() => {
    const r = shooterTopicFor(topics, configured, builtIn, key, group, { allowGuess });
    return { ...r, guessed: foundAutomatically(r, builtIn) };
  }, [topics, configured, builtIn, key, group, allowGuess]);
}
