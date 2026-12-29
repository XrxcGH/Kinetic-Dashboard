// Which OpMode START would start, against the one the person at this laptop expects.  Another laptop, or the Driver Station,
// can initialize another OpMode at any moment, also right before a click on START: then START stays off, in every place that
// starts whatever is in INIT, until the person confirms the new one (useInitSwap, confirmInit).  The one they expect is the
// last one they picked in a list, initialized, or confirmed here.  A pick stays, as the list still shows it, and counts for
// OpModes of its kind only: the Autonomous picked here says nothing about the TeleOp.  A pick that a page only remembers
// from before does not count, so INIT on the Driver Station and START here needs no confirmation.
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { OpModeInfo, OpModeStateMsg } from '@shared/protocol';
import { isIdleState } from './opMode';
import { useRobot } from './store';

/** An INIT from elsewhere of `to`, where the person here expects `from`. */
export interface InitSwap {
  from: string;
  to: string;
  /** `from` was in INIT until then.  Without it, `from` is only the last choice here. */
  replaced: boolean;
}

type Kind = OpModeInfo['flavor'] | undefined;

/** The last OpMode of a kind picked in a list here or confirmed.  `older`: another one was initialized here since. */
interface Pick {
  name: string;
  kind: Kind;
  older?: boolean;
}

export interface InitGuard {
  /**
   * The OpMode that START was ready for.  `own`: initialized or confirmed here, so it counts until START or STOP here.
   * `lost`: the connection was lost since, so nobody knows whether it was still in INIT.
   */
  ready: { name: string; own: boolean; endedAt: number | null; lost?: boolean } | null;
  /** The INIT sent from here that the robot has not reported yet. */
  asked: string | null;
  picks: Pick[];
  swap: InitSwap | null;
}

export const NO_INIT: InitGuard = { ready: null, asked: null, picks: [], swap: null };

/** One INIT replaces another when it comes this soon after it (the robot may report a stop in between). */
const REPLACED_MS = 1000;

const kindOf = (name: string): Kind => useRobot.getState().opModes.find((o) => o.name === name)?.flavor;
/** An unknown kind can be the same one. */
const sameKind = (a: Kind, b: Kind) => !a || !b || a === b;
const withPick = (picks: Pick[], name: string): Pick[] => {
  const kind = kindOf(name);
  return [{ name, kind }, ...picks.filter((p) => p.name !== name && p.kind !== kind)];
};

/** The guard after the robot reported an OpMode state (null: unknown, as while the connection is lost). */
export function nextInitGuard(g: InitGuard, state: OpModeStateMsg | null, now: number): InitGuard {
  if (!state) return { ...g, swap: null, ready: g.ready && { ...g.ready, lost: true } };
  if (isIdleState(state) || !state.name) return { ...g, swap: null, ready: g.ready && { ...g.ready, endedAt: g.ready.endedAt ?? now } };
  const name = state.name;
  if (state.state !== 'INIT') return { ...NO_INIT, picks: g.picks };
  if (g.asked === name) return { ...NO_INIT, picks: g.picks, ready: { name, own: true, endedAt: null } };
  if (g.swap?.to === name) return g; // the same INIT, reported again
  const r = g.ready;
  const recent = !!r && (r.endedAt == null || now - r.endedAt < REPLACED_MS);
  const mine = !!r?.own && r.name === name;
  const kind = kindOf(name);
  const pick = g.picks.find((p) => sameKind(p.kind ?? kindOf(p.name), kind));
  const last = g.asked ?? (r && (recent || (r.own && sameKind(kindOf(r.name), kind))) ? r.name : null);
  const from = mine && r.endedAt == null ? null : pick?.older ? (last ?? pick.name) : (pick?.name ?? last);
  if (from && from !== name) return { ...g, swap: { from, to: name, replaced: recent && r!.name === from && !(r!.own && r!.lost) } };
  return { ...g, ready: { name, own: mine, endedAt: null }, swap: null };
}

const useGuard = create<InitGuard>(() => NO_INIT);

useRobot.subscribe((s, prev) => {
  const g = useGuard.getState();
  let next = g;
  if (s.host !== prev.host || s.source !== prev.source) next = { ...NO_INIT, picks: g.picks };
  if (s.opModeSent !== prev.opModeSent && s.opModeSent) {
    const { action, name } = s.opModeSent;
    if (action === 'init') next = { ...next, asked: name, picks: next.picks.map((p) => ({ ...p, older: p.name !== name })) };
    else if (action === 'stop') next = { ...next, asked: null, ready: null };
  }
  if (s.opModeState !== prev.opModeState && s.source === 'live') next = nextInitGuard(next, s.opModeState, performance.now());
  // The list can come after the state: then the kinds are known only now.
  else if (s.opModes !== prev.opModes && next.swap && !next.swap.replaced) next = nextInitGuard({ ...next, swap: null }, s.opModeState, performance.now());
  if (next !== g) useGuard.setState(next);
});

/** The INIT from elsewhere that keeps START off, or null. */
export const useInitSwap = (): InitSwap | null => useGuard((g) => g.swap);

/** The OpMode of the last INIT sent from here, until the robot reports it, or null. */
export const useAskedInit = (): string | null => useGuard((g) => g.asked);

/** The person takes `name`, now in INIT, as the one to start. */
export function confirmInit(name: string): void {
  const { swap, picks } = useGuard.getState();
  if (swap?.to === name) useGuard.setState({ ...NO_INIT, picks: withPick(picks, name), ready: { name, own: true, endedAt: null } });
}

/** The person picks an OpMode in a list ('' for none) or initializes the one it shows, also while one from elsewhere is in INIT. */
export function pickOpMode(name: string): void {
  const now = useGuard.getState();
  const g = { ...now, picks: name ? withPick(now.picks, name) : [] };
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

/** For little room: what matters comes first, so a cut takes only the end of a long name. */
export const initSwapBrief = (s: InitSwap): string => `START is off: ${initSwapShort(s)}.`;

export const initSwapText = (s: InitSwap): string =>
  `${s.to} was initialized elsewhere${s.replaced ? ` and replaced ${s.from}` : `, but you chose ${s.from}`}. START stays off until you click Use ${s.to}.`;
