/**
 * The FTC program's constants in one place (FRC-SPEC §3.1 `ProgramProfile`; item 12 plan P3): the game-side values that
 * used to be scattered over `shared/protocol.ts`, `shared/season.ts`, `src/lib/fieldDefaults.ts`, and
 * `src/robot/powerLimits.ts`. Those modules keep their old export names and read the values from here, so nothing
 * changes for FTC (the program-constants test pins every value).
 *
 * Robot controller values (ports, addresses, REV hub limits) are in `shared/platform/ftc-rc.ts`, because an FTC team on
 * SystemCore keeps the game and changes the controller (FRC-SPEC §3.1, Q25).
 *
 * Pure data: no imports, no DOM.
 */

/** The program id (`ProgramId` in FRC-SPEC §3.1). */
export const FTC_PROGRAM_ID = 'ftc';

/** The `program` value of FTC season packs (`kinetic.season/1`). */
export const FTC_PACK_PROGRAM = 'FTC';

/** Competition Manual rule numbers quoted in the UI: no third-party Wi-Fi telemetry and no wireless during matches. */
export const FTC_MATCH_RULES = { telemetry: 'R704', wireless: 'R904' } as const;

/** Robot footprint (in) when nothing else gives one: the FTC starting size limit. */
export const FTC_DEFAULT_ROBOT_SIZE_IN = 18;

/** Field units and frames (FRC-SPEC §3.1 `units` and `frames`). */
export const FTC_FIELD_UNITS = 'in';
export const FTC_FRAMES = ['pedro', 'ftc'] as const;
/** The frame season packs and field drawings use when they name none. */
export const FTC_DEFAULT_FRAME = 'pedro';

/** Battery thresholds in volts (FRC-SPEC §3.1 `battery`): below `low` is red, below `warn` is amber. */
export const FTC_BATTERY = { low: 12, warn: 12.6 } as const;

/**
 * Match timing with no season pack ("None"): AUTO 30 s, no transition, TELEOP 120 s, and "Endgame" 20 s before the
 * end. `shared/season.ts` builds `NO_SEASON_TIMING` from it.
 */
export const FTC_NO_SEASON_MATCH = {
  autoS: 30,
  teleopS: 120,
  autoLabel: 'Autonomous',
  teleopLabel: 'TeleOp',
  endgameLabel: 'Endgame',
  endgameRemainingS: 20,
} as const;

/** The shot-log result words with no pack (score, high, low, and miss); `shared/season.ts` exports them as GENERIC_RESULTS. */
export const FTC_GENERIC_RESULTS = [
  { id: 'score', label: 'Score', symbol: '✓', tone: 'ok', hit: true },
  { id: 'high', label: 'High', symbol: '↑', tone: 'warn', hit: false },
  { id: 'low', label: 'Low', symbol: '↓', tone: 'warn', hit: false },
  { id: 'miss', label: 'Miss', symbol: '✕', tone: 'err', hit: false },
] as const;
