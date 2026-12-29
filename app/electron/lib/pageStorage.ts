// Keeps a copy of the page's localStorage in <userData>/page-storage.json.  When Chromium cannot read one of its own
// storage files at the start, it deletes them all and begins with an empty storage; when it cannot lock them, it keeps
// everything in memory only.  Neither is an error the page can see, so the storage is compared with this copy at each
// start, before the app reads it.  Node-only (no electron import), so `node --test` can load it.
//
// One side replaces the other only when it is certain to contain it.  Otherwise both are kept, one under another name.
// The table of every state is in tests/storageCopy.test.mjs.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sumOf, type PageStorageChange, type PageStorageStart, type StorageMark, type StoragePoint } from '../../shared/ipc/pageStorage.ts';
import { writeAtomic } from './atomicWrite.ts';

/** A change is on the disk at most this long after the page sent it; the wait after a failed write. */
const WRITE_MS = 1000;
const RETRY_MS = 5000;
/** So many earlier starts are remembered.  A side that is older than all of them is kept. */
const MAX_SEEN = 30;

type Items = Record<string, string>;

interface Copy extends StoragePoint {
  /** When it was saved (ms). */
  savedAt: number;
  items: Items;
  /** Kinetic said at this start that the storage was emptied: when it is empty again at the next one, that is no news. */
  saidEmpty?: boolean;
}

export interface PageStorageOptions {
  dir: string;
  /** The copy cannot be read, and the storage is empty: true tries again, false starts without it. */
  ask(): boolean;
  /** Kinetic ran in this data folder before. */
  usedBefore: boolean;
  log(line: string): void;
}

const allOf = (v: unknown, type: string) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === type);

function parse<T extends StoragePoint>(text: string, ok: (v: T) => boolean): T | null {
  try {
    const v = JSON.parse(text) as T;
    return v && typeof v.id === 'string' && Number.isFinite(v.seq) && allOf(v.seen, 'number') && ok(v) ? v : null;
  } catch {
    return null;
  }
}

/** Every change of `b` is part of `a`. */
const contains = (a: StoragePoint, b: StoragePoint) => (a.id === b.id ? a.seq : (a.seen[b.id] ?? -1)) >= b.seq;

export function pageStorage({ dir, ask, usedBefore, log }: PageStorageOptions) {
  const file = path.join(dir, 'page-storage.json');
  /** A name that no file has. */
  const freeName = (why: string) => {
    const name = `page-storage.${why}-${new Date().toISOString().replace(/\.\d+Z$/, '').replace(/\D/g, '')}`;
    for (let i = 1; ; i++) {
      const n = `${name}${i > 1 ? `-${i}` : ''}.json`;
      if (!fs.existsSync(path.join(dir, n))) return n;
    }
  };
  let now: Copy | null = null;
  /** The file may hold something that is nowhere else: it gets this name before the next write. */
  let renameTo: string | null = null;
  /** StorageMark.without, for this run. */
  let without = false;
  let unsaved = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> = Promise.resolve();

  const later = (ms: number) => {
    timer ??= setTimeout(() => void flush(), ms);
    timer.unref?.();
  };

  /** The copy, or why there is none and the name it is kept under. */
  function read(marked: boolean): Copy | { why: 'none' | 'damaged' | 'unread'; name: string | null } {
    for (;;) {
      let text: string;
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') return { why: 'none', name: null };
        log(`page storage: the copy could not be read (${code})`);
        if (!marked && ask()) continue;
        renameTo = freeName('before');
        return { why: 'unread', name: renameTo };
      }
      const copy = parse<Copy>(text, (v) => Number.isFinite(v.savedAt) && allOf(v.items, 'string'));
      if (copy) return copy;
      log('page storage: the copy is damaged');
      const name = freeName('damaged');
      try {
        fs.renameSync(file, path.join(dir, name));
      } catch {
        renameTo = name;
      }
      return { why: 'damaged', name };
    }
  }

  /** The page starts: `here` is its storage, and `markText` the mark in it.  Decides what it holds from now on. */
  function load(markText: string | null, here: Items): PageStorageStart {
    const mark = markText === null ? null : parse<StorageMark>(markText, (v) => Number.isFinite(v.sum));
    const copy = now ?? read(!!mark);
    const empty = !Object.keys(here).length;
    const seen: Record<string, number> = {};
    const learn = (p: StoragePoint) => {
      for (const [id, seq] of [...Object.entries(p.seen), [p.id, p.seq] as const]) seen[id] = Math.max(seq, seen[id] ?? 0);
    };
    let items = here;
    let kept = 'why' in copy ? copy.name : null;
    let back = false;
    let session = false;
    const only = !!mark?.without && mark.sum === sumOf(here); // an older version's change ends that
    if ('why' in copy) without = copy.why === 'unread' && (empty || only);
    if (!('why' in copy)) {
      const older = Object.keys(copy.items).filter((k) => copy.items[k] !== here[k]);
      let known = true;
      if (!(mark && contains(mark, copy))) {
        if (empty) {
          items = copy.items;
          back = older.length > 0 && !copy.saidEmpty;
        } else if (mark && contains(copy, mark) && mark.sum === sumOf(here)) items = copy.items;
        else {
          back = older.some((k) => !(k in here));
          items = { ...copy.items, ...here };
          // That session began with defaults, such as the robot address, so the copy wins.
          session = only;
          if (older.some((k) => k in here)) {
            kept = freeName('before');
            try {
              fs.writeFileSync(path.join(dir, kept), JSON.stringify(session ? { ...mark, savedAt: Date.now(), items: here } : copy), { flush: true });
              if (session) items = { ...here, ...copy.items };
            } catch (e) {
              log(`page storage: the other version could not be kept (${(e as NodeJS.ErrnoException).code})`);
              fs.rmSync(path.join(dir, kept), { force: true });
              renameTo = kept;
              session = false;
              known = false; // the next start compares again, in case this one ends before the rename
            }
          }
        }
      }
      if (known) learn(copy);
    }
    if (mark) learn(mark);
    const lost = empty && 'why' in copy && (copy.why === 'damaged' || (copy.why === 'none' && usedBefore));
    if (items !== here) log(`page storage: ${Object.keys(items).filter((k) => items[k] !== here[k]).length} entries put back from the copy`);
    now = { id: `s${randomUUID().slice(0, 13)}`, seq: 0, seen: Object.fromEntries(Object.entries(seen).slice(-MAX_SEEN)), savedAt: Date.now(), items: { ...items }, saidEmpty: empty && (back || lost || !('why' in copy)) };
    unsaved = true;
    later(WRITE_MS);
    return {
      id: now.id,
      seen: now.seen,
      without,
      items: items === here ? null : items,
      back: back ? (copy as Copy).savedAt : null,
      kept,
      later: kept !== null && kept === renameTo,
      keptWhy: kept ? ('why' in copy ? 'unread' : session ? 'session' : 'differs') : null,
      lost,
    };
  }

  function save(c: PageStorageChange): void {
    if (c.id !== now?.id) return; // from before a reload, whose start had it in the storage
    for (const [k, v] of Object.entries(c.changed)) {
      if (v === null) delete now.items[k];
      else now.items[k] = v;
    }
    now.seq = c.seq;
    now.savedAt = Date.now();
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
        if (renameTo) await fs.promises.rename(file, path.join(dir, renameTo)).catch((e) => (e.code === 'ENOENT' ? undefined : Promise.reject(e)));
        renameTo = null;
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
