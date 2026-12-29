// Which OpMode START would start, against the one the person at this laptop expects.  Another laptop, or the Driver Station,
// can initialize another OpMode at any moment, also right before a click on START: then START stays off, in every place that
// starts whatever is in INIT, until the person confirms the new one (useInitSwap, confirmInit).  The one they expect is the
// last one they picked, initialized, or confirmed here.  A pick that a page only remembers from before does not count, so
// INIT on the Driver Station and START here needs no confirmation.
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { OpModeStateMsg } from '@shared/protocol';
import { isIdleState } from './opMode';
import { useRobot } from './store';

/** An INIT from elsewhere of `to`, where the person here expects `from`. */
export interface InitSwap {
  from: string;
  to: string;
  /** `from` was in INIT until then.  Without it, `from` is only the last choice here. */
  replaced: boolean;
}

export interface InitGuard {
  /**
   * The OpMode that START was ready for.  `own`: initialized or confirmed here, so it counts until START or STOP here.
   * `lost`: the connection was lost since, so nobody knows whether it was still in INIT.
   */
  ready: { name: string; own: boolean; endedAt: number | null; lost?: boolean } | null;
  /** The INIT sent from here that the robot has not reported yet. */
  asked: string | null;
  /** Picked in a list here since, and not yet initialized here, confirmed, or run. */
  picked: string | null;
  swap: InitSwap | null;
}

export const NO_INIT: InitGuard = { ready: null, asked: null, picked: null, swap: null };

/** One INIT replaces another when it comes this soon after it (the robot may report a stop in between). */
const REPLACED_MS = 1000;

/** The guard after the robot reported an OpMode state (null: unknown, as while the connection is lost). */
export function nextInitGuard(g: InitGuard, state: OpModeStateMsg | null, now: number): InitGuard {
  if (!state) return { ...g, swap: null, ready: g.ready && { ...g.ready, lost: true } };
  if (isIdleState(state) || !state.name) return { ...g, swap: null, ready: g.ready && { ...g.ready, endedAt: g.ready.endedAt ?? now } };
  const name = state.name;
  if (state.state !== 'INIT') return { ...NO_INIT, picked: g.picked === name ? null : g.picked };
  if (g.asked === name) return { ...NO_INIT, ready: { name, own: true, endedAt: null } };
  if (g.swap?.to === name) return g; // the same INIT, reported again
  const r = g.ready;
  const recent = !!r && (r.endedAt == null || now - r.endedAt < REPLACED_MS);
  const mine = !!r?.own && r.name === name;
  const from = mine && r.endedAt == null ? null : (g.picked ?? g.asked ?? (r && (r.own || recent) ? r.name : null));
  if (from && from !== name) return { ...g, swap: { from, to: name, replaced: recent && r!.name === from && !(r!.own && r!.lost) } };
  return { ...g, ready: { name, own: mine, endedAt: null }, swap: null };
}

const useGuard = create<InitGuard>(() => NO_INIT);

useRobot.subscribe((s, prev) => {
  const g = useGuard.getState();
  let next = g;
  if (s.host !== prev.host || s.source !== prev.source) next = NO_INIT;
  if (s.opModeSent !== prev.opModeSent && s.opModeSent) {
    const { action, name } = s.opModeSent;
    if (action === 'init') next = { ...next, asked: name, picked: null };
    else if (action === 'stop') next = { ...next, asked: null, ready: null };
  }
  if (s.opModeState !== prev.opModeState && s.source === 'live') next = nextInitGuard(next, s.opModeState, performance.now());
  if (next !== g) useGuard.setState(next);
});

/** The INIT from elsewhere that keeps START off, or null. */
export const useInitSwap = (): InitSwap | null => useGuard((g) => g.swap);

/** The OpMode of the last INIT sent from here, until the robot reports it, or null. */
export const useAskedInit = (): string | null => useGuard((g) => g.asked);

/** The person takes `name`, now in INIT, as the one to start. */
export function confirmInit(name: string): void {
  if (useGuard.getState().swap?.to === name) useGuard.setState({ ...NO_INIT, ready: { name, own: true, endedAt: null } });
}

/** The person picks an OpMode in a list ('' for none), also while one from elsewhere is in INIT. */
export function pickOpMode(name: string): void {
  const g = { ...useGuard.getState(), picked: name || null };
  const s = useRobot.getState();
  const inInit = s.source === 'live' && s.opModeState?.state === 'INIT' && !isIdleState(s.opModeState);
  useGuard.setState(name && inInit ? nextInitGuard({ ...g, swap: null }, s.opModeState, performance.now()) : g);
}

/**
 * confirmInit for a button, and the element that takes the focus, which goes away with that button.  It is the group of
 * the OpMode buttons and not START: holding Enter down would press START.
 */
export function useConfirmInit<T extends HTMLElement>() {
  const focusRef = useRef<T>(null);
  const keep = useRef(false);
  useEffect(() => {
    if (!keep.current) return;
    keep.current = false;
    if (!document.activeElement || document.activeElement === document.body) focusRef.current?.focus({ preventScroll: true });
  });
  const confirm = (name: string) => {
    keep.current = true;
    confirmInit(name);
  };
  return { focusRef, confirm };
}

/** "Auto Red replaced Auto Blue" */
export const initSwapShort = (s: InitSwap): string => (s.replaced ? `${s.to} replaced ${s.from}` : `${s.to} is in INIT, but you chose ${s.from}`);

export const initSwapText = (s: InitSwap): string =>
  `${s.to} was initialized elsewhere${s.replaced ? ` and replaced ${s.from}` : `, but you chose ${s.from}`}. START stays off until you click Use ${s.to}.`;
