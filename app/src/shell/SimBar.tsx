// Sim bar (FTC-SIM-SPEC §5.1, FS6): a strip under the connection bar while the app is connected to a simulator, so a
// simulated robot is never mistaken for the real one.  It says so in words (not only by color), and it has the
// simulator's own actions: open the Drive Station, and stop a run that Run in simulator started.  Pause, Speed,
// Faults, and the resets join it in later steps (FS11, FS13).  Mounted by ConnectionBar, right under it.
import { useRobot } from '../robot/store';
import { navigate } from '../lib/nav';
import { vocab } from '../lib/vocab';
import { Icon } from '../components/icons';
import { stopSimulator, useSimRun } from '../pages/code/simRunStore';
import './simBar.css';

export function SimBar() {
  const shown = useRobot((s) => s.source === 'live' && s.status === 'connected' && !!s.hello?.robot.sim);
  const ownRun = useSimRun((s) => s.status?.state === 'running' && !!s.status.ftc);
  if (!shown) return null;
  return (
    <div className="sim-bar" role="region" aria-label="Simulator">
      <span className="sim-bar-mark" aria-hidden>
        <Icon name="desktop" size={15} />
      </span>
      <p className="sim-bar-text">
        <strong>Simulator.</strong> The code runs on this laptop, not on a robot.
      </p>
      <button type="button" className="btn small" onClick={() => navigate('driver')} title={`Choose an ${vocab('opMode')} and drive with a controller`}>
        <Icon name="play" size={14} /> Drive Station
      </button>
      {ownRun && (
        <button type="button" className="btn small" onClick={() => void stopSimulator()} title="Stop the simulator and everything it started">
          <Icon name="stop" size={14} /> Stop simulator
        </button>
      )}
    </div>
  );
}
