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
