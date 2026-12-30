// Every STOP that the robot has not confirmed soon says so, whichever button or key sent it (robot/store.ts opMode).
// The robot may still be moving, so the message names the Driver Station and stays until the robot answers a STOP or
// reports that no OpMode runs (robot/store.ts), a "STOP failed" message takes its place (robot/stopOpMode.ts), or the
// person closes it.  It never says that the robot stopped, nor that a STOP with no answer did not arrive.
//
// A STOP that the robot accepted while the OpMode goes on says that too, until that run ends.  There is one STOP message:
// a new one takes the place of the last, and a STOP sent again with the same result leaves it as it is.
//
// A link lost while an OpMode was in INIT or running says so too (showLostNotice), until Kinetic connects again or the
// person presses Disconnect.  Only one of the two messages is up: the STOP one, which says more.
import type { OpModeRun, OpModeStateMsg, ResultMsg } from '@shared/protocol';
import { notify } from '../components/toast';

/** A robot that answers confirms STOP in well under a second, also after a lost packet or two. */
export const STOP_CONFIRM_MS = 1500;
/** An OpMode that goes on this long after the robot accepted STOP did not stop (the SDK gives it about a second). */
export const STOP_EFFECT_MS = 2000;
/** How long a message about an automatic STOP stays when the robot is safe. */
const READ_MS = 12_000;

/** Closes the message that is up, if any, and what it says. */
let closeNotice: (() => void) | null = null;
let said: { title: string; text: string } | null = null;
/** The run (opModeState.ts) that the message says goes on after STOP. */
let stillTs: number | null = null;

export function clearStopNotice(): void {
  closeNotice?.();
  closeNotice = null;
  said = null;
  stillTs = null;
}

function say(title: string, text: string): void {
  if (said?.title !== title || said.text !== text) clearStopNotice();
  clearLostNotice();
  said = { title, text };
  const closeWhen = new Promise<void>((resolve) => (closeNotice = resolve));
  notify(text, 'err', { title, timeoutMs: 0, once: true, closeWhen, stop: true });
}

/** Closes the lost-link message that is up or about to be, if any. */
let closeLost: (() => void) | null = null;

export function clearLostNotice(): void {
  closeLost?.();
  closeLost = null;
  for (const close of closeOffline.splice(0)) close();
}

/** Closes the messages of STOPs that had no connection to go out on. */
const closeOffline: (() => void)[] = [];

/** STOP was pressed while not connected: said until its time is over, or the link is back. */
export function showStopOffline(): void {
  const closeWhen = new Promise<void>((resolve) => closeOffline.push(resolve));
  notify('Not connected to the robot. Use the Driver Station to stop the robot.', 'err', { once: true, stop: true, closeWhen });
}

/** The link was lost while `name` was running, or else in INIT. */
export function showLostNotice(name: string, running: boolean): void {
  clearLostNotice();
  const closeWhen = new Promise<void>((resolve) => (closeLost = resolve));
  const close = closeLost;
  // Not in this call: a STOP that the lost link took with it says so first.
  setTimeout(() => {
    if (closeLost !== close) return;
    if (said) {
      say(said.title, said.text); // the person may have closed it before the link was lost
      return;
    }
    const what = running ? `while ${name} was running. It may still be running.` : `while ${name} was in INIT. It may be running now.`;
    notify(`Lost the robot ${what} Use the Driver Station to stop it.`, 'err', { timeoutMs: 0, closeWhen, stop: true });
  }, 0);
}

export function showStopNotice(text: string, title = 'STOP not confirmed'): void {
  say(title, `${text} Press STOP on the Driver Station now.`);
}

/** Told of every STOP that goes out, and when a paused INIT or START is reported (paused). */
export const stopListeners = new Set<(paused: boolean) => void>();

/** A pause of the connection ended an INIT or START that somebody just pressed: they see nothing else of it. */
export function showPausedStart(action: 'init' | 'start'): void {
  for (const f of stopListeners) f(true);
  notify(`The connection paused after ${action.toUpperCase()}, so Kinetic sent STOP too. Press INIT again.`, 'warn', { timeoutMs: READ_MS, once: true });
}

/** The robot reported an OpMode state (`idle`: nothing runs), which can end what the STOP message says. */
export function noteOpModeState(idle: boolean, ts: number): void {
  if (idle || (stillTs != null && ts !== stillTs)) clearStopNotice();
}

/** The OpMode that goes on because the robot ignored an automatic STOP meant for another run, else null. */
export function otherRun(r: ResultMsg): string | null {
  const name = r.ok ? (r.data as { otherRun?: unknown } | null | undefined)?.otherRun : null;
  return typeof name === 'string' && name ? name : null;
}

/**
 * Watches one STOP that just went out.  `silent`: the robot was not responding when it did, so say so at once.
 * `active`: the OpMode in INIT or running by the robot's last report, or null.  `run`: what an automatic STOP was for.
 */
export function watchStop(answer: Promise<ResultMsg>, silent: boolean, active: () => OpModeStateMsg | null, run?: OpModeRun): void {
  for (const f of stopListeners) f(false);
  const aimed = active();
  // Not in this call: a STOP that could not go out at all is refused first, and its sender says that.
  const timer = setTimeout(
    () => showStopNotice(silent ? 'Kinetic sent STOP while the robot was not responding.' : 'Kinetic sent STOP, but the robot has not confirmed it.'),
    silent ? 0 : STOP_CONFIRM_MS,
  );
  const settled = () => clearTimeout(timer);
  answer.then(
    (r) => {
      settled();
      if (!r.ok) return; // its sender says why
      const other = otherRun(r);
      if (other) {
        const text =
          other === run?.name
            ? `${other} was started again, so the automatic STOP for its last run did not stop it.`
            : `${other} is active now, so the automatic STOP for ${run?.name} did not stop it.`;
        notify(text, 'info', { timeoutMs: READ_MS, once: true });
        return;
      }
      if (stillTs == null) clearStopNotice();
      const was = aimed ?? active();
      if (!was) return;
      setTimeout(() => {
        const now = active();
        if (now?.ts !== was.ts) return;
        showStopNotice(`${now.name} is still ${now.state === 'RUNNING' ? 'running' : 'in INIT'} after STOP.`, 'STOP did not work');
        stillTs = now.ts;
      }, STOP_EFFECT_MS);
    },
    settled, // no answer will come: a message that is up stays
  );
}
