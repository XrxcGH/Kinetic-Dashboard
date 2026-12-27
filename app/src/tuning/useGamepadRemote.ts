// The gamepad remote: LB and RB together on the robot's gamepad 1 or 2 start the test the person
// last picked at the laptop (the chord target), and X (or LB+RB again) stops a running test.  It reads the robot's real
// gamepads through the existing gamepad monitor (hello.features.gamepadMonitor; controllers/robotInput.ts), so it works
// with the released library.  Latency is about 100 to 200 ms: it is an extra stop, never the main guard.
//
//   One lease per page   useGamepadRemote() is mounted once by a page (Drive Tuning, Mechanisms), never per card.
//                        A module-level, reference-counted lease turns the monitor on, renews it, and sends
//                        {enabled:false} only when the last holder unmounts.
//   Narrowed starts      a chord starts only the chord target, never with an acknowledgment pending, never without the
//                        Kinetic window's focus, and never from a Kinetic virtual pad (injected or synthetic flags) or a
//                        pad that is not a real, assigned gamepad during an OpMode.
//                        Refused input still counts as a stop.
//   B stops too          while the running test carries the robot's solo rules (library 1.9.3 or later;
//                        SOLO-TESTING-SPEC §2.7 graft 9): the robot reads B as a stop itself, and the legend reads
//                        "X or B".  On older libraries B still resumes FF_CHECK, so it is not a stop there.
//   Simulator answers    pressSimButton presses A, X, or B on the simulated gamepad 2 through the virtual-gamepad
//                        command, for the run view's answer buttons (the simulator has no Driver Station gamepad).
//                        Gamepad 2, because the stale-gamepad stop of a run may watch gamepad 1, the first ready pad.
// The pad reader and the refusal rules are pure and exported for tests.
import { useEffect, useRef, type MutableRefObject } from 'react';
import { create } from 'zustand';
import { GAMEPAD_MONITOR_RENEW_MS, GAMEPAD_TOPICS } from '@shared/protocol';
import { decodeSnapshot, type DecodedSnapshot } from '../controllers/snapshot';
import type { RobotStore } from '../robot/storeTypes';
import { robotRequestsBlocked, useRobot } from '../robot/store';
import { useNav } from '../lib/nav';
import { isTestActive, testSession } from '../robot/testSession';
import { notify } from '../components/toast';
import { REFUSE_FOCUS, REFUSE_NO_TARGET, STOP_REASON_GAMEPAD, startFocusOk, type StartSource } from './runModel';
import { getRunSettings } from './runSettings';
import { playCue } from './runCues';
import type { StartFn } from './runSequence';
import { robotRulesOn } from './soloRun';
import { neutralGamepad } from '../pages/driver/gamepad/state';

export const CHORD_WINDOW_MS = 300;
export const STICK_PRESS = 0.5;
/** The robot resends an unchanged snapshot every 1 s, so a pad is stale only after 2.5 s without one. */
export const PAD_STALE_MS = 2500;
export const REMOTE_HZ = 25;
export const REFUSE_VIRTUAL_PAD = 'Only a real gamepad on the Driver Station can start a test.';

export const REMOTE_CHIP = {
  ready: (pad: 1 | 2) => `Gamepad remote ready (gamepad ${pad}).`,
  off: 'Gamepad remote off: register a gamepad on the Driver Station.',
  old: 'Gamepad remote needs a newer Kinetic library.',
} as const;

// ------------------------------------------------------------------------------------------------ pure: pad reader

export type PadEvent =
  | { type: 'press'; slot: 1 | 2; button: string; virtual: boolean }
  | { type: 'stick'; slot: 1 | 2; virtual: boolean }
  | { type: 'x'; slot: 1 | 2; virtual: boolean }
  | { type: 'chord'; slot: 1 | 2; virtual: boolean };

/** Finger contacts are not presses (a resting thumb on the touchpad would cancel every countdown). */
const IGNORED_BITS = new Set(['touchpad_finger_1', 'touchpad_finger_2']);

/**
 * Reads one slot's snapshots and returns the new events: a press per rising button edge, a stick crossing 0.5, X, and
 * the chord (LB and RB rising within CHORD_WINDOW_MS of each other).  Releases are never events, so letting go of the
 * chord that started a countdown does not cancel it.
 */
export function createPadReader(slot: 1 | 2, windowMs = CHORD_WINDOW_MS) {
  let prev = new Set<string>();
  let prevStick = false;
  const rose = new Map<string, number>();
  let chordDown = false;
  return {
    read(d: DecodedSnapshot, nowMs: number): PadEvent[] {
      if (d.status !== 'ok') {
        prev = new Set();
        prevStick = false;
        chordDown = false;
        return [];
      }
      const virtual = d.flags.injected || d.flags.synthetic;
      const bits = new Set(d.bits.filter((b) => !IGNORED_BITS.has(b)));
      const out: PadEvent[] = [];
      const ax = d.input.axes;
      const stick = [ax.lx, ax.ly, ax.rx, ax.ry].some((v) => Math.abs(v) >= STICK_PRESS);
      for (const b of bits) {
        if (prev.has(b)) continue;
        rose.set(b, nowMs);
        out.push({ type: 'press', slot, button: b, virtual });
      }
      if (stick && !prevStick) out.push({ type: 'stick', slot, virtual });
      if (bits.has('x') && !prev.has('x')) out.push({ type: 'x', slot, virtual });
      const lb = bits.has('left_bumper');
      const rb = bits.has('right_bumper');
      if (!lb || !rb) chordDown = false;
      else if (!chordDown) {
        const a = rose.get('left_bumper') ?? -Infinity;
        const b = rose.get('right_bumper') ?? -Infinity;
        const fresh = !prev.has('left_bumper') || !prev.has('right_bumper');
        if (fresh && Math.abs(a - b) <= windowMs) {
          chordDown = true;
          out.push({ type: 'chord', slot, virtual });
        }
      }
      prev = bits;
      prevStick = stick;
      return out;
    },
  };
}

/** A pad counts toward "ready" while it reports a real, assigned gamepad during an OpMode. */
export interface PadStatus {
  lastAt: number | null;
  real: boolean;
}

export interface ChordTarget {
  pageId: string;
  key: string;
  startRef: MutableRefObject<((source: StartSource) => string | null) | null>;
}

/**
 * Why a chord may not start a test, or null to hand it to the chord target (which then checks its own
 * acknowledgment, Practice stop, the start gate, and focus again).
 */
export function chordStartRefusal(f: { virtual: boolean; target: ChordTarget | null; focusOk: boolean; real?: boolean }): string | null {
  if (f.virtual || f.real === false) return REFUSE_VIRTUAL_PAD;
  if (!f.target || !f.target.startRef.current) return REFUSE_NO_TARGET;
  if (!f.focusOk) return REFUSE_FOCUS;
  return null;
}

/** The ready pad (the lower slot first), or null. */
export function readyPad(pads: Record<1 | 2, PadStatus>, nowMs: number): 1 | 2 | null {
  for (const slot of [1, 2] as const) {
    const p = pads[slot];
    if (p.real && p.lastAt != null && nowMs - p.lastAt < PAD_STALE_MS) return slot;
  }
  return null;
}

/** Whether a stale-gamepad stop is due: the pad that was ready at the start has not reported for PAD_STALE_MS. */
export function padStale(lastAt: number | null, nowMs: number): boolean {
  return lastAt == null || nowMs - lastAt >= PAD_STALE_MS;
}

// ------------------------------------------------------------------------------------------------ store

export interface RemoteState {
  /** Holders of the lease (pages that mounted useGamepadRemote). */
  holders: number;
  /** hello.features.gamepadMonitor: undefined before hello, false for an older library. */
  feature: boolean | undefined;
  /** The run option is on. */
  enabled: boolean;
  pads: Record<1 | 2, PadStatus>;
  ready: boolean;
  pad: 1 | 2 | null;
  target: ChordTarget | null;
}

export const useRemote = create<RemoteState>(() => ({
  holders: 0,
  feature: undefined,
  enabled: true,
  pads: { 1: { lastAt: null, real: false }, 2: { lastAt: null, real: false } },
  ready: false,
  pad: null,
  target: null,
}));

/** The chip text for the remote, or null when no page holds it (or it is turned off in Run options). */
export function remoteChip(s: Pick<RemoteState, 'holders' | 'feature' | 'enabled' | 'ready' | 'pad'>): string | null {
  if (!s.holders || !s.enabled) return null;
  if (s.feature === false) return REMOTE_CHIP.old;
  if (s.ready && s.pad) return REMOTE_CHIP.ready(s.pad);
  return REMOTE_CHIP.off;
}

/** The page sets the chord target on a laptop selection or run; auto-advance clears it. */
export function setChordTarget(t: ChordTarget | null): void {
  useRemote.setState({ target: t });
}
/** Clears the chord target (only the given page's, when a page id is given). */
export function clearChordTarget(pageId?: string): void {
  const t = useRemote.getState().target;
  if (t && (pageId == null || t.pageId === pageId)) useRemote.setState({ target: null });
}

/** When the given pad last reported (performance.now ms), or null. */
export function remoteLastAt(pad: 1 | 2 | null): number | null {
  return pad ? useRemote.getState().pads[pad].lastAt : null;
}

/** Whether the given pad still reports a real, assigned gamepad during an OpMode (an unassigned pad cannot press X). */
export function padReal(pad: 1 | 2): boolean {
  return useRemote.getState().pads[pad].real;
}

/** Whether gamepad X (and the chord) stop a run right now: a page holds the lease, it is on, and the library has it. */
export function remoteStops(s: Pick<RemoteState, 'holders' | 'enabled' | 'feature'>): boolean {
  return s.holders > 0 && s.enabled && s.feature === true;
}

// ------------------------------------------------------------------------------------------------ events

const listeners = new Set<(e: PadEvent) => void>();
/** Every pad event while a page holds the lease (countdowns cancel on them). */
export function onPadEvent(fn: (e: PadEvent) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let busy = 0;
/** A countdown is counting: a chord in the same moment cancels it and never starts another run. */
export function markRemoteBusy(): () => void {
  busy++;
  let done = false;
  return () => {
    if (!done) busy--;
    done = true;
  };
}

/** The pad events of one snapshot: stops, countdown cancels, then (only when nothing was under way) a chord start. */
export function handlePadEvents(events: readonly PadEvent[]): void {
  if (!events.length) return;
  const wasBusy = busy > 0 || isTestActive(testSession.getState());
  for (const e of events) for (const fn of [...listeners]) fn(e);
  // B stops only a run that carries the robot's solo rules (the robot reads it as a stop too)
  const bStops = robotRulesOn(testSession.getState().soloLevel);
  for (const e of events) {
    const bStop = bStops && e.type === 'press' && e.button === 'b';
    if (e.type !== 'x' && e.type !== 'chord' && !bStop) continue;
    // X or LB+RB again stops a running test; a refused start still counts as a stop
    if (isTestActive(testSession.getState())) {
      testSession.stop(STOP_REASON_GAMEPAD);
      continue;
    }
    if (e.type !== 'chord' || wasBusy) continue;
    const st = useRemote.getState();
    const pad = st.pads[e.slot];
    const why = chordStartRefusal({
      virtual: e.virtual,
      target: st.target,
      focusOk: typeof document !== 'undefined' && startFocusOk(document),
      // the lease records each snapshot's status before its events arrive here
      real: pad.lastAt == null ? undefined : pad.real,
    });
    if (why) {
      // No card to show these in its run view: a toast and the fault cue.
      playCue('fault', getRunSettings());
      notify(why, 'warn');
      continue;
    }
    // The chord target shows its own refusals (acknowledgment pending, Practice stop, the start gate) in its run view.
    // The slot goes with it, so the stale-gamepad stop watches the pad that sent the chord.
    (st.target!.startRef.current as StartFn)('gamepad', { pad: e.slot });
  }
}

// ------------------------------------------------------------------------------------------------ the lease

const PAD_TOPIC = { 1: GAMEPAD_TOPICS.pad1, 2: GAMEPAD_TOPICS.pad2 } as const;
let holders = 0;
let stopLease: (() => void) | null = null;

function startLease(): () => void {
  const readers = { 1: createPadReader(1), 2: createPadReader(2) } as const;
  let on = false;
  let onHello: unknown = null;

  const send = (enabled: boolean) => useRobot.getState().send({ t: 'gamepadMonitor', enabled, ...(enabled ? { hz: REMOTE_HZ } : {}) });
  const canSend = (s: RobotStore) => s.status === 'connected' && s.source !== 'replay';

  function sync(renew: boolean) {
    const s = useRobot.getState();
    const settings = getRunSettings();
    const feature = s.hello ? s.hello.features?.gamepadMonitor === true : undefined;
    const want = canSend(s) && feature === true && settings.gamepadRemote;
    if (want && (!on || renew || onHello !== s.hello)) send(true);
    else if (!want && on && canSend(s)) send(false);
    on = want;
    onHello = want ? s.hello : null;
    const pads = useRemote.getState().pads;
    const pad = want ? readyPad(pads, performance.now()) : null;
    const cur = useRemote.getState();
    if (cur.feature !== feature || cur.enabled !== settings.gamepadRemote || cur.ready !== (pad != null) || cur.pad !== pad) {
      useRemote.setState({ feature, enabled: settings.gamepadRemote, ready: pad != null, pad });
    }
  }

  function onPad(slot: 1 | 2, value: unknown) {
    const d = decodeSnapshot(value);
    const now = performance.now();
    const real = d.status === 'ok' && d.flags.assigned && !d.flags.injected && !d.flags.synthetic && !d.flags.noOpMode;
    useRemote.setState((st) => ({ pads: { ...st.pads, [slot]: { lastAt: d.status === 'ok' ? now : st.pads[slot].lastAt, real } } }));
    if (!on) return;
    handlePadEvents(readers[slot].read(d, now));
  }

  const unsub = useRobot.subscribe((s, prev) => {
    if (s.status !== prev.status || s.source !== prev.source || s.hello !== prev.hello) sync(false);
    for (const slot of [1, 2] as const) if (s.values[PAD_TOPIC[slot]] !== prev.values[PAD_TOPIC[slot]]) onPad(slot, s.values[PAD_TOPIC[slot]]);
  });
  sync(false);
  const renew = setInterval(() => sync(true), GAMEPAD_MONITOR_RENEW_MS);
  const ready = setInterval(() => sync(false), 500);
  return () => {
    unsub();
    clearInterval(renew);
    clearInterval(ready);
    const s = useRobot.getState();
    if (on && canSend(s)) send(false);
    on = false;
    useRemote.setState({ ready: false, pad: null });
  };
}

function acquire() {
  holders++;
  useRemote.setState({ holders });
  if (holders === 1) stopLease = startLease();
}
function release() {
  holders = Math.max(0, holders - 1);
  useRemote.setState({ holders });
  if (holders === 0) {
    stopLease?.();
    stopLease = null;
  }
}

/** Lease holders now (tests). */
export function remoteHolders(): number {
  return holders;
}

/**
 * Mount once per page (Drive Tuning, Mechanisms): holds the gamepad monitor while the page shows, and clears the page's
 * chord target when it unmounts.  `pageId` defaults to the page showing when it mounts (lib/nav.ts).  Returns the
 * remote's state for the page's status rail.
 */
export function useGamepadRemote(pageId?: string): Pick<RemoteState, 'ready' | 'pad' | 'feature' | 'enabled'> & { chip: string | null } {
  const mountedPage = useRef<string>(useNav.getState().page);
  const id = pageId ?? mountedPage.current;
  useEffect(() => {
    acquire();
    return () => {
      clearChordTarget(id);
      release();
    };
  }, [id]);
  const ready = useRemote((s) => s.ready);
  const pad = useRemote((s) => s.pad);
  const feature = useRemote((s) => s.feature);
  const enabled = useRemote((s) => s.enabled);
  const chip = useRemote(remoteChip);
  return { ready, pad, feature, enabled, chip };
}

/** For a test card: the remote's chip and readiness, without holding the lease; `stops` = gamepad X stops a run now. */
export function useRemoteStatus(): { ready: boolean; pad: 1 | 2 | null; chip: string | null; held: boolean; stops: boolean } {
  const ready = useRemote((s) => s.ready);
  const pad = useRemote((s) => s.pad);
  const chip = useRemote(remoteChip);
  const held = useRemote((s) => s.holders > 0);
  const stops = useRemote(remoteStops);
  return { ready, pad, chip, held, stops };
}

// ------------------------------------------------------------------------------------------------ simulator answers

/** How long a simulated press holds the button (the simulator reads it on its next loops), and the resend period. */
export const SIM_PRESS_MS = 200;
const SIM_RESEND_MS = 50;

/** The simulated gamepad the answer buttons press (the robot reads both). */
export const SIM_ANSWER_SLOT = 2;

/**
 * Presses `key` on the simulated gamepad 2 (the virtual-gamepad command, as the Controllers page sends it), then lets go
 * and hands the pad back.  Only for Kinetic's simulator; nothing is sent to a robot, in replay, or in competition mode.
 */
export function pressSimButton(key: 'a' | 'x' | 'b'): void {
  const ok = () => {
    const s = useRobot.getState();
    return s.status === 'connected' && s.source !== 'replay' && s.hello?.robot?.sim === true && !robotRequestsBlocked(s);
  };
  if (!ok()) return;
  const send = (pressed: boolean) => {
    if (!ok()) return;
    const state = { ...neutralGamepad(), [key]: pressed };
    useRobot.getState().send({ t: 'gamepad', slot: SIM_ANSWER_SLOT, enabled: true, state });
  };
  send(true);
  const timer = setInterval(() => send(true), SIM_RESEND_MS);
  setTimeout(() => {
    clearInterval(timer);
    send(false);
    setTimeout(() => {
      if (ok()) useRobot.getState().send({ t: 'gamepad', slot: SIM_ANSWER_SLOT, enabled: false });
    }, SIM_RESEND_MS * 2);
  }, SIM_PRESS_MS);
}

/** Test hook: start or end a lease without React. */
export const __lease = { acquire, release };
