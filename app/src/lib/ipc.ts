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
