// "Connecting…" for a few seconds, then the truth: Kinetic cannot reach the robot.  useUnreachable() turns true after
// REACH_LIMIT_MS of tries without a connection and back to false the moment the robot connects, the tries stop, or the
// person asks for a new connection.  It only watches the store: the reconnect loop (robot/store.ts) keeps its own pace.
//
// useNotResponding(): still connected, but nothing arrives any more (robot/silence.ts, kept by the store).
//
// The words are here too, so the connection bar, the status bar, and the pages say the same thing.
import { create } from 'zustand';
import { isConnecting } from './connStatus';
import { isLocalHost } from './competitionStatus';
import type { RobotLink } from './link';
import type { RobotStore } from './storeTypes';
import { useRobot } from './store';

/** How long Kinetic tries before it says that it cannot reach the robot. */
export const REACH_LIMIT_MS = 8000;

const useReach = create<{ unreachable: boolean }>(() => ({ unreachable: false }));
let timer: ReturnType<typeof setTimeout> | null = null;

function watch(s: RobotStore, prev?: RobotStore) {
  const trying = isConnecting(s.status) && s.source !== 'replay';
  // A new address, or a connection the person asked for: the time starts over.
  const again = !!prev && (s.host !== prev.host || (s.status === 'connecting' && prev.status !== 'connecting'));
  if (timer != null && (!trying || again)) {
    clearTimeout(timer);
    timer = null;
  }
  if (useReach.getState().unreachable && (!trying || again)) useReach.setState({ unreachable: false });
  if (!trying || timer != null || useReach.getState().unreachable) return;
  timer = setTimeout(() => {
    timer = null;
    useReach.setState({ unreachable: true });
  }, REACH_LIMIT_MS);
}
watch(useRobot.getState());
useRobot.subscribe(watch);

/** true once Kinetic has tried to connect for REACH_LIMIT_MS without an answer (it keeps trying). */
export function useUnreachable(): boolean {
  return useReach((s) => s.unreachable);
}

/** useUnreachable() outside React. */
export function isUnreachable(): boolean {
  return useReach.getState().unreachable;
}

/** true while the robot is connected but has gone silent. */
export function useNotResponding(): boolean {
  return useRobot((s) => s.notResponding);
}

/** The words for a connected robot that has gone silent. */
export const NOT_RESPONDING = 'Not responding';

/** Why a value is marked as old: the tooltip of "Last value, 0:20 ago". */
export function notLiveTip(silent: boolean, live: boolean): string {
  if (silent) return 'Not live: the robot is not responding';
  return live ? 'Connected again, but the robot has not sent this value yet' : 'Not live: the last value before the connection was lost';
}

/** "Can't reach 192.168.43.1", or over a USB cable "Can't reach the robot over USB". */
export function cantReachText(addr: string, link: RobotLink | null | undefined): string {
  return link?.kind === 'usb' ? "Can't reach the robot over USB" : `Can't reach ${addr}`;
}

/**
 * true for the browser version opened at an address other than this computer's own: the robot refuses such a page
 * (docs/protocol.md), and the browser does not tell the page why.
 */
export function pageRefused(): boolean {
  const at = globalThis.location;
  return !!at && /^https?:$/.test(at.protocol) && !isLocalHost(at.hostname);
}

export const PAGE_REFUSED = 'The robot accepts the browser version only at http://localhost, on the computer that runs it. Open it there, or use the desktop app.';

/** The likeliest things to check, in one sentence. */
export function reachChecks(host: string, link: RobotLink | null | undefined): string {
  if (pageRefused()) return PAGE_REFUSED;
  if (link?.kind === 'usb') return 'Check the USB cable, and that the robot app is running.';
  if (isLocalHost(host)) return 'Check that the simulator is running on this laptop.';
  return "Check that the robot is on, and that this laptop is on the robot's Wi-Fi.";
}
