// Ends the first-run setup card (FirstRunCard.tsx) once its last step was reached, on whichever page that happens (the
// deploy step is on Code & Deploy).  It is saved at once, so the next start has no card.  In this session the card says
// "All set" until the user leaves the Dashboard or the connection ends.
import { finishFirstRun, setFirstRun, useFirstRun } from '../lib/firstRun';
import { useNav } from '../lib/nav';
import { useRobot } from '../robot/store';

type Link = Pick<ReturnType<typeof useRobot.getState>, 'status' | 'source' | 'hello'>;

/** What Kinetic is connected to: the team's robot, a simulator, or nothing (also in a replay). */
export function connectedTo(s: Link): 'robot' | 'sim' | null {
  if (s.status !== 'connected' || s.source === 'replay' || !s.hello) return null;
  return s.hello.robot.sim ? 'sim' : 'robot';
}

function check() {
  const { state, finished } = useFirstRun.getState();
  if (state === 'new' || state === 'done') return;
  const reached = connectedTo(useRobot.getState()) === (state === 'simulator' ? 'sim' : 'robot');
  if (reached && !finished) finishFirstRun();
  else if (!reached && finished) setFirstRun('done');
}

let watching = false;

export function watchFirstRun(): void {
  if (watching || useFirstRun.getState().state === 'done') return;
  watching = true;
  useRobot.subscribe(check);
  useFirstRun.subscribe(check);
  useNav.subscribe((now, was) => {
    if (was.page === 'dashboard' && now.page !== 'dashboard' && useFirstRun.getState().finished) setFirstRun('done');
  });
}
