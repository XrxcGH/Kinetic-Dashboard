// The robot's real gamepad1 and gamepad2 through the opt-in gamepad monitor.
// useGamepadMonitor sends GamepadMonitorCmd {enabled:true, hz:25} while the Controllers page shows the Robot source,
// renews it every GAMEPAD_MONITOR_RENEW_MS (a lease: the robot stops by itself 5 s after the last renewal) and after
// every reconnect (hello), and sends {enabled:false} on unmount and on a source change.  During a replay it sends
// nothing (the store would refuse and toast) and the replayed topics are decoded like live ones.
// Decoding and statuses are the pure snapshot.ts; this module only wires the robot store.
import { useEffect, useMemo, useRef, useState } from 'react';
import { GAMEPAD_MONITOR_RENEW_MS, GAMEPAD_TOPICS } from '@shared/protocol';
import { useNotResponding } from '../robot/reach';
import { useOldSince } from '../robot/selectors';
import type { RobotStore } from '../robot/storeTypes';
import { isConnecting, useRobot } from '../robot/store';
import type { FamilyVariant, PadInput } from './types';
import {
  decodeSnapshot, familyFromType, robotPadStatus, snapshotSummaryKey, summaryFromKey, type DecodedSnapshot, type RobotPadStatus,
} from './snapshot.ts';
import { sameInput } from './checks.ts';

export const MONITOR_HZ = 25;

const PAD_TOPIC = { 1: GAMEPAD_TOPICS.pad1, 2: GAMEPAD_TOPICS.pad2 } as const;
const TYPE_TOPIC = { 1: GAMEPAD_TOPICS.type1, 2: GAMEPAD_TOPICS.type2 } as const;

function connected(s: RobotStore): boolean {
  return s.source === 'replay' || s.status === 'connected';
}

/**
 * Keeps the robot's gamepad monitor on while active (Controllers page, source Robot).  Returns when it last (re)started,
 * so the status can wait SNAPSHOT_WAIT_MS for the first snapshot.
 */
export function useGamepadMonitor(active: boolean): { startedAt: number | null } {
  const status = useRobot((s) => s.status);
  const source = useRobot((s) => s.source);
  const hello = useRobot((s) => s.hello);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  useEffect(() => {
    if (!active || source === 'replay' || status !== 'connected' || !hello) {
      setStartedAt(null);
      return;
    }
    // an older library omits the key (it does not know the command); a library without a gamepad source says false
    if (hello.features?.gamepadMonitor !== true) {
      setStartedAt(null);
      return;
    }
    const send = (enabled: boolean) => useRobot.getState().send({ t: 'gamepadMonitor', enabled, ...(enabled ? { hz: MONITOR_HZ } : {}) });
    send(true);
    setStartedAt(performance.now());
    const timer = setInterval(() => send(true), GAMEPAD_MONITOR_RENEW_MS);
    return () => {
      clearInterval(timer);
      // never while replaying (send() would refuse and toast); a closed socket also ends the lease on the robot
      if (useRobot.getState().source !== 'replay') send(false);
    };
    // hello changes on every reconnect: resend then
  }, [active, source, status, hello]);
  return { startedAt };
}

export interface RobotPadFrame {
  slot: 1 | 2;
  decoded: DecodedSnapshot;
  input: PadInput | null;
  /** The SDK Gamepad.Type name ('' when unknown). */
  type: string;
  /** From the type: xbox, f310, ps4compat, or null (the user's choice, default Xbox). */
  detected: FamilyVariant | null;
  /** performance.now() of the last value CHANGE seen by this hook, null before the first. */
  lastInputAt: number | null;
}

function readSlot(s: RobotStore, slot: 1 | 2): { decoded: DecodedSnapshot; type: string } {
  const type = s.values[TYPE_TOPIC[slot]];
  return { decoded: decodeSnapshot(s.values[PAD_TOPIC[slot]]), type: typeof type === 'string' ? type : '' };
}

/**
 * Calls cb whenever the slot's snapshot or type topic changes (refs only: no React render per value).  The first call
 * comes at once with the current value.
 */
export function useRobotPadFrame(slot: 1 | 2, enabled: boolean, cb: (f: RobotPadFrame) => void): void {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (!enabled) return;
    let lastInput: PadInput | null = null;
    let lastInputAt: number | null = null;
    const emit = (s: RobotStore) => {
      const { decoded, type } = readSlot(s, slot);
      const input = decoded.status === 'ok' ? decoded.input : null;
      if (input && lastInput && !sameInput(input, lastInput)) lastInputAt = performance.now();
      if (input) lastInput = input;
      ref.current({ slot, decoded, input, type, detected: familyFromType(type), lastInputAt });
    };
    emit(useRobot.getState());
    return useRobot.subscribe((s, prev) => {
      if (s.values[PAD_TOPIC[slot]] !== prev.values[PAD_TOPIC[slot]] || s.values[TYPE_TOPIC[slot]] !== prev.values[TYPE_TOPIC[slot]]) emit(s);
    });
  }, [slot, enabled]);
}

/**
 * The status chip for one slot.  It re-renders when the status, flags, or type change (not on every stick or button
 * value), and once a second while waiting for the first snapshot.  oldAt says since when the snapshot is old (null: live).  monitorStartedAt comes from useGamepadMonitor.
 */
export function useRobotPadStatus(slot: 1 | 2, enabled: boolean, monitorStartedAt: number | null, playstation: boolean): RobotPadStatus & { oldAt: number | null; type: string; detected: FamilyVariant | null } {
  const live = useRobot(connected);
  const replay = useRobot((s) => s.source === 'replay');
  const connecting = useRobot((s) => isConnecting(s.status) && s.source !== 'replay');
  // false once hello says the library cannot (an older library omits the key): "Update the Kinetic library"
  const feature = useRobot((s) => (s.hello ? s.hello.features?.gamepadMonitor === true : undefined));
  // a short key, not the value: no render when only the sticks or buttons change
  const summaryKey = useRobot((s) => snapshotSummaryKey(s.values[PAD_TOPIC[slot]]));
  const typeValue = useRobot((s) => s.values[TYPE_TOPIC[slot]]);
  const silent = useNotResponding();
  const oldAt = useOldSince([PAD_TOPIC[slot]]);
  const [now, setNow] = useState(() => performance.now());
  const decoded = useMemo(() => summaryFromKey(summaryKey), [summaryKey]);
  const waiting = enabled && decoded.status === 'none';
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(t);
  }, [waiting]);
  const type = typeof typeValue === 'string' ? typeValue : '';
  const waitedMs = decoded.status === 'none' && monitorStartedAt != null ? Math.max(0, now - monitorStartedAt) : 0;
  const status = robotPadStatus({ live, connecting, replay, feature, decoded, waitedMs, silent, old: oldAt != null, type, playstation });
  return { ...status, oldAt, type, detected: familyFromType(type) };
}
