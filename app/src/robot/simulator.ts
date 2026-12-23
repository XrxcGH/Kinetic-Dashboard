// The simulator that ships with the app (electron/ipc/simulator.ts), from the page's side: start it, connect to it, and
// put the robot address back once it is off.  The address to go back to is kept in localStorage, because connect()
// saves the address it goes to: Kinetic can quit, or stop, while the simulator is the saved robot.
import { create } from 'zustand';
import type { ConnectOver, SimulatorStatus } from '@shared/ipc';
import { notify } from '../components/toast';
import { ipcErrorText, isElectron, native, onNative, openExternal } from '../lib/ipc';
import { readJSON, removeLS, writeJSON } from '../lib/storage';
import { isLocalHost } from './competitionStatus';
import { useRobot } from './store';

/** Where the button for a missing Java goes. */
export const JAVA_URL = 'https://adoptium.net/temurin/releases/?version=17';
/** localStorage key: the connection to go back to when the simulator stops (SimulatorReturn). */
export const SIMULATOR_RETURN_KEY = 'kinetic.simulatorReturn';

interface SimulatorReturn {
  host: string;
  /** null = automatic. */
  port: number | null;
  over: ConnectOver;
  serial: string | null;
  /** Kinetic was connected, or trying to connect. */
  reconnect: boolean;
}

interface SimulatorState extends SimulatorStatus {
  /** stopSimulator() waits for it to end. */
  stopping: boolean;
}

export const useSimulator = create<SimulatorState>(() => ({ state: 'off', port: null, error: null, stopping: false }));

type Link = Pick<ReturnType<typeof useRobot.getState>, 'source' | 'status' | 'host' | 'port' | 'connectOver'>;

/** Kinetic is connected, or trying to connect, to the simulator on this port. */
function onSimulator(s: Link, port: number | null): boolean {
  return port != null && s.source === 'live' && s.status !== 'disconnected' && s.connectOver !== 'usb' && isLocalHost(s.host) && s.port === port;
}

/** The simulator runs, but Kinetic is not connected to it: another address was chosen, or the connection was ended. */
export function useSimulatorApart(): boolean {
  const port = useSimulator((s) => (s.state === 'running' && !s.stopping ? s.port : null));
  // A simulator that turned competition mode on has no server left to connect to.
  return useRobot((s) => port != null && !s.competitionLocal && !s.competitionRobot && !onSimulator(s, port));
}

/** Connects to the simulator that runs. */
export function connectToSimulator(): void {
  const { state, port } = useSimulator.getState();
  const s = useRobot.getState();
  if (state !== 'running' || port == null || onSimulator(s, port)) return;
  // Still at the simulator's address (after Disconnect): the address to go back to is the one saved before.
  if (!isLocalHost(s.host) || !readJSON<SimulatorReturn | null>(SIMULATOR_RETURN_KEY, null)) saveReturn(s);
  // "USB cable" always goes to the robot on the cable, whatever the address.
  if (s.connectOver === 'usb') s.setConnectOver('wifi');
  s.connect('localhost', port);
}

function saveReturn(s: ReturnType<typeof useRobot.getState>) {
  const back: SimulatorReturn = { host: s.host, port: s.portAuto ? null : s.port, over: s.connectOver, serial: s.usbSerial, reconnect: s.autoReconnect };
  writeJSON(SIMULATOR_RETURN_KEY, back);
}

/** Kinetic was connected to the simulator when stopSimulator() ended that connection. */
let stoppedWhileOn = false;

/** Puts the robot address back.  true when it also started connecting. */
function leaveSimulator(): boolean {
  const back = readJSON<SimulatorReturn | null>(SIMULATOR_RETURN_KEY, null);
  removeLS(SIMULATOR_RETURN_KEY);
  const s = useRobot.getState();
  // Another address chosen meanwhile is the one to keep.
  if (!back || typeof back.host !== 'string' || !isLocalHost(s.host)) return false;
  const reconnect = back.reconnect && (s.autoReconnect || stoppedWhileOn);
  s.setConnectOver(back.over, back.serial);
  s.connect(back.host, back.port);
  if (!reconnect) s.disconnect();
  return reconnect;
}

function onStatus(next: SimulatorStatus) {
  useSimulator.setState(next);
  // Also when the page that asked for the start was reloaded since.
  if (next.state === 'running') connectToSimulator();
  if (next.state !== 'off') return;
  leaveSimulator();
  if (next.error?.kind === 'stopped') notify(next.error.text, 'err');
}

/** Resolves once the simulator is off. */
function simulatorOff(): Promise<void> {
  return new Promise((resolve) => {
    const un = useSimulator.subscribe((s) => {
      if (s.state !== 'off') return;
      un();
      resolve();
    });
  });
}

/** Starts the simulator and connects to it.  A failure shows as a message. */
export async function startSimulator(): Promise<void> {
  if (useRobot.getState().competitionLocal) {
    notify('Competition mode is on, so Kinetic connects to nothing. Turn it off in Settings > Network, then start the simulator.', 'warn');
    return;
  }
  try {
    const s = await native.simulator.start();
    if (s.state === 'running' && s.port != null) {
      useSimulator.setState(s);
      connectToSimulator();
      notify('The simulator is running: a demo robot on this laptop. Stop it in Settings > Network.', 'ok', { closeWhen: simulatorOff() });
    } else if (s.error) {
      const java = s.error.kind === 'noJava';
      notify(s.error.text, 'err', java ? { action: { label: 'Get Java 17', onClick: () => openExternal(JAVA_URL) } } : {});
    }
  } catch (e) {
    notify(ipcErrorText(e), 'err');
  }
}

export async function stopSimulator(): Promise<void> {
  const { state, port } = useSimulator.getState();
  const s = useRobot.getState();
  // Ended here first: an OpMode that ends with the simulator is not a robot that was lost.
  stoppedWhileOn = state === 'running' && onSimulator(s, port);
  useSimulator.setState({ stopping: true });
  if (stoppedWhileOn) s.disconnect();
  try {
    await native.simulator.stop();
  } catch (e) {
    notify(ipcErrorText(e), 'err');
  } finally {
    stoppedWhileOn = false;
    useSimulator.setState({ stopping: false });
  }
}

/** Competition mode is on: Kinetic connects to nothing, so the simulator has no use. */
export async function stopSimulatorForCompetition(): Promise<void> {
  if (useSimulator.getState().state !== 'off') await stopSimulator();
}

/** Kinetic is connected to the simulator it started, not to a robot. */
export function onOwnSimulator(): boolean {
  const { state, port } = useSimulator.getState();
  return state === 'running' && onSimulator(useRobot.getState(), port);
}

let watching = false;

/**
 * At start-up, before the first connect(): follows the simulator, and puts the robot address back when Kinetic ended
 * while the simulator ran.  true when that already started connecting.
 */
export async function resumeSimulator(): Promise<boolean> {
  if (!isElectron || watching) return false;
  watching = true;
  onNative('simulator.status', onStatus);
  const s = await native.simulator.status().catch(() => null);
  if (s) useSimulator.setState(s);
  if (s?.state !== 'running') return leaveSimulator();
  // Still running: only the page reloaded.  Without a saved address it did so before it could connect.
  if (readJSON<SimulatorReturn | null>(SIMULATOR_RETURN_KEY, null)) return false;
  connectToSimulator();
  return true;
}
