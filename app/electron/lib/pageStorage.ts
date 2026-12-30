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
  /** The older copy that did not come back yet, by its name: this history began without it (StorageMark.without). */
  before?: string;
}

export interface PageStorageOptions {
  dir: string;
  /** The copy cannot be read, and the storage is empty: true tries again, false starts without it. */
  ask(): boolean;
  /** Kinetic ran in this data folder before. */
  usedBefore: boolean;
  /** The last version that ran keeps no copy, so what the storage has beside its mark is a normal change. */
  olderRan: boolean;
  /** PageStorageStart.moved. */
  moved?: string | null;
  log(line: string): void;
  /** True when changes can be written to neither file, false when a write works again. */
  failing?(on: boolean): void;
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

const parseCopy = (text: string) => parse<Copy>(text, (v) => Number.isFinite(v.savedAt) && allOf(v.items, 'string'));
const MAIN = 'page-storage.json';
/** Has the last session while MAIN cannot be replaced.  It has all of MAIN, or says in `before` that it has not. */
const SECOND = 'page-storage-2.json';
/** There is a copy that this start can use. */
export const hasCopy = (dir: string): boolean =>
  [MAIN, SECOND].some((f) => {
    try {
      return !!parseCopy(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch {
      return false;
    }
  });
/** Copy.before comes from a file. */
const BEFORE = /^page-storage(\.before-[\d-]+)?\.json$/;

/** Every change of `b` is part of `a`. */
const contains = (a: StoragePoint, b: StoragePoint) => (a.id === b.id ? a.seq : (a.seen[b.id] ?? -1)) >= b.seq;

export function pageStorage({ dir, ask, usedBefore, olderRan, moved = null, log, failing }: PageStorageOptions) {
  const file = path.join(dir, MAIN);
  const secondFile = path.join(dir, SECOND);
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
  let without: string | null = null;
  let unsaved = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> = Promise.resolve();
  let inSecond = '';
  /** Writes in a row that reached neither file.  One alone can be another program for a moment. */
  let fails = 0;
  const count = (saved: boolean) => {
    const was = fails >= 2;
    fails = saved ? 0 : fails + 1;
    if (was !== fails >= 2) failing?.(!was);
  };

  const later = (ms: number) => {
    timer ??= setTimeout(() => void flush(), ms);
    timer.unref?.();
  };

  /** The session that did not fit into MAIN, or null. */
  function readSecond(): Copy | null {
    try {
      return parseCopy(fs.readFileSync(secondFile, 'utf8'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') log(`page storage: ${SECOND} could not be read (${(e as NodeJS.ErrnoException).code})`);
      return null;
    }
  }

  /** The copy, or why there is none and the name it is kept under. */
  function read(marked: boolean): Copy | { why: 'none' | 'damaged' | 'unread'; name: string | null } {
    const second = readSecond();
    for (;;) {
      let text: string;
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') return second ?? { why: 'none', name: null };
        log(`page storage: the copy could not be read (${code})`);
        if (second) return second;
        if (!marked && ask()) continue;
        renameTo = freeName('before');
        return { why: 'unread', name: renameTo };
      }
      const copy = parseCopy(text);
      if (copy) return !second || contains(copy, second) ? copy : contains(second, copy) ? second : { ...second, before: second.before ?? MAIN };
      log('page storage: the copy is damaged');
      const name = freeName('damaged');
      try {
        fs.renameSync(file, path.join(dir, name));
      } catch {
        renameTo = name;
      }
      return second ?? { why: 'damaged', name };
    }
  }

  /** Keeps `copy` under `name`.  False when that is not possible. */
  function keep(name: string, copy: Copy): boolean {
    try {
      fs.writeFileSync(path.join(dir, name), JSON.stringify(copy), { flush: true });
      return true;
    } catch (e) {
      log(`page storage: the other version could not be kept (${(e as NodeJS.ErrnoException).code})`);
      fs.rmSync(path.join(dir, name), { force: true });
      return false;
    }
  }
  /**
   * The copies that got another name while a history without them went on, from `name` back to the first one, but not those
   * that `have` contains.  Null: one cannot be read now.
   */
  function readBefore(name: string, have: StoragePoint[]): { name: string; copy: Copy }[] | null {
    const out: { name: string; copy: Copy }[] = [];
    const names = new Set<string>();
    for (let next: string | undefined = name; next && BEFORE.test(next) && !names.has(next); ) {
      names.add(next);
      let copy: Copy | null;
      try {
        copy = parseCopy(fs.readFileSync(path.join(dir, next), 'utf8'));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') break;
        log(`page storage: ${next} could not be read (${(e as NodeJS.ErrnoException).code})`);
        return null;
      }
      if (!copy) break;
      if (!have.some((p) => contains(p, copy))) out.push({ name: next, copy });
      next = copy.before;
    }
    return out;
  }

  /** The page starts: `here` is its storage, and `markText` the mark in it.  Decides what it holds from now on. */
  function load(markText: string | null, here: Items): PageStorageStart {
    const mark = markText === null ? null : parse<StorageMark>(markText, (v) => Number.isFinite(v.sum));
    const copy = now ?? read(!!mark);
    const empty = !Object.keys(here).length;
    const fits = !!mark && mark.sum === sumOf(here);
    /** Its mark does not fit, or is gone, and no older version did that. */
    const damaged = !fits && !olderRan && (!!mark || !empty);
    const seen: Record<string, number> = {};
    const learn = (p: StoragePoint) => {
      for (const [id, seq] of [...Object.entries(p.seen), [p.id, p.seq] as const]) seen[id] = Math.max(seq, seen[id] ?? 0);
    };
    const stored = (items: Items): Copy => ({ ...(mark ?? { id: 'none', seq: 0, seen: {} }), savedAt: Date.now(), items });
    let items = here;
    let kept = 'why' in copy ? copy.name : null;
    let back = false;
    let backAt = 'why' in copy ? 0 : copy.savedAt;
    let keptWhy: PageStorageStart['keptWhy'] = kept ? 'unread' : null;
    /** What the mark stands for is here, or was changed by an older version while the copy still had it. */
    const whole = fits || (olderRan && !('why' in copy));
    let waits: string | undefined;
    const only = !!mark?.without && fits; // an older version's change ends that
    if ('why' in copy) without = copy.why === 'unread' && (empty || only || damaged) ? copy.name : null;
    else {
      const older = Object.keys(copy.items).filter((k) => copy.items[k] !== here[k]);
      const missing = older.some((k) => !(k in here));
      let known = true;
      if (damaged && !empty) {
        // Not behind the copy's last change: all of it is in the copy.  Else a last change may be only here.
        items = mark && contains(copy, mark) ? copy.items : { ...here, ...copy.items };
        back = missing;
        if (Object.keys(here).some((k) => here[k] !== items[k])) {
          kept = freeName('before');
          known = keep(kept, stored(here));
          keptWhy = known ? 'damaged' : 'differs';
          if (!known) items = { ...copy.items, ...here };
        }
      } else if (damaged || !(mark && contains(mark, copy))) {
        if (empty) {
          items = copy.items;
          back = older.length > 0 && !copy.saidEmpty;
        } else if (mark && contains(copy, mark) && fits) items = copy.items;
        else {
          back = missing;
          items = { ...copy.items, ...here };
          if (older.some((k) => k in here)) {
            kept = freeName('before');
            // That session began with defaults, such as the robot address, so the copy wins.
            known = keep(kept, only ? stored(here) : copy);
            keptWhy = known && only ? 'session' : 'differs';
            if (known && only) items = { ...here, ...copy.items };
          }
        }
      } else if (!fits && older.length) {
        // An older version changed the storage.  Damage would look the same.
        const name = freeName('before');
        if (keep(name, copy)) log(`page storage: changed by an older version; the copy is kept as ${name}`);
      }
      if (known) learn(copy);
      else renameTo = kept; // the next start compares again, in case this one ends before the rename
    }
    // Its older copy got free after a start without it: that copy counts now, as if it had been free at this start.
    const name = 'why' in copy ? copy.why !== 'unread' && mark?.without : (copy.before ?? mark?.without);
    if (typeof name === 'string') {
      const list = readBefore(name, [...(mark && whole ? [mark] : []), ...('why' in copy ? [] : [copy])]);
      const old: Items = Object.assign({}, ...(list ?? []).map((x) => x.copy.items));
      const wins = empty || only || (damaged && !('why' in copy) && !!copy.before);
      const last = list?.at(-1);
      let merged = !!list;
      if (Object.keys(old).some((k) => k in items && items[k] !== old[k])) {
        const own = freeName('before');
        if (!wins) {
          if (!kept) [kept, keptWhy] = [last!.name, 'differs'];
        } else if (keep(own, stored(items))) [kept, keptWhy] = [own, 'session'];
        else merged = false;
      }
      if (merged && last) {
        if (Object.keys(old).some((k) => !(k in items))) [back, backAt] = [true, last.copy.savedAt];
        items = wins ? { ...items, ...old } : { ...old, ...items };
        for (const x of list!) learn(x.copy);
        without = null;
        const main = list!.find((x) => x.name === MAIN)?.copy.items ?? {};
        if (Object.keys(main).some((k) => main[k] !== items[k])) {
          renameTo = freeName('before');
          if (kept === MAIN) kept = renameTo;
        }
      } else if (!merged) {
        // The next start tries again.
        const at = name === MAIN ? (renameTo ??= freeName('before')) : name;
        if (!kept) [kept, keptWhy] = [at, list ? 'differs' : 'unread'];
        without = wins ? at : null;
        waits = wins ? name : undefined;
      }
    }
    if (mark && whole) learn(mark);
    const lost = empty && 'why' in copy && (copy.why === 'damaged' || (copy.why === 'none' && usedBefore));
    if (items !== here) log(`page storage: ${Object.keys(items).filter((k) => items[k] !== here[k]).length} entries put back from the copy`);
    now = { id: `s${randomUUID().slice(0, 13)}`, seq: 0, seen: Object.fromEntries(Object.entries(seen).slice(-MAX_SEEN)), savedAt: Date.now(), items: { ...items }, saidEmpty: empty && (back || lost || !('why' in copy)), ...(waits ? { before: waits } : {}) };
    unsaved = true;
    later(WRITE_MS);
    return {
      id: now.id,
      seen: now.seen,
      without,
      items: items === here ? null : items,
      back: back ? backAt : null,
      kept,
      later: kept !== null && kept === renameTo,
      keptWhy,
      lost,
      moved,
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
        if (renameTo) {
          const done = await fs.promises.rename(file, path.join(dir, renameTo)).then(() => true, (e) => (e.code === 'ENOENT' ? false : Promise.reject(e)));
          if (done && renameTo === without) now.before = without;
          else if (now.before === MAIN) delete now.before;
        }
        renameTo = null;
        await writeAtomic(file, JSON.stringify(now));
        await fs.promises.rm(secondFile, { force: true }).catch(() => undefined); // else it is older than the copy, which shows
        count(true);
      } catch (e) {
        unsaved = true;
        const text = JSON.stringify(renameTo ? { ...now, before: MAIN } : now);
        if (text !== inSecond) await writeAtomic(secondFile, text).then(() => (inSecond = text), () => undefined);
        log(`page storage: the copy could not be saved (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
        count(text === inSecond);
        later(RETRY_MS);
      }
    });
    return writing;
  }

  return { load, save, flush };
}
