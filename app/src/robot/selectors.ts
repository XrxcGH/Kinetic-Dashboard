// Small reads of the robot store and the robot's messages, shared by the bars, the pages, and the widgets: whether
// data is flowing, which OpMode to show, the code build label, battery levels, competition mode, and the robot
// addresses.
import { DEFAULT_PORT, type BuildInfo, type OpModeStateMsg } from '@shared/protocol';
import { useRobot } from './store';
import { isIdleOpMode, isIdleState } from './opMode';
import { batteryTopic } from './roles';
import { toNumber } from './history';
import { BATTERY_TEXT, batteryLevelTracker, batteryStatus, type BatteryLevel, type BatteryStatus } from './powerLimits';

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
  type BatteryLevel,
  type BatteryLimits,
  type BatteryStatus,
} from './powerLimits';

/** Icon, words, and badge tone for each battery level (the words of BATTERY_TEXT). */
export const BATTERY: Record<BatteryLevel, { icon: string; word: string; badge: string }> = {
  low: { icon: BATTERY_TEXT.low.icon, word: BATTERY_TEXT.low.word, badge: BATTERY_TEXT.low.tone },
  warn: { icon: BATTERY_TEXT.warn.icon, word: BATTERY_TEXT.warn.word, badge: BATTERY_TEXT.warn.tone },
  good: { icon: BATTERY_TEXT.good.icon, word: BATTERY_TEXT.good.word, badge: BATTERY_TEXT.good.tone },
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

/**
 * The one battery level of the robot's battery (the app's limits, with hysteresis), shared by the status bar, the
 * Battery card, and Test Day, so they never disagree.  It moves on only at rest: while an OpMode runs the battery sags
 * under load and the badges say so instead (batteryStatus).
 */
const sharedLevel = batteryLevelTracker();

/** The shared level for a reading of the robot's battery (moves the shared level on unless `opRunning`). */
export function sharedBatteryLevel(volts: number, opRunning: boolean): BatteryLevel {
  return opRunning ? (sharedLevel.peek() ?? sharedLevel.level(volts)) : sharedLevel.level(volts);
}

/** true while an OpMode is in INIT or running (the battery is under load). */
export function useOpRunning(): boolean {
  return useRobot((s) => activeOpModeName(s.opModeState) != null);
}

/** The robot's battery: volts, the shared level, and what its badge shows; undefined while none is published. */
export function useBatteryStatus(): { volts: number; level: BatteryLevel; status: BatteryStatus } | undefined {
  const volts = useBatteryVolts();
  const running = useOpRunning();
  if (volts === undefined) return undefined;
  const level = sharedBatteryLevel(volts, running);
  return { volts, level, status: batteryStatus(volts, running, level) };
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
