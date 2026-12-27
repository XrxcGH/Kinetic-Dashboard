// Per-widget environment provided by the dashboard host (WidgetFrame), plus store hooks that honor the widget's
// "update period" (render throttle) setting.  Widgets that show fast topics (50 Hz) should use these instead of
// useRobot / useTopicValue so a dense dashboard stays smooth.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { TopicValue } from '@shared/protocol';
import type { RobotStore } from '../robot/storeTypes';
import { useRobot } from '../robot/store';
import { useAppSetting } from '../lib/appSettings';

export interface WidgetEnv {
  id: string;
  /** Render throttle in ms (default 50). */
  updatePeriodMs: number;
  editing: boolean;
  /** true when robot data is flowing (connected or replaying). */
  connected: boolean;
  /**
   * Opens this widget's settings dialog (the same as the gear in its title bar).  Set by WidgetFrame; undefined outside
   * a dashboard card (special pages), so callers must treat it as optional.  WidgetState uses it for "Choose topic".
   */
  openSettings?: () => void;
  /** The card's title when it has its own (undefined outside a dashboard card), for "No Loop time from the robot yet". */
  title?: string;
  /**
   * Points this card at another topic everywhere it names `from` (one undoable change, dashboard/topicAlias.ts).  Set
   * by WidgetFrame while the layout is unlocked; undefined while it is locked and outside a dashboard card.
   */
  replaceTopic?: (from: string, to: string) => void;
}

export const DEFAULT_UPDATE_PERIOD_MS = 50;
/** App setting (number, ms): redraw period of widgets that have no period of their own.  Default 50. */
export const DEFAULT_UPDATE_PERIOD_KEY = 'defaultUpdatePeriodMs';

/** A period setting in whole ms between lo and hi (a numeric string counts), or the fallback when it is not a number. */
function clampMs(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;
}

export function normalizeUpdatePeriod(v: unknown): number {
  return clampMs(v, 10, 5000, DEFAULT_UPDATE_PERIOD_MS);
}

/** React hook: the update period (ms) for widgets without their own setting. */
export function useDefaultUpdatePeriod(): number {
  const [raw] = useAppSetting<number>(DEFAULT_UPDATE_PERIOD_KEY, DEFAULT_UPDATE_PERIOD_MS);
  return normalizeUpdatePeriod(raw);
}

/**
 * App setting (boolean): "Always show a Send button on text inputs" (Settings).  Default on.  When off, the Text input
 * widget shows its Send button only while there is unsent text (or a send is in progress); Enter always sends.
 */
export const TEXT_SEND_BUTTON_KEY = 'textInputSendButton';

/** The Send-button setting and its setter.  Only an explicit false turns it off; unset or any other value means on. */
export function useTextSendButton(): [boolean, (v: boolean) => void] {
  const [raw, setRaw] = useAppSetting<unknown>(TEXT_SEND_BUTTON_KEY, true);
  return [raw !== false, (v: boolean) => setRaw(v)];
}

export const DEFAULT_GRAPH_PERIOD_MS = 33;
/** App setting (number, ms): how often graphs draw new samples (Settings → Network, "Default graph period"). */
export const DEFAULT_GRAPH_PERIOD_KEY = 'defaultGraphPeriodMs';

export function normalizeGraphPeriod(v: unknown): number {
  return clampMs(v, 8, 2000, DEFAULT_GRAPH_PERIOD_MS);
}

/** The "Default graph period" app setting, normalized (8 to 2000 ms, 33 when unset). */
export function useDefaultGraphPeriod(): number {
  const [raw] = useAppSetting<number>(DEFAULT_GRAPH_PERIOD_KEY, DEFAULT_GRAPH_PERIOD_MS);
  return normalizeGraphPeriod(raw);
}

export const WidgetEnvContext = createContext<WidgetEnv>({
  id: '',
  updatePeriodMs: DEFAULT_UPDATE_PERIOD_MS,
  editing: false,
  connected: true,
});

export function useWidgetEnv(): WidgetEnv {
  return useContext(WidgetEnvContext);
}

/** The host's "open this widget's settings" callback (undefined outside a dashboard card). */
export function useOpenSettings(): (() => void) | undefined {
  return useContext(WidgetEnvContext).openSettings;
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

/** A change test for useThrottledRobot lists: item by item. */
export function sameItems(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

/**
 * The latest values of several topics (undefined for an empty name or a missing topic), re-rendered at most once per
 * the widget's update period with a single subscription and timer.  Outside a widget card the period is 50 ms.
 */
export function useTopicValues(names: readonly (string | undefined)[]): unknown[] {
  return useThrottledRobot((s) => names.map((n) => (n ? s.values[n] : undefined)), sameItems);
}

/** true when robot data is flowing (moved to robot/selectors; re-exported for the widgets). */
export { useRobotLive } from '../robot/selectors';
