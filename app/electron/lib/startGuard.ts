// Chromium ends the whole app when it reads some kinds of damage in its storage files, before the page is up, and does so
// at every start.  A file says that a start is under way.  When the next start still finds it, the storage files are set
// aside, and the page gets its data from the copy (pageStorage.ts).  Node-only, so `node --test` can load it.
import fs from 'node:fs';
import path from 'node:path';
import { hasCopy } from './pageStorage.ts';

/** Starts that did not come up before the files are set aside: with a copy of the newest data, and without one. */
const TRIES = { copy: 1, none: 3 };

/** Call it before anything opens the user data folder, and `up` once the page is up or Kinetic is closed. */
export function startGuard(dir: string, { olderRan, log }: { olderRan: boolean; log: (line: string) => void }): { moved: string | null; up(): void } {
  const file = path.join(dir, 'starting.json');
  let failed = 0;
  /** The files were set aside, and Kinetic still did not come up: something else is wrong. */
  let done = false;
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as { failed?: unknown; done?: unknown };
    failed = typeof v.failed === 'number' ? v.failed : 1;
    done = v.done === true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') failed = 1; // half written
  }
  let moved: string | null = null;
  if (!done && failed >= (hasCopy(dir) && !olderRan ? TRIES.copy : TRIES.none)) {
    const name = `Local Storage.damaged-${new Date().toISOString().replace(/\D/g, '')}`;
    try {
      fs.renameSync(path.join(dir, 'Local Storage'), path.join(dir, name));
      moved = name;
      done = true;
      log(`start: the last ${failed} did not come up; the storage files are now in ${name}`);
    } catch (e) {
      log(`start: the last ${failed} did not come up, and the storage files could not be moved (${(e as NodeJS.ErrnoException).code})`);
    }
  }
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ failed: failed + 1, done }), { flush: true });
  } catch {
    /* no worse than without it */
  }
  return {
    moved,
    up: () => {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        /* the next start then sets the files aside, and the copy has the same data */
      }
    },
  };
}
