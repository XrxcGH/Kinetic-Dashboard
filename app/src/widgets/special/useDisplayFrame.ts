// The field frame and size the dashboard shows poses in: what a Field card with no settings of its own uses (Settings >
// Project > Field and robot; "auto" follows the robot's main pose topic, else Pedro).
import type { TopicInfo } from '@shared/protocol';
import type { FieldFrame } from '../../field/routePlan';
import { DEFAULT_FIELD_PRESET } from '../../field/presets';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { mainPoseTopic } from '../../robot/poseRank';
import { useRobot } from '../../robot/store';
import { displayFrameOf, FIELD_DEFAULTS, fieldSizeOf, topicFrameOf } from './fieldConfig';

export interface DisplayFrame {
  frame: FieldFrame;
  /** Field side, inches. */
  size: number;
  /** The frame a topic's numbers are in: its own, else the app setting's. */
  frameOf(topic: TopicInfo | undefined): FieldFrame;
}

export function useDisplayFrame(): DisplayFrame {
  const [app] = useFieldAppDefaults();
  const topics = useRobot((s) => s.topics);
  const setting = app.frame ?? 'auto';
  const main = mainPoseTopic(topics);
  return {
    frame: displayFrameOf(setting, main ? topics[main] : undefined),
    size: fieldSizeOf({ preset: app.preset ?? DEFAULT_FIELD_PRESET, fieldSize: FIELD_DEFAULTS.fieldSize }),
    frameOf: (t) => topicFrameOf(t, setting),
  };
}
