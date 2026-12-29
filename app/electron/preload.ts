// Preload: a generic, minimal bridge.  The typed API lives in src/lib/ipc.ts (renderer) and shared/ipc.ts (contract).
// Runs in Chromium's sandbox (main.ts), so the bundle may require only 'electron'.
import { contextBridge, ipcRenderer, webFrame } from 'electron';

contextBridge.exposeInMainWorld('kineticNative', {
  invoke: (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args),
  on: (channel: string, cb: (payload: unknown) => void) => {
    const listener = (_e: unknown, payload: unknown) => cb(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  /** The copy of localStorage, before the page reads it (src/lib/storageCopy.ts). */
  loadPageStorage: (mark: string | null, items: Record<string, string>) => ipcRenderer.sendSync('pageStorage.load', mark, items),
  /** UI scale as Chromium page zoom (lib/uiScale.ts), so media queries and pointer math stay in one unit. */
  setZoomFactor: (factor: number) => {
    if (typeof factor === 'number' && Number.isFinite(factor) && factor >= 0.5 && factor <= 3) webFrame.setZoomFactor(factor);
  },
});
