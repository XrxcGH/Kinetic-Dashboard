// UI scale (90 / 100 / 110 / 125 / 150 %), remembered per computer.  150 % is for 4K screens that run Windows at
// 100 % display scaling.
//
// In the desktop app the scale is Chromium PAGE zoom (webFrame.setZoomFactor through the preload bridge): the
// viewport itself shrinks, so window.innerWidth, matchMedia, every @media breakpoint, clientX, and
// getBoundingClientRect are all in the same CSS px, and the narrow-window layouts kick in at 125 % and 150 % exactly
// as they would on a smaller screen.  In a plain browser (npm run web) there is no bridge, so it falls back to CSS
// `zoom` on <html>; there, media queries still see the unzoomed window, and code that needs the real width divides
// by cssZoom (see useNarrowWindow in App.tsx).
import { create } from 'zustand';

export const UI_SCALES = [0.9, 1, 1.1, 1.25, 1.5] as const;
const KEY = 'kinetic.uiScale';

interface ZoomBridge {
  setZoomFactor?(factor: number): void;
}
const bridge = (): ZoomBridge | undefined => (window as unknown as { kineticNative?: ZoomBridge }).kineticNative;

function read(): number {
  try {
    const v = parseFloat(localStorage.getItem(KEY) || '1');
    return (UI_SCALES as readonly number[]).includes(v) ? v : 1;
  } catch {
    return 1;
  }
}

/** Applies the scale and returns the CSS zoom left on <html> (1 when the desktop app zooms the page itself). */
function apply(scale: number): number {
  const style = document.documentElement.style as CSSStyleDeclaration & { zoom: string };
  const set = bridge()?.setZoomFactor;
  if (typeof set === 'function') {
    try {
      set(scale);
      style.zoom = '';
      return 1;
    } catch {
      /* fall back to CSS zoom */
    }
  }
  style.zoom = scale === 1 ? '' : String(scale);
  return scale;
}

/**
 * scale: the chosen UI scale (what Settings shows).
 * cssZoom: the CSS zoom on <html>, which is what pointer and layout math must divide by: 1 in the desktop app
 * (page zoom needs no correction), the scale in a plain browser.
 */
export const useUiScale = create<{ scale: number; cssZoom: number }>(() => {
  const scale = read();
  return { scale, cssZoom: apply(scale) };
});

export function setUiScale(scale: number) {
  try {
    localStorage.setItem(KEY, String(scale));
  } catch {
    /* ignore */
  }
  const cssZoom = apply(scale);
  useUiScale.setState({ scale, cssZoom });
}

/** The CSS zoom on <html> right now (1 in the desktop app).  For code outside React. */
export function cssZoomFactor(): number {
  return useUiScale.getState().cssZoom || 1;
}
