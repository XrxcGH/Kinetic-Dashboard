// Competition mode.

// ---- competition mode (FTC Competition Manual rules MATCH_RULES.telemetry and MATCH_RULES.wireless: no third-party
// Wi-Fi telemetry during matches)

/** Competition Manual rule numbers quoted in the UI (one place; see docs/controllers.md "Match rules").  [NV for 2026-27] */
export const MATCH_RULES = { telemetry: 'R704', wireless: 'R904' } as const;

/** Flag file on the Robot Controller: while it exists, the Kinetic server does not run (adb shell rm it to undo). */
export const COMPETITION_FLAG_FILE = '/sdcard/FIRST/kinetic.competition';
/** App setting (boolean): the app makes no robot connection while it is true. */
export const COMPETITION_SETTING_KEY = 'competitionMode';
/** Name of the built-in Driver Station OpMode that shows and switches competition mode on the robot. */
export const COMPETITION_OPMODE = 'Kinetic Competition Mode';
/** Who turned competition mode on: robot code (Kinetic.competitionMode(true)), the flag file, or the app's command. */
export type CompetitionSource = 'code' | 'file' | 'app';

/**
 * Client -> server: switch the robot to competition mode (sent ONCE, when the user turns the app setting on while
 * connected).  The robot writes COMPETITION_FLAG_FILE, replies with a ResultMsg, broadcasts CompetitionMsg, then closes
 * every connection and stops listening.  Supported when hello.features.competitionMode is true.
 */
export interface CompetitionCmd { t: 'competition'; enabled: true; req?: number }
/** Server -> client, sent just before the robot stops the Kinetic server for competition mode. */
export interface CompetitionMsg {
  t: 'competition';
  enabled: boolean;
  sources: CompetitionSource[];
  closingInMs: number; // the server closes the connection after this delay
  flagFile: string | null; // absolute path of the flag file on the robot, null when it could not be written
  message: string; // one sentence for the app's banner
}
