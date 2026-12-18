// Competition mode (API-DESIGN 8.6): the words the app shows for it, and the remembered-host list.  Pure: the only
// runtime import is shared/protocol.ts (with its .ts suffix, so node tests can load this file).  The store
// (robot/store.ts) and the shell (ConnectionBar, StatusBar, CompetitionBanner) read their text from here.
import {
  COMPETITION_FLAG_FILE,
  COMPETITION_OPMODE,
  MATCH_RULES,
  type CompetitionMsg,
} from '../../shared/protocol.ts';

/** What the connection shows about competition mode, from the first rule that applies. */
export type CompetitionKind = 'replay' | 'local' | 'robot' | 'connected' | 'remembered' | 'none';

export interface CompetitionState {
  /** The app setting (competitionMode) is on. */
  local: boolean;
  /** The robot's last CompetitionMsg this session for the current host. */
  robot: CompetitionMsg | null;
  /** The current host announced competition mode before (COMPETITION_HOSTS_KEY). */
  remembered: boolean;
  status: 'disconnected' | 'connecting' | 'reconnecting' | 'connected';
  source: 'live' | 'replay';
  /** The robot address, for the simulator's wording (optional). */
  host?: string;
}

export interface CompetitionStatusText {
  kind: CompetitionKind;
  /** The connection bar's narrow form ("Off"). */
  short: string;
  /** The connection bar's full form ("Off: competition mode"). */
  full: string;
  /** One or two sentences for tooltips and the status bar. */
  long: string;
  /** Text tone: 'muted' for "off on purpose", 'ok' connected, 'info' replay, 'warn' a remembered host. */
  tone: 'muted' | 'ok' | 'info' | 'warn';
}

/** true for an address on this laptop (the simulator). */
export function isLocalHost(h: string): boolean {
  return /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/i.test(h.trim());
}

/** The status bar and connection bar word while competition mode keeps the app off the robot. */
export const COMPETITION_OFF_TEXT = 'Off: competition mode';
/** connect() refuses with this while the app setting is on. */
export const COMPETITION_LOCAL_ERROR = 'Competition mode is on in Settings, so Kinetic does not connect to the robot.';
/** The toast when the robot's message has no sentence of its own. */
export const COMPETITION_ROBOT_DEFAULT = 'The robot turned Kinetic off for competition mode.';

/** The persistent banner's sentence (rule numbers from MATCH_RULES). */
export function competitionBannerText(): string {
  return (
    `Competition mode: Kinetic will not connect to the robot. FTC rules ${MATCH_RULES.telemetry} and ${MATCH_RULES.wireless} ` +
    "allow only the Driver Station on the robot's network during matches."
  );
}

/** The two ways back on the robot (Driver Station OpMode, or deleting the flag file); the simulator restarts instead. */
export function competitionWaysBack(host?: string): string {
  if (host && isLocalHost(host)) return 'Restart the simulator to turn Kinetic back on.';
  return `Turn it off with the Driver Station OpMode "${COMPETITION_OPMODE}", or adb shell rm ${COMPETITION_FLAG_FILE}.`;
}

/** The failure text for a host that announced competition mode (instead of "unreachable" or "no library"). */
export function competitionOffHint(host?: string): string {
  return `Kinetic is off on this ${host && isLocalHost(host) ? 'simulator' : 'robot'}: competition mode. ${competitionWaysBack(host)}`;
}

/** The toast after the app turned the setting on while not connected (API-DESIGN 8.6). */
export const COMPETITION_NOT_TOLD =
  `The robot was not told. Turn it on there with the Driver Station OpMode "${COMPETITION_OPMODE}", the flag file, or ` +
  'Kinetic.competitionMode(true).';

/** The toast when the robot's library is too old to accept the command. */
export const COMPETITION_UNSUPPORTED = "This robot's Kinetic library is too old to be told. Turn it on there with the Driver Station OpMode.";

/** What the connection shows about competition mode (short, full, and long text, and a tone). */
export function competitionStatusText(s: CompetitionState): CompetitionStatusText {
  if (s.source === 'replay')
    return {
      kind: 'replay',
      short: 'Replaying',
      full: 'Replaying a recording (not connected)',
      long: s.local
        ? 'Replaying a recording. Competition mode is on, and a replay reads a file on this laptop, not the robot.'
        : 'Replaying a recording: the data on every page comes from a file on this laptop.',
      tone: 'info',
    };
  if (s.local)
    return {
      kind: 'local',
      short: 'Off',
      full: COMPETITION_OFF_TEXT,
      long: `${COMPETITION_LOCAL_ERROR} Turn it off in Settings > Network or on the banner.`,
      tone: 'muted',
    };
  if (s.status === 'connected')
    return { kind: 'connected', short: 'Connected', full: 'Connected', long: 'Connected to the robot. Competition mode is off there.', tone: 'ok' };
  if (s.robot)
    return {
      kind: 'robot',
      short: 'Off',
      full: COMPETITION_OFF_TEXT,
      long: `${(s.robot.message || COMPETITION_ROBOT_DEFAULT).trim()} ${competitionWaysBack(s.host)} Then press Connect.`,
      tone: 'muted',
    };
  if (s.remembered)
    return { kind: 'remembered', short: 'Not connected', full: 'Not connected', long: competitionOffHint(s.host), tone: 'warn' };
  return { kind: 'none', short: 'Not connected', full: 'Not connected', long: 'Not connected.', tone: 'muted' };
}

const normHost = (h: unknown) => (typeof h === 'string' ? h.trim().toLowerCase() : '');

/** true when `host` is in the remembered list (case and spaces ignored; anything that is not a list counts as empty). */
export function isRememberedHost(list: unknown, host: string): boolean {
  const h = normHost(host);
  return !!h && Array.isArray(list) && list.some((x) => normHost(x) === h);
}

/** The list with `host` first (once), at most 8 entries. */
export function rememberHost(list: unknown, host: string): string[] {
  const h = normHost(host);
  const rest = Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && !!normHost(x) && normHost(x) !== h) : [];
  return h ? [h, ...rest].slice(0, 8) : rest.slice(0, 8);
}

/** The list without `host`. */
export function forgetHost(list: unknown, host: string): string[] {
  const h = normHost(host);
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && !!normHost(x) && normHost(x) !== h) : [];
}

/**
 * true when a URL points at the robot (its address, or a Control Hub or phone address), so competition mode blocks it.
 * A URL that cannot be parsed counts as the robot's (it is not loaded either way).
 */
export function isRobotUrl(url: string, robotHost: string): boolean {
  let h = '';
  try {
    h = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return true;
  }
  const robot = robotHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return h === robot || h === '192.168.43.1' || h === '192.168.49.1';
}
