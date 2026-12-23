// Start or stop the simulator that ships with the app (robot/simulator.ts).  Nothing in the browser version, which
// cannot start programs.
import { isElectron } from '../lib/ipc';
import { startSimulator, stopSimulator, useSimulator } from '../robot/simulator';
import { Icon } from './icons';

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
