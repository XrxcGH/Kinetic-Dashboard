// One STOP path for the whole app (OpMode Control button, its Esc key and Autonomous auto-stop, and the STOP in the
// connection bar), so the failure wording cannot drift apart.
import type { OpModeRun, ResultMsg } from '@shared/protocol';
import { useRobot } from './store';
import { notify } from '../components/toast';
import { showStopNotice, showStopOffline } from './stopNotice';

/**
 * Tells the student that the robot refused STOP (`e`: its ResultMsg error string) or did not answer it (a thrown
 * exception: the STOP may have arrived all the same), and what to do now.  The robot may still be moving, so the toast
 * stays until it is closed, a later STOP is accepted, or the robot reports that nothing runs.
 */
export function notifyStopFailed(e: unknown): void {
  if (typeof e !== 'string') {
    showStopNotice(`The robot did not confirm STOP (${e instanceof Error && e.message ? e.message : 'no answer'}).`);
    return;
  }
  showStopNotice(`Kinetic could not stop the OpMode (${e || 'the robot refused'}).`, 'STOP failed');
}

/**
 * Tells the student that an OpMode command was refused (`e`: the ResultMsg error string) or not answered (a thrown
 * exception).  Without an answer nobody knows whether it arrived, so that is what the toast says.
 */
export function notifyOpModeFailed(action: 'init' | 'start' | 'stop', e: unknown): void {
  if (action === 'stop') notifyStopFailed(e);
  else if (typeof e === 'string') notify(`${action.toUpperCase()} failed: ${e || 'the robot refused'}`, 'err');
  else if (e === NO_ANSWER) notify(`The robot did not answer ${action.toUpperCase()}. Press ${action.toUpperCase()} again.`, 'err');
  else notify(`The robot did not confirm ${action.toUpperCase()}: ${e instanceof Error && e.message ? e.message : 'no answer'}`, 'err');
}

/** An INIT or START without an answer for this long did not work: its button waits no longer. */
export const ANSWER_MS = 3000;
const NO_ANSWER = new Error('no answer');

/** Sends the command of a button.  Without an answer to INIT or START it throws after ANSWER_MS; the store itself waits on. */
export function pressOpMode(action: 'init' | 'start' | 'stop', name?: string, run?: OpModeRun): Promise<ResultMsg> {
  const answer = useRobot.getState().opMode(action, name, run);
  if (action === 'stop') return answer;
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(NO_ANSWER), ANSWER_MS)));
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

/**
 * Sends STOP; true once the robot accepted it.  Never throws: a failure or a missing connection is reported with a toast.
 * `run`: only for a STOP that nobody pressed (store.ts opMode).
 */
export async function sendStop(run?: OpModeRun): Promise<boolean> {
  const st = useRobot.getState();
  if (st.status !== 'connected') {
    showStopOffline();
    return false;
  }
  try {
    const r = await st.opMode('stop', undefined, run);
    if (!r.ok) notifyStopFailed(r.error || 'the robot refused');
    return r.ok;
  } catch (e) {
    notifyStopFailed(e);
    return false;
  }
}
