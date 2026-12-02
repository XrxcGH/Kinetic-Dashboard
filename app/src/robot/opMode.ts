// Whether an OpMode counts as running.  The FTC SDK reports its idle OpMode as "$Stop$Robot$" (every name it starts
// with "$" is internal), and a state message with no name means no OpMode either.
import type { OpModeStateMsg } from '@shared/protocol';

/** No OpMode name, or one of the SDK's internal ones ("$Stop$Robot$"). */
export function isIdleOpMode(name: string | null | undefined): boolean {
  return !name || name.startsWith('$');
}

/** No OpMode is in INIT or RUNNING. */
export function isIdleState(st: OpModeStateMsg | null | undefined): boolean {
  return !st || st.state === 'STOPPED' || isIdleOpMode(st.name);
}
