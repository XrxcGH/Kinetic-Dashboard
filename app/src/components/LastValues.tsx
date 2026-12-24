// "Last values, 0:20 ago": the one line of a page or a section whose robot values are not live, with the words of the
// Dashboard's cards (dashboard/WidgetFrame.tsx).  The values under it get the class `is-old` (styles/states.css).
import { notLiveTip, useNotResponding } from '../robot/reach';
import { useRobotLive } from '../robot/selectors';
import { Age } from './Age';
import { Icon } from './icons';
import './panelKit.css';

/** `since`: useOldSince() of what the page or the section shows (null: live, so nothing is said). */
export function LastValues({ since, className = 'sp-note' }: { since: number | null; className?: string }) {
  const silent = useNotResponding();
  const live = useRobotLive();
  if (since == null) return null;
  return (
    <span className={`last-values ${className}`} title={notLiveTip(silent, live)}>
      <Icon name="clock" size={14} />
      <span>
        Last values, <Age since={since} /> ago
      </span>
    </span>
  );
}
