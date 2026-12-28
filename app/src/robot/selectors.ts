// Small reads of the robot store and the robot's messages, shared by the bars, the pages, and the widgets: whether
// data is flowing, which OpMode to show, the code build label, battery levels, competition mode, and the robot
// addresses.
import { useEffect, useRef } from 'react';
import { DEFAULT_PORT, type BuildInfo, type OpModeStateMsg } from '@shared/protocol';
import { contact, useRobot } from './store';
import { isIdleOpMode, isIdleState } from './opMode';
import { batteryTopic } from './roles';
import { toNumber } from './history';
import { batteryLevelTracker, batteryStatus, oldBatteryStatus, type BatteryLevel, type BatteryStatus } from './powerLimits';

export { batteryTopic } from './roles';

/** true when robot data is flowing: connected live, or replaying a recording. */
export function useRobotLive(): boolean {
  return useRobot((s) => s.status === 'connected' || s.source === 'replay');
}

/**
 * When the newest of these values was last live (performance.now() ms), or null while one is live, none ever arrived, or a
 * recording plays (robot/contact.ts).  The names are topics, or its stamps such as ANY_VALUES.
 */
export function oldSince(names: readonly string[]): number | null {
  return useRobot.getState().source === 'live' ? contact.oldSince(names) : null;
}

/** oldSince() in React: the same number until the values turn old or live again, so nothing renders each second. */
export function useOldSince(names: readonly string[]): number | null {
  return useRobot(() => oldSince(names));
}

// ------------------------------------------------------------------------------------------------ OpModes

/** The OpMode name to show, or null: no name, or the FTC idle OpMode ("$Stop$Robot$"). */
export function visibleOpModeName(st: Pick<OpModeStateMsg, 'name'> | null | undefined): string | null {
  return st && !isIdleOpMode(st.name) ? st.name : null;
}

/** The OpMode in INIT or RUNNING, or null. */
export function activeOpModeName(st: OpModeStateMsg | null | undefined): string | null {
  return st && !isIdleState(st) ? st.name : null;
}

/** Icon, word, and badge tone for each OpMode run state (the FTC state name INIT stays in capitals). */
export const OP_STATE: Record<string, { icon: string; word: string; tone: string }> = {
  RUNNING: { icon: '▶', word: 'Running', tone: 'ok' },
  INIT: { icon: '◐', word: 'INIT', tone: 'warn' },
  STOPPED: { icon: '■', word: 'Stopped', tone: 'off' },
};

/** OP_STATE for a run state; anything else (or none) looks stopped. */
export function opStateInfo(state: string | null | undefined): { icon: string; word: string; tone: string } {
  return OP_STATE[state ?? ''] ?? OP_STATE.STOPPED;
}

// ------------------------------------------------------------------------------------------------ robot code build

/** "branch@1234567" (with "*" for uncommitted changes), or null when the build has no commit. */
export function buildLabel(build: BuildInfo | null | undefined): string | null {
  return build?.commit ? `${build.branch ?? '?'}@${build.commit.slice(0, 7)}${build.dirty ? '*' : ''}` : null;
}

// ------------------------------------------------------------------------------------------------ battery

// The limits live in the pure robot/powerLimits.ts (node tests and robot/hubs.ts import them from there).
export {
  BATTERY_LOW,
  BATTERY_WARN,
  batteryLevel,
  BROWNOUT_V,
  HUB_MIN_INPUT_V,
  HUB_LED_ORANGE_V,
  HUB_GAP_V,
  BATTERY_TEXT,
  BATTERY_LIMITS,
  batteryStatus,
  isDefaultBatteryLimits,
  oldBatteryStatus,
  type BatteryLevel,
  type BatteryLimits,
  type BatteryStatus,
} from './powerLimits';

// batteryTopic per topic map (the map changes only when topics are announced or removed, not on every value batch)
const batteryTopicCache = new WeakMap<object, string>();
function cachedBatteryTopic(topics: Parameters<typeof batteryTopic>[0]): string {
  let t = batteryTopicCache.get(topics);
  if (t === undefined) {
    t = batteryTopic(topics);
    batteryTopicCache.set(topics, t);
  }
  return t;
}

/** The battery voltage (role batteryVolts, else "Robot/Battery"), or undefined while none is published. */
export function useBatteryVolts(): number | undefined {
  return useRobot((s) => {
    const raw = s.values[cachedBatteryTopic(s.topics)];
    const v = typeof raw === 'number' || typeof raw === 'string' ? toNumber(raw) : NaN;
    return Number.isFinite(v) ? v : undefined;
  });
}

/**
 * The one battery level of the robot's battery (the app's limits, with hysteresis), shared by the status bar, the
 * Battery card, Test Day, and the tuning pages, so they never disagree.  It moves on only at rest: while an OpMode runs
 * the battery sags under load, and after the connection is lost the last reading may be one under load.
 */
const sharedLevel = batteryLevelTracker();

/** The shared level: judges `volts` at rest, else the last level at rest (null before the first). */
export function sharedBatteryLevel(volts: number, atRest: boolean): BatteryLevel | null {
  return atRest ? sharedLevel.level(volts) : sharedLevel.peek();
}

/** true while a battery reading is one at rest: from a robot that is connected (or a replay) and runs no OpMode. */
export function useBatteryAtRest(): boolean {
  return useRobot((s) => activeOpModeName(s.opModeState) == null && (s.status === 'connected' || s.source === 'replay'));
}

/** true while an OpMode is in INIT or running (the battery is under load). */
export function useOpRunning(): boolean {
  return useRobot((s) => activeOpModeName(s.opModeState) != null);
}

/**
 * true while an OpMode of the live robot is in INIT or running.  A link lost during it keeps this true until the robot
 * reports its OpMode again, because the OpMode may still run.
 */
export function useOpModeOn(): boolean {
  const running = useOpRunning();
  const live = useRobot((s) => s.source === 'live');
  const lost = useRobot((s) => s.opModeState == null && s.autoReconnect);
  const before = useRef(false);
  const on = live && (running || (lost && before.current));
  useEffect(() => {
    before.current = on;
  }, [on]);
  return on;
}

/** The robot's battery: volts, and what its badge shows; undefined while none is published. */
export function useBatteryStatus(): { volts: number; status: BatteryStatus } | undefined {
  const volts = useBatteryVolts();
  const running = useOpRunning();
  const atRest = useBatteryAtRest();
  const old = useRobot((s) => oldSince([cachedBatteryTopic(s.topics)]) != null);
  if (volts === undefined) return undefined;
  const status = batteryStatus(volts, running, sharedBatteryLevel(volts, atRest));
  return { volts, status: old ? oldBatteryStatus(status) : status };
}

// ------------------------------------------------------------------------------------------------ competition mode

/**
 * true while the app must not reach the robot or show robot data for competition mode: the app setting is on, or the
 * robot announced competition mode this session and the connection is gone.
 */
export function useCompetitionOff(): boolean {
  return useRobot((s) => s.competitionLocal || (s.competitionRobot != null && s.status !== 'connected'));
}

// ------------------------------------------------------------------------------------------------ addresses

/** "host", or "host:port" when the port is not the default. */
export function addrText(host: string, port: number): string {
  return `${host}${port !== DEFAULT_PORT ? ':' + port : ''}`;
}

/** The common robot addresses: `label` and `hint` in Settings and in the menus. */
export const ROBOT_HOSTS = [
  { id: 'hub', addr: '192.168.43.1', label: 'Control Hub', hint: 'Robot Wi-Fi' },
  { id: 'phone', addr: '192.168.49.1', label: 'Phone Robot Controller', hint: 'Wi-Fi Direct' },
  { id: 'sim', addr: 'localhost', label: 'Simulator', hint: 'On this laptop' },
];
