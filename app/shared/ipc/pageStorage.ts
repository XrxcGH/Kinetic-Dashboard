// The copy of the page's localStorage in <userData>/page-storage.json (electron/lib/pageStorage.ts, src/lib/storageCopy.ts).

/**
 * A place in the history of the storage.  Each start of the page gets a random id and counts its changes.  `seen` has the
 * last change of each earlier start that is part of this one.  Numbers of different starts are never compared.
 */
export interface StoragePoint {
  id: string;
  seq: number;
  seen: Record<string, number>;
}

/** What the page keeps in localStorage itself.  `sum`: of all entries (sumOf), so a change by an older Kinetic shows. */
export interface StorageMark extends StoragePoint {
  sum: number;
  /**
   * The history began empty because the copy could not be read, and what that copy had did not come back since then.  The
   * name that the copy got, or gets once it is free (true: from before 1.9.38).
   */
  without?: string | boolean;
}

/** What main says at the start of the page. */
export interface PageStorageStart {
  id: string;
  seen: Record<string, number>;
  /** For the mark (StorageMark). */
  without: string | null;
  /** What the storage must hold, or null when it stays as it is. */
  items: Record<string, string> | null;
  /** Entries that the storage did not have came back from the copy of this time (ms). */
  back: number | null;
  /** The side that is kept under this name, since it may have something that is nowhere else. */
  kept: string | null;
  /** It does not have that name yet: another program has it open. */
  later: boolean;
  /**
   * Why: both had their own changes, and it is the copy; the copy was in use or damaged; it is what the storage had
   * from the sessions without the copy; or it is what a damaged storage had.
   */
  keptWhy: 'differs' | 'unread' | 'session' | 'damaged' | null;
  /** The storage was empty, but Kinetic was used before, and there is no copy that can be used. */
  lost: boolean;
  /** The storage files stopped the start before this one, and are now in this folder (electron/lib/startGuard.ts). */
  moved: string | null;
}

export interface PageStorageChange {
  id: string;
  seq: number;
  /** The changed keys, null for a removed one. */
  changed: Record<string, string | null>;
}

const MOD = 2 ** 52;

/** A 52-bit hash of one entry (cyrb53, shortened). */
export function entryHash(k: string, v: string): number {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  const add = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
  };
  add(k);
  add('\0');
  add(v);
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b & 0xfffff) * 2 ** 32 + (a >>> 0);
}

/** `sum` with one entry's hash put in and another taken out, in any order. */
export const addHash = (sum: number, put: number, out = 0): number => (((sum + put) % MOD) - out + MOD) % MOD;

export const sumOf = (items: Record<string, string>): number => Object.entries(items).reduce((s, [k, v]) => addHash(s, entryHash(k, v)), 0);
