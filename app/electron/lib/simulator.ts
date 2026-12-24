// The simulator the app ships (electron/ipc/simulator.ts runs it): which Java to use, the command line, and what its
// output means.  Pure, so node tests and scripts/build-sim.mjs load it directly.  No electron import.
import type { JdkInfo } from '../../shared/ipc';

// The files in resources/simulator (scripts/build-sim.mjs makes them).
export const SIM_JAR = 'kinetic-sim.jar';
export const SIM_EXAMPLES = 'kinetic';
export const SIM_SEASON = 'season.json';
export const SIM_MOTORS = 'motorCatalog.json';

/** The jar is compiled for this Java version. */
export const SIM_MIN_JAVA = 8;

/**
 * The Java versions to try, best first.  `jdks` is in the app's own order for builds (17, then 21, then the rest, with
 * Android Studio's bundled Java last); one too old for the jar, or of unknown version, is left out.
 */
export function simJavas(jdks: readonly JdkInfo[]): JdkInfo[] {
  return jdks.filter((j) => j.major >= SIM_MIN_JAVA);
}

/** The simulator's storage folder, when its command line has no --storage (robot/sim SimOptions.java reads it). */
export const SIM_STORAGE_ENV = 'KINETIC_SIM_STORAGE';

/**
 * How to run `java`.  Every value comes from the main process: the app's own files, its data folder, and a port from its
 * short list.  The same demo model as robot/sim/run-sim.ps1.
 *
 * No folder is on the command line: java.exe reads it in the laptop's own code page, so a user name with letters outside
 * that page would arrive as question marks.  The app's files are named from the working folder, and the storage folder is
 * an environment variable, which Java reads as Unicode.
 */
export function simCommand(opts: { resources: string; storage: string; port: number }): { args: string[]; cwd: string; env: Record<string, string> } {
  return { args: simArgs(opts.port), cwd: opts.resources, env: { [SIM_STORAGE_ENV]: opts.storage } };
}

function simArgs(portNumber: number): string[] {
  const port = String(portNumber);
  return [
    // A demo robot needs little memory: do not reserve a quarter of the laptop's.
    '-Xmx256m',
    '-jar', SIM_JAR,
    '--local-only',
    '--exit-with-parent',
    '--port', port,
    // One port only: Kinetic picked a free one, so it knows where the simulator answers.
    '--fallback-port', port,
    '--examples', SIM_EXAMPLES,
    '--motor-catalog', SIM_MOTORS,
    '--season', SIM_SEASON,
    '--season-param', 'firstTipLaunches=5',
    '--season-param', 'tipThreshold=10',
  ];
}

/** The simulator's own line once its server answers. */
export function isReadyLine(line: string): boolean {
  return line.startsWith('Kinetic simulator running:');
}

/** The simulator found its port taken (another program got it first). */
export function isPortBusyLine(line: string): boolean {
  return /Cannot start the simulator: ports? .*not free/.test(line);
}

export function portsBusyText(ports: readonly number[]): string {
  return `Other programs use ports ${ports.join(' and ')} on this laptop, for example another simulator. Close them, then start the simulator again.`;
}

export const NO_JAVA_TEXT = 'The simulator needs Java, and none was found on this laptop. Install Java 17, then start the simulator again.';
export const SIM_MISSING_TEXT = 'The simulator is missing from this copy of Kinetic. Install Kinetic again.';
export const SIM_STOPPED_TEXT = 'The simulator stopped by itself. Start it again to go on.';

/**
 * Why this Java did not start, or null: java.exe finds its own files in the laptop's code page too, so it cannot run from
 * a folder with other letters, for example in the folder of a user with such a name.
 */
export function javaFolderText(java: string, tail: readonly string[]): string | null {
  if (!/[^\x20-\x7e]/.test(java) || !tail.some((l) => /could not find java\.dll/i.test(l))) return null;
  return `Java cannot run from ${java}, because of the letters in that folder's name. Install Java 17 in Program Files, then start the simulator again.`;
}

/** Why it did not start, with the last thing it printed, which is the only clue to a broken Java. */
export function startFailedText(tail: readonly string[]): string {
  const last = [...tail].reverse().find((l) => l.trim() && !/^\s*at /.test(l))?.trim();
  return `The simulator could not start.${last ? ` It said: ${last.length > 200 ? `${last.slice(0, 200)}…` : last}` : ''}`;
}
