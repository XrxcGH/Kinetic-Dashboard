// The app-side robot health watcher (DIAGNOSTICS-SPEC §4.2, plan P2): on every new batch of hub readings or motor
// currents, robot/hubs.ts detectFaults looks for a possible brownout (a hub's minimum input at or below 9 V), a hub
// that stopped responding, and a motor above the "Warn above" setting on two readings in a row, and each new fault is
// latched in robot/diagFaults.ts (the Hubs card, the status bar, and Test Day read it there).  Display only: the
// robot's own PowerGuard does any stopping.  Imported once for its side effect by shell/StatusBar.tsx (always mounted),
// so it runs on every page.  It never sends anything to the robot, and it ignores replays (a recording's faults are
// not this robot's).
import { useRobot, type RobotStore } from './store';
import { useDiagFaults } from './diagFaults';
import { useHwMonitor } from './hw';
import { detectFaults, type FaultScanState } from './hubs';
import { peekDiagSettings } from '../lib/appSettings';
import { freshHealthSample } from '../components/diag/diagSample';

/** The fastest monitor rate at which the robot reads every motor's current (DIAGNOSTICS-SPEC §3.2). */
const MOTOR_CURRENT_MAX_HZ = 5;

let scan: FaultScanState | null = null;
let seen: Record<string, number> = {};

function reset() {
  scan = null;
  seen = {};
}

/** The monitor's period while it reads every motor's current (the robot sends a steady current only once), else null. */
function motorRepeatMs(): number | null {
  const sent = useHwMonitor.getState().sent;
  return sent?.enabled && sent.scope === 'all' && sent.hz > 0 && sent.hz <= MOTOR_CURRENT_MAX_HZ ? 1000 / sent.hz : null;
}

function look(s: RobotStore) {
  if (s.status !== 'connected' || s.source !== 'live' || !s.hello?.features.diag) return;
  const devices = s.devices?.devices;
  if (!devices?.length) return;
  const fresh = freshHealthSample(devices, s.values, s.valueTs, seen, Date.now(), motorRepeatMs());
  seen = fresh.seen;
  if (!fresh.sample) return;
  const { faults, state } = detectFaults(scan, fresh.sample, peekDiagSettings());
  scan = state;
  const store = useDiagFaults.getState();
  for (const f of faults) store.latch(f);
}

useRobot.subscribe((s, p) => {
  // a new connection, a lost one, or a replay starts the scan over (the latched faults stay until cleared)
  if (s.status !== p.status || s.source !== p.source) reset();
  if (s.valueTs === p.valueTs && s.devices === p.devices) return;
  look(s);
});

// a motor that keeps reading the same current sends nothing more: look again each second
if (typeof window !== 'undefined') window.setInterval(() => look(useRobot.getState()), 1000);
