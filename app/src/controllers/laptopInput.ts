// This laptop's controllers through the browser Gamepad API (CONTROLLERS-SPEC section 5.1).  navigator is touched only
// inside functions.  Raw values: no deadzone (the diagram and the drift check need them; the virtual pad's readPad keeps
// its own 0.06 deadzone for injection).  One poller for the whole app: getGamepads() once per animation frame while the
// page is visible and someone listens, gamepadconnected/gamepaddisconnected, and a 1 s fallback poll for the list.
// Live values go to frame listeners (no React render per frame); the pad LIST is a hook that re-renders only on change.
import { useEffect, useRef, useState } from 'react';
import type { FamilyVariant, PadInput } from './types';
import { detectFamily, fromGamepad, type Detection, type GamepadLike } from './detect.ts';

export interface LaptopPad {
  index: number;
  id: string;
  mapping: string;
  detection: Detection;
  input: PadInput;
}

export interface LaptopFrame {
  /** false: this browser has no Gamepad API ("This browser has no controller support."). */
  supported: boolean;
  /** The page is hidden or blurred: Chromium stops delivering input ("Paused while Kinetic is in the background"). */
  paused: boolean;
  pads: LaptopPad[];
  /** performance.now() of this frame. */
  now: number;
}

type Provider = () => readonly (GamepadLike | null)[];

let provider: Provider | null = null;

/** Replaces navigator.getGamepads (a dev-only fake pad, or tests in a browser); null restores the real one. */
export function setGamepadProvider(p: Provider | null): void {
  provider = p;
}

export function gamepadApiSupported(): boolean {
  if (provider) return true;
  return typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function';
}

function rawList(): readonly (GamepadLike | null)[] {
  if (provider) return provider();
  try {
    return navigator.getGamepads() as unknown as readonly (GamepadLike | null)[];
  } catch {
    return [];
  }
}

function isPaused(): boolean {
  if (typeof document === 'undefined') return false;
  return document.visibilityState === 'hidden' || (typeof document.hasFocus === 'function' && !document.hasFocus());
}

/** Reads every connected pad now.  family = the variant used for the PlayStation touchpad index (detected by default). */
export function readLaptopPads(familyFor?: (index: number, detected: FamilyVariant) => FamilyVariant): LaptopFrame {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!gamepadApiSupported()) return { supported: false, paused: false, pads: [], now };
  const pads: LaptopPad[] = [];
  for (const gp of rawList()) {
    if (!gp || !gp.connected) continue;
    const detection = detectFamily(gp.id, gp.mapping);
    const variant = familyFor ? familyFor(gp.index, detection.variant) : detection.variant;
    pads.push({ index: gp.index, id: gp.id, mapping: gp.mapping, detection, input: fromGamepad(gp, variant) });
  }
  return { supported: true, paused: isPaused(), pads, now };
}

// ------------------------------------------------------------------------------------------------ the poller

type FrameListener = (f: LaptopFrame) => void;
const frameListeners = new Set<FrameListener>();
const listListeners = new Set<() => void>();
let raf = 0;
let fallback: ReturnType<typeof setInterval> | null = null;
let familyHook: ((index: number, detected: FamilyVariant) => FamilyVariant) | undefined;
let lastListKey = '';
let lastFrame: LaptopFrame | null = null;

function listKey(f: LaptopFrame): string {
  return `${f.supported}|${f.paused}|${f.pads.map((p) => `${p.index}:${p.id}:${p.mapping}`).join(',')}`;
}

function tick(): void {
  const f = readLaptopPads(familyHook);
  lastFrame = f;
  for (const l of frameListeners) l(f);
  const k = listKey(f);
  if (k !== lastListKey) {
    lastListKey = k;
    for (const l of listListeners) l();
  }
}

function loop(): void {
  raf = 0;
  if (!frameListeners.size) return;
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') tick();
  raf = requestAnimationFrame(loop);
}

function onPadEvent(): void {
  tick();
}

function start(): void {
  if (typeof window === 'undefined') return;
  if (!fallback) {
    window.addEventListener('gamepadconnected', onPadEvent);
    window.addEventListener('gamepaddisconnected', onPadEvent);
    window.addEventListener('focus', onPadEvent);
    window.addEventListener('blur', onPadEvent);
    document.addEventListener('visibilitychange', onPadEvent);
    fallback = setInterval(tick, 1000);
  }
  if (frameListeners.size && !raf) raf = requestAnimationFrame(loop);
}

function stopIfIdle(): void {
  if (frameListeners.size || listListeners.size) return;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  if (fallback) clearInterval(fallback);
  fallback = null;
  window.removeEventListener('gamepadconnected', onPadEvent);
  window.removeEventListener('gamepaddisconnected', onPadEvent);
  window.removeEventListener('focus', onPadEvent);
  window.removeEventListener('blur', onPadEvent);
  document.removeEventListener('visibilitychange', onPadEvent);
}

/** Sets how a pad's family is chosen (the user's family override wins; it decides whether buttons[17] is the touchpad). */
export function setLaptopFamilyChooser(fn: ((index: number, detected: FamilyVariant) => FamilyVariant) | undefined): void {
  familyHook = fn;
}

/** Calls cb on every animation frame with every pad while enabled (refs only: no React render per frame). */
export function useLaptopFrame(enabled: boolean, cb: FrameListener): void {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (!enabled) return;
    const l: FrameListener = (f) => ref.current(f);
    frameListeners.add(l);
    start();
    return () => {
      frameListeners.delete(l);
      stopIfIdle();
    };
  }, [enabled]);
}

/** The connected pads (re-renders when a pad connects, disconnects, or the page pauses; not on every value change). */
export function useLaptopPadList(enabled: boolean): LaptopFrame {
  const [frame, setFrame] = useState<LaptopFrame>(() => readLaptopPads(familyHook));
  useEffect(() => {
    if (!enabled) return;
    const l = () => setFrame(lastFrame ?? readLaptopPads(familyHook));
    listListeners.add(l);
    start();
    tick();
    return () => {
      listListeners.delete(l);
      stopIfIdle();
    };
  }, [enabled]);
  return frame;
}
