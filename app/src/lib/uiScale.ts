// UI scale (90 / 100 / 110 / 125 / 150 %), remembered per computer.  150 % is for 4K screens that run Windows at
// 100 % display scaling.
//
// In the desktop app the scale is Chromium PAGE zoom (webFrame.setZoomFactor through the preload bridge): the
// viewport itself shrinks, so window.innerWidth, matchMedia, every @media breakpoint, clientX, and
// getBoundingClientRect are all in the same CSS px, and the narrow-window layouts kick in at 125 % and 150 % exactly
// as they would on a smaller screen.  In a plain browser (npm run web) there is no bridge, so it falls back to CSS
// `zoom` on <html>; there, media queries still see the unzoomed window, and code that needs the real width divides
// by cssZoom (see useNarrowWindow in shell/navCollapse.ts).  apply() also sets --css-zoom on :root to the CSS zoom it
// leaves on <html> (1 in the desktop app), so CSS can keep a size in device px (the title bar's browser placeholder).
//
// The scale is mirrored into the desktop app's settings file (app setting `uiScale`), so the Electron main process can
// size the title bar overlay before the page loads.  The keyboard zoom math is in the pure ./uiScaleMath.ts.
import { create } from 'zustand';
import { isElectron, native } from './ipc';
import { readLS, UI_SCALE_KEY, writeLS } from './storage';

export { stepUiScale } from './uiScaleMath';

/**
 * The UI scales Kinetic offers: the same list as UI_SCALES in ./uiScaleMath.ts (a test keeps the two equal).  It is
 * written out here because tests/titlebar.test.mjs reads this file as text; fold it into a re-export of
 * ./uiScaleMath.ts once that test imports uiScaleMath.ts directly.
 */
export const UI_SCALES = [0.9, 1, 1.1, 1.25, 1.5] as const;

interface ZoomBridge {
  setZoomFactor?(factor: number): void;
}
const bridge = (): ZoomBridge | undefined => (window as unknown as { kineticNative?: ZoomBridge }).kineticNative;

function read(): number {
  const v = parseFloat(readLS(UI_SCALE_KEY) || '1');
  return (UI_SCALES as readonly number[]).includes(v) ? v : 1;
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

/** apply(), then --css-zoom on :root (the CSS zoom left on <html>). */
function applyAndMark(scale: number): number {
  const cssZoom = apply(scale);
  document.documentElement.style.setProperty('--css-zoom', String(cssZoom));
  return cssZoom;
}

/**
 * Mirrors the scale into the desktop app's settings file (app setting `uiScale`), like mirrorToNative in lib/theme.ts,
 * so main sizes the title bar overlay right at the next start.  Does nothing in a plain browser.
 */
function mirrorToNative(scale: number) {
  if (!isElectron) return;
  try {
    native.app.setSettings({ uiScale: scale }).catch(() => {
      /* a convenience only */
    });
  } catch {
    /* ignore */
  }
}

/**
 * scale: the chosen UI scale (what Settings shows).
 * cssZoom: the CSS zoom on <html>, which is what pointer and layout math must divide by: 1 in the desktop app
 * (page zoom needs no correction), the scale in a plain browser.
 */
export const useUiScale = create<{ scale: number; cssZoom: number }>(() => {
  const scale = read();
  return { scale, cssZoom: applyAndMark(scale) };
});

export function setUiScale(scale: number) {
  writeLS(UI_SCALE_KEY, String(scale));
  const cssZoom = applyAndMark(scale);
  mirrorToNative(scale);
  useUiScale.setState({ scale, cssZoom });
}

// A scale chosen before it was mirrored (or the first start after an update): copy it once at start-up, only when the
// settings file differs.
if (isElectron) {
  native.app
    .getSettings()
    .then((s) => {
      const z = useUiScale.getState().scale;
      if (s?.uiScale !== z) mirrorToNative(z);
    })
    .catch(() => {
      /* ignore */
    });
}

/** The CSS zoom on <html> right now (1 in the desktop app).  For code outside React. */
export function cssZoomFactor(): number {
  return useUiScale.getState().cssZoom || 1;
}
