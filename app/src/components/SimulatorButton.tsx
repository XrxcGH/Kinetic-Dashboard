// Start or stop the simulator that ships with the app (robot/simulator.ts).  Nothing in the browser version, which
// cannot start programs.
import { isElectron } from '../lib/ipc';
import { connectToSimulator, startSimulator, stopSimulator, useSimulator, useSimulatorApart } from '../robot/simulator';
import { Icon } from './icons';

/** Goes back to a simulator that runs while Kinetic is not connected to it.  Nothing otherwise. */
export function SimulatorConnect({ className = '' }: { className?: string }) {
  return useSimulatorApart() ? (
    <button
      type="button"
      className={`btn ${className}`}
      onClick={(e) => {
        // This button goes away, so the focus moves to the row, card, or page around it: a second Enter there does
        // nothing.  On the button beside it, it would stop the simulator.
        e.currentTarget.closest<HTMLElement>('[tabindex="-1"]')?.focus({ preventScroll: true });
        connectToSimulator();
      }}
      title="The simulator is running, but Kinetic is not connected to it"
    >
      <Icon name="wifi" size={14} /> Connect to the simulator
    </button>
  ) : null;
}

export function SimulatorButton({ className = '', label = 'Start the simulator' }: { className?: string; label?: string }) {
  const state = useSimulator((s) => s.state);
  if (!isElectron) return null;
  const on = state === 'running';
  const busy = state === 'starting';
  return (
    <button
      type="button"
      className={`btn ${className}${busy ? ' busy' : ''}`}
      // Not `disabled` while it starts: the button keeps the keyboard focus.
      aria-disabled={busy || undefined}
      onClick={() => {
        if (!busy) void (on ? stopSimulator() : startSimulator());
      }}
      title={on ? 'Stop the demo robot and go back to your robot address' : 'Run a demo robot on this laptop, to try Kinetic without a robot'}
    >
      <Icon name={on ? 'stop' : 'play'} size={14} /> {busy ? 'Starting the simulator…' : on ? 'Stop the simulator' : label}
    </button>
  );
}
