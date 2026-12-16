// Leaving a test page stops its running test (SOLO-TESTING-SPEC §2.12, §4.4.9): mounted once by a page that has no leave
// guard of its own (Mechanisms, Test Day's mechanism checks).  Any navigation away (lib/nav.ts navigate()) or the page's
// unmount sends testStop with the leave reason when a test of that target kind is starting, running, or stopping.
import { useEffect } from 'react';
import type { TestTarget } from '@shared/protocol';
import { useNav } from '../lib/nav';
import { isTestActive, testSession, type TestSessionState } from '../robot/testSession';
import { STOP_REASON_LEFT } from './runModel';

/** Whether leaving now should stop the session's test (pure). */
export function leaveStops(s: Pick<TestSessionState, 'phase' | 'target'>, kind: TestTarget['kind']): boolean {
  return isTestActive(s) && s.target?.kind === kind;
}

export function useStopOnLeave(kind: TestTarget['kind'], reason: string = STOP_REASON_LEFT): void {
  useEffect(() => {
    const stopIfRunning = () => {
      if (leaveStops(testSession.getState(), kind)) testSession.stop(reason);
    };
    const unsub = useNav.subscribe((s, prev) => {
      if (s.page !== prev.page) stopIfRunning();
    });
    return () => {
      unsub();
      stopIfRunning();
    };
  }, [kind, reason]);
}
