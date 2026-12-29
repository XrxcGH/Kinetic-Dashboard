// Everything Kinetic keeps in localStorage is also in a file of the desktop app (electron/lib/pageStorage.ts says why).
// At the start, before the app reads anything, a storage that is empty or older than the file gets its content back.
// After that, each change goes to the file as well.
import type { PageStorageChange, PageStorageStart } from '@shared/ipc/pageStorage';

/** Holds the number of the last change that is in both.  Not a `kinetic.` key: lib/firstRun.ts counts those. */
export const COPY_MARK = 'kineticStorageCopy';
const SEND_MS = 300;

export interface StorageCopyBridge {
  /** Null: this build keeps no copy. */
  load(marked: boolean): PageStorageStart | null;
  save(change: PageStorageChange): void;
}

export interface StorageStart {
  /** How many entries of an emptied storage came back, and from when. */
  restored: number;
  savedAt: number;
  /** The storage was empty, and the copy could not be used. */
  lost: boolean;
  /** Sends the last changes now. */
  flush(): void;
}

export function startStorageCopy(store: Storage, bridge: StorageCopyBridge | null): StorageStart | null {
  const marked = store.getItem(COPY_MARK) !== null;
  const start = bridge?.load(marked);
  if (!bridge || !start) return null;
  const { setItem, removeItem, clear } = Object.getPrototypeOf(store) as Storage;
  const put = (k: string, v: string) => {
    try {
      setItem.call(store, k, v);
      return true;
    } catch {
      return false;
    }
  };
  const all = () => {
    const out: Record<string, string> = {};
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k !== null && k !== COPY_MARK) out[k] = store.getItem(k) ?? '';
    }
    return out;
  };

  const { copy } = start;
  const here = all();
  let seq = Number(store.getItem(COPY_MARK)) || 0;
  let restored = 0;
  let putBack = 0;
  let keepOld = false;
  /** What did not fit stays in the copy. */
  const noRoom: Record<string, string> = {};
  if (copy && (!marked || seq < copy.seq)) {
    if (marked) for (const k of Object.keys(here)) if (!(k in copy.items)) removeItem.call(store, k);
    for (const [k, v] of Object.entries(copy.items)) {
      if (here[k] === v) continue;
      // Without the mark, what is there was written after the loss, by a version that keeps no copy.
      if (k in here && !marked) keepOld = true;
      else {
        putBack++;
        if (!marked) restored++;
        if (!put(k, v)) noRoom[k] = v;
      }
    }
  }
  seq = Math.max(seq, copy?.seq ?? 0) + 1;
  put(COPY_MARK, String(seq));
  bridge.save({ seq, all: { ...noRoom, ...all() }, keepOld, putBack });

  let changed: Record<string, string | null> = {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!Object.keys(changed).length) return;
    put(COPY_MARK, String(++seq));
    bridge.save({ seq, changed });
    changed = {};
  };
  const note = (k: string, v: string | null) => {
    changed[k] = v;
    timer ??= setTimeout(flush, SEND_MS);
  };
  // On the prototype, which sessionStorage shares: setting a method on localStorage itself would store it as an entry.
  const proto = Object.getPrototypeOf(store) as Storage;
  proto.setItem = function (this: Storage, k: string, v: string) {
    setItem.call(this, k, v);
    if (this === store) note(String(k), String(v));
  };
  proto.removeItem = function (this: Storage, k: string) {
    removeItem.call(this, k);
    if (this === store) note(String(k), null);
  };
  proto.clear = function (this: Storage) {
    const gone = this === store ? Object.keys(all()) : [];
    clear.call(this);
    for (const k of gone) note(k, null);
  };
  return { restored, savedAt: copy?.savedAt ?? 0, lost: start.damaged && !Object.keys(here).length, flush };
}
