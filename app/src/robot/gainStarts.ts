// The value each live gain (Kinetic.pidf(...), Kinetic.gains(...)) had when this connection started, for the Tunables
// page's "Started at", Modified, and Revert.  The robot sends no default for these topics, so the first value it sends
// is the reference.
//
// SAFETY: a start must never outlive its connection, because Revert sends it to the robot.  It is read from the
// messages, not from the robot store, which keeps the last session's values until new ones arrive.  Every new socket
// and every hello (a reconnect, a restarted robot program, another robot) forgets them all, and a topic the robot
// withdraws is forgotten too.  A replay records none: its values are history, and nothing can be sent.
import { create } from 'zustand';
import type { TopicInfo } from '@shared/protocol';
import { onRobotMessage, useRobot } from './store';

export const useGainStarts = create<{
  starts: Readonly<Record<string, number>>;
  /** When (ms) a new connection last replaced the starts while a gain differed from its own: the page says so. */
  retakenAt: number | null;
}>(() => ({ starts: {}, retakenAt: null }));

type RobotState = ReturnType<typeof useRobot.getState>;

/** `last` holds the topics and values of the connection that ended. */
function forgetAll(last: RobotState) {
  const { starts } = useGainStarts.getState();
  if (!Object.keys(starts).length) return;
  const gains = Object.values(last.topics).filter((t) => t.writable && t.meta?.role === 'gain');
  const changed = modifiedGains(gains, last.values, starts).length > 0;
  useGainStarts.setState({ starts: {}, ...(changed ? { retakenAt: Date.now() } : {}) });
}

// The last port tried is 'connected' as soon as its socket opens, before its hello.
useRobot.subscribe((s, prev) => {
  if ((s.status === 'connected' && prev.status !== 'connected') || s.source !== prev.source) forgetAll(prev);
});

onRobotMessage((msg) => {
  if (useRobot.getState().source === 'replay') return;
  if (msg.t === 'hello') forgetAll(useRobot.getState());
  else if (msg.t === 'unannounce') {
    const starts = { ...useGainStarts.getState().starts };
    let changed = false;
    for (const n of msg.names) {
      if (n in starts) {
        delete starts[n];
        changed = true;
      }
    }
    if (changed) useGainStarts.setState({ starts });
  } else if (msg.t === 'values') {
    // Every number, not only gains: a value may arrive before the message that says its topic is a gain.
    const { starts } = useGainStarts.getState();
    let added: Record<string, number> | null = null;
    for (const n in msg.v) {
      const v = msg.v[n];
      if (typeof v === 'number' && Number.isFinite(v) && !Object.hasOwn(starts, n)) (added ??= {})[n] = v;
    }
    if (added) useGainStarts.setState({ starts: { ...starts, ...added } });
  }
});

/** The start of one gain on this connection, or undefined when the robot has not sent it yet. */
export function gainStart(name: string): number | undefined {
  const { starts } = useGainStarts.getState();
  return Object.hasOwn(starts, name) ? starts[name] : undefined;
}

/** Names of the gains whose value now differs from their start on this connection. */
export function modifiedGains(
  topics: readonly Pick<TopicInfo, 'name'>[],
  values: Readonly<Record<string, unknown>>,
  starts: Readonly<Record<string, number>>,
): string[] {
  return topics
    .filter(({ name }) => Object.hasOwn(starts, name) && typeof values[name] === 'number' && values[name] !== starts[name])
    .map((t) => t.name);
}
