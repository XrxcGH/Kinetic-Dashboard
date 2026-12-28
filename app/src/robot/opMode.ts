// Whether an OpMode counts as running, and whether it is an autonomous or a driver OpMode.  The FTC SDK reports its
// idle OpMode as "$Stop$Robot$" (every name it starts with "$" is internal), and a state message with no name means
// no OpMode either.
import type { OpModeInfo, OpModeStateMsg } from '@shared/protocol';

/** No OpMode name, or one of the SDK's internal ones ("$Stop$Robot$"). */
export function isIdleOpMode(name: string | null | undefined): boolean {
  return !name || name.startsWith('$');
}

/** No OpMode is in INIT or RUNNING. */
export function isIdleState(st: OpModeStateMsg | null | undefined): boolean {
  return !st || st.state === 'STOPPED' || isIdleOpMode(st.name);
}

/**
 * The kind of the OpMode in INIT or RUNNING: its SDK flavor (AUTONOMOUS or TELEOP), else "auto" in its name; null when
 * none runs.  The dashboard's tab switching (dashboard/robotEvents.ts modeForOpMode) adds its testing rules on top.
 */
export function opModeKind(state: OpModeStateMsg | null | undefined, opModes: readonly OpModeInfo[]): 'auto' | 'teleop' | null {
  const name = state && !isIdleState(state) ? state.name : null;
  if (!name) return null;
  const flavor = opModes.find((o) => o.name === name)?.flavor;
  if (flavor === 'AUTONOMOUS') return 'auto';
  if (flavor === 'TELEOP') return 'teleop';
  return /auto/i.test(name) ? 'auto' : 'teleop';
}

/** Why INIT and START are off while a connected robot is silent (robot/silence.ts). */
export const OFF_NOT_RESPONDING = 'The robot is not responding';

export interface OpModeButtonInput {
  connected: boolean;
  /** Connected, but silent: INIT and START are not sent, since they could arrive seconds later (robot/store.ts opMode). */
  notResponding?: boolean;
  /** Competition mode keeps Kinetic off the robot (the app's setting, or the robot's own). */
  competition: boolean;
  /** The robot's features.opmodeControl; only false turns the buttons off. */
  controlOn?: boolean;
  state: OpModeStateMsg['state'];
  /** The chosen OpMode, when the robot has it. */
  selected: string | null;
  /** The OpMode START would start: the one in INIT (null: none, or INIT is for another one than this card's). */
  inInit: string | null;
  /** The chosen OpMode that the robot does not have now. */
  missing?: string | null;
  /** The OpMode in INIT that the person has to confirm first (robot/initGuard.ts). */
  unconfirmed?: string | null;
  /** INIT is off while an OpMode is in INIT (the dashboard card). */
  initOnce?: boolean;
}

/** The tooltips of INIT and START: what the button does, or why it is off. */
export function opModeButtonTitles(i: OpModeButtonInput): { init: string; start: string } {
  const off = !i.connected
    ? i.competition
      ? 'Competition mode is on'
      : 'Connect to the robot first'
    : i.notResponding
      ? OFF_NOT_RESPONDING
    : i.controlOn === false
      ? 'OpMode control is turned off on this robot'
      : i.state === 'RUNNING'
        ? 'Already running: press STOP first'
        : null;
  if (off) return { init: off, start: off };
  const choose = i.missing ? `${i.missing} is not on the robot` : 'Choose an OpMode first';
  return {
    init: i.initOnce && i.state === 'INIT' ? 'Already initialized: press START or STOP' : i.selected ? `Initialize ${i.selected}` : choose,
    start: i.unconfirmed ? `Confirm ${i.unconfirmed} first` : i.state === 'INIT' && i.inInit ? `Start ${i.inInit}` : i.selected ? 'Press INIT first' : choose,
  };
}

/**
 * The seconds a match timer counts from: the period of the OpMode in INIT or RUNNING, else the card's own period, else
 * null (nothing runs and the card has no period, so there is no time to show).
 */
export function matchTimerTotal(
  active: 'auto' | 'teleop' | null,
  period: 'auto' | 'teleop' | undefined,
  seconds: { auto: number; teleop: number },
): number | null {
  const p = active ?? period;
  return p === 'auto' || p === 'teleop' ? Math.max(0, seconds[p]) : null;
}
