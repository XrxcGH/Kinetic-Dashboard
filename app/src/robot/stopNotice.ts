// Every STOP that the robot has not confirmed soon says so, whichever button or key sent it (robot/store.ts opMode).
// The robot may still be moving, so the message names the Driver Station and stays until the robot answers a STOP or
// reports that no OpMode runs (robot/store.ts), a "STOP failed" message takes its place (robot/stopOpMode.ts), or the
// person closes it.  It never says that the robot stopped, nor that a STOP with no answer did not arrive.
import type { ResultMsg } from '@shared/protocol';
import { notify } from '../components/toast';

/** A robot that answers confirms STOP in well under a second, also after a lost packet or two. */
export const STOP_CONFIRM_MS = 1500;

/** Closes the message that is up, if any. */
let closeNotice: (() => void) | null = null;

export function clearStopNotice(): void {
  closeNotice?.();
  closeNotice = null;
}

export function showStopNotice(text: string): void {
  clearStopNotice();
  const closeWhen = new Promise<void>((resolve) => (closeNotice = resolve));
  notify(`${text} Press STOP on the Driver Station now.`, 'err', { title: 'STOP not confirmed', timeoutMs: 0, closeWhen });
}

/** Watches one STOP that just went out.  `silent`: the robot was not responding when it did, so say so at once. */
export function watchStop(answer: Promise<ResultMsg>, silent: boolean): void {
  // Not in this call: a STOP that could not go out at all is refused first, and its sender says that.
  const timer = setTimeout(
    () => showStopNotice(silent ? 'Kinetic sent STOP while the robot was not responding.' : 'Kinetic sent STOP, but the robot has not confirmed it.'),
    silent ? 0 : STOP_CONFIRM_MS,
  );
  const settled = () => clearTimeout(timer);
  answer.then(
    () => {
      settled();
      clearStopNotice();
    },
    settled, // no answer will come: a message that is up stays
  );
}
