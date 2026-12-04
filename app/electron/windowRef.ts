// The app window, for code that has no IPC event to reach it (registerIpc drops the event; TITLEBAR-SPEC section 6.5),
// plus the title bar facts main keeps for it: the frame chosen at creation, and the mode, height, and theme colors the
// renderer last sent.
// Type-only Electron import, so this module has no runtime dependencies.
import type { BrowserWindow } from 'electron';
import type { FrameMode, OverlayPalette, TitleBarTheme } from '../shared/titlebar';

let mainWindow: BrowserWindow | null = null;
let frame: FrameMode = 'native';
let theme: TitleBarTheme = 'dark';
let overlayHeight = 40;
let overlayPalette: OverlayPalette | null = null;

/** Set in createWindow() with the frame it picked; cleared (null) on the window's 'closed'. */
export function setMainWindow(win: BrowserWindow | null, mode?: FrameMode) {
  mainWindow = win;
  if (mode) frame = mode;
}

/** The app window, or null when there is none (not created yet, closed, or destroyed). */
export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

/** 'overlay' = the custom title bar with the Windows caption buttons over it; 'native' = the system frame. */
export function getFrame(): FrameMode {
  return frame;
}

/** The title bar theme: the saved theme at start, then the last window.setTitleBar value. */
export function getTitleBarTheme(): TitleBarTheme {
  return theme;
}
export function setTitleBarTheme(t: TitleBarTheme) {
  theme = t;
}

/** The caption overlay height in DIPs (overlayHeightFor the UI scale): the saved scale at start, then setTitleBar. */
export function getOverlayHeight(): number {
  return overlayHeight;
}
export function setOverlayHeight(h: number) {
  overlayHeight = h;
}

/** The theme's derived title bar (bg, text, dim) the renderer last sent, or null for the default (TITLEBAR_COLORS). */
export function getOverlayPalette(): OverlayPalette | null {
  return overlayPalette;
}
export function setOverlayPalette(p: OverlayPalette | null) {
  overlayPalette = p;
}
