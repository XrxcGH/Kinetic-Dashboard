// Practice follows the match-wide alliance (robot/alliance.ts, the connection bar's chip): the practice clock's
// alliance, which the score sheet and the shot log read, is always the match-wide one.  The Practice page's own Red /
// Blue choice sets the match-wide alliance too; when that is refused (the robot runs an OpMode), Practice goes back.
import { usePracticeClock } from './clockStore';
import { matchAlliance, setMatchAlliance, useMatchAllianceStore } from '../robot/alliance';

let linked = false;

/** Links the practice alliance to the match-wide one (once). */
export function linkPracticeAlliance(): void {
  if (linked) return;
  linked = true;
  const push = () => {
    const a = matchAlliance();
    if (usePracticeClock.getState().alliance !== a) usePracticeClock.setState({ alliance: a });
  };
  push();
  useMatchAllianceStore.subscribe(push);
  usePracticeClock.subscribe((s, prev) => {
    if (s.alliance === prev.alliance || s.alliance == null || s.alliance === matchAlliance()) return;
    void setMatchAlliance(s.alliance).then(push); // refused, or a fixed auto uses the other one
  });
}
