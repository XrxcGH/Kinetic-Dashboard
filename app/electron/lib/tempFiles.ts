// Kinetic's temporary files (fs.writeTemp): plain file names in a folder under os.tmpdir()/kinetic that Kinetic removes
// when it quits (electron/main.ts will-quit).  "Open in AdvantageScope" writes its .wpilog there.  Each user data folder
// has its own, because copies of Kinetic with different ones run side by side.
// Node-only (no electron import), so `node --test` can load it (tests/interop/advantageScopeOpen.test.mjs).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The folder name under the system temporary folder. */
export const TEMP_FOLDER = 'kinetic';

/** The longest temporary file name accepted (well under every platform's 255-character limit). */
export const TEMP_NAME_MAX = 120;

/** The temporary folder of the copy of Kinetic with this user data folder. */
export function tempRoot(userData: string, tmpdir = os.tmpdir()): string {
  return path.join(tmpdir, TEMP_FOLDER, createHash('sha256').update(userData).digest('hex').slice(0, 12));
}

/**
 * A temporary file name from the renderer: a plain name with no folders, no path or Windows-reserved characters, no
 * control characters, not "." or "..", not ending in a dot or space, and at most TEMP_NAME_MAX characters.  Throws
 * otherwise (the caller makes the name safe first; this is the backstop).
 */
export function tempFileName(v: unknown): string {
  if (typeof v !== 'string') throw new Error('name must be a string');
  if (!v || v.length > TEMP_NAME_MAX || /[<>:"/\\|?*\x00-\x1f]/.test(v) || v === '.' || v === '..' || /[. ]$/.test(v)) {
    throw new Error(`Not a plain file name: ${JSON.stringify(v.slice(0, TEMP_NAME_MAX))}`);
  }
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(v)) throw new Error(`Not a plain file name: ${v}`);
  return v;
}

/** Where fs.writeTemp puts `name`. */
export function tempFilePath(name: unknown, userData: string, tmpdir = os.tmpdir()): string {
  return path.join(tempRoot(userData, tmpdir), tempFileName(name));
}

/** Removes this copy's temporary folder and everything in it; never throws (a file another program holds stays). */
export function removeTempRoot(userData: string, tmpdir = os.tmpdir()): void {
  try {
    fs.rmSync(tempRoot(userData, tmpdir), { recursive: true, force: true });
    fs.rmdirSync(path.join(tmpdir, TEMP_FOLDER)); // only when no other copy has files in it
  } catch {
    /* a file still open in another program; the system cleans its temporary folder later */
  }
}
