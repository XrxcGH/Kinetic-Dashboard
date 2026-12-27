// Whether an OpMode has run on this robot connection.  Many topics appear only once an OpMode creates them, so a topic
// missing before that is not a problem yet.  The robot reports its idle OpMode again after every STOP, so the current
// state alone cannot say that one ran: this remembers it until the connection drops or the robot says hello again (it
// restarted, or it is another robot).
import { create } from 'zustand';
import { isIdleOpMode } from './opMode';
import type { RobotStore } from './storeTypes';
import { useRobot } from './store';

export type OpModeRanFacts = Pick<RobotStore, 'status' | 'source' | 'hello' | 'opModeState'>;

/** The flag after the robot store went from `prev` to `s`.  Pure, exported for tests. */
export function nextOpModeRan(ran: boolean, s: OpModeRanFacts, prev: OpModeRanFacts): boolean {
  if (s.status !== 'connected') return false;
  const sameLink = prev.status === 'connected' && s.hello === prev.hello && s.source === prev.source;
  return (sameLink && ran) || !isIdleOpMode(s.opModeState?.name);
}

const start = useRobot.getState();

/** `ran`: an OpMode was in INIT or running at some point on this connection. */
export const useOpModeRan = create<{ ran: boolean }>(() => ({ ran: nextOpModeRan(false, start, start) }));

useRobot.subscribe((s, prev) => {
  if (s.status === prev.status && s.source === prev.source && s.hello === prev.hello && s.opModeState === prev.opModeState) return;
  const { ran } = useOpModeRan.getState();
  const next = nextOpModeRan(ran, s, prev);
  if (next !== ran) useOpModeRan.setState({ ran: next });
});
