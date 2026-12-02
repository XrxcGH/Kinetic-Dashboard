// A fake laptop controller for development (CONTROLLERS-SPEC T7: "a dev-only ?fakepad=1 query hook"): one standard
// mapping Xbox 360 pad whose left stick circles and whose face buttons, bumpers, and triggers take turns.  The page
// loads this module only under import.meta.env.DEV, so production builds never contain it.
import type { GamepadLike } from '../detect.ts';
import { setGamepadProvider } from '../laptopInput';

const ID = 'Xbox 360 Controller (XInput STANDARD GAMEPAD)';

function fakePad(t: number): GamepadLike {
  const s = t / 1000;
  const step = Math.floor(s) % 8;
  const buttons = Array.from({ length: 17 }, (_, i) => {
    const pressed = (step < 4 && i === step) || (step === 4 && i === 4) || (step === 5 && i === 5) || (step === 6 && i === 12);
    const trig = (i === 6 || i === 7) && step === 7 ? 0.5 + 0.5 * Math.sin(s * 3) : 0;
    const value = pressed ? 1 : trig;
    return { pressed: pressed || value >= 0.5, value };
  });
  return {
    id: ID,
    index: 0,
    mapping: 'standard',
    connected: true,
    axes: [0.8 * Math.cos(s), 0.8 * Math.sin(s), 0, 0],
    buttons,
  };
}

/** True when the URL asks for the fake pad (?fakepad=1). */
export function wantsFakePad(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('fakepad') === '1';
  } catch {
    return false;
  }
}

/** Installs the fake pad; returns the function that removes it. */
export function installFakePad(): () => void {
  setGamepadProvider(() => [fakePad(performance.now())]);
  return () => setGamepadProvider(null);
}
