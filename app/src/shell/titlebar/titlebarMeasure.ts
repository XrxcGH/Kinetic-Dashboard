// The title bar's measured height, caption reserve, and overlay offset (TITLEBAR-SPEC sections 5 and 7), as a pure
// function so node tests can check it.  TitleBar.tsx reads navigator.windowControlsOverlay and writes the result on
// :root as --titlebar-h, --titlebar-reserve-right, and --titlebar-offset.  The one import has its .ts suffix, so node
// tests can load this file directly.
import { TITLEBAR_HEIGHT } from '../../../shared/titlebar.ts';

/** The bar's height when the Window Controls Overlay gives none. */
export const DEFAULT_TITLEBAR_HEIGHT = TITLEBAR_HEIGHT;
/** The browser preview's stand-in for the caption buttons (?titlebar=desktop), in CSS px before the zoom. */
export const PLACEHOLDER_RESERVE = 'calc(138px / var(--css-zoom, 1))';

export interface TitlebarMeasureInput {
  /** Running in the Electron app (not the browser build). */
  electron: boolean;
  /** The window is in full screen (Electron only). */
  fullScreen: boolean;
  /** navigator.windowControlsOverlay.visible, or false when the API is missing. */
  overlayVisible: boolean;
  /** getTitlebarAreaRect() while caption buttons are drawn (the caller skips the call otherwise), else null. */
  overlayRect: { x: number; width: number; height: number } | null;
  /** window.innerWidth. */
  innerWidth: number;
  /** The browser preview draws placeholder caption buttons (?titlebar=desktop). */
  placeholder: boolean;
}

export interface TitlebarMetrics {
  /** --titlebar-h, in px. */
  height: number;
  /** --titlebar-reserve-right: the room the caption buttons take on the right. */
  reserve: string;
  /** --titlebar-offset: 0 in full screen (the bar slides over the content), else the height. */
  offset: string;
}

/**
 * The caption reserve comes from the overlay rectangle only while caption buttons are drawn: in the Electron app, out
 * of full screen, with the overlay visible.  Electron keeps `windowControlsOverlay.visible` true in full screen,
 * although no caption buttons are drawn there, so full screen is checked on its own (no reserve, the default height).
 * In a browser and in the native frame the overlay is not visible, and the bar is the default height with no reserve
 * (the browser preview's placeholder buttons excepted).
 */
export function titlebarMetrics(m: TitlebarMeasureInput): TitlebarMetrics {
  let height = DEFAULT_TITLEBAR_HEIGHT;
  let reserve = '0px';
  if (m.electron && !m.fullScreen && m.overlayVisible && m.overlayRect) {
    const r = m.overlayRect;
    height = r.height >= 32 ? r.height : DEFAULT_TITLEBAR_HEIGHT;
    reserve = `${Math.max(0, m.innerWidth - (r.x + r.width))}px`;
  } else if (m.placeholder && !m.fullScreen) {
    reserve = PLACEHOLDER_RESERVE;
  }
  return { height, reserve, offset: m.fullScreen ? '0px' : `${height}px` };
}
