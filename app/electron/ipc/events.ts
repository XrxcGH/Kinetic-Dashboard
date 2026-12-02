// Main-to-renderer events ('proc.output', 'proc.exit', 'update.state'), sent to every window.
import { BrowserWindow } from 'electron';

/** Extra listeners for main-to-renderer events (used by the headless smoke test). */
export const eventTaps = new Set<(channel: string, payload: unknown) => void>();

export function broadcast(channel: string, payload: unknown) {
  for (const tap of eventTaps) tap(channel, payload);
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload);
  }
}
