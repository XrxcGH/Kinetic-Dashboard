// Per-widget environment provided by the dashboard host (WidgetFrame), plus store hooks that honor the widget's
// "update period" (render throttle) setting.  Widgets that show fast topics (50 Hz) should use these instead of
// useRobot / useTopicValue so a dense dashboard stays smooth.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { TopicValue } from '@shared/protocol';
import { useRobot, type RobotStore } from '../robot/store';

export interface WidgetEnv {
  id: string;
  /** Render throttle in ms (default 50). */
  updatePeriodMs: number;
  editing: boolean;
  /** true when robot data is flowing (connected or replaying). */
  connected: boolean;
}

export const DEFAULT_UPDATE_PERIOD_MS = 50;

export const WidgetEnvContext = createContext<WidgetEnv>({
  id: '',
  updatePeriodMs: DEFAULT_UPDATE_PERIOD_MS,
  editing: false,
  connected: true,
});

export function useWidgetEnv(): WidgetEnv {
  return useContext(WidgetEnvContext);
}

/**
 * Like useRobot(selector) but re-renders at most once per the widget's update period.  Outside a widget (no
 * provider) it uses the default 50 ms.  `equal` defaults to Object.is.
 */
export function useThrottledRobot<T>(selector: (s: RobotStore) => T, equal: (a: T, b: T) => boolean = Object.is): T {
  const { updatePeriodMs } = useWidgetEnv();
  const selRef = useRef(selector);
  selRef.current = selector;
  const eqRef = useRef(equal);
  eqRef.current = equal;
  const [value, setValue] = useState<T>(() => selector(useRobot.getState()));
  const lastRef = useRef<T>(value);

  useEffect(() => {
    let timer: number | null = null;
    let lastEmit = 0;
    const emit = () => {
      timer = null;
      lastEmit = performance.now();
      const v = selRef.current(useRobot.getState());
      if (!eqRef.current(v, lastRef.current)) {
        lastRef.current = v;
        setValue(() => v);
      }
    };
    // Pick up a change that happened between render and subscribe.
    emit();
    const unsub = useRobot.subscribe((s) => {
      const v = selRef.current(s);
      if (eqRef.current(v, lastRef.current)) return;
      if (timer != null) return;
      const wait = Math.max(0, updatePeriodMs - (performance.now() - lastEmit));
      if (wait <= 0) emit();
      else timer = window.setTimeout(emit, wait);
    });
    return () => {
      unsub();
      if (timer != null) clearTimeout(timer);
    };
  }, [updatePeriodMs]);

  // When the selector itself changes (e.g. another topic name), recompute right away.
  const current = selector(useRobot.getState());
  if (!equal(current, lastRef.current) && lastRef.current === value) {
    // Selector identity changed and points at different data: return the fresh value without waiting.
    return current;
  }
  return value;
}

/** Throttled latest value of one topic (undefined when missing). */
export function useThrottledTopic<T = TopicValue>(name: string | undefined): T | undefined {
  return useThrottledRobot((s) => (name ? (s.values[name] as T | undefined) : undefined));
}

/** true when robot data is flowing: connected live, or replaying a recording. */
export function useRobotLive(): boolean {
  return useRobot((s) => s.status === 'connected' || s.source === 'replay');
}
