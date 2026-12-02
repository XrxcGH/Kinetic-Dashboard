// Typed access to the Electron main process (shared/ipc.ts).  In a plain browser (npm run web) `isElectron` is false
// and every call rejects with a clear error, so pages can show "only available in the desktop app".
import type { KineticNativeApi, KineticNativeEvents } from '@shared/ipc';

interface Bridge {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  on(channel: string, cb: (payload: unknown) => void): () => void;
}

const bridge: Bridge | undefined = (window as unknown as { kineticNative?: Bridge }).kineticNative;
export const isElectron = !!bridge;

function makeNamespace(ns: string) {
  return new Proxy(
    {},
    {
      get(_t, method: string) {
        return (...args: unknown[]) => {
          if (!bridge) return Promise.reject(new Error('Only available in the Kinetic desktop app'));
          return bridge.invoke(`${ns}.${method}`, ...args);
        };
      },
    },
  );
}

export const native: KineticNativeApi = new Proxy({} as KineticNativeApi, {
  get(_t, ns: string) {
    return makeNamespace(ns);
  },
});

export function onNative<K extends keyof KineticNativeEvents>(channel: K, cb: (payload: KineticNativeEvents[K]) => void): () => void {
  if (!bridge) return () => {};
  return bridge.on(channel, cb as (p: unknown) => void);
}

/** The message of a failed native call, without Electron's "Error invoking remote method '…': Error: " prefix. */
export function ipcErrorText(e: unknown): string {
  return e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e);
}

/**
 * Opens a web page outside the app: in the system browser (desktop app) or a new tab (plain browser).  `onError` hears
 * a failure in the desktop app; without it the failure is ignored.
 */
export function openExternal(url: string, onError?: (e: unknown) => void): void {
  if (isElectron) void native.shell.openExternal(url).catch(onError ?? (() => {}));
  else window.open(url, '_blank', 'noopener');
}
