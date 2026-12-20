// Run in simulator: the pure part of the Simulator tab and the sim bar (phase, button words, how a run ended).
import type { SimRunStatus } from '@shared/ipc';
import { vocab } from '../../lib/vocab.ts';

/** building = Gradle compiles for the simulator; starting = the host boots; running = Kinetic answers in the simulator. */
export type SimPhase = 'idle' | 'building' | 'starting' | 'running' | 'other';

/**
 * The phase from the page's own step and the runner's status.  `other` is a run of the project's own sim command (the
 * 3D Field's Run sim), which holds the one run slot too.
 */
export function simPhase(busy: 'build' | 'start' | null, st: SimRunStatus | null): SimPhase {
  if (busy === 'build') return 'building';
  if (busy === 'start') return 'starting';
  if (!st || st.state !== 'running') return 'idle';
  if (!st.ftc) return 'other';
  return st.ftc.phase === 'ready' ? 'running' : 'starting';
}

/** The host's exit codes (robot/desktop/host/README.md). */
const exitText = (): Readonly<Record<number, string>> => ({
  0: 'The simulator ended.',
  2: 'The simulator did not start: Kinetic gave it an option it does not know. Update Kinetic in this project, then try again.',
  3: 'The simulated robot did not start. The Output card shows why.',
  4: `A stuck ${vocab('opMode')} did not stop, so the simulator ended, as a robot restarts its app.`,
  5: 'The simulator failed. The Output card shows why.',
});

/** How a run that was not stopped ended, in one sentence (with the last error the host reported, when there is one). */
export function simExitText(st: Pick<SimRunStatus, 'exitCode' | 'error' | 'ftc'>): string {
  if (st.error) return `The simulator did not start: ${st.error}`;
  const known = st.exitCode != null ? exitText()[st.exitCode] : undefined;
  const base = known ?? `The simulator ended with code ${st.exitCode ?? 'unknown'}.`;
  const last = st.ftc?.errors.at(-1);
  return st.exitCode !== 0 && last ? `${base} Last error${last.opMode ? ` in ${last.opMode}` : ''}: ${last.message}` : base;
}

/** The Run button's words and whether it can be pressed, for the Simulator tab. */
export function runButton(phase: SimPhase): { label: string; busy: boolean } {
  switch (phase) {
    case 'building':
      return { label: 'Building…', busy: true };
    case 'starting':
      return { label: 'Starting…', busy: true };
    default:
      return { label: 'Run in simulator', busy: false };
  }
}
