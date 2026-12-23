// The Device Tester's robot commands (hwSet), and the reason a card's controls are off.
import { useRobot } from '../../robot/store';
import { OFF_NOT_RESPONDING } from '../../robot/opMode';
import { notify } from '../../components/toast';
import { errorText } from '../../lib/text';

/** The tester's hwSet props (currentLimit and clearFault ignore the name; the robot needs hello.features.diag for them). */
type TesterProp = 'power' | 'position' | 'velocity' | 'stop' | 'currentLimit' | 'clearFault';

export function sendSet(name: string, prop: TesterProp, value?: number) {
  return useRobot.getState().send({ t: 'hwSet', name, prop, value });
}

/**
 * One tester command that reports a refusal or a lost connection as an error toast (unless `quiet`, for a try that will
 * be repeated); true when the robot accepted it.
 */
export async function requestSet(what: string, prop: TesterProp, value?: number, quiet = false): Promise<boolean> {
  try {
    const r = await useRobot.getState().request({ t: 'hwSet', name: '*', prop, value }, 2000);
    if (r.ok) return true;
    if (!quiet) notify(`${what}: ${r.error ?? 'refused'}`, 'err');
  } catch (e) {
    if (!quiet) notify(`${what}: ${errorText(e)}`, 'err');
  }
  return false;
}

export function stopAll() {
  sendSet('*', 'stop');
}

/** Why a device cannot be commanded right now (null when it can), and the id of the text that says so. */
export interface CardGate {
  /** The tester runs (INIT or RUNNING). */
  active: boolean;
  /** Connected, live, and not in competition mode. */
  canSend: boolean;
  /** Connected, but the robot is not responding. */
  quiet: boolean;
  /** Competition mode is on (it says so rather than asking for a connection). */
  competition: boolean;
  /** The id of the tester status text (it says to start the tester). */
  notActiveId: string;
}

export function gateReason(g: CardGate): [string | null, string | undefined] {
  // competition mode first: the tester cannot be started then, so "start the tester" would send the team the wrong way
  if (g.competition) return ['Competition mode is on: the tester sends nothing to the robot', undefined];
  if (!g.active) return ['Start the Device Tester first', g.notActiveId];
  if (!g.canSend) return ['Needs a live connection to the robot', undefined];
  if (g.quiet) return [OFF_NOT_RESPONDING, undefined];
  return [null, undefined];
}
