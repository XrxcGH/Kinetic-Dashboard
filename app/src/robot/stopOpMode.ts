// One STOP path for the whole app (Drive Station button, its Esc key and Autonomous auto-stop, and the STOP in the
// connection bar), so the failure wording cannot drift apart.
import { useRobot } from './store';
import { notify } from '../components/toast';
import { clearStopNotice } from './stopNotice';

/**
 * Tells the student that STOP did not reach the robot and what to do now.  The robot may still be moving, so the
 * toast stays until it is closed.  `e` is the reason: a ResultMsg error string or a thrown exception.
 */
export function notifyStopFailed(e: unknown): void {
  clearStopNotice(); // this says it instead
  const reason = e instanceof Error && e.message ? e.message : typeof e === 'string' && e ? e : 'the robot did not answer';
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
