// macOS window helpers shared by the Electron main process and the renderer: which frame the window gets on each
// platform, where the traffic lights (the macOS window buttons) sit in Kinetic's title bar, how much room they need on
// its left, and the key mapping that lets the Windows key map (guestKeyAction) serve Command on macOS.  Pure (no DOM,
// no Electron, no React), so node tests load it directly.
import { frameMode, TITLEBAR_HEIGHT, type FrameMode, type KeyInput } from './titlebar.ts';

/** The traffic lights: the first button's distance from the window's left edge, and the group's size (DIPs). */
export const MAC_TRAFFIC_LIGHTS = { x: 14, width: 52, height: 14 } as const;
/** The room Kinetic's title bar leaves on its left for the traffic lights (DIPs): x + width + a 12 DIP gap. */
export const MAC_TRAFFIC_LIGHTS_RESERVE = MAC_TRAFFIC_LIGHTS.x + MAC_TRAFFIC_LIGHTS.width + 12;

/**
 * Which frame the window gets.  macOS: Kinetic's own title bar ('overlay': titleBarStyle 'hidden', the traffic lights
 * drawn by macOS over its left end) unless the app setting titleBarStyle is 'native' (the standard macOS title bar
 * above Kinetic's menu row).  Windows and Linux: frameMode (shared/titlebar.ts).
 */
export function windowFrame(platform: string, setting: unknown, highContrast: boolean): FrameMode {
  if (platform === 'darwin') return setting === 'native' ? 'native' : 'overlay';
  return frameMode(platform, setting, highContrast);
}

/**
 * The traffic lights' position for a title bar `barHeight` DIPs tall: 14 DIPs from the left, centered vertically.
 * A height that is not a finite number counts as the default bar (40).
 */
export function trafficLightPosition(barHeight: number): { x: number; y: number } {
  const h = typeof barHeight === 'number' && Number.isFinite(barHeight) && barHeight > 0 ? barHeight : TITLEBAR_HEIGHT;
  return { x: MAC_TRAFFIC_LIGHTS.x, y: Math.max(0, Math.round((h - MAC_TRAFFIC_LIGHTS.height) / 2)) };
}

/**
 * The traffic lights' reserve in CSS px at a UI scale (page zoom shrinks the CSS px, so the same DIPs take more of
 * them at a smaller scale).  A scale that is not a positive finite number counts as 1.
 */
export function macTitlebarReserve(uiScale: number): number {
  const z = typeof uiScale === 'number' && Number.isFinite(uiScale) && uiScale > 0 ? uiScale : 1;
  return Math.ceil(MAC_TRAFFIC_LIGHTS_RESERVE / z);
}

/**
 * A before-input-event key with Command read as Control and Control read as Meta, so guestKeyAction's Windows map
 * (Ctrl+comma, Ctrl+= / - / 0, and Ctrl+R / Ctrl+Shift+I in development builds) answers to Command on macOS, and a
 * physical Control does nothing there.
 */
export function macKeyInput<T extends KeyInput>(input: T): T {
  return { ...input, control: !!input.meta, meta: !!input.control };
}
