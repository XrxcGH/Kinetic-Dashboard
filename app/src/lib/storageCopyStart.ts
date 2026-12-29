// Runs startStorageCopy as this file loads.  main.tsx imports it first.
import type { PageStorageChange, PageStorageStart } from '@shared/ipc/pageStorage';
import { startStorageCopy, type StorageStart } from './storageCopy';

interface Bridge {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  loadPageStorage?(mark: string | null, items: Record<string, string>): PageStorageStart | null;
}

function start(): StorageStart | null {
  const native = (window as unknown as { kineticNative?: Bridge }).kineticNative;
  const load = native?.loadPageStorage;
  if (!native || !load) return null;
  try {
    const s = startStorageCopy(localStorage, { load, save: (c: PageStorageChange) => void native.invoke('pageStorage.save', c).catch(() => undefined) });
    if (s) {
      window.addEventListener('pagehide', s.flush);
      window.addEventListener('beforeunload', s.flush);
    }
    return s;
  } catch {
    return null; // storage is blocked
  }
}

export const storageStart = start();
