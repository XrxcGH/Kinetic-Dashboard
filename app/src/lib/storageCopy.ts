// Everything Kinetic keeps in localStorage is also in a file of the desktop app (electron/lib/pageStorage.ts says why).
// At the start, before the app reads anything, main compares the two and says what the storage must hold.  After that,
// each change goes to the file as well.
import { addHash, entryHash, sumOf, type PageStorageChange, type PageStorageStart, type StorageMark } from '../../shared/ipc/pageStorage.ts';

/** Says which changes the storage has (StorageMark).  Not a `kinetic.` key: lib/firstRun.ts counts those. */
export const COPY_MARK = 'kineticStorageCopy';
const SEND_MS = 300;

export interface StorageCopyBridge {
  /** Null: this build keeps no copy. */
  load(mark: string | null, items: Record<string, string>): PageStorageStart | null;
  save(change: PageStorageChange): void;
}

export interface StorageStart extends PageStorageStart {
  /** Sends the last changes now. */
  flush(): void;
}

export function startStorageCopy(store: Storage, bridge: StorageCopyBridge | null): StorageStart | null {
  if (!bridge) return null;
  const here: Record<string, string> = {};
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k !== null && k !== COPY_MARK) here[k] = store.getItem(k) ?? '';
  }
  const start = bridge.load(store.getItem(COPY_MARK), here);
  if (!start) return null;
  const proto = Object.getPrototypeOf(store) as Storage;
  const { setItem, removeItem, clear } = proto;
  const { id, seen, without, items } = start;
  /** False once something did not fit: without its mark, the storage is never taken for complete. */
  let whole = true;
  if (items) {
    for (const k of Object.keys(here)) if (!(k in items)) removeItem.call(store, k);
    for (const [k, v] of Object.entries(items)) {
      if (here[k] === v) continue;
      try {
        setItem.call(store, k, v);
      } catch {
        whole = false;
      }
    }
  }

  let seq = 0;
  let sum = sumOf(items ?? here);
  const mark = () => {
    try {
      if (whole) setItem.call(store, COPY_MARK, JSON.stringify({ id, seq, seen, sum, ...(without ? { without } : {}) } satisfies StorageMark));
      else removeItem.call(store, COPY_MARK);
    } catch {
      /* the old mark no longer fits what is here, and that is what it then says */
    }
  };
  mark();

  let changed: Record<string, string | null> = {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!Object.keys(changed).length) return;
    bridge.save({ id, seq, changed });
    changed = {};
  };
  /** `old` and `v`: the entry before and after, null for none. */
  const note = (k: string, old: string | null, v: string | null) => {
    if (old === v) return;
    sum = addHash(sum, v === null ? 0 : entryHash(k, v), old === null ? 0 : entryHash(k, old));
    seq++;
    mark();
    changed[k] = v;
    timer ??= setTimeout(flush, SEND_MS);
  };
  // On the prototype, which sessionStorage shares: setting a method on localStorage itself would store it as an entry.
  proto.setItem = function (this: Storage, k: string, v: string) {
    const old = this === store ? store.getItem(k) : null;
    setItem.call(this, k, v);
    if (this === store) note(String(k), old, String(v));
  };
  proto.removeItem = function (this: Storage, k: string) {
    const old = this === store ? store.getItem(k) : null;
    removeItem.call(this, k);
    if (this === store) note(String(k), old, null);
  };
  proto.clear = function (this: Storage) {
    const gone: [string, string][] = [];
    if (this === store) for (let i = 0; i < store.length; i++) gone.push([store.key(i)!, store.getItem(store.key(i)!)!]);
    clear.call(this);
    for (const [k, old] of gone) if (k !== COPY_MARK) note(k, old, null);
  };
  return { ...start, flush };
}
