// "Freeze in 3 s": a countdown, then the picture freezes, so one person can hold the sample in front of the camera.
// Nothing is sent to the robot.
import { useEffect, useRef, useState } from 'react';
import { useCountdown } from '../../tuning/useCountdown';
import { CANCELLED_TEXT, REFUSE_FOCUS, startFocusOk, type RunViewState } from '../../tuning/runModel';

/** "Freeze in 3 s": the countdown before the picture freezes. */
export const FREEZE_COUNTDOWN_S = 3;
/** The ended run view closes by itself after this long (any key or click closes it sooner). */
const FREEZE_LINGER_MS = 2500;
export const FREEZE_TITLE = 'Freeze the picture';
export const FREEZE_INSTRUCTION = 'Hold the sample in front of the camera.';
const FREEZE_DONE = 'The picture is frozen. Pick colors from it.';
const FREEZE_CANCELLED = 'The picture was not frozen.';

export function useFreezeCountdown({
  live,
  frozen,
  setFrozen,
  setSaid,
}: {
  live: boolean;
  frozen: boolean;
  setFrozen(on: boolean): void;
  /** Says a line to screen readers. */
  setSaid(text: string): void;
}) {
  const freezeCd = useCountdown();
  const [freezeView, setFreezeView] = useState<{ state: RunViewState; reason: string | null } | null>(null);
  const freezeRef = useRef({ live, frozen, view: freezeView });
  freezeRef.current = { live, frozen, view: freezeView };
  const freezeGate = (): string | null => {
    if (!freezeRef.current.live) return 'The camera stream is not available.';
    if (freezeRef.current.frozen) return 'The picture is already frozen.';
    if (typeof document !== 'undefined' && !startFocusOk(document)) return REFUSE_FOCUS;
    return null;
  };
  const startFreeze = (startKey: string | null) => {
    if (freezeRef.current.view || frozen || !live) return;
    setFreezeView({ state: 'counting', reason: null });
    freezeCd.start({
      seconds: FREEZE_COUNTDOWN_S,
      gate: freezeGate,
      label: FREEZE_TITLE,
      instruction: FREEZE_INSTRUCTION,
      startKey,
      onFire: () => {
        setFrozen(true);
        setFreezeView({ state: 'done', reason: FREEZE_DONE });
        setSaid('Picture frozen.');
      },
    });
  };
  const dismissFreeze = () => {
    if (freezeCd.state === 'counting') freezeCd.cancel();
    setFreezeView(null);
    freezeCd.reset();
  };
  useEffect(() => {
    if (freezeCd.state !== 'cancelled') return;
    setFreezeView((v) => (v ? { state: 'cancelled', reason: !freezeCd.reason || freezeCd.reason === CANCELLED_TEXT ? FREEZE_CANCELLED : freezeCd.reason } : v));
  }, [freezeCd.state, freezeCd.reason]);
  const freezeEnded = !!freezeView && freezeView.state !== 'counting';
  useEffect(() => {
    if (!freezeEnded) return;
    const h = setTimeout(() => {
      setFreezeView(null);
      freezeCd.reset();
    }, FREEZE_LINGER_MS);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freezeEnded]);
  return {
    view: freezeView,
    secondsLeft: freezeCd.secondsLeft,
    start: startFreeze,
    cancel: () => freezeCd.cancel(),
    dismiss: dismissFreeze,
    /** Whether the run view is open now (for handlers from an older render). */
    isOpen: () => !!freezeRef.current.view,
  };
}
