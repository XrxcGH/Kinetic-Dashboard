// The gamepad chord (LB+RB) and the card it starts: only the test the person last picked or started at the laptop.
import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type MutableRefObject } from 'react';
import { notify } from '../../components/toast';
import type { StartFn } from '../../tuning/TestControls';
import { playCue } from '../../tuning/runCues';
import { getRunSettings } from '../../tuning/runSettings';
import { clearChordTarget, setChordTarget } from '../../tuning/useGamepadRemote';
import { useDrivePage } from './pageStore';
import { DRIVE_TUNING_PAGE } from './pageState';

/**
 * The gamepad chord target for a card: while `key` is the test the person last picked or started at the laptop
 * (pageStore chordKey), LB+RB starts this card through the same path as its Start.  `refuse` names a reason a chord may
 * not start it now (shown as a toast; the card's own refusals show in its run view).
 */
export function useCardChord(key: string, startRef: MutableRefObject<StartFn | null>, refuse?: () => string | null): void {
  const chordKey = useDrivePage((s) => s.chordKey);
  const wrap = useRef<StartFn | null>(null);
  const refuseRef = useRef(refuse);
  refuseRef.current = refuse;
  wrap.current = (source, o) => {
    const why = source === 'gamepad' ? (refuseRef.current?.() ?? null) : null;
    if (why) {
      notify(why, 'warn');
      return why;
    }
    if (startRef.current) return startRef.current(source, o);
    // The person may be at the robot: say it out loud (the fault cue) as well as on screen.
    if (source === 'gamepad') {
      playCue('fault', getRunSettings());
      notify(CHORD_NOTHING_TO_START, 'warn');
    }
    return CHORD_NOTHING_TO_START;
  };
  useEffect(() => {
    if (chordKey !== key) return;
    setChordTarget({ pageId: DRIVE_TUNING_PAGE, key, startRef: wrap });
    return () => clearChordTarget(DRIVE_TUNING_PAGE);
  }, [chordKey, key]);
}

/** A chord aimed at a card with no Start (the Confirm step's runs live on Confirm; a later or manual test). */
export const CHORD_NOTHING_TO_START = 'Nothing to start here yet. Pick a test with a Start on the laptop.';

/** A click on a card's Start (or Run again) makes that card the chord target: the person started it at the laptop. */
export function onStartCapture(key: string) {
  return (e: ReactMouseEvent<HTMLElement>) => {
    const t = e.target as Element | null;
    if (t && typeof t.closest === 'function' && t.closest('.tc-start, [data-run-again], [data-without-limit]')) useDrivePage.setState({ chordKey: key });
  };
}
