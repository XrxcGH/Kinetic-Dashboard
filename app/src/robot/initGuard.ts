// Which OpMode START would start, against the one the person at this laptop expects.  Another laptop, or the Driver Station,
// can initialize another OpMode at any moment, also right before a click on START: then START stays off, in every place that
// starts whatever is in INIT, until the person confirms the new one (useInitSwap, confirmInit).
import { create } from 'zustand';
import type { OpModeStateMsg } from '@shared/protocol';
import { isIdleState } from './opMode';
import { useRobot } from './store';

/** An INIT from elsewhere put `to` in the place of `from`. */
export interface InitSwap {
  from: string;
  to: string;
}

export interface InitGuard {
  /** The OpMode that START was ready for.  `own`: initialized or confirmed here, so it counts until START or STOP here. */
  ready: { name: string; own: boolean; endedAt: number | null } | null;
  /** The INIT sent from here that the robot has not reported yet. */
  asked: string | null;
  swap: InitSwap | null;
}

export const NO_INIT: InitGuard = { ready: null, asked: null, swap: null };

/** One INIT replaces another when it comes this soon after it (the robot may report a stop in between). */
const REPLACED_MS = 1000;

/** The guard after the robot reported an OpMode state (null: unknown, as while the connection is lost). */
export function nextInitGuard(g: InitGuard, state: OpModeStateMsg | null, now: number): InitGuard {
  if (!state) return { ...g, swap: null };
  if (isIdleState(state) || !state.name) return { ...g, swap: null, ready: g.ready && { ...g.ready, endedAt: g.ready.endedAt ?? now } };
  if (state.state !== 'INIT') return NO_INIT;
  const name = state.name;
  if (g.asked === name) return { ready: { name, own: true, endedAt: null }, asked: null, swap: null };
  const r = g.ready;
  const from = g.asked ?? (r && (r.own || r.endedAt == null || now - r.endedAt < REPLACED_MS) ? r.name : null);
  if (from && from !== name) return { ...g, swap: { from, to: name } };
  return { ...g, ready: { name, own: !!r?.own && r.name === name, endedAt: null }, swap: null };
}

const useGuard = create<InitGuard>(() => NO_INIT);

useRobot.subscribe((s, prev) => {
  const g = useGuard.getState();
  let next = g;
  if (s.host !== prev.host || s.source !== prev.source) next = NO_INIT;
  if (s.opModeSent !== prev.opModeSent && s.opModeSent) {
    const { action, name } = s.opModeSent;
    if (action === 'init') next = { ...next, asked: name };
    else if (action === 'stop') next = { ...next, asked: null, ready: null };
  }
  if (s.opModeState !== prev.opModeState && s.source === 'live') next = nextInitGuard(next, s.opModeState, performance.now());
  if (next !== g) useGuard.setState(next);
});

/** The INIT from elsewhere that keeps START off, or null. */
export const useInitSwap = (): InitSwap | null => useGuard((g) => g.swap);

/** The person takes `name`, now in INIT, as the one to start. */
export function confirmInit(name: string): void {
  if (useGuard.getState().swap?.to === name) useGuard.setState({ ready: { name, own: true, endedAt: null }, asked: null, swap: null });
}

export const initSwapText = (s: InitSwap): string => `${s.to} was initialized elsewhere and replaced ${s.from}. START stays off until you confirm it.`;
