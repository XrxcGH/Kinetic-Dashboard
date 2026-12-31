// What to say about the robot's OpMode while Kinetic does not know it.  The store's `opModeState` is null until the robot
// reports it and again from the moment the connection ends, and the robot may well still run its OpMode then, so null is
// "unknown", never "none".  This remembers the last state the robot reported, for "last seen".
import { create } from 'zustand';
import type { OpModeStateMsg } from '@shared/protocol';
import { isIdleOpMode, isIdleState } from './opMode';
import { isConnecting } from './connStatus';
import { useCompetitionOff } from './selectors';
import type { RobotStore } from './storeTypes';
import { useRobot } from './store';

export type LastOpMode = Pick<OpModeStateMsg, 'name' | 'state' | 'ts'> | null;
type Facts = Pick<RobotStore, 'source' | 'host' | 'opModeState'>;

/** The last reported state after the store went from `prev` to `s`: kept while unknown, forgotten for another robot or a replay. */
export function nextLastOpMode(last: LastOpMode, s: Facts, prev: Facts): LastOpMode {
  if (s.source !== 'live') return null;
  if (s.opModeState) return s.opModeState;
  return s.host === prev.host && prev.source === 'live' ? last : null;
}

/** "Unknown", or "Unknown, last seen: Drive (running)" when an OpMode was in INIT or running at the last report. */
export function unknownOpModeText(last: LastOpMode): string {
  if (!last?.name || isIdleState(last as OpModeStateMsg)) return 'Unknown';
  return `Unknown, last seen: ${last.name} (${last.state === 'RUNNING' ? 'running' : 'in INIT'})`;
}

export const UNKNOWN_OPMODE_TIP = 'Kinetic has no report from the robot now, so an OpMode may still be running. Check the Driver Station.';

const start = useRobot.getState();
export const useLastOpMode = create<{ last: LastOpMode }>(() => ({ last: nextLastOpMode(null, start, start) }));

useRobot.subscribe((s, prev) => {
  if (s.opModeState === prev.opModeState && s.source === prev.source && s.host === prev.host) return;
  const { last } = useLastOpMode.getState();
  const next = nextLastOpMode(last, s, prev);
  if (next !== last) useLastOpMode.setState({ last: next });
});

/** The words for an unknown OpMode state, or null while the robot reports one (then the state itself says it). */
export function useUnknownOpMode(): string | null {
  const known = useRobot((s) => s.opModeState != null);
  const last = useLastOpMode((s) => s.last);
  return known ? null : unknownOpModeText(last);
}

/**
 * A robot that was lost: whatever it last reported, STOP stays in its place, off (the connection bar, and the crash
 * screen in its place).  `lostOp`: the OpMode that was in INIT or running at the last report, so it may still run.
 */
export function useLostRobot(): { lost: boolean; lostOp: LastOpMode } {
  const status = useRobot((s) => s.status);
  const replay = useRobot((s) => s.source === 'replay');
  const linkWasLost = useRobot((s) => s.linkWasLost);
  const known = useRobot((s) => s.hello != null);
  const compOff = useCompetitionOff();
  const last = useLastOpMode((s) => s.last);
  const off = status !== 'connected' && !replay && !compOff;
  const lostOp = off && last && last.state !== 'STOPPED' && !isIdleOpMode(last.name) ? last : null;
  return { lost: !!lostOp || (off && (linkWasLost || (isConnecting(status) && known))), lostOp };
}