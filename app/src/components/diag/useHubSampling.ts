// Hub readings while a Robot health view is on screen (DIAGNOSTICS-SPEC §4.2, §4.10, Q2): a visible Hubs card or Hub
// health widget asks the robot for hub-only readings (hwMonitor scope 'hubs') at 1 Hz, merged with every other monitor
// request by robot/hw.ts.  It follows the setting diag.autoHubSampling (Settings > Network > Robot health); the cards
// have no switch of their own since 1.9.1 (C8: their one control is Live readings, which asks for every device).  No
// request while the app is in competition mode (it makes no robot connection then, R704), during a replay, or while
// the window is hidden.
import { useEffect, useState, type RefObject } from 'react';
import { useRobot } from '../../robot/store';
import { useHwMonitor } from '../../robot/hw';
import { useDiagSettings } from '../../lib/appSettings';
import { isPageVisible, watchPageVisible } from './pageVisible';

/** The rate a visible health view asks for (hub readings are at most 2 Hz on the robot). */
export const HUB_SAMPLING_HZ = 1;


/** true while the element is on screen (any part of it intersects the viewport) and the window is visible. */
export function useOnScreen(ref: RefObject<Element | null>): boolean {
  const [inView, setInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => typeof document === 'undefined' || isPageVisible(document));
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(!!el);
      return;
    }
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) setInView(e.isIntersecting);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  // reads the visibility again once subscribed: a change since the first render is not missed
  useEffect(() => (typeof document === 'undefined' ? undefined : watchPageVisible(document, setPageVisible)), []);
  return inView && pageVisible;
}

let nextId = 0;

/**
 * Asks for hub readings at 1 Hz while `ref` is on screen and the setting diag.autoHubSampling is on.  `id` names the
 * consumer in robot/hw.ts (one per card or widget).  `live` is the setting.
 */
export function useHubSampling(ref: RefObject<Element | null>, idHint: string): { live: boolean; onScreen: boolean } {
  const live = useDiagSettings().autoHubSampling;
  const onScreen = useOnScreen(ref);
  const [id] = useState(() => `${idHint}-${++nextId}`);
  const blocked = useRobot((s) => s.competitionLocal || s.source === 'replay');
  const want = live && onScreen && !blocked;
  useEffect(() => {
    if (!want) return;
    void useHwMonitor.getState().request(id, { scope: 'hubs', hz: HUB_SAMPLING_HZ });
    return () => {
      void useHwMonitor.getState().request(id, null);
    };
  }, [want, id]);
  return { live, onScreen };
}
