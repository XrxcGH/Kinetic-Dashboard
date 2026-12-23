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

/**
 * Tells the student that an OpMode command was refused (`e`: the ResultMsg error string) or not answered (a thrown
 * exception).  Without an answer nobody knows whether it arrived, so that is what the toast says.
 */
export function notifyOpModeFailed(action: 'init' | 'start' | 'stop', e: unknown): void {
  if (action === 'stop') notifyStopFailed(e);
  else if (typeof e === 'string') notify(`${action.toUpperCase()} failed: ${e || 'the robot refused'}`, 'err');
  else notify(`The robot did not confirm ${action.toUpperCase()}: ${e instanceof Error && e.message ? e.message : 'no answer'}`, 'err');
}

/** Sends STOP; true once the robot accepted it.  Never throws: a failure or a missing connection is reported with a toast. */
export async function sendStop(): Promise<boolean> {
  const st = useRobot.getState();
  if (st.status !== 'connected') {
    notify('Not connected to the robot. Use the Driver Station to stop the robot.', 'err');
    return false;
  }
  try {
    const r = await st.opMode('stop');
    if (!r.ok) notifyStopFailed(r.error || 'the robot refused');
    return r.ok;
  } catch (e) {
    notifyStopFailed(e);
    return false;
  }
}
