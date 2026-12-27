// The 3 s countdown between Continue and the step's OpMode, with its sounds.
import { useEffect, useRef, useState } from 'react';
import { useRobot } from '../../robot/store';
import { browserClock, createCountdown, isCountdownCancelKey, type CountdownSnapshot } from '../../tuning/countdown';
import { CANCELLED_TEXT } from '../../tuning/runModel';
import { playCue, prepareCues, type CueName, type CueSettings } from '../../tuning/runCues';

/**
 * The test sounds with the person's Run options (sounds, volume, voice).  The settings module is loaded on first use, so
 * the panel stays loadable on its own (tests/drive/bridgePanel.test.mjs bundles it without the app settings).
 */
function bridgeCue(name: CueName | 'prepare', secondsLeft?: number): void {
  void import('../../tuning/runSettings')
    .then((m) => {
      const s: CueSettings = m.getRunSettings();
      if (name === 'prepare') prepareCues(s);
      else playCue(name, s, secondsLeft);
    })
    .catch(() => undefined);
}

/**
 * The Continue countdown: the pure countdown machine (tuning/countdown.ts) with the window's cancel inputs (any key but a
 * modifier, any click, blur, a hidden page, a lost robot connection) and the shared cues (a tick each second, the go pair, the stopped note).
 * Unmounting the card cancels it.  (useCountdown is not used here: it brings the robot stores and the gamepad remote,
 * which the panel must load without.)
 */
export function useContinueCountdown(): { snap: CountdownSnapshot; start(gate: () => string | null, onFire: () => void, startKey: string | null): void } {
  const ref = useRef<ReturnType<typeof createCountdown> | null>(null);
  if (!ref.current) {
    ref.current = createCountdown(browserClock);
  }
  const cd = ref.current;
  const [snap, setSnap] = useState<CountdownSnapshot>(() => cd.get());
  const startKey = useRef<string | null>(null);
  useEffect(() => cd.subscribe(setSnap), [cd]);
  useEffect(
    () => () => {
      cd.cancel(CANCELLED_TEXT);
      cd.dispose();
    },
    [cd],
  );
  const counting = snap.state === 'counting';
  useEffect(() => {
    if (!counting) return;
    const cancel = () => cd.cancel(CANCELLED_TEXT);
    const onKey = (e: KeyboardEvent) => {
      if (isCountdownCancelKey(e, startKey.current)) cancel();
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') cancel();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', cancel, true);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', onVis);
    // Pedro's server may be used without Kinetic's own connection, so only losing that one counts.
    const unRobot = useRobot.subscribe((s, prev) => {
      if (prev.status === 'connected' && s.status !== 'connected') cd.cancel('The robot is not connected.');
    });
    return () => {
      unRobot();
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', cancel, true);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [counting, cd]);
  return {
    snap,
    start(gate, onFire, key) {
      startKey.current = key;
      bridgeCue('prepare');
      cd.start({
        seconds: 3,
        gate,
        onTick: (left, last) => bridgeCue(last ? 'tickLast' : 'tick', left),
        onFire: () => {
          bridgeCue('go');
          onFire();
        },
        onCancel: (reason) => bridgeCue(reason === CANCELLED_TEXT ? 'stopped' : 'fault'),
      });
    },
  };
}
