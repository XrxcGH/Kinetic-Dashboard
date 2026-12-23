// The note under a topic field whose name the robot does not send: shared by the basic cards' TopicPicker
// (widgets/basic/form.tsx) and the specialized cards' TopicInput and TopicListInput (pickers.tsx).
import { useMemo } from 'react';
import { useRobot } from '../robot/store';
import { listText } from '../lib/text';
import { similarTopics } from '../dashboard/topicAlias';
import { useRobotLive } from '../dashboard/widgetEnv';

/** The note's words, or null: no name, the robot sends it, or no complete topic list to compare with. */
export function useTopicNote(topic: string | undefined, names: readonly string[]): string | null {
  const typed = (topic ?? '').trim();
  const live = useRobotLive();
  const unknown = useRobot((s) => live && s.topicsListed && !!typed && !(typed in s.topics) && s.values[typed] === undefined);
  const near = useMemo(() => (unknown ? similarTopics(typed, names) : []), [unknown, typed, names]);
  if (!unknown) return null;
  return `The robot does not send "${typed}" now. ${near.length ? `Did you mean ${listText(near, 'or')}?` : 'Check the spelling, or run the OpMode that sends it.'}`;
}

export function TopicNote({ id, text }: { id?: string; text: string }) {
  return (
    <span id={id} className="hint bw-topic-note">
      {text}
    </span>
  );
}
