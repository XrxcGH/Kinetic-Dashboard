// One STOP path for the whole app (OpMode Control button, its Esc key and Autonomous auto-stop, and the STOP in the
// connection bar), so the failure wording cannot drift apart.
import type { OpModeRun, OpModeStateMsg, ResultMsg } from '@shared/protocol';
import { useRobot } from './store';
import { notify } from '../components/toast';
import { isIdleState } from './opMode';
import { showStopNotice, showStopOffline, stopListeners } from './stopNotice';

/**
 * Tells the student that the robot refused STOP (`e`: its ResultMsg error string) or did not answer it (a thrown
 * exception: the STOP may have arrived all the same), and what to do now.  The robot may still be moving, so the toast
 * stays until it is closed, a later STOP is accepted, or the robot reports that nothing runs.
 */
export function notifyStopFailed(e: unknown): void {
  if (typeof e !== 'string') {
    // A timeout says the same as the sentence after it, so only another reason is named.
    const why = e instanceof Error && !/did not answer/.test(e.message) ? e.message.replace(/\.$/, '') : '';
    showStopNotice(`${why ? `${why}. ` : ''}The robot did not confirm STOP.`);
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
  else if (e instanceof NoAnswer) e.say();
  else notify(`The robot did not confirm ${action.toUpperCase()}: ${e instanceof Error && e.message ? e.message : 'no answer'}`, 'err');
}

/** An INIT or START without an answer for this long did not work: its button waits no longer. */
export const ANSWER_MS = 3000;

class NoAnswer extends Error {
  constructor(readonly say: () => void) {
    super('no answer');
  }
}

const activeRun = (s: OpModeStateMsg | null) => (s && !isIdleState(s) ? `${s.state} ${s.ts} ${s.name}` : '');

/**
 * Follows one INIT or START from its press.  `say` puts up "did not answer" and keeps it true: it goes away once the
 * answer or the OpMode arrives, or Kinetic reports a paused connection, and it asks for INIT when START cannot help.
 */
function followPress(action: 'init' | 'start', answer: Promise<ResultMsg>, name?: string) {
  const pressed = name ?? useRobot.getState().opModeState?.name;
  const before = activeRun(useRobot.getState().opModeState);
  let stopped = false;
  let done = false;
  /** Closes the message that is up, and what it says. */
  let close: (() => void) | null = null;
  let said = '';
  let unsubscribe: (() => void) | null = null;
  const end = () => {
    done = true;
    stopListeners.delete(onStop);
    unsubscribe?.();
    close?.();
  };
  const update = () => {
    if (done) return;
    const op = useRobot.getState().opModeState;
    const run = activeRun(op);
    // Another OpMode took its place: "Press START again" would start that one.
    if (run && run !== before && (action === 'init' || op?.state === 'RUNNING' || op?.name !== pressed)) return end();
    const again = action === 'start' && !stopped && run && op?.state === 'INIT' ? 'START' : 'INIT';
    const text = `The robot did not answer ${action.toUpperCase()}. Press ${again} again.`;
    if (text === said) return;
    close?.();
    said = text;
    // It stays while it is true, or until the person closes it.
    notify(text, 'err', { once: true, timeoutMs: 0, closeWhen: new Promise<void>((resolve) => (close = resolve)), onClose: end });
  };
  const onStop = (paused: boolean) => {
    if (paused) return end(); // its own message says what to press
    stopped = true;
    if (close) update();
  };
  stopListeners.add(onStop);
  return {
    end,
    say() {
      if (done) return;
      unsubscribe = useRobot.subscribe(update);
      answer.then(
        (r) => {
          if (done) return;
          end();
          if (!r.ok) notifyOpModeFailed(action, r.error ?? '');
        },
        () => undefined,
      );
      update();
    },
  };
}

/** Ends the follow of the last INIT or START. */
let endFollow: (() => void) | null = null;

/** Sends the command of a button.  Without an answer to INIT or START it throws after ANSWER_MS; the store itself waits on. */
export function pressOpMode(action: 'init' | 'start' | 'stop', name?: string, run?: OpModeRun): Promise<ResultMsg> {
  const answer = useRobot.getState().opMode(action, name, run);
  if (action === 'stop') return answer;
  // One press is followed at a time: the message of the one before would come back beside the new one.
  endFollow?.();
  const follow = followPress(action, answer, name);
  endFollow = follow.end;
  let timer: ReturnType<typeof setTimeout>;
  let late = false;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      late = true;
      reject(new NoAnswer(follow.say));
    }, ANSWER_MS);
  });
  return Promise.race([answer, timeout]).finally(() => {
    clearTimeout(timer);
    if (!late) follow.end();
  });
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
