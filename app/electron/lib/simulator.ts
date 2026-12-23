// The simulator the app ships (electron/ipc/simulator.ts runs it): which Java to use, the command line, and what its
// output means.  Pure, so node tests and scripts/build-sim.mjs load it directly.  No electron import.
import path from 'node:path';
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

/**
 * The arguments for `java`.  Every value comes from the main process: the app's own files, its data folder, and a port
 * from its short list.  The same demo model as robot/sim/run-sim.ps1.
 */
export function simArgs(opts: { resources: string; storage: string; port: number }): string[] {
  const res = (name: string) => path.join(opts.resources, name);
  const port = String(opts.port);
  return [
    // A demo robot needs little memory: do not reserve a quarter of the laptop's.
    '-Xmx256m',
    '-jar', res(SIM_JAR),
    '--local-only',
    '--exit-with-parent',
    '--port', port,
    // One port only: Kinetic picked a free one, so it knows where the simulator answers.
    '--fallback-port', port,
    '--storage', opts.storage,
    '--examples', res(SIM_EXAMPLES),
    '--motor-catalog', res(SIM_MOTORS),
    '--season', res(SIM_SEASON),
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

/** Why it did not start, with the last thing it printed, which is the only clue to a broken Java. */
export function startFailedText(tail: readonly string[]): string {
  const last = [...tail].reverse().find((l) => l.trim() && !/^\s*at /.test(l))?.trim();
  return `The simulator could not start.${last ? ` It said: ${last.length > 200 ? `${last.slice(0, 200)}…` : last}` : ''}`;
}
