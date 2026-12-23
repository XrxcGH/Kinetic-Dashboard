// One STOP path for the whole app (Drive Station button, its Esc key and Autonomous auto-stop, and the STOP in the
// connection bar), so the failure wording cannot drift apart.
import { useRobot } from './store';
import { notify } from '../components/toast';
import { clearStopNotice, showStopNotice } from './stopNotice';

/**
 * Tells the student that the robot refused STOP (`e`: its ResultMsg error string) or did not answer it (a thrown
 * exception: the STOP may have arrived all the same), and what to do now.  The robot may still be moving, so the toast
 * stays until it is closed.
 */
export function notifyStopFailed(e: unknown): void {
  if (typeof e !== 'string') {
    showStopNotice(`The robot did not confirm STOP (${e instanceof Error && e.message ? e.message : 'no answer'}).`);
    return;
  }
  clearStopNotice(); // this says it instead
  const reason = e || 'the robot refused';
  notify(`Kinetic could not stop the OpMode (${reason}). Press STOP on the Driver Station now.`, 'err', {
    title: 'STOP failed',
    timeoutMs: 0,
  });
}

/** Sends STOP.  Never throws: a failure or a missing connection is reported with a toast. */
export async function sendStop(): Promise<void> {
  const st = useRobot.getState();
  if (st.status !== 'connected') {
    notify('Not connected to the robot. Use the Driver Station to stop the robot.', 'err');
    return;
  }
  try {
    const r = await st.opMode('stop');
    if (!r.ok) notifyStopFailed(r.error || 'the robot refused');
  } catch (e) {
    notifyStopFailed(e);
  }
}
