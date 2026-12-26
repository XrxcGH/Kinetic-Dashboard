// INIT, then START as soon as the robot reports that OpMode in INIT (Start Device Tester).  Between the two, anyone may
// stop the robot or choose another OpMode, so any of these ends the wait and START is never sent: a STOP from anywhere in
// Kinetic, another OpMode, the OpMode ending, a lost link, the page going away, a pause of the computer, or no report in
// time.  After a pause the OpMode stays in INIT, where it moves nothing by itself.
import { useRobot } from './store';
import { stopCount } from './autoStop';
import { isIdleState } from './opMode';
import { watchPause } from '../tuning/countdown';

/** How long the robot has to report INIT after it accepted it. */
export const INIT_WAIT_MS = 5000;
const POLL_MS = 100;

/**
 * Sends INIT and START for `name` through `act`.  `cancelled`: the page is gone, or stopped it.  Returns why START was not sent when nobody
 * at the laptop caused it, else null (`act` reports its own failures).
 */
export async function initThenStart(
  name: string,
  label: string,
  act: (action: 'init' | 'start', name: string) => Promise<boolean>,
  cancelled: () => boolean,
): Promise<string | null> {
  const stops = stopCount();
  const pause = watchPause();
  let lastTs = useRobot.getState().opModeState?.ts;
  let over = false;
  let why: string | null = null;
  const off = useRobot.subscribe((s) => {
    if (over) return;
    if (s.status !== 'connected' || s.source !== 'live') over = true;
    const st = s.opModeState;
    if (over || !st || st.ts === lastTs) return;
    lastTs = st.ts;
    if (st.name === name) over = st.state !== 'INIT';
    else if (!isIdleState(st)) {
      over = true;
      why = `START was not sent, because the robot switched to ${st.name}.`;
    }
  });
  const ended = () => over || stopCount() !== stops || cancelled();
  try {
    if (!(await act('init', name))) return null;
    const t0 = performance.now();
    while (!ended()) {
      if (pause.paused()) return `START was not sent, because the computer paused. ${label[0].toUpperCase()}${label.slice(1)} may be in INIT: stop it, then start it again.`;
      const st = useRobot.getState().opModeState;
      if (st?.name === name && st.state === 'INIT') {
        await act('start', name);
        return null;
      }
      if (performance.now() - t0 >= INIT_WAIT_MS) return `START was not sent, because the robot did not report ${label} in INIT. Try again.`;
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    return why;
  } finally {
    pause.stop();
    off();
  }
}
