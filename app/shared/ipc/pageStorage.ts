// The copy of the page's localStorage in <userData>/page-storage.json (electron/lib/pageStorage.ts, src/lib/storageCopy.ts).

export interface PageStorageCopy {
  /** Counts the changes.  The page keeps the same number in localStorage, so the two can tell which one is newer. */
  seq: number;
  /** When it was saved (ms). */
  savedAt: number;
  items: Record<string, string>;
}

/** What main has at the start of the page. */
export interface PageStorageStart {
  copy: PageStorageCopy | null;
  /** There was a copy, and it could not be used. */
  damaged: boolean;
}

export interface PageStorageChange {
  seq: number;
  /** Everything, once at the start of the page. */
  all?: Record<string, string>;
  /** The storage had other values than the copy: the old copy is kept beside the new one. */
  keepOld?: boolean;
  /** How many entries came from the copy, for the log. */
  putBack?: number;
  /** The changed keys, null for a removed one. */
  changed?: Record<string, string | null>;
}
