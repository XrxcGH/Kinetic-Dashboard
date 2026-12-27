// The system's file windows (Open, Save, Choose a folder).  Windows disables the window under one, so neither STOP nor
// Esc would reach the robot until it closes.  Kinetic turns its window on again at once: the file window stays in front of
// it, and the page covers itself with a note that has STOP (src/shell/FileWindowNotice.tsx).  On a Mac the file window is
// a sheet on Kinetic's window, which stays blocked, and the note says so.
// Type-only Electron import, so the tests load it directly.
import type { BrowserWindow } from 'electron';

/** How often the window is looked at: Windows disables it a moment after the file window was asked for. */
const LOOK_MS = 50;

export type FileWindowState = 'usable' | 'blocked' | null;

export function fileWindows(platform: string, tell: (state: FileWindowState) => void) {
  let open = false;
  /** Runs `show` with the window kept usable.  Null, like a canceled one, while another file window is open. */
  return async function run<T>(win: Pick<BrowserWindow, 'isDestroyed' | 'isEnabled' | 'setEnabled'> | undefined, show: () => Promise<T>): Promise<T | null> {
    if (open) return null;
    open = true;
    tell(platform === 'win32' ? 'usable' : 'blocked');
    const timer = setInterval(() => {
      if (platform !== 'win32' || !win || win.isDestroyed() || win.isEnabled()) return;
      // Electron still counts it as enabled and ignores a plain setEnabled(true).
      win.setEnabled(false);
      win.setEnabled(true);
    }, LOOK_MS);
    try {
      return await show();
    } finally {
      clearInterval(timer);
      open = false;
      tell(null);
    }
  };
}