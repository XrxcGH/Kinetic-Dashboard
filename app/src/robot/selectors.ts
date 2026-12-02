// Small reads of the robot store and the robot's messages, shared by the bars, the pages, and the widgets: whether
// data is flowing, which OpMode to show, the code build label, battery levels, competition mode, and the robot
// addresses.
import { DEFAULT_PORT, type BuildInfo, type OpModeStateMsg } from '@shared/protocol';
import { useRobot } from './store';
import { isIdleOpMode, isIdleState } from './opMode';
import { batteryTopic } from './roles';
import { toNumber } from './history';

export { batteryTopic } from './roles';

/** true when robot data is flowing: connected live, or replaying a recording. */
export function useRobotLive(): boolean {
  return useRobot((s) => s.status === 'connected' || s.source === 'replay');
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

/** Below this many volts the battery is low (red). */
export const BATTERY_LOW = 12;
/** Below this many volts the battery is getting low (amber). */
export const BATTERY_WARN = 12.6;

export type BatteryLevel = 'low' | 'warn' | 'good';

export function batteryLevel(volts: number): BatteryLevel {
  return volts < BATTERY_LOW ? 'low' : volts < BATTERY_WARN ? 'warn' : 'good';
}

/** Icon, words, and badge tone for each battery level. */
export const BATTERY: Record<BatteryLevel, { icon: string; word: string; badge: string }> = {
  low: { icon: '✕', word: 'low: charge it', badge: 'err' },
  warn: { icon: '!', word: 'getting low', badge: 'warn' },
  good: { icon: '✓', word: 'good', badge: 'ok' },
};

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

/** The common robot addresses: `label` and `hint` for Settings, `menuLabel` for the connection bar's menu. */
export const ROBOT_HOSTS = [
  { id: 'hub', addr: '192.168.43.1', label: 'Control Hub', hint: 'Robot Wi-Fi', menuLabel: 'Control Hub Wi-Fi' },
  { id: 'phone', addr: '192.168.49.1', label: 'Phone Robot Controller', hint: 'Wi-Fi Direct', menuLabel: 'Phone Robot Controller (Wi-Fi Direct)' },
  { id: 'sim', addr: 'localhost', label: 'Simulator', hint: 'On this laptop', menuLabel: 'Simulator on this laptop' },
];
