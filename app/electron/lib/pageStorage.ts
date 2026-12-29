// Keeps a copy of the page's localStorage in <userData>/page-storage.json.  When Chromium cannot read one of its own
// storage files at the start, it deletes them all and begins with an empty storage; when it cannot lock them, it keeps
// everything in memory only.  Neither is an error the page can see, so the page compares its storage with this copy
// first (src/lib/storageCopy.ts).  Node-only (no electron import), so `node --test` can load it.
import fs from 'node:fs';
import path from 'node:path';
import type { PageStorageChange, PageStorageCopy, PageStorageStart } from '../../shared/ipc/pageStorage.ts';
import { writeAtomic } from './atomicWrite.ts';

/** A change is on the disk at most this long after the page sent it; the wait after a failed write. */
const WRITE_MS = 1000;
const RETRY_MS = 5000;

export interface PageStorageOptions {
  dir: string;
  /** The copy cannot be read, and the storage is empty: true tries again, false starts without it. */
  ask(): boolean;
  log(line: string): void;
}

const isTexts = (v: unknown): v is Record<string, string> => !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string');

function parse(text: string): PageStorageCopy | null {
  try {
    const v = JSON.parse(text);
    return v && Number.isFinite(v.seq) && Number.isFinite(v.savedAt) && isTexts(v.items) ? { seq: v.seq, savedAt: v.savedAt, items: v.items } : null;
  } catch {
    return null;
  }
}

export function pageStorage({ dir, ask, log }: PageStorageOptions) {
  const file = path.join(dir, 'page-storage.json');
  const aside = (why: string) => path.join(dir, `page-storage.${why}-${new Date().toISOString().replace(/\.\d+Z$/, '').replace(/\D/g, '')}.json`);
  let now: PageStorageCopy | null = null;
  /** The file holds something that is not in `now`: it gets another name before the next write. */
  let keepOld = false;
  let unsaved = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> = Promise.resolve();

  const later = (ms: number) => {
    timer ??= setTimeout(() => void flush(), ms);
    timer.unref?.();
  };

  /** What is kept, for a page that starts.  `marked`: its storage is not empty, so it can do without the copy. */
  function load(marked: boolean): PageStorageStart {
    if (now) return { copy: now, damaged: false }; // the page was loaded again
    for (;;) {
      let text: string;
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') return { copy: null, damaged: false };
        log(`page storage: the copy could not be read (${code})`);
        if (marked) return { copy: null, damaged: false };
        if (ask()) continue;
        keepOld = true;
        return { copy: null, damaged: false };
      }
      now = parse(text);
      if (now) return { copy: now, damaged: false };
      log('page storage: the copy is damaged');
      try {
        fs.renameSync(file, aside('damaged'));
      } catch {
        /* the next write replaces it */
      }
      return { copy: null, damaged: true };
    }
  }

  function save(c: PageStorageChange): void {
    if (c.all) now = { seq: c.seq, savedAt: Date.now(), items: c.all };
    else if (now) {
      const items = { ...now.items };
      for (const [k, v] of Object.entries(c.changed ?? {})) {
        if (v === null) delete items[k];
        else items[k] = v;
      }
      now = { seq: c.seq, savedAt: Date.now(), items };
    } else return;
    if (c.putBack) log(`page storage: ${c.putBack} entries put back from the copy`);
    keepOld ||= !!c.keepOld;
    unsaved = true;
    later(WRITE_MS);
  }

  /** Writes what is not on the disk yet.  Never fails: it tries again. */
  function flush(): Promise<void> {
    if (timer) clearTimeout(timer);
    timer = null;
    writing = writing.then(async () => {
      if (!unsaved || !now) return;
      unsaved = false;
      try {
        if (keepOld) await fs.promises.rename(file, aside('before')).catch((e) => (e.code === 'ENOENT' ? undefined : Promise.reject(e)));
        keepOld = false;
        await writeAtomic(file, JSON.stringify(now));
      } catch (e) {
        unsaved = true;
        log(`page storage: the copy could not be saved (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
        later(RETRY_MS);
      }
    });
    return writing;
  }

  return { load, save, flush };
}
