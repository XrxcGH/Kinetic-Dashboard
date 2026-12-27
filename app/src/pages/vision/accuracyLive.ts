// The robot's vision pose and odometry pose as the accuracy test reads them, both in Kinetic's FTC frame.
import { topicsByRole } from '@shared/protocol';
import { frameHeadingToPedro, framePointToPedro, pedroHeadingToFrame, pedroPointToFrame } from '../../field/routePlan';
import { mainPoseTopic } from '../../robot/poseRank';
import type { RobotStore } from '../../robot/storeTypes';
import { robotNowMs } from '../../robot/store';
import { MEGATAG_FALLBACK_NAMES, cameraPoseStale, isZeroPose, poseOf } from './megaTag';
import { topicFrameOf, type FrameSetting } from '../../widgets/special/fieldConfig';

type LiveState = 'noTopic' | 'none' | 'stale' | 'fresh';

export interface LiveReading {
  state: LiveState;
  /** The vision pose in the FTC frame, when fresh. */
  pose: [number, number, number] | null;
  /** Its value time (robot ms), for telling a new frame from the same one. */
  ts?: number;
  /** Age that made it stale (ms). */
  ageMs?: number;
  /** The odometry pose in the FTC frame, when the robot has one. */
  odo: [number, number, number] | null;
}

type TopicMap = RobotStore['topics'];

/** Every vision pose topic: by role, else the names the Limelight adapter and the simulator use. */
export function visionPoseTopics(topics: TopicMap): string[] {
  const byRole = topicsByRole(topics, 'visionPose');
  return byRole.length ? byRole : MEGATAG_FALLBACK_NAMES.visionPose.filter((n) => topics[n] !== undefined);
}

function toFtc(raw: readonly number[], frame: 'pedro' | 'ftc', S: number): [number, number, number] {
  if (frame === 'ftc') return [raw[0], raw[1], raw[2] ?? 0];
  const [px, py] = framePointToPedro(frame, S, raw[0], raw[1]);
  const [x, y] = pedroPointToFrame('ftc', S, px, py);
  return [x, y, pedroHeadingToFrame('ftc', frameHeadingToPedro(frame, raw[2] ?? 0))];
}

export function readLive(st: RobotStore, topic: string | undefined, frameSetting: FrameSetting, S: number): LiveReading {
  const odoTopic = mainPoseTopic(st.topics);
  const odoRaw = odoTopic && odoTopic !== topic ? poseOf(st.values[odoTopic]) : null;
  const odo = odoRaw && odoTopic ? toFtc(odoRaw, topicFrameOf(st.topics[odoTopic], frameSetting), S) : null;
  if (!topic || !st.topics[topic]) return { state: 'noTopic', pose: null, odo };
  const raw = poseOf(st.values[topic]);
  if (!raw || isZeroPose(raw)) return { state: 'none', pose: null, odo };
  const s = cameraPoseStale(st, topic, robotNowMs());
  if (s.stale) return { state: s.why === 'noTarget' ? 'none' : 'stale', pose: null, ageMs: s.ageMs, odo };
  return { state: 'fresh', pose: toFtc(raw, topicFrameOf(st.topics[topic], frameSetting), S), ts: st.valueTs[topic], odo };
}

export const liveKey = (r: LiveReading) =>
  `${r.state}|${r.pose ? r.pose.map((v) => v.toFixed(1)).join(',') : '-'}|${r.odo ? r.odo.map((v) => v.toFixed(1)).join(',') : '-'}|${r.ageMs != null ? Math.round(r.ageMs / 500) : '-'}`;
