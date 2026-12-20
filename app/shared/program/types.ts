// The program and platform axes (FRC-SPEC §3.1, plan item 12 prerequisite P9). The program describes the game (FTC or
// FRC); the platform describes the robot controller and its software stack. Valid pairs: ftc + ftc-rc (every FTC
// season), ftc + systemcore (FTC 2027-28 and later), frc + roborio (2026 and earlier), and frc + systemcore (2027 and
// later).
//
// Types and constants only, with no behavior: nothing in 1.x reads a program or a platform yet, so every caller is FTC
// on the FTC Robot Controller (DEFAULT_PROGRAM, DEFAULT_PLATFORM). The program store (plan S2) reads the reserved
// settings below; the profiles themselves (plan P3 and S1) live beside this file.
//
// Pure TypeScript with no DOM use, so node --test runs it directly.

/** The game: FIRST Tech Challenge or FIRST Robotics Competition. */
export type ProgramId = 'ftc' | 'frc';

/** The robot controller: the FTC Robot Controller app, a roboRIO (2026 and earlier), or SystemCore (2027 and later). */
export type PlatformId = 'ftc-rc' | 'roborio' | 'systemcore';

export const PROGRAM_IDS: readonly ProgramId[] = ['ftc', 'frc'];
export const PLATFORM_IDS: readonly PlatformId[] = ['ftc-rc', 'roborio', 'systemcore'];

/** Every 1.x install is FTC on the FTC Robot Controller. */
export const DEFAULT_PROGRAM: ProgramId = 'ftc';
export const DEFAULT_PLATFORM: PlatformId = 'ftc-rc';

/** Reserved app setting: the active program (absent means DEFAULT_PROGRAM). Read by the program store (plan S2). */
export const PROGRAM_SETTING_KEY = 'program';
/** Reserved app setting: the active platform (absent means DEFAULT_PLATFORM). Read by the program store (plan S2). */
export const PLATFORM_SETTING_KEY = 'platform';

export function isProgramId(v: unknown): v is ProgramId {
  return typeof v === 'string' && (PROGRAM_IDS as readonly string[]).includes(v);
}

export function isPlatformId(v: unknown): v is PlatformId {
  return typeof v === 'string' && (PLATFORM_IDS as readonly string[]).includes(v);
}

/**
 * What a platform can do, for page and widget registry entries (`requires`, plan P21). An entry is listed only when
 * the active platform has every capability it requires.
 *   kineticCommands   Kinetic's own robot commands (tuning, tests, the Device Tester, `hwSet`)
 *   opModeControl     choosing, starting, and stopping OpModes from the laptop
 *   gamepadInjection  a laptop gamepad driving the robot's gamepad1 and gamepad2
 *   kineticServer     the Kinetic server in the robot app (its HTTP endpoints and WebSocket)
 *   nt4               NetworkTables 4
 *   robotFiles        reading and writing files on the robot (logs, autos, layouts)
 */
export type Capability = 'kineticCommands' | 'opModeControl' | 'gamepadInjection' | 'kineticServer' | 'nt4' | 'robotFiles';

export const CAPABILITIES: readonly Capability[] = ['kineticCommands', 'opModeControl', 'gamepadInjection', 'kineticServer', 'nt4', 'robotFiles'];

/**
 * The capabilities of the FTC Robot Controller with the Kinetic library: everything 1.x does today. (NT4 is not one of
 * them, but no 1.x entry requires it.) Platform profiles take this over in plan S1.
 */
export const FTC_RC_CAPABILITIES: readonly Capability[] = ['kineticCommands', 'opModeControl', 'gamepadInjection', 'kineticServer', 'robotFiles'];

/** true when `have` holds every capability in `requires` (an entry with no `requires` is always listed). */
export function meetsRequirements(requires: readonly Capability[] | undefined, have: readonly Capability[]): boolean {
  return !requires || requires.every((c) => have.includes(c));
}

/** A page or widget registry entry as the program and platform filters see it. */
export interface ProgramScoped {
  /** The programs that list the entry; absent = every program. */
  programs?: readonly ProgramId[];
  /** The capabilities the platform must have; absent = none. */
  requires?: readonly Capability[];
}

/** The entries listed for `program` on a platform with the capabilities `have`, in their order. */
export function listedFor<T extends ProgramScoped>(entries: readonly T[], program: ProgramId, have: readonly Capability[]): T[] {
  return entries.filter((e) => (!e.programs || e.programs.includes(program)) && meetsRequirements(e.requires, have));
}
